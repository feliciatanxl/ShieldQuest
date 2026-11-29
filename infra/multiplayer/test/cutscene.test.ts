import assert from 'node:assert/strict'
import { test } from 'node:test'
import { playCutscene, waitForCutscene, type CutsceneDefinition } from '../../../src/chapters/cutscene'
import { unanimousCutsceneSkip, type SharedCutsceneState } from '../../../src/multiplayer/chapterContract'

const opening = {
  id: 'test-opening', revision: 1, kind: 'opening',
  actions: [
    { type: 'pan', target: { actor: 'cashier' }, ms: 5 },
    { type: 'story', event: 'discovery' },
    { type: 'dialogue', speaker: 'Shopkeeper', text: 'One.' },
    { type: 'section', section: 'briefing' },
    { type: 'narration', text: 'Two.' },
    { type: 'wait', ms: 1 },
    { type: 'objective', id: 'briefed' },
    { type: 'story', event: 'mission-ready' },
  ],
} as const satisfies CutsceneDefinition

function fixture() {
  const recorded: string[] = []
  const lifetime = new AbortController()
  let camera = 'cinematic'
  let locked = true
  let advance: (() => void) | undefined
  let delivered: (() => void) | undefined
  const run = (allowSkip: boolean, definition: CutsceneDefinition = opening) => playCutscene(definition, {
    stage: {
      lifetime: lifetime.signal,
      async perform(action) { recorded.push(action.type) },
      restore() { camera = 'gameplay'; locked = false; recorded.push('restore') },
    },
    present(action, signal) {
      recorded.push(action.type === 'title' ? action.title : action.text)
      return new Promise<void>((resolve, reject) => {
        signal.throwIfAborted()
        const dismiss = () => {
          signal.removeEventListener('abort', dismiss)
          advance = undefined
          reject(signal.reason)
        }
        signal.addEventListener('abort', dismiss, { once: true })
        advance = () => {
          signal.removeEventListener('abort', dismiss)
          advance = undefined
          resolve()
        }
        delivered?.()
        delivered = undefined
      })
    },
    section(section) { recorded.push(section) },
    story(event) { recorded.push(event) },
    objective(id) { recorded.push(id) },
  }, allowSkip)
  return {
    lifetime, recorded, run,
    cue() { return advance ? Promise.resolve() : new Promise<void>(resolve => { delivered = resolve }) },
    advance() { assert(advance); advance() },
    state() { return { camera, locked, presenting: !!advance } },
  }
}

test('cutscenes advance one presented action at a time and restore camera and movement on completion', async () => {
  const testScene = fixture()
  const playback = testScene.run(false)
  await testScene.cue()
  assert.deepEqual(testScene.recorded, ['pan', 'discovery', 'One.'])
  assert.deepEqual(testScene.state(), { camera: 'cinematic', locked: true, presenting: true })
  assert.equal(playback.skip(), false)
  testScene.advance()
  await testScene.cue()
  assert.deepEqual(testScene.recorded, ['pan', 'discovery', 'One.', 'briefing', 'Two.'])
  testScene.advance()
  assert.equal(await playback.finished, 'complete')
  assert.deepEqual(testScene.recorded, ['pan', 'discovery', 'One.', 'briefing', 'Two.', 'briefed', 'mission-ready', 'restore'])
  assert.deepEqual(testScene.state(), { camera: 'gameplay', locked: false, presenting: false })
})

test('replay skip commits each required event once and releases a blocked dialogue', async () => {
  const testScene = fixture()
  const playback = testScene.run(true)
  await testScene.cue()
  assert.equal(playback.skip(), true)
  assert.equal(playback.skip(), false)
  assert.equal(await playback.finished, 'skipped')
  assert.deepEqual(testScene.recorded, ['pan', 'discovery', 'One.', 'briefed', 'mission-ready', 'restore'])
  assert.deepEqual(testScene.state(), { camera: 'gameplay', locked: false, presenting: false })
})

test('scene shutdown cancels playback, clears the cue and leaves future story events unapplied', async () => {
  const testScene = fixture()
  const playback = testScene.run(true)
  await testScene.cue()
  testScene.lifetime.abort()
  assert.equal(await playback.finished, 'cancelled')
  assert.deepEqual(testScene.recorded, ['pan', 'discovery', 'One.', 'restore'])
  assert.equal(testScene.state().presenting, false)
})

test('exit cancels a pending timed action and restores the stage', async () => {
  const testScene = fixture()
  const playback = testScene.run(true, { ...opening, actions: [{ type: 'wait', ms: 60_000 }, ...opening.actions] })
  await Promise.resolve()
  playback.cancel()
  assert.equal(await playback.finished, 'cancelled')
  assert.deepEqual(testScene.recorded, ['restore'])
  const abort = new AbortController()
  const pending = waitForCutscene(60_000, abort.signal)
  abort.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})

test('a shared opening requires agreement from every active player', () => {
  const state: SharedCutsceneState = {
    runId: 'run', playbackId: 'playback', cutsceneId: 'opening', cutsceneRevision: 3, version: 2,
    status: 'playing', actionIndex: 2, firstAction: 0, startedAt: 0, cueAt: 0,
    activePlayerIds: ['a', 'b', 'c'], readyPlayerIds: [], replayEligible: true, skipVoterIds: ['a', 'a', 'b', 'offline'],
  }
  assert.equal(unanimousCutsceneSkip(state), false)
  assert.equal(unanimousCutsceneSkip({ ...state, skipVoterIds: ['a', 'b', 'c'] }), true)
  assert.equal(unanimousCutsceneSkip({ ...state, activePlayerIds: [] }), false)
  assert.equal(unanimousCutsceneSkip({ ...state, status: 'complete', skipVoterIds: ['a', 'b', 'c'] }), false)
})

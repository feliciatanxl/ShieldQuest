import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { minimartMystery } from '../../../src/chapters/minimartMystery'
import { missionTime } from '../../../src/chapters/timer'
import { parseRequest, type Intent, type ServerEvent } from '../../../src/multiplayer/protocol'
import { presets } from '../../../src/state/avatar'
import type { Point } from '../../../src/state/saveGame'
import type { WorldLocation } from '../../../src/multiplayer/movement'
import type { StoryFixture } from '../src/chapterStory'
import { MemoryStore } from '../src/memory'
import { motionKey, replace, roomKey, type Mutation, type Room } from '../src/model'
import { LobbyService } from '../src/service'
import { walkable } from '../src/worldGeometry'

const chapterId = minimartMystery.id
const profile = (name: string) => ({ name, avatar: presets[0].avatar })
const code = 'ABC234'

class MeasuredStore extends MemoryStore {
  readonly commits: Mutation[][] = []
  override async commit(mutations: Mutation[]) {
    const accepted = await super.commit(mutations)
    if (accepted) this.commits.push(mutations)
    return accepted
  }
}

function roomOf(event: ServerEvent) {
  assert('room' in event && event.room)
  return event.room
}

async function story(fixture?: StoryFixture, viewed: readonly (readonly string[])[] = [[], []]) {
  let now = 10_000
  const store = new MeasuredStore()
  const events: { socket: string; message: ServerEvent }[] = []
  const service = new LobbyService(store, async (socket, message) => { events.push({ socket, message }) }, () => now, () => code, fixture)
  async function send(socket: string, intent: Intent, requestId = randomUUID()) {
    await service.message(socket, JSON.stringify({ ...intent, requestId, v: 1 }))
    const event = events.findLast(item => item.socket === socket && item.message.requestId === requestId)
    assert(event)
    return event.message
  }
  const sockets = viewed.map((_, index) => 'player' + index)
  const sessions = await Promise.all(sockets.map(async socket => {
    const session = await send(socket, { type: 'HELLO' })
    assert(session.type === 'SESSION' && session.credential)
    return { playerId: session.playerId, credential: session.credential }
  }))
  await send(sockets[0], { type: 'CREATE_CHAPTER_ROOM', chapterId, profile: profile('Host') })
  for (const [index, socket] of sockets.slice(1).entries()) {
    await send(socket, { type: 'JOIN_CHAPTER_ROOM', code, chapterId, profile: profile('Teammate ' + index) })
  }
  await Promise.all(sockets.map(socket => send(socket, { type: 'SET_READY', ready: true })))
  const started = roomOf(await send(sockets[0], { type: 'START_GAME', difficulty: 'challenge' })).chapter!
  async function ready(index: number, socket = sockets[index], location: WorldLocation = 'Minimart') {
    return send(socket, { type: 'CHAPTER_SCENE_READY', runId: started.runId, contentRevision: started.contentRevision,
      expectedVersion: started.version, location, viewed: viewed[index] })
  }
  async function durable() {
    const room = await store.get(roomKey(code))
    assert(room?.kind === 'room' && room.chapter)
    return room as Room & { chapter: NonNullable<Room['chapter']> }
  }
  async function pose(index: number, location: WorldLocation, position: Point) {
    assert(walkable(location, position), JSON.stringify(position))
    const playerId = sessions[index].playerId
    const pk = motionKey(started.runId, playerId)
    const prior = await store.get(pk)
    assert(await store.commit([replace(prior, { pk, kind: 'motion', rev: 0, ttl: 999, player: {
      ...position, location, playerId, order: (prior?.kind === 'motion' ? prior.player.order : 0) + 1, moving: false, facing: 'front',
    }, connectionId: sockets[index], sequence: 1, acceptedAt: now, budget: 1 })]))
  }
  async function snapshot(socket = sockets[0]) { return roomOf(await send(socket, { type: 'HEARTBEAT' })).chapter! }
  async function advance(active = sockets) {
    const playback = (await durable()).chapter.cutscene!
    now = Math.max(now, playback.cueAt)
    return Promise.all(active.map(socket => send(socket, { type: 'CUTSCENE_READY', runId: started.runId,
      playbackId: playback.playbackId, actionIndex: playback.actionIndex })))
  }
  async function finish(active = sockets) {
    for (let beat = 0; beat < 10 && (await durable()).chapter.cutscene?.status === 'playing'; beat++) await advance(active)
    assert.notEqual((await durable()).chapter.cutscene?.status, 'playing')
  }
  return { store, events, sockets, sessions, service, send, started, ready, pose, durable, snapshot, advance, finish,
    now: () => now, tick: (ms: number) => { now += ms } }
}

test('scene barrier starts one opening, gates movement and advances only after a current cue quorum', async () => {
  const game = await story(undefined, [['opening:1'], []])
  const [a, b] = game.sockets
  const { runId } = game.started
  assert.equal(roomOf(await game.ready(0)).chapter?.status, 'loading')
  const opening = roomOf(await game.ready(1)).chapter!
  const playback = opening.cutscene!
  assert.equal(opening.status, 'opening')
  assert.equal(playback.replayEligible, false)
  const skip = await game.send(a, { type: 'CUTSCENE_SKIP_VOTE', runId, playbackId: playback.playbackId, agree: true })
  assert(skip.type === 'ERROR' && skip.code === 'REPLAY_REQUIRED')
  const move = await game.send(a, { type: 'CHAPTER_MOVE', runId, sequence: 1, location: 'Minimart', x: 8.02, y: 4.55,
    facing: 'front', moving: false })
  assert(move.type === 'ERROR' && move.code === 'MOVEMENT_UNAVAILABLE')
  const cue = { type: 'CUTSCENE_READY', runId, playbackId: playback.playbackId, actionIndex: playback.actionIndex } as const
  const early = await game.send(a, cue)
  assert(early.type === 'ERROR' && early.code === 'CUE_EARLY')
  game.tick(playback.cueAt - game.now())
  const receipt = randomUUID()
  await game.send(a, cue, receipt)
  await game.send(a, cue, receipt)
  await game.send(a, cue)
  assert.deepEqual((await game.durable()).chapter.cutscene?.readyPlayerIds, [game.sessions[0].playerId])
  await game.service.disconnect(a)
  const resumed = await game.send('new-host', { type: 'RESUME', credential: game.sessions[0].credential! })
  assert.equal(roomOf(resumed).chapter?.cutscene?.actionIndex, playback.actionIndex)
  await game.ready(0, 'new-host')
  const stale = await game.send(a, cue)
  assert(stale.type === 'ERROR' && stale.code === 'SESSION_REQUIRED')
  await game.send(b, cue)
  assert.notEqual((await game.durable()).chapter.cutscene?.actionIndex, playback.actionIndex)
  await game.finish(['new-host', b])
  const finished = await game.snapshot('new-host')
  assert.equal(finished.status, 'investigation')
  assert.deepEqual(finished.investigation.story, ['minimart-briefing-complete'])
  assert.deepEqual(finished.investigation.completedObjectiveIds, ['speak-to-shopkeeper'])
  assert.equal(finished.clock.runningSinceServerMs, game.now())
  assert.equal(finished.clock.limitMs, 600_000)
})

test('unanimous replay skip commits the briefing and a disconnected seat eventually stops blocking playback', async () => {
  const replay = await story(undefined, [['opening:1'], ['opening:1']])
  await Promise.all(replay.sockets.map((_, index) => replay.ready(index)))
  const view = await replay.snapshot()
  const vote = { type: 'CUTSCENE_SKIP_VOTE', runId: view.runId, playbackId: view.cutscene!.playbackId, agree: true } as const
  assert.equal(roomOf(await replay.send(replay.sockets[0], vote)).chapter?.status, 'opening')
  const skipped = roomOf(await replay.send(replay.sockets[1], vote)).chapter!
  assert.equal(skipped.cutscene?.status, 'skipped')
  assert.deepEqual(skipped.investigation.story, ['minimart-briefing-complete'])

  const first = await story()
  await Promise.all(first.sockets.map((_, index) => first.ready(index)))
  await first.service.disconnect(first.sockets[1])
  await first.advance([first.sockets[0]])
  const blocked = (await first.durable()).chapter.cutscene!
  assert.equal(blocked.activePlayerIds.length, 2)
  first.tick(30_000)
  await first.snapshot()
  first.tick(30_000)
  const progressed = (await first.snapshot()).cutscene!
  assert.notEqual(progressed.actionIndex, blocked.actionIndex)
  assert.equal(progressed.activePlayerIds.length, 1)
})

async function collect(fixture?: StoryFixture) {
  const game = await story(fixture, [['opening:1'], ['opening:1'], ['opening:1']])
  const [a, b, c] = game.sockets
  await Promise.all(game.sockets.map((_, index) => game.ready(index)))
  const { runId, cutscene } = await game.snapshot()
  await Promise.all(game.sockets.map(socket => game.send(socket,
    { type: 'CUTSCENE_SKIP_VOTE', runId, playbackId: cutscene!.playbackId, agree: true })))
  const discover = (socket: string, evidence: string, id = randomUUID()) => game.send(socket, { type: 'CHAPTER_DISCOVER', runId, evidence }, id)
  const ask = (socket: string, witness: string, question: string) => game.send(socket, { type: 'CHAPTER_INTERVIEW', runId, witness, question })
  const foreign = await game.send(a, { type: 'CHAPTER_DISCOVER', runId: randomUUID(), evidence: 'stock' })
  assert(foreign.type === 'ERROR' && foreign.code === 'CHAPTER_UNAVAILABLE')
  const elsewhere = await discover(a, 'incident')
  assert(elsewhere.type === 'ERROR' && elsewhere.code === 'OUT_OF_REACH')
  await game.pose(0, 'Minimart', { x: 8.43, y: 6.15 })
  const lockedLog = await discover(a, 'sales')
  assert(lockedLog.type === 'ERROR' && lockedLog.code === 'PREREQUISITES')
  await game.pose(0, 'Minimart', { x: 7.92, y: 4.52 })
  await game.pose(1, 'Minimart', { x: 5.85, y: 5.34 })
  await game.pose(2, 'Minimart', { x: 7.92, y: 4.52 })
  const prior = game.store.commits.length
  const before = (await game.durable()).version
  await Promise.all([discover(a, 'stock'), discover(b, 'display'), discover(c, 'stock')])
  const writes = game.store.commits.slice(prior).flatMap(transaction => transaction.flatMap(mutation =>
    mutation.after?.kind === 'room' ? [mutation.after] : []))
  assert.equal(writes.length, 3)
  assert.equal(new Set(writes.map(room => room.version).filter(version => version > before)).size, 2)
  const records = (await game.snapshot()).investigation
  assert.deepEqual([...records.notebook.discovered].sort(), ['display', 'stock'])
  assert.equal(Object.keys(records.contributors).length, 2)
  const original = records.contributors.stock
  await discover(a, 'stock')
  assert.deepEqual((await game.snapshot()).investigation.contributors.stock, original)
  await game.pose(0, 'Minimart', { x: 8.43, y: 6.15 })
  await game.pose(1, 'Minimart', { x: 7.04, y: 7.18 })
  await game.pose(2, 'Minimart', { x: 4.37, y: 3.31 })
  await Promise.all([discover(a, 'sales'), discover(b, 'incident'), ask(c, 'jun', 'observed')])
  const invalid = await ask(c, 'jun', 'made-up-question')
  assert(invalid.type === 'ERROR' && invalid.code === 'UNKNOWN_QUESTION')
  await game.pose(0, 'Minimart', { x: 8.31, y: 4.32 })
  await game.pose(1, 'Minimart', { x: 4.37, y: 3.31 })
  await Promise.all([ask(c, 'jun', 'heard'), ask(b, 'jun', 'heard')])
  await game.pose(1, 'Neighbourhood', { x: 12.03, y: 10.18 })
  game.tick(4_000)
  return { ...game, final: () => Promise.all([ask(a, 'cashier', 'audit'), ask(c, 'jun', 'heard'), discover(b, 'dropped-receipt')]) }
}

test('concurrent evidence and witnesses merge without working around the production SHIELD checkpoint', async () => {
  const game = await collect()
  await game.final()
  const shared = await game.snapshot()
  assert.equal(shared.status, 'shield-checkpoint')
  assert.ok(shared.investigation.completedObjectiveIds.includes('investigate-minimart'))
  assert.ok(shared.investigation.completedObjectiveIds.includes('interview-witnesses'))
  assert.equal(shared.investigation.notebook.interviews.filter(record => record.statement === 'jun-rumour').length, 1)
  assert.equal(shared.investigation.notebook.discovered.includes('jun-clarified'), false)
  assert.equal(shared.cutscene?.cutsceneId, 'opening')
  const stored = (await game.durable()).chapter
  assert.deepEqual(stored.progress?.assessments, {})
  assert.ok(Object.values(stored.seats).every(seat => !Object.keys(seat.assessments).length))
  assert.doesNotMatch(JSON.stringify(shared), /acceptedOrders|requiredEvidence|relevance|assessments/)
  assert.ok(game.store.commits.some(items => items.some(item => item.check && item.pk.startsWith('M#'))))
})

test('the local clarification fixture pauses and resumes the shared overtime clock, with recovery across scenes', async () => {
  const game = await collect('clarification-overtime')
  const [a, b, c] = game.sockets
  await game.final()
  const mid = await game.snapshot()
  assert.equal(mid.status, 'mid-story')
  assert.equal(mid.clock.runningSinceServerMs, null)
  assert(mid.clock.elapsedMs > 600_000)
  await game.service.disconnect(b)
  game.tick(5_000)
  const session = await game.send('returning', { type: 'RESUME', credential: game.sessions[1].credential! })
  assert.equal(roomOf(session).chapter?.cutscene?.playbackId, mid.cutscene?.playbackId)
  const entry = await game.send('returning', { type: 'GET_CHAPTER_ENTRY', runId: mid.runId })
  assert(entry.type === 'ROOM_UPDATED' && entry.chapterSelf?.playerId === game.sessions[1].playerId)
  assert.equal(entry.world?.players.find(player => player.playerId === game.sessions[1].playerId)?.location, 'Neighbourhood')
  assert.equal(roomOf(entry).chapter?.clock.elapsedMs, mid.clock.elapsedMs)
  await game.ready(1, 'returning', 'Neighbourhood')
  await game.finish([a, 'returning', c])
  const done = await game.snapshot()
  assert.equal(done.status, 'shield-checkpoint')
  assert.equal(done.investigation.story.filter(event => event === 'minimart-new-information-reviewed').length, 1)
  assert.equal(done.investigation.notebook.interviews.filter(record => record.statement === 'jun-clarified').length, 1)
  assert.equal(done.clock.elapsedMs, mid.clock.elapsedMs)
  assert.equal(done.clock.runningSinceServerMs, game.now())
  assert.equal(missionTime({ elapsedMs: done.clock.elapsedMs, runningSince: done.clock.runningSinceServerMs },
    done.clock, done.clock.serverNowMs).expired, true)
})

test('chapter action parsing rejects caller identities, coordinates and forged progression', () => {
  const base = { v: 1, requestId: randomUUID(), runId: randomUUID(), type: 'CHAPTER_DISCOVER', evidence: 'stock' }
  assert.ok(parseRequest(base))
  assert.equal(parseRequest({ ...base, playerId: 'forged' }), null)
  assert.equal(parseRequest({ ...base, location: 'Minimart' }), null)
  assert.equal(parseRequest({ ...base, type: 'CHAPTER_COMPLETE_SHIELD' }), null)
})

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cutsceneActionMs, isCutsceneCue, waitForCutscene, type CinematicStage, type CutsceneDefinition } from '../chapters/cutscene'
import type { SceneStage } from '../game/events'
import type { ChapterStoryIntent, SharedCutsceneState, SharedMissionTimer } from '../multiplayer/chapterContract'
import { CutsceneCue } from './CutsceneCue'
import { Button } from './ui'

export function SharedChapterCutscene({ definition, playback, stage, playerId, online, pending, clock, receivedAt, onIntent }: {
  definition: CutsceneDefinition
  playback: SharedCutsceneState
  stage: SceneStage
  playerId: string
  online: boolean
  pending: boolean
  clock: SharedMissionTimer
  receivedAt: number
  onIntent: (intent: ChapterStoryIntent) => void
}) {
  const { playbackId, runId, actionIndex, firstAction, startedAt, cueAt } = playback
  const [presentedIndex, setPresentedIndex] = useState<number>()
  const renderClock = useRef({ clock, receivedAt })
  renderClock.current = { clock, receivedAt }
  const visual = useRef<{ stage: CinematicStage; cursor: number }>(undefined)

  useLayoutEffect(() => {
    // Players outside the minimart receive the same dialogue over their current scene.
    if (stage.location !== 'Minimart') return
    let cinematic: CinematicStage
    try { cinematic = stage.open(definition.extras) } catch { return }
    visual.current = { stage: cinematic, cursor: 0 }
    return () => {
      visual.current = undefined
      cinematic.restore()
    }
  }, [definition, playbackId, stage])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const local = visual.current
    const now = () => renderClock.current.clock.serverNowMs + performance.now() - renderClock.current.receivedAt
    const cancel = () => controller.abort()
    local?.stage.lifetime.addEventListener('abort', cancel, { once: true })
    async function playBeat() {
      while (local && local.cursor < firstAction) {
        const previous = definition.actions[local.cursor]
        if (!isCutsceneCue(previous) && previous.type !== 'wait' && previous.type !== 'section' &&
          previous.type !== 'story' && previous.type !== 'objective' && previous.type !== 'sound') {
          await local.stage.perform('ms' in previous ? { ...previous, ms: 0 } : previous, signal)
        }
        local.cursor++
      }
      let effectAt = startedAt
      for (const [index, action] of definition.actions.slice(firstAction, actionIndex).entries()) {
        effectAt += cutsceneActionMs(action)
        if (!local) continue
        const absolute = firstAction + index
        if (local.cursor > absolute) continue
        const remaining = Math.min(cutsceneActionMs(action), Math.max(0, effectAt - now()))
        if (action.type === 'wait') await waitForCutscene(remaining, signal)
        else if (!isCutsceneCue(action) && action.type !== 'section' && action.type !== 'story' && action.type !== 'objective') {
          if (action.type !== 'sound' || effectAt >= now() - 150) {
            await local.stage.perform('ms' in action ? { ...action, ms: remaining } : action, signal)
          }
        }
        local.cursor++
      }
    }
    async function show() {
      try { await playBeat() } catch { if (signal.aborted) return }
      try {
        await waitForCutscene(Math.max(0, cueAt - now()) + 30, signal)
        setPresentedIndex(actionIndex)
      } catch { /* The server advanced or the Phaser scene closed. */ }
    }
    void show()
    return () => {
      local?.stage.lifetime.removeEventListener('abort', cancel)
      cancel()
    }
  }, [actionIndex, cueAt, definition, firstAction, playbackId, stage, startedAt])

  const action = definition.actions[actionIndex]
  const ready = playback.readyPlayerIds.filter(id => playback.activePlayerIds.includes(id)).length
  const selfReady = playback.readyPlayerIds.includes(playerId)
  const canAct = online && !pending && playback.activePlayerIds.includes(playerId)
  const skipVote = playback.skipVoterIds.includes(playerId)
  return <>
    {playback.replayEligible && <div className="shared-cutscene-vote dark-panel">
      <Button className="secondary" disabled={!canAct} aria-pressed={skipVote}
        onClick={() => onIntent({ type: 'CUTSCENE_SKIP_VOTE', runId, playbackId, agree: !skipVote })}>
        {skipVote ? 'Withdraw Skip Vote' : 'Vote to Skip'}
      </Button>
      <small role="status">{playback.skipVoterIds.filter(id => playback.activePlayerIds.includes(id)).length}/{playback.activePlayerIds.length} votes to skip</small>
    </div>}
    {presentedIndex === actionIndex && isCutsceneCue(action) && <CutsceneCue waiting={`Waiting for teammates · ${ready}/${playback.activePlayerIds.length} ready`}
      unavailable={!canAct || selfReady} cue={{ action, advance: () => onIntent({ type: 'CUTSCENE_READY', runId, playbackId, actionIndex }) }} />}
  </>
}

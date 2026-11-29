import type { HotspotId, ResidentId } from '../game/events'
import type { Avatar, Facing } from '../state/avatar'
import type { Point } from '../state/saveGame'

export type CinematicActor = ResidentId | 'player' | `extra:${string}`
export interface CinematicExtra {
  id: `extra:${string}`
  avatar: Avatar
  at: Point
}
export type CameraTarget = { point: Point } | { actor: CinematicActor } | { hotspot: HotspotId }

export type CutscenePresentation =
  | { type: 'dialogue'; speaker: string; text: string; portrait?: ResidentId }
  | { type: 'narration'; text: string }
  | { type: 'title'; eyebrow: string; title: string; subtitle?: string }

export type CinematicEffect =
  | { type: 'move'; actor: CinematicActor; to: Point; ms: number }
  | { type: 'face'; actor: CinematicActor; facing: Facing }
  | { type: 'animate'; actor: CinematicActor; animation: 'idle' | 'walk'; ms: number }
  | { type: 'visibility'; actor: CinematicActor; visible: boolean; silhouette?: boolean }
  | { type: 'pan'; target: CameraTarget; ms: number }
  | { type: 'zoom'; scale: number; ms: number }
  | { type: 'fade'; direction: 'in' | 'out'; ms: number }
  | { type: 'sound'; key: string }

export type CutsceneAction = CutscenePresentation | CinematicEffect
  | { type: 'wait'; ms: number }
  | { type: 'section'; section: 'briefing' }
  | { type: 'story'; event: string }
  | { type: 'objective'; id: string }

export interface CutsceneDefinition {
  id: string
  revision: number
  kind: 'opening' | 'mid-story' | 'ending'
  extras?: readonly CinematicExtra[]
  actions: readonly CutsceneAction[]
}

export interface CinematicStage {
  readonly lifetime: AbortSignal
  perform(effect: CinematicEffect, signal: AbortSignal): Promise<void>
  restore(): void
}

export function isCutsceneCue(action: CutsceneAction | undefined): action is CutscenePresentation {
  return action?.type === 'dialogue' || action?.type === 'narration' || action?.type === 'title'
}

export function cutsceneActionMs(action: CutsceneAction) {
  return 'ms' in action ? action.ms : 0
}

interface CutscenePorts {
  stage: CinematicStage
  present(action: CutscenePresentation, signal: AbortSignal): Promise<void>
  section(section: 'briefing'): void
  story(event: string): void
  objective(id: string): void
}

export function waitForCutscene(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    function abort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

export function playCutscene(definition: CutsceneDefinition, ports: CutscenePorts, canSkip: boolean) {
  const controller = new AbortController()
  const signal = controller.signal
  let intent: 'play' | 'skip' | 'cancel' = 'play'
  let settled = false
  let cursor = 0
  const cancel = () => {
    if (settled) return
    intent = 'cancel'
    controller.abort()
  }
  ports.stage.lifetime.addEventListener('abort', cancel, { once: true })
  if (ports.stage.lifetime.aborted) cancel()

  const finished = Promise.resolve().then(async (): Promise<'complete' | 'skipped' | 'cancelled'> => {
    function commit(action: CutsceneAction) {
      if (action.type === 'story') ports.story(action.event)
      if (action.type === 'objective') ports.objective(action.id)
    }
    try {
      try {
        while (cursor < definition.actions.length) {
          signal.throwIfAborted()
          const action = definition.actions[cursor++]
          switch (action.type) {
            case 'dialogue': case 'narration': case 'title':
              await ports.present(action, signal)
              break
            case 'wait':
              await waitForCutscene(action.ms, signal)
              break
            case 'section':
              ports.section(action.section)
              break
            case 'story': case 'objective':
              commit(action)
              break
            default:
              await ports.stage.perform(action, signal)
          }
        }
      } catch (error) {
        if (!signal.aborted || error !== signal.reason) throw error
      }
      if (intent === 'cancel') return 'cancelled'
      if (intent === 'skip') {
        for (const action of definition.actions.slice(cursor)) commit(action)
        return 'skipped'
      }
      return 'complete'
    } finally {
      settled = true
      ports.stage.lifetime.removeEventListener('abort', cancel)
      ports.stage.restore()
    }
  })

  return {
    finished,
    cancel,
    skip() {
      if (!canSkip || settled || intent !== 'play') return false
      intent = 'skip'
      controller.abort()
      return true
    },
  }
}

export function viewedCutscene(chapterId: string, definition: CutsceneDefinition, save = false) {
  const key = `shieldquest.cutscene:${chapterId}:${definition.id}:${definition.revision}`
  try {
    if (save) localStorage.setItem(key, 'viewed')
    return localStorage.getItem(key) === 'viewed'
  } catch {
    return false
  }
}

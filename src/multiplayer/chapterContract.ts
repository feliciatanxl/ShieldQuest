import type { InvestigationAction, InvestigationState } from '../chapters/investigation'
import type { IndividualChallengeRecord } from '../chapters/shield'
import type { Location } from '../game/locations'
import type { Difficulty } from '../chapters/timer'
import type { PrivateTeamView, TeamView } from './cooperation'
import type { ChapterCompletion } from '../chapters/completion'

export interface ChapterSpawn {
  location: Location
  position: { x: number; y: number }
}

export interface ChapterSessionView {
  runId: string
  chapterId: string
  contentRevision: number
  version: number
  status: 'loading' | 'staged' | 'exploring' | 'opening' | 'investigation' | 'mid-story' | 'shield-checkpoint' | 'ending-ready' | 'ending' | 'completed'
  difficulty: Difficulty
  readyPlayerIds: readonly string[]
  loadDeadline: number
  clock: SharedMissionTimer
  investigation: Pick<SharedInvestigationState, 'notebook' | 'completedObjectiveIds' | 'story'> & {
    contributors: Readonly<Record<string, { playerId: string; name: string }>>
  }
  cutscene?: SharedCutsceneState
  team?: TeamView
  completion?: ChapterCompletion
}

export interface PrivateChapterEntry extends PrivateChallengeResume {
  playerId: string
  spawn: ChapterSpawn
  inventory: readonly string[]
  team?: PrivateTeamView
}

export type ChapterEntryIntent =
  | { type: 'GET_CHAPTER_ENTRY'; runId: string }
  | { type: 'CHAPTER_SCENE_READY'; runId: string; contentRevision: number; expectedVersion: number; location: Location; viewed?: readonly string[] }
export type ChapterStoryIntent =
  | { type: 'CUTSCENE_READY'; runId: string; playbackId: string; actionIndex: number }
  | CutsceneSkipVote
  | { type: 'CHAPTER_DISCOVER'; runId: string; evidence: string }
  | { type: 'CHAPTER_INTERVIEW'; runId: string; witness: string; question: string }
  | { type: 'CHAPTER_RELEASE_ROLES'; runId: string; participantId: string }
export const chapterPlayable = (status: ChapterSessionView['status']) => status === 'investigation' || status === 'shield-checkpoint'

export interface SharedCutsceneState {
  runId: string
  playbackId: string
  cutsceneId: string
  cutsceneRevision: number
  version: number
  status: 'playing' | 'complete' | 'skipped'
  actionIndex: number
  firstAction: number
  startedAt: number
  cueAt: number
  activePlayerIds: readonly string[]
  readyPlayerIds: readonly string[]
  skipVoterIds: readonly string[]
  replayEligible: boolean
}

/** The service derives the voter from their authenticated session and rejects stale playback IDs. */
export interface CutsceneSkipVote {
  type: 'CUTSCENE_SKIP_VOTE'
  runId: string
  playbackId: string
  agree: boolean
}

export function unanimousCutsceneSkip(state: SharedCutsceneState) {
  return state.status === 'playing' && state.replayEligible && state.activePlayerIds.length > 0 &&
    state.activePlayerIds.every(playerId => state.skipVoterIds.includes(playerId))
}

/** All timestamps use the server clock. Clients will render from snapshots without starting their own mission. */
export interface SharedMissionTimer {
  runId: string
  version: number
  serverNowMs: number
  runningSinceServerMs: number | null
  /** Accumulated gameplay through the start of the current interval, or total time when paused. */
  elapsedMs: number
  limitMs: number | null
  warningMs?: number
}

type SceneInteraction = Extract<InvestigationAction, { type: 'discover' | 'interview' }>

/** The authoritative service derives location and validates proximity for scene interactions. */
export type InvestigationIntent =
  | Omit<Extract<SceneInteraction, { type: 'discover' }>, 'location'>
  | Omit<Extract<SceneInteraction, { type: 'interview' }>, 'location'>
  | Exclude<InvestigationAction, SceneInteraction>

export interface SharedInvestigationState {
  runId: string
  version: number
  notebook: Pick<InvestigationState, 'discovered' | 'interviews'>
  completedObjectiveIds: readonly string[]
  story: readonly string[]
  timeline: InvestigationState['timeline']
  board: InvestigationState['board']
  activeCutscene?: SharedCutsceneState
}

/** Accepted changes can be broadcast with a versioned snapshot and scoped to the same run. */
export type InvestigationEvent =
  | { type: 'EVIDENCE_DISCOVERED'; evidenceId: string }
  | { type: 'WITNESS_ANSWER_RECORDED'; answer: InvestigationState['interviews'][number] }
  | { type: 'INVESTIGATION_UPDATED'; snapshot: SharedInvestigationState }

/** The server selects the recipient from the authenticated session, including on resume. */
export interface PrivateChallengeResume {
  runId: string
  assigned: readonly { challengeId: string; componentIds: readonly string[] }[]
  assessments: Readonly<Partial<Record<string, IndividualChallengeRecord>>>
}

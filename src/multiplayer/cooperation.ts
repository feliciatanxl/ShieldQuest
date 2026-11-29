import type { BoardDraft, EvidenceLink, Verdict } from '../chapters/investigation'
import type { ChapterAnswers, ChapterAttempt } from '../chapters/shield'
import type { ShieldCompetency } from '../state/shield'

export interface TeamCard {
  id: string
  bank: string
  label: string
}

export interface TeamClue {
  id: string
  label: string
  text: string
}

export interface TeamSlot {
  id: string
  bank: string
  label: string
  group?: string
}

export type TeamPhase = 'encounter' | 'discussion' | 'assessment' | 'board'
export type TeamPuzzle = 'timeline' | 'ripple' | 'conversation' | 'evidence-board' | 'report'

export interface TeamActivityView {
  id: string
  title: string
  intro: string
  revision: number
  assignmentRevision: number
  phase: TeamPhase
  competency?: ShieldCompetency
  puzzle?: TeamPuzzle
  encounter?: string
  slots: readonly TeamSlot[]
  placements: Readonly<Partial<Record<string, TeamCard>>>
  sharedClues: readonly (TeamClue & { by: string })[]
  assessedIds: readonly string[]
  eligibleIds: readonly string[]
  deadline?: number
  roleRecoveryAvailable?: boolean
  board?: BoardDraft
  attempts: number
  feedback?: string
  contribution?: { by: string; text: string }
}

export type TeamReport = import('../chapters/completion').ChapterReport

export interface TeamView {
  activity?: TeamActivityView
  completed: readonly string[]
  timeline?: readonly string[]
  report?: TeamReport
}

export type AssessmentTask = {
  id: string
  prompt: string
  group?: string
  bank?: string
  choices: readonly { id: string; text: string }[]
}

export type RecordedAttempt = ChapterAttempt & { submittedAt: number }
export interface RecordedAssessment {
  sessionId: string
  runId: string
  participantId: string
  chapterId: string
  competency: ShieldCompetency
  revision: number
  first: RecordedAttempt
  retries: readonly RecordedAttempt[]
}

export interface PrivateAssessmentView {
  id: string
  title: string
  competency: ShieldCompetency
  revision: number
  tasks: readonly AssessmentTask[]
  nextAttempt?: number
  awaitingTeam: boolean
  result?: RecordedAssessment
  feedback?: string
}

export interface PrivateTeamView {
  activityId?: string
  assignmentRevision?: number
  cards: readonly TeamCard[]
  clues: readonly TeamClue[]
  assessment?: PrivateAssessmentView
  history: Readonly<Record<string, PrivateAssessmentView>>
  review?: PrivateAssessmentView
}

type TeamAction = { runId: string; challengeId: string }
type VersionedAction = TeamAction & { expectedVersion: number }

export type TeamBoardEdit =
  | { type: 'select'; evidence: string; selected: boolean }
  | { type: 'link'; pair: EvidenceLink; selected: boolean }
  | { type: 'verdict'; claim: string; verdict: Verdict }

export type CooperationIntent =
  | { type: 'GET_CHAPTER_PRIVATE'; runId: string; challengeId?: string }
  | (TeamAction & { type: 'TEAM_START_ENCOUNTER' })
  | (TeamAction & { type: 'TEAM_RECOVER_ROLES' })
  | (TeamAction & { type: 'TEAM_SHARE_CLUE'; clueId: string })
  | (VersionedAction & {
    type: 'TEAM_CHALLENGE_PLACE'
    slotId: string
    cardId: string
    expectedCardId: string | null
    expectedSourceSlot: string | null
  })
  | (VersionedAction & { type: 'TEAM_CHALLENGE_REVIEW' })
  | (VersionedAction & { type: 'TEAM_BOARD_EDIT'; edit: TeamBoardEdit })
  | (TeamAction & { type: 'INDIVIDUAL_ASSESSMENT_SUBMIT'; revision: number; attempt: number; responses: ChapterAnswers })

export function isCooperationIntent<T extends { type: string }>(value: T): value is Extract<T, CooperationIntent> {
  return value.type === 'GET_CHAPTER_PRIVATE' || value.type === 'INDIVIDUAL_ASSESSMENT_SUBMIT' || value.type.startsWith('TEAM_')
}

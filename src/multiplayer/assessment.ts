import type { ShieldCompetency } from '../state/shield'

export const competencies = ['S', 'H', 'I', 'E', 'L', 'D'] as const
export const assessmentRevision = 1
export const assessmentId = (competency: ShieldCompetency) => 'classroom-minimart-' + competency.toLowerCase()

export type AssessmentQuestion = { id: string; prompt: string; choices: readonly { id: string; text: string }[]; bank?: string }
export type AssessmentForm = { competency: ShieldCompetency; id: string; revision: number; scenario: string;
  questions: readonly AssessmentQuestion[] }
export type AssessmentReceipt = { submitted: ShieldCompetency[]; form?: AssessmentForm }
export type AssessmentIntent =
  | { type: 'GET_CONTROLLED_ASSESSMENT'; runId: string; competency?: ShieldCompetency }
  | { type: 'SUBMIT_CONTROLLED_ASSESSMENT'; runId: string; competency: ShieldCompetency; revision: number; responses: Record<string, string> }

export type AssessmentSummary = {
  admitted: number; started: number; completedAll: number; startedWithoutSubmissions: number; incompleteStarted: number
  practiceParticipants: number; practiceAttempts: number; teamsFormed: number; teamsStarted: number
  teamsCompleted: number; reportsFiled: number; overtimeCount: number; overtimeEligible: number; averageDurationMs: number | null
  expiresAt: number
  competencies: { id: ShieldCompetency; submitted: number; mastered: number; meanCorrect: number | null; maximum: number | null }[]
}
export type ExportKind = 'individual' | 'team'

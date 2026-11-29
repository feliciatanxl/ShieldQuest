import type { Difficulty } from '../chapters/timer'
import type { AssessmentSummary, ExportKind } from './assessment'

export const classroomProtocol = 'shieldquest-classroom'
export const classroomCodePattern = /^[A-HJ-NP-Z2-9]{8}$/
export const classroomSecretPattern = /^[A-Za-z0-9_-]{43}$/
export const classroomIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
export const dashboardRefreshMs = 10_000

export type ClassroomConfig = {
  name: string
  chapterId: string
  difficulty: Difficulty
  participantLimit: number
  teamLimit: number
  teamSize: number
  admissionMinutes: number
}
export type ClassroomStatus = 'draft' | 'admission-open' | 'active' | 'admission-closed' | 'completed' | 'expired'
export type TeamOption = { number: number; participants: number; available: boolean }
export type AdmissionView = { name: string; chapterId: string; open: boolean; status: ClassroomStatus; teamSize: number; teams: TeamOption[];
  assignedTeam?: number; seatExpired?: boolean }
export type ClassroomRef = { id: string; name: string }
export type TeamSummary = {
  id: string
  number: number
  code: string
  participants: number
  connected: number
  stage: string
  elapsedMs: number
  limitMs: number | null
  overtime: boolean
  shieldCompleted: string[]
  reportFiled: boolean
  issues: string[]
}
export type ClassroomSummary = ClassroomConfig & {
  id: string
  code: string
  status: ClassroomStatus
  admissionOpen: boolean
  admissionUntil: number | null
  expiresAt: number
  contentRevision: number
  admitted: number
  connected: number
  activeTeams: number
  completedReports: number
  teamsNeedingHelp: number
  teams: TeamSummary[]
}
export type TeamDetails = {
  summary: TeamSummary
  objective?: string
  activity?: string
  progress?: string
  canClose: boolean
  participants: { id: string; name: string; connected: boolean; waitingForReady: boolean; recoveryUntil?: number;
    rolesReleased: boolean; outstandingRoles: number; canRelease: boolean }[]
}

export type FacilitatorIntent =
  | { type: 'FACILITATOR_LIST' }
  | { type: 'FACILITATOR_CREATE'; config: ClassroomConfig }
  | { type: 'FACILITATOR_CLASSROOM'; classroomId: string }
  | { type: 'FACILITATOR_LIFECYCLE'; classroomId: string; action: 'open' | 'close' | 'end' }
  | { type: 'FACILITATOR_TEAM' | 'FACILITATOR_CLOSE_TEAM'; classroomId: string; roomId: string }
  | { type: 'FACILITATOR_RELEASE'; classroomId: string; roomId: string; participantId: string }
  | { type: 'FACILITATOR_ASSESSMENTS'; classroomId: string }
  | { type: 'FACILITATOR_EXPORT'; classroomId: string; kind: ExportKind; offset: number }

export type ClassroomEvent =
  | { type: 'CLASSROOM_OPTIONS'; admission: AdmissionView }
  | { type: 'CLASSROOM_LIST'; classrooms: ClassroomRef[] }
  | { type: 'CLASSROOM_SUMMARY'; classroom: ClassroomSummary }
  | { type: 'CLASSROOM_TEAM'; team: TeamDetails }
  | { type: 'ASSESSMENT_SUMMARY'; summary: AssessmentSummary }
  | { type: 'ASSESSMENT_EXPORT'; csv: string; next?: number }

export type ClassroomSeat = { code: string; proof: string; team?: number }

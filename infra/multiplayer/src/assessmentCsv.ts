import { assessmentId, competencies, type ExportKind } from '../../../src/multiplayer/assessment'
import type { ReportRow } from './assessmentRecords'

const individualColumns = ['classroom_id', 'room_id', 'run_id', 'participant_id', 'chapter_id', 'chapter_revision', 'competency',
  'assessment_id', 'assessment_revision', 'assessment_mode', 'assessment_stage', 'submission_status', 'first_score',
  'max_score', 'mastery_status', 'first_submitted_at', 'practice_attempt_count']
const teamColumns = ['classroom_id', 'room_id', 'run_id', 'chapter_id', 'chapter_revision', 'difficulty', 'initial_participant_count',
  'final_participant_count', 'mission_started_at', 'mission_completed_at', 'mission_completion_status', 'report_filed',
  'mission_duration_ms', 'overtime', 'completed_activity_count', 'disconnect_count', 'reconnect_count', 'role_handoff_count']

export function csvCell(value: string | number | boolean | undefined) {
  if (value === undefined) return ''
  const raw = String(value)
  const safe = typeof value === 'string' && /^(?:[\t\r\n]|\s*[=+@\-])/.test(raw) ? "'" + raw : raw
  return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe
}

const iso = (time: number | undefined) => time === undefined ? undefined : new Date(time).toISOString()
export const exportPageSize = 10

export function exportCSV(kind: ExportKind, rows: ReportRow[], header: boolean) {
  const lines = header ? [(kind === 'individual' ? individualColumns : teamColumns).join(',')] : []
  for (const row of rows) {
    if (kind === 'individual' && row.kind === 'individual-result') {
      for (const competency of competencies) {
        const first = row.attempts[competency]
        const values = [row.classroomId, row.roomId, row.runId, row.participantId, row.chapterId, row.chapterRevision, competency,
          first?.assessmentId ?? assessmentId(competency), first?.revision ?? row.assessmentRevision, row.mode, row.stage,
          first ? 'submitted' : row.startedAt === undefined ? 'never_started' : 'missing', first?.correct, first?.total,
          first ? first.mastered ? 'mastered' : 'not_mastered' : undefined, iso(first?.submittedAt), row.practiceAttempts[competency] ?? 0]
        lines.push(values.map(csvCell).join(','))
      }
    }
    if (kind === 'team' && row.kind === 'team-result') {
      const values = [row.classroomId, row.roomId, row.runId, row.chapterId, row.chapterRevision, row.difficulty, row.initialCount, row.finalCount,
        iso(row.missionStartedAt), iso(row.completedAt), row.reportFiled ? 'complete' : row.startedAt === undefined ? 'never_started' : 'incomplete',
        row.reportFiled, row.reportFiled ? row.elapsedMs : undefined, row.reportFiled && row.limitMs != null ? row.elapsedMs >= row.limitMs : undefined,
        row.completedActivities.length, row.disconnects, row.reconnects, row.handoffs]
      lines.push(values.map(csvCell).join(','))
    }
  }
  return lines.length ? lines.join('\r\n') + '\r\n' : ''
}

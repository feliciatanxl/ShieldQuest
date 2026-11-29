import type { ShieldCompetency } from '../../../src/state/shield'
import type { Difficulty } from '../../../src/chapters/timer'
import { assessmentRevision, competencies, type AssessmentIntent, type AssessmentSummary, type ExportKind } from '../../../src/multiplayer/assessment'
import { assessmentId } from '../../../src/multiplayer/assessment'
import { connected, replace, ttl, verify, type Member, type Mutation, type Room, type Session, type Store } from './model'
import { controlledForm, gradeControlled } from './controlledForms'

type ResultBase = { pk: string; rev: number; ttl: number; classroomId: string; expiresAt: number }
export type ResultIndex = ResultBase & {
  kind: 'result-index'; name: string; chapterId: string; chapterRevision: number; participants: string[]; rooms: string[]
  assessmentRevision: number
}
type FirstResult = { assessmentId: string; revision: number; submittedAt: number; correct: number; total: number; mastered: boolean }
export type IndividualResult = ResultBase & {
  kind: 'individual-result'; participantId: string; roomId: string; runId?: string; chapterId: string; chapterRevision: number
  mode: 'controlled'; stage: 'in-game'; assessmentRevision: number; startedAt?: number; attempts: Partial<Record<ShieldCompetency, FirstResult>>
  responses?: Partial<Record<ShieldCompetency, Readonly<Record<string, string>>>>; practiceAttempts: Partial<Record<ShieldCompetency, number>>
}
export type TeamResult = ResultBase & {
  kind: 'team-result'; roomId: string; runId?: string; chapterId: string; chapterRevision: number; difficulty: Difficulty
  startedAt?: number; missionStartedAt?: number; completedAt?: number; initialCount: number; finalCount: number
  elapsedMs: number; limitMs?: number | null; completedActivities: string[]; reportFiled: boolean
  disconnects: number; reconnects: number; handoffs: number
}
export type AssessmentRecord = ResultIndex | IndividualResult | TeamResult
export type ReportRow = Omit<IndividualResult, 'responses'> | TeamResult
export const resultIndexKey = (classroomId: string) => 'ER#' + classroomId
export const individualKey = (classroomId: string, participantId: string) => `EI#${classroomId}#${participantId}`
export const teamResultKey = (classroomId: string, roomId: string) => `ET#${classroomId}#${roomId}`

export function makeResultIndex(classroom: { id: string; name: string; chapterId: string; contentRevision: number; expiresAt: number }, days: number): ResultIndex {
  const expiresAt = classroom.expiresAt + days * 86_400_000
  return { kind: 'result-index', pk: resultIndexKey(classroom.id), rev: 0, ttl: ttl(expiresAt), classroomId: classroom.id,
    expiresAt, chapterId: classroom.chapterId, chapterRevision: classroom.contentRevision, name: classroom.name,
    participants: [], rooms: [], assessmentRevision }
}

export function enrollmentWrites(index: ResultIndex, room: Room, participantId: string, newTeam: boolean): Mutation[] {
  const { classroomId, expiresAt, ttl: expires, chapterId, chapterRevision } = index
  const updated: ResultIndex = { ...index, participants: [...index.participants, participantId], rooms: newTeam ? [...index.rooms, room.id] : index.rooms }
  const base = { rev: 0, ttl: expires, classroomId, expiresAt, chapterId, chapterRevision, roomId: room.id }
  const individual: IndividualResult = { ...base, kind: 'individual-result', pk: individualKey(classroomId, participantId), participantId,
    mode: 'controlled', stage: 'in-game', assessmentRevision: index.assessmentRevision, attempts: {}, practiceAttempts: {} }
  const team: TeamResult = { ...base, kind: 'team-result', pk: teamResultKey(classroomId, room.id), difficulty: room.classroom!.difficulty,
    initialCount: 0, finalCount: 0, elapsedMs: 0, completedActivities: [], reportFiled: false, disconnects: 0, reconnects: 0, handoffs: 0 }
  return [replace(index, updated), replace(undefined, individual), ...(newTeam ? [replace(undefined, team)] : [])]
}

export async function readResultIndex(store: Store, classroomId: string, now: number) {
  const index = await store.get(resultIndexKey(classroomId))
  return index?.kind === 'result-index' && index.expiresAt > now ? index : undefined
}

// Record milestones in the same transaction as the room transition, never in the motion path.
export async function resultWrites(store: Store, previous: Room, room: Room, now: number): Promise<Mutation[]> {
  if (!room.classroom?.results || !room.chapter) return []
  const chapter = room.chapter
  const before = previous.chapter
  const started = !before
  const practice: { playerId: string; counts: IndividualResult['practiceAttempts'] }[] = []
  for (const [playerId, seat] of Object.entries(chapter.seats)) {
    const old = before?.seats[playerId]?.teamAssessments
    if (seat.teamAssessments && seat.teamAssessments !== old) {
      const updates = Object.entries(seat.teamAssessments).filter(([id, entry]) => entry && entry !== old?.[id] &&
        entry.retries.length !== (old?.[id]?.retries.length ?? -1))
      if (updates.length) practice.push({ playerId, counts: Object.fromEntries(updates.map(([, entry]) =>
        [entry!.competency, 1 + entry!.retries.length])) })
    }
  }
  const classroomId = room.classroom.id
  const ids = new Set([...practice.map(entry => entry.playerId), ...(started ? Object.keys(chapter.seats) : [])])
  const writes = (await Promise.all([...ids].map(async playerId => {
    const row = await store.get(individualKey(classroomId, playerId))
    if (row?.kind !== 'individual-result' || row.expiresAt <= now) return
    return replace(row, { ...row, ...(started && { startedAt: chapter.startedAt, runId: chapter.runId }),
      practiceAttempts: { ...row.practiceAttempts, ...practice.find(entry => entry.playerId === playerId)?.counts } })
  }))).filter((write): write is Mutation => write !== undefined)
  const oldClock = before?.progress?.clock
  const clock = chapter.progress?.clock
  const reportFiled = !!chapter.team?.report
  const justCompleted = reportFiled && !before?.team?.report
  const clockChanged = oldClock?.runningSince !== clock?.runningSince
  const oldMembers = new Map(previous.members.map(member => [member.id, member]))
  const newMembers = new Map(room.members.map(member => [member.id, member]))
  const disconnects = started ? 0 : previous.members.filter(member => {
    const updated = newMembers.get(member.id)
    return member.offlineAt === undefined && (!updated || updated.offlineAt !== undefined ||
      updated.connectionId !== member.connectionId && !connected(member, now))
  }).length
  const reconnects = started ? 0 : room.members.filter(member => {
    const old = oldMembers.get(member.id)
    return !!old && !connected(old, now) && connected(member, now)
  }).length
  const lastRelease = chapter.roleReleases?.at(-1)
  const oldRelease = before?.roleReleases?.at(-1)
  const released = lastRelease && (lastRelease.at !== oldRelease?.at || lastRelease.participantId !== oldRelease.participantId)
  const activities = chapter.team?.completed ?? []
  if (started || justCompleted || clockChanged || disconnects || reconnects || released ||
    activities.length !== (before?.team?.completed.length ?? 0) || room.status !== previous.status || room.members.length !== previous.members.length) {
    const row = await store.get(teamResultKey(classroomId, room.id))
    if (row?.kind === 'team-result' && row.expiresAt > now) {
      const elapsedMs = (clock?.elapsedMs ?? 0) + (clock?.runningSince == null ? 0 : Math.max(0, now - clock.runningSince))
      writes.push(replace(row, { ...row, runId: chapter.runId, startedAt: chapter.startedAt,
        ...(started && { initialCount: room.members.length }),
        ...(row.missionStartedAt === undefined && clock?.runningSince != null && { missionStartedAt: clock.runningSince }),
        ...(justCompleted && { completedAt: chapter.team!.report!.filedAt }),
        finalCount: row.reportFiled ? row.finalCount : room.members.length,
        elapsedMs: row.reportFiled ? row.elapsedMs : elapsedMs, limitMs: chapter.clock.limitMs, completedActivities: [...activities],
        reportFiled, disconnects: row.disconnects + disconnects, reconnects: row.reconnects + reconnects, handoffs: row.handoffs + Number(!!released) }))
    }
  }
  return writes
}

export async function controlledSubmission(store: Store, session: Session, room: Room, member: Member, intent: AssessmentIntent, now: number) {
  const rejected = (code: string, message: string) => ({ code, message })
  if (!room.classroom?.results) return rejected('ASSESSMENT_UNAVAILABLE', 'Controlled assessments are available in classroom runs.')
  const row = await store.get(individualKey(room.classroom.id, member.id))
  if (row?.kind !== 'individual-result' || row.runId !== intent.runId || row.expiresAt <= now) {
    return rejected('ASSESSMENT_UNAVAILABLE', 'This seat has no matching assessment record.')
  }
  if (row.assessmentRevision !== assessmentRevision) {
    return rejected('ASSESSMENT_REVISION', 'The assessment form for this classroom revision is unavailable.')
  }
  const submitted = competencies.filter(id => !!row.attempts[id])
  if (intent.type === 'GET_CONTROLLED_ASSESSMENT') {
    return { receipt: { submitted, ...(intent.competency && !row.attempts[intent.competency] && { form: controlledForm(intent.competency) }) } }
  }
  if (intent.revision !== row.assessmentRevision) return rejected('ASSESSMENT_REVISION', 'Reopen the assessment to load its current revision.')
  const { competency, responses } = intent
  const prior = row.attempts[competency]
  if (prior) {
    const original = row.responses?.[competency] ?? {}
    if (Object.keys(responses).length !== Object.keys(original).length ||
      Object.entries(responses).some(([id, answer]) => original[id] !== answer)) {
      return rejected('ASSESSMENT_RECORDED', 'Your first submission has already been recorded.')
    }
    return { receipt: { submitted } }
  }
  const scored = gradeControlled(competency, responses, row.assessmentRevision)
  if (!scored) return rejected('ASSESSMENT_RESPONSE', 'Complete every question and use each consequence choice once in its group.')
  const first = { assessmentId: assessmentId(competency), revision: row.assessmentRevision, submittedAt: now,
    correct: scored.correct, total: scored.total, mastered: scored.passed }
  const next: IndividualResult = { ...row, attempts: { ...row.attempts, [competency]: first }, responses: { ...row.responses, [competency]: scored.answers } }
  if (!await store.commit([verify(session), verify(room), replace(row, next)])) return { retry: true as const }
  return { receipt: { submitted: [...submitted, competency] } }
}

export async function resultRows(store: Store, index: ResultIndex, kind: ExportKind, offset = 0, limit = 120) {
  const ids = kind === 'individual' ? index.participants : index.rooms
  const keys = ids.slice(offset, offset + limit).map(id => kind === 'individual'
    ? individualKey(index.classroomId, id) : teamResultKey(index.classroomId, id))
  const rows: ReportRow[] = []
  for (let batch = 0; batch < keys.length; batch += 24) {
    const slice = keys.slice(batch, batch + 24)
    const result = store.getReportRows ? await store.getReportRows(slice) : await Promise.all(slice.map(key => store.get(key)))
    for (const row of result) {
      if ((row?.kind === 'individual-result' || row?.kind === 'team-result') && row.classroomId === index.classroomId) rows.push(row)
    }
  }
  if (rows.length !== keys.length) throw new Error('Incomplete classroom result set.')
  const order = new Map(keys.map((key, position) => [key, position]))
  return rows.sort((a, b) => order.get(a.pk)! - order.get(b.pk)!)
}

export function assessmentSummary(index: ResultIndex, rows: ReportRow[]): AssessmentSummary {
  const people = rows.filter(row => row.kind === 'individual-result')
  const teams = rows.filter(row => row.kind === 'team-result')
  const started = people.filter(row => row.startedAt !== undefined)
  const completed = teams.filter(team => team.reportFiled)
  const timed = completed.filter(team => team.limitMs != null)
  const practiceCount = (row: ReportRow) => row.kind === 'individual-result'
    ? Object.values(row.practiceAttempts).reduce((sum, count) => sum + count, 0) : 0
  return { admitted: index.participants.length, started: started.length,
    completedAll: started.filter(row => competencies.every(id => row.attempts[id])).length,
    startedWithoutSubmissions: started.filter(row => !Object.keys(row.attempts).length).length,
    incompleteStarted: started.filter(row => Object.keys(row.attempts).length < competencies.length).length,
    practiceParticipants: people.filter(row => practiceCount(row) > 0).length,
    practiceAttempts: people.reduce((sum, row) => sum + practiceCount(row), 0),
    teamsFormed: index.rooms.length, teamsStarted: teams.filter(team => team.startedAt !== undefined).length,
    teamsCompleted: completed.length, reportsFiled: completed.length,
    overtimeCount: timed.filter(team => team.elapsedMs >= team.limitMs!).length, overtimeEligible: timed.length,
    averageDurationMs: completed.length ? Math.round(completed.reduce((sum, team) => sum + team.elapsedMs, 0) / completed.length) : null,
    expiresAt: index.expiresAt, competencies: competencies.map(id => {
      const attempts = started.flatMap(row => row.attempts[id] ? [row.attempts[id]] : [])
      const maximum = attempts.length && attempts.every(attempt => attempt.total === attempts[0].total) ? attempts[0].total : null
      return { id, submitted: attempts.length, mastered: attempts.filter(attempt => attempt.mastered).length, maximum,
        meanCorrect: maximum === null ? null : attempts.reduce((sum, attempt) => sum + attempt.correct, 0) / attempts.length }
    }) }
}

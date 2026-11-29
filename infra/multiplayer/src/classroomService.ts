import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { findChapter } from '../../../src/chapters/registry'
import { classroomCodePattern, classroomProtocol, classroomSecretPattern, type ClassroomEvent,
  type ClassroomSummary, type TeamDetails, type TeamOption, type TeamSummary } from '../../../src/multiplayer/classroom'
import { codeAlphabet, type SessionCredential } from '../../../src/multiplayer/protocol'
import { readyOn } from './chapterSession'
import { classroomAdmissionOpen, classroomCodeKey, classroomGateKey, classroomKey, classroomLifetimeMs, classroomRateSettings,
  classroomSessionId, classroomStatus, digest, facilitatorKey, resultRetentionDays, type Classroom, type ClassroomCode,
  type ClassroomGate, type FacilitatorGrant } from './classroomModel'
import type { ClassroomRequest } from './classroomProtocol'
import { closeRoom, connected, connectionKey, graceMs, makeRoom, reconcile, reference, replace, roomKey, sessionKey,
  stageChapter, staleMs, ttl, verify, type Binding, type Member, type Room, type Session, type Store } from './model'
import { defaultChapterRecoveryMs, recoveryUntil, releaseUnavailableRoles } from './recovery'
import { assessmentSummary, enrollmentWrites, makeResultIndex, readResultIndex, resultRows } from './assessmentRecords'
import { chapterResultWrites } from './progression'
import { exportCSV, exportPageSize } from './assessmentCsv'

type Audit = (event: string, fields: Record<string, string | number>) => void
const quiet: Audit = () => {}
const denied = (code: string, message: string) => ({ code, message })
const forbidden = () => denied('CLASSROOM_FORBIDDEN', 'You do not have access to that classroom or team.')
const grantRequired = () => denied('FACILITATOR_REQUIRED', 'That facilitator credential is invalid, revoked or expired.')
const resultsUnavailable = () => denied('RESULTS_UNAVAILABLE', 'Retained results are unavailable for this classroom.')
const unavailable = () => denied('ADMISSION_UNAVAILABLE', 'Admission is unavailable. Check with your facilitator.')
const busy = () => denied('BUSY', 'The classroom is busy. Try again in a moment.')
const pause = (attempt: number) => delay(randomInt(5, 12 + Math.min(attempt * 10, 95)))
const freshCode = (length: number) => Array.from({ length }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join('')
const gateMs = 2 * 60_000
const archiveSeconds = 600
const maxClassroomsPerGrant = 32

export class ClassroomService {
  constructor(
    private readonly store: Store,
    private readonly now: () => number,
    readonly rates = classroomRateSettings(undefined),
    private readonly audit: Audit = quiet,
    private readonly retentionDays = resultRetentionDays(undefined),
  ) {}

  async get(id: string) {
    const item = await this.store.get(classroomKey(id))
    return item?.kind === 'classroom' ? item : undefined
  }

  async gate(connectionId: string) {
    const item = await this.store.get(classroomGateKey(connectionId))
    return item?.kind === 'classroom-gate' ? item : undefined
  }

  private async session(id: string) {
    const item = await this.store.get(sessionKey(id))
    return item?.kind === 'session' && item.expiresAt > this.now() ? item : undefined
  }

  private log(event: string, fields: Record<string, string | number> = {}) {
    this.audit(event, { ...fields, at: this.now() })
  }

  // The upgrade is evaluated before the public IP budget and binds the transport to one seat proof.
  async upgrade(connectionId: string, address: string, header: string) {
    const protocols = header.split(',').map(value => value.trim())
    if (protocols.length !== 2 || protocols[0] !== classroomProtocol) return false
    const now = this.now()
    const ip = digest(address)
    if (!await this.store.allow('CLASS#probe#' + ip, now, this.rates.classroomProbeIp) ||
      !await this.store.allow('CLASS#global', now, this.rates.global)) return false
    const [purpose, identifier, secret, ...extra] = protocols[1].split('.')
    if (extra.length || !secret || !classroomSecretPattern.test(secret)) return false
    let classroomId: string
    let sessionId: string
    if (purpose === 'join' && classroomCodePattern.test(identifier)) {
      const code = await this.store.get(classroomCodeKey(identifier))
      const classroom = code?.kind === 'classroom-code' ? await this.get(code.classroomId) : undefined
      if (!classroom || classroom.expiresAt <= now) {
        this.log('classroom.admission.rejected', { reason: 'unavailable' })
        return false
      }
      classroomId = classroom.id
      sessionId = classroomSessionId(classroomId, secret)
    } else if (purpose === 'resume' && /^[a-f0-9]{64}$/.test(identifier)) {
      const session = await this.session(identifier)
      if (!session?.classroomId || !session.room ||
        !timingSafeEqual(Buffer.from(session.tokenHash, 'hex'), Buffer.from(digest(secret), 'hex'))) return false
      classroomId = session.classroomId
      sessionId = session.id
    } else return false
    if (!await this.store.allow('CLASS#ip#' + classroomId + '#' + ip, now, this.rates.classroomIp) ||
      !await this.store.allow('CLASS#id#' + classroomId, now, this.rates.classroomTotal) ||
      !await this.store.allow('CLASS#seat#' + sessionId, now, this.rates.participant)) return false
    const expiresAt = now + gateMs
    return this.store.commit([replace(undefined, { kind: 'classroom-gate', pk: classroomGateKey(connectionId),
      rev: 0, ttl: ttl(now + 3 * 60 * 60_000), expiresAt, purpose, classroomId, sessionId })])
  }

  private async rooms(classroom: Classroom, selected?: string, full = false) {
    const refs = Object.entries(classroom.teams).filter(([, ref]) => !selected || ref.id === selected)
    return Promise.all(refs.map(async ([number, ref]) => {
      const pk = roomKey(ref.code)
      const raw = !full && this.store.getOperationalRoom ? await this.store.getOperationalRoom(pk, !!selected) : await this.store.get(pk)
      const room = raw?.kind === 'room' && raw.id === ref.id && raw.classroom?.id === classroom.id ? raw : undefined
      return { number: Number(number), ref, room }
    }))
  }

  async options(gate: ClassroomGate) {
    const now = this.now()
    const classroom = await this.get(gate.classroomId)
    if (!classroom || classroom.expiresAt <= now) return unavailable()
    const [rooms, session] = await Promise.all([this.rooms(classroom), this.session(gate.sessionId)])
    const assigned = rooms.find(entry => entry.ref.id === session?.room?.id)
    const assignedRoom = assigned?.room
    const seatExpired = !!assigned && (!assignedRoom || assignedRoom.expiresAt <= now || assignedRoom.status === 'CLOSED' ||
      !assignedRoom.members.some(member => member.sessionId === session?.id &&
        (assignedRoom.status === 'WAITING' || connected(member, now) || now < recoverBy(assignedRoom, member))))
    const open = classroomAdmissionOpen(classroom, now)
    const teams: TeamOption[] = Array.from({ length: classroom.teamLimit }, (_, index) => {
      const number = index + 1
      const entry = rooms.find(candidate => candidate.number === number)
      const count = entry?.room?.members.length ?? 0
      return { number, participants: count, available: open && classroom.participants < classroom.participantLimit &&
        (!entry || !!entry.room && entry.room.status === 'WAITING' && entry.room.expiresAt > now && count < classroom.teamSize) }
    })
    return { type: 'CLASSROOM_OPTIONS', admission: { name: classroom.name, chapterId: classroom.chapterId, open, status: classroomStatus(classroom, now),
      teamSize: classroom.teamSize, teams, ...(assigned && { assignedTeam: assigned.number, seatExpired }) } } satisfies ClassroomEvent
  }

  async join(connectionId: string, gate: ClassroomGate, request: Extract<ClassroomRequest, { type: 'CLASSROOM_JOIN' }>) {
    if (gate.sessionId !== classroomSessionId(gate.classroomId, request.proof)) return unavailable()
    const credential: SessionCredential = { sessionId: gate.sessionId, resumeToken: request.proof }
    for (let attempt = 0; attempt < 18; attempt++) {
      const now = this.now()
      const [classroom, existing] = await Promise.all([this.get(gate.classroomId), this.session(gate.sessionId)])
      if (existing?.classroomId === gate.classroomId) return { credential, resume: true as const }
      const reject = (reason: string, message: string) => {
        this.log('classroom.admission.rejected', { classroomId: gate.classroomId, reason })
        return denied(reason, message)
      }
      if (!classroom || !classroomAdmissionOpen(classroom, now) || gate.expiresAt <= now) {
        return reject('ADMISSION_UNAVAILABLE', 'Admission is closed. Ask your facilitator for help.')
      }
      const chapter = findChapter(classroom.chapterId)
      if (!chapter?.modes.includes('classroom') || chapter.multiplayer.contentRevision !== classroom.contentRevision)
        return reject('CHAPTER_UNAVAILABLE', 'This classroom chapter is unavailable.')
      if (classroom.participants >= classroom.participantLimit) return reject('CLASSROOM_FULL', 'This classroom is full.')
      if (request.team > classroom.teamLimit) return reject('TEAM_UNAVAILABLE', 'Choose an available team.')
      const ref = classroom.teams[request.team]
      const [entry] = ref ? await this.rooms(classroom, ref.id, true) : []
      const previous = entry?.room
      if (ref && (!previous || previous.status !== 'WAITING' || previous.expiresAt <= now || previous.members.length >= classroom.teamSize)) {
        return reject('TEAM_UNAVAILABLE', 'That team is unavailable. Check the team list and choose another.')
      }
      const expiresAt = classroom.expiresAt
      const session: Session = { kind: 'session', pk: sessionKey(gate.sessionId), rev: 0, ttl: ttl(expiresAt),
        id: gate.sessionId, playerId: randomUUID(), classroomId: classroom.id,
        connectionId, expiresAt, tokenHash: digest(request.proof), recent: [] }
      const member: Member = { id: session.playerId, sessionId: session.id, connectionId, lastSeen: now, ready: false,
        avatar: request.avatar, name: 'Student ' + (classroom.participants + 1), role: previous ? 'guest' : 'host' }
      const room: Room = previous ? { ...previous, members: [...previous.members, member], version: previous.version + 1 } : {
        ...makeRoom(randomUUID(), freshCode(6), member, now, classroom.chapterId),
        expiresAt: Math.min(expiresAt, now + 30 * 60_000), ttl: ttl(Math.min(expiresAt, now + 30 * 60_000)) + archiveSeconds,
        classroom: { id: classroom.id, team: request.team, teamSize: classroom.teamSize, difficulty: classroom.difficulty, expiresAt,
          ...(classroom.results && { results: true as const }) },
      }
      session.room = reference(room)
      const binding: Binding = { kind: 'binding', pk: connectionKey(connectionId), rev: 0, ttl: session.ttl,
        sessionId: session.id, connectedAt: now, lastActivity: now }
      const updated = { ...classroom, participants: classroom.participants + 1,
        teams: ref ? classroom.teams : { ...classroom.teams, [request.team]: session.room } }
      const results = classroom.results ? await readResultIndex(this.store, classroom.id, now) : undefined
      if (classroom.results && !results) return unavailable()
      if (await this.store.commit([replace(classroom, updated), replace(previous, room), replace(undefined, session),
        replace(undefined, binding), replace(gate, { ...gate, purpose: 'used' }),
        ...(results ? enrollmentWrites(results, room, member.id, !previous) : [])])) {
        const fields = { classroomId: classroom.id, roomId: room.id, participantId: member.id }
        this.log('classroom.participant.admitted', fields)
        this.log('classroom.team.assigned', { ...fields, team: request.team })
        return { credential, room, playerId: member.id }
      }
      await pause(attempt)
    }
    return busy()
  }

  private async grant(secret: string) {
    const grant = await this.store.get(facilitatorKey(secret))
    return grant?.kind === 'facilitator' && grant.revokedAt === undefined && grant.expiresAt > this.now() ? grant : undefined
  }

  private async create(grant: FacilitatorGrant, request: Extract<ClassroomRequest, { type: 'FACILITATOR_CREATE' }>) {
    const now = this.now()
    const signature = digest(JSON.stringify(request.config))
    const receipt = grant.creationReceipts[request.requestId]
    if (receipt) {
      if (receipt.signature !== signature) return denied('REQUEST_REUSED', 'This request identifier was already used.')
      const known = await this.get(receipt.id)
      return known ? this.summary(known) : forbidden()
    }
    if (grant.classrooms.length >= maxClassroomsPerGrant) return denied('CLASSROOM_LIMIT', 'This credential has reached its classroom limit.')
    const definition = findChapter(request.config.chapterId)
    if (!definition?.modes.includes('classroom')) return denied('CHAPTER_UNAVAILABLE', 'This chapter is unavailable for classrooms.')
    const id = randomUUID()
    const code = freshCode(8)
    const expiresAt = now + classroomLifetimeMs
    const classroom: Classroom = { ...request.config, kind: 'classroom', pk: classroomKey(id), rev: 0,
      id, code, ownerId: grant.id, createdAt: now, expiresAt, ttl: ttl(expiresAt) + archiveSeconds,
      teams: {}, participants: 0, contentRevision: definition.multiplayer.contentRevision, results: true }
    const index: ClassroomCode = { kind: 'classroom-code', pk: classroomCodeKey(code), rev: 0,
      ttl: classroom.ttl, classroomId: id }
    const updated = { ...grant, classrooms: [...grant.classrooms, { id, name: classroom.name }],
      creationReceipts: { ...grant.creationReceipts, [request.requestId]: { signature, id } } }
    if (!await this.store.commit([replace(grant, updated), replace(undefined, classroom), replace(undefined, index),
      replace(undefined, makeResultIndex(classroom, this.retentionDays))])) return
    this.log('classroom.created', { classroomId: id, facilitatorId: grant.id })
    return this.summary(classroom)
  }

  async operate(request: Exclude<ClassroomRequest, { type: 'CLASSROOM_OPTIONS' | 'CLASSROOM_JOIN' }>,
    publishRoom: (room: Room) => Promise<void>) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const grant = await this.grant(request.secret)
      if (!grant) return grantRequired()
      const now = this.now()
      if (attempt === 0 && !await this.store.allow('MSG#facilitator#' + grant.id, now, 60)) {
        return denied('THROTTLED', 'Wait a moment before refreshing classroom information.')
      }
      if (attempt === 0) this.log('classroom.facilitator.access', { facilitatorId: grant.id, operation: request.type,
        ...('classroomId' in request && { classroomId: request.classroomId }) })
      if (request.type === 'FACILITATOR_LIST') {
        return { type: 'CLASSROOM_LIST', classrooms: grant.classrooms } satisfies ClassroomEvent
      }
      if (request.type === 'FACILITATOR_CREATE') {
        const created = await this.create(grant, request)
        if (created) return created
        await pause(attempt)
        continue
      }
      if (!grant.classrooms.some(entry => entry.id === request.classroomId)) return forbidden()
      if (request.type === 'FACILITATOR_ASSESSMENTS' || request.type === 'FACILITATOR_EXPORT') {
        const index = await readResultIndex(this.store, request.classroomId, now)
        if (!index) return resultsUnavailable()
        const rows = request.type === 'FACILITATOR_ASSESSMENTS'
          ? (await Promise.all([resultRows(this.store, index, 'individual'), resultRows(this.store, index, 'team')])).flat()
          : await resultRows(this.store, index, request.kind, request.offset, exportPageSize)
        const [latestGrant, latestIndex] = await Promise.all([
          this.grant(request.secret), readResultIndex(this.store, request.classroomId, this.now()),
        ])
        if (!latestGrant) return grantRequired()
        if (!latestGrant.classrooms.some(entry => entry.id === request.classroomId)) return forbidden()
        if (!latestIndex) return resultsUnavailable()
        if (latestIndex.rev !== index.rev && request.type === 'FACILITATOR_ASSESSMENTS') continue
        if (request.type === 'FACILITATOR_ASSESSMENTS') return {
          type: 'ASSESSMENT_SUMMARY', summary: assessmentSummary(index, rows),
        } satisfies ClassroomEvent
        this.log('classroom.results.exported', { classroomId: index.classroomId, facilitatorId: grant.id, kind: request.kind, offset: request.offset })
        const next = request.offset + exportPageSize
        return { type: 'ASSESSMENT_EXPORT', csv: exportCSV(request.kind, rows, request.offset === 0),
          ...(next < (request.kind === 'individual' ? index.participants.length : index.rooms.length) && { next }) } satisfies ClassroomEvent
      }
      const classroom = await this.get(request.classroomId)
      if (!classroom) return forbidden()
      if (request.type === 'FACILITATOR_CLASSROOM') return this.summary(classroom)
      if (request.type === 'FACILITATOR_LIFECYCLE') {
        if (classroom.expiresAt <= now || classroom.endedAt !== undefined) {
          if (request.action === 'end' && classroom.endedAt !== undefined) return this.summary(classroom)
          return denied('CLASSROOM_ENDED', 'This classroom has ended.')
        }
        if (request.action === 'open' && classroomAdmissionOpen(classroom, now) ||
          request.action === 'close' && classroom.admissionUntil !== undefined && !classroomAdmissionOpen(classroom, now)) {
          return this.summary(classroom)
        }
        const next = { ...classroom, admissionUntil: request.action === 'open'
          ? Math.min(now + classroom.admissionMinutes * 60_000, classroom.expiresAt) : now,
        ...(request.action === 'end' && { endedAt: now }) }
        if (await this.store.commit([verify(grant), replace(classroom, next)])) {
          this.log(request.action === 'open' ? 'classroom.admission.opened' : request.action === 'close'
            ? 'classroom.admission.closed' : 'classroom.completed', { classroomId: classroom.id, facilitatorId: grant.id })
          return this.summary(next)
        }
      } else {
        const [entry] = await this.rooms(classroom, request.roomId, request.type !== 'FACILITATOR_TEAM')
        if (!entry) return forbidden()
        if (request.type === 'FACILITATOR_TEAM') return detail(entry.number, entry.ref, entry.room, now)
        const previous = entry.room
        if (!previous) return denied('TEAM_UNAVAILABLE', 'This team room has expired.')
        if (classroom.expiresAt <= now) return denied('CLASSROOM_ENDED', 'This classroom has expired.')
        let next: Room
        if (request.type === 'FACILITATOR_CLOSE_TEAM') {
          if (previous.status === 'CLOSED') return detail(entry.number, entry.ref, previous, now)
          if (!mayClose(previous, now)) return denied('TEAM_STILL_AVAILABLE', 'Wait for all participants to leave and for their recovery windows to end.')
          next = closeRoom(previous, now)
        } else if (request.type === 'FACILITATOR_RELEASE') {
          const current = reconcile(previous, now)
          const target = current.members.find(member => member.id === request.participantId)
          if (target?.rolesReleasedAt !== undefined) return detail(entry.number, entry.ref, current, now)
          if (!target || !canRelease(current, target, now)) return denied('PARTICIPANT_AVAILABLE', 'Only an interrupted seat in an active team can have its roles released.')
          next = stageChapter(releaseUnavailableRoles(current, target, grant.id, now), now)
        } else return forbidden()
        if (await this.store.commit([verify(grant), verify(classroom), replace(previous, next), ...await chapterResultWrites(this.store, previous, next, now)])) {
          this.log(request.type === 'FACILITATOR_RELEASE' ? 'classroom.roles.released' : 'classroom.room.closed',
            { classroomId: classroom.id, facilitatorId: grant.id, roomId: next.id,
              ...(request.type === 'FACILITATOR_RELEASE' && { participantId: request.participantId }) })
          await publishRoom(next)
          return detail(entry.number, entry.ref, next, now)
        }
      }
      await pause(attempt)
    }
    return busy()
  }

  private async summary(classroom: Classroom) {
    const rooms = await this.rooms(classroom)
    const now = this.now()
    const teams = rooms.map(({ number, ref, room }) => {
      const summary = summarize(number, ref, room, now)
      return { ...summary, reportFiled: summary.reportFiled || !!classroom.completedTeamNumbers?.includes(number) }
    })
    const { id, code, name, chapterId, difficulty, participantLimit, teamLimit, teamSize, admissionMinutes, expiresAt, contentRevision } = classroom
    const view: ClassroomSummary = { id, code, name, chapterId, difficulty, participantLimit, teamLimit, teamSize, admissionMinutes,
      expiresAt, contentRevision, admissionUntil: classroomAdmissionOpen(classroom, now) ? classroom.admissionUntil! : null,
      admissionOpen: classroomAdmissionOpen(classroom, now), status: classroomStatus(classroom, now),
      admitted: classroom.participants, connected: teams.reduce((sum, team) => sum + team.connected, 0),
      activeTeams: teams.filter(team => !['waiting', 'closed', 'expired', 'ending-ready', 'completed'].includes(team.stage)).length,
      completedReports: teams.filter(team => team.reportFiled).length, teamsNeedingHelp: teams.filter(team => team.issues.length).length, teams }
    return { type: 'CLASSROOM_SUMMARY', classroom: view } satisfies ClassroomEvent
  }
}

const offlineSince = (member: Member) => member.offlineAt ?? member.lastSeen + staleMs
const recoverBy = (room: Room, member: Member) => room.chapter
  ? recoveryUntil(room.chapter, { ...member, offlineAt: offlineSince(member) }) ?? offlineSince(member) + defaultChapterRecoveryMs
  : offlineSince(member) + graceMs
const mayClose = (room: Room, now: number) => room.status !== 'CLOSED' &&
  room.members.every(member => !connected(member, now) && now >= recoverBy(room, member))
const canRelease = (room: Room, member: Member, now: number) => room.status === 'IN_GAME' && room.expiresAt > now &&
  !!room.chapter && !connected(member, now) && member.rolesReleasedAt === undefined &&
  now < recoverBy(room, member) && room.members.some(peer => connected(peer, now))

function summarize(number: number, ref: { id: string; code: string }, room: Room | undefined, now: number): TeamSummary {
  const chapter = room?.chapter
  const definition = room?.chapterId ? findChapter(room.chapterId) : undefined
  const clock = chapter?.clock
  const runningSince = chapter?.progress ? chapter.progress.clock.runningSince : clock?.runningSinceServerMs
  const elapsedMs = (chapter?.progress?.clock.elapsedMs ?? clock?.elapsedMs ?? 0) +
    (runningSince == null ? 0 : Math.max(0, now - runningSince))
  const stage = !room || room.status !== 'CLOSED' && room.expiresAt <= now ? 'expired'
    : room.status === 'IN_GAME' && chapter ? chapter.status : room.status.toLowerCase()
  const online = room?.members.filter(member => connected(member, now)) ?? []
  const offline = room?.members.filter(member => !connected(member, now)) ?? []
  const issues: string[] = []
  if (room && !['closed', 'expired', 'ending-ready', 'completed'].includes(stage)) {
    if (offline.length) issues.push('Participant disconnected')
    if (room.departed?.length || offline.some(member => now >= recoverBy(room, member))) issues.push('Recovery window expired')
    if (offline.some(member => canRelease(room, member, now) &&
      Object.entries(chapter?.team?.activity?.owners ?? {}).some(([id, owner]) => owner === member.id &&
        !Object.hasOwn(chapter?.team?.activity?.shared ?? {}, id)))) issues.push('Team roles available for handoff')
    if (chapter?.cutscene?.status === 'playing' && offline.some(member => chapter.cutscene?.activePlayerIds.includes(member.id) &&
      !chapter.cutscene.readyPlayerIds.includes(member.id))) issues.push('Cutscene awaiting an offline participant')
    if (stage === 'waiting' && offline.length) issues.push('Team waiting for participants to reconnect')
    if (mayClose(room, now)) issues.push('Room abandoned')
  }
  return { ...ref, number, participants: (room?.members.length ?? 0) + (room?.departed?.length ?? 0), connected: stage === 'closed' || stage === 'expired' ? 0 : online.length,
    stage, elapsedMs, limitMs: clock?.limitMs ?? null, overtime: clock?.limitMs != null && elapsedMs >= clock.limitMs,
    shieldCompleted: definition?.shield?.challenges.filter(item => chapter?.team?.completed.includes(item.id))
      .map(item => item.competency) ?? [], reportFiled: !!chapter?.team?.report, issues }
}

function detail(number: number, ref: { id: string; code: string }, room: Room | undefined, now: number) {
  const chapter = room?.chapter
  const definition = room?.chapterId ? findChapter(room.chapterId) : undefined
  const activity = chapter?.team?.activity
  const shared = Object.keys(activity?.shared ?? {}).length
  const placed = Object.values(activity?.placements ?? {}).filter(Boolean).length
  const completed = chapter?.progress?.completed ?? chapter?.investigation.completedObjectiveIds ?? []
  const objective = definition?.objectives.find(item => !item.optional && !completed.includes(item.id) &&
    (item.after ?? []).every(id => completed.includes(id)))
  const team: TeamDetails = { summary: summarize(number, ref, room, now),
    objective: chapter ? objective?.title : 'Ready up in the team lobby',
    ...(activity && { activity: definition?.shield?.challenges.find(item => item.id === activity.id)?.title ?? activity.id,
      progress: activity.phase + ' · ' + placed + ' placements · ' + shared + ' shared clues' }),
    canClose: !!room && mayClose(room, now),
    participants: [...(room?.members.map(member => {
      const online = room.status !== 'CLOSED' && room.expiresAt > now && connected(member, now)
      return { id: member.id, name: member.name, connected: online,
        waitingForReady: room.status === 'WAITING' ? !online || !member.ready : chapter?.status === 'loading' && !readyOn(chapter.seats?.[member.id], member),
        ...(!online && { recoveryUntil: recoverBy(room, member) }), rolesReleased: member.rolesReleasedAt !== undefined,
        outstandingRoles: Object.entries(activity?.owners ?? {}).filter(([id, owner]) => owner === member.id && !Object.hasOwn(activity?.shared ?? {}, id)).length,
        canRelease: canRelease(room, member, now) }
    }) ?? []), ...(room?.departed ?? []).map(member => ({ id: member.id, name: member.name,
      connected: false, waitingForReady: false, recoveryUntil: member.expiredAt, rolesReleased: member.rolesReleased,
      outstandingRoles: 0, canRelease: false }))] }
  return { type: 'CLASSROOM_TEAM', team } satisfies ClassroomEvent
}

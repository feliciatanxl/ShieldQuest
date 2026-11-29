import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { findChapter } from '../../../src/chapters/registry'
import { chapterPlayable, type PrivateChapterEntry } from '../../../src/multiplayer/chapterContract'
import { isCooperationIntent } from '../../../src/multiplayer/cooperation'
import type { Difficulty } from '../../../src/chapters/timer'
import { createChapterSession, privateChapter, readyOn } from './chapterSession'
import { applyCutsceneIntent, applySharedInvestigation, type StoryFixture } from './chapterStory'
import { applyCooperation } from './cooperation'
import { distance, witnessHotspot } from './worldGeometry'
import { applyMovement, initialWorldPlayer } from './chapterMovement'
import { defaultChapterRecoveryMs, recoveryUntil, releaseUnavailableRoles } from './recovery'
import type { WorldSnapshot } from '../../../src/multiplayer/movement'
import {
  codeAlphabet, parseRequest, protocolVersion, record, type Profile, type Request, type RoomEvent, type ServerEvent,
} from '../../../src/multiplayer/protocol'
import {
  closeRoom, connected, connectionKey, makeRoom, mayStart, reconcile, reference, replace, roomKey, roomPlayerLimits, roomView,
  motionKey, retireClassroomSeats, sessionKey, sessionMs, stageChapter, startingMembers, touchMember, ttl, verify, type Binding, type Member, type Mutation, type Room, type Session, type Store,
} from './model'
import { ClassroomService } from './classroomService'
import { parseClassroomRequest, type ClassroomRequest } from './classroomProtocol'
import { classroomRateSettings, resultRetentionDays } from './classroomModel'
import { controlledSubmission } from './assessmentRecords'
import { chapterResultWrites, cosmeticRequest, guardianIdFromSecret, privateProgression } from './progression'
import { withEquipment } from '../../../src/chapters/cosmetics'
import { mayPlayChapter } from '../../../src/chapters/availability'

type Send = (connectionId: string, event: ServerEvent) => Promise<void>
const sha = (value: string) => createHash('sha256').update(value).digest('hex')
const generateCode = () => Array.from({ length: 6 }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join('')
const retryLimit = 7

export class LobbyService {
  private readonly classroom: ClassroomService

  constructor(
    private readonly store: Store,
    private readonly send: Send,
    private readonly now = Date.now,
    private readonly code = generateCode,
    private readonly fixture?: StoryFixture,
    private readonly chapterRecoveryMs = defaultChapterRecoveryMs,
    rates = classroomRateSettings(undefined),
    private readonly audit?: (event: string, fields: Record<string, string | number>) => void,
    retentionDays = resultRetentionDays(undefined),
  ) {
    this.classroom = new ClassroomService(store, now, rates, audit, retentionDays)
  }

  async allowConnect(origin: string | undefined, address: string, origins: ReadonlySet<string>) {
    return !!origin && origins.has(origin) && this.store.allow('IP#' + sha(address), this.now(), this.classroom.rates.publicIp)
  }

  async allowClassroomConnect(origin: string | undefined, address: string, origins: ReadonlySet<string>, id: string, protocols: string) {
    return !!origin && origins.has(origin) && this.classroom.upgrade(id, address, protocols)
  }

  async message(connectionId: string, raw: string) {
    let request: Request | null = null
    let classroomRequest: ClassroomRequest | undefined
    let classroomRequestId: string | undefined
    if (Buffer.byteLength(raw) <= 2048) {
      try {
        const value: unknown = JSON.parse(raw)
        request = parseRequest(value)
        if (!request && record(value) && value.v === protocolVersion && typeof value.type === 'string' &&
          /^(CLASSROOM|FACILITATOR)_/.test(value.type) && typeof value.requestId === 'string' &&
          /^[A-Za-z0-9_-]{16,64}$/.test(value.requestId)) {
          classroomRequestId = value.requestId
          classroomRequest = parseClassroomRequest(value)
        }
      } catch { /* Invalid JSON is handled below. */ }
    }
    if (request?.type === 'CHAPTER_MOVE') return this.move(connectionId, request)
    if (!await this.store.allow('MSG#' + connectionId, this.now(), 60)) {
      return this.error(connectionId, 'THROTTLED', 'Too many requests. Wait a moment and try again.', request?.requestId ?? classroomRequestId)
    }
    if (classroomRequest) return this.classroomMessage(connectionId, classroomRequest)
    if (!request) return this.error(connectionId, 'INVALID_REQUEST', classroomRequestId
      ? 'Check the classroom fields and try again.' : 'The request or player details were invalid.', classroomRequestId)
    if (request.type === 'HELLO') return this.hello(connectionId, request.requestId, request.guardianSecret)
    if (request.type === 'RESUME') return this.resume(connectionId, request)
    if ((request.type.startsWith('CREATE_') || request.type.startsWith('JOIN_')) &&
      !await this.store.allow('MSG#room#' + connectionId, this.now(), 10)) {
      return this.error(connectionId, 'THROTTLED', 'Wait before trying another room code.', request.requestId)
    }
    for (let attempt = 0; attempt < retryLimit; attempt++) {
      const binding = await this.getBinding(connectionId)
      const session = binding && await this.getSession(binding.sessionId)
      if (!binding || !session || session.connectionId !== connectionId) {
        return this.error(connectionId, 'SESSION_REQUIRED', 'This connection is no longer authenticated.', request.requestId)
      }
      if (await this.apply(connectionId, request, session)) return
    }
    return this.error(connectionId, 'BUSY', 'The room is busy. Try again.', request.requestId)
  }

  private async classroomMessage(connectionId: string, request: ClassroomRequest) {
    const gate = await this.classroom.gate(connectionId)
    const requestId = request.requestId
    if (request.type === 'CLASSROOM_OPTIONS' || request.type === 'CLASSROOM_JOIN') {
      if (!gate || gate.expiresAt <= this.now() || gate.purpose === 'resume') {
        return this.error(connectionId, 'ADMISSION_UNAVAILABLE', 'Open Join Classroom to request a classroom seat.', requestId)
      }
      if (request.type === 'CLASSROOM_JOIN') {
        const result = await this.classroom.join(connectionId, gate, request)
        if ('code' in result) return this.error(connectionId, result.code, result.message, requestId)
        if ('resume' in result) return this.resume(connectionId, { type: 'RESUME', v: 1, requestId, credential: result.credential })
        await this.broadcast('PLAYER_JOINED', result.room, undefined, connectionId)
        return this.send(connectionId, { ...this.header(result.room, requestId), type: 'SESSION',
          playerId: result.playerId, room: this.view(result.room), credential: result.credential })
      }
      const result = await this.classroom.options(gate)
      if ('code' in result) return this.error(connectionId, result.code, result.message, requestId)
      return this.send(connectionId, { ...this.header(null, requestId), type: 'CLASSROOM_RESPONSE', result })
    }
    if (gate || await this.getBinding(connectionId)) {
      return this.error(connectionId, 'FACILITATOR_REQUIRED', 'Use the dedicated facilitator connection.', requestId)
    }
    const result = await this.classroom.operate(request, room =>
      this.broadcast(room.status === 'CLOSED' ? 'ROOM_CLOSED' : 'ROOM_UPDATED', room))
    if ('code' in result) return this.error(connectionId, result.code, result.message, requestId)
    return this.send(connectionId, { ...this.header(null, requestId), type: 'CLASSROOM_RESPONSE', result })
  }

  private async getMotion(runId: string, playerId: string) {
    const record = await this.store.get(motionKey(runId, playerId))
    return record?.kind === 'motion' ? record : undefined
  }

  private async world(room: Room): Promise<WorldSnapshot | undefined> {
    const runId = room.chapter?.runId
    if (!runId || room.status !== 'IN_GAME') return
    const players = await Promise.all(room.members.map(async member => {
      const motion = await this.getMotion(runId, member.id)
      return motion?.player ?? initialWorldPlayer(room, member.id)
    }))
    return { runId, players: players.filter(player => player !== undefined) }
  }

  private async move(connectionId: string, request: Extract<Request, { type: 'CHAPTER_MOVE' }>) {
    for (let attempt = 0; attempt < retryLimit; attempt++) {
      const binding = await this.getBinding(connectionId)
      const session = binding && await this.getSession(binding.sessionId)
      if (!session || session.connectionId !== connectionId) {
        return this.error(connectionId, 'SESSION_REQUIRED', 'This connection is no longer authenticated.', request.requestId)
      }
      const room = await this.roomFor(session)
      const now = this.now()
      const member = room?.members.find(candidate => candidate.sessionId === session.id && candidate.connectionId === connectionId)
      const chapter = room?.chapter
      if (!room || !member || room.status !== 'IN_GAME' || room.expiresAt <= now || chapter?.runId !== request.runId ||
        !chapterPlayable(chapter.status) || !connected(member, now) || !readyOn(chapter.seats[member.id], member)) {
        return this.error(connectionId, 'MOVEMENT_UNAVAILABLE', 'This session cannot move from its current state.', request.requestId)
      }
      const previous = await this.getMotion(chapter.runId, member.id)
      const next = applyMovement(room, member.id, connectionId, previous, request, now)
      if (typeof next === 'string') {
        const player = previous?.player ?? initialWorldPlayer(room, member.id)
        if (!player) return this.error(connectionId, next, 'Movement rejected.', request.requestId)
        return this.send(connectionId, { ...this.header(room, request.requestId), type: 'CHAPTER_MOTION',
          update: { runId: chapter.runId, player, correction: next, sequence: request.sequence } })
      }
      if (!await this.store.commit([verify(session), verify(room), replace(previous, next)])) continue
      const envelope: ServerEvent = { ...this.header(room), type: 'CHAPTER_MOTION',
        update: { runId: chapter.runId, player: next.player } }
      await Promise.all(room.members.filter(peer => peer.id !== member.id && connected(peer, now))
        .map(peer => this.send(peer.connectionId, envelope).catch(() => { /* Heartbeat snapshots recover missed packets. */ })))
      if (request.door) await this.send(connectionId, { ...envelope, requestId: request.requestId,
        update: { ...envelope.update, sequence: request.sequence } })
      return
    }
    await this.error(connectionId, 'BUSY', 'The movement update could not be committed.', request.requestId)
  }

  async disconnect(connectionId: string) {
    const binding = await this.getBinding(connectionId)
    if (!binding) return
    for (let attempt = 0; attempt < retryLimit; attempt++) {
      const session = await this.getSession(binding.sessionId)
      if (!session || session.connectionId !== connectionId) return
      const previous = await this.roomFor(session)
      const member = previous?.members.find(candidate => candidate.sessionId === session.id && candidate.connectionId === connectionId)
      if (!previous || !member || previous.status === 'CLOSED' || member.offlineAt !== undefined) return
      const now = this.now()
      const room = stageChapter({
        ...previous, version: previous.version + 1,
        members: previous.members.map(candidate => candidate === member ? { ...candidate, offlineAt: now, ready: false } : candidate),
      }, now, this.fixture)
      if (await this.store.commit([verify(session), replace(previous, room), ...await chapterResultWrites(this.store, previous, room, now)])) {
        await this.broadcast('PLAYER_CONNECTION_CHANGED', room, undefined, connectionId)
        return
      }
    }
  }

  private async hello(connectionId: string, requestId: string, guardianSecret?: string) {
    if (await this.classroom.gate(connectionId)) {
      return this.error(connectionId, 'CLASSROOM_REQUIRED', 'Use the classroom entry flow on this connection.', requestId)
    }
    const now = this.now()
    const token = randomBytes(32).toString('base64url')
    const id = randomUUID()
    const session: Session = {
      kind: 'session', pk: sessionKey(id), rev: 0, id, playerId: randomUUID(),
      ...(guardianSecret && { guardianId: guardianIdFromSecret(guardianSecret) }),
      tokenHash: sha(token), connectionId, expiresAt: now + sessionMs, ttl: ttl(now + sessionMs), recent: [],
    }
    if (!await this.store.commit([replace(undefined, session), replace(undefined, this.binding(session, connectionId, now))])) {
      return this.error(connectionId, 'ALREADY_AUTHENTICATED', 'This connection already has a session.', requestId)
    }
    await this.send(connectionId, {
      ...this.header(null, requestId), type: 'SESSION', playerId: session.playerId, room: null,
      credential: { sessionId: id, resumeToken: token },
    })
  }

  private async resume(connectionId: string, request: Extract<Request, { type: 'RESUME' }>) {
    for (let attempt = 0; attempt < retryLimit; attempt++) {
      const session = await this.getSession(request.credential.sessionId)
      if (!session || !timingSafeEqual(Buffer.from(session.tokenHash, 'hex'), Buffer.from(sha(request.credential.resumeToken), 'hex'))) {
        return this.error(connectionId, 'SESSION_EXPIRED', 'Your multiplayer session has expired. Create or join another room.', request.requestId)
      }
      const binding = await this.getBinding(connectionId)
      const gate = await this.classroom.gate(connectionId)
      if (session.classroomId ? binding?.sessionId !== session.id &&
        (!gate || gate.expiresAt <= this.now() || gate.sessionId !== session.id || gate.classroomId !== session.classroomId || gate.purpose === 'used')
        : !!gate) {
        return this.error(connectionId, 'SESSION_REQUIRED', 'This connection is scoped to a different session.', request.requestId)
      }
      if (binding && binding.sessionId !== session.id) return this.error(connectionId, 'SESSION_REQUIRED', 'This connection belongs to another session.', request.requestId)
      const previous = await this.roomFor(session)
      const now = this.now()
      const current = previous && reconcile(previous, now, this.fixture)
      const member = current?.status !== 'CLOSED' && current?.members.find(candidate => candidate.sessionId === session.id)
      let updated = current && member ? this.initializeChapter(touchMember(current, member, connectionId, now), now) : current
      const seat = member && updated?.chapter?.seats[member.id]
      if (member && updated?.chapter && seat && !readyOn(seat, { ...member, connectionId })) {
        const reloadUntil = recoveryUntil(updated.chapter, member) ?? now + (updated.chapter.recoveryMs ?? defaultChapterRecoveryMs)
        updated = { ...updated, chapter: { ...updated.chapter, seats: { ...updated.chapter.seats,
          [member.id]: { ...seat, reloadUntil } } } }
      }
      const nextSession = { ...session, connectionId, room: member || session.classroomId ? session.room : undefined }
      const writes = [replace(session, nextSession), replace(binding, this.binding(nextSession, connectionId, now, binding))]
      if (gate && gate.purpose !== 'used') writes.push(replace(gate, { ...gate, purpose: 'used' }))
      if (previous && updated && previous !== updated) {
        writes.push(replace(previous, updated), ...await chapterResultWrites(this.store, previous, updated, now))
      }
      if (!await this.store.commit(writes)) continue
      if (session.connectionId !== connectionId && session.room) {
        this.audit?.('lobby.session.resumed', { at: now, roomId: session.room.id, restored: Number(!!member) })
      }
      const latest = updated?.status === 'STARTING' ? await this.finishStart(updated.code) ?? updated : updated
      if (latest && latest.version !== previous?.version) {
        const type = latest.status === 'CLOSED' ? 'ROOM_CLOSED' : latest.status === 'IN_GAME' && previous?.status === 'STARTING'
          ? 'GAME_STARTED' : 'PLAYER_CONNECTION_CHANGED'
        await this.broadcast(type, latest, undefined, connectionId)
      }
      const room = member && latest?.status !== 'CLOSED' ? latest ?? null : null
      await this.send(connectionId, { ...this.header(room, request.requestId), type: 'SESSION', playerId: session.playerId,
        room: this.view(room), ...(session.classroomId && { credential: request.credential }),
        ...(session.room && !room && { recoveryExpired: true }) })
      return
    }
    return this.error(connectionId, 'BUSY', 'The room is busy. Try reconnecting.', request.requestId)
  }

  private async apply(connectionId: string, request: Exclude<Request, { type: 'HELLO' | 'RESUME' }>, session: Session) {
    const now = this.now()
    const requestId = request.requestId
    if (request.type === 'GET_PROGRESSION') {
      const progression = await privateProgression(this.store, session, now, request.runId)
      await this.send(connectionId, { ...this.header(null, requestId), type: 'GUARDIAN_PROGRESSION', progression })
      return true
    }
    if (request.type === 'BUY_COSMETIC' || request.type === 'EQUIP_COSMETIC') {
      const response = await cosmeticRequest(this.store, session, request, now)
      if (response.retry) return false
      if (response.result) await this.send(connectionId, { ...this.header(null, requestId), type: 'GUARDIAN_PROGRESSION', progression: response.result })
      else await this.error(connectionId, response.code!, response.message!, requestId)
      return true
    }
    const signature = sha(JSON.stringify(request))
    const prior = session.recent.find(receipt => receipt.id === requestId)
    const previous = await this.roomFor(session)
    const current = previous && reconcile(previous, now, this.fixture)
    const member = current?.status !== 'CLOSED' && current?.members.find(candidate => candidate.sessionId === session.id && candidate.connectionId === connectionId)
    const replyError = async (code: string, message: string) => {
      if ((code === 'BOARD_CONFLICT' || code === 'CHALLENGE_CHANGED') && member && previous) {
        await this.reply(connectionId, 'ROOM_UPDATED', previous)
      }
      await this.error(connectionId, code, message, requestId, member && current ? current : null)
      return true
    }
    if (current?.chapter && member && member.offlineAt !== undefined) {
      return replyError('SESSION_REQUIRED', 'Reconnect before taking another chapter action.')
    }

    if (request.type === 'GET_CONTROLLED_ASSESSMENT' || request.type === 'SUBMIT_CONTROLLED_ASSESSMENT') {
      const chapter = current?.chapter
      if (!previous || !current || !member || current.status !== 'IN_GAME' || chapter?.runId !== request.runId ||
        !readyOn(chapter.seats[member.id], member)) return replyError('ASSESSMENT_UNAVAILABLE', 'Enter and confirm your classroom scene first.')
      const result = await controlledSubmission(this.store, session, previous, member, request, now)
      if ('retry' in result) return false
      if ('code' in result) return replyError(result.code, result.message)
      await this.send(connectionId, { ...this.header(current, requestId), type: 'CONTROLLED_ASSESSMENT', assessment: result.receipt })
      return true
    }

    if (prior) {
      if (prior.signature !== signature) return replyError('REQUEST_REUSED', 'This request identifier was already used.')
      if (previous && current && previous !== current) {
        if (!await this.store.commit([verify(session), replace(previous, current), ...await chapterResultWrites(this.store, previous, current, now)])) return false
        if (current.version !== previous.version) await this.broadcast(current.status === 'CLOSED' ? 'ROOM_CLOSED' : 'ROOM_UPDATED',
          current, undefined, connectionId)
      }
      const latest = member && current?.status === 'STARTING'
        ? await this.finishStart(current.code) ?? current : member && current ? current : null
      if (latest?.status === 'IN_GAME' && previous?.status === 'STARTING') await this.broadcast('GAME_STARTED', latest)
      const entry = (request.type === 'GET_CHAPTER_ENTRY' || isCooperationIntent(request)) && latest?.chapter?.runId === request.runId
        ? privateChapter(latest.chapter, session.playerId, this.reviewId(request)) : undefined
      await this.reply(connectionId, 'ROOM_UPDATED', latest, requestId, entry,
        request.type === 'GET_CHAPTER_ENTRY' && entry && latest ? await this.world(latest) : undefined)
      return true
    }

    const creating = request.type === 'CREATE_ROOM' || request.type === 'CREATE_CHAPTER_ROOM'
    const joining = request.type === 'JOIN_ROOM' || request.type === 'JOIN_CHAPTER_ROOM'
    if ((creating || joining) && member) return replyError('ALREADY_IN_ROOM', 'Leave your current room first.')
    const chapterId = 'chapterId' in request ? request.chapterId : undefined
    let event: RoomEvent = 'ROOM_UPDATED'
    let room = current
    let oldRoom = previous
    let nextSession = session
    let replyRoom: Room | null = null
    let entry: PrivateChapterEntry | undefined
    let poseCheck: Mutation | undefined
    let classroomCheck: Mutation | undefined
    if (session.classroomId && (creating || joining || request.type === 'LEAVE_ROOM')) {
      return replyError('CLASSROOM_REQUIRED', 'This seat is assigned to its classroom team.')
    }
    const definition = chapterId ? findChapter(chapterId) : undefined
    const progression = definition && (creating || joining) ? (await privateProgression(this.store, session, now)).profile : undefined
    if (chapterId && (!definition || !mayPlayChapter(definition, 'online', new Set(Object.keys(progression?.chapters ?? {})))))
      return replyError('CHAPTER_LOCKED', 'Complete the prerequisite chapters before joining this adventure.')
    if (creating) {
      const code = this.code()
      oldRoom = undefined
      const host = this.member(session, connectionId, { ...request.profile, avatar: withEquipment(request.profile.avatar, progression) }, 'host', now)
      room = { ...makeRoom(randomUUID(), code, host, now, chapterId), chapterRevision: definition?.multiplayer.contentRevision }
      nextSession = { ...session, room: reference(room) }
      event = 'ROOM_CREATED'
    } else if (joining) {
      oldRoom = await this.getRoom(request.code)
      room = oldRoom && reconcile(oldRoom, now)
      if (!room || room.classroom || room.status === 'CLOSED') return replyError('ROOM_UNAVAILABLE', 'That room code is invalid or has expired.')
      if (room.chapterId !== chapterId) return replyError('ROOM_UNAVAILABLE', 'That room code is for a different adventure.')
      if (room.chapterRevision !== undefined && room.chapterRevision !== definition?.multiplayer.contentRevision)
        return replyError('CHAPTER_UPDATED', 'Create a new room for the updated chapter.')
      if (room.status !== 'WAITING') return replyError('GAME_IN_PROGRESS', 'This room has already started.')
      if (room.members.length >= roomPlayerLimits(room).maxPlayers) {
        return replyError('ROOM_FULL', chapterId ? 'This room is full.' : 'This room already has two players.')
      }
      room = {
        ...room, version: room.version + 1,
        members: [...room.members, this.member(session, connectionId,
          { ...request.profile, avatar: withEquipment(request.profile.avatar, progression) }, 'guest', now)],
      }
      nextSession = { ...session, room: reference(room) }
      event = 'PLAYER_JOINED'
    } else if (!current || !member) {
      if (request.type !== 'HEARTBEAT' && request.type !== 'LEAVE_ROOM') return replyError('ROOM_UNAVAILABLE', 'Your room is no longer available.')
      if (session.room && !session.classroomId) nextSession = { ...session, room: undefined }
      if (current && current !== previous) event = current.status === 'CLOSED' ? 'ROOM_CLOSED' : 'PLAYER_CONNECTION_CHANGED'
    } else if (request.type === 'LEAVE_ROOM') {
      const members = current.members.filter(candidate => candidate.id !== member.id)
      const activeChapter = current.status === 'IN_GAME' && !!current.chapter
      room = (activeChapter ? !members.length : member.role === 'host' || current.status !== 'WAITING') ? closeRoom(current, now)
        : stageChapter({ ...current, version: current.version + 1, members }, now, this.fixture)
      nextSession = { ...session, room: undefined }
      event = room.status === 'CLOSED' ? 'ROOM_CLOSED' : 'PLAYER_LEFT'
    } else {
      room = this.initializeChapter(touchMember(current, member, connectionId, now), now)
      if (request.type === 'GET_CHAPTER_ENTRY' || request.type === 'CHAPTER_SCENE_READY') {
        const chapter = room.chapter
        const seat = chapter?.seats[member.id]
        if (room.status !== 'IN_GAME' || !chapter || chapter.runId !== request.runId || !seat) {
          return replyError('CHAPTER_UNAVAILABLE', 'This connection has no matching chapter run.')
        }
        if (request.type === 'GET_CHAPTER_ENTRY') entry = privateChapter(chapter, member.id)
        else {
          const motion = await this.getMotion(chapter.runId, member.id)
          if (request.contentRevision !== chapter.contentRevision || request.location !== (motion?.player.location ?? seat.spawn.location)) {
            return replyError('SCENE_MISMATCH', 'The loaded scene does not match your chapter entry.')
          }
          // Loading acknowledgements are independent per seat. An older snapshot of this run can still acknowledge it.
          if (request.expectedVersion < chapter.startVersion || request.expectedVersion > room.version) {
            return replyError('INVALID_STATE_VERSION', 'Refresh the chapter state before confirming the scene.')
          }
          if (!readyOn(seat, member)) {
            const definition = room.chapterId && findChapter(room.chapterId)
            const viewed = definition ? definition.cutscenes.flatMap(item => {
              const key = `${item.id}:${item.revision}`
              return request.viewed?.includes(key) ? [key] : []
            }) : []
            room = stageChapter({ ...room, version: room.version + 1, chapter: {
              ...chapter, seats: { ...chapter.seats, [member.id]: { ...seat, readyConnection: connectionId, viewed, reloadUntil: undefined } },
            } }, now, this.fixture)
          }
        }
      }
      if (request.type === 'CHAPTER_RELEASE_ROLES') {
        const chapter = room.chapter
        if (room.status !== 'IN_GAME' || chapter?.runId !== request.runId || !readyOn(chapter.seats[member.id], member)) {
          return replyError('CHAPTER_UNAVAILABLE', 'This connection has no matching ready chapter run.')
        }
        if (room.hostId !== member.id) return replyError('HOST_ONLY', 'Only the current room host can release roles.')
        const target = room.members.find(candidate => candidate.id === request.participantId && candidate.offlineAt !== undefined)
        if (!target) return replyError('PARTICIPANT_AVAILABLE', 'Only an interrupted seat can have its roles released.')
        room = stageChapter(releaseUnavailableRoles(room, target, member.id, now), now, this.fixture)
      }
      if (request.type === 'CUTSCENE_READY' || request.type === 'CUTSCENE_SKIP_VOTE' ||
        request.type === 'CHAPTER_DISCOVER' || request.type === 'CHAPTER_INTERVIEW') {
        const chapter = room.chapter
        const definition = room.chapterId && findChapter(room.chapterId)
        if (room.status !== 'IN_GAME' || !chapter || !definition || chapter.runId !== request.runId ||
          !readyOn(chapter.seats[member.id], member)) return replyError('CHAPTER_UNAVAILABLE', 'This connection has no matching ready chapter run.')
        let updated
        if (request.type === 'CUTSCENE_READY' || request.type === 'CUTSCENE_SKIP_VOTE') {
          updated = applyCutsceneIntent(chapter, member, request, now)
        } else {
          const motion = await this.getMotion(chapter.runId, member.id)
          poseCheck = motion ? verify(motion) : { pk: motionKey(chapter.runId, member.id), check: true }
          updated = applySharedInvestigation(definition, chapter, room.members, member,
            motion?.player ?? initialWorldPlayer(room, member.id), request, now, this.fixture)
        }
        if ('code' in updated) return replyError(updated.code, updated.message)
        if (updated !== chapter) room = stageChapter({ ...room, version: room.version + 1, chapter: updated }, now, this.fixture)
      }
      if (isCooperationIntent(request)) {
        const chapter = room.chapter
        const definition = room.chapterId && findChapter(room.chapterId)
        if (room.status !== 'IN_GAME' || !chapter || !definition || chapter.runId !== request.runId ||
          !readyOn(chapter.seats[member.id], member)) return replyError('CHAPTER_UNAVAILABLE', 'This seat has no matching ready chapter run.')
        if (request.type !== 'GET_CHAPTER_PRIVATE') {
          let nearby = false
          if (request.type === 'TEAM_START_ENCOUNTER') {
            const resident = definition.shield?.challenges.find(challenge => challenge.id === request.challengeId)?.encounter?.resident
            const hotspot = resident && witnessHotspot(resident)
            const motion = await this.getMotion(chapter.runId, member.id)
            const pose = motion?.player ?? initialWorldPlayer(room, member.id)
            poseCheck = motion ? verify(motion) : { pk: motionKey(chapter.runId, member.id), check: true }
            nearby = !!(pose && hotspot && pose.location === hotspot.location && distance(pose, hotspot.at) <= hotspot.radius)
          }
          const updated = applyCooperation(definition, chapter, member, request, now, nearby)
          if ('code' in updated) return replyError(updated.code, updated.message)
          if (updated !== chapter) {
            const privateOnly = request.type === 'INDIVIDUAL_ASSESSMENT_SUBMIT' && request.attempt > 1
            room = stageChapter({ ...room, version: room.version + Number(!privateOnly), chapter: updated }, now, this.fixture)
          }
        }
        if (room.chapter) entry = privateChapter(room.chapter, member.id, this.reviewId(request))
      }
      if (request.type === 'SET_READY') {
        if (room.status !== 'WAITING') return replyError('GAME_IN_PROGRESS', 'Ready status cannot change after the game starts.')
        if (room.members.find(candidate => candidate.id === member.id)?.ready !== request.ready) {
          room = {
            ...room, version: room.version + 1,
            members: room.members.map(candidate => candidate.id === member.id ? { ...candidate, ready: request.ready } : candidate),
          }
          event = 'PLAYER_READY_CHANGED'
        }
      }
      if (request.type === 'START_GAME') {
        if (member.role !== 'host') return replyError('HOST_ONLY', 'Only the host can start the game.')
        if (room.status === 'IN_GAME' && room.chapter) {
          // A repeat start may recover the committed run without changing its identity.
        } else if (!mayStart(current, member.id, now)) {
          const { minPlayers } = roomPlayerLimits(current)
          return replyError('NOT_READY', current.chapterId
            ? `At least ${minPlayers} players must join, and everyone must be connected and ready.`
            : 'Both connected players must be ready to start.')
        } else if (room.chapterId) {
          const chapter = findChapter(room.chapterId)
          if (!chapter?.modes.includes(room.classroom ? 'classroom' : 'online') ||
            room.chapterRevision !== undefined && room.chapterRevision !== chapter.multiplayer.contentRevision)
            return replyError('CHAPTER_UNAVAILABLE', 'This chapter is no longer available for this room.')
          if (room.classroom) {
            const classroom = await this.classroom.get(room.classroom.id)
            if (!classroom || classroom.endedAt !== undefined || classroom.expiresAt <= now ||
              classroom.teams[room.classroom.team]?.id !== room.id ||
              chapter.multiplayer.contentRevision !== classroom.contentRevision) {
              return replyError('CLASSROOM_ENDED', 'This classroom team can no longer start.')
            }
            classroomCheck = classroom.started ? verify(classroom) : replace(classroom, { ...classroom, started: true })
          }
          const members = startingMembers(room, now)
          const started = this.initializeChapter({ ...retireClassroomSeats(room, members, now), members, status: 'IN_GAME' },
            now, room.classroom?.difficulty ?? request.difficulty)
          if (!started.chapter) return replyError('CHAPTER_UNAVAILABLE', 'This chapter is no longer available.')
          room = started
          event = 'GAME_STARTED'
        } else room = { ...room, status: 'STARTING', version: room.version + 1 }
      }
      if (previous && room.version !== previous.version && event === 'ROOM_UPDATED' && room.status === 'WAITING') {
        event = room.members.length < previous.members.length ? 'PLAYER_LEFT' : 'PLAYER_CONNECTION_CHANGED'
      }
    }

    if (request.type !== 'HEARTBEAT') nextSession = { ...nextSession, recent: [...session.recent.slice(-47), { id: requestId, signature }] }
    const writes: Mutation[] = [
      nextSession === session ? verify(session) : replace(session, nextSession),
    ]
    if (room && room !== oldRoom) {
      writes.push(replace(oldRoom, room))
      if (oldRoom) writes.push(...await chapterResultWrites(this.store, oldRoom, room, now))
    }
    if (poseCheck) writes.push(poseCheck)
    if (room?.classroom && room.chapter?.team?.report && !oldRoom?.chapter?.team?.report) {
      const classroom = await this.classroom.get(room.classroom.id)
      if (classroom?.teams[room.classroom.team]?.id === room.id) {
        classroomCheck = replace(classroom, { ...classroom,
          completedTeamNumbers: [...(classroom.completedTeamNumbers ?? []), room.classroom.team] })
      }
    }
    if (classroomCheck) writes.push(classroomCheck)
    if (!await this.store.commit(writes)) return false
    if (room?.status === 'STARTING') {
      const started = await this.finishStart(room.code)
      if (started) room = started
      if (room.status === 'IN_GAME') event = 'GAME_STARTED'
    }
    if (room && (event !== 'ROOM_UPDATED' || room.version !== oldRoom?.version)) {
      await this.broadcast(event, room, undefined, connectionId)
    }
    if (room && (room.status === 'CLOSED' || (nextSession.room?.id === room.id && room.members.some(candidate => candidate.id === session.playerId)))) replyRoom = room
    await this.reply(connectionId, event, replyRoom, requestId, entry,
      replyRoom && (request.type === 'GET_CHAPTER_ENTRY' || request.type === 'HEARTBEAT') ? await this.world(replyRoom) : undefined)
    return true
  }

  private async finishStart(code: string) {
    for (let attempt = 0; attempt < retryLimit; attempt++) {
      const room = await this.getRoom(code)
      if (!room || room.status !== 'STARTING') return room
      const started: Room = this.initializeChapter({ ...room, status: 'IN_GAME', version: room.version + 1 }, this.now())
      if (await this.store.commit([replace(room, started)])) return started
    }
  }

  private reviewId(request: Request) {
    return request.type === 'GET_CHAPTER_PRIVATE' || (request.type === 'INDIVIDUAL_ASSESSMENT_SUBMIT' && request.attempt > 1)
      ? request.challengeId : undefined
  }

  private initializeChapter(room: Room, now: number, difficulty?: Difficulty): Room {
    if (room.status !== 'IN_GAME' || room.chapter || !room.chapterId) return room
    const chapter = findChapter(room.chapterId)
    if (!chapter) return room
    const version = room.version + 1
    return { ...room, version, chapter: createChapterSession(chapter, randomUUID(), room.members, now, version, difficulty, this.chapterRecoveryMs) }
  }

  private member(session: Session, connectionId: string, profile: Profile, role: Member['role'], now: number): Member {
    return { ...profile, id: session.playerId, sessionId: session.id, guardianId: session.guardianId, connectionId, role, lastSeen: now, ready: false }
  }

  private binding(session: Session, connectionId: string, now: number, previous?: Binding): Binding {
    return {
      kind: 'binding', pk: connectionKey(connectionId), rev: 0, ttl: session.ttl,
      sessionId: session.id, connectedAt: previous?.connectedAt ?? now, lastActivity: now,
    }
  }

  private async getBinding(id: string) {
    const entity = await this.store.get(connectionKey(id))
    return entity?.kind === 'binding' ? entity : undefined
  }

  private async getSession(id: string) {
    const entity = await this.store.get(sessionKey(id))
    return entity?.kind === 'session' && entity.expiresAt > this.now() ? entity : undefined
  }

  private async getRoom(code: string) {
    const entity = await this.store.get(roomKey(code))
    return entity?.kind === 'room' ? entity : undefined
  }

  private async roomFor(session: Session) {
    if (!session.room) return
    const room = await this.getRoom(session.room.code)
    if (room?.id !== session.room.id || room.classroom?.id !== session.classroomId) return
    if (room.chapterId && !findChapter(room.chapterId)?.modes.includes(session.classroomId ? 'classroom' : 'online')) return
    return room
  }

  private header(room: Room | null, requestId?: string) {
    return { v: protocolVersion, roomId: room?.id ?? null, stateVersion: room?.version ?? 0, requestId } as const
  }

  private view(room: Room | null) {
    return room ? roomView(room, this.now()) : null
  }

  private async reply(connectionId: string, type: RoomEvent, room: Room | null, requestId?: string, entry?: PrivateChapterEntry, world?: WorldSnapshot) {
    await this.send(connectionId, { ...this.header(room, requestId), type, room: this.view(room),
      ...(entry && { chapterSelf: entry }), ...(world && { world }) })
  }

  private async broadcast(type: RoomEvent, room: Room, requestId?: string, skip?: string) {
    await Promise.all(room.members.filter(member => member.connectionId !== skip && connected(member, this.now()))
      .map(member => this.reply(member.connectionId, type, room, requestId).catch(() => { /* Heartbeats recover missed pushes. */ })))
  }

  private async error(connectionId: string, code: string, message: string, requestId?: string, room: Room | null = null) {
    if (this.audit && (
      ['ASSESSMENT_RESPONSE', 'ASSESSMENT_REVISION', 'RESULTS_UNAVAILABLE', 'FACILITATOR_REQUIRED', 'CLASSROOM_FORBIDDEN'].includes(code) ||
      (['INVALID_REQUEST', 'THROTTLED', 'BUSY', 'BOARD_CONFLICT', 'SESSION_EXPIRED'].includes(code) && randomInt(16) === 0)
    )) {
      this.audit('lobby.request.rejected', { at: this.now(), code, ...(room && { roomId: room.id }) })
    }
    await this.send(connectionId, { ...this.header(room, requestId), type: 'ERROR', code, message })
  }
}

import { heartbeatMs, protocolVersion, record, type Intent, type Request, type RoomView, type ServerEvent, type SessionCredential } from './protocol'
import { nextChapterEntry, nextRoom } from './state'
import type { PrivateChapterEntry } from './chapterContract'
import { isCooperationIntent } from './cooperation'
import { isFacing, isWorldLocation, type MovementPose, type WorldDoor, type WorldPlayer, type WorldUpdate } from './movement'
import { classroomProtocol, type ClassroomSeat } from './classroom'
import type { Avatar } from '../state/avatar'
import type { AssessmentReceipt } from './assessment'
import type { ProgressionReceipt } from '../chapters/rewards'
import { cacheOnlineProgression, guardianSecret } from '../state/guardianStorage'

type Connection = 'connecting' | 'online' | 'reconnecting'
export type LobbyState = {
  connection: Connection
  playerId?: string
  room: RoomView | null
  chapterEntry?: PrivateChapterEntry
  assessment?: AssessmentReceipt
  progression?: ProgressionReceipt
  progressionResponseId?: string
  worldSelf?: WorldPlayer
  clockReceivedAt?: number
  pending?: Intent['type']
  error?: string
  recovery?: 'interrupted' | 'restoring' | 'restored' | 'expired'
}

const roomEvents = new Set(['ROOM_CREATED', 'PLAYER_JOINED', 'PLAYER_LEFT', 'PLAYER_READY_CHANGED',
  'PLAYER_CONNECTION_CHANGED', 'ROOM_UPDATED', 'GAME_STARTED', 'ROOM_CLOSED', 'SESSION', 'ERROR', 'CHAPTER_MOTION', 'CONTROLLED_ASSESSMENT',
  'GUARDIAN_PROGRESSION'])
const request = (intent: Intent, requestId: string = crypto.randomUUID()): Request => ({ ...intent, v: protocolVersion, requestId })
const lobbyStorageKey = (endpoint: string, chapterId?: string) => chapterId
  ? `shieldquest.chapter-lobby:${endpoint}:${chapterId}` : `shieldquest.lobby:${endpoint}`
const classroomLobbyKey = (endpoint: string, code: string) => `shieldquest.classroom-lobby:${endpoint}:${code}`

function readCredential(key: string): SessionCredential | undefined {
  try {
    const credential: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (record(credential) && typeof credential.sessionId === 'string' && typeof credential.resumeToken === 'string') {
      return { sessionId: credential.sessionId, resumeToken: credential.resumeToken }
    }
  } catch { /* An unavailable browser store still allows in-memory reconnection. */ }
}

export function hasChapterCredential(endpoint: string, chapterId: string) {
  return !!readCredential(lobbyStorageKey(endpoint, chapterId))
}

export class LobbyClient {
  private state: LobbyState = { connection: 'connecting', room: null }
  private socket?: WebSocket
  private stopped = false
  private retryTimer?: number
  private watchdog?: number
  private pulse?: number
  private lastMessage = 0
  private failures = 0
  private handshake?: string
  private pending?: Request
  private interruptedAction?: Request
  private pendingSince = 0
  private recentPulse?: { id: string; roomId: string | null }
  private lastPulseAt = -Infinity
  private credential?: SessionCredential
  private worldFrames = new Map<string, WorldUpdate>()
  private worldListeners = new Set<(update: WorldUpdate) => void>()
  private movementSequence = 0
  private readonly storageKey: string
  private readonly guardian?: Promise<string>

  constructor(private readonly endpoint: string, private readonly publish: (state: LobbyState) => void, private readonly left: () => void,
    chapterId?: string, private readonly classroom?: ClassroomSeat & { avatar: Avatar }, progressionOnly = false) {
    this.storageKey = progressionOnly ? `shieldquest.shop-session:${endpoint}`
      : classroom ? classroomLobbyKey(endpoint, classroom.code) : lobbyStorageKey(endpoint, chapterId)
    this.credential = readCredential(this.storageKey)
    if ((chapterId || progressionOnly) && !classroom) this.guardian = guardianSecret(endpoint)
    window.addEventListener('online', this.wake)
    window.addEventListener('offline', this.interrupt)
    document.addEventListener('visibilitychange', this.wake)
    this.connect()
  }

  private update(changes: Partial<LobbyState>) {
    const previousRun = this.state.room?.chapter?.runId
    if (changes.room?.chapter?.clock && changes.room.chapter.clock !== this.state.room?.chapter?.clock) {
      changes.clockReceivedAt = performance.now()
    }
    this.state = { ...this.state, ...changes }
    if (previousRun !== this.state.room?.chapter?.runId) {
      this.worldFrames.clear()
      this.state = { ...this.state, assessment: undefined }
    }
    for (const id of this.worldFrames.keys()) {
      if (!this.state.room?.players.some(player => player.id === id)) this.worldFrames.delete(id)
    }
    this.publish(this.state)
  }

  private connect() {
    if (this.stopped) return
    if (!navigator.onLine) {
      this.update({ connection: 'reconnecting', recovery: this.state.room?.chapter ? 'interrupted' : this.state.recovery })
      return
    }
    let socket: WebSocket
    try {
      const protocols = this.classroom ? [classroomProtocol, this.credential
        ? `resume.${this.credential.sessionId}.${this.credential.resumeToken}`
        : `join.${this.classroom.code}.${this.classroom.proof}`] : undefined
      socket = new WebSocket(this.endpoint, protocols)
    }
    catch {
      this.reconnect()
      return
    }
    this.socket = socket
    this.watchdog = window.setTimeout(() => socket.close(), 10_000)
    socket.onopen = async () => {
      const secret = this.credential ? undefined : await this.guardian
      if (this.socket !== socket) return
      const hello = this.classroom && !this.credential
        ? { type: 'CLASSROOM_JOIN', team: this.classroom.team, proof: this.classroom.proof, avatar: this.classroom.avatar,
          v: protocolVersion, requestId: crypto.randomUUID() }
        : request(this.credential ? { type: 'RESUME', credential: this.credential } : { type: 'HELLO', guardianSecret: secret })
      this.handshake = hello.requestId
      socket.send(JSON.stringify(hello))
    }
    socket.onmessage = message => {
      if (this.socket !== socket) return
      if (typeof message.data !== 'string' || message.data.length > 32_768) return
      let value: unknown
      try { value = JSON.parse(message.data) } catch { return }
      if (!record(value) || value.v !== protocolVersion || typeof value.type !== 'string' || !roomEvents.has(value.type) ||
          !Number.isSafeInteger(value.stateVersion) || (value.roomId !== null && typeof value.roomId !== 'string')) return
      this.receive(value as ServerEvent)
    }
    socket.onclose = () => {
      if (this.socket !== socket) return
      this.clearSocket()
      this.reconnect()
    }
  }

  private receive(event: ServerEvent) {
    this.lastMessage = Date.now()
    if (this.handshake && event.requestId === this.handshake) {
      if (event.type === 'ERROR') {
        if (event.code === 'SESSION_EXPIRED') {
          this.forgetCredential()
          this.pending = undefined
          this.interruptedAction = undefined
          this.update({ room: null, playerId: undefined, chapterEntry: undefined, worldSelf: undefined,
            pending: undefined, recovery: 'expired', error: event.message })
        }
        if (this.classroom && !this.credential) {
          this.clearSocket()
          this.update({ connection: 'online', error: event.message })
          return
        }
        this.socket?.close()
        return
      }
      if (event.type !== 'SESSION' || typeof event.playerId !== 'string') return
      this.handshake = undefined
      window.clearTimeout(this.watchdog)
      const resuming = !!this.credential
      if (event.credential) {
        this.credential = event.credential
        try { sessionStorage.setItem(this.storageKey, JSON.stringify(event.credential)) } catch { /* Optional storage. */ }
      }
      this.failures = 0
      const room = nextRoom(this.state.room, event, true)
      const expired = event.recoveryExpired || (!room && !!this.state.room) || this.state.recovery === 'expired'
      if (!room?.chapter || (this.interruptedAction && 'runId' in this.interruptedAction &&
        this.interruptedAction.runId !== room.chapter.runId)) this.interruptedAction = undefined
      this.update({ connection: 'online', playerId: event.playerId, room,
        chapterEntry: undefined, worldSelf: undefined,
        pending: this.pending?.type, recovery: expired && !room ? 'expired' : room?.chapter && resuming ? 'restoring' : undefined,
        error: expired && !room ? 'Your seat’s recovery period has ended or the room has closed.' : undefined })
      if (this.pending) this.sendPending()
      this.pulse = window.setInterval(() => {
        if (Date.now() - this.lastMessage > heartbeatMs * 2.5 ||
            this.pending && Date.now() - this.pendingSince > heartbeatMs) {
          this.socket?.close()
        } else {
          this.sendPulse()
        }
      }, heartbeatMs)
      return
    }
    if (this.handshake || this.state.connection !== 'online' || event.type === 'SESSION' || event.type === 'CLASSROOM_RESPONSE') return
    if (event.type === 'CHAPTER_MOTION') {
      if (event.roomId === this.state.room?.id) this.publishWorld(event.update)
      return
    }
    const matched = this.pending && this.pending.requestId === event.requestId
    if (event.type === 'ERROR' && event.code === 'SESSION_REQUIRED') {
      this.socket?.close()
      return
    }
    const pending = matched ? this.pending : undefined
    if (matched) this.pending = undefined
    if (event.type === 'CONTROLLED_ASSESSMENT') {
      if (matched && event.roomId === this.state.room?.id) this.update({ assessment: event.assessment, pending: undefined, error: undefined })
      return
    }
    if (event.type === 'GUARDIAN_PROGRESSION') {
      if (matched) {
        if (!this.classroom && this.guardian) cacheOnlineProgression(this.endpoint, event.progression.profile)
        this.update({ progression: event.progression, progressionResponseId: event.requestId, pending: undefined, error: undefined })
      }
      return
    }
    if (event.type === 'ERROR') {
      if (!event.requestId && event.code === 'INVALID_REQUEST' &&
          (this.pending?.type === 'CREATE_CHAPTER_ROOM' || this.pending?.type === 'JOIN_CHAPTER_ROOM' ||
            this.pending?.type === 'GET_CHAPTER_ENTRY' || this.pending?.type === 'CHAPTER_SCENE_READY')) {
        this.pending = undefined
        this.update({ pending: undefined, error: 'This lobby server could not accept a chapter room request. Check that it is up to date.' })
        return
      }
      if (matched || !event.requestId) this.update({ pending: this.pending?.type, error: event.message })
      return
    }
    const pulse = this.recentPulse
    const lostRoom = !!this.state.room && event.room === null && pulse?.id === event.requestId && pulse?.roomId === this.state.room.id
    const room = nextRoom(this.state.room, event, !!matched || lostRoom)
    const requestedEntry = pending?.type === 'GET_CHAPTER_ENTRY'
    const chapterEntry = nextChapterEntry(this.state.chapterEntry, event, room, this.state.playerId,
      requestedEntry || (!!pending && isCooperationIntent(pending)))
    const world = event.world?.runId === room?.chapter?.runId ? event.world : undefined
    const worldSelf = requestedEntry ? world?.players.find(player => player.playerId === this.state.playerId)
      : chapterEntry && this.state.worldSelf
    const restored = !!chapterEntry && !!worldSelf && !!this.state.playerId &&
      room?.chapter?.readyPlayerIds.includes(this.state.playerId)
    if (restored && !this.pending && this.interruptedAction) {
      this.pending = this.interruptedAction
      this.interruptedAction = undefined
      this.sendPending()
    }
    this.update({ room, chapterEntry, worldSelf, pending: this.pending?.type,
      ...(restored && this.state.recovery === 'restoring' && { recovery: 'restored' as const }),
      ...(matched && { error: requestedEntry && !chapterEntry ? 'Your chapter entry could not be restored.' : undefined }),
      ...(lostRoom && { recovery: 'expired' as const, error: 'Your seat’s recovery period has ended or the room has closed.' }),
    })
    if (world) for (const player of world.players) this.publishWorld({ runId: world.runId, player })
    if (pending?.type === 'LEAVE_ROOM') {
      this.stop(true)
      this.left()
    }
  }

  perform(intent: Exclude<Intent, { type: 'HELLO' | 'RESUME' | 'HEARTBEAT' | 'CHAPTER_MOVE' }>, requestId?: string) {
    if (this.stopped || this.pending || this.state.connection !== 'online') return
    this.pending = request(intent, requestId)
    this.update({ pending: intent.type, error: undefined })
    this.sendPending()
  }

  move(runId: string, pose: MovementPose, door?: WorldDoor) {
    if (this.state.connection !== 'online' || this.state.room?.chapter?.runId !== runId ||
      this.socket?.readyState !== WebSocket.OPEN || this.socket.bufferedAmount > 8_192) return
    const sequence = ++this.movementSequence
    const { location, x, y, facing, moving } = pose
    this.send(request({ type: 'CHAPTER_MOVE', runId, sequence, location, x, y, facing, moving, ...(door && { door }) }))
    return sequence
  }

  subscribeWorld(listener: (update: WorldUpdate) => void) {
    this.worldListeners.add(listener)
    for (const frame of this.worldFrames.values()) listener(frame)
    return () => { this.worldListeners.delete(listener) }
  }

  private publishWorld(update: WorldUpdate) {
    const player = update?.player
    const room = this.state.room
    if (!player || !room?.chapter || update.runId !== room.chapter.runId || !room.players.some(seat => seat.id === player.playerId) ||
      !isWorldLocation(player.location) || !isFacing(player.facing) || !Number.isFinite(player.x) || !Number.isFinite(player.y) ||
      !Number.isSafeInteger(player.order) || typeof player.moving !== 'boolean') return
    const previous = this.worldFrames.get(player.playerId)
    if (previous && player.order < previous.player.order) return
    if (!update.correction) {
      if (previous?.player.order === player.order && update.sequence === undefined) return
      this.worldFrames.set(player.playerId, { runId: update.runId, player })
    } else if (player.playerId !== this.state.playerId) return
    for (const listener of this.worldListeners) listener(update)
  }

  private sendPending() {
    if (!this.pending) return
    this.pendingSince = Date.now()
    this.send(this.pending)
  }

  private send(payload: Request) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(payload))
  }

  private clearSocket() {
    window.clearTimeout(this.watchdog)
    window.clearInterval(this.pulse)
    this.handshake = undefined
    this.recentPulse = undefined
    const socket = this.socket
    this.socket = undefined
    if (socket) {
      socket.onopen = socket.onclose = socket.onmessage = null
      if (socket.readyState < WebSocket.CLOSING) socket.close()
    }
  }

  private reconnect() {
    if (this.stopped) return
    if (this.pending && 'runId' in this.pending) {
      if (this.pending.type !== 'GET_CHAPTER_ENTRY' && this.pending.type !== 'GET_CHAPTER_PRIVATE' &&
        this.pending.type !== 'CHAPTER_SCENE_READY') this.interruptedAction = this.pending
      this.pending = undefined
    }
    this.failures++
    this.update({ connection: 'reconnecting', pending: this.pending?.type,
      recovery: this.state.room?.chapter ? 'interrupted' : this.state.recovery })
    if (!navigator.onLine) return
    if (this.classroom && this.failures >= 6) {
      this.update({ error: 'Could not reconnect. Return to Join Classroom and check the team with your facilitator.' })
      return
    }
    const delay = Math.min(8_000, 400 * 2 ** Math.min(this.failures, 5)) * (.6 + Math.random() * .4)
    this.retryTimer = window.setTimeout(() => this.connect(), delay)
  }

  private sendPulse() {
    if (Date.now() - this.lastPulseAt < 3000) return
    this.lastPulseAt = Date.now()
    const pulse = request({ type: 'HEARTBEAT' })
    this.recentPulse = { id: pulse.requestId, roomId: this.state.room?.id ?? null }
    this.send(pulse)
  }

  private interrupt = () => { this.socket?.close() }

  private wake = () => {
    if (this.stopped || document.hidden || !navigator.onLine) return
    if (!this.socket) {
      window.clearTimeout(this.retryTimer)
      this.connect()
    } else if (this.state.connection === 'online' && this.socket.readyState === WebSocket.OPEN) {
      if (Date.now() - this.lastMessage > heartbeatMs * 2.5) this.socket.close()
      else this.sendPulse()
    }
  }

  private forgetCredential() {
    this.credential = undefined
    try { sessionStorage.removeItem(this.storageKey) } catch { /* Optional storage. */ }
  }

  stop(forget = false) {
    this.stopped = true
    window.clearTimeout(this.retryTimer)
    this.clearSocket()
    this.interruptedAction = undefined
    window.removeEventListener('online', this.wake)
    window.removeEventListener('offline', this.interrupt)
    document.removeEventListener('visibilitychange', this.wake)
    if (forget) this.forgetCredential()
  }
}

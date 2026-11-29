import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { heartbeatMs, type RoomView, type ServerEvent, type SessionCredential } from '../../../src/multiplayer/protocol'
import type { WorldPlayer } from '../../../src/multiplayer/movement'
import type { LoadTelemetry } from './telemetry'

export type Outgoing = { type: string; [key: string]: unknown }
type Match = (event: ServerEvent) => boolean
export type Net = { latency: number; jitter: number; random: () => number }
export const noDelay: Net = { latency: 0, jitter: 0, random: () => 0 }

export class Wire {
  private socket?: WebSocket
  private pulse?: ReturnType<typeof setInterval>
  private readonly waiting = new Set<(event?: ServerEvent) => void>()
  private budget = { minute: 0, messages: 0 }
  private nextControl = Promise.resolve()
  room?: RoomView
  playerId?: string
  credential?: SessionCredential
  readonly poses = new Map<string, WorldPlayer>()
  sequence = 0

  constructor(private readonly url: string, private readonly origin: string, readonly metrics: LoadTelemetry,
    private readonly net: Net, private readonly actionBudget = 52) {}

  async open(protocols?: string[]) {
    const started = performance.now()
    this.metrics.count('connectionAttempt')
    const socket = new WebSocket(this.url, protocols, { origin: this.origin, handshakeTimeout: 8000 })
    this.socket = socket
    socket.on('message', raw => this.receive(JSON.parse(raw.toString()) as ServerEvent))
    socket.on('error', () => {})
    socket.on('close', () => {
      if (this.socket !== socket) return
      for (const finish of this.waiting) finish()
    })
    try {
      await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
      this.metrics.count('connectionOpened')
      this.metrics.observation('connection', performance.now() - started)
    } catch (failure) {
      this.metrics.count('connectionFailed')
      throw failure
    }
  }

  receive(event: ServerEvent) {
    if (event.type === 'SESSION') {
      this.playerId = event.playerId
      this.credential = event.credential ?? this.credential
      if (event.room) this.room = event.room
    }
    if ('room' in event && event.room) {
      if (this.room && event.room.id !== this.room.id) throw new Error('Cross-room payload')
      if (!this.room || event.room.version >= this.room.version) this.room = event.room
    }
    if ('world' in event && event.world) {
      if (this.room?.chapter?.runId !== event.world.runId) throw new Error('Cross-run snapshot')
      for (const player of event.world.players) this.setPose(player)
    }
    if (event.type === 'CHAPTER_MOTION') {
      if (this.room?.chapter?.runId !== event.update.runId || !this.room.players.some(player => player.id === event.update.player.playerId)) {
        throw new Error('Cross-run motion')
      }
      this.setPose(event.update.player)
    }
    if ('chapterSelf' in event && event.chapterSelf?.playerId && event.chapterSelf.playerId !== this.playerId) {
      throw new Error('Private entry received by another seat')
    }
    for (const notify of this.waiting) notify(event)
  }

  private setPose(player: WorldPlayer) {
    if ((this.poses.get(player.playerId)?.order ?? -1) <= player.order) this.poses.set(player.playerId, player)
  }

  watch(match: Match, timeout = 8000) {
    let cancel: () => void = () => {}
    const promise = new Promise<ServerEvent>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>
      const cleanup = () => { this.waiting.delete(notify); clearTimeout(timer) }
      const notify = (event?: ServerEvent) => {
        if (event && !match(event)) return
        cleanup()
        if (event) resolve(event)
        else reject(new Error('Socket closed during action'))
      }
      cancel = cleanup
      timer = setTimeout(() => { cleanup(); reject(new Error('Action timeout')) }, timeout)
      this.waiting.add(notify)
    })
    // The caller can race this watcher and cancel a losing branch.
    void promise.catch(() => {})
    return { promise, cancel }
  }

  async send(payload: Outgoing, requestId: string) {
    const ms = this.net.latency + (this.net.jitter ? Math.round(this.net.jitter * this.net.random()) : 0)
    if (ms) await sleep(ms)
    if (this.socket?.readyState !== WebSocket.OPEN) throw new Error('Socket unavailable')
    this.socket.send(JSON.stringify({ ...payload, v: 1, requestId }))
  }

  private takeControl() {
    const work = this.nextControl.then(async () => {
      let minute = Math.floor(Date.now() / 60_000)
      if (this.budget.minute === minute && this.budget.messages >= this.actionBudget) {
        this.metrics.count('controlPacingWindow')
        await sleep((minute + 1) * 60_000 - Date.now() + 100)
        minute = Math.floor(Date.now() / 60_000)
      }
      if (minute !== this.budget.minute) this.budget = { minute, messages: 0 }
      this.budget.messages++
    })
    this.nextControl = work.catch(() => {})
    return work
  }

  async request(intent: Outgoing, options: { id?: string; expected?: string[] } = {}) {
    const requestId = options.id ?? randomUUID()
    const category = intent.type === 'CHAPTER_MOVE' ? 'movement' : intent.type.startsWith('FACILITATOR_') ? 'facilitator'
      : ['HELLO', 'RESUME', 'CLASSROOM_OPTIONS', 'CLASSROOM_JOIN'].includes(intent.type) ? 'admission' : 'control'
    for (let attempt = 0; attempt < 4; attempt++) {
      // Heartbeats use the reserved headroom even while a gameplay action waits for the next window.
      if (intent.type !== 'HEARTBEAT' && intent.type !== 'CHAPTER_MOVE') await this.takeControl()
      const started = performance.now()
      const reply = this.watch(event => event.requestId === requestId)
      let event: ServerEvent
      try {
        await this.send(intent, requestId)
        event = await reply.promise
      } catch (error) {
        reply.cancel()
        const code = error instanceof Error && error.message === 'Action timeout' ? 'TIMEOUT' : 'TRANSPORT'
        this.metrics.rejection(code, code === 'TRANSPORT' && intent.type === 'HEARTBEAT')
        throw error
      }
      this.metrics.observation(category, performance.now() - started)
      if (/^(TEAM_|CHAPTER_DISCOVER$|CHAPTER_INTERVIEW$|CUTSCENE_READY$|INDIVIDUAL_ASSESSMENT_SUBMIT$|SUBMIT_CONTROLLED_ASSESSMENT$)/.test(intent.type)) {
        this.metrics.observation('gameplayActions', performance.now() - started)
      }
      if (event.type !== 'ERROR') return event
      if (options.expected?.includes(event.code)) {
        this.metrics.rejection(event.code, true)
        return event
      }
      if (event.code === 'BUSY' && attempt < 3) {
        this.metrics.count('clientBusyRetry')
        await sleep(40 * (attempt + 1))
        continue
      }
      this.metrics.rejection(event.code, false)
      throw new Error(`${intent.type}: ${event.code}`)
    }
    throw new Error('Control retries exhausted')
  }

  heartbeat() {
    this.pulse ??= setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) void this.request({ type: 'HEARTBEAT' }).catch(() => {})
    }, heartbeatMs).unref()
  }

  async drop() {
    clearInterval(this.pulse)
    this.pulse = undefined
    const socket = this.socket
    this.socket = undefined
    for (const finish of this.waiting) finish()
    if (socket && socket.readyState !== WebSocket.CLOSED) {
      const closed = new Promise(resolve => socket.once('close', resolve))
      socket.terminate()
      await closed
    }
  }
}

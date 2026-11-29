import { classroomProtocol, classroomSecretPattern, type ClassroomEvent, type ClassroomSeat, type FacilitatorIntent } from './classroom'
import { record } from './protocol'

const proofKey = (endpoint: string, code: string) => `shieldquest.classroom-proof:${endpoint}:${code}`

export function classroomSeat(endpoint: string, code: string): ClassroomSeat {
  const key = proofKey(endpoint, code)
  let proof: string | null = null
  try { proof = sessionStorage.getItem(key) } catch { /* Storage can be disabled. */ }
  if (!proof || !classroomSecretPattern.test(proof)) {
    proof = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    try { sessionStorage.setItem(key, proof) } catch { /* This page can still keep the proof in memory. */ }
  }
  return { code, proof }
}

type ClassroomCall = FacilitatorIntent & { secret: string } | { type: 'CLASSROOM_OPTIONS' }

export class ClassroomError extends Error {
  constructor(message: string, readonly code: string) {
    super(message)
  }
}

export class ClassroomClient {
  private socket?: WebSocket
  private opening?: Promise<WebSocket>
  private pending = new Map<string, (event?: unknown) => void>()
  private stopped = false

  constructor(private readonly endpoint: string, private readonly seat?: ClassroomSeat) {}

  private open() {
    if (this.stopped) return Promise.reject(new Error('The connection was closed.'))
    if (this.socket?.readyState === WebSocket.OPEN) return Promise.resolve(this.socket)
    if (this.opening) return this.opening
    const socket = new WebSocket(this.endpoint, this.seat
      ? [classroomProtocol, `join.${this.seat.code}.${this.seat.proof}`] : undefined)
    this.socket = socket
    this.opening = new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => socket.close(), 8_000)
      socket.onopen = () => {
        clearTimeout(timeout)
        this.opening = undefined
        resolve(socket)
      }
      socket.onmessage = message => {
        if (typeof message.data !== 'string' || message.data.length > 32_768) return
        let event: unknown
        try { event = JSON.parse(message.data) } catch { return }
        if (record(event) && event.v === 1 && typeof event.requestId === 'string') this.pending.get(event.requestId)?.(event)
      }
      socket.onclose = () => {
        clearTimeout(timeout)
        this.opening = undefined
        reject(new Error(this.seat
          ? 'Could not open this classroom. Check the code and ask your facilitator whether admission is available.'
          : 'Could not connect to the facilitator service. Try again.'))
        for (const call of this.pending.values()) call()
      }
    })
    return this.opening
  }

  async call(intent: ClassroomCall, requestId: string = crypto.randomUUID()): Promise<ClassroomEvent> {
    const socket = await this.open()
    return new Promise((resolve, reject) => {
      const finish = (value?: unknown) => {
        clearTimeout(timeout)
        this.pending.delete(requestId)
        if (record(value) && value.type === 'CLASSROOM_RESPONSE' && record(value.result)) resolve(value.result as ClassroomEvent)
        else if (record(value) && typeof value.message === 'string' && typeof value.code === 'string') {
          reject(new ClassroomError(value.message, value.code))
        } else reject(new Error('The classroom service did not respond. Try again.'))
      }
      const timeout = window.setTimeout(finish, 15_000)
      this.pending.set(requestId, finish)
      try { socket.send(JSON.stringify({ ...intent, v: 1, requestId })) } catch { finish() }
    })
  }

  stop() {
    this.stopped = true
    this.socket?.close()
  }
}

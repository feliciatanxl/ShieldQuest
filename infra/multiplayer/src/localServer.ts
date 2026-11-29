import { randomUUID } from 'node:crypto'
import { WebSocket, WebSocketServer } from 'ws'
import { classroomProtocol } from '../../../src/multiplayer/classroom'
import { LobbyService } from './service'
import type { StoryFixture } from './chapterStory'
import type { Store } from './model'
import type { classroomRateSettings } from './classroomModel'

type ServerOptions = {
  store: Store
  origins: ReadonlySet<string>
  port: number
  fixture?: StoryFixture
  recoveryMs?: number
  rates?: ReturnType<typeof classroomRateSettings>
  retentionDays?: number
  audit?: (event: string, fields: Record<string, string | number>) => void
  observe?: (direction: 'incoming' | 'outgoing', bytes: number, frame: string) => void
  handle?: (frame: string, next: () => Promise<void>) => Promise<void>
}

export function openLocalLobby(options: ServerOptions) {
  const sockets = new Map<string, WebSocket>()
  const connectionIds = new WeakMap<object, string>()
  const service = new LobbyService(options.store, async (id, event) => {
    const socket = sockets.get(id)
    if (socket?.readyState === WebSocket.OPEN) {
      const frame = JSON.stringify(event)
      options.observe?.('outgoing', Buffer.byteLength(frame), event.type)
      socket.send(frame)
    }
  }, undefined, undefined, options.fixture, options.recoveryMs, options.rates, options.audit, options.retentionDays)
  const server = new WebSocketServer({
    host: '127.0.0.1', port: options.port, maxPayload: 2048,
    handleProtocols: protocols => protocols.has(classroomProtocol) ? classroomProtocol : false,
    verifyClient: (info, done) => {
      const id = randomUUID()
      connectionIds.set(info.req, id)
      const address = info.req.socket.remoteAddress ?? ''
      const protocols = info.req.headers['sec-websocket-protocol']
      void (protocols === undefined ? service.allowConnect(info.origin, address, options.origins)
        : service.allowClassroomConnect(info.origin, address, options.origins, id, protocols))
        .then(allowed => done(allowed, allowed ? 200 : 403))
        .catch(() => done(false, 500))
    },
  })
  server.on('connection', (socket, request) => {
    const id = connectionIds.get(request)!
    sockets.set(id, socket)
    socket.on('message', (data, binary) => {
      const frame = binary ? '' : data.toString()
      const next = () => service.message(id, frame)
      void (options.handle ? options.handle(frame, next) : next()).catch(() => socket.close(1011))
    })
    socket.on('close', () => {
      sockets.delete(id)
      void service.disconnect(id).catch(() => console.error('Local presence update failed.'))
    })
    socket.on('error', () => socket.close())
  })
  return server
}

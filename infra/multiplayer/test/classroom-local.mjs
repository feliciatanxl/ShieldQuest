import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { WebSocket } from 'ws'

const url = new URL(process.env.CLASSROOM_TEST_URL ?? 'ws://127.0.0.1:8787')
if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1') throw new Error('This test runs only against a dedicated loopback lobby.')
const secret = process.env.CLASSROOM_TEST_FACILITATOR
if (!secret || !/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new Error('Set CLASSROOM_TEST_FACILITATOR to the local facilitator fixture.')
const origin = process.env.CLASSROOM_TEST_ORIGIN ?? 'http://127.0.0.1:5173'
const protocol = 'shieldquest-classroom'
const sockets = new Set()
const avatar = { skin: 1, style: 0, hair: 0, top: 0, bottom: 0, shoes: 0, accessory: 1 }

async function open(protocols) {
  const socket = new WebSocket(url, protocols, { origin, handshakeTimeout: 8_000 })
  sockets.add(socket)
  socket.on('error', () => {})
  socket.on('close', () => sockets.delete(socket))
  await new Promise((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  return socket
}

async function call(socket, intent) {
  const requestId = randomUUID()
  const outgoing = JSON.stringify({ ...intent, v: 1, requestId })
  return new Promise((resolve, reject) => {
    const finish = (error, reply) => {
      clearTimeout(timeout)
      socket.off('message', receive)
      error ? reject(error) : resolve(reply)
    }
    const receive = payload => {
      const event = JSON.parse(payload)
      if (event.requestId === requestId) finish(undefined, { event, sent: Buffer.byteLength(outgoing), received: payload.length })
    }
    const timeout = setTimeout(() => finish(new Error('No matching response to ' + intent.type)), 12_000)
    socket.on('message', receive)
    socket.send(outgoing)
  })
}

try {
  const facilitator = await open()
  const admin = intent => call(facilitator, { ...intent, secret })
  const created = await admin({ type: 'FACILITATOR_CREATE', config: {
    name: 'Loopback 40-seat admission', chapterId: 'minimart-mystery', difficulty: 'normal',
    participantLimit: 40, teamLimit: 10, teamSize: 4, admissionMinutes: 15,
  } })
  assert.equal(created.event.result?.type, 'CLASSROOM_SUMMARY')
  const { id: classroomId, code } = created.event.result.classroom
  await admin({ type: 'FACILITATOR_LIFECYCLE', classroomId, action: 'open' })

  for (let index = 0; index < 19; index++) (await open()).close()
  await assert.rejects(open(), /403/)
  const start = performance.now()
  const arrivals = await Promise.all(Array.from({ length: 40 }, async (_, index) => {
    const proof = randomBytes(32).toString('base64url')
    const team = Math.floor(index / 4) + 1
    const protocols = [protocol, `join.${code}.${proof}`]
    const lookup = await open(protocols)
    const options = await call(lookup, { type: 'CLASSROOM_OPTIONS' })
    assert.equal(options.event.result?.type, 'CLASSROOM_OPTIONS')
    lookup.close()
    const socket = await open(protocols)
    const admitted = await call(socket, { type: 'CLASSROOM_JOIN', proof, team, avatar })
    assert.equal(admitted.event.type, 'SESSION', admitted.event.code)
    return { socket, ...admitted.event }
  }))
  const admissionMs = Math.round(performance.now() - start)
  assert.equal(new Set(arrivals.map(player => player.playerId)).size, 40)
  assert.equal(new Set(arrivals.map(player => player.room.id)).size, 10)
  const overview = await admin({ type: 'FACILITATOR_CLASSROOM', classroomId })
  const dashboard = overview.event.result.classroom
  assert.equal(dashboard.connected, 40)
  assert.equal(dashboard.admitted, 40)
  assert.ok(dashboard.teams.every(team => team.connected === 4))
  const details = await admin({ type: 'FACILITATOR_TEAM', classroomId, roomId: dashboard.teams[0].id })
  assert.equal(details.event.result.team.participants.length, 4)

  const overflow = randomBytes(32).toString('base64url')
  const extra = await open([protocol, `join.${code}.${overflow}`])
  assert.equal((await call(extra, { type: 'CLASSROOM_JOIN', proof: overflow, team: 1, avatar })).event.code, 'CLASSROOM_FULL')
  const reconnectStart = performance.now()
  const recovered = await Promise.all(arrivals.map(async arrival => {
    arrival.socket.close()
    const { sessionId, resumeToken } = arrival.credential
    const socket = await open([protocol, `resume.${sessionId}.${resumeToken}`])
    const response = await call(socket, { type: 'RESUME', credential: arrival.credential })
    assert.equal(response.event.playerId, arrival.playerId)
    assert.equal(response.event.room?.id, arrival.room.id)
    return response.event.room
  }))
  assert.equal(recovered.length, 40)
  console.log(JSON.stringify({ simulatedStudents: 40, teams: 10, publicLimitRejected: true, overflowRejected: true,
    admissionMs, recovered: recovered.length, reconnectMs: Math.round(performance.now() - reconnectStart),
    dashboardBytes: { overviewRequest: overview.sent, overviewResponse: overview.received,
      detailRequest: details.sent, detailResponse: details.received } }))
} finally {
  for (const socket of sockets) socket.terminate()
}

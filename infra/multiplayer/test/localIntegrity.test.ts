import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { ServerEvent } from '../../../src/multiplayer/protocol'
import { presets } from '../../../src/state/avatar'
import { enrollmentWrites, individualKey, makeResultIndex, readResultIndex, resultRows, teamResultKey } from '../src/assessmentRecords'
import { issueFacilitator } from '../src/classroomModel'
import { MemoryStore } from '../src/memory'
import { connectionKey, makeRoom, replace, roomKey, sessionKey, ttl } from '../src/model'
import { LobbyService } from '../src/service'

test('oversized UTF-8 JSON is rejected before session allocation and audit events omit credentials', async () => {
  const store = new MemoryStore()
  const frames: ServerEvent[] = []
  const audit: Record<string, string | number>[] = []
  const service = new LobbyService(store, async (_id, event) => { frames.push(event) }, () => 10_000,
    undefined, undefined, undefined, undefined, (_event, fields) => audit.push(fields))
  const body = JSON.stringify({ v: 1, type: 'HELLO', requestId: randomUUID(), padding: '界'.repeat(710) })
  assert.ok(body.length < 2048 && Buffer.byteLength(body) > 2048)
  await service.message('socket', body)
  assert.equal(frames.at(-1)?.type, 'ERROR')
  assert.equal(await store.get(connectionKey('socket')), undefined)
  const secret = 'A'.repeat(43)
  await service.message('socket', JSON.stringify({ v: 1, type: 'FACILITATOR_LIST', requestId: randomUUID(), secret }))
  assert.equal(audit.at(-1)?.code, 'FACILITATOR_REQUIRED')
  assert.ok(!JSON.stringify(audit).includes(secret))
  assert.ok(!JSON.stringify(audit).includes('界'))
})

test('ordinary room controls leave the binding unchanged and a replaced socket stays unauthenticated', async () => {
  const store = new MemoryStore()
  const frames: ServerEvent[] = []
  const service = new LobbyService(store, async (_id, event) => { frames.push(event) }, () => 10_000)
  async function request(socket: string, intent: object) {
    const requestId = randomUUID()
    await service.message(socket, JSON.stringify({ ...intent, v: 1, requestId }))
    return frames.findLast(event => event.requestId === requestId)
  }
  const connected = await request('old', { type: 'HELLO' })
  assert(connected?.type === 'SESSION' && connected.credential)
  const binding = await store.get(connectionKey('old'))
  await request('old', { type: 'CREATE_ROOM', profile: { name: 'Host', avatar: presets[0].avatar } })
  await request('old', { type: 'SET_READY', ready: true })
  await request('old', { type: 'HEARTBEAT' })
  assert.deepEqual(await store.get(connectionKey('old')), binding)
  const restored = await request('new', { type: 'RESUME', credential: connected.credential })
  assert(restored?.type === 'SESSION' && restored.room)
  const rejected = await request('old', { type: 'SET_READY', ready: false })
  assert(rejected?.type === 'ERROR' && rejected.code === 'SESSION_REQUIRED')
  const room = await store.get(roomKey(restored.room.code))
  assert(room?.kind === 'room' && room.members[0].ready === false && room.members[0].connectionId === 'new')
})

test('local cleanup separates abandoned gameplay expiry, retained assessment expiry and manifest-first erasure', async () => {
  const store = new MemoryStore()
  const classroomId = randomUUID()
  const student = randomUUID()
  const now = 600_000
  const expiredAt = now + 7_200_000
  const index = makeResultIndex({ id: classroomId, name: 'Cleanup check', chapterId: 'minimart-mystery',
    contentRevision: 1, expiresAt: expiredAt }, 1)
  const host = { id: student, sessionId: 'seat', connectionId: 'socket', role: 'host' as const, name: 'Student 1',
    avatar: presets[0].avatar, lastSeen: now, ready: false }
  const room = { ...makeRoom(randomUUID(), 'TEST23', host, now, 'minimart-mystery'),
    classroom: { id: classroomId, team: 1, teamSize: 4, difficulty: 'normal' as const, expiresAt: expiredAt } }
  const { grant } = issueFacilitator(expiredAt + 1000, [{ id: classroomId, name: index.name }])
  await store.commit([replace(undefined, room), replace(undefined, index), replace(undefined, grant),
    replace(undefined, { kind: 'session', pk: sessionKey('seat'), rev: 0, ttl: ttl(expiredAt), expiresAt: expiredAt,
      id: 'seat', playerId: student, connectionId: 'socket', tokenHash: 'unused-local-test', recent: [] }),
    replace(undefined, { kind: 'binding', pk: connectionKey('socket'), rev: 0, ttl: ttl(expiredAt),
      connectedAt: now, lastActivity: now, sessionId: 'seat' }),
    replace(undefined, { kind: 'motion', pk: 'M#local#test', rev: 0, ttl: ttl(expiredAt), player: {
      playerId: student, order: 0, location: 'Minimart', facing: 'front', x: 1, y: 1, moving: false,
    }, sequence: 1, acceptedAt: now, budget: 1, connectionId: 'socket' }),
    replace(undefined, { kind: 'classroom-gate', pk: 'CG#socket', rev: 0, ttl: ttl(expiredAt), expiresAt: now + 1000,
      classroomId, sessionId: 'seat', purpose: 'used' }),
  ])
  const saved = await store.get(index.pk)
  assert(saved?.kind === 'result-index')
  await store.commit(enrollmentWrites(saved, room, student, true))
  assert.deepEqual(store.sweepExpired(expiredAt), { room: 1, session: 1, binding: 1, motion: 1, 'classroom-gate': 1 })
  const retained = await readResultIndex(store, classroomId, expiredAt)
  assert(retained)
  assert.equal((await resultRows(store, retained, 'individual')).length, 1)
  // Model the documented operator order locally: retire the manifest before removing rows.
  await store.commit([replace(retained, { ...retained, ttl: ttl(expiredAt) })])
  assert.deepEqual(store.sweepExpired(expiredAt), { 'result-index': 1 })
  assert.equal(await readResultIndex(store, classroomId, expiredAt), undefined)
  assert(await store.get(individualKey(classroomId, student)))
  assert(await store.get(teamResultKey(classroomId, room.id)))
  const final = store.sweepExpired(index.expiresAt)
  assert.equal(final['individual-result'], 1)
  assert.equal(final['team-result'], 1)
  assert.deepEqual(store.sweepExpired(index.expiresAt), {})
  for (let batch = 0; batch < 4; batch++) {
    const at = index.expiresAt + batch * 60_000
    const abandoned = Array.from({ length: 24 }, () => makeRoom(randomUUID(), randomUUID(), { ...host, lastSeen: at }, at))
    await store.commit(abandoned.map(row => replace(undefined, row)))
    const expiry = Math.max(...abandoned.map(row => row.ttl)) * 1000
    assert.deepEqual(store.sweepExpired(expiry), { room: abandoned.length })
    assert.equal((await Promise.all(abandoned.map(row => store.get(row.pk)))).filter(Boolean).length, 0)
  }
})

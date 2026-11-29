import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { minimartMystery } from '../../../src/chapters/minimartMystery'
import { classroomProtocol, type ClassroomSummary } from '../../../src/multiplayer/classroom'
import type { ServerEvent, SessionCredential } from '../../../src/multiplayer/protocol'
import { presets } from '../../../src/state/avatar'
import { classroomRateSettings, issueFacilitator } from '../src/classroomModel'
import { gatewayHandlers } from '../src/handlers'
import { MemoryStore } from '../src/memory'
import { replace, roomKey } from '../src/model'
import { LobbyService } from '../src/service'

const origin = 'https://school.example'
const origins = new Set([origin])
const ip = '192.0.2.8'
const token = () => randomBytes(32).toString('base64url')
const avatar = presets[0].avatar
const config = { name: 'Group A', chapterId: minimartMystery.id, difficulty: 'normal', participantLimit: 40,
  teamLimit: 10, teamSize: 4, admissionMinutes: 5 }

function setup() {
  const store = new MemoryStore()
  let now = 1_200_000
  const messages = new Map<string, ServerEvent>()
  const logs: Record<string, unknown>[] = []
  const lobby = new LobbyService(store, async (_id, event) => {
    if (event.requestId) messages.set(event.requestId, event)
  }, () => now, undefined, undefined, 15_000, classroomRateSettings(undefined),
  (event, fields) => logs.push({ event, ...fields }))
  async function ask(socket: string, intent: { type: string; [key: string]: unknown }, requestId = randomUUID()) {
    await lobby.message(socket, JSON.stringify({ ...intent, v: 1, requestId }))
    const result = messages.get(requestId)
    assert.ok(result, intent.type)
    return result
  }
  async function facilitator(socket: string, name: string, secret: string, overrides = {}, requestId = randomUUID()) {
    return ask(socket, { type: 'FACILITATOR_CREATE', config: { ...config, name, ...overrides }, secret }, requestId)
  }
  async function grant(expiresAt = now + 3_600_000, classrooms: { id: string; name: string }[] = []) {
    const issued = issueFacilitator(expiresAt, classrooms)
    assert.ok(await store.commit([replace(undefined, issued.grant)]))
    return issued
  }
  function open(socket: string, secret: string, classroomId: string) {
    return ask(socket, { type: 'FACILITATOR_LIFECYCLE', secret, classroomId, action: 'open' })
  }
  function connect(socket: string, code: string, proof: string) {
    return lobby.allowClassroomConnect(origin, ip, origins, socket, `${classroomProtocol}, join.${code}.${proof}`)
  }
  async function join(socket: string, code: string, team = 1, proof = token()) {
    assert.equal(await connect(socket, code, proof), true)
    return ask(socket, { type: 'CLASSROOM_JOIN', team, proof, avatar })
  }
  function resumeUpgrade(socket: string, credential: SessionCredential) {
    return lobby.allowClassroomConnect(origin, ip, origins, socket, `${classroomProtocol}, resume.${credential.sessionId}.${credential.resumeToken}`)
  }
  return { store, lobby, ask, facilitator, grant, open, connect, join, resumeUpgrade, logs, now: () => now,
    advance: (ms: number) => { now += ms } }
}

function summary(event: ServerEvent): ClassroomSummary {
  assert.ok(event.type === 'CLASSROOM_RESPONSE' && event.result.type === 'CLASSROOM_SUMMARY')
  return event.result.classroom
}
function session(event: ServerEvent) {
  assert.ok(event.type === 'SESSION' && event.room && event.credential)
  return { ...event, room: event.room, credential: event.credential }
}
function error(event: ServerEvent, code: string) {
  assert.equal(event.type === 'ERROR' && event.code, code)
}

test('facilitator credentials expire and revoke, classroom creation validates and deduplicates, and a provisioned co-facilitator is scoped', async () => {
  const g = setup()
  error(await g.facilitator('impostor', 'Fake', token()), 'FACILITATOR_REQUIRED')
  error(await g.facilitator('unseeded-fixture', 'Local only', 'A'.repeat(43)), 'FACILITATOR_REQUIRED')
  const expired = await g.grant(g.now())
  error(await g.facilitator('expired', 'Expired', expired.secret), 'FACILITATOR_REQUIRED')
  const a = await g.grant()
  error(await g.facilitator('owner', 'Invalid', a.secret, { participantLimit: 41 }), 'INVALID_REQUEST')
  error(await g.facilitator('owner', 'Invalid', a.secret, { chapterId: 'another-chapter' }), 'INVALID_REQUEST')
  const same = randomUUID()
  const [first, duplicate] = await Promise.all([
    g.facilitator('owner', 'Primary', a.secret, {}, same), g.facilitator('another-tab', 'Primary', a.secret, {}, same),
  ])
  const classroom = summary(first)
  assert.equal(summary(duplicate).id, classroom.id)
  assert.equal(classroom.status, 'draft')
  error(await g.facilitator('owner', 'Changed name', a.secret, {}, same), 'REQUEST_REUSED')
  const b = await g.grant(undefined, [{ id: classroom.id, name: classroom.name }])
  const outsider = await g.grant()
  const lookup = { type: 'FACILITATOR_CLASSROOM', classroomId: classroom.id }
  assert.equal(summary(await g.ask('cofac', { ...lookup, secret: b.secret })).id, classroom.id)
  error(await g.ask('other', { ...lookup, secret: outsider.secret }), 'CLASSROOM_FORBIDDEN')
  const stored = await g.store.get(b.grant.pk)
  assert.ok(stored?.kind === 'facilitator')
  await g.store.commit([replace(stored, { ...stored, revokedAt: g.now() })])
  error(await g.ask('cofac', { ...lookup, secret: b.secret }), 'FACILITATOR_REQUIRED')
  assert.equal(g.logs.filter(event => event.event === 'classroom.created').length, 1)
  assert.ok(!JSON.stringify(g.logs).includes(a.secret))
})

test('upgrade rejects unapproved origin and unknown code, closes after expiry, and consumes a proof once in its own class', async () => {
  const g = setup()
  const { secret } = await g.grant()
  const { id, code } = summary(await g.facilitator('fac', 'Primary', secret, { admissionMinutes: 1 }))
  const proof = token()
  assert.equal(await g.connect('wrong', '22222222', proof), false)
  assert.equal(await g.lobby.allowClassroomConnect('https://other.example', ip, origins, 'wrong-origin',
    `${classroomProtocol}, join.${code}.${proof}`), false)
  const handlers = gatewayHandlers(() => g.lobby, origins)
  const upgrade = await handlers.connect({ headers: { Origin: origin, 'Sec-WebSocket-Protocol': `${classroomProtocol},join.${code}.${proof}` },
    requestContext: { connectionId: 'gateway', domainName: 'school.example', stage: 'lobby', identity: { sourceIp: ip } } })
  assert.deepEqual(upgrade, { statusCode: 200, headers: { 'Sec-WebSocket-Protocol': classroomProtocol } })
  error(await g.ask('gateway', { type: 'HELLO' }), 'CLASSROOM_REQUIRED')
  error(await g.ask('gateway', { type: 'CLASSROOM_JOIN', team: 1, proof, avatar }), 'ADMISSION_UNAVAILABLE')
  await g.open('fac', secret, id)
  const member = session(await g.join('student', code, 1, proof))
  error(await g.ask('student', { type: 'FACILITATOR_LIST', secret }), 'FACILITATOR_REQUIRED')
  const replay = session(await g.join('same-tab-retry', code, 2, proof))
  assert.equal(replay.playerId, member.playerId)
  assert.equal(replay.room.id, member.room.id)
  error(await g.ask('student', { type: 'HEARTBEAT' }), 'SESSION_REQUIRED')
  g.advance(60_001)
  error(await g.join('too-late', code), 'ADMISSION_UNAVAILABLE')
  assert.equal(summary(await g.ask('fac', { type: 'FACILITATOR_CLASSROOM', classroomId: id, secret })).admitted, 1)
  assert.equal(await g.resumeUpgrade('reconnect', member.credential), true)
  assert.equal(session(await g.ask('reconnect', { type: 'RESUME', credential: member.credential })).room.id, member.room.id)
  assert.ok(g.logs.some(event => event.event === 'classroom.admission.rejected'))
  assert.ok(!JSON.stringify(g.logs).includes(proof))
})

test('forty students sharing one address form ten teams concurrently without borrowing the public IP budget', async () => {
  const g = setup()
  const { secret } = await g.grant()
  const { id, code } = summary(await g.facilitator('fac', 'Class of forty', secret))
  await g.open('fac', secret, id)
  for (let index = 0; index < 20; index++) assert.equal(await g.lobby.allowConnect(origin, ip, origins), true)
  assert.equal(await g.lobby.allowConnect(origin, ip, origins), false)
  const students = await Promise.all(Array.from({ length: 40 }, (_, index) =>
    g.join(`student-${index}`, code, Math.floor(index / 4) + 1).then(session)))
  assert.equal(new Set(students.map(student => student.playerId)).size, 40)
  assert.equal(new Set(students.map(student => student.room.id)).size, 10)
  const dashboard = summary(await g.ask('fac', { type: 'FACILITATOR_CLASSROOM', classroomId: id, secret }))
  assert.equal(dashboard.admitted, 40)
  assert.equal(dashboard.connected, 40)
  assert.ok(dashboard.teams.every(team => team.connected === 4 && team.participants === 4))
  let offset: number | undefined = 0
  const exportedPages: string[] = []
  while (offset !== undefined) {
    const page = await g.ask('fac', { type: 'FACILITATOR_EXPORT', classroomId: id, secret, kind: 'individual', offset })
    assert.ok(page.type === 'CLASSROOM_RESPONSE' && page.result.type === 'ASSESSMENT_EXPORT')
    assert.ok(Buffer.byteLength(JSON.stringify(page)) < 32_768)
    exportedPages.push(page.result.csv)
    offset = page.result.next
  }
  const lines = exportedPages.join('').trimEnd().split('\r\n')
  assert.equal(exportedPages.length, 4)
  assert.equal(lines.length, 241)
  assert.equal(lines.filter(line => line.startsWith('classroom_id,')).length, 1)
  assert.equal(new Set(lines.slice(1).map(line => line.split(',')[3])).size, 40)
  assert.ok(lines.slice(1).every(line => line.includes(',never_started,')))
  error(await g.join('overflow', code), 'CLASSROOM_FULL')
  assert.equal(await g.lobby.allowConnect(origin, ip, origins), false)
  const proof = token()
  for (let n = 0; n < 12; n++) assert.equal(await g.connect('repeat-' + n, code, proof), true)
  assert.equal(await g.connect('repeat-12', code, proof), false)
})

test('team caps, room and class isolation, and close versus end behavior are enforced by the service', async () => {
  const g = setup()
  const { secret } = await g.grant()
  const other = await g.grant()
  const a = summary(await g.facilitator('fac', 'A class', secret, { participantLimit: 6, teamLimit: 3, teamSize: 2, difficulty: 'challenge' }))
  const b = summary(await g.facilitator('other', 'B class', other.secret))
  await g.open('fac', secret, a.id)
  await g.open('other', other.secret, b.id)
  const a1 = session(await g.join('a1', a.code))
  const a2 = session(await g.join('a2', a.code))
  const a3 = session(await g.join('a3', a.code, 2))
  const b1 = session(await g.join('b1', b.code))
  error(await g.join('over-team', a.code), 'TEAM_UNAVAILABLE')
  const anotherProof = token()
  assert.equal(await g.connect('b-gate', b.code, anotherProof), true)
  error(await g.ask('b-gate', { type: 'RESUME', credential: a1.credential }), 'SESSION_REQUIRED')
  error(await g.ask('public-socket', { type: 'RESUME', credential: a1.credential }), 'SESSION_REQUIRED')
  await g.ask('ordinary', { type: 'HELLO' })
  error(await g.ask('ordinary', { type: 'JOIN_CHAPTER_ROOM', code: a1.room.code, chapterId: config.chapterId,
    profile: { name: 'Visitor', avatar } }), 'ROOM_UNAVAILABLE')
  error(await g.ask('fac', { type: 'FACILITATOR_TEAM', classroomId: a.id, roomId: b1.room.id, secret }), 'CLASSROOM_FORBIDDEN')
  error(await g.ask('fac', { type: 'FACILITATOR_RELEASE', classroomId: a.id, roomId: b1.room.id, participantId: b1.playerId, secret }), 'CLASSROOM_FORBIDDEN')
  error(await g.ask('fac', { type: 'FACILITATOR_CLOSE_TEAM', classroomId: a.id, roomId: a3.room.id, secret }), 'TEAM_STILL_AVAILABLE')
  const close = summary(await g.ask('fac', { type: 'FACILITATOR_LIFECYCLE', classroomId: a.id, action: 'close', secret }))
  assert.equal(close.status, 'admission-closed')
  error(await g.join('new-after-close', a.code, 2), 'ADMISSION_UNAVAILABLE')
  await g.ask('a1', { type: 'SET_READY', ready: true })
  await g.ask('a2', { type: 'SET_READY', ready: true })
  const begun = await g.ask('a1', { type: 'START_GAME', difficulty: 'relaxed' })
  assert.ok(begun.type === 'GAME_STARTED')
  assert.equal(begun.room?.chapter?.difficulty, 'challenge')
  const end = summary(await g.ask('fac', { type: 'FACILITATOR_LIFECYCLE', classroomId: a.id, action: 'end', secret }))
  assert.equal(end.status, 'completed')
  const heartbeat = await g.ask('a1', { type: 'HEARTBEAT' })
  assert.ok(heartbeat.type === 'ROOM_UPDATED')
  assert.equal(heartbeat.room?.status, 'IN_GAME')
  error(await g.open('fac', secret, a.id), 'CLASSROOM_ENDED')
  await g.lobby.disconnect('a3')
  g.advance(60_000)
  const closed = await g.ask('fac', { type: 'FACILITATOR_CLOSE_TEAM', classroomId: a.id, roomId: a3.room.id, secret })
  assert.ok(closed.type === 'CLASSROOM_RESPONSE' && closed.result.type === 'CLASSROOM_TEAM')
  assert.equal(closed.result.team.summary.stage, 'closed')
  g.advance(2 * 60 * 60_000)
  assert.equal(await g.connect('expired-class', a.code, token()), false)
  assert.equal(a2.room.id, a1.room.id)
})

test('a scoped facilitator releases active seats through the existing transition and preserves assessments, placements and host succession', async () => {
  const g = setup()
  const { secret, grant } = await g.grant()
  const { id, code } = summary(await g.facilitator('fac', 'Handoff', secret))
  await g.open('fac', secret, id)
  const host = session(await g.join('host', code))
  const peer = session(await g.join('peer', code))
  for (const socket of ['host', 'peer']) await g.ask(socket, { type: 'SET_READY', ready: true })
  const started = await g.ask('host', { type: 'START_GAME' })
  assert.ok(started.type === 'GAME_STARTED')
  const run = started.room?.chapter
  assert.ok(run)
  for (const socket of ['host', 'peer']) await g.ask(socket, { type: 'CHAPTER_SCENE_READY', runId: run.runId,
    contentRevision: run.contentRevision, expectedVersion: run.version, location: 'Minimart' })
  const stored = await g.store.get(roomKey(host.room.code))
  assert.ok(stored?.kind === 'room' && stored.chapter)
  // Seed a mid-activity snapshot so this test isolates authorization, persistence and redistribution.
  const first = { number: 1, correct: 1, total: 2, passed: false, submittedAt: g.now(), answers: { item: 'private-response' } }
  const idOfChallenge = 'shared-timeline'
  const placements = { 'event-1': minimartMystery.investigation.timeline.cards[0].id }
  const team = { completed: minimartMystery.shield.challenges.slice(0, 3).map(challenge => challenge.id), assessments: {}, activity: {
    id: idOfChallenge, phase: 'board' as const, attempts: 0, revision: 1, assignmentRevision: 1, shared: {},
    placements, owners: Object.fromEntries(minimartMystery.investigation.timeline.cards.map(card => [card.id, host.playerId])),
    participants: [host.playerId, peer.playerId], lastActive: { [host.playerId]: g.now(), [peer.playerId]: g.now() },
  } }
  const affected = stored.chapter.seats[host.playerId]
  await g.store.commit([replace(stored, { ...stored, chapter: { ...stored.chapter, team, status: 'investigation', cutscene: undefined,
    seats: { ...stored.chapter.seats, [host.playerId]: { ...affected,
      teamAssessments: { evidence: { first, sessionId: host.credential.sessionId, runId: run.runId, participantId: host.playerId,
        chapterId: config.chapterId, competency: 'S', revision: 1, retries: [] } } } },
  } })])
  await g.lobby.disconnect('host')
  const release = { type: 'FACILITATOR_RELEASE', classroomId: id, roomId: host.room.id, participantId: host.playerId, secret }
  const detail = await g.ask('fac', { type: 'FACILITATOR_TEAM', classroomId: id, roomId: host.room.id, secret })
  assert.ok(detail.type === 'CLASSROOM_RESPONSE' && detail.result.type === 'CLASSROOM_TEAM')
  assert.ok(detail.result.team.participants.find(member => member.id === host.playerId)?.canRelease)
  const updated = await g.ask('fac', release)
  assert.ok(updated.type === 'CLASSROOM_RESPONSE')
  assert.doesNotMatch(JSON.stringify(updated), /private-response|teamAssessments|tokenHash|answers|assessedIds/)
  await g.ask('fac', release)
  const after = await g.store.get(roomKey(host.room.code))
  assert.ok(after?.kind === 'room' && after.chapter)
  assert.deepEqual(after.chapter.team?.activity?.placements, placements)
  assert.deepEqual(after.chapter.seats[host.playerId].teamAssessments?.evidence?.first, first)
  assert.ok(Object.values(after.chapter.team?.activity?.owners ?? {}).includes(peer.playerId))
  assert.deepEqual(after.chapter.roleReleases, [{ at: g.now(), actorId: grant.id, participantId: host.playerId }])
  g.advance(15_001)
  const heartbeat = await g.ask('peer', { type: 'HEARTBEAT' })
  assert.ok(heartbeat.type === 'ROOM_UPDATED')
  assert.equal(heartbeat.room?.players.find(player => player.id === peer.playerId)?.role, 'host')
  assert.equal(g.logs.filter(event => event.event === 'classroom.roles.released').length, 1)
})

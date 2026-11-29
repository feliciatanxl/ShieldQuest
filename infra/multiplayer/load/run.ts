import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { classroomProtocol } from '../../../src/multiplayer/classroom'
import { presets } from '../../../src/state/avatar'
import { issueFacilitator } from '../src/classroomModel'
import { openLocalLobby } from '../src/localServer'
import { replace } from '../src/model'
import { loadSettings, seededRandom } from './config'
import { playRoom, type RoomClients } from './gameplay'
import { LoadStore, LoadTelemetry } from './telemetry'
import { noDelay, Wire } from './wire'

const settings = loadSettings(process.argv.slice(2))
const origin = 'http://127.0.0.1:5180'
const telemetry = new LoadTelemetry()
const store = new LoadStore(telemetry)
const server = openLocalLobby({ store, origins: new Set([origin]), port: 0,
  handle: telemetry.handle, observe: (...args) => telemetry.track(...args) })
await once(server, 'listening')
const address = server.address()
assert(address && typeof address === 'object' && address.address === '127.0.0.1')
const url = `ws://127.0.0.1:${address.port}`
const staffConnections: Wire[] = []
const studentConnections: Wire[] = []
const expectedRooms = settings.rooms * settings.classrooms
const expectedStudents = expectedRooms * settings.players
const failures: string[] = []
const reports: { students: number; starts: number; reports: number; submitted: number; exportRows: number; teamRows: number }[] = []

const barriers = Array.from({ length: settings.bursts }, () => {
  let release = () => {}
  let reject: (error: Error) => void = () => {}
  const waiting = new Promise<void>((resolve, rejectPromise) => { release = resolve; reject = rejectPromise })
  void waiting.catch(() => {})
  return { arrived: 0, waiting, release, reject }
})
const rejectBarrier = (error: Error) => { for (const barrier of barriers) barrier.reject(error) }
async function burst(round: number, restore: () => Promise<void>) {
  const barrier = barriers[round]
  if (++barrier.arrived === expectedRooms) barrier.release()
  await barrier.waiting
  await restore()
}

const stopMonitors: (() => void)[] = []
try {
  const classes: { id: string; code: string; staff: Wire; secret: string }[] = []
  for (let index = 0; index < settings.classrooms; index++) {
    const operator = issueFacilitator(Date.now() + 90 * 60_000)
    assert(await store.commit([replace(undefined, operator.grant)]))
    const staff = new Wire(url, origin, telemetry, noDelay)
    staffConnections.push(staff)
    await staff.open()
    const created = await staff.request({ type: 'FACILITATOR_CREATE', secret: operator.secret, config: {
      name: 'Loopback scenario ' + settings.scenario + ' classroom ' + (index + 1), chapterId: 'minimart-mystery',
      difficulty: settings.difficulty, participantLimit: settings.rooms * settings.players, teamLimit: settings.rooms,
      teamSize: settings.players, admissionMinutes: 40,
    } })
    assert(created.type === 'CLASSROOM_RESPONSE' && created.result.type === 'CLASSROOM_SUMMARY')
    const { id, code } = created.result.classroom
    await staff.request({ type: 'FACILITATOR_LIFECYCLE', classroomId: id, secret: operator.secret, action: 'open' })
    classes.push({ id, code, staff, secret: operator.secret })
  }
  if (classes.length > 1) await classes[0].staff.request({ type: 'FACILITATOR_EXPORT',
    classroomId: classes[1].id, secret: classes[0].secret, kind: 'individual', offset: 0 }, { expected: ['CLASSROOM_FORBIDDEN'] })
  const rooms = classes.flatMap(({ staff, id, secret }, index) => Array.from({ length: settings.rooms }, (_, offset): RoomClients => ({
    players: [], staff, staffSecret: secret, classroomId: id, seed: settings.seed + index * 1000 + offset, verifyProgression: true,
    handoff: settings.scenario === 'E' && !index && !offset,
  })))
  if (settings.monitorMs) for (const classroom of classes) {
    let busy = false
    let rounds = 0
    const poll = setInterval(() => {
      if (busy) return
      busy = true
      const type = ++rounds % 3 === 0 ? 'FACILITATOR_ASSESSMENTS' : 'FACILITATOR_CLASSROOM'
      void classroom.staff.request({ type, classroomId: classroom.id, secret: classroom.secret })
        .then(() => telemetry.count('staffPoll'))
        .catch(error => failures.push(error instanceof Error ? error.message : 'staff poll failed'))
        .finally(() => { busy = false })
    }, settings.monitorMs).unref()
    stopMonitors.push(() => clearInterval(poll))
  }
  const allJoined = await Promise.allSettled(Array.from({ length: expectedStudents }, async (_, index) => {
    await sleep(Math.floor(index * 1000 / settings.arrivals))
    const roomIndex = Math.floor(index / settings.players)
    const classroom = classes[Math.floor(roomIndex / settings.rooms)]
    const team = roomIndex % settings.rooms + 1
    const wire = new Wire(url, origin, telemetry, { latency: settings.latency, jitter: settings.jitter, random: seededRandom(settings.seed + index * 10 + 11) })
    studentConnections.push(wire)
    telemetry.count('studentAdmissionAttempt')
    const proof = randomBytes(32).toString('base64url')
    const protocols = [classroomProtocol, `join.${classroom.code}.${proof}`]
    await wire.open(protocols)
    await wire.request({ type: 'CLASSROOM_OPTIONS' })
    await wire.drop()
    await wire.open(protocols)
    const session = await wire.request({ type: 'CLASSROOM_JOIN', proof, team, avatar: presets[index % presets.length].avatar })
    assert(session.type === 'SESSION' && session.room?.classroom?.team === team)
    telemetry.count('studentAdmitted')
    rooms[roomIndex].players.push(wire)
  }))
  for (const result of allJoined) if (result.status === 'rejected') failures.push(String(result.reason))
  const createdRooms = rooms.filter(room => room.players.length > 0)
  assert.equal(new Set(createdRooms.map(room => room.players[0].room?.id)).size, createdRooms.length)
  for (const room of createdRooms) {
    telemetry.count('roomCreated')
    assert(room.players.every(player => player.room?.id === room.players[0].room?.id))
    room.players.sort((a, b) => Number(b.room?.players.find(player => player.id === b.playerId)?.role === 'host') -
      Number(a.room?.players.find(player => player.id === a.playerId)?.role === 'host'))
  }
  if (settings.interruption && allJoined.some(result => result.status === 'rejected')) rejectBarrier(new Error('Admission failed before burst'))
  console.error(`Scenario ${settings.scenario}: admitted ${telemetry.operations.studentAdmitted ?? 0}/${expectedStudents}, formed ${createdRooms.length}/${expectedRooms} rooms.`)
  const games = await Promise.allSettled(createdRooms.filter(room => room.players.length === settings.players).map(room =>
    playRoom(room, settings, settings.interruption ? burst : undefined).catch(error => {
      if (settings.interruption) rejectBarrier(error instanceof Error ? error : new Error('A room stopped before the burst'))
      throw error
    })))
  for (const game of games) if (game.status === 'rejected') failures.push(String(game.reason))
  for (const stop of stopMonitors) stop()
  for (const { id, staff, secret } of classes) {
    const summary = await staff.request({ type: 'FACILITATOR_ASSESSMENTS', classroomId: id, secret })
    assert(summary.type === 'CLASSROOM_RESPONSE' && summary.result.type === 'ASSESSMENT_SUMMARY')
    const stats = summary.result.summary
    const counts: Record<'individual' | 'team', number> = { individual: 0, team: 0 }
    for (const kind of ['individual', 'team'] as const) {
      let offset: number | undefined = 0
      let csv = ''
      while (offset !== undefined) {
        const page = await staff.request({ type: 'FACILITATOR_EXPORT', classroomId: id, secret, kind, offset })
        assert(page.type === 'CLASSROOM_RESPONSE' && page.result.type === 'ASSESSMENT_EXPORT')
        csv += page.result.csv
        offset = page.result.next
      }
      const rows = csv.split('\r\n').filter(Boolean).slice(1)
      counts[kind] = rows.length
      assert.equal(rows.length, new Set(rows.map(line => {
        const cols = line.split(',')
        assert.equal(cols[0], id)
        return kind === 'team' ? cols[1] : cols[3] + ':' + cols[6]
      })).size)
      assert.doesNotMatch(csv, /archive-note-|resumeToken|correctResponses/)
      assert.equal(rows.length, kind === 'individual' ? stats.admitted * 6 : stats.teamsFormed)
    }
    reports.push({ students: stats.admitted, starts: stats.started, reports: stats.reportsFiled,
      submitted: stats.competencies.reduce((sum, competency) => sum + competency.submitted, 0),
      exportRows: counts.individual, teamRows: counts.team })
    await staff.request({ type: 'FACILITATOR_LIFECYCLE', classroomId: id, secret, action: 'end' })
  }
} catch (failure) {
  failures.push(failure instanceof Error ? failure.message : 'scenario failed')
} finally {
  for (const stop of stopMonitors) stop()
  await Promise.all([...studentConnections, ...staffConnections].map(socket => socket.drop()))
  await new Promise<void>(resolve => server.close(() => resolve()))
  const result = telemetry.finish()
  const targets = { admission: result.operations.studentAdmitted === expectedStudents,
    roomsCompleted: result.operations.chapterCompleted === expectedRooms,
    assessmentsComplete: result.operations.assessmentAccepted === expectedStudents * 6,
    rewardsComplete: result.operations.rewardGrants === expectedStudents && result.operations.rewardReceipts === expectedStudents,
    actionP95Below300ms: result.latencyMs.gameplayActions?.p95 != null && result.latencyMs.gameplayActions.p95 < 300,
    ...(settings.interruption && { reconnectP95Below5s: result.latencyMs.reconnect?.p95 != null && result.latencyMs.reconnect.p95 < 5000 }) }
  console.log(JSON.stringify({ settings, expectedStudents, expectedRooms, reports, targets, failures, ...result }))
  if (failures.length || !Object.values(targets).every(Boolean) || Object.keys(result.unexpected).length) process.exitCode = 1
}

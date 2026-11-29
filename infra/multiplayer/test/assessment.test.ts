import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { competencies } from '../../../src/multiplayer/assessment'
import { classroomProtocol } from '../../../src/multiplayer/classroom'
import type { ServerEvent } from '../../../src/multiplayer/protocol'
import { presets } from '../../../src/state/avatar'
import { controlledForm, gradeControlled } from '../src/controlledForms'
import { csvCell } from '../src/assessmentCsv'
import { individualKey, readResultIndex, resultRows, resultWrites, teamResultKey } from '../src/assessmentRecords'
import { issueFacilitator, resultRetentionDays } from '../src/classroomModel'
import { MemoryStore } from '../src/memory'
import { replace, roomKey, type Mutation, type Room } from '../src/model'
import { LobbyService } from '../src/service'

const answers = { S: [1, 3, 3, 3, 0, 4, 2], H: [2], I: [0, 1, 2], E: [2, 0, 1, 2, 0, 1], L: [1, 0, 2], D: [1, 2, 0] }
function responses(id: keyof typeof answers, choices = answers[id]) {
  return Object.fromEntries(controlledForm(id).questions.map((question, index) => [question.id, question.choices[choices[index]].id]))
}

test('controlled forms have separate wire shapes and preserve all six mastery boundaries', () => {
  for (const id of competencies) {
    const form = controlledForm(id)
    assert.ok(form.questions.every(question => !('correct' in question) && !('feedback' in question)))
    assert.ok(gradeControlled(id, responses(id), form.revision)?.passed, id)
    assert.equal(gradeControlled(id, responses(id), form.revision + 1), undefined)
  }
  assert.ok(gradeControlled('S', responses('S', [1, 3, 3, 3, 1, 4, 2]), 1)?.passed)
  assert.equal(gradeControlled('S', responses('S', [0, 3, 3, 3, 0, 4, 2]), 1)?.passed, false)
  assert.equal(gradeControlled('S', responses('S', [1, 3, 3, 3, 1, 1, 2]), 1)?.passed, false)
  assert.equal(gradeControlled('H', responses('H', [1]), 1)?.passed, false)
  for (const id of ['I', 'L', 'D'] as const) {
    const altered = answers[id].slice()
    altered[1] = (altered[1] + 1) % 3
    assert.equal(gradeControlled(id, responses(id, altered), 1)?.passed, false)
  }
  assert.ok(gradeControlled('E', responses('E', [1, 0, 2, 2, 0, 1]), 1)?.passed)
  assert.equal(gradeControlled('E', responses('E', [1, 0, 0, 2, 2, 1]), 1)?.passed, false)
  assert.equal(gradeControlled('E', responses('E', [1, 0, 1, 2, 0, 1]), 1), undefined)
})

test('CSV quotes separators and neutralises spreadsheet formula prefixes', () => {
  for (const text of ['=1+1', '  +1', '-1', '@SUM(1)', '\tSUM(1)', '\uFEFF=HYPERLINK("a")']) assert.match(csvCell(text), /^"?'/)
  assert.equal(csvCell('school,"club"'), '"school,""club"""')
  assert.equal(csvCell(0), '0')
  assert.equal(csvCell(undefined), '')
})

class CountedStore extends MemoryStore {
  reads = 0
  writes = 0
  override async get(key: string) {
    this.reads++
    return super.get(key)
  }
  override async commit(mutations: Mutation[]) {
    this.writes += mutations.filter(mutation => !mutation.check).length
    return super.commit(mutations)
  }
}

test('classroom results retain first submissions separately, survive room expiry, and enforce reporting scopes', async () => {
  const store = new CountedStore()
  let now = 1_800_000
  const frames = new Map<string, ServerEvent>()
  const audit: object[] = []
  const service = new LobbyService(store, async (_socket, event) => {
    if (event.requestId) frames.set(event.requestId, event)
  }, () => now, undefined, undefined, undefined, undefined, (operation, fields) => audit.push({ operation, ...fields }), 1)
  async function ask(socket: string, intent: object) {
    const requestId = randomUUID()
    await service.message(socket, JSON.stringify({ ...intent, v: 1, requestId }))
    const event = frames.get(requestId)
    assert.ok(event)
    return event
  }
  const grants = [issueFacilitator(now + 12 * 3_600_000), issueFacilitator(now + 12 * 3_600_000)]
  for (const { grant } of grants) await store.commit([replace(undefined, grant)])
  const secret = grants[0].secret
  async function admin(intent: object, token = secret) {
    return ask('facilitator', { ...intent, secret: token })
  }
  const created = await admin({ type: 'FACILITATOR_CREATE', config: { name: 'Assessment class', chapterId: 'minimart-mystery',
    difficulty: 'normal', participantLimit: 6, teamLimit: 2, teamSize: 3, admissionMinutes: 30 } })
  assert.ok(created.type === 'CLASSROOM_RESPONSE' && created.result.type === 'CLASSROOM_SUMMARY')
  const { id: classroomId, code } = created.result.classroom
  await admin({ type: 'FACILITATOR_LIFECYCLE', action: 'open', classroomId })
  async function join(name: string, team: number) {
    const proof = randomBytes(32).toString('base64url')
    assert.ok(await service.allowClassroomConnect('https://class.test', '192.0.2.5', new Set(['https://class.test']), name,
      `${classroomProtocol},join.${code}.${proof}`))
    const seat = await ask(name, { type: 'CLASSROOM_JOIN', proof, team, avatar: presets[0].avatar })
    assert.ok(seat.type === 'SESSION' && seat.room && seat.credential)
    return { ...seat, room: seat.room, credential: seat.credential }
  }
  const a = await join('a', 1)
  const b = await join('b', 1)
  const waiting = await join('waiting', 2)
  for (const socket of ['a', 'b']) await ask(socket, { type: 'SET_READY', ready: true })
  const started = await ask('a', { type: 'START_GAME' })
  assert.ok(started.type === 'GAME_STARTED' && started.room?.chapter)
  const { runId, contentRevision, version } = started.room.chapter
  const ready = { type: 'CHAPTER_SCENE_READY', runId, contentRevision, expectedVersion: version, location: 'Minimart' }
  for (const socket of ['a', 'b']) await ask(socket, ready)
  const form = await ask('a', { type: 'GET_CONTROLLED_ASSESSMENT', runId, competency: 'S' })
  assert.ok(form.type === 'CONTROLLED_ASSESSMENT' && form.assessment.form)
  assert.doesNotMatch(JSON.stringify(form), /"correct"|"feedback"|"score"|"answers"/)
  const submission = (competency: keyof typeof answers, choices?: number[]) => ({
    type: 'SUBMIT_CONTROLLED_ASSESSMENT', runId, competency, revision: 1, responses: responses(competency, choices),
  })
  const initial = submission('S', [0, 3, 3, 3, 0, 4, 2])
  const writes = store.writes
  const first = await ask('a', initial)
  assert.ok(first.type === 'CONTROLLED_ASSESSMENT')
  assert.equal(store.writes - writes, 1)
  assert.ok((await ask('a', initial)).type === 'CONTROLLED_ASSESSMENT')
  assert.equal(store.writes - writes, 1)
  const changed = await ask('a', submission('S'))
  assert.ok(changed.type === 'ERROR' && changed.code === 'ASSESSMENT_RECORDED')
  const badRevision = await ask('a', { ...submission('H'), revision: 2 })
  assert.ok(badRevision.type === 'ERROR' && badRevision.code === 'ASSESSMENT_REVISION')
  for (const competency of competencies.slice(1)) assert.equal((await ask('a', submission(competency))).type, 'CONTROLLED_ASSESSMENT')
  assert.equal((await ask('b', submission('S'))).type, 'CONTROLLED_ASSESSMENT')
  await service.disconnect('a')
  const release = await admin({ type: 'FACILITATOR_RELEASE', classroomId, roomId: a.room.id, participantId: a.playerId })
  assert.equal(release.type, 'CLASSROOM_RESPONSE')
  const restored = a.credential
  assert.ok(await service.allowClassroomConnect('https://class.test', '192.0.2.5', new Set(['https://class.test']), 'a-restored',
    `${classroomProtocol},resume.${restored.sessionId}.${restored.resumeToken}`))
  await ask('a-restored', { type: 'RESUME', credential: restored })
  await ask('a-restored', ready)
  const own = await ask('a-restored', { type: 'GET_CONTROLLED_ASSESSMENT', runId })
  assert.ok(own.type === 'CONTROLLED_ASSESSMENT' && own.assessment.submitted.length === 6)
  const key = individualKey(classroomId, a.playerId)
  const retained = await store.get(key)
  assert.ok(retained?.kind === 'individual-result' && retained.attempts.S && !retained.attempts.S.mastered && retained.attempts.S.correct === 6)
  assert.deepEqual(retained.responses?.S, initial.responses)
  const team = await store.get(teamResultKey(classroomId, a.room.id))
  assert.ok(team?.kind === 'team-result' && team.disconnects === 1 && team.reconnects === 1 && team.handoffs === 1)
  const room = await store.get(roomKey(a.room.code))
  assert.ok(room?.kind === 'room' && room.chapter?.progress)
  // Isolate persistence of an accepted report and mission clock from the full-game browser check.
  const completed: Room = { ...room, chapter: { ...room.chapter, status: 'ending-ready',
    progress: { ...room.chapter.progress, clock: { elapsedMs: 900_001, runningSince: null } },
    team: { completed: ['test-activity'], assessments: {}, report: { filedAt: now, finding: 'Finding', channel: 'Private',
      followUp: 'Check records', evidenceIds: [], timelineIds: [] } },
  } }
  assert.ok(await store.commit([replace(room, completed), ...await resultWrites(store, room, completed, now)]))
  const status = await admin({ type: 'FACILITATOR_ASSESSMENTS', classroomId })
  assert.ok(status.type === 'CLASSROOM_RESPONSE' && status.result.type === 'ASSESSMENT_SUMMARY')
  const s = status.result.summary
  assert.deepEqual([s.admitted, s.started, s.completedAll, s.incompleteStarted, s.teamsFormed, s.teamsStarted], [3, 2, 1, 1, 2, 1])
  assert.deepEqual([s.reportsFiled, s.overtimeCount, s.overtimeEligible, s.averageDurationMs], [1, 1, 1, 900_001])
  assert.deepEqual(s.competencies[0], { id: 'S', submitted: 2, mastered: 1, meanCorrect: 6.5, maximum: 7 })
  const request = { type: 'FACILITATOR_EXPORT', classroomId, kind: 'individual', offset: 0 }
  const cross = await admin(request, grants[1].secret)
  assert.ok(cross.type === 'ERROR' && cross.code === 'CLASSROOM_FORBIDDEN')
  const bound = await ask('b', { ...request, secret })
  assert.ok(bound.type === 'ERROR' && bound.code === 'FACILITATOR_REQUIRED')
  now += 4 * 3_600_000
  const exported = await admin(request)
  assert.ok(exported.type === 'CLASSROOM_RESPONSE' && exported.result.type === 'ASSESSMENT_EXPORT')
  const csv = exported.result.csv
  assert.equal(csv.trimEnd().split('\r\n').length, 19)
  assert.match(csv, /,never_started,,,,,0/)
  assert.match(csv, /,missing,,,,,0/)
  assert.ok(csv.includes(waiting.playerId) && csv.includes(b.playerId) && !csv.includes('archive-note-1') && !csv.includes(secret))
  const exportedTeam = await admin({ ...request, kind: 'team' })
  assert.ok(exportedTeam.type === 'CLASSROOM_RESPONSE' && exportedTeam.result.type === 'ASSESSMENT_EXPORT')
  assert.match(exportedTeam.result.csv, /,complete,true,900001,true,1,1,1,1/)
  assert.ok(!exportedTeam.result.csv.includes(a.playerId))
  assert.deepEqual((await store.get(key)), retained)
  const results = await readResultIndex(store, classroomId, now)
  assert.ok(results)
  assert.equal((await resultRows(store, results, 'individual')).length, 3)
  const grant = await store.get(grants[0].grant.pk)
  assert.ok(grant?.kind === 'facilitator')
  await store.commit([replace(grant, { ...grant, revokedAt: now })])
  const revoked = await admin(request)
  assert.ok(revoked.type === 'ERROR' && revoked.code === 'FACILITATOR_REQUIRED')
  assert.equal(await readResultIndex(store, classroomId, results.expiresAt), undefined)
  const expiredGrant = issueFacilitator(now, [{ id: classroomId, name: results.name }])
  await store.commit([replace(undefined, expiredGrant.grant)])
  const expired = await admin(request, expiredGrant.secret)
  assert.ok(expired.type === 'ERROR' && expired.code === 'FACILITATOR_REQUIRED')
  now = results.expiresAt
  const newGrant = issueFacilitator(now + 3_600_000, [{ id: classroomId, name: results.name }])
  await store.commit([replace(undefined, newGrant.grant)])
  const expiredResults = await admin(request, newGrant.secret)
  assert.ok(expiredResults.type === 'ERROR' && expiredResults.code === 'RESULTS_UNAVAILABLE')
  assert.equal(resultRetentionDays(undefined), 30)
  assert.throws(() => resultRetentionDays('0'))
  assert.doesNotMatch(JSON.stringify(audit), /archive-note|resumeToken|correct|mastered/)
})

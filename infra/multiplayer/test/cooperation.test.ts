import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { minimartMystery } from '../../../src/chapters/minimartMystery'
import { beginInvestigation, startChapter } from '../../../src/chapters/progress'
import { presets } from '../../../src/state/avatar'
import type { Point } from '../../../src/state/saveGame'
import type { TeamBoardEdit } from '../../../src/multiplayer/cooperation'
import type { WorldLocation } from '../../../src/multiplayer/movement'
import { parseRequest, type Intent, type ServerEvent } from '../../../src/multiplayer/protocol'
import { MemoryStore } from '../src/memory'
import { motionKey, replace, roomKey, type Member, type Mutation } from '../src/model'
import { createChapterSession } from '../src/chapterSession'
import { applyCooperation, reconcileCooperation } from '../src/cooperation'
import { LobbyService } from '../src/service'
import { chapterRecoverySetting } from '../src/recovery'
import { walkable } from '../src/worldGeometry'

const chapterId = minimartMystery.id
const challenges = minimartMystery.shield.challenges
const code = 'ABC234'
const avatar = presets[0].avatar

class MeasuredStore extends MemoryStore {
  readonly commits: Mutation[][] = []
  override async commit(mutations: Mutation[]) {
    const accepted = await super.commit(mutations)
    if (accepted) this.commits.push(mutations)
    return accepted
  }
}

function view(event: ServerEvent) {
  assert('room' in event && event.room?.chapter)
  return event.room.chapter
}

async function game(size: number, recoveryMs?: number) {
  const sockets = Array.from({ length: size }, (_, index) => 'player-' + index)
  const store = new MeasuredStore()
  const events: { socket: string; message: ServerEvent }[] = []
  let now = 100_000
  const service = new LobbyService(store, async (socket, message) => { events.push({ socket, message }) }, () => now, () => code,
    undefined, recoveryMs)
  async function send(socket: string, intent: Intent, requestId = randomUUID()) {
    await service.message(socket, JSON.stringify({ ...intent, requestId, v: 1 }))
    const response = events.findLast(event => event.socket === socket && event.message.requestId === requestId)
    assert(response, JSON.stringify(intent))
    return response.message
  }
  const secrets = sockets.map(() => randomBytes(32).toString('hex'))
  const sessions = await Promise.all(sockets.map(async (socket, index) => {
    const response = await send(socket, { type: 'HELLO', guardianSecret: secrets[index] })
    assert(response.type === 'SESSION' && response.credential)
    return response
  }))
  await send(sockets[0], { type: 'CREATE_CHAPTER_ROOM', chapterId, profile: { name: 'Host', avatar } })
  for (const [index, socket] of sockets.slice(1).entries()) {
    await send(socket, { type: 'JOIN_CHAPTER_ROOM', chapterId, code, profile: { name: `Guest ${index}`, avatar } })
  }
  await Promise.all(sockets.map(socket => send(socket, { type: 'SET_READY', ready: true })))
  const start = view(await send(sockets[0], { type: 'START_GAME', difficulty: 'challenge' }))
  const { runId } = start
  const sceneReady = (socket: string, location: WorldLocation = 'Minimart') =>
    send(socket, { type: 'CHAPTER_SCENE_READY', runId, contentRevision: start.contentRevision, expectedVersion: start.version, location,
      viewed: size === 3 ? ['opening:1', 'case-filed:1'] : ['opening:1'] })
  const ent = (socket: string) => send(socket, { type: 'GET_CHAPTER_ENTRY', runId })
  await Promise.all(sockets.map(socket => sceneReady(socket)))
  const opening = view(await send(sockets[0], { type: 'HEARTBEAT' })).cutscene!
  await Promise.all(sockets.map(socket => send(socket, { type: 'CUTSCENE_SKIP_VOTE', runId, playbackId: opening.playbackId, agree: true })))
  const originalIds = new Map(sockets.map((socket, index) => [socket, sessions[index].playerId]))
  const actorId = (socket: string) => socket === 'new-peer' ? sessions[1].playerId : originalIds.get(socket)!
  async function durable() {
    const room = await store.get(roomKey(code))
    assert(room?.kind === 'room' && room.chapter)
    return room.chapter
  }
  const activity = async () => {
    const entry = (await durable()).team?.activity
    assert(entry)
    return entry
  }
  async function position(socket: string, point: Point, location: WorldLocation = 'Minimart') {
    assert(walkable(location, point), JSON.stringify(point))
    const playerId = actorId(socket)
    const pk = motionKey(runId, playerId)
    const previous = await store.get(pk)
    assert(await store.commit([replace(previous, { pk, kind: 'motion', rev: 0, ttl: 999, connectionId: socket, sequence: 1,
      acceptedAt: now, budget: 1, player: { ...point, location, playerId, order: 1, facing: 'front', moving: false } })]))
  }
  const discover = (socket: string, evidence: string) => send(socket, { type: 'CHAPTER_DISCOVER', runId, evidence })
  const ask = (socket: string, witness: string, question: string) => send(socket, { type: 'CHAPTER_INTERVIEW', runId, witness, question })
  async function work(index: number, socket: string, bad = false, attempt = 1, requestId?: ReturnType<typeof randomUUID>) {
    const challenge = challenges[index]
    const state = await durable()
    const evidence = state.team?.assessments[challenge.id]?.evidence ?? []
    const responses = Object.fromEntries(challenge.tasks.filter(task => !('optional' in task) || !task.optional ||
      ('source' in task && task.source && evidence.includes(task.source))).map(task => [task.id, task.correct]))
    if (bad) responses.stock = 'assumption'
    return send(socket, { type: 'INDIVIDUAL_ASSESSMENT_SUBMIT', runId, challengeId: challenge.id, revision: 1, attempt, responses }, requestId)
  }
  async function shareAll() {
    const current = await activity()
    const hands: string[][] = []
    for (const socket of sockets) {
      const own = await send(socket, { type: 'GET_CHAPTER_PRIVATE', runId })
      assert(own.type === 'ROOM_UPDATED' && own.chapterSelf?.playerId === actorId(socket))
      const clues = own.chapterSelf.team?.clues ?? []
      hands.push(clues.map(clue => clue.id))
      for (const clue of clues) {
        const response = await send(socket, { type: 'TEAM_SHARE_CLUE', runId, challengeId: current.id, clueId: clue.id })
        assert.notEqual(response.type, 'ERROR')
      }
    }
    assert.ok(hands.every(clues => clues.length))
    assert.equal(new Set(hands.flat()).size, 4)
  }
  async function place(slot: string, card: string, requestId?: ReturnType<typeof randomUUID>) {
    const current = await activity()
    const owner = sockets.find(socket => actorId(socket) === current.owners[card])
    assert(owner, card)
    return send(owner, { type: 'TEAM_CHALLENGE_PLACE', runId, challengeId: current.id, expectedVersion: current.revision,
      slotId: slot, cardId: card, expectedCardId: current.placements[slot] ?? null,
      expectedSourceSlot: Object.keys(current.placements).find(from => current.placements[from] === card) ?? null }, requestId)
  }
  async function review(socket = sockets[0]) {
    const current = await activity()
    return send(socket, { type: 'TEAM_CHALLENGE_REVIEW', runId, challengeId: current.id, expectedVersion: current.revision })
  }
  return { sockets, sessions, secrets, store, events, service, runId, sceneReady, ent, send, durable, position, discover, ask, actorId,
    work, activity, place, review, shareAll, time: () => now, jump: (ms: number) => { now += ms } }
}

for (const size of [2, 3, 4]) test(`${size} participants can file the team report and complete the shared ending`, async () => {
  const g = await game(size)
  const [host, peer] = g.sockets
  const { runId } = g
  const roomPutsSince = (index: number) => g.store.commits.slice(index).filter(items => items.some(item => item.after?.kind === 'room')).length
  for (const [index, evidence] of ['stock', 'display', 'sales', 'incident'].entries()) {
    const record = minimartMystery.investigation.evidence.find(item => item.id === evidence)!
    const socket = g.sockets[index % size]
    await g.position(socket, record.at)
    assert.notEqual((await g.discover(socket, evidence)).type, 'ERROR')
  }
  assert.equal((await g.activity()).phase, 'assessment')
  const beforeS = g.store.commits.length
  const receipt = randomUUID()
  const first = await g.work(0, host, true, 1, receipt)
  assert(first.type === 'ROOM_UPDATED' && first.chapterSelf?.team?.assessment?.awaitingTeam)
  assert.equal(first.chapterSelf.team.assessment.result, undefined)
  assert.equal((await g.work(0, host, true, 1, receipt)).type, 'ROOM_UPDATED')
  const resubmission = await g.work(0, host)
  assert(resubmission.type === 'ERROR' && resubmission.code === 'ASSESSMENT_RECORDED')
  const unrelated = await g.send(peer, { type: 'GET_CHAPTER_PRIVATE', runId: randomUUID() })
  assert(unrelated.type === 'ERROR' && unrelated.code === 'CHAPTER_UNAVAILABLE')
  await Promise.all(g.sockets.slice(1).map(socket => g.work(0, socket)))
  const result = (await g.durable()).seats[g.actorId(host)].teamAssessments?.[challenges[0].id]
  assert(result && !result.first.passed && result.first.submittedAt === g.time())
  await g.work(0, host, false, 2)
  const practiced = (await g.durable()).seats[g.actorId(host)].teamAssessments?.[challenges[0].id]
  assert.deepEqual(practiced?.first, result.first)
  assert.equal(practiced?.retries[0].passed, true)
  assert.equal(roomPutsSince(beforeS), size + 1)
  const encounter = { type: 'TEAM_START_ENCOUNTER', runId, challengeId: challenges[1].id } as const
  const remote = await g.send(host, encounter)
  assert(remote.type === 'ERROR' && remote.code === 'OUT_OF_REACH')
  await g.position(host, { x: 4.37, y: 3.31 })
  const beforeH = g.store.commits.length
  await g.send(host, encounter)
  await Promise.all(g.sockets.map(socket => g.work(1, socket)))
  assert.equal(roomPutsSince(beforeH), size + 1)
  assert.ok((await g.durable()).progress?.story.includes('paused-with-jun'))
  await g.ask(host, 'jun', 'observed')
  await g.ask(host, 'jun', 'heard')
  const pressure = view(await g.ask(host, 'jun', 'pressure'))
  assert.ok(!pressure.investigation.notebook.discovered.includes('jun-pressure'))
  await g.position(peer, { x: 8.31, y: 4.32 })
  await g.ask(peer, 'cashier', 'audit')
  assert.equal((await g.activity()).phase, 'discussion')
  const beforeI = g.store.commits.length
  await g.shareAll()
  await Promise.all(g.sockets.map(socket => g.work(2, socket)))
  assert.equal(roomPutsSince(beforeI), 2 * size + 4)
  const mid = await g.durable()
  assert.equal(mid.status, 'mid-story')
  assert.equal(mid.progress?.clock.runningSince, null)
  for (let line = 0; line < 2; line++) {
    const cutscene = (await g.durable()).cutscene!
    g.jump(cutscene.cueAt - g.time() + 10)
    await Promise.all(g.sockets.map(socket => g.send(socket, { type: 'CUTSCENE_READY', runId,
      playbackId: cutscene.playbackId, actionIndex: cutscene.actionIndex })))
  }
  assert.equal((await g.durable()).progress?.investigation?.interviews.filter(interview => interview.statement === 'jun-clarified').length, 1)
  assert.equal((await g.durable()).progress?.clock.runningSince, g.time())
  g.jump(20_000)
  await Promise.all(g.sockets.map(socket => g.send(socket, { type: 'HEARTBEAT' })))

  let current = await g.activity()
  assert.equal(new Set(Object.values(current.owners)).size, size)
  const timeline = ['logged', 'sale', 'seen', 'noticed', 'audited']
  const common = { type: 'TEAM_CHALLENGE_PLACE', runId, challengeId: current.id,
    expectedVersion: current.revision, expectedCardId: null, expectedSourceSlot: null } as const
  const owner = (card: string) => g.sockets.find(socket => current.owners[card] === g.actorId(socket))!
  const wrongOwner = await g.send(g.sockets.find(socket => socket !== owner('logged'))!, { ...common, cardId: 'logged', slotId: 'event-1' })
  assert(wrongOwner.type === 'ERROR' && wrongOwner.code === 'NOT_ASSIGNED')
  const beforeTimeline = g.store.commits.length
  const concurrent = await Promise.all([g.send(owner('logged'), { ...common, cardId: 'logged', slotId: 'event-1' }),
    g.send(owner('sale'), { ...common, cardId: 'sale', slotId: 'event-1' })])
  assert.equal(concurrent.filter(event => event.type === 'ERROR' && event.code === 'BOARD_CONFLICT').length, 1)
  const winner = (await g.activity()).placements['event-1']
  const losingSocket = concurrent[0].type === 'ERROR' ? owner('logged') : owner('sale')
  const latestBoard = g.events.findLast(event => event.socket === losingSocket && event.message.type === 'ROOM_UPDATED' &&
    !event.message.requestId)?.message
  assert.ok(latestBoard)
  assert.equal(view(latestBoard).team?.activity?.placements['event-1']?.id, winner)
  const disjoint = await Promise.all([g.send(owner('noticed'), { ...common, cardId: 'noticed', slotId: 'event-4' }),
    g.send(owner('audited'), { ...common, cardId: 'audited', slotId: 'event-5' })])
  assert.ok(disjoint.every(event => event.type === 'ROOM_UPDATED'))
  for (const [index, card] of timeline.entries()) await g.place(`event-${index + 1}`, card)
  assert.equal(new Set(Object.values((await g.activity()).placements)).size, 5)
  assert.equal(roomPutsSince(beforeTimeline), 8)
  await g.service.disconnect(peer)
  const priorHand = Object.entries(current.owners).filter(([, playerId]) => playerId === g.actorId(peer)).map(([id]) => id).sort()
  const resumed = await g.send('new-peer', { type: 'RESUME', credential: g.sessions[1].credential! })
  assert.equal(view(resumed).runId, runId)
  const personal = await g.ent('new-peer')
  assert(personal.type === 'ROOM_UPDATED' && personal.chapterSelf?.playerId === g.actorId(peer))
  assert.deepEqual(personal.chapterSelf.team?.cards.map(card => card.id).sort(), priorHand)
  const old = await g.send(peer, { type: 'GET_CHAPTER_PRIVATE', runId })
  assert(old.type === 'ERROR' && old.code === 'SESSION_REQUIRED')
  await g.sceneReady('new-peer')
  g.sockets[1] = 'new-peer'
  await g.review()
  const locked = await g.review()
  assert(locked.type === 'ERROR' && locked.code === 'BOARD_LOCKED')
  await Promise.all(g.sockets.map(socket => g.work(3, socket)))
  const rippleEntry = await g.send(host, { type: 'GET_CHAPTER_PRIVATE', runId })
  assert(rippleEntry.type === 'ROOM_UPDATED' && rippleEntry.chapterSelf?.team)
  assert.ok(rippleEntry.chapterSelf.team.cards.length)
  assert.deepEqual(rippleEntry.chapterSelf.team.history[challenges[3].id].tasks, [])
  const privateReview = await g.send(host, { type: 'GET_CHAPTER_PRIVATE', runId, challengeId: challenges[3].id })
  assert(privateReview.type === 'ROOM_UPDATED' && privateReview.chapterSelf?.team?.review)
  assert.equal(privateReview.chapterSelf.team.review.tasks.length, 6)
  assert.ok(Buffer.byteLength(JSON.stringify(privateReview)) < 32_768)
  current = await g.activity()
  const cards = Object.keys(current.owners)
  assert.equal(new Set(cards.map(card => current.owners[card])).size, size)
  const wrongBank = await g.place('confront:later', 'immediate:tension')
  assert(wrongBank.type === 'ERROR' && wrongBank.code === 'INVALID_SLOT')
  const beforeRipple = g.store.commits.length
  for (const [chain, links] of Object.entries({ confront: ['tension', 'safety'], share: ['spread', 'reputation'], report: ['compare', 'follow-up'] })) {
    await g.place(`decision:${chain}`, `decision:${chain}`)
    await g.place(`${chain}:immediate`, `immediate:${links[0]}`)
    await g.place(`${chain}:later`, `later:${links[1]}`)
  }
  await g.review()
  assert.equal(roomPutsSince(beforeRipple), 10)
  const beforeL = g.store.commits.length
  await g.send(host, { type: 'TEAM_START_ENCOUNTER', runId, challengeId: challenges[4].id })
  await Promise.all(g.sockets.map(socket => g.work(4, socket)))
  await g.shareAll()
  for (const [slot, card] of Object.entries({ opening: 'opening:listen', alternative: 'alternative:facts', next: 'next:private' })) await g.place(slot, card)
  await g.review()
  assert.equal(roomPutsSince(beforeL), 2 * size + 9)

  async function edit(edit: TeamBoardEdit) {
    const board = await g.activity()
    const event = await g.send(host, { type: 'TEAM_BOARD_EDIT', runId, challengeId: board.id, expectedVersion: board.revision, edit })
    assert.notEqual(event.type, 'ERROR')
  }
  const beforeBoard = g.store.commits.length
  const unsupported = view(await g.review()).team?.activity
  assert.equal(unsupported?.attempts, 1)
  for (const id of ['display', 'stock', 'sales', 'incident']) await edit({ type: 'select', evidence: id, selected: true })
  for (const pair of [['display', 'stock'], ['sales', 'incident']] as const) await edit({ type: 'link', pair, selected: true })
  for (const claim of ['unaccounted', 'nearby', 'rumour']) await edit({ type: 'verdict', claim, verdict: claim === 'unaccounted' ? 'supported' : 'unsupported' })
  await g.review()
  assert.equal(roomPutsSince(beforeBoard), 11)
  const beforeD = g.store.commits.length
  await Promise.all(g.sockets.map(socket => g.work(5, socket)))
  await g.shareAll()
  for (const [slot, card] of Object.entries({ channel: 'channel:shopkeeper', wording: 'wording:uncertain', 'follow-up': 'follow-up:staff' })) await g.place(slot, card)
  const final = await Promise.all([g.review(), g.review(g.sockets[1])])
  assert.equal(final.filter(event => event.type === 'ERROR').length, 1)
  assert.equal(roomPutsSince(beforeD), 2 * size + 8)
  const completed = await g.durable()
  assert.equal(completed.status, 'ending')
  assert.equal(completed.progress?.clock.runningSince, null)
  assert.ok(completed.team?.report?.finding.includes('unaccounted for'))
  assert.equal(completed.team?.report?.filedAt, g.time())
  assert.equal(completed.team?.report?.channel, challenges[5].filedReport.channel)
  assert.equal(completed.team?.report?.followUp, challenges[5].filedReport.followUp)
  assert.equal(completed.team?.completed.length, 8)
  assert.deepEqual(completed.team?.reviews?.['shared-evidence-board'], { attempts: 2, firstCorrect: false })
  assert.deepEqual(completed.progress?.assessments, {})
  for (const member of Object.values(completed.seats)) {
    assert.equal(Object.keys(member.teamAssessments ?? {}).length, 6)
    for (const challenge of challenges) {
      assert.equal(member.teamAssessments?.[challenge.id]?.first.passed, member.playerId !== g.actorId(host) || challenge.competency !== 'S')
    }
  }
  for (const event of g.events) {
    if ('chapterSelf' in event.message && event.message.chapterSelf) {
      const expected = event.socket === 'new-peer' ? g.sessions[1].playerId : g.actorId(event.socket)
      assert.equal(event.message.chapterSelf.playerId, expected)
    }
    if ('room' in event.message && event.message.room?.chapter) assert.doesNotMatch(JSON.stringify(event.message.room.chapter), /"answers"|"passed"|"owners"|"firstAttempt"/)
  }
  const playbackId = completed.cutscene!.playbackId
  const guardianReceipt = async (socket: string, requestId?: ReturnType<typeof randomUUID>) => {
    const answer = await g.send(socket, { type: 'GET_PROGRESSION', runId }, requestId)
    assert(answer.type === 'GUARDIAN_PROGRESSION')
    return answer.progression
  }
  assert.equal((await guardianReceipt(host)).reward, undefined)
  const vote = { type: 'CUTSCENE_SKIP_VOTE', runId, playbackId, agree: true } as const
  async function resumeEndingPeer() {
    const socket = g.sockets[1]
    const before = await g.durable()
    await g.service.disconnect(socket)
    const resumed = view(await g.send(socket, { type: 'RESUME', credential: g.sessions[1].credential! }))
    assert.equal(resumed.cutscene?.playbackId, playbackId)
    assert.equal(resumed.cutscene?.actionIndex, before.cutscene?.actionIndex)
    assert.equal(resumed.clock.elapsedMs, completed.progress?.clock.elapsedMs)
    assert.deepEqual(resumed.completion, before.completion)
    await g.ent(socket)
    await g.sceneReady(socket)
  }
  if (size === 2) await resumeEndingPeer()
  const firstVote = await g.send(host, vote)
  if (size === 3) {
    assert.equal(view(firstVote).status, 'ending')
    for (const socket of g.sockets.slice(1)) await g.send(socket, vote)
  } else {
    assert(firstVote.type === 'ERROR' && firstVote.code === 'REPLAY_REQUIRED')
    if (size === 4) await g.send(g.sockets[3], { type: 'LEAVE_ROOM' })
    for (let step = 0; step < 8 && (await g.durable()).status === 'ending'; step++) {
      const cutscene = (await g.durable()).cutscene!
      g.jump(cutscene.cueAt - g.time() + 10)
      for (const socket of g.sockets.filter(socket => cutscene.activePlayerIds.includes(g.actorId(socket)))) {
        if (size === 2 && step === 3 && socket !== host) await resumeEndingPeer()
        await g.send(socket, { type: 'CUTSCENE_READY', runId, playbackId, actionIndex: cutscene.actionIndex })
      }
    }
  }
  const ending = await g.durable()
  assert.equal(ending.status, 'completed')
  assert.equal(ending.cutscene?.status, size === 3 ? 'skipped' : 'complete')
  assert.equal(ending.completion?.elapsedMs, completed.progress?.clock.elapsedMs)
  assert.equal(ending.completion?.initialTeamSize, size)
  assert.equal(ending.completion?.finalTeamSize, size === 4 ? 3 : size)
  assert.equal(ending.completion?.shieldActivities, 6)
  assert.equal(ending.progress?.story.filter(event => event === minimartMystery.ending.completionEvent).length, 1)
  assert.deepEqual(ending.completion?.report, completed.team?.report)
  const eligibleSockets = size === 4 ? g.sockets.slice(0, 3) : g.sockets
  const uniqueProfiles = new Set<string>()
  for (const socket of eligibleSockets) {
    const id = randomUUID()
    const earned = await guardianReceipt(socket, id)
    assert.equal(earned.reward?.id, ending.completion?.rewardHook.key)
    assert.equal(earned.profile.xp, 200)
    assert.equal(earned.profile.coins, 80)
    assert.deepEqual(await guardianReceipt(socket, id), earned)
    uniqueProfiles.add(earned.profile.id)
  }
  assert.equal(uniqueProfiles.size, eligibleSockets.length)
  if (size === 4) assert.equal((await guardianReceipt(g.sockets[3])).reward, undefined)
  const awardWrites = g.store.commits.filter(batch => batch.some(mutation => mutation.after?.kind === 'guardian-reward'))
  assert.equal(awardWrites.length, 1)
  assert.equal(awardWrites[0].filter(mutation => mutation.after?.kind === 'guardian-reward').length, eligibleSockets.length)
  assert(awardWrites[0].some(mutation => mutation.after?.kind === 'room' && mutation.after.chapter?.status === 'completed'))
  await g.send('persistent-guardian', { type: 'HELLO', guardianSecret: g.secrets[0] })
  assert.deepEqual(await guardianReceipt('persistent-guardian'), await guardianReceipt(host))
  await g.send('unrelated-guardian', { type: 'HELLO', guardianSecret: randomBytes(32).toString('hex') })
  assert.equal((await guardianReceipt('unrelated-guardian')).reward, undefined)
  if (size === 2) await resumeEndingPeer()
  const duplicate = await g.send(host, vote)
  assert(duplicate.type === 'ERROR' && duplicate.code === 'CUTSCENE_CHANGED')
  await g.send(g.sockets[1], { type: 'LEAVE_ROOM' })
  assert.deepEqual((await g.durable()).completion, ending.completion)
})

test('cooperative protocol rejects spoofed identities, malformed assessment data and invalid version fields', () => {
  const base = { v: 1, requestId: randomUUID(), runId: randomUUID(), challengeId: challenges[0].id }
  const response = { ...base, type: 'INDIVIDUAL_ASSESSMENT_SUBMIT', revision: 1, attempt: 1, responses: { stock: 'relevant' } }
  assert.ok(parseRequest(response))
  assert.equal(parseRequest({ ...response, playerId: 'another' }), null)
  assert.equal(parseRequest({ ...response, responses: { stock: 5 } }), null)
  assert.equal(parseRequest({ ...base, type: 'TEAM_CHALLENGE_REVIEW', expectedVersion: -1 }), null)
  assert.equal(parseRequest({ ...base, type: 'TEAM_BOARD_EDIT', expectedVersion: 1, edit: { type: 'link', pair: ['stock', 'stock'], selected: true } }), null)
})

test('the existing per-socket throttle identifies the rejected request so the client can retry', async () => {
  const replies: ServerEvent[] = []
  const service = new LobbyService(new MemoryStore(), async (_socket, event) => { replies.push(event) }, () => 1000)
  for (let index = 0; index < 60; index++) {
    await service.message('socket', JSON.stringify({ v: 1, requestId: randomUUID(), type: 'HELLO' }))
  }
  const requestId = randomUUID()
  await service.message('socket', JSON.stringify({ v: 1, requestId, type: 'GET_CHAPTER_PRIVATE', runId: randomUUID() }))
  const last = replies.at(-1)
  assert(last?.type === 'ERROR' && last.code === 'THROTTLED')
  assert.equal(last.requestId, requestId)
})

test('late participation can open a stalled assessment without recording results for inactive players', async () => {
  const g = await game(2)
  const [host, peer] = g.sockets
  for (const record of minimartMystery.investigation.evidence.filter(item => item.location === 'Minimart')) {
    await g.position(host, record.at)
    await g.discover(host, record.id)
  }
  for (let i = 0; i < 10; i++) {
    g.jump(20_000)
    await Promise.all(g.sockets.map(socket => g.send(socket, { type: 'HEARTBEAT' })))
  }
  assert.equal((await g.activity()).phase, 'assessment')
  assert.equal((await g.work(0, host)).type, 'ROOM_UPDATED')
  const session = await g.durable()
  assert.equal(session.team?.activity?.id, challenges[1].id)
  assert.ok(session.seats[g.actorId(host)].teamAssessments?.[challenges[0].id])
  assert.equal(session.seats[g.actorId(peer)].teamAssessments, undefined)
  const late = await g.work(0, peer)
  assert(late.type === 'ERROR' && late.code === 'ASSESSMENT_CLOSED')
})

test('card ownership stays stable through recovery grace and reassigns after expiry without duplicating placements', () => {
  const members = ['a', 'b', 'c', 'd'].map(id => ({ id, name: id, avatar, ready: true, lastSeen: 0,
    sessionId: 'session-' + id, connectionId: 'socket-' + id, role: 'guest' as const })) satisfies Member[]
  const chapter = minimartMystery
  const initialized = createChapterSession(chapter, randomUUID(), members, 0, 1)
  const run = beginInvestigation(startChapter(chapter), 0)
  assert(run.investigation)
  const session = reconcileCooperation(chapter, {
    ...initialized, status: 'investigation', progress: { ...run,
      completed: ['reconstruct-incident'], story: ['classified-evidence', 'paused-with-jun', 'reviewed-pressure', chapter.investigation.midStory.completedBy],
      investigation: { ...run.investigation, timeline: { ...run.investigation.timeline, solved: true } } },
  }, members, 0)
  assert.equal(session.team?.activity?.id, challenges[3].id)
  const previous = session.team?.activity!
  const offline = members.map(member => member.id === 'b' ? { ...member, offlineAt: 1000 } : member)
  assert.equal(reconcileCooperation(chapter, session, offline, 12_000), session)
  const redistributed = reconcileCooperation(chapter, session, offline, 62_000).team?.activity
  assert.ok(redistributed)
  assert.deepEqual(Object.keys(redistributed.owners).sort(), Object.keys(previous.owners).sort())
  assert.ok(!Object.values(redistributed.owners).includes('b'))
  assert.equal(redistributed.assignmentRevision, previous.assignmentRevision + 1)
  assert.deepEqual(redistributed.placements, {})

  const board = { ...session, team: { ...session.team!, activity: { ...previous, phase: 'board' as const } } }
  const intent = { type: 'TEAM_RECOVER_ROLES', runId: board.runId, challengeId: previous.id } as const
  const early = applyCooperation(chapter, board, members[0], intent, 1000, false)
  assert('code' in early && early.code === 'ROLES_CURRENT')
  assert.equal(reconcileCooperation(chapter, board, members, 200_000), board)
  const claimed = applyCooperation(chapter, board, members[0], intent, 200_000, false)
  assert(!('code' in claimed))
  const recovered = reconcileCooperation(chapter, claimed, members, 200_000).team?.activity
  assert.ok(recovered)
  assert.deepEqual(new Set(Object.values(recovered.owners)), new Set(['a']))
  assert.deepEqual(recovered.placements, {})
})

test('a host can release an offline seat, preserving placed cards and assessments through resume and succession', async () => {
  const g = await game(3, 15_000)
  const [host, peer, guest] = g.sockets
  for (const record of minimartMystery.investigation.evidence.filter(item => item.location === 'Minimart')) {
    await g.position(host, record.at)
    await g.discover(host, record.id)
  }
  await Promise.all(g.sockets.map(socket => g.work(0, socket)))
  const room = await g.store.get(roomKey(code))
  assert(room?.kind === 'room' && room.chapter?.progress?.investigation)
  const progress = room.chapter.progress
  // Set up a timeline from known Chapter 1 milestones for the targeted recovery test.
  assert(await g.store.commit([replace(room, { ...room, chapter: { ...room.chapter,
    team: { completed: challenges.slice(0, 3).map(challenge => challenge.id), assessments: room.chapter.team!.assessments },
    progress: { ...progress, story: [...progress.story, 'classified-evidence', 'paused-with-jun', 'reviewed-pressure',
      minimartMystery.investigation.midStory.completedBy] },
  } })]))
  await g.send(host, { type: 'HEARTBEAT' })
  const activity = await g.activity()
  const card = Object.keys(activity.owners).find(id => activity.owners[id] === g.actorId(peer))!
  await g.place('event-1', card)
  const accepted = await g.activity()
  const review = (await g.durable()).seats[g.actorId(peer)].teamAssessments
  const release = { type: 'CHAPTER_RELEASE_ROLES', runId: g.runId, participantId: g.actorId(peer) } as const
  const online = await g.send(host, release)
  assert(online.type === 'ERROR' && online.code === 'PARTICIPANT_AVAILABLE')
  await g.service.disconnect(peer)
  const stale = await g.send(peer, { type: 'GET_CHAPTER_PRIVATE', runId: g.runId })
  assert(stale.type === 'ERROR' && stale.code === 'SESSION_REQUIRED')
  const forbidden = await g.send(guest, release)
  assert(forbidden.type === 'ERROR' && forbidden.code === 'HOST_ONLY')
  const reserved = await g.activity()
  assert.deepEqual(reserved.owners, accepted.owners)
  await g.send(host, release)
  await g.send(host, release)
  const recovered = await g.durable()
  assert.equal(recovered.roleReleases?.length, 1)
  assert.equal(recovered.roleReleases[0].actorId, g.actorId(host))
  assert.equal(recovered.team?.handoffs?.length, 1)
  assert.ok(recovered.team.handoffs[0].transfers.every(transfer => transfer.from === g.actorId(peer) && transfer.reason === 'released'))
  assert.deepEqual(recovered.team.activity?.placements, accepted.placements)
  assert.deepEqual(recovered.seats[g.actorId(peer)].teamAssessments, review)
  g.jump(4000)
  const returned = await g.send('new-peer', { type: 'RESUME', credential: g.sessions[1].credential! })
  assert.equal(view(returned).runId, g.runId)
  const personal = await g.ent('new-peer')
  assert(personal.type === 'ROOM_UPDATED' && personal.chapterSelf?.team)
  assert.equal(personal.chapterSelf.playerId, g.actorId(peer))
  assert.deepEqual(personal.chapterSelf.team.cards, [])
  assert.deepEqual(personal.chapterSelf.team.history[challenges[0].id].result, review?.[challenges[0].id])
  await g.sceneReady('new-peer')
  const rejected = await g.send('new-peer', { type: 'TEAM_CHALLENGE_PLACE', runId: g.runId,
    expectedVersion: accepted.revision, challengeId: accepted.id, slotId: 'event-2', cardId: card,
    expectedSourceSlot: 'event-1', expectedCardId: null })
  assert(rejected.type === 'ERROR' && rejected.code === 'NOT_ASSIGNED')

  await g.send(host, { type: 'LEAVE_ROOM' })
  const successor = await g.send('new-peer', { type: 'HEARTBEAT' })
  assert('room' in successor && successor.room?.chapter)
  assert.equal(successor.room.players.find(player => player.role === 'host')?.id, g.actorId(peer))
  assert.equal(successor.room.chapter.runId, g.runId)
  assert.deepEqual((await g.activity()).placements, accepted.placements)
  assert.deepEqual((await g.durable()).seats[g.actorId(peer)].teamAssessments, review)
})

test('expired host recovery elects a successor while returning the old host an explicit expired seat result', async () => {
  const g = await game(2, 15_000)
  const [host, peer] = g.sockets
  const before = await g.durable()
  await g.service.disconnect(host)
  g.jump(14_999)
  const temporary = await g.send(peer, { type: 'HEARTBEAT' })
  assert('room' in temporary && temporary.room?.chapter)
  assert.equal(temporary.room.players.find(player => player.role === 'host')?.id, g.actorId(host))
  assert.equal(temporary.room.players.find(player => player.role === 'host')?.recoveryUntil, g.time() + 1)
  g.jump(1)
  const permanent = await g.send(peer, { type: 'HEARTBEAT' })
  assert('room' in permanent && permanent.room?.chapter)
  assert.equal(permanent.room.players.length, 1)
  assert.equal(permanent.room.players[0].role, 'host')
  assert.equal(permanent.room.chapter.runId, g.runId)
  assert.deepEqual((await g.durable()).progress?.clock, before.progress?.clock)
  const expired = await g.send('new-host', { type: 'RESUME', credential: g.sessions[0].credential! })
  assert(expired.type === 'SESSION' && expired.recoveryExpired && !expired.room)
})

test('replacing a connection before its scene is ready preserves the original recovery deadline', async () => {
  const g = await game(2, chapterRecoverySetting('15'))
  const [host, peer] = g.sockets
  const deadline = g.time() + 15_000
  await g.service.disconnect(host)
  g.jump(5_000)
  const credential = g.sessions[0].credential!
  const resume = { type: 'RESUME', credential } as const
  const first = await g.send('first-reload', resume)
  assert(first.type === 'SESSION' && first.room)
  assert.equal(first.room.players.find(player => player.id === first.playerId)?.recoveryUntil, deadline)
  g.jump(7_000)
  const second = await g.send('second-reload', resume)
  assert(second.type === 'SESSION' && second.room)
  assert.equal(second.room.players.find(player => player.id === second.playerId)?.recoveryUntil, deadline)
  assert(!second.room.chapter?.readyPlayerIds.includes(second.playerId))
  const stale = await g.send('first-reload', { type: 'GET_CHAPTER_PRIVATE', runId: g.runId })
  assert(stale.type === 'ERROR' && stale.code === 'SESSION_REQUIRED')
  g.jump(3_001)
  assert.equal(view(await g.send(peer, { type: 'HEARTBEAT' })).readyPlayerIds.length, 1)
  await g.sceneReady('second-reload')
  const ready = await g.send(peer, { type: 'HEARTBEAT' })
  assert('room' in ready && ready.room?.chapter)
  assert.equal(ready.room.players.find(player => player.id === second.playerId)?.recoveryUntil, undefined)
  assert.ok(ready.room.chapter.readyPlayerIds.includes(second.playerId))
  assert.throws(() => chapterRecoverySetting('0'), /whole seconds/)
})

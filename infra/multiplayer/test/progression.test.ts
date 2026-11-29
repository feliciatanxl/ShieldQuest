import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { completeChapterEnding, type ChapterReport } from '../../../src/chapters/completion'
import { minimartMystery } from '../../../src/chapters/minimartMystery'
import { startChapter } from '../../../src/chapters/progress'
import { calculateReward, guardianLevel, guardianRanks, newProgression, type RewardPolicy } from '../../../src/chapters/rewards'
import { presets } from '../../../src/state/avatar'
import { createChapterSession } from '../src/chapterSession'
import { MemoryStore } from '../src/memory'
import { makeRoom, replace, type Member, type Room, type Session } from '../src/model'
import { completionRewardWrites, guardianIdFromSecret, privateProgression } from '../src/progression'
import { parseRequest } from '../../../src/multiplayer/protocol'

const chapter = minimartMystery
const now = 2_000_000
const report: ChapterReport = { finding: chapter.investigation.board.finding, channel: 'Staff', followUp: 'Review',
  evidenceIds: ['display', 'stock'], timelineIds: [], filedAt: now - 5000 }

function resolved(runId = randomUUID(), optional = false, options = { mode: 'cooperative' as 'solo' | 'cooperative' }) {
  const started = startChapter(chapter, 'challenge')
  const run = { ...started, phase: 'ending' as const, completed: chapter.objectives.map(objective => objective.id),
    story: [...chapter.ending.requiredEvents], clock: { elapsedMs: 750_000, runningSince: null },
    investigation: started.investigation && { ...started.investigation,
      discovered: optional ? chapter.ending.summary.optionalDiscoveries : [] } }
  return completeChapterEnding(chapter, run, { ...options, runId, difficulty: 'challenge', completedAt: now,
    report, initialTeamSize: 2, finalTeamSize: 2 })!
}

test('Guardian levels handle each exact threshold, overflow, and a migrated legacy balance', () => {
  for (const [index, [threshold, rank]] of guardianRanks.entries()) {
    const level = guardianLevel(threshold)
    assert.equal(level.level, index + 1)
    assert.equal(level.rank, rank)
    assert.equal(level.currentXp, 0)
    if (threshold) assert.equal(guardianLevel(threshold - 1).level, index)
  }
  assert.equal(guardianLevel(3310).level, 7)
  assert.equal(guardianLevel(3310).currentXp, 310)
  assert.equal(guardianLevel(3310).span, null)
  const legacy = newProgression('local', 'solo', now, 240)
  assert.equal(legacy.coins, 240)
  assert.equal(legacy.lifetimeCoins, 0)
  assert.equal(legacy.xp, 0)
  assert.deepEqual(legacy.chapters, {})
  assert.equal(guardianLevel(1050).level - guardianLevel(0).level, 3)
})

test('a first overtime completion and replays use the same base rules, and optional bonuses pay once', () => {
  const initial = newProgression('local', 'solo', now, 240)
  const first = resolved(undefined, false, { mode: 'solo' }).summary
  assert.equal(first.overtimeMs, 150_000)
  const base = calculateReward(initial, first, chapter.rewards)!
  assert.deepEqual(base.reward.earned, { xp: 200, coins: 80 })
  assert.deepEqual(base.reward.balance, { xp: 200, coins: 320 })
  const replay = resolved(undefined, true, { mode: 'solo' }).summary
  assert.deepEqual(replay.qualifiedBonuses, ['optional-evidence'])
  const bonus = calculateReward(base.profile, replay, chapter.rewards)!
  assert.equal(bonus.reward.reason, 'replay')
  assert.deepEqual(bonus.reward.earned, { xp: 80, coins: 30 })
  assert.equal(bonus.profile.lifetimeCoins, 110)
  assert.equal(bonus.profile.chapters[chapter.id].completions, 2)
  const repeated = calculateReward(bonus.profile, resolved(undefined, true).summary, chapter.rewards)!
  assert.deepEqual(repeated.reward.earned, { xp: 50, coins: 20 })
  const customPolicy: RewardPolicy = { ...chapter.rewards, bonuses: { 'optional-objectives': { xp: 20, coins: 10 } } }
  const custom = calculateReward(initial, { ...first, qualifiedBonuses: ['optional-objectives', 'optional-objectives'] }, customPolicy)!
  assert.deepEqual(custom.reward.earned, { xp: 220, coins: 90 })
  assert.equal(calculateReward(initial, first, { ...chapter.rewards, revision: 2 }), undefined)
  assert.equal(calculateReward(initial, { ...first, rewardHook: { key: 'wrong', policyRevision: 1 } }, chapter.rewards), undefined)
})

test('chapter definitions qualify the optional objective bonus only when every optional objective is complete', () => {
  const optional = [{ ...chapter.objectives[0], id: 'test-optional-a', optional: true },
    { ...chapter.objectives[0], id: 'test-optional-b', optional: true }]
  const definition = { ...chapter, objectives: [...chapter.objectives, ...optional] }
  const state = resolved()
  const open = { ...state.progress, phase: 'ending' as const, story: chapter.ending.requiredEvents }
  const options = { runId: randomUUID(), mode: 'solo', completedAt: now, difficulty: 'normal',
    report, initialTeamSize: 1, finalTeamSize: 1 } as const
  const partial = completeChapterEnding(definition, { ...open, completed: [...open.completed, optional[0].id] }, options)!
  assert.deepEqual(partial.summary.qualifiedBonuses, [])
  const complete = completeChapterEnding(definition, { ...open, completed: [...open.completed, ...optional.map(item => item.id)] }, options)!
  assert.deepEqual(complete.summary.qualifiedBonuses, ['optional-objectives'])
})

const makeMember = (id: string, guardianId?: string): Member => ({ id, guardianId, sessionId: id, connectionId: id, avatar: presets[0].avatar,
  name: id, role: 'host', ready: true, lastSeen: now })

function roomCompletion(code: string, winner: Member, spectators: Member[] = []) {
  const { progress, summary } = resolved()
  const room: Room = { ...makeRoom(randomUUID(), code, winner, now, chapter.id), status: 'IN_GAME', members: [winner, ...spectators] }
  const session = createChapterSession(chapter, summary.runId, room.members, now, 1)
  const before: Room = { ...room, chapter: { ...session, status: 'ending' } }
  const after: Room = { ...room, chapter: { ...session, status: 'completed', progress, completion: summary,
    team: { report, completed: [], assessments: {} },
    seats: Object.fromEntries(room.members.map(member => [member.id, { ...session.seats[member.id], readyConnection: member.connectionId }])),
    investigation: { ...session.investigation, contributors: { stock: { playerId: winner.id, name: winner.name } } },
  } }
  return { before, after, summary }
}

const sessionFor = (member: Member, classroomId?: string): Session => ({
  pk: 'S#' + member.sessionId, id: member.sessionId, kind: 'session', rev: 1, ttl: 2_999_999,
  expiresAt: now + 15_000, playerId: member.id, guardianId: member.guardianId, classroomId,
  connectionId: member.connectionId, recent: [], tokenHash: 'test-only',
})

test('one atomic ledger per identity handles concurrent endings and rejects unqualified seats and invalid completion', async () => {
  const store = new MemoryStore()
  const guardianId = guardianIdFromSecret('test-device-secret')
  const offlineContributor = { ...makeMember('offline-guardian', guardianId), offlineAt: now - 1000 }
  const spectator = makeMember('spectator')
  const secondSeat = makeMember('same-device-new-session', guardianId)
  const one = roomCompletion('FIRST1', offlineContributor, [spectator])
  const two = roomCompletion('SECND2', secondSeat)
  assert.deepEqual(await completionRewardWrites(store, one.before, one.before), [])
  assert.deepEqual(await completionRewardWrites(store, one.before, { ...one.after,
    chapter: one.after.chapter && { ...one.after.chapter, team: undefined } }), [])

  const [firstWrites, collidingWrites] = await Promise.all([
    completionRewardWrites(store, one.before, one.after),
    completionRewardWrites(store, two.before, two.after),
  ])
  assert.equal(firstWrites.length, 2)
  assert.equal(await store.commit(firstWrites), true)
  assert.equal(await store.commit(collidingWrites), false)
  const freshWrites = await completionRewardWrites(store, two.before, two.after)
  assert.equal(await store.commit(freshWrites), true)
  assert.deepEqual(await completionRewardWrites(store, one.before, one.after), [])
  const recovered = await privateProgression(store, sessionFor(secondSeat), now, one.summary.runId)
  assert.equal(recovered.profile.xp, 250)
  assert.equal(recovered.reward?.reason, 'first')
  assert.equal(recovered.reward?.balance.xp, 200)
  assert.equal((await privateProgression(store, sessionFor(spectator), now, one.summary.runId)).reward, undefined)

  const classroom = { id: 'class-a', team: 1, teamSize: 2, difficulty: 'normal', expiresAt: now + 600_000 } as const
  const classRun = roomCompletion('CLASS3', offlineContributor)
  const classWrites = await completionRewardWrites(store, classRun.before, { ...classRun.after, classroom })
  assert.equal(await store.commit(classWrites), true)
  assert.equal((await privateProgression(store, sessionFor(offlineContributor, classroom.id), now, classRun.summary.runId)).profile.xp, 200)
  const other = await privateProgression(store, sessionFor(offlineContributor, 'class-b'), now, classRun.summary.runId)
  assert.equal(other.profile.xp, 0)
  assert.equal(other.reward, undefined)
  assert.equal((await privateProgression(store, sessionFor(secondSeat), now, classRun.summary.runId)).reward, undefined)
  store.sweepExpired(now + 700_000)
  assert.equal((await privateProgression(store, sessionFor(secondSeat), now, two.summary.runId)).profile.xp, 250)
  assert.equal((await privateProgression(store, sessionFor(offlineContributor, classroom.id), now, classRun.summary.runId)).reward, undefined)
})

test('progression wire accepts proof or a receipt run ID without profile selectors or balances', () => {
  const base = { v: 1, requestId: randomUUID() }
  const runId = randomUUID()
  assert.ok(parseRequest({ ...base, type: 'HELLO', guardianSecret: 'a'.repeat(64) }))
  assert.equal(parseRequest({ ...base, type: 'HELLO', guardianSecret: 'short' }), null)
  assert.deepEqual(parseRequest({ ...base, type: 'HELLO', profileId: 'other' }), { ...base, type: 'HELLO' })
  assert.ok(parseRequest({ ...base, type: 'GET_PROGRESSION', runId }))
  assert.equal(parseRequest({ ...base, type: 'GET_PROGRESSION', runId, coins: 9000 }), null)
  assert.equal(parseRequest({ ...base, type: 'GET_PROGRESSION', runId, profileId: 'other' }), null)
})

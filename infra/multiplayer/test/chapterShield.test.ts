import assert from 'node:assert/strict'
import { test } from 'node:test'
import { minimartMystery as chapter } from '../../../src/chapters/minimartMystery'
import { minimartShieldEvents as events } from '../../../src/chapters/minimartShield'
import { briefingComplete } from '../../../src/chapters/minimartOpening'
import { newInformationReviewed } from '../../../src/chapters/minimartInvestigation'
import { completeChapterEnding, pendingChapterEnding } from '../../../src/chapters/completion'
import { applyInvestigationAction, beginCinematic, beginInvestigation, exitChapter, filedChapterReport, pendingInvestigationCutscene, pendingResidentChallenge,
  recordStoryEvent, soloChapterReport, startChapter, submitChapterChallenge } from '../../../src/chapters/progress'
import { challengeTasks, gradeChapterAttempt, recordChapterAttempt, type ChapterChallenge } from '../../../src/chapters/shield'
import { readChapterAssessments, saveChapterAssessments } from '../../../src/chapters/shieldHistory'
import { assignOneUse } from '../../../src/state/shieldMatching'
import { consequenceKey, decisions, scoreConsequences } from '../../../src/state/evaluateConsequences'
import { readInfluenceResult, scoreInfluence } from '../../../src/state/identifyTheInfluence'
import { readLeadResult, scoreLead } from '../../../src/state/leadTheRightChoice'
import { readDefendResult, scoreDefend } from '../../../src/state/defendYourCommunity'
import { missionTime } from '../../../src/chapters/timer'

const [S, H, I, E, L, D] = chapter.shield.challenges
const correct = (challenge: ChapterChallenge, evidence: readonly string[] = []) =>
  Object.fromEntries(challengeTasks(challenge, evidence).map(task => [task.id, task.correct]))
const start = () => beginInvestigation(recordStoryEvent(chapter, beginCinematic(startChapter(chapter, 'challenge'), 'opening', 0),
  briefingComplete), 1_000)

test('each chapter competency validates and scores its own versioned response', () => {
  for (const challenge of chapter.shield.challenges) {
    assert.match(challenge.id, /^minimart-.*-v1$/)
    assert.equal(gradeChapterAttempt(challenge, [], correct(challenge), 1)?.passed, true)
    assert.equal(gradeChapterAttempt(challenge, [], {}, 1), undefined)
    assert.equal(gradeChapterAttempt(challenge, [], { ...correct(challenge), extra: 'forged' }, 1), undefined)
  }
  assert.equal(gradeChapterAttempt(S, [], { ...correct(S), display: 'irrelevant' }, 1)?.passed, false)
  assert.equal(gradeChapterAttempt(S, [], { ...correct(S), hallway: 'fact', nearby: 'relevant' }, 1)?.passed, false)
  assert.equal(gradeChapterAttempt(S, ['dropped-receipt'], correct(S), 1), undefined)
  assert.equal(gradeChapterAttempt(H, [], { reply: 'spread' }, 1)?.passed, false)
  assert.equal(gradeChapterAttempt(I, [], { ...correct(I), source: 'staff' }, 1)?.passed, false)
  assert.equal(gradeChapterAttempt(L, [], { ...correct(L), next: 'crowd' }, 1)?.passed, false)
  assert.equal(gradeChapterAttempt(D, [], { ...correct(D), channel: 'group' }, 1)?.passed, false)
})

test('chapter Ripple admits four correct links while legacy one-use cannot yield exactly two correct chains', () => {
  const answer = correct(E)
  const bank = Object.fromEntries(Object.entries(answer).filter(([slot]) => slot.endsWith(':immediate')))
  const { next } = assignOneUse(bank, 'confront:immediate', 'spread')
  const partial = gradeChapterAttempt(E, [], { ...answer, ...next }, 1)
  assert.equal(partial?.correct, 4)
  assert.equal(partial?.passed, true)
  assert.equal(gradeChapterAttempt(E, [], { ...answer, 'confront:immediate': 'spread' }, 1), undefined)
  const permutations = <T>(values: readonly T[]): T[][] => values.length === 0 ? [[]]
    : values.flatMap((value, index) => permutations(values.filter((_, other) => other !== index)).map(tail => [value, ...tail]))
  const chains = decisions.map(({ id }) => ({ decisionId: id, ...consequenceKey[id] }))
  const counts = new Set(permutations(chains.map(chain => chain.immediate)).flatMap(near =>
    permutations(chains.map(chain => chain.later)).map(far => scoreConsequences(chains.map(({ decisionId }, index) =>
      ({ decisionId, immediate: near[index], later: far[index] })), '2026-11-28T00:00:00Z')?.correctChains)))
  assert.deepEqual([...counts].sort(), [0, 1, 3])
})

test('first attempts are immutable and duplicate or out-of-order submissions are rejected', () => {
  const context = { completed: [], story: [events.S], evidence: [] }
  const first = recordChapterAttempt(H, context, undefined, { reply: 'ignore' }, 1)
  assert.ok(first)
  assert.equal(recordChapterAttempt(H, context, first, { reply: 'pause' }, 1), undefined)
  assert.equal(recordChapterAttempt(H, context, first, { reply: 'pause' }, 3), undefined)
  const retry = recordChapterAttempt(H, context, first, { reply: 'pause' }, 2)
  assert.equal(retry?.first, first.first)
  assert.equal(retry?.first.passed, false)
  assert.equal(retry?.retries[0].passed, true)
  assert.equal(recordChapterAttempt({ ...H, retryLimit: 0 }, context, first, { reply: 'pause' }, 2), undefined)
})

test('a complete overtime story advances after incorrect attempts and requires a validated board before D', () => {
  let run = start()
  const now = 640_000
  const submit = (challenge: ChapterChallenge, answers = correct(challenge, run.investigation?.discovered)) => {
    run = submitChapterChallenge(chapter, run, challenge.id, answers, 1, now)
  }
  assert.equal(submitChapterChallenge(chapter, run, S.id, correct(S), 1, now), run)
  assert.equal(pendingResidentChallenge(chapter, run, 'jun'), undefined)
  for (const evidence of ['stock', 'display', 'sales', 'incident']) {
    run = applyInvestigationAction(chapter, run, { type: 'discover', evidence, location: 'Minimart' }, now)
  }
  submit(S, { ...correct(S), display: 'irrelevant' })
  assert.equal(run.assessments[S.id]?.first.passed, false)
  assert.equal(pendingResidentChallenge(chapter, run, 'jun')?.id, H.id)
  submit(H, { reply: 'confront' })
  for (const [witness, question] of [['jun', 'observed'], ['jun', 'heard'], ['jun', 'pressure'], ['cashier', 'audit']] as const) {
    run = applyInvestigationAction(chapter, run, { type: 'interview', witness, question, location: 'Minimart' }, now)
  }
  assert.equal(pendingInvestigationCutscene(chapter, run, 'Minimart'), undefined)
  submit(I, { ...correct(I), tactic: 'proof' })
  assert.ok(pendingInvestigationCutscene(chapter, run, 'Minimart'))
  run = beginCinematic(run, 'mid-story', now)
  const paused = run.clock.elapsedMs
  run = beginInvestigation(recordStoryEvent(chapter, run, newInformationReviewed), now + 10)
  assert.equal(run.clock.elapsedMs, paused)
  for (const [index, id] of chapter.investigation.timeline.acceptedOrders[0].entries()) {
    run = applyInvestigationAction(chapter, run, { type: 'timeline-swap', from: id, to: run.investigation!.timeline.order[index] }, now)
  }
  run = applyInvestigationAction(chapter, run, { type: 'timeline-submit' }, now)
  assert.equal(applyInvestigationAction(chapter, run, { type: 'board-select', evidence: 'stock' }, now), run)
  submit(E)
  assert.equal(pendingResidentChallenge(chapter, run, 'jun')?.id, L.id)
  submit(L, { ...correct(L), next: 'crowd' })
  assert.equal(submitChapterChallenge(chapter, run, D.id, correct(D), 1, now), run)
  for (const evidence of chapter.investigation.board.requiredEvidence) {
    run = applyInvestigationAction(chapter, run, { type: 'board-select', evidence }, now)
  }
  for (const pair of chapter.investigation.board.requiredLinks) {
    run = applyInvestigationAction(chapter, run, { type: 'board-link', pair }, now)
  }
  for (const claim of chapter.investigation.board.claims) {
    run = applyInvestigationAction(chapter, run, { type: 'board-verdict', claim: claim.id, verdict: claim.verdict }, now)
  }
  run = applyInvestigationAction(chapter, run, { type: 'board-submit' }, now)
  assert.equal(filedChapterReport(chapter, run), undefined)
  assert.equal(pendingChapterEnding(chapter, run, soloChapterReport(chapter, run)), undefined)
  assert.equal(beginCinematic(run, 'ending', now), run)
  submit(D, { ...correct(D), channel: 'group' })
  assert.equal(run.phase, 'preview-complete')
  assert.equal(run.assessments[D.id]?.first.passed, false)
  assert.equal(filedChapterReport(chapter, run)?.channel, 'Private report to the shopkeeper')
  assert.deepEqual(filedChapterReport(chapter, run)?.evidenceIds, chapter.investigation.board.requiredEvidence)
  assert.equal(run.story.filter(event => event === events.D).length, 1)
  assert.ok(missionTime(run.clock, chapter.timeLimits.challenge, now + 10_000).expired)
  assert.equal(run.clock.runningSince, null)
  const report = soloChapterReport(chapter, run)!
  assert.equal(report.filedAt, now)
  assert.equal(pendingChapterEnding(chapter, run, report)?.id, chapter.ending.cutsceneId)
  assert.equal(pendingChapterEnding(chapter, { ...run, story: [] }, report), undefined)
  assert.equal(pendingChapterEnding(chapter, { ...run, completed: [] }, report), undefined)
  const ending = beginCinematic(run, 'ending', now + 10_000)
  assert.equal(pendingChapterEnding(chapter, ending, report), undefined)
  const details = { runId: 'solo-test', mode: 'solo', difficulty: 'challenge', report, completedAt: now + 60_000,
    initialTeamSize: 1, finalTeamSize: 1 } as const
  const result = completeChapterEnding(chapter, ending, details)!
  assert.equal(result.progress.phase, 'completed')
  assert.equal(result.summary.elapsedMs, run.clock.elapsedMs)
  assert.equal(result.summary.overtimeMs, run.clock.elapsedMs - chapter.timeLimits.challenge.limitMs)
  assert.equal(result.progress.story.filter(event => event === chapter.ending.completionEvent).length, 1)
  assert.equal(completeChapterEnding(chapter, result.progress, details), undefined)
  assert.equal(submitChapterChallenge(chapter, exitChapter(run, now), D.id, correct(D), 2, now).phase, 'exited')
  assert.deepEqual(startChapter(chapter).assessments, {})
})

test('individual assessment history survives reload without touching legacy saves', () => {
  const values = new Map([['shieldquest.phase1', 'legacy']])
  const storage = { get length() { return values.size }, key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
  const context = { completed: [], story: [events.S], evidence: [] }
  const first = recordChapterAttempt(H, context, undefined, { reply: 'ignore' }, 1)
  const record = recordChapterAttempt(H, context, first, { reply: 'pause' }, 2)
  assert.ok(saveChapterAssessments(chapter.id, 'anonymous-run', { [H.id]: record }, storage))
  const history = readChapterAssessments(chapter.id, chapter.shield, storage)
  assert.deepEqual(history[0].assessments[H.id], record)
  assert.equal(values.get('shieldquest.phase1'), 'legacy')
  assert.deepEqual(readChapterAssessments('different-chapter', chapter.shield, storage), [])
})

test('legacy influence, conversation and reporting results retain their original requirements and IDs', () => {
  const at = '2026-11-28T00:00:00Z'
  const influence = scoreInfluence({ 'pressure-tactic': 'A', 'requested-role': 'B' }, at)
  const conversation = scoreLead({ opening: 'acknowledge', alternative: 'shop-normally', 'next-action': 'counter-together' }, at)
  const report = scoreDefend({ channel: 'cashier-or-trusted-adult', communication: 'share-request-with-uncertainty',
    'follow-up': 'leave-to-staff-safely' }, at)
  assert.ok(influence.passed && conversation?.passed && report?.passed)
  assert.deepEqual(readInfluenceResult(influence), influence)
  assert.deepEqual(readLeadResult(conversation), conversation)
  assert.deepEqual(readDefendResult(report), report)
  assert.ok(!chapter.shield.challenges.some(challenge => [influence, conversation, report]
    .some(result => result.assessmentId === challenge.id)))
})

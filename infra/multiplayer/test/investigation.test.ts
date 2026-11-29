import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advanceInvestigation, boardFeedback, discoveredTimeline, milestoneProgress, newInvestigationState,
  sourceDefinitions, timelineMatches, witnessAnswer, type InvestigationAction } from '../../../src/chapters/investigation'
import { minimartInvestigation, minimartReview, newInformationReviewed } from '../../../src/chapters/minimartInvestigation'
import { minimartMystery } from '../../../src/chapters/minimartMystery'
import { briefingComplete } from '../../../src/chapters/minimartOpening'
import { applyInvestigationAction, beginCinematic, beginInvestigation, exitChapter, objectiveStatus,
  pendingInvestigationCutscene, recordStoryEvent, startChapter } from '../../../src/chapters/progress'
import { missionTime } from '../../../src/chapters/timer'

const chapter = { ...minimartMystery, shield: undefined, objectives: minimartMystery.objectives.filter(objective => objective.id !== 'submit-report') }
const definition = minimartInvestigation
const reviewed = [newInformationReviewed]
const inspect = (evidence: string, location: 'Minimart' | 'Neighbourhood' = 'Minimart') =>
  ({ type: 'discover', evidence, location } as const)
const ask = (witness: 'jun' | 'cashier', question: string) => ({ type: 'interview', witness, question, location: 'Minimart' } as const)
const completeRecords = ['stock', 'display', 'sales', 'incident'].map(id => inspect(id))
const completeInterviews = [ask('jun', 'observed'), ask('jun', 'heard'), ask('cashier', 'audit')]

function openCase() {
  const opening = beginCinematic(startChapter(chapter, 'challenge'), 'opening', 100)
  return beginInvestigation(recordStoryEvent(chapter, opening, briefingComplete), 1_000)
}

test('notebook discovery enforces prerequisites and location and records entries only once', () => {
  const initial = newInvestigationState(definition, 'normal')
  assert.equal(advanceInvestigation(definition, initial, [], inspect('sales')), initial)
  assert.equal(advanceInvestigation(definition, initial, [], inspect('stock', 'Neighbourhood')), initial)
  assert.equal(advanceInvestigation(definition, initial, [], inspect('unknown')), initial)
  const stock = advanceInvestigation(definition, initial, [], inspect('stock'))
  assert.deepEqual(stock.discovered, ['stock'])
  assert.equal(advanceInvestigation(definition, stock, [], inspect('stock')), stock)
  const outside = advanceInvestigation(definition, stock, [], inspect('dropped-receipt', 'Neighbourhood'))
  assert.equal(milestoneProgress(definition.milestones[0], outside).current, 1)
  assert.deepEqual(discoveredTimeline(definition, outside).map(card => card.id), ['logged'])
  assert.deepEqual(JSON.parse(JSON.stringify(outside)), outside)
})

test('witness dialogue unlocks with records and changes after the correction without duplicating answers', () => {
  const initial = newInvestigationState(definition, 'normal')
  const [cashier, jun] = definition.witnesses
  assert.equal(witnessAnswer(cashier.questions[1], initial, []), undefined)
  const rumour = advanceInvestigation(definition, initial, [], ask('jun', 'heard'))
  assert.deepEqual(rumour.interviews, [{ witness: 'jun', question: 'heard', statement: 'jun-rumour' }])
  assert.equal(advanceInvestigation(definition, rumour, [], ask('jun', 'heard')), rumour)
  assert.equal(witnessAnswer(jun.questions[1], rumour, reviewed)?.id, 'jun-clarified')
  const corrected = advanceInvestigation(definition, rumour, reviewed, ask('jun', 'heard'))
  assert.deepEqual(corrected.discovered, ['jun-rumour', 'jun-clarified'])
  assert.equal(advanceInvestigation(definition, corrected, reviewed, ask('jun', 'heard')), corrected)
})

test('parallel progress unlocks the mid-story cutscene once and excludes it from the timer', () => {
  const initial = openCase()
  assert.equal(objectiveStatus(chapter.objectives[1], initial), 'active')
  assert.equal(objectiveStatus(chapter.objectives[2], initial), 'active')
  assert.equal(objectiveStatus(chapter.objectives[3], initial), 'locked')
  const answer = applyInvestigationAction(chapter, initial, ask('jun', 'observed'), 1_200)
  assert.equal(milestoneProgress(definition.milestones[1], answer.investigation!).current, 1)
  const records = completeRecords.reduce((run, action) => applyInvestigationAction(chapter, run, action, 2_000), answer)
  assert.equal(objectiveStatus(chapter.objectives[1], records), 'complete')
  assert.equal(pendingInvestigationCutscene(chapter, records, 'Minimart'), undefined)
  const ready = completeInterviews.reduce((run, action) => applyInvestigationAction(chapter, run, action, 2_500), records)
  assert.equal(pendingInvestigationCutscene(chapter, ready, 'Minimart'), minimartReview)
  assert.equal(pendingInvestigationCutscene(chapter, ready, 'Neighbourhood'), undefined)
  const cinematic = beginCinematic(ready, 'mid-story', 3_000)
  assert.equal(pendingInvestigationCutscene(chapter, cinematic, 'Minimart'), undefined)
  assert.equal(missionTime(cinematic.clock, chapter.timeLimits.challenge, 88_000).elapsedMs, 2_000)
  const active = beginInvestigation(recordStoryEvent(chapter, cinematic, newInformationReviewed), 90_000)
  assert.equal(objectiveStatus(chapter.objectives[3], active), 'complete')
  assert.equal(objectiveStatus(chapter.objectives[4], active), 'active')
  assert.equal(active.investigation?.interviews.at(-1)?.statement, 'jun-clarified')
  assert.equal(applyInvestigationAction(chapter, active, ask('jun', 'heard'), 91_000), active)
  assert.equal(pendingInvestigationCutscene(chapter, active, 'Minimart'), undefined)
  assert.equal(missionTime(active.clock, chapter.timeLimits.challenge, 91_000).elapsedMs, 3_000)
})

test('timeline supports alternate orders, difficulty hints, retries and immutable first attempts', () => {
  const expected = definition.timeline.acceptedOrders[0]
  assert.equal(timelineMatches(definition, [...expected, 'seen']), false)
  assert.equal(timelineMatches({ ...definition, timeline: { ...definition.timeline, acceptedOrders: [expected, [...expected].reverse()] } },
    [...expected].reverse()), true)
  const initial = newInvestigationState(definition, 'challenge')
  assert.equal(advanceInvestigation(definition, initial, reviewed, { type: 'timeline-submit' }), initial)
  let state = [...completeRecords, ...completeInterviews].reduce((value, action) =>
    advanceInvestigation(definition, value, [], action), initial)
  assert.equal(advanceInvestigation(definition, state, [], { type: 'timeline-submit' }), state)
  const act = (action: InvestigationAction) => { state = advanceInvestigation(definition, state, reviewed, action) }
  act({ type: 'timeline-hint' })
  act({ type: 'timeline-hint' })
  assert.equal(state.timeline.hintsUsed, 1)
  act({ type: 'timeline-submit' })
  const first = state.timeline.firstAttempt
  assert.equal(first?.correct, false)
  expected.forEach((id, index) => act({ type: 'timeline-swap', from: id, to: state.timeline.order[index] }))
  act({ type: 'timeline-submit' })
  assert.equal(state.timeline.solved, true)
  assert.equal(state.timeline.attempts, 2)
  assert.equal(state.timeline.firstAttempt, first)
})

test('evidence board requires supported links and an evidence-based conclusion even in overtime', () => {
  let run = openCase()
  const act = (action: InvestigationAction) => {
    run = applyInvestigationAction(chapter, run, action, 620_000)
  }
  const discoveries = [...completeRecords, ...completeInterviews, inspect('dropped-receipt', 'Neighbourhood')]
  discoveries.forEach(act)
  run = recordStoryEvent(chapter, run, newInformationReviewed)
  definition.timeline.acceptedOrders[0].forEach((id, index) =>
    act({ type: 'timeline-swap', from: id, to: run.investigation!.timeline.order[index] }))
  act({ type: 'timeline-submit' })
  act({ type: 'board-submit' })
  const first = run.investigation?.board.firstAttempt
  assert.equal(first?.correct, false)
  for (const id of [...definition.board.requiredEvidence, 'dropped-receipt']) act({ type: 'board-select', evidence: id })
  for (const pair of definition.board.requiredLinks) act({ type: 'board-link', pair: [pair[1], pair[0]] })
  for (const { id, verdict } of definition.board.claims) act({ type: 'board-verdict', claim: id, verdict })
  act({ type: 'board-link', pair: ['display', 'dropped-receipt'] })
  act({ type: 'board-submit' })
  assert.ok(run.investigation?.board.feedback?.some(message => message.includes('shared fact')))
  act({ type: 'board-select', evidence: 'dropped-receipt' })
  act({ type: 'board-submit' })
  assert.equal(run.phase, 'preview-complete')
  assert.equal(run.investigation?.board.firstAttempt, first)
  assert.equal(run.investigation?.board.attempts, 3)
  assert.equal(missionTime(run.clock, chapter.timeLimits.challenge, 700_000).overtimeMs, 19_000)
  assert.deepEqual(boardFeedback(definition, run.investigation!.board.draft, run.investigation!.discovered), [])
  assert.equal(exitChapter(run, 700_000).clock.elapsedMs, 619_000)
  assert.deepEqual(startChapter(chapter).investigation?.discovered, [])
})

test('case content has unique sources, sourced timeline cards and known links', () => {
  const sources = sourceDefinitions(definition)
  const ids = sources.map(entry => entry.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(definition.timeline.cards.every(card => sources.some(source => source.timelineEvent === card.id)))
  assert.ok(definition.board.requiredLinks.flat().every(id => ids.includes(id)))
  for (const milestone of definition.milestones) {
    assert.ok(chapter.objectives.some(objective => objective.id === milestone.objective && objective.completeOn.event === milestone.event))
  }
})

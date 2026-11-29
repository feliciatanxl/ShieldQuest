import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChapterDefinition } from '../../../src/chapters/definition'
import { beginCinematic, beginInvestigation, exitChapter, objectiveStatus, recordObjectiveSignal, recordStoryEvent, startChapter } from '../../../src/chapters/progress'
import { chapters, findChapter } from '../../../src/chapters/registry'
import { briefingComplete, minimartConversations } from '../../../src/chapters/minimartOpening'
import { chapterConversation } from '../../../src/chapters/dialogue'
import { missionTime } from '../../../src/chapters/timer'

test('the investigation objective and clock activate after the briefing', () => {
  const chapter = chapters[0]
  const [talk, investigate] = chapter.objectives
  const loading = startChapter(chapter)
  assert.equal(findChapter(chapter.id), chapter)
  const opening = beginCinematic(loading, 'opening', 100)
  const briefing = beginCinematic(opening, 'briefing', 5_000)
  assert.equal(briefing.phase, 'briefing')
  assert.equal(missionTime(briefing.clock, chapter.timeLimits.normal, 9_000).elapsedMs, 0)
  assert.equal(objectiveStatus(investigate, briefing), 'locked')
  const briefed = recordStoryEvent(chapter, briefing, briefingComplete)
  assert.equal(briefed.clock.runningSince, null)
  const playing = beginInvestigation(briefed, 10_000)
  assert.equal(objectiveStatus(talk, playing), 'complete')
  assert.equal(objectiveStatus(investigate, playing), 'active')
  assert.equal(recordStoryEvent(chapter, playing, briefingComplete), playing)
  assert.equal(beginInvestigation(playing, 14_000), playing)
  assert.equal(missionTime(playing.clock, chapter.timeLimits.normal, 11_500).elapsedMs, 1_500)
})

test('the clock pauses for cinematics, records overtime, and restarts cleanly after exit', () => {
  const chapter = chapters[0]
  const rules = { limitMs: 5_000, warningMs: 1_000 }
  const playing = beginInvestigation(startChapter(chapter), 1_000)
  const paused = beginCinematic(playing, 'mid-story', 3_000)
  assert.equal(missionTime(paused.clock, rules, 90_000).remainingMs, 3_000)
  const resumed = beginInvestigation(paused, 90_000)
  assert.equal(missionTime(resumed.clock, rules, 92_200).low, true)
  assert.equal(missionTime(resumed.clock, rules, 93_000).expired, true)
  assert.equal(missionTime(resumed.clock, rules, 94_500).overtimeMs, 1_500)
  assert.equal(missionTime(resumed.clock, chapter.timeLimits.relaxed, 94_500).expired, false)
  assert.equal(resumed.phase, 'investigation')
  const exited = exitChapter(resumed, 95_000)
  assert.equal(beginInvestigation(exited, 96_000), exited)
  assert.equal(missionTime(exited.clock, rules, 100_000).overtimeMs, 2_000)
  const restarted = startChapter(chapter)
  assert.equal(restarted.phase, 'loading')
  assert.deepEqual(restarted.clock, { elapsedMs: 0, runningSince: null })
  assert.deepEqual(restarted.completed, [])
  assert.deepEqual(restarted.story, [])
})

test('shopkeeper dialogue responds to the chapter story, objectives, conversation history and evidence', () => {
  const initial = { story: [], completed: [], conversations: [], evidence: [] }
  assert.equal(chapterConversation(minimartConversations, 'cashier', initial)?.id, 'briefing')
  const briefing = { ...initial, story: [briefingComplete], completed: ['speak-to-shopkeeper'] }
  assert.equal(chapterConversation(minimartConversations, 'cashier', briefing)?.id, 'investigation-guidance')
  const repeat = { ...briefing, conversations: ['investigation-guidance'] }
  assert.equal(chapterConversation(minimartConversations, 'cashier', repeat)?.id, 'investigation-reminder')
  assert.equal(chapterConversation(minimartConversations, 'jun', repeat), undefined)
  const evidenceDialogue = { ...minimartConversations[0], requires: { evidence: ['receipt'] } }
  assert.equal(chapterConversation([evidenceDialogue], 'cashier', repeat), undefined)
  assert.equal(chapterConversation([evidenceDialogue], 'cashier', { ...repeat, evidence: ['receipt'] }), evidenceDialogue)
})

test('parallel objectives can progress independently and optional objectives do not gate completion', () => {
  const chapter: ChapterDefinition = {
    ...chapters[0], id: 'test-chapter', objectives: [
      { id: 'required', title: 'Arrive', completeOn: { type: 'arrive', location: 'Minimart' } },
      { id: 'parallel', title: 'Talk to May', completeOn: { type: 'interact', hotspot: 'may' } },
      { id: 'optional', title: 'Talk to Jun', after: ['required'], optional: true, completeOn: { type: 'interact', hotspot: 'jun' } },
    ],
  }
  const playing = beginInvestigation(startChapter(chapter), 1_000)
  const arrived = recordObjectiveSignal(chapter, playing, { type: 'arrive', location: 'Minimart' })
  assert.equal(arrived.phase, 'investigation')
  assert.equal(objectiveStatus(chapter.objectives[1], arrived), 'active')
  assert.equal(objectiveStatus(chapter.objectives[2], arrived), 'active')
  const complete = recordObjectiveSignal(chapter, arrived, { type: 'interact', hotspot: 'may' })
  assert.equal(complete.phase, 'preview-complete')
  assert.deepEqual(complete.completed, ['required', 'parallel'])
  assert.deepEqual(recordObjectiveSignal(chapter, complete, { type: 'interact', hotspot: 'jun' }).completed,
    ['required', 'parallel', 'optional'])
})

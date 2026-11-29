import type { ChapterDefinition, ObjectiveDefinition, ObjectiveSignal } from './definition'
import type { Location } from '../game/locations'
import { advanceInvestigation, milestoneProgress, newInvestigationState, type InvestigationAction, type InvestigationState } from './investigation'
import { pauseClock, resumeClock, type Difficulty, type MissionClock } from './timer'
import { challengeAvailable, recordChapterAttempt, type ChapterAnswers, type ChapterAssessmentState } from './shield'
import type { ChapterReport } from './completion'

export interface ChapterRun {
  chapterId: string
  phase: 'loading' | 'opening' | 'briefing' | 'investigation' | 'mid-story' | 'ending' | 'preview-complete' | 'completed' | 'exited'
  reportFiledAt?: number
  completed: readonly string[]
  story: readonly string[]
  conversations: readonly string[]
  clock: MissionClock
  investigation?: InvestigationState
  assessments: ChapterAssessmentState
}

export function startChapter(chapter: ChapterDefinition, difficulty: Difficulty = 'normal'): ChapterRun {
  return { chapterId: chapter.id, phase: 'loading', completed: [], story: [], conversations: [], assessments: {},
    clock: { elapsedMs: 0, runningSince: null },
    investigation: chapter.investigation && newInvestigationState(chapter.investigation, difficulty) }
}

export function beginCinematic(run: ChapterRun, phase: 'opening' | 'briefing' | 'mid-story' | 'ending', now: number): ChapterRun {
  const allowed = phase === 'opening' ? run.phase === 'loading'
    : phase === 'briefing' ? run.phase === 'opening'
      : phase === 'ending' ? run.phase === 'preview-complete' && run.clock.runningSince === null : run.phase === 'investigation'
  return allowed ? { ...run, phase, clock: pauseClock(run.clock, now) } : run
}

export function beginInvestigation(run: ChapterRun, now: number): ChapterRun {
  if (run.phase !== 'loading' && run.phase !== 'opening' && run.phase !== 'briefing' && run.phase !== 'mid-story') return run
  return { ...run, phase: 'investigation', clock: resumeClock(run.clock, now) }
}

export function exitChapter(run: ChapterRun, now: number): ChapterRun {
  return { ...run, phase: 'exited', clock: pauseClock(run.clock, now) }
}

export function objectiveStatus(objective: ObjectiveDefinition, run: Pick<ChapterRun, 'completed'>) {
  if (run.completed.includes(objective.id)) return 'complete'
  if (objective.after?.some(id => !run.completed.includes(id))) return 'locked'
  return 'active'
}

export function recordObjectiveSignal(chapter: ChapterDefinition, run: ChapterRun, signal: ObjectiveSignal): ChapterRun {
  if (chapter.id !== run.chapterId || run.phase === 'loading' || run.phase === 'exited') return run
  if (signal.type !== 'story' && run.phase !== 'investigation' && run.phase !== 'preview-complete') return run
  const matched = chapter.objectives.filter(objective => {
    if (objectiveStatus(objective, run) !== 'active') return false
    const target = objective.completeOn
    switch (target.type) {
      case 'arrive': return signal.type === 'arrive' && target.location === signal.location
      case 'interact': return signal.type === 'interact' && target.hotspot === signal.hotspot
      case 'story': return signal.type === 'story' && target.event === signal.event
    }
  })
  return completeObjectives(chapter, run, matched)
}

export function recordStoryEvent(chapter: ChapterDefinition, run: ChapterRun, event: string): ChapterRun {
  if (chapter.id !== run.chapterId || run.phase === 'loading' || run.phase === 'exited' || run.story.includes(event)) return run
  const story = [...run.story, event]
  let { investigation } = run
  const definition = chapter.investigation
  const review = definition?.midStory
  if (definition && investigation && review?.completedBy === event) {
    for (const record of review.records ?? []) {
      investigation = advanceInvestigation(definition, investigation, story, { type: 'interview', ...record, location: review.location })
    }
  }
  return recordObjectiveSignal(chapter, { ...run, story, investigation }, { type: 'story', event })
}

export function recordCinematicObjective(chapter: ChapterDefinition, run: ChapterRun, id: string): ChapterRun {
  if (chapter.id !== run.chapterId || run.phase === 'loading' || run.phase === 'exited') return run
  return completeObjectives(chapter, run, chapter.objectives.filter(objective => objective.id === id && objectiveStatus(objective, run) === 'active'))
}

export function pendingInvestigationCutscene(chapter: ChapterDefinition, run: ChapterRun, location: Location) {
  const trigger = chapter.investigation?.midStory
  if (!trigger || chapter.id !== run.chapterId || run.phase !== 'investigation' || location !== trigger.location ||
    run.story.includes(trigger.completedBy) || !trigger.after.every(id => run.completed.includes(id)) ||
    chapter.shield?.midStoryAfter?.some(event => !run.story.includes(event))) return
  return chapter.cutscenes.find(entry => entry.kind === 'mid-story' && entry.id === trigger.cutscene)
}

export function challengeContext(run: ChapterRun) {
  return { completed: run.completed, story: run.story, evidence: run.investigation?.discovered ?? [] }
}

export function chapterBoardAvailable(chapter: ChapterDefinition, run: ChapterRun) {
  return !chapter.shield?.boardAfter?.some(event => !run.story.includes(event))
}

export function submitChapterChallenge(chapter: ChapterDefinition, run: ChapterRun, id: string, answers: ChapterAnswers,
  number: number, now: number, filedAt = now): ChapterRun {
  if (chapter.id !== run.chapterId || (run.phase !== 'investigation' && run.phase !== 'preview-complete')) return run
  const challenge = chapter.shield?.challenges.find(entry => entry.id === id)
  if (!challenge) return run
  const record = recordChapterAttempt(challenge, challengeContext(run), run.assessments[id], answers, number)
  if (!record) return run
  const next = recordStoryEvent(chapter, { ...run, assessments: { ...run.assessments, [id]: record } }, challenge.completeEvent)
  return next.phase === 'preview-complete'
    ? { ...next, clock: pauseClock(next.clock, now), reportFiledAt: next.reportFiledAt ?? (challenge.kind === 'report' ? filedAt : undefined) }
    : next
}

export function pendingResidentChallenge(chapter: ChapterDefinition, run: ChapterRun, resident: string) {
  return chapter.shield?.challenges.find(entry => entry.encounter?.resident === resident &&
    !run.assessments[entry.id] && challengeAvailable(entry, challengeContext(run)))
}

export function filedChapterReport(chapter: ChapterDefinition, run: ChapterRun) {
  const challenge = chapter.shield?.challenges.find(entry => entry.kind === 'report' && entry.filedReport)
  if (!challenge?.filedReport || !run.assessments[challenge.id] || !run.investigation?.board.solved || !chapter.investigation) return
  return { ...challenge.filedReport, finding: chapter.investigation.board.finding,
    evidenceIds: run.investigation.board.draft.evidence, timelineIds: run.investigation.timeline.order }
}

export function soloChapterReport(chapter: ChapterDefinition, run: ChapterRun): ChapterReport | undefined {
  const report = filedChapterReport(chapter, run)
  if (report && run.reportFiledAt !== undefined) return { ...report, filedAt: run.reportFiledAt }
}

export function applyInvestigationAction(chapter: ChapterDefinition, run: ChapterRun, action: InvestigationAction, now: number): ChapterRun {
  const definition = chapter.investigation
  if (run.chapterId !== chapter.id || !definition || !run.investigation ||
    (run.phase !== 'investigation' && run.phase !== 'preview-complete')) return run
  if (action.type.startsWith('board-') && !chapterBoardAvailable(chapter, run)) return run
  const investigation = advanceInvestigation(definition, run.investigation, run.story, action)
  if (investigation === run.investigation) return run
  let next: ChapterRun = { ...run, investigation }
  for (const milestone of definition.milestones) {
    const objective = chapter.objectives.find(entry => entry.id === milestone.objective)
    if (!objective || objectiveStatus(objective, next) !== 'active') continue
    const { current, total } = milestoneProgress(milestone, investigation)
    if (current === total) next = recordStoryEvent(chapter, next, milestone.event)
  }
  return next.phase === 'preview-complete' ? { ...next, clock: pauseClock(next.clock, now) } : next
}

function completeObjectives(chapter: ChapterDefinition, run: ChapterRun, matched: readonly ObjectiveDefinition[]): ChapterRun {
  if (!matched.length) return run
  const completed = [...run.completed, ...matched.map(objective => objective.id)]
  const allRequired = chapter.objectives.every(objective => objective.optional || completed.includes(objective.id))
  return { ...run, completed, phase: allRequired && run.phase === 'investigation' ? 'preview-complete' : run.phase }
}

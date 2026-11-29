import type { ChapterDefinition } from './definition'
import { recordStoryEvent, type ChapterRun } from './progress'
import { missionTime, type Difficulty } from './timer'
import type { Location } from '../game/locations'
import { completionRewardKey, type BonusKind } from './rewards'

export interface ChapterEnding {
  cutsceneId: string
  revision: number
  objectives: readonly string[]
  requiredEvents: readonly string[]
  completionEvent: string
  outcome: string
  summary: { optionalDiscoveries: readonly string[] }
  returnTo: Location
}

export interface ChapterReport {
  finding: string
  channel: string
  followUp: string
  evidenceIds: readonly string[]
  timelineIds: readonly string[]
  filedAt: number
}

export interface ChapterCompletion {
  chapterId: string
  contentRevision: number
  runId: string
  title: string
  mode: 'solo' | 'cooperative'
  difficulty: Difficulty
  elapsedMs: number
  overtimeMs: number
  objectives: number
  shieldActivities: number
  shieldActivityTotal: number
  evidenceCount: number
  optionalDiscoveries: number
  initialTeamSize: number
  finalTeamSize: number
  contributors: readonly { name: string; discoveries: number }[]
  report: ChapterReport
  outcome: string
  returnTo: ChapterEnding['returnTo']
  completedAt: number
  qualifiedBonuses?: readonly BonusKind[]
  rewardHook: { key: string; policyRevision: number }
}

function eligibleEnding(chapter: ChapterDefinition, run: ChapterRun) {
  const ending = chapter.ending
  if (!ending || run.chapterId !== chapter.id || run.clock.runningSince !== null || run.story.includes(ending.completionEvent) ||
    !ending.objectives.every(id => run.completed.includes(id)) || !ending.requiredEvents.every(id => run.story.includes(id))) return
  return ending
}

export function pendingChapterEnding(chapter: ChapterDefinition, run: ChapterRun, report?: ChapterReport) {
  const ending = eligibleEnding(chapter, run)
  if (!ending || !report || run.phase !== 'preview-complete') return
  return chapter.cutscenes.find(scene => scene.kind === 'ending' && scene.id === ending.cutsceneId && scene.revision === ending.revision)
}

export function completeChapterEnding(chapter: ChapterDefinition, run: ChapterRun, options: {
  runId: string; mode: ChapterCompletion['mode']; difficulty: Difficulty; report: ChapterReport;
  completedAt: number; initialTeamSize: number; finalTeamSize: number;
  contributors?: ChapterCompletion['contributors'];
}) {
  const ending = eligibleEnding(chapter, run)
  if (!ending || run.phase !== 'ending') return
  const { runId, mode, difficulty, report, completedAt, initialTeamSize, finalTeamSize, contributors = [] } = options
  const { elapsedMs, overtimeMs } = missionTime(run.clock, chapter.timeLimits[difficulty], completedAt)
  const discovered = run.investigation?.discovered ?? []
  const optionalObjectives = chapter.objectives.filter(objective => objective.optional)
  const optionalEvidence = ending.summary.optionalDiscoveries
  const qualifiedBonuses: BonusKind[] = []
  if (optionalEvidence.length && optionalEvidence.every(id => discovered.includes(id))) qualifiedBonuses.push('optional-evidence')
  if (optionalObjectives.length && optionalObjectives.every(objective => run.completed.includes(objective.id))) qualifiedBonuses.push('optional-objectives')
  const summary: ChapterCompletion = {
    chapterId: chapter.id, title: chapter.title, contentRevision: chapter.multiplayer.contentRevision,
    runId, mode, difficulty, report, completedAt, elapsedMs, overtimeMs, initialTeamSize, finalTeamSize, contributors,
    objectives: run.completed.length,
    shieldActivities: chapter.shield?.challenges.filter(challenge => run.story.includes(challenge.completeEvent)).length ?? 0,
    shieldActivityTotal: chapter.shield?.challenges.length ?? 0,
    evidenceCount: discovered.length,
    optionalDiscoveries: optionalEvidence.filter(id => discovered.includes(id)).length, qualifiedBonuses,
    outcome: ending.outcome, returnTo: ending.returnTo,
    rewardHook: { key: completionRewardKey(runId), policyRevision: chapter.rewards?.revision ?? 0 },
  }
  const progress: ChapterRun = { ...recordStoryEvent(chapter, run, ending.completionEvent), phase: 'completed' }
  return { progress, summary }
}

export function saveChapterCompletion(summary: ChapterCompletion) {
  const key = `shieldquest.chapter-completion.v1:${summary.chapterId}:${summary.runId}`
  try {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(summary))
    return true
  } catch {
    return false
  }
}

export function hasSoloCompletion(chapterId: string) {
  const prefix = `shieldquest.chapter-completion.v1:${chapterId}:`
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (!key?.startsWith(prefix)) continue
      const record = JSON.parse(localStorage.getItem(key) ?? 'null') as ChapterCompletion | null
      if (record?.chapterId === chapterId && record.mode === 'solo' && key === prefix + record.runId) return true
    }
  } catch { /* Profile-backed completion remains available. */ }
  return false
}

import type { ChapterDefinition } from '../../../src/chapters/definition'
import { startChapter, type ChapterRun } from '../../../src/chapters/progress'
import type { Difficulty } from '../../../src/chapters/timer'
import { findChapter } from '../../../src/chapters/registry'
import type { RecordedAssessment } from '../../../src/multiplayer/cooperation'
import type { ChapterSessionView, PrivateChapterEntry } from '../../../src/multiplayer/chapterContract'
import type { Member } from './model'
import { privateCooperation, publicCooperation, type TeamProgress } from './cooperation'
import { defaultChapterRecoveryMs } from './recovery'

export const chapterLoadMs = 90_000
export const readyOn = (entry: ChapterSeat | undefined, member: Member) => entry?.readyConnection === member.connectionId

type ChapterSeat = Omit<PrivateChapterEntry, 'runId'> & {
  readyConnection?: string
  reloadUntil?: number
  viewed?: readonly string[]
  teamAssessments?: Readonly<Partial<Record<string, RecordedAssessment>>>
}

export interface ChapterSession {
  runId: string
  contentRevision: number
  startVersion: number
  startedAt: number
  loadDeadline: number
  recoveryMs?: number
  roleReleases?: readonly { at: number; actorId: string; participantId: string }[]
  status: ChapterSessionView['status']
  clock: Pick<ChapterSessionView['clock'], 'elapsedMs' | 'runningSinceServerMs' | 'limitMs' | 'warningMs'>
  difficulty: ChapterSessionView['difficulty']
  investigation: ChapterSessionView['investigation']
  progress?: ChapterRun
  cutscene?: ChapterSessionView['cutscene']
  team?: TeamProgress
  completion?: ChapterSessionView['completion']
  seats: Record<string, ChapterSeat>
}

export function createChapterSession(chapter: ChapterDefinition, runId: string, members: readonly Member[],
  now: number, startVersion: number, difficulty: Difficulty = 'normal', recoveryMs = defaultChapterRecoveryMs): ChapterSession {
  const run = startChapter(chapter, difficulty)
  return {
    runId, contentRevision: chapter.multiplayer.contentRevision, startVersion,
    startedAt: now, loadDeadline: now + chapterLoadMs, recoveryMs, status: 'loading', difficulty, progress: run,
    clock: { ...chapter.timeLimits[difficulty], runningSinceServerMs: null,
      elapsedMs: run.clock.elapsedMs },
    investigation: {
      completedObjectiveIds: run.completed, story: run.story, contributors: {},
      notebook: { discovered: run.investigation?.discovered ?? [], interviews: run.investigation?.interviews ?? [] },
    },
    seats: Object.fromEntries(members.map((member, index): [string, ChapterSeat] => [member.id, {
      playerId: member.id,
      spawn: { location: chapter.environment.start, position: chapter.multiplayer.entrySpawns?.[index] ?? chapter.environment.position },
      inventory: [], assigned: [], assessments: {},
    }])),
  }
}

export function publicChapter(session: ChapterSession, chapterId: string, version: number,
  members: readonly Member[], isConnected: (member: Member) => boolean, now: number): ChapterSessionView {
  const { runId, contentRevision, status, difficulty, loadDeadline, investigation } = session
  const progress = session.progress
  const definition = findChapter(chapterId)
  const team = definition && publicCooperation(definition, session, members, now)
  const pressureReviewed = !!definition?.shield?.midStoryAfter?.every(event => progress?.story.includes(event))
  const notebook = progress?.investigation
  const discovered = notebook?.discovered ?? investigation.notebook.discovered
  const interviews = notebook?.interviews ?? investigation.notebook.interviews
  const contributors = Object.fromEntries(Object.entries(investigation.contributors ?? {})
    .filter(([id]) => id !== 'jun-pressure' || pressureReviewed))
  return {
    runId, chapterId, contentRevision, version, status, difficulty, loadDeadline,
    investigation: { contributors,
      completedObjectiveIds: progress?.completed ?? investigation.completedObjectiveIds,
      story: progress?.story ?? investigation.story,
      notebook: {
        discovered: discovered.filter(id => id !== 'jun-pressure' || pressureReviewed),
        interviews: interviews.filter(record => record.statement !== 'jun-pressure' || pressureReviewed),
      } },
    ...(team && { team }),
    ...(session.cutscene && { cutscene: { ...session.cutscene, version } }),
    ...(session.completion && { completion: session.completion }),
    clock: { runId, version, serverNowMs: now, elapsedMs: progress?.clock.elapsedMs ?? session.clock.elapsedMs,
      runningSinceServerMs: progress ? progress.clock.runningSince : session.clock.runningSinceServerMs, limitMs: session.clock.limitMs,
      ...(session.clock.warningMs !== undefined && { warningMs: session.clock.warningMs }) },
    readyPlayerIds: members.filter(member => isConnected(member) && readyOn(session.seats[member.id], member)).map(member => member.id),
  }
}

export function privateChapter(session: ChapterSession, playerId: string, reviewId?: string): PrivateChapterEntry | undefined {
  const seat = session.seats[playerId]
  if (!seat) return
  const { spawn, inventory, assigned, assessments } = seat
  const chapter = session.progress && findChapter(session.progress.chapterId)
  const team = chapter && privateCooperation(chapter, session, playerId, reviewId)
  return { runId: session.runId, playerId, spawn, inventory, assigned, assessments, ...(team && { team }) }
}

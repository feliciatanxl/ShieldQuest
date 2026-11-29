import { cutsceneActionMs, isCutsceneCue, type CutsceneDefinition } from '../../../src/chapters/cutscene'
import { completeChapterEnding, pendingChapterEnding } from '../../../src/chapters/completion'
import type { ChapterDefinition } from '../../../src/chapters/definition'
import { meetsDiscoveryRequirements, witnessAnswer, type InvestigationAction } from '../../../src/chapters/investigation'
import { applyInvestigationAction, beginCinematic, beginInvestigation, recordCinematicObjective, recordStoryEvent,
  startChapter, type ChapterRun } from '../../../src/chapters/progress'
import { chapterPlayable, unanimousCutsceneSkip, type ChapterStoryIntent, type SharedCutsceneState } from '../../../src/multiplayer/chapterContract'
import type { WorldPlayer } from '../../../src/multiplayer/movement'
import { readyOn, type ChapterSession } from './chapterSession'
import type { Member } from './model'
import { distance, witnessHotspot } from './worldGeometry'
import { retainsChapterRole } from './recovery'

export type StoryFixture = 'clarification' | 'clarification-overtime'
type Playback = SharedCutsceneState
type StoryError = { code: string; message: string }
const failure = (code: string, message: string): StoryError => ({ code, message })

function beat(definition: CutsceneDefinition, firstAction: number, now: number) {
  let actionIndex = firstAction
  let cueAt = now
  while (actionIndex < definition.actions.length && !isCutsceneCue(definition.actions[actionIndex])) {
    cueAt += cutsceneActionMs(definition.actions[actionIndex++])
  }
  return { firstAction, actionIndex, startedAt: now, cueAt }
}

function commitBeat(chapter: ChapterDefinition, run: ChapterRun, definition: CutsceneDefinition, from: number, until: number, now: number) {
  for (const action of definition.actions.slice(from, until)) {
    if (action.type === 'story') run = recordStoryEvent(chapter, run, action.event)
    if (action.type === 'objective') run = recordCinematicObjective(chapter, run, action.id)
    if (action.type === 'section') run = beginCinematic(run, 'briefing', now)
  }
  return run
}

function startPlayback(session: ChapterSession, progress: ChapterRun, definition: CutsceneDefinition,
  members: readonly Member[], kind: CutsceneDefinition['kind'], now: number): ChapterSession {
  const activePlayerIds = members.filter(member => session.seats[member.id]?.readyConnection && retainsChapterRole(session, member, now))
    .map(member => member.id)
  const replayKey = `${definition.id}:${definition.revision}`
  return {
    ...session, status: kind, progress: beginCinematic(progress, kind, now),
    cutscene: { runId: session.runId, playbackId: `${session.runId}_${kind}`, cutsceneId: definition.id,
      cutsceneRevision: definition.revision, version: session.startVersion, status: 'playing', ...beat(definition, 0, now),
      activePlayerIds, readyPlayerIds: [], skipVoterIds: [],
      replayEligible: activePlayerIds.length > 0 && activePlayerIds.every(id => session.seats[id]?.viewed?.includes(replayKey)) },
  }
}

function maybeClarify(chapter: ChapterDefinition, session: ChapterSession, members: readonly Member[], now: number,
  fixture?: StoryFixture): ChapterSession {
  const trigger = chapter.investigation?.midStory
  const progress = session.progress
  if (!trigger || !progress || !chapterPlayable(session.status) || progress.story.includes(trigger.completedBy) ||
    !trigger.after.every(id => progress.completed.includes(id))) return session
  const gated = chapter.shield?.midStoryAfter?.some(event => !progress.story.includes(event))
  if (gated && !fixture) return session.status === 'shield-checkpoint' ? session : { ...session, status: 'shield-checkpoint' }
  const cutscene = chapter.cutscenes.find(entry => entry.id === trigger.cutscene)
  return cutscene ? startPlayback(session, progress, cutscene, members, 'mid-story', now) : session
}

export function advanceChapterStory(chapter: ChapterDefinition, session: ChapterSession, members: readonly Member[], now: number,
  fixture?: StoryFixture): ChapterSession {
  const { status, cutscene, seats } = session
  if (status === 'loading' || status === 'staged' || status === 'exploring') {
    if (!members.length || members.some(member => member.offlineAt !== undefined || !readyOn(seats[member.id], member))) return session
    const progress = session.progress ?? startChapter(chapter, session.difficulty)
    const definition = chapter.cutscenes.find(entry => entry.id === chapter.openingCutscene)
    return definition ? startPlayback(session, progress, definition, members, 'opening', now)
      : { ...session, progress: beginInvestigation(progress, now), status: 'investigation' }
  }
  if (status === 'ending-ready' && session.progress && session.contentRevision === chapter.multiplayer.contentRevision) {
    const definition = pendingChapterEnding(chapter, session.progress, session.team?.report)
    if (definition) return startPlayback(session, session.progress, definition, members, 'ending', now)
  }
  if (!cutscene || cutscene.status !== 'playing' || !session.progress) return maybeClarify(chapter, session, members, now, fixture)
  const definition = chapter.cutscenes.find(entry => entry.id === cutscene.cutsceneId && entry.revision === cutscene.cutsceneRevision)
  if (!definition) return session
  const activePlayerIds = members.filter(member => {
    if (!retainsChapterRole(session, member, now)) return false
    return (member.offlineAt === undefined && readyOn(seats[member.id], member)) || cutscene.activePlayerIds.includes(member.id)
  }).map(member => member.id)
  const playback = activePlayerIds.length === cutscene.activePlayerIds.length && activePlayerIds.every(id => cutscene.activePlayerIds.includes(id))
    ? cutscene : { ...cutscene, activePlayerIds }
  const skip = unanimousCutsceneSkip(playback)
  const ready = playback.actionIndex === definition.actions.length || playback.activePlayerIds.every(id => playback.readyPlayerIds.includes(id))
  if (!skip && (!activePlayerIds.length || !ready || now < playback.cueAt)) {
    return playback === cutscene ? session : { ...session, cutscene: playback }
  }
  const until = skip ? definition.actions.length : Math.min(definition.actions.length, playback.actionIndex + 1)
  let progress = commitBeat(chapter, session.progress, definition, playback.firstAction, until, now)
  const next = beat(definition, until, now)
  if (!skip && (next.actionIndex < definition.actions.length || next.cueAt > now)) {
    return { ...session, progress, cutscene: { ...playback, ...next, readyPlayerIds: [] } }
  }
  if (!skip && until < definition.actions.length) progress = commitBeat(chapter, progress, definition, until, definition.actions.length, now)
  if (status === 'ending' && session.team?.report) {
    const discoveryTotals = new Map<string, { name: string; discoveries: number }>()
    for (const { name, playerId } of Object.values(session.investigation.contributors)) {
      const discoveries = discoveryTotals.get(playerId)?.discoveries ?? 0
      discoveryTotals.set(playerId, { name, discoveries: discoveries + 1 })
    }
    const result = completeChapterEnding(chapter, progress, { runId: session.runId, mode: 'cooperative',
      difficulty: session.difficulty, report: session.team.report, completedAt: now,
      initialTeamSize: Object.keys(seats).length, finalTeamSize: activePlayerIds.length,
      contributors: [...discoveryTotals.values()] })
    if (!result) return session
    return { ...session, progress: result.progress, completion: result.summary, status: 'completed',
      cutscene: { ...playback, status: skip ? 'skipped' : 'complete' } }
  }
  progress = beginInvestigation(progress, now)
  if (session.status === 'opening' && fixture === 'clarification-overtime' && session.clock.limitMs !== null) {
    progress = { ...progress, clock: { ...progress.clock, elapsedMs: session.clock.limitMs + 1000 } }
  }
  return { ...session, progress, status: session.status === 'mid-story' && fixture ? 'shield-checkpoint' : 'investigation',
    cutscene: { ...playback, status: skip ? 'skipped' : 'complete' } }
}

export function applyCutsceneIntent(session: ChapterSession, member: Member,
  intent: Extract<ChapterStoryIntent, { type: 'CUTSCENE_READY' | 'CUTSCENE_SKIP_VOTE' }>, now: number): ChapterSession | StoryError {
  const cutscene = session.cutscene
  if (!cutscene || cutscene.playbackId !== intent.playbackId || cutscene.status !== 'playing' ||
    !cutscene.activePlayerIds.includes(member.id)) return failure('CUTSCENE_CHANGED', 'The team has already moved to the latest scene.')
  if (intent.type === 'CUTSCENE_READY') {
    if (intent.actionIndex !== cutscene.actionIndex) return failure('CUE_CHANGED', 'The team has already advanced this line.')
    if (now < cutscene.cueAt) return failure('CUE_EARLY', 'Continue when the line is ready.')
    if (cutscene.readyPlayerIds.includes(member.id)) return session
    return { ...session, cutscene: { ...cutscene, readyPlayerIds: [...cutscene.readyPlayerIds, member.id] } }
  }
  if (!cutscene.replayEligible) return failure('REPLAY_REQUIRED', 'Everyone must have viewed this cinematic before it can be skipped.')
  if (cutscene.skipVoterIds.includes(member.id) === intent.agree) return session
  const skipVoterIds = intent.agree ? [...cutscene.skipVoterIds, member.id] : cutscene.skipVoterIds.filter(id => id !== member.id)
  return { ...session, cutscene: { ...cutscene, skipVoterIds } }
}

export function applySharedInvestigation(chapter: ChapterDefinition, session: ChapterSession, members: readonly Member[],
  member: Member, pose: WorldPlayer | undefined, intent: Extract<ChapterStoryIntent, { type: 'CHAPTER_DISCOVER' | 'CHAPTER_INTERVIEW' }>,
  now: number, fixture?: StoryFixture): ChapterSession | StoryError {
  const { progress } = session
  const definition = chapter.investigation
  if (!chapterPlayable(session.status) || !definition || !progress?.investigation || !pose) {
    return failure('INVESTIGATION_UNAVAILABLE', 'The investigation is unavailable during this scene.')
  }
  const state = progress.investigation
  const story = progress.story
  let action: InvestigationAction
  let source: string
  if (intent.type === 'CHAPTER_DISCOVER') {
    const record = definition.evidence.find(item => item.id === intent.evidence)
    if (!record) return failure('UNKNOWN_EVIDENCE', 'This record is unavailable.')
    if (pose.location !== record.location || distance(pose, record.at) > record.radius) {
      return failure('OUT_OF_REACH', 'Move closer to the record and try again.')
    }
    if (!meetsDiscoveryRequirements(record.requires, state, story)) return failure('PREREQUISITES', 'Review the prerequisite records first.')
    action = { type: 'discover', evidence: record.id, location: pose.location }
    source = record.id
  } else {
    const witness = definition.witnesses.find(item => item.id === intent.witness)
    const question = witness?.questions.find(item => item.id === intent.question)
    const hotspot = witness && witnessHotspot(witness.id)
    if (!witness || !question || !hotspot) return failure('UNKNOWN_QUESTION', 'That witness question is unavailable.')
    if (pose.location !== hotspot.location || distance(pose, hotspot.at) > hotspot.radius) {
      return failure('OUT_OF_REACH', 'Move closer to the witness and try again.')
    }
    const answer = witnessAnswer(question, state, story)
    if (!answer || answer.location !== pose.location) return failure('PREREQUISITES', 'Review the prerequisite records first.')
    action = { type: 'interview', witness: witness.id, question: question.id, location: pose.location }
    source = answer.id
  }
  const next = applyInvestigationAction(chapter, progress, action, now)
  if (next === progress) return session
  const updated: ChapterSession = { ...session, progress: next, investigation: { ...session.investigation,
    contributors: { ...session.investigation.contributors, [source]: { playerId: member.id, name: member.name } } } }
  return maybeClarify(chapter, updated, members, now, fixture)
}

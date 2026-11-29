import type { ChapterDefinition } from '../../../src/chapters/definition'
import type { InvestigationAction } from '../../../src/chapters/investigation'
import { applyInvestigationAction, challengeContext, chapterBoardAvailable, recordStoryEvent } from '../../../src/chapters/progress'
import { challengeAvailable, challengeTasks, recordChapterAttempt, type ChapterChallenge } from '../../../src/chapters/shield'
import { pauseClock } from '../../../src/chapters/timer'
import type { CooperationIntent, PrivateAssessmentView, PrivateTeamView, RecordedAssessment, TeamActivityView, TeamBoardEdit,
  TeamCard, TeamClue, TeamPhase, TeamPuzzle, TeamReport, TeamSlot, TeamView } from '../../../src/multiplayer/cooperation'
import { chapterPlayable } from '../../../src/multiplayer/chapterContract'
import { assignOneUse } from '../../../src/state/shieldMatching'
import type { ChapterSession } from './chapterSession'
import type { Member } from './model'
import { retainsChapterRole } from './recovery'

const participationMs = 180_000
export const maxPracticeAttempts = 5
const challengeRevision = 1
const timelineId = 'shared-timeline'
const boardId = 'shared-evidence-board'

type Definition = {
  id: string
  title: string
  intro: string
  challenge?: ChapterChallenge
  puzzle?: TeamPuzzle
  slots: readonly TeamSlot[]
  cards: readonly TeamCard[]
  clues: readonly TeamClue[]
}

export interface TeamActivity {
  id: string
  phase: TeamPhase
  revision: number
  assignmentRevision: number
  owners: Readonly<Record<string, string>>
  placements: Readonly<Partial<Record<string, string>>>
  shared: Readonly<Record<string, string>>
  lastActive: Readonly<Record<string, number>>
  participants: readonly string[]
  deadline?: number
  attempts: number
  firstAttempt?: Readonly<Partial<Record<string, string>>>
  feedback?: string
  contribution?: { by: string; text: string }
}

export interface TeamProgress {
  activity?: TeamActivity
  completed: readonly string[]
  assessments: Readonly<Partial<Record<string, { evidence: readonly string[]; closed: boolean }>>>
  report?: TeamReport
  reviews?: Readonly<Record<string, { attempts: number; firstCorrect: boolean }>>
  handoffs?: readonly { activityId: string; at: number; transfers: readonly {
    componentId: string; from: string; to: string; reason: 'released' | 'unavailable' | 'idle'
  }[] }[]
}

const phaseOrder = ['S', 'H', 'I', timelineId, 'E', 'L', boardId, 'D'] as const
const pressureClues: readonly TeamClue[] = [
  { id: 'pressure-source', label: 'Who was there', text: 'Jun described pressure from his friends.' },
  { id: 'pressure-tactic', label: 'How they framed it', text: 'His friends said a real friend would agree with them.' },
  { id: 'pressure-request', label: 'What they asked', text: 'They wanted him to tell everyone a customer took the pin.' },
  { id: 'pressure-observation', label: 'What Jun saw', text: 'Jun saw the pin on the stand. He never saw anyone move it.' },
]
const conversationClues: readonly TeamClue[] = [
  { id: 'conversation-concern', label: 'Jun’s concern', text: 'His friends still want him to back them up. He is worried about letting them down.' },
  { id: 'conversation-observation', label: 'Firsthand information', text: 'Jun saw the pin on the stand.' },
  { id: 'conversation-rumour', label: 'Second-hand information', text: 'Jun heard another customer’s account.' },
  { id: 'conversation-setting', label: 'Place to follow up', text: 'The shopkeeper has access to the records and can review the case.' },
]
const reportClues: readonly TeamClue[] = [
  { id: 'report-records', label: 'Records review', text: 'Review the selected sources in the evidence board.' },
  { id: 'report-timeline', label: 'Timeline review', text: 'Compare the times in the reconstructed timeline before filing.' },
  { id: 'report-channel', label: 'Access to records', text: 'The shopkeeper carried out the stock check and has access to the shop records.' },
  { id: 'report-uncertainty', label: 'Observation limits', text: 'The team has no direct observation of someone moving the pin.' },
]

const reject = (code: string, message: string) => ({ code, message })
const conflict = () => reject('BOARD_CONFLICT', 'The team board changed. Review the latest placements and try again.')
const own = (record: object, key: string) => Object.hasOwn(record, key)
const hasIdleRole = (activity: TeamActivity, now: number, except?: string) =>
  Object.entries(activity.owners).some(([id, owner]) => owner !== except && !own(activity.shared, id)
    && now - (activity.lastActive[owner] ?? now) >= participationMs)

function getDefinition(chapter: ChapterDefinition, id: string): Definition | undefined {
  const investigation = chapter.investigation
  if (id === timelineId && investigation) return {
    id, title: 'Reconstruct the Incident', intro: 'Put the team’s observations in order. Check the times in the notebook.',
    puzzle: 'timeline', cards: investigation.timeline.cards.map(card => ({ id: card.id, label: card.title, bank: 'timeline' })),
    slots: investigation.timeline.cards.map((_, index) => ({ id: `event-${index + 1}`, label: `Event ${index + 1}`, bank: 'timeline' })), clues: [],
  }
  if (id === boardId) return {
    id, title: 'Shared Evidence Board', intro: 'Link observations that support each other and sort the conclusions.',
    puzzle: 'evidence-board', slots: [], cards: [], clues: [],
  }
  const challenge = chapter.shield?.challenges.find(challenge => challenge.id === id)
  if (!challenge) return
  const puzzle = challenge.kind === 'ripple' || challenge.kind === 'conversation' || challenge.kind === 'report' ? challenge.kind : undefined
  const slots: TeamSlot[] = []
  const cards = new Map<string, TeamCard>()
  if (puzzle === 'ripple') {
    for (const [index, chain] of (challenge.chains ?? []).entries()) {
      const group = `Chain ${index + 1}`
      const bank = 'decision'
      const id = `decision:${chain.id}`
      slots.push({ id, bank, label: 'Decision', group })
      cards.set(id, { id, bank, label: chain.text })
      for (const task of challenge.tasks.filter(task => task.chain === chain.id)) {
        slots.push({ id: task.id, bank: task.bank!, label: task.prompt, group })
        for (const choice of task.choices) {
          const id = `${task.bank}:${choice.id}`
          cards.set(id, { id, bank: task.bank!, label: choice.text })
        }
      }
    }
  } else if (puzzle) {
    for (const task of challenge.tasks) {
      slots.push({ id: task.id, bank: task.id, label: task.prompt })
      for (const choice of task.choices) {
        const id = `${task.id}:${choice.id}`
        cards.set(id, { id, bank: task.id, label: choice.text })
      }
    }
  }
  return { id, title: challenge.title, intro: challenge.intro, challenge, puzzle, slots, cards: [...cards.values()],
    clues: challenge.kind === 'interview' ? pressureClues : puzzle === 'conversation' ? conversationClues : puzzle === 'report' ? reportClues : [] }
}

function nextDefinition(chapter: ChapterDefinition, session: ChapterSession, team: TeamProgress) {
  const progress = session.progress
  if (!progress || !chapter.investigation) return
  for (const stage of phaseOrder) {
    if (stage === timelineId) {
      if (progress.investigation?.timeline.solved || team.completed.includes(stage)) continue
      return progress.story.includes(chapter.investigation.midStory.completedBy) ? getDefinition(chapter, stage) : undefined
    }
    if (stage === boardId) {
      if (progress.investigation?.board.solved || team.completed.includes(stage)) continue
      return progress.investigation?.timeline.solved && chapterBoardAvailable(chapter, progress) ? getDefinition(chapter, stage) : undefined
    }
    const challenge = chapter.shield?.challenges.find(challenge => challenge.competency === stage)
    if (!challenge || progress.story.includes(challenge.completeEvent)) continue
    return challengeAvailable(challenge, challengeContext(progress)) ? getDefinition(chapter, challenge.id) : undefined
  }
}

export function assignTeamComponents(definition: Pick<Definition, 'cards' | 'clues' | 'puzzle'>, participants: readonly string[],
  rotation: number): Readonly<Record<string, string>> {
  if (!participants.length) return {}
  const owner = (index: number) => participants[(rotation + index) % participants.length]
  const offsets = new Map<string, number>()
  const assignments = definition.cards.map((card, index) => {
    if (definition.puzzle !== 'ripple') return [card.id, owner(index)]
    if (participants.length === 2) return [card.id, owner(card.bank === 'later' ? 1 : 0)]
    if (participants.length === 3) return [card.id, owner(card.bank === 'decision' ? 0 : card.bank === 'immediate' ? 1 : 2)]
    const count = offsets.get(card.bank) ?? 0
    offsets.set(card.bank, count + 1)
    return [card.id, owner((card.bank === 'decision' ? 0 : card.bank === 'immediate' ? 1 : 2) + count)]
  })
  return Object.fromEntries([...assignments, ...definition.clues.map((clue, index) => [clue.id, owner(index)])])
}

function withActivity(session: ChapterSession, team: TeamProgress, activity: TeamActivity): ChapterSession {
  return { ...session, team: { ...team, activity } }
}

function assessed(activity: TeamActivity, session: ChapterSession) {
  return activity.participants.filter(id => session.seats[id]?.teamAssessments?.[activity.id])
}

function finish(session: ChapterSession, team: TeamProgress, activity: TeamActivity, definition: Definition,
  chapter: ChapterDefinition, now: number): ChapterSession {
  const progress = session.progress!
  const updated = definition.challenge ? recordStoryEvent(chapter, progress, definition.challenge.completeEvent) : progress
  const next = { ...session, progress: updated, team: { ...team, activity: undefined, completed: [...team.completed, activity.id],
    ...(definition.puzzle && { reviews: { ...team.reviews, [activity.id]: { attempts: activity.attempts + 1, firstCorrect: activity.attempts === 0 } } }),
  } }
  if (definition.puzzle !== 'report') return next
  const investigation = updated.investigation!
  return {
    ...next, status: 'ending-ready', progress: { ...updated, clock: pauseClock(updated.clock, now) },
    team: { ...next.team, report: {
      ...definition.challenge!.filedReport!, finding: chapter.investigation!.board.finding,
      evidenceIds: investigation.board.draft.evidence, timelineIds: investigation.timeline.order, filedAt: now,
    } },
  }
}

function start(chapter: ChapterDefinition, session: ChapterSession, team: TeamProgress, members: readonly Member[], now: number) {
  const definition = nextDefinition(chapter, session, team)
  const participants = members.map(member => member.id)
  const assigned = members.filter(member => retainsChapterRole(session, member, now)).map(member => member.id)
  if (!definition || !assigned.length) return session
  const { challenge } = definition
  const phase: TeamPhase = challenge?.encounter ? 'encounter' : challenge?.kind === 'interview' ? 'discussion' : challenge ? 'assessment' : 'board'
  const activity: TeamActivity = {
    id: definition.id, phase, revision: 1, assignmentRevision: 1, participants,
    owners: assignTeamComponents(definition, assigned, team.completed.length),
    placements: {}, shared: {}, attempts: 0, lastActive: Object.fromEntries(participants.map(id => [id, now])),
    ...(phase === 'assessment' && { deadline: now + participationMs }),
  }
  return withActivity(session, {
    ...team, assessments: challenge ? { ...team.assessments,
      [challenge.id]: { evidence: [...(session.progress?.investigation?.discovered ?? [])], closed: false } } : team.assessments,
  }, activity)
}

export function reconcileCooperation(chapter: ChapterDefinition, session: ChapterSession, members: readonly Member[], now: number): ChapterSession {
  if (!chapterPlayable(session.status) || !session.progress || !chapter.shield) return session
  const team = session.team ?? { completed: [], assessments: {} }
  let activity = team.activity
  if (!activity) return start(chapter, session, team, members, now)
  const definition = getDefinition(chapter, activity.id)
  if (!definition) return session
  const retained = members.filter(member => activity?.participants.includes(member.id)
    && retainsChapterRole(session, member, now)).map(member => member.id)
  const available = members.filter(member => member.offlineAt === undefined && session.seats[member.id]?.reloadUntil === undefined)
    .map(member => member.id)
  const recent = available.filter(id => now - (activity?.lastActive[id] ?? now) < participationMs)
  const owners = { ...activity.owners }
  const recovery = recent.length ? recent : available
  const transfers: NonNullable<TeamProgress['handoffs']>[number]['transfers'][number][] = []
  for (const [id, owner] of Object.entries(owners)) {
    const expired = !retained.includes(owner) || (recent.length > 0 && !recent.includes(owner) && available.includes(owner))
    if (expired && recovery.length && !own(activity.shared, id)) {
      const to = recovery[transfers.length % recovery.length]
      if (to === owner) continue
      const old = members.find(member => member.id === owner)
      const reason = old?.rolesReleasedAt !== undefined ? 'released' : !retained.includes(owner) ? 'unavailable' : 'idle'
      transfers.push({ componentId: id, from: owner, to, reason })
      owners[id] = to
    }
  }
  const updated = transfers.length ? { ...team,
    handoffs: [...(team.handoffs ?? []).slice(-31), { activityId: activity.id, at: now, transfers }],
  } : team
  if (transfers.length) activity = { ...activity, owners, assignmentRevision: activity.assignmentRevision + 1,
    contribution: { by: transfers[0].to, text: 'received reassigned responsibilities' } }
  if (activity.phase === 'discussion' && definition.clues.every(clue => own(activity!.shared, clue.id))) {
    activity = { ...activity, phase: 'assessment', deadline: now + participationMs }
  }
  if (activity.phase === 'assessment') {
    const submitted = assessed(activity, session)
    const allParticipated = retained.every(id => submitted.includes(id))
    if (submitted.length && (allParticipated || now >= (activity.deadline ?? Infinity))) {
      const archive = team.assessments[activity.id]
      const closed = { ...updated, assessments: { ...team.assessments, [activity.id]: { ...archive!, closed: true } } }
      if (definition.puzzle) return withActivity(session, closed, { ...activity, phase: 'board', deadline: undefined })
      const done = finish(session, closed, activity, definition, chapter, now)
      return start(chapter, done, done.team!, members, now)
    }
  }
  return activity === team.activity ? session : withActivity(session, updated, activity)
}

export function publicCooperation(chapter: ChapterDefinition, session: ChapterSession, members: readonly Member[], now: number): TeamView | undefined {
  const team = session.team
  if (!team) return
  const activity = team.activity
  const definition = activity && getDefinition(chapter, activity.id)
  let view: TeamActivityView | undefined
  if (activity && definition) {
    const publicCards = Object.entries(activity.placements).flatMap(([slot, id]) => {
      const card = definition.cards.find(card => card.id === id)
      return card ? [[slot, card] as const] : []
    })
    const ready = assessed(activity, session)
    view = {
      id: activity.id, title: definition.title, intro: definition.intro, phase: activity.phase, revision: activity.revision,
      assignmentRevision: activity.assignmentRevision, ...(definition.challenge && { competency: definition.challenge.competency }),
      ...(definition.puzzle && { puzzle: definition.puzzle }),
      ...(activity.phase === 'encounter' && { encounter: definition.challenge?.encounter?.instruction }),
      slots: activity.phase === 'board' ? definition.slots : [], placements: Object.fromEntries(publicCards),
      sharedClues: definition.clues.flatMap(clue => own(activity.shared, clue.id) ? [{ ...clue, by: activity.shared[clue.id] }] : []),
      assessedIds: ready, eligibleIds: activity.participants.filter(id => members.some(member => member.id === id &&
        retainsChapterRole(session, member, now))),
      ...(activity.deadline !== undefined && { deadline: activity.deadline }),
      ...((activity.phase === 'board' || activity.phase === 'discussion') && hasIdleRole(activity, now) && { roleRecoveryAvailable: true }),
      ...(definition.puzzle === 'evidence-board' && { board: session.progress?.investigation?.board.draft }),
      attempts: activity.attempts, ...(activity.feedback && { feedback: activity.feedback }),
      ...(activity.contribution && { contribution: activity.contribution }),
    }
  }
  const timeline = session.progress?.investigation?.timeline
  return { completed: team.completed, ...(view && { activity: view }), ...(team.report && { report: team.report }),
    ...(timeline?.solved && { timeline: timeline.order }) }
}

export function privateCooperation(chapter: ChapterDefinition, session: ChapterSession, playerId: string, reviewId?: string): PrivateTeamView | undefined {
  const team = session.team
  if (!team) return
  const activity = team.activity
  const definition = activity && getDefinition(chapter, activity.id)
  const seat = session.seats[playerId]
  function assessment(id: string, includeTasks: boolean): PrivateAssessmentView | undefined {
    const challenge = chapter.shield?.challenges.find(challenge => challenge.id === id)
    const archived = team?.assessments[id]
    if (!challenge || !archived) return
    const result = seat?.teamAssessments?.[id]
    const firstAvailable = id === activity?.id && activity.phase === 'assessment' && activity.participants.includes(playerId) && !result
    const practice = !!result && archived.closed && result.retries.length < maxPracticeAttempts
    return {
      id, title: challenge.title, competency: challenge.competency, revision: challengeRevision,
      tasks: includeTasks && (firstAvailable || practice) ? challengeTasks(challenge, archived.evidence).map(task => ({
        id: task.id, prompt: task.prompt, ...(task.bank && { bank: task.bank }), choices: task.choices,
        ...(task.chain && { group: challenge.chains?.find(chain => chain.id === task.chain)?.text }),
      })) : [],
      awaitingTeam: !!result && !archived.closed,
      ...(firstAvailable && { nextAttempt: 1 }), ...(practice && { nextAttempt: result.retries.length + 2 }),
      ...(result && archived.closed && { result,
        feedback: (result.retries.at(-1) ?? result.first).passed ? challenge.feedback.met : challenge.feedback.practice }),
    }
  }
  const history = Object.fromEntries(Object.keys(seat?.teamAssessments ?? {}).flatMap(id => {
    const record = assessment(id, false)
    return record?.result ? [[id, record] as const] : []
  }))
  const current = activity && assessment(activity.id, activity.phase === 'assessment')
  const review = reviewId && history[reviewId] && assessment(reviewId, true)
  return {
    ...(activity && { activityId: activity.id, assignmentRevision: activity.assignmentRevision }),
    cards: activity?.phase === 'board' ? definition?.cards.filter(card => activity.owners[card.id] === playerId) ?? [] : [],
    clues: definition?.clues.filter(clue => activity?.owners[clue.id] === playerId) ?? [],
    ...(current && { assessment: current }), history, ...(review && { review }),
  }
}

function boardEdit(edit: TeamBoardEdit, session: ChapterSession): InvestigationAction | undefined {
  const draft = session.progress?.investigation?.board.draft
  if (!draft) return
  switch (edit.type) {
    case 'select':
      return draft.evidence.includes(edit.evidence) !== edit.selected ? { type: 'board-select', evidence: edit.evidence } : undefined
    case 'link':
      return draft.links.some(link => link.includes(edit.pair[0]) && link.includes(edit.pair[1])) !== edit.selected
        ? { type: 'board-link', pair: edit.pair } : undefined
    case 'verdict':
      return { type: 'board-verdict', claim: edit.claim, verdict: edit.verdict }
  }
}

function submitAssessment(chapter: ChapterDefinition, session: ChapterSession, member: Member,
  intent: Extract<CooperationIntent, { type: 'INDIVIDUAL_ASSESSMENT_SUBMIT' }>, now: number) {
  const challenge = chapter.shield?.challenges.find(challenge => challenge.id === intent.challengeId)
  const team = session.team
  const archived = team?.assessments[intent.challengeId]
  const activity = team?.activity
  const seat = session.seats[member.id]
  const existing = seat?.teamAssessments?.[intent.challengeId]
  if (!challenge || !archived || !seat || intent.revision !== challengeRevision) {
    return reject('ASSESSMENT_UNAVAILABLE', 'This assessment revision is unavailable.')
  }
  const recorded = existing && (intent.attempt === 1 ? existing.first : existing.retries.find(attempt => attempt.number === intent.attempt))
  if (recorded) {
    const original = recorded.answers
    return Object.keys(original).length === Object.keys(intent.responses).length &&
      Object.entries(original).every(([id, value]) => intent.responses[id] === value)
      ? session : reject('ASSESSMENT_RECORDED', 'This assessment attempt is already recorded.')
  }
  const first = intent.attempt === 1 && activity?.id === challenge.id && activity.phase === 'assessment' &&
    activity.participants.includes(member.id) && !archived.closed &&
    (now < (activity.deadline ?? Infinity) || assessed(activity, session).length === 0)
  const practice = intent.attempt > 1 && archived.closed && existing && existing.retries.length < maxPracticeAttempts
  if (!first && !practice) return reject('ASSESSMENT_CLOSED', 'The team assessment window has closed or practice is unavailable.')
  const context = { ...challengeContext(session.progress!), evidence: archived.evidence }
  const result = recordChapterAttempt(challenge, context, existing, intent.responses, intent.attempt)
  if (!result) return reject('ASSESSMENT_RESPONSE', 'Review each response and submit a complete set of choices.')
  const record: RecordedAssessment = existing
    ? { ...existing, retries: [...existing.retries, { ...result.retries.at(-1)!, submittedAt: now }] }
    : { sessionId: member.sessionId, runId: session.runId, participantId: member.id, chapterId: chapter.id,
      competency: challenge.competency, revision: challengeRevision, first: { ...result.first, submittedAt: now }, retries: [] }
  return {
    ...session, seats: { ...session.seats, [member.id]: { ...seat, teamAssessments: { ...seat.teamAssessments, [challenge.id]: record } } },
    ...(first && activity && team && { team: { ...team, activity: { ...activity, lastActive: { ...activity.lastActive, [member.id]: now } } } }),
  }
}

export function applyCooperation(chapter: ChapterDefinition, session: ChapterSession, member: Member,
  intent: Exclude<CooperationIntent, { type: 'GET_CHAPTER_PRIVATE' }>, now: number, nearEncounter: boolean): ChapterSession | ReturnType<typeof reject> {
  if (!session.progress || (!chapterPlayable(session.status) && session.status !== 'ending-ready')) {
    return reject('CHALLENGE_UNAVAILABLE', 'Return to the investigation to continue team activities.')
  }
  if (intent.type === 'INDIVIDUAL_ASSESSMENT_SUBMIT') return submitAssessment(chapter, session, member, intent, now)
  const team = session.team
  const activity = team?.activity
  const definition = activity && getDefinition(chapter, activity.id)
  if (!team || !activity || !definition || activity.id !== intent.challengeId) {
    return reject('CHALLENGE_CHANGED', 'The team has moved to another activity.')
  }
  const change = (patch: Partial<TeamActivity>) => withActivity(session, team, {
    ...activity, ...patch, lastActive: { ...activity.lastActive, [member.id]: now },
  })
  if (intent.type === 'TEAM_START_ENCOUNTER') {
    if (activity.phase !== 'encounter') return session
    if (!nearEncounter) return reject('OUT_OF_REACH', 'Speak to Jun by the shelves to start this team encounter.')
    return change({ phase: 'assessment', deadline: now + participationMs })
  }
  if (intent.type === 'TEAM_SHARE_CLUE') {
    const clue = definition.clues.find(clue => clue.id === intent.clueId)
    if (!clue || activity.owners[clue.id] !== member.id) return reject('NOT_ASSIGNED', 'Only your assigned clues can be shared.')
    if (own(activity.shared, clue.id)) return session
    return change({ shared: { ...activity.shared, [clue.id]: member.id }, contribution: { by: member.id, text: 'shared a clue' } })
  }
  if (intent.type === 'TEAM_RECOVER_ROLES') {
    if ((activity.phase !== 'board' && activity.phase !== 'discussion') || !hasIdleRole(activity, now, member.id)) {
      return reject('ROLES_CURRENT', 'The team’s assigned roles are still active.')
    }
    return change({})
  }
  if (activity.phase !== 'board') return reject('BOARD_LOCKED', 'Finish the team’s private response window before editing the board.')
  if (intent.type === 'TEAM_CHALLENGE_PLACE') {
    const card = definition.cards.find(card => card.id === intent.cardId)
    const slot = definition.slots.find(slot => slot.id === intent.slotId)
    if (!card || activity.owners[card.id] !== member.id) return reject('NOT_ASSIGNED', 'Only your assigned cards can be moved.')
    if (!slot || slot.bank !== card.bank) return reject('INVALID_SLOT', 'That card belongs in a different part of the board.')
    const current = activity.placements[slot.id] ?? null
    if (current === card.id) return session
    const source = Object.keys(activity.placements).find(id => activity.placements[id] === card.id) ?? null
    if (intent.expectedVersion > activity.revision || intent.expectedCardId !== current || intent.expectedSourceSlot !== source) return conflict()
    const { next: placements } = assignOneUse(activity.placements, slot.id, card.id)
    return change({ placements, revision: activity.revision + 1, feedback: undefined, contribution: { by: member.id, text: 'placed a card' } })
  }
  if (intent.expectedVersion !== activity.revision) return conflict()
  if (intent.type === 'TEAM_BOARD_EDIT') {
    if (definition.puzzle !== 'evidence-board') return reject('INVALID_BOARD', 'This is a different team board.')
    const action = boardEdit(intent.edit, session)
    if (!action) return session
    const progress = applyInvestigationAction(chapter, session.progress, action, now)
    if (progress === session.progress) return reject('INVALID_BOARD_EDIT', 'Select a discovered source before linking or reviewing it.')
    return { ...change({ revision: activity.revision + 1, feedback: undefined, contribution: { by: member.id, text: 'updated the evidence board' } }), progress }
  }

  if (!definition.clues.every(clue => own(activity.shared, clue.id))) return reject('TEAM_CLUES_PENDING', 'Compare all assigned clues before submitting.')
  if (definition.slots.some(slot => !activity.placements[slot.id])) return reject('BOARD_INCOMPLETE', 'Fill every team slot before reviewing the board.')
  let progress = session.progress
  let correct = false
  if (definition.puzzle === 'evidence-board') {
    progress = applyInvestigationAction(chapter, progress, { type: 'board-submit' }, now)
    correct = !!progress.investigation?.board.solved
  } else if (definition.puzzle === 'timeline' && progress.investigation) {
    const order = definition.slots.map(slot => activity.placements[slot.id]!)
    progress = applyInvestigationAction(chapter, { ...progress, investigation: { ...progress.investigation,
      timeline: { ...progress.investigation.timeline, order } } }, { type: 'timeline-submit' }, now)
    correct = !!progress.investigation?.timeline.solved
  } else if (definition.puzzle === 'ripple' && definition.challenge) {
    const challenge = definition.challenge
    correct = (challenge.chains ?? []).every(row => {
      const placedDecision = activity.placements[`decision:${row.id}`]
      const chain = challenge.chains?.find(candidate => placedDecision === `decision:${candidate.id}`)
      return !!chain && challenge.tasks.filter(task => task.chain === chain.id)
        .every(task => activity.placements[`${row.id}:${task.bank}`] === `${task.bank}:${task.correct}`)
    })
  } else if (definition.challenge) {
    correct = definition.challenge.tasks.every(task => activity.placements[task.id] === `${task.id}:${task.correct}`)
  }
  if (correct) return finish({ ...session, progress }, team, activity, definition, chapter, now)
  const checked = change({
    revision: activity.revision + 1, attempts: activity.attempts + 1, firstAttempt: activity.firstAttempt ?? activity.placements,
    feedback: definition.puzzle === 'timeline' ? 'Some observations are out of order. Check the times in the notebook.'
      : definition.puzzle === 'evidence-board' ? progress.investigation?.board.feedback?.[0] ?? 'Review the supporting facts.'
        : 'Some choices need review. Discuss the options and try again.',
  })
  return { ...checked, progress }
}

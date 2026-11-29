import type { ResidentId } from '../game/events'
import type { Location } from '../game/locations'
import type { Point } from '../state/saveGame'
import type { Difficulty } from './timer'

export interface DiscoveryRequirements {
  evidence?: readonly string[]
  story?: readonly string[]
}

export interface EvidenceSource {
  id: string
  name: string
  description: string
  location: Location
  objective: string
  category: 'object' | 'record' | 'statement'
  relevance: 'relevant' | 'unrelated' | 'unverified'
  timelineEvent?: string
  related?: readonly string[]
}

export interface EvidenceDefinition extends EvidenceSource {
  at: Point
  radius: number
  prompt: string
  inspection: string
  image?: string
  requires?: DiscoveryRequirements
}

export interface WitnessStatement extends EvidenceSource {
  kind: 'observation' | 'second-hand' | 'interpretation' | 'accusation'
  requires?: DiscoveryRequirements
}

export interface WitnessDefinition {
  id: ResidentId
  name: string
  greeting: string
  questions: readonly { id: string; text: string; answers: readonly WitnessStatement[] }[]
}

export interface TimelineCard {
  id: string
  title: string
  hint: string
}

export type EvidenceLink = readonly [string, string]
export type Verdict = 'supported' | 'unsupported'

export interface InvestigationDefinition {
  evidence: readonly EvidenceDefinition[]
  witnesses: readonly WitnessDefinition[]
  milestones: readonly ({
    objective: string
    event: string
  } & ({ sources: readonly string[] } | { puzzle: 'timeline' | 'board' }))[]
  midStory: {
    cutscene: string
    location: Location
    after: readonly string[]
    completedBy: string
    records?: readonly { witness: ResidentId; question: string }[]
  }
  timeline: {
    cards: readonly TimelineCard[]
    acceptedOrders: readonly (readonly string[])[]
    modes: Readonly<Record<Difficulty, { order: readonly string[]; hints: number | null }>>
  }
  board: {
    requiredEvidence: readonly string[]
    requiredLinks: readonly EvidenceLink[]
    optionalLinks?: readonly EvidenceLink[]
    claims: readonly { id: string; text: string; verdict: Verdict; feedback: string }[]
    finding: string
  }
  notes: readonly { question: string; requires?: DiscoveryRequirements; resolvedBy?: DiscoveryRequirements }[]
  hints: readonly { text: string; untilFound: string }[]
}

export interface BoardDraft {
  evidence: readonly string[]
  links: readonly EvidenceLink[]
  verdicts: Readonly<Partial<Record<string, Verdict>>>
}

export interface InvestigationState {
  difficulty: Difficulty
  discovered: readonly string[]
  interviews: readonly { witness: ResidentId; question: string; statement: string }[]
  timeline: {
    order: readonly string[]
    solved: boolean
    attempts: number
    firstAttempt?: { order: readonly string[]; correct: boolean }
    hintsUsed: number
  }
  board: {
    draft: BoardDraft
    solved: boolean
    attempts: number
    firstAttempt?: { draft: BoardDraft; correct: boolean }
    feedback?: readonly string[]
  }
}

export type InvestigationAction =
  | { type: 'discover'; evidence: string; location: Location }
  | { type: 'interview'; witness: ResidentId; question: string; location: Location }
  | { type: 'timeline-swap'; from: string; to: string }
  | { type: 'timeline-submit' }
  | { type: 'timeline-hint' }
  | { type: 'board-select'; evidence: string }
  | { type: 'board-link'; pair: EvidenceLink }
  | { type: 'board-verdict'; claim: string; verdict: Verdict }
  | { type: 'board-submit' }

export function newInvestigationState(definition: InvestigationDefinition, difficulty: Difficulty): InvestigationState {
  return { difficulty, discovered: [], interviews: [],
    timeline: { order: [...definition.timeline.modes[difficulty].order], solved: false, attempts: 0, hintsUsed: 0 },
    board: { draft: { evidence: [], links: [], verdicts: {} }, solved: false, attempts: 0 },
  }
}

export function sourceDefinitions(definition: InvestigationDefinition): readonly EvidenceSource[] {
  return [...definition.evidence, ...definition.witnesses.flatMap(witness => witness.questions.flatMap(question => question.answers))]
}

export function meetsDiscoveryRequirements(rule: DiscoveryRequirements | undefined, state: InvestigationState, story: readonly string[]) {
  return !rule?.evidence?.some(id => !state.discovered.includes(id)) && !rule?.story?.some(id => !story.includes(id))
}

export function witnessAnswer(question: WitnessDefinition['questions'][number], state: InvestigationState, story: readonly string[]) {
  return question.answers.find(answer => meetsDiscoveryRequirements(answer.requires, state, story))
}

export function milestoneProgress(milestone: InvestigationDefinition['milestones'][number], state: InvestigationState) {
  return 'sources' in milestone ? {
    current: milestone.sources.filter(id => state.discovered.includes(id)).length, total: milestone.sources.length,
  } : { current: Number(state[milestone.puzzle].solved), total: 1 }
}

export function timelineMatches(definition: InvestigationDefinition, order: readonly string[]) {
  return definition.timeline.acceptedOrders.some(expected =>
    order.length === expected.length && expected.every((id, index) => order[index] === id))
}

export function discoveredTimeline(definition: InvestigationDefinition, state: InvestigationState) {
  const sources = sourceDefinitions(definition)
  const eventIds = new Set(state.discovered.map(id => sources.find(source => source.id === id)?.timelineEvent))
  return [...eventIds].flatMap(id => {
    const card = definition.timeline.cards.find(entry => entry.id === id)
    return card ? [card] : []
  })
}

export function timelineHint(definition: InvestigationDefinition, order: readonly string[]) {
  const ranked = definition.timeline.acceptedOrders.map(expected =>
    ({ order: expected, matches: expected.filter((id, index) => order[index] === id).length }))
  const closest = ranked.sort((first, second) => second.matches - first.matches)[0]?.order
  const index = closest?.findIndex((id, position) => order[position] !== id) ?? -1
  const card = definition.timeline.cards.find(entry => entry.id === closest?.[index])
  return card && { position: index + 1, card }
}

function sameLink(first: EvidenceLink, second: EvidenceLink) {
  return (first[0] === second[0] && first[1] === second[1]) || (first[0] === second[1] && first[1] === second[0])
}

export function boardFeedback(definition: InvestigationDefinition, draft: BoardDraft, discovered: readonly string[]) {
  const sources = sourceDefinitions(definition)
  const rules = definition.board
  const feedback: string[] = []
  if (rules.requiredEvidence.some(id => !draft.evidence.includes(id))) {
    feedback.push('Include the records and observations that together establish what is missing.')
  }
  if (draft.evidence.some(id => !discovered.includes(id) || sources.find(source => source.id === id)?.relevance !== 'relevant')) {
    feedback.push('Review the selected sources. A record from another location or an unverified claim may not support this finding.')
  }
  if (rules.requiredLinks.some(pair => !draft.links.some(link => sameLink(pair, link)))) {
    feedback.push('Link the observation to a record that corroborates it. Check Related observations in your notebook.')
  }
  if (draft.links.some(link => !link.every(id => draft.evidence.includes(id)) ||
    ![...rules.requiredLinks, ...(rules.optionalLinks ?? [])].some(pair => sameLink(pair, link)))) {
    feedback.push('A link needs a shared fact, such as the same item or the same check. Remove links whose sources do not corroborate each other.')
  }
  for (const claim of rules.claims) {
    const verdict = draft.verdicts[claim.id]
    if (!verdict) feedback.push(`Sort “${claim.text}” before reviewing the board.`)
    else if (verdict !== claim.verdict) feedback.push(claim.feedback)
  }
  return feedback
}

export function advanceInvestigation(definition: InvestigationDefinition, state: InvestigationState,
  story: readonly string[], action: InvestigationAction): InvestigationState {
  if (action.type === 'discover') {
    const entry = definition.evidence.find(item => item.id === action.evidence && item.location === action.location)
    if (!entry || state.discovered.includes(entry.id) || !meetsDiscoveryRequirements(entry.requires, state, story)) return state
    return { ...state, discovered: [...state.discovered, entry.id] }
  }
  if (action.type === 'interview') {
    const witness = definition.witnesses.find(entry => entry.id === action.witness)
    const question = witness?.questions.find(entry => entry.id === action.question)
    const answer = question && witnessAnswer(question, state, story)
    if (!answer || answer.location !== action.location || state.discovered.includes(answer.id)) return state
    return { ...state, discovered: [...state.discovered, answer.id],
      interviews: [...state.interviews, { witness: action.witness, question: action.question, statement: answer.id }],
    }
  }
  const { timeline, board } = state
  if (action.type.startsWith('timeline-') && (!story.includes(definition.midStory.completedBy) || timeline.solved ||
    discoveredTimeline(definition, state).length !== definition.timeline.cards.length)) return state
  if (action.type.startsWith('board-') && (!timeline.solved || board.solved)) return state

  switch (action.type) {
    case 'timeline-swap': {
      const from = timeline.order.indexOf(action.from)
      const to = timeline.order.indexOf(action.to)
      if (from < 0 || to < 0 || from === to) return state
      const order = [...timeline.order]
      order[from] = action.to
      order[to] = action.from
      return { ...state, timeline: { ...timeline, order } }
    }
    case 'timeline-submit': {
      const correct = timelineMatches(definition, timeline.order)
      return { ...state, timeline: { ...timeline, solved: correct, attempts: timeline.attempts + 1,
        firstAttempt: timeline.firstAttempt ?? { order: timeline.order, correct } } }
    }
    case 'timeline-hint': {
      const limit = definition.timeline.modes[state.difficulty].hints
      if ((limit !== null && timeline.hintsUsed >= limit) || !timelineHint(definition, timeline.order)) return state
      return { ...state, timeline: { ...timeline, hintsUsed: timeline.hintsUsed + 1 } }
    }
    case 'board-select': {
      const id = action.evidence
      if (!state.discovered.includes(id)) return state
      const draft = board.draft.evidence.includes(id)
        ? { ...board.draft, evidence: board.draft.evidence.filter(source => source !== id),
          links: board.draft.links.filter(link => !link.includes(id)) }
        : { ...board.draft, evidence: [...board.draft.evidence, id] }
      return { ...state, board: { ...board, draft } }
    }
    case 'board-link': {
      const [first, second] = action.pair
      if (first === second || !action.pair.every(id => board.draft.evidence.includes(id))) return state
      const pair: EvidenceLink = first < second ? [first, second] : [second, first]
      const links = board.draft.links.some(link => sameLink(link, pair))
        ? board.draft.links.filter(link => !sameLink(link, pair)) : [...board.draft.links, pair]
      return { ...state, board: { ...board, draft: { ...board.draft, links } } }
    }
    case 'board-verdict':
      if (!definition.board.claims.some(claim => claim.id === action.claim) || board.draft.verdicts[action.claim] === action.verdict) return state
      return { ...state, board: { ...board, draft: { ...board.draft,
        verdicts: { ...board.draft.verdicts, [action.claim]: action.verdict } } } }
    case 'board-submit': {
      const feedback = boardFeedback(definition, board.draft, state.discovered)
      const correct = feedback.length === 0
      return { ...state, board: { ...board, solved: correct, feedback, attempts: board.attempts + 1,
        firstAttempt: board.firstAttempt ?? { draft: board.draft, correct } } }
    }
  }
}

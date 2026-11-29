import type { ResidentId } from '../game/events'
import type { ShieldCompetency } from '../state/shield'

export const competencyNames: Record<ShieldCompetency, string> = {
  S: 'Spot the Risk', H: 'Hold Before Acting', I: 'Identify the Influence',
  E: 'Evaluate Consequences', L: 'Lead the Right Choice', D: 'Defend Your Community',
}

export interface ChapterShieldTask {
  id: string
  prompt: string
  detail?: string
  choices: readonly { id: string; text: string }[]
  correct: string
  feedback: string
  source?: string
  optional?: boolean
  bank?: string
  chain?: string
}

export interface ChapterChallenge {
  id: string
  competency: ShieldCompetency
  kind: 'sort' | 'encounter' | 'interview' | 'ripple' | 'conversation' | 'report'
  title: string
  intro: string
  encounter?: { resident: ResidentId; speaker: string; instruction: string }
  after?: { objectives?: readonly string[]; story?: readonly string[]; evidence?: readonly string[] }
  tasks: readonly ChapterShieldTask[]
  chains?: readonly { id: string; text: string }[]
  filedReport?: { channel: string; followUp: string }
  minimumCorrect: number
  observationRule?: { observedIds: readonly string[]; factChoices: readonly string[]; minimumObserved: number; maxFalseAlarms: number }
  completeEvent: string
  retryLimit: number | null
  feedback: { met: string; practice: string; story?: string }
}

export interface ChapterShieldDefinition {
  challenges: readonly ChapterChallenge[]
  midStoryAfter?: readonly string[]
  boardAfter?: readonly string[]
}

export type ChapterAnswers = Readonly<Record<string, string>>
export interface ChapterAttempt {
  number: number
  answers: ChapterAnswers
  correct: number
  total: number
  passed: boolean
}

export interface IndividualChallengeRecord {
  first: ChapterAttempt
  retries: readonly ChapterAttempt[]
}

export type ChapterAssessmentState = Readonly<Partial<Record<string, IndividualChallengeRecord>>>
export type ChallengeContext = { completed: readonly string[]; story: readonly string[]; evidence: readonly string[] }

export function challengeAvailable(challenge: ChapterChallenge, context: ChallengeContext) {
  return !challenge.after?.objectives?.some(id => !context.completed.includes(id)) &&
    !challenge.after?.story?.some(id => !context.story.includes(id)) &&
    !challenge.after?.evidence?.some(id => !context.evidence.includes(id))
}

export function challengeTasks(challenge: ChapterChallenge, evidence: readonly string[]) {
  return challenge.tasks.filter(task => !task.optional || (task.source && evidence.includes(task.source)))
}

export function gradeChapterAttempt(challenge: ChapterChallenge, evidence: readonly string[], answers: ChapterAnswers, number: number): ChapterAttempt | undefined {
  const tasks = challengeTasks(challenge, evidence)
  if (Object.keys(answers).length !== tasks.length) return
  const used = new Map<string, Set<string>>()
  for (const task of tasks) {
    const answer = answers[task.id]
    if (!task.choices.some(choice => choice.id === answer)) return
    if (task.bank) {
      const bank = used.get(task.bank) ?? new Set<string>()
      if (bank.has(answer)) return
      bank.add(answer)
      used.set(task.bank, bank)
    }
  }
  const correct = tasks.filter(task => answers[task.id] === task.correct).length
  const rule = challenge.observationRule
  const observations = rule ? tasks.filter(task => rule.observedIds.includes(task.id) && answers[task.id] === task.correct).length : 0
  const falseAlarms = rule ? tasks.filter(task => !rule.factChoices.includes(task.correct) && rule.factChoices.includes(answers[task.id])).length : 0
  const passed = correct >= challenge.minimumCorrect &&
    (!rule || (observations >= rule.minimumObserved && falseAlarms <= rule.maxFalseAlarms))
  return { number, answers: Object.fromEntries(tasks.map(task => [task.id, answers[task.id]])), correct, total: tasks.length, passed }
}

export function canRetry(challenge: ChapterChallenge, record: IndividualChallengeRecord) {
  return challenge.retryLimit === null || record.retries.length < challenge.retryLimit
}

export function recordChapterAttempt(challenge: ChapterChallenge, context: ChallengeContext, record: IndividualChallengeRecord | undefined,
  answers: ChapterAnswers, number: number): IndividualChallengeRecord | undefined {
  if (!challengeAvailable(challenge, context) || number !== (record ? record.retries.length + 2 : 1) ||
    (record && !canRetry(challenge, record))) return
  const attempt = gradeChapterAttempt(challenge, context.evidence, answers, number)
  if (!attempt) return
  return record ? { first: record.first, retries: [...record.retries, attempt] } : { first: attempt, retries: [] }
}

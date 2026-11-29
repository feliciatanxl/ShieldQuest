import type { ChapterAssessmentState, ChapterAttempt, ChapterShieldDefinition, IndividualChallengeRecord } from './shield'

type HistoryEntry = { run: string; assessments: ChapterAssessmentState }
type StorageAccess = { getItem(key: string): string | null; setItem(key: string, value: string): void; key(index: number): string | null; length: number }
const prefix = (chapter: string) => `shieldquest.chapter-assessments.v1:${chapter}:`

export function saveChapterAssessments(chapter: string, run: string, assessments: ChapterAssessmentState, storage?: StorageAccess) {
  if (!Object.keys(assessments).length) return true
  try {
    (storage ?? localStorage).setItem(prefix(chapter) + run, JSON.stringify(assessments))
    return true
  } catch {
    return false
  }
}

function isAttempt(value: unknown, number: number): value is ChapterAttempt {
  if (!value || typeof value !== 'object') return false
  const { answers, passed, correct, total, number: stored } = value as Partial<ChapterAttempt>
  return stored === number && typeof passed === 'boolean' && typeof correct === 'number' && typeof total === 'number' &&
    Number.isInteger(correct) && Number.isInteger(total) && correct >= 0 && total > 0 && correct <= total &&
    !!answers && typeof answers === 'object' && !Array.isArray(answers) &&
    Object.keys(answers).length === total && Object.values(answers).every(answer => typeof answer === 'string')
}

function readRecord(value: unknown): IndividualChallengeRecord | undefined {
  if (!value || typeof value !== 'object') return
  const { first, retries } = value as Partial<IndividualChallengeRecord>
  if (isAttempt(first, 1) && Array.isArray(retries) && retries.every((attempt, index) => isAttempt(attempt, index + 2))) {
    return { first, retries }
  }
}

export function readChapterAssessments(chapter: string, definition: ChapterShieldDefinition, storage?: StorageAccess) {
  const rows: HistoryEntry[] = []
  try {
    const store = storage ?? localStorage
    const start = prefix(chapter)
    for (let index = 0; index < store.length; index++) {
      const key = store.key(index)
      if (!key?.startsWith(start)) continue
      try {
        const value: unknown = JSON.parse(store.getItem(key) ?? 'null')
        if (!value || typeof value !== 'object') continue
        const assessments = Object.fromEntries(definition.challenges.flatMap(challenge => {
          const record = readRecord((value as Record<string, unknown>)[challenge.id])
          return record ? [[challenge.id, record]] : []
        }))
        if (Object.keys(assessments).length) rows.push({ run: key.slice(start.length), assessments })
      } catch { /* An unreadable run does not hide other records. */ }
    }
  } catch { /* Storage may be unavailable. */ }
  return rows
}

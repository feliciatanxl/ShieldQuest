export type ChapterMode = 'solo' | 'online' | 'classroom'
export type ChapterAccess = {
  id: string
  release: 'released' | 'coming-soon'
  prerequisites: readonly string[]
  modes: readonly ChapterMode[]
}

export function chapterAvailability(chapter: ChapterAccess, mode: ChapterMode, completed: ReadonlySet<string>) {
  if (chapter.release === 'coming-soon') return 'coming-soon'
  if (!chapter.modes.includes(mode)) return 'unsupported'
  if (completed.has(chapter.id)) return 'completed'
  if (mode !== 'classroom' && chapter.prerequisites.some(id => !completed.has(id))) return 'locked'
  return 'available'
}

export function mayPlayChapter(chapter: ChapterAccess, mode: ChapterMode, completed: ReadonlySet<string>) {
  const state = chapterAvailability(chapter, mode, completed)
  return state === 'available' || state === 'completed'
}

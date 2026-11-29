import type { ChapterDefinition } from './definition'
import { minimartMystery } from './minimartMystery'
import type { ChapterAccess } from './availability'

export const chapters: readonly ChapterDefinition[] = [minimartMystery]
export const chapterCatalogue: readonly (ChapterAccess & { number: number; title: string })[] = [
  ...chapters, { id: 'chapter-02', number: 2, title: 'Chapter 2', release: 'coming-soon',
    prerequisites: ['minimart-mystery'], modes: ['solo', 'online', 'classroom'] },
]

export function findChapter(id: string) {
  return chapters.find(chapter => chapter.id === id && chapter.release === 'released')
}

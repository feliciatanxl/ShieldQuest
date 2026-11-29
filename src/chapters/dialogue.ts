import type { ResidentId } from '../game/events'

export interface ChapterConversation {
  id: string
  resident: ResidentId
  speaker: string
  lines: readonly string[]
  requires?: {
    story?: readonly string[]
    beforeStory?: readonly string[]
    objectives?: readonly string[]
    conversations?: readonly string[]
    evidence?: readonly string[]
  }
}

export interface DialogueContext {
  story: readonly string[]
  completed: readonly string[]
  conversations: readonly string[]
  evidence: readonly string[]
}

export function chapterConversation(conversations: readonly ChapterConversation[], resident: ResidentId, context: DialogueContext) {
  return conversations.find(entry => {
    if (entry.resident !== resident) return false
    const rule = entry.requires
    return !rule || (
      !rule.story?.some(id => !context.story.includes(id)) &&
      !rule.beforeStory?.some(id => context.story.includes(id)) &&
      !rule.objectives?.some(id => !context.completed.includes(id)) &&
      !rule.conversations?.some(id => !context.conversations.includes(id)) &&
      !rule.evidence?.some(id => !context.evidence.includes(id))
    )
  })
}

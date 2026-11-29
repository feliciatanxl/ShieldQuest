import type { RoomView, ServerEvent } from './protocol'
import type { PrivateChapterEntry } from './chapterContract'

export function nextRoom(previous: RoomView | null, event: ServerEvent, authoritativeReply: boolean) {
  if (event.type === 'ERROR' || event.type === 'CHAPTER_MOTION' || event.type === 'CLASSROOM_RESPONSE' ||
    event.type === 'CONTROLLED_ASSESSMENT' || event.type === 'GUARDIAN_PROGRESSION') return previous
  const { room } = event
  if (!room) return authoritativeReply ? null : previous
  if (room.id !== event.roomId || room.version !== event.stateVersion || !Array.isArray(room.players)) return previous
  if (room.chapter && (room.status !== 'IN_GAME' || room.chapter.chapterId !== room.chapterId ||
    room.chapter.version !== room.version)) return previous
  if (!previous || previous.id !== room.id) return authoritativeReply ? room : previous
  if (room.version === previous.version && room.chapter && previous.chapter &&
    room.chapter.clock.serverNowMs > previous.chapter.clock.serverNowMs) {
    return { ...previous, chapter: { ...previous.chapter, clock: room.chapter.clock } }
  }
  return room.version > previous.version ? room : previous
}

export function nextChapterEntry(previous: PrivateChapterEntry | undefined, event: ServerEvent, room: RoomView | null,
  playerId: string | undefined, solicited: boolean) {
  const runId = room?.chapter?.runId
  if (!room || !runId || !playerId || !room.players.some(player => player.id === playerId)) return
  if (solicited && 'chapterSelf' in event && event.roomId === room.id) {
    const entry = event.chapterSelf
    if (entry?.runId === runId && entry.playerId === playerId) return entry
  }
  return previous?.runId === runId && previous.playerId === playerId ? previous : undefined
}

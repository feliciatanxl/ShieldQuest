import type { ChapterSession } from './chapterSession'
import type { Member, Room } from './model'

export const defaultChapterRecoveryMs = 60_000

export function chapterRecoverySetting(value: string | undefined) {
  if (value === undefined) return defaultChapterRecoveryMs
  const seconds = Number(value)
  if (!/^\d+$/.test(value) || !Number.isInteger(seconds) || seconds < 15 || seconds > 300) {
    throw new Error('Chapter recovery must be between 15 and 300 whole seconds.')
  }
  return seconds * 1000
}

export function recoveryUntil(chapter: ChapterSession, member: Member) {
  const reload = chapter.seats?.[member.id]?.reloadUntil
  const offline = member.offlineAt
  if (offline === undefined) return reload
  const deadline = offline + (chapter.recoveryMs ?? defaultChapterRecoveryMs)
  return reload === undefined ? deadline : Math.min(reload, deadline)
}

export function retainsChapterRole(chapter: ChapterSession, member: Member, now: number) {
  const deadline = recoveryUntil(chapter, member)
  return member.rolesReleasedAt === undefined && (deadline === undefined || deadline > now)
}

// Callers authenticate and authorize the operator before applying this transition.
export function releaseUnavailableRoles(room: Room, target: Member, actorId: string, now: number): Room {
  if (!room.chapter || target.offlineAt === undefined || target.rolesReleasedAt !== undefined) return room
  const releases = room.chapter.roleReleases ?? []
  return { ...room, version: room.version + 1,
    members: room.members.map(member => member.id === target.id ? { ...member, rolesReleasedAt: now } : member),
    chapter: { ...room.chapter, roleReleases: [...releases.slice(-31), { at: now, actorId, participantId: target.id }] },
  }
}

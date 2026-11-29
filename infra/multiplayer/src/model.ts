import type { Profile, RoomView } from '../../../src/multiplayer/protocol'
import { findChapter } from '../../../src/chapters/registry'
import { publicChapter, readyOn, type ChapterSession } from './chapterSession'
import { advanceChapterStory, type StoryFixture } from './chapterStory'
import { reconcileCooperation } from './cooperation'
import type { WorldPlayer } from '../../../src/multiplayer/movement'
import { defaultChapterRecoveryMs, recoveryUntil, retainsChapterRole } from './recovery'
import type { Classroom, ClassroomCode, ClassroomGate, FacilitatorGrant } from './classroomModel'
import type { Difficulty } from '../../../src/chapters/timer'
import type { AssessmentRecord, ReportRow } from './assessmentRecords'
import type { ProfileItem, PurchaseItem, RewardItem } from './progression'

export const staleMs = 45_000
export const graceMs = 60_000
export const idleMs = 30 * 60_000
export const maxRoomMs = 2 * 60 * 60_000
export const sessionMs = 3 * 60 * 60_000
export const ttl = (ms: number) => Math.ceil(ms / 1000)

export type Member = Profile & {
  id: string
  sessionId: string
  guardianId?: string
  connectionId: string
  role: 'host' | 'guest'
  lastSeen: number
  offlineAt?: number
  rolesReleasedAt?: number
  ready: boolean
}

type RecordBase = { pk: string; rev: number; ttl: number }
export type Room = RecordBase & {
  kind: 'room'
  id: string
  code: string
  hostId: string
  status: RoomView['status']
  version: number
  createdAt: number
  expiresAt: number
  members: Member[]
  chapterId?: string
  chapterRevision?: number
  chapter?: ChapterSession
  classroom?: { id: string; team: number; teamSize: number; difficulty: Difficulty; expiresAt: number; results?: true }
  departed?: { id: string; name: string; expiredAt: number; rolesReleased: boolean }[]
}
export type Binding = RecordBase & {
  kind: 'binding'
  sessionId: string
  connectedAt: number
  lastActivity: number
}
export type RoomRef = { code: string; id: string }
export type Receipt = { id: string; signature: string }
export type Session = RecordBase & {
  kind: 'session'
  id: string
  playerId: string
  connectionId: string
  tokenHash: string
  expiresAt: number
  room?: RoomRef
  classroomId?: string
  guardianId?: string
  recent: Receipt[]
}

export type Motion = RecordBase & { kind: 'motion'; player: WorldPlayer; connectionId: string; sequence: number;
  acceptedAt: number; budget: number }
export type Entity = Room | Binding | Session | Motion | Classroom | ClassroomCode | ClassroomGate | FacilitatorGrant | AssessmentRecord |
  ProfileItem | RewardItem | PurchaseItem
export type Mutation = { pk: string; before?: Entity; after?: Entity; check?: true }
export interface Store {
  get(pk: string): Promise<Entity | undefined>
  getOperationalRoom?(pk: string, detail?: boolean): Promise<Room | undefined>
  getReportRows?(keys: string[]): Promise<ReportRow[]>
  commit(mutations: Mutation[]): Promise<boolean>
  allow(key: string, now: number, limit: number): Promise<boolean>
}

export const roomKey = (code: string) => 'R#' + code
export const sessionKey = (id: string) => 'S#' + id
export const connectionKey = (id: string) => 'C#' + id
export const motionKey = (run: string, player: string) => `M#${run}#${player}`
export const replace = (before: Entity | undefined, after: Entity): Mutation => ({
  pk: after.pk, before, after: { ...after, rev: (before?.rev ?? 0) + 1 },
})
export const verify = (before: Entity): Mutation => ({ pk: before.pk, before, check: true })
export const connected = (member: Member, now: number) => member.offlineAt === undefined && now < member.lastSeen + staleMs
export const reference = (room: Room): RoomRef => ({ id: room.id, code: room.code })

export function makeRoom(id: string, code: string, host: Member, now: number, chapterId?: string): Room {
  return {
    pk: roomKey(code), kind: 'room', rev: 0, ttl: ttl(now + idleMs) + 600,
    id, code, hostId: host.id, status: 'WAITING', version: 1,
    createdAt: now, expiresAt: now + idleMs, members: [host],
    ...(chapterId !== undefined && { chapterId }),
  }
}

export function closeRoom(room: Room, now: number): Room {
  return { ...room, status: 'CLOSED', version: room.version + 1, expiresAt: now,
    ttl: room.classroom ? Math.max(room.ttl, ttl(now) + 600) : ttl(now) + 600 }
}

export function reconcile(room: Room, now: number, fixture?: StoryFixture): Room {
  if (room.status === 'CLOSED') return room
  if (now >= room.expiresAt) return closeRoom(room, now)
  let members = room.members.flatMap(member => {
    const offlineAt = member.offlineAt ?? member.lastSeen + staleMs
    if (!(room.classroom && room.status === 'WAITING') &&
      now >= offlineAt + (room.chapter ? room.chapter.recoveryMs ?? defaultChapterRecoveryMs : graceMs)) return []
    if (now >= offlineAt && member.offlineAt === undefined) return [{ ...member, offlineAt, ready: false }]
    return [member]
  })
  const chapter = room.chapter
  if (chapter && room.status === 'IN_GAME') {
    if (chapter.status === 'loading' && now >= chapter.loadDeadline) {
      // Prior scene acknowledgements survive a short interruption while the player reloads.
      members = members.filter(member => chapter.seats[member.id]?.readyConnection && retainsChapterRole(chapter, member, now))
    }
    if (!members.length) return closeRoom(room.classroom ? { ...retireClassroomSeats(room, members, now), members } : room, now)
  } else if (!members.some(member => member.id === room.hostId) ||
    (room.status !== 'WAITING' && members.length < 2)) return closeRoom(room, now)
  let updated = members.length === room.members.length && members.every((member, index) => member === room.members[index])
    ? room : { ...retireClassroomSeats(room, members, now), members, version: room.version + 1 }
  if (room.classroom && room.status === 'WAITING' && !members.some(member => member.id === room.hostId && connected(member, now))) {
    const host = members.find(member => connected(member, now))
    if (host) {
      updated = { ...updated, hostId: host.id, version: updated.version + 1,
        members: members.map(member => ({ ...member, role: member.id === host.id ? 'host' : 'guest' })) }
    }
  }
  return stageChapter(updated, now, fixture)
}

export function retireClassroomSeats(room: Room, remaining: Member[], now: number) {
  if (!room.classroom || remaining.length === room.members.length) return room
  return { ...room, departed: [...(room.departed ?? []), ...room.members.filter(member => !remaining.some(seat => seat.id === member.id))
    .map(member => ({ id: member.id, name: member.name, expiredAt: now, rolesReleased: member.rolesReleasedAt !== undefined }))] }
}

export function stageChapter(room: Room, now: number, fixture?: StoryFixture): Room {
  const chapter = room.chapter
  const definition = room.chapterId && findChapter(room.chapterId)
  if (!chapter || !definition || room.status !== 'IN_GAME') return room
  if (room.members.length && !room.members.some(member => member.id === room.hostId)) {
    // Preserve join order, preferring a connected seat. Authority and assessment ownership stay server-side.
    const host = room.members.find(member => connected(member, now)) ?? room.members[0]
    room = { ...room, hostId: host.id, version: room.version + 1,
      members: room.members.map(member => ({ ...member, role: member.id === host.id ? 'host' : 'guest' })) }
  }
  const story = advanceChapterStory(definition, chapter, room.members, now, fixture)
  const team = reconcileCooperation(definition, story, room.members, now)
  const next = team === story ? story : advanceChapterStory(definition, team, room.members, now, fixture)
  return next === chapter ? room : { ...room, version: room.version + 1, chapter: next }
}

export function touchMember(room: Room, member: Member, connectionId: string, now: number): Room {
  const reconnected = member.offlineAt !== undefined || member.connectionId !== connectionId
  const expiresAt = Math.min(room.createdAt + maxRoomMs, now + idleMs, room.classroom?.expiresAt ?? Infinity)
  const { offlineAt: _offlineAt, rolesReleasedAt: _rolesReleasedAt, ...online } = member
  return {
    ...room, expiresAt, ttl: ttl(expiresAt) + 600, version: room.version + Number(reconnected),
    members: room.members.map(candidate => candidate.id === member.id
      ? { ...online, connectionId, lastSeen: now, ready: reconnected ? false : member.ready } : candidate),
  }
}

export function mayStart(room: Room, playerId: string, now: number) {
  const { minPlayers, maxPlayers } = roomPlayerLimits(room)
  const members = startingMembers(room, now)
  return room.status === 'WAITING' && room.hostId === playerId &&
    members.length >= minPlayers && members.length <= maxPlayers &&
    members.every(member => connected(member, now) && member.ready)
}

export function startingMembers(room: Room, now: number) {
  return room.classroom ? room.members.filter(member => now < (member.offlineAt ?? member.lastSeen + staleMs) + graceMs) : room.members
}

export function roomPlayerLimits(room: Room) {
  const chapter = room.chapterId === undefined ? undefined : findChapter(room.chapterId)
  if (room.classroom && chapter) return { minPlayers: chapter.multiplayer.minPlayers, maxPlayers: room.classroom.teamSize }
  return chapter?.multiplayer ?? { minPlayers: 2, maxPlayers: 2 }
}

export function roomView(room: Room, now: number): RoomView {
  return {
    id: room.id, code: room.code, status: room.status, version: room.version, expiresAt: room.expiresAt,
    ...(room.chapterId !== undefined && { chapterId: room.chapterId }),
    ...(room.classroom && { classroom: { team: room.classroom.team, teamSize: room.classroom.teamSize, difficulty: room.classroom.difficulty,
      ...(room.classroom.results && { assessments: true as const }) } }),
    ...(room.status === 'IN_GAME' && room.chapterId && room.chapter && {
      chapter: publicChapter(room.chapter, room.chapterId, room.version, room.members, member => connected(member, now), now),
    }),
    players: room.members.map(member => {
      const { id, role, name, avatar, ready } = member
      const online = room.status !== 'CLOSED' && connected(member, now)
      const recovery = room.chapter ? recoveryUntil(room.chapter, member)
        : room.classroom && !online ? (member.offlineAt ?? member.lastSeen + staleMs) + graceMs : undefined
      return { id, role, name, avatar, connected: online, ready: online && ready,
        ...(recovery !== undefined && { recoveryUntil: recovery }),
        ...(room.chapter && member.rolesReleasedAt !== undefined && { rolesReleased: true }),
      }
    }),
  }
}

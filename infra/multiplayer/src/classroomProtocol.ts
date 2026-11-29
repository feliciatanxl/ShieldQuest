import { findChapter } from '../../../src/chapters/registry'
import { classroomIdPattern, classroomSecretPattern, type ClassroomConfig, type FacilitatorIntent } from '../../../src/multiplayer/classroom'
import { readProfile, record, type Profile } from '../../../src/multiplayer/protocol'

export type ClassroomRequest = { requestId: string } & (
  | { type: 'CLASSROOM_OPTIONS' }
  | { type: 'CLASSROOM_JOIN'; proof: string; team: number; avatar: Profile['avatar'] }
  | (FacilitatorIntent & { secret: string })
)

const within = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

function configFrom(input: unknown): ClassroomConfig | undefined {
  if (!record(input) || Object.keys(input).length !== 7) return
  const { name, chapterId, difficulty, participantLimit, teamLimit, teamSize, admissionMinutes } = input
  const chapter = typeof chapterId === 'string' ? findChapter(chapterId) : undefined
  if (!chapter?.modes.includes('classroom') || typeof name !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _'-]{0,47}$/u.test(name.trim()) ||
    (difficulty !== 'relaxed' && difficulty !== 'normal' && difficulty !== 'challenge') ||
    !within(teamLimit, 1, 30) || !within(teamSize, chapter.multiplayer.minPlayers, chapter.multiplayer.maxPlayers) ||
    !within(participantLimit, 2, Math.min(120, teamSize * teamLimit)) || !within(admissionMinutes, 1, 90)) return
  return { name: name.trim().normalize('NFC'), chapterId: chapter.id, difficulty, participantLimit, teamLimit, teamSize, admissionMinutes }
}

export function parseClassroomRequest(value: Record<string, unknown>): ClassroomRequest | undefined {
  const { v, type, requestId, secret, classroomId, roomId, participantId, action, proof, team } = value
  if (v !== 1 || typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(requestId)) return
  const length = Object.keys(value).length
  if (type === 'CLASSROOM_OPTIONS') return length === 3 ? { type, requestId } : undefined
  if (type === 'CLASSROOM_JOIN') {
    const profile = readProfile({ name: 'Student', avatar: value.avatar })
    if (length === 6 && profile && within(team, 1, 30) && typeof proof === 'string' && classroomSecretPattern.test(proof)) {
      return { type, requestId, proof, team, avatar: profile.avatar }
    }
    return
  }
  if (typeof secret !== 'string' || !classroomSecretPattern.test(secret)) return
  const base = { requestId, secret }
  if (type === 'FACILITATOR_LIST') return length === 4 ? { ...base, type } : undefined
  if (type === 'FACILITATOR_CREATE') {
    const config = configFrom(value.config)
    return length === 5 && config ? { ...base, type, config } : undefined
  }
  if (typeof classroomId !== 'string' || !classroomIdPattern.test(classroomId)) return
  const scoped = { ...base, classroomId }
  if (type === 'FACILITATOR_CLASSROOM') return length === 5 ? { ...scoped, type } : undefined
  if (type === 'FACILITATOR_ASSESSMENTS') return length === 5 ? { ...scoped, type } : undefined
  if (type === 'FACILITATOR_EXPORT') {
    const { kind, offset } = value
    if (length === 7 && (kind === 'individual' || kind === 'team') && within(offset, 0, 120)) return { ...scoped, type, kind, offset }
    return
  }
  if (type === 'FACILITATOR_LIFECYCLE') return length === 6 && (action === 'open' || action === 'close' || action === 'end')
    ? { ...scoped, type, action } : undefined
  if (typeof roomId !== 'string' || !classroomIdPattern.test(roomId)) return
  if (type === 'FACILITATOR_TEAM' || type === 'FACILITATOR_CLOSE_TEAM') return length === 6 ? { ...scoped, type, roomId } : undefined
  if (type === 'FACILITATOR_RELEASE' && length === 7 && typeof participantId === 'string' && classroomIdPattern.test(participantId)) {
    return { ...scoped, type, roomId, participantId }
  }
}

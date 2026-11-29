import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { ClassroomConfig, ClassroomRef, ClassroomStatus } from '../../../src/multiplayer/classroom'
import type { RoomRef } from './model'

type RecordBase = { pk: string; rev: number; ttl: number }
export type Classroom = RecordBase & ClassroomConfig & {
  kind: 'classroom'
  id: string
  code: string
  contentRevision: number
  ownerId: string
  createdAt: number
  expiresAt: number
  admissionUntil?: number
  started?: boolean
  endedAt?: number
  teams: Record<number, RoomRef>
  participants: number
  results?: true
  completedTeamNumbers?: number[]
}
export type ClassroomCode = RecordBase & { kind: 'classroom-code'; classroomId: string }
export type ClassroomGate = RecordBase & {
  kind: 'classroom-gate'
  classroomId: string
  sessionId: string
  expiresAt: number
  purpose: 'join' | 'resume' | 'used'
}
export type FacilitatorGrant = RecordBase & {
  kind: 'facilitator'
  id: string
  expiresAt: number
  revokedAt?: number
  classrooms: ClassroomRef[]
  creationReceipts: Record<string, { signature: string; id: string }>
}

export const digest = (secret: string) => createHash('sha256').update(secret).digest('hex')
export const classroomKey = (id: string) => 'CL#' + id
export const classroomCodeKey = (code: string) => 'CC#' + code
export const classroomGateKey = (connectionId: string) => 'CG#' + connectionId
export const facilitatorKey = (secret: string) => 'F#' + digest(secret)
export const classroomSessionId = (classroomId: string, proof: string) => digest('seat:' + classroomId + ':' + proof)
export const classroomLifetimeMs = 120 * 60_000

export function resultRetentionDays(value: string | undefined) {
  const days = value === undefined ? 30 : Number(value)
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('Set assessment retention to 1–365 whole days.')
  return days
}

export function issueFacilitator(expiresAt: number, classrooms: ClassroomRef[] = [], secret = randomBytes(32).toString('base64url')) {
  const grant: FacilitatorGrant = { kind: 'facilitator', id: randomUUID(), pk: facilitatorKey(secret), rev: 1,
    expiresAt, ttl: Math.ceil(expiresAt / 1000), classrooms, creationReceipts: {} }
  return { secret, grant }
}

export function classroomStatus(classroom: Classroom, now: number): ClassroomStatus {
  if (now >= classroom.expiresAt) return 'expired'
  if (classroom.endedAt !== undefined) return 'completed'
  if ((classroom.admissionUntil ?? 0) > now) return classroom.started ? 'active' : 'admission-open'
  return classroom.admissionUntil === undefined ? 'draft' : 'admission-closed'
}

export function classroomAdmissionOpen(classroom: Classroom, now: number) {
  const status = classroomStatus(classroom, now)
  return status === 'active' || status === 'admission-open'
}

export function classroomRateSettings(value: string | undefined) {
  const defaults = { publicIp: 20, classroomProbeIp: 240, classroomIp: 180, classroomTotal: 480, global: 1800, participant: 12 }
  if (value === undefined) return defaults
  const overrides: unknown = JSON.parse(value)
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('Invalid classroom rate settings.')
  for (const [key, limit] of Object.entries(overrides)) {
    if (!Object.hasOwn(defaults, key) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100_000) throw new Error('Invalid classroom rate setting.')
    defaults[key as keyof typeof defaults] = limit
  }
  return defaults
}

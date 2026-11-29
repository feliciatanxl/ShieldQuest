import { categories, categoryKeys, type Avatar } from '../state/avatar'
import { findChapter } from '../chapters/registry'
import type { ChapterEntryIntent, ChapterSessionView, ChapterStoryIntent, PrivateChapterEntry } from './chapterContract'
import type { Difficulty } from '../chapters/timer'
import type { CooperationIntent, TeamBoardEdit } from './cooperation'
import { isFacing, isWorldLocation, type MovementIntent, type WorldSnapshot, type WorldUpdate } from './movement'
import type { ClassroomEvent } from './classroom'
import { competencies, type AssessmentIntent, type AssessmentReceipt } from './assessment'
import type { ShieldCompetency } from '../state/shield'
import type { ProgressionReceipt } from '../chapters/rewards'
import { equipmentSlots, type EquipmentSlot } from '../chapters/cosmetics'

export const protocolVersion = 1
export const codeAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
export const roomCodePattern = new RegExp(`^[${codeAlphabet}]{6}$`)
export const heartbeatMs = 15_000

export type Profile = { name: string; avatar: Avatar }
export type RoomPlayer = Profile & { id: string; role: 'host' | 'guest'; connected: boolean; ready: boolean;
  recoveryUntil?: number; rolesReleased?: boolean }
export type RoomView = {
  id: string
  code: string
  status: 'WAITING' | 'STARTING' | 'IN_GAME' | 'CLOSED'
  version: number
  expiresAt: number
  players: RoomPlayer[]
  chapterId?: string
  chapter?: ChapterSessionView
  classroom?: { team: number; teamSize: number; difficulty: Difficulty; assessments?: true }
}

export type SessionCredential = { sessionId: string; resumeToken: string }
export type Intent =
  | AssessmentIntent
  | ChapterEntryIntent
  | ChapterStoryIntent
  | CooperationIntent
  | MovementIntent
  | { type: 'HELLO'; guardianSecret?: string }
  | { type: 'GET_PROGRESSION'; runId?: string }
  | { type: 'BUY_COSMETIC'; itemId: string }
  | { type: 'EQUIP_COSMETIC'; slot?: EquipmentSlot; itemId?: string }
  | { type: 'RESUME'; credential: SessionCredential }
  | { type: 'CREATE_ROOM'; profile: Profile }
  | { type: 'JOIN_ROOM'; code: string; profile: Profile }
  | { type: 'CREATE_CHAPTER_ROOM'; chapterId: string; profile: Profile }
  | { type: 'JOIN_CHAPTER_ROOM'; chapterId: string; code: string; profile: Profile }
  | { type: 'SET_READY'; ready: boolean }
  | { type: 'START_GAME'; difficulty?: Difficulty }
  | { type: 'LEAVE_ROOM' }
  | { type: 'HEARTBEAT' }

export type Request = Intent & { v: 1; requestId: string }
export type RoomEvent = 'ROOM_CREATED' | 'PLAYER_JOINED' | 'PLAYER_LEFT' | 'PLAYER_READY_CHANGED' |
  'PLAYER_CONNECTION_CHANGED' | 'ROOM_UPDATED' | 'GAME_STARTED' | 'ROOM_CLOSED'
type EventHeader = { v: 1; requestId?: string; roomId: string | null; stateVersion: number }
export type ServerEvent = EventHeader & (
  | { type: RoomEvent; room: RoomView | null; chapterSelf?: PrivateChapterEntry; world?: WorldSnapshot }
  | { type: 'CHAPTER_MOTION'; room?: never; update: WorldUpdate }
  | { type: 'SESSION'; playerId: string; credential?: SessionCredential; room: RoomView | null; recoveryExpired?: true }
  | { type: 'CLASSROOM_RESPONSE'; result: ClassroomEvent; room?: never }
  | { type: 'CONTROLLED_ASSESSMENT'; assessment: AssessmentReceipt; room?: never }
  | { type: 'GUARDIAN_PROGRESSION'; progression: ProgressionReceipt; room?: never }
  | { type: 'ERROR'; code: string; message: string }
)

// Reserved shapes for the next phase. These are neither sent nor persisted by the lobby.
export type SharedCaseState = {
  evidenceNotebook: string[]
  completedPuzzles: string[]
  unlockedDoors: string[]
  safeUnlocked: boolean
  escapeCompleted: boolean
}
export type CasePlayerState = {
  playerId: string
  physicalItems: string[]
  keys: string[]
  position: { x: number; y: number }
  appearance: Avatar
}

const stringId = /^[a-zA-Z0-9_-]{16,64}$/
const contentId = /^[a-z0-9-]{1,64}$/
const componentId = /^[a-z][a-z0-9:-]{0,79}$/
const component = (value: unknown): value is string => typeof value === 'string' && componentId.test(value)
const positiveInteger = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/
export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function readProfile(value: unknown): Profile | null {
  if (!record(value) || typeof value.name !== 'string' || value.name.length > 48 || !record(value.avatar)) return null
  const name = value.name.normalize('NFC').trim().replace(/ {2,}/g, ' ')
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _'-]{0,23}$/u.test(name)) return null
  const incoming = value.avatar
  const avatar = {} as Avatar
  for (const key of categoryKeys) {
    const index = incoming[key]
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= categories[key].options.length) return null
    avatar[key] = index
  }
  return { name, avatar }
}

function parseBoardEdit(value: unknown): TeamBoardEdit | undefined {
  if (!record(value) || Object.keys(value).length !== 3) return
  if (value.type === 'select' && component(value.evidence) && typeof value.selected === 'boolean') {
    return { type: value.type, evidence: value.evidence, selected: value.selected }
  }
  if (value.type === 'link' && Array.isArray(value.pair) && value.pair.length === 2 &&
    component(value.pair[0]) && component(value.pair[1]) && value.pair[0] !== value.pair[1] && typeof value.selected === 'boolean') {
    return { type: value.type, pair: [value.pair[0], value.pair[1]], selected: value.selected }
  }
  if (value.type === 'verdict' && component(value.claim) && (value.verdict === 'supported' || value.verdict === 'unsupported')) {
    return { type: value.type, claim: value.claim, verdict: value.verdict }
  }
}

export function parseRequest(value: unknown): Request | null {
  if (!record(value) || value.v !== protocolVersion || typeof value.requestId !== 'string' || !stringId.test(value.requestId)) return null
  const header = { v: protocolVersion, requestId: value.requestId } as const
  switch (value.type) {
    case 'GET_CONTROLLED_ASSESSMENT': case 'SUBMIT_CONTROLLED_ASSESSMENT': {
      const { type, runId, revision, responses } = value
      const competency = value.competency as ShieldCompetency | undefined
      if (typeof runId !== 'string' || !stringId.test(runId) || competency !== undefined && !competencies.includes(competency)) return null
      if (type === 'GET_CONTROLLED_ASSESSMENT') {
        return Object.keys(value).length === (competency === undefined ? 4 : 5) ? { ...header, type, runId, competency } : null
      }
      if (Object.keys(value).length !== 7 || !competency || !positiveInteger(revision) || !record(responses)) return null
      const entries = Object.entries(responses)
      if (!entries.length || entries.length > 10) return null
      const parsed: Record<string, string> = {}
      for (const [id, answer] of entries) {
        if (!component(id) || !component(answer)) return null
        parsed[id] = answer
      }
      return { ...header, type, runId, competency, revision, responses: parsed }
    }
    case 'HELLO': {
      const secret = value.guardianSecret
      return (secret === undefined || typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret))
        ? { ...header, type: 'HELLO', ...(secret && { guardianSecret: secret }) } : null
    }
    case 'GET_PROGRESSION': {
      const runId = value.runId
      return Object.keys(value).length === (runId === undefined ? 3 : 4) &&
        (runId === undefined || typeof runId === 'string' && stringId.test(runId))
        ? { ...header, type: 'GET_PROGRESSION', ...(runId && { runId }) } : null
    }
    case 'BUY_COSMETIC':
      return Object.keys(value).length === 4 && typeof value.itemId === 'string' && contentId.test(value.itemId)
        ? { ...header, type: value.type, itemId: value.itemId } : null
    case 'EQUIP_COSMETIC': {
      const slot = value.slot as EquipmentSlot | undefined
      const itemId = value.itemId
      return Object.keys(value).length === 3 + Number(slot !== undefined) + Number(itemId !== undefined) &&
        (slot === undefined || equipmentSlots.includes(slot)) &&
        (itemId === undefined || slot !== undefined && typeof itemId === 'string' && contentId.test(itemId))
        ? { ...header, type: value.type, ...(slot && { slot }), ...(itemId && { itemId }) } : null
    }
    case 'LEAVE_ROOM': case 'HEARTBEAT':
      return { ...header, type: value.type }
    case 'START_GAME': {
      const { difficulty } = value
      return Object.keys(value).length === (difficulty === undefined ? 3 : 4) &&
        (difficulty === undefined || difficulty === 'relaxed' || difficulty === 'normal' || difficulty === 'challenge')
        ? { ...header, type: value.type, ...(difficulty && { difficulty }) } : null
    }
    case 'SET_READY':
      return typeof value.ready === 'boolean' ? { ...header, type: value.type, ready: value.ready } : null
    case 'CHAPTER_MOVE': {
      const { runId, sequence, location, x, y, facing, moving, door } = value
      const keys = Object.keys(value)
      if (keys.length !== (door === undefined ? 10 : 11) || typeof runId !== 'string' || !stringId.test(runId) ||
        typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 1 ||
        !isWorldLocation(location) || typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' ||
        !Number.isFinite(y) || !isFacing(facing) || typeof moving !== 'boolean' ||
        (door !== undefined && door !== 'enter' && door !== 'exit')) return null
      return { ...header, type: value.type, runId, sequence, location, x, y, facing, moving, ...(door && { door }) }
    }
    case 'GET_CHAPTER_ENTRY': case 'GET_CHAPTER_PRIVATE': case 'CHAPTER_SCENE_READY': {
      if (typeof value.runId !== 'string' || !stringId.test(value.runId)) return null
      const { runId } = value
      if (value.type === 'GET_CHAPTER_PRIVATE') {
        const { challengeId } = value
        if (challengeId !== undefined) return Object.keys(value).length === 5 && component(challengeId)
          ? { ...header, type: value.type, runId, challengeId } : null
      }
      if (value.type !== 'CHAPTER_SCENE_READY') {
        return Object.keys(value).length === 4 ? { ...header, type: value.type, runId } : null
      }
      const { contentRevision, expectedVersion, location, viewed } = value
      if (Object.keys(value).length !== (viewed === undefined ? 7 : 8) ||
        (viewed !== undefined && (!Array.isArray(viewed) || viewed.length > 8 ||
          viewed.some(item => typeof item !== 'string' || !/^[a-z0-9-]{1,64}:[0-9]{1,6}$/.test(item)))) ||
        typeof contentRevision !== 'number' || !Number.isSafeInteger(contentRevision) ||
        contentRevision < 1 || typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 ||
        (location !== 'Minimart' && location !== 'Neighbourhood' && location !== 'House')) return null
      return { ...header, type: value.type, runId, contentRevision, expectedVersion, location, ...(viewed && { viewed }) }
    }
    case 'TEAM_START_ENCOUNTER': case 'TEAM_RECOVER_ROLES': case 'TEAM_SHARE_CLUE': case 'TEAM_CHALLENGE_PLACE':
    case 'TEAM_CHALLENGE_REVIEW': case 'TEAM_BOARD_EDIT': case 'INDIVIDUAL_ASSESSMENT_SUBMIT': {
      const { runId, challengeId, type, expectedVersion } = value
      if (typeof runId !== 'string' || !stringId.test(runId) || !component(challengeId)) return null
      const size = Object.keys(value).length
      const base = { ...header, runId, challengeId }
      if (type === 'TEAM_START_ENCOUNTER' || type === 'TEAM_RECOVER_ROLES') return size === 5 ? { ...base, type } : null
      if (type === 'TEAM_SHARE_CLUE') return size === 6 && component(value.clueId) ? { ...base, type, clueId: value.clueId } : null
      if (type === 'INDIVIDUAL_ASSESSMENT_SUBMIT') {
        const { revision, attempt, responses } = value
        if (size !== 8 || !positiveInteger(revision) || !positiveInteger(attempt) || !record(responses)) return null
        const entries = Object.entries(responses)
        if (entries.length < 1 || entries.length > 20) return null
        const answers: Record<string, string> = {}
        for (const [id, answer] of entries) {
          if (!component(id) || !component(answer)) return null
          answers[id] = answer
        }
        return { ...base, type, revision, attempt, responses: answers }
      }
      if (!positiveInteger(expectedVersion)) return null
      if (type === 'TEAM_CHALLENGE_REVIEW') return size === 6 ? { ...base, type, expectedVersion } : null
      if (type === 'TEAM_BOARD_EDIT') {
        const edit = parseBoardEdit(value.edit)
        return size === 7 && edit ? { ...base, type, expectedVersion, edit } : null
      }
      const { slotId, cardId, expectedCardId, expectedSourceSlot } = value
      return size === 10 && component(slotId) && component(cardId) &&
        (expectedCardId === null || component(expectedCardId)) && (expectedSourceSlot === null || component(expectedSourceSlot))
        ? { ...base, type, expectedVersion, slotId, cardId, expectedCardId, expectedSourceSlot } : null
    }
    case 'CHAPTER_RELEASE_ROLES': {
      const { runId, participantId } = value
      return Object.keys(value).length === 5 && typeof runId === 'string' && stringId.test(runId) &&
        typeof participantId === 'string' && stringId.test(participantId)
        ? { ...header, type: value.type, runId, participantId } : null
    }
    case 'CUTSCENE_READY': case 'CUTSCENE_SKIP_VOTE': case 'CHAPTER_DISCOVER': case 'CHAPTER_INTERVIEW': {
      const { runId, playbackId, actionIndex, agree, evidence, witness, question } = value
      if (typeof runId !== 'string' || !stringId.test(runId)) return null
      const size = Object.keys(value).length
      if (value.type === 'CHAPTER_DISCOVER') return size === 5 && typeof evidence === 'string' && contentId.test(evidence)
        ? { ...header, type: value.type, runId, evidence } : null
      if (value.type === 'CHAPTER_INTERVIEW') return size === 6 && typeof witness === 'string' && contentId.test(witness) &&
        typeof question === 'string' && contentId.test(question) ? { ...header, type: value.type, runId, witness, question } : null
      if (size !== 6 || typeof playbackId !== 'string' || !stringId.test(playbackId)) return null
      if (value.type === 'CUTSCENE_READY') return typeof actionIndex === 'number' && Number.isSafeInteger(actionIndex) && actionIndex >= 0
        ? { ...header, type: value.type, runId, playbackId, actionIndex } : null
      return typeof agree === 'boolean' ? { ...header, type: value.type, runId, playbackId, agree } : null
    }
    case 'CREATE_ROOM': case 'JOIN_ROOM': {
      const profile = readProfile(value.profile)
      if (!profile) return null
      if (value.type === 'CREATE_ROOM') return { ...header, type: value.type, profile }
      return typeof value.code === 'string' && roomCodePattern.test(value.code)
        ? { ...header, type: value.type, profile, code: value.code } : null
    }
    case 'CREATE_CHAPTER_ROOM': case 'JOIN_CHAPTER_ROOM': {
      const profile = readProfile(value.profile)
      const chapter = typeof value.chapterId === 'string' ? findChapter(value.chapterId) : undefined
      if (!profile || !chapter) return null
      const chapterId = chapter.id
      if (value.type === 'CREATE_CHAPTER_ROOM') return { ...header, type: value.type, profile, chapterId }
      return typeof value.code === 'string' && roomCodePattern.test(value.code)
        ? { ...header, type: value.type, profile, chapterId, code: value.code } : null
    }
    case 'RESUME': {
      const credential = value.credential
      if (!record(credential) || typeof credential.sessionId !== 'string' || !stringId.test(credential.sessionId) ||
          typeof credential.resumeToken !== 'string' || !tokenPattern.test(credential.resumeToken)) return null
      return { ...header, type: value.type, credential: { sessionId: credential.sessionId, resumeToken: credential.resumeToken } }
    }
    default: return null
  }
}

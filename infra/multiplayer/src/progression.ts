import { findChapter } from '../../../src/chapters/registry'
import { calculateReward, completionRewardKey, newProgression, type CosmeticSpend, type ProgressionProfile,
  type ProgressionReceipt, type RewardTransaction } from '../../../src/chapters/rewards'
import { resultWrites } from './assessmentRecords'
import { digest } from './classroomModel'
import { replace, ttl, verify, type Mutation, type Room, type Session, type Store } from './model'
import { cosmeticEquipment, cosmeticPurchase, purchaseKey } from '../../../src/chapters/cosmetics'
import type { Request } from '../../../src/multiplayer/protocol'

type ProgressionItem = { pk: string; rev: number; ttl?: number }
export type ProfileItem = ProgressionItem & { kind: 'guardian-profile'; profile: ProgressionProfile }
export type RewardItem = ProgressionItem & { kind: 'guardian-reward'; reward: RewardTransaction }
export type PurchaseItem = ProgressionItem & { kind: 'guardian-purchase'; purchase: CosmeticSpend }

export const guardianIdFromSecret = (secret: string) => digest('guardian-device:' + secret)
const profileKey = (id: string) => 'GP#' + id
const rewardKey = (id: string, runId: string) => `GR#${id}#${completionRewardKey(runId)}`

function identity(sessionId: string, guardianId?: string, classroomId?: string) {
  return classroomId ? digest(`guardian-classroom:${classroomId}:${sessionId}`)
    : guardianId ?? digest('guardian-session:' + sessionId)
}

export async function privateProgression(store: Store, session: Session, now: number, runId?: string): Promise<ProgressionReceipt> {
  const id = identity(session.id, session.guardianId, session.classroomId)
  const [profile, reward] = await Promise.all([store.get(profileKey(id)), runId ? store.get(rewardKey(id, runId)) : undefined])
  return {
    profile: profile?.kind === 'guardian-profile' ? profile.profile : newProgression(id, session.classroomId ? 'classroom' : 'online', now),
    ...(runId && { runId }), ...(reward?.kind === 'guardian-reward' && { reward: reward.reward }),
  }
}

type CosmeticResult = { result: ProgressionReceipt; retry?: never; code?: never; message?: never } |
  { retry: true; result?: never; code?: never; message?: never } |
  { code: string; message: string; retry?: never; result?: never }

export async function cosmeticRequest(store: Store, session: Session, request: Extract<Request, { type: 'BUY_COSMETIC' | 'EQUIP_COSMETIC' }>,
  now: number): Promise<CosmeticResult> {
  if (session.classroomId || session.room) return { code: 'SHOP_UNAVAILABLE', message: 'Use the shop from the neighbourhood.' }
  const id = identity(session.id, session.guardianId)
  const key = profileKey(id)
  const transactionKey = `GR#${id}#${purchaseKey(request.requestId)}`
  const [item, receipt] = await Promise.all([store.get(key), request.type === 'BUY_COSMETIC' ? store.get(transactionKey) : undefined])
  const profile = item?.kind === 'guardian-profile' ? item.profile : newProgression(id, 'online', now)
  if (request.type === 'BUY_COSMETIC') {
    if (receipt?.kind === 'guardian-purchase') return receipt.purchase.itemId === request.itemId
      ? { result: { profile, purchase: receipt.purchase } }
      : { code: 'REQUEST_REUSED', message: 'This purchase identifier belongs to another item.' }
    const result = cosmeticPurchase(profile, request.itemId, request.requestId, now)
    if ('error' in result) return { code: 'PURCHASE_REJECTED', message: result.error }
    const saved = await store.commit([verify(session),
      replace(item, { pk: key, rev: 0, kind: 'guardian-profile', profile: result.profile }),
      replace(undefined, { pk: transactionKey, rev: 0, kind: 'guardian-purchase', purchase: result.purchase })])
    return saved ? { result } : { retry: true }
  }
  const equipped = cosmeticEquipment(profile, request.slot, request.itemId)
  if (!equipped) return { code: 'EQUIPMENT_REJECTED', message: 'Equip an owned item in its matching slot.' }
  if (!await store.commit([verify(session), replace(item, { pk: key, rev: 0, kind: 'guardian-profile', profile: equipped })]))
    return { retry: true }
  return { result: { profile: equipped } }
}

export async function completionRewardWrites(store: Store, previous: Room, room: Room): Promise<Mutation[]> {
  const chapter = room.chapter
  const completion = chapter?.completion
  const definition = room.chapterId && findChapter(room.chapterId)
  if (!chapter || !completion || previous.chapter?.completion || !definition || !definition.rewards ||
    chapter.status !== 'completed' || chapter.progress?.phase !== 'completed' || !definition.ending ||
    !chapter.progress.story.includes(definition.ending.completionEvent) || !chapter.team?.report ||
    completion.mode !== 'cooperative' || completion.runId !== chapter.runId || completion.chapterId !== room.chapterId ||
    completion.contentRevision !== chapter.contentRevision) return []

  const contributors = new Set(Object.values(chapter.investigation.contributors).map(entry => entry.playerId))
  const ids = new Set(room.members.filter(member => {
    const seat = chapter.seats[member.id]
    return seat?.readyConnection && (contributors.has(member.id) || Object.keys(seat.teamAssessments ?? {}).length > 0)
  }).map(member => identity(member.sessionId, member.guardianId, room.classroom?.id)))
  const policy = definition.rewards
  const expiry = room.classroom ? ttl(room.classroom.expiresAt) : undefined
  return (await Promise.all([...ids].map(async id => {
    const key = profileKey(id)
    const transactionKey = rewardKey(id, completion.runId)
    const [existing, prior] = await Promise.all([store.get(key), store.get(transactionKey)])
    if (prior || (existing && existing.kind !== 'guardian-profile')) return []
    const profile = existing?.profile ?? newProgression(id, room.classroom ? 'classroom' : 'online', completion.completedAt)
    const grant = calculateReward(profile, completion, policy)
    if (!grant) return []
    return [
      replace(existing, { pk: key, kind: 'guardian-profile', rev: 0, ttl: expiry, profile: grant.profile }),
      replace(undefined, { pk: transactionKey, kind: 'guardian-reward', rev: 0, ttl: expiry, reward: grant.reward }),
    ]
  }))).flat()
}

export async function chapterResultWrites(store: Store, previous: Room, room: Room, now: number) {
  const [results, rewards] = await Promise.all([resultWrites(store, previous, room, now), completionRewardWrites(store, previous, room)])
  return [...results, ...rewards]
}

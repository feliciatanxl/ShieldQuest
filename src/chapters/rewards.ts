import type { ChapterCompletion } from './completion'
import type { CosmeticInventory } from './cosmetics'

export type RewardAmount = { xp: number; coins: number }
export type BonusKind = 'optional-evidence' | 'optional-objectives'
export type RewardPolicy = {
  revision: number
  first: RewardAmount
  replay: RewardAmount
  bonuses: Partial<Record<BonusKind, RewardAmount>>
}
export type ProgressionScope = 'solo' | 'online' | 'classroom'
export type ChapterProgress = { title: string; completions: number; bonuses: readonly BonusKind[] }
export type RewardTransaction = {
  id: string
  profileId: string
  runId: string
  chapterId: string
  chapterRevision: number
  policyRevision: number
  kind: 'chapter-completion'
  reason: 'first' | 'replay'
  base: RewardAmount
  bonuses: readonly { kind: BonusKind; amount: RewardAmount }[]
  earned: RewardAmount
  beforeXp: number
  balance: RewardAmount
  awardedAt: number
}
export type CosmeticSpend = { kind: 'cosmetic-purchase'; id: string; profileId: string; itemId: string; catalogueRevision: number; coins: number; purchasedAt: number }
export type ProgressionTransaction = RewardTransaction | CosmeticSpend
export type ProgressionProfile = {
  schema: 1
  id: string
  scope: ProgressionScope
  xp: number
  coins: number
  lifetimeCoins: number
  chapters: Readonly<Record<string, ChapterProgress>>
  recent: readonly RewardTransaction[]
  inventory?: CosmeticInventory
  createdAt: number
  updatedAt: number
}

export type ProgressionReceipt = { profile: ProgressionProfile; runId?: string; reward?: RewardTransaction; purchase?: CosmeticSpend }

export const guardianRanks = [
  [0, 'Guardian Recruit'], [250, 'Neighbourhood Scout'], [600, 'Community Helper'],
  [1050, 'Community Protector'], [1600, 'Shield Guardian'], [2250, 'Senior Guardian'], [3000, 'Guardian Champion'],
] as const

export function guardianLevel(xp: number) {
  const above = guardianRanks.findIndex(([threshold]) => xp < threshold)
  const index = above < 0 ? guardianRanks.length - 1 : Math.max(0, above - 1)
  const current = guardianRanks[index]
  const next = guardianRanks[index + 1]
  return { level: index + 1, rank: current[1], currentXp: Math.max(0, xp - current[0]),
    span: next ? next[0] - current[0] : null, nextXp: next?.[0] }
}

export function newProgression(id: string, scope: ProgressionScope, now: number, initialCoins = 0): ProgressionProfile {
  return { schema: 1, id, scope, xp: 0, coins: initialCoins, lifetimeCoins: 0, chapters: {}, recent: [], createdAt: now, updatedAt: now }
}

export const completionRewardKey = (runId: string) => `chapter-completion:${runId}`

export function calculateReward(profile: ProgressionProfile, completion: ChapterCompletion, policy: RewardPolicy) {
  if (completion.rewardHook.policyRevision !== policy.revision || completion.rewardHook.key !== completionRewardKey(completion.runId)) return
  const previous = profile.chapters[completion.chapterId]
  const reason = previous ? 'replay' : 'first'
  const base = policy[reason]
  const bonuses = [...new Set(completion.qualifiedBonuses)].flatMap(kind => {
    const amount = policy.bonuses[kind]
    return amount && !previous?.bonuses.includes(kind) ? [{ kind, amount }] : []
  })
  const earned = bonuses.reduce(({ xp, coins }, { amount }) => ({ xp: xp + amount.xp, coins: coins + amount.coins }), base)
  const balance = { xp: profile.xp + earned.xp, coins: profile.coins + earned.coins }
  const reward: RewardTransaction = {
    id: completion.rewardHook.key, profileId: profile.id, runId: completion.runId, chapterId: completion.chapterId,
    chapterRevision: completion.contentRevision, policyRevision: policy.revision, kind: 'chapter-completion',
    reason, base, bonuses, earned, beforeXp: profile.xp, balance, awardedAt: completion.completedAt,
  }
  const updated: ProgressionProfile = {
    ...profile, ...balance, lifetimeCoins: profile.lifetimeCoins + earned.coins, updatedAt: Math.max(profile.updatedAt, reward.awardedAt),
    chapters: { ...profile.chapters, [completion.chapterId]: { title: completion.title,
      completions: (previous?.completions ?? 0) + 1, bonuses: [...(previous?.bonuses ?? []), ...bonuses.map(entry => entry.kind)] } },
    recent: [reward, ...profile.recent.slice(0, 11)],
  }
  return { profile: updated, reward }
}

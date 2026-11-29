import { guardianLevel, type CosmeticSpend, type ProgressionProfile } from './rewards'
import type { Avatar } from '../state/avatar'

export const equipmentSlots = ['headwear', 'carry', 'top'] as const
export type EquipmentSlot = typeof equipmentSlots[number]
export type Equipment = Partial<Record<EquipmentSlot, string>>
export type Cosmetic = {
  id: string; name: string; description: string; slot: EquipmentSlot; price: number;
  release: 'released' | 'coming-soon'; swatch: string; minimumLevel?: number; chapterId?: string
}
export const cosmeticRevision = 1
export const cosmetics: readonly Cosmetic[] = [
  { id: 'neighbourhood-cap', name: 'Neighbourhood Cap', description: 'A sea-green cap with a warm gold brim.',
    slot: 'headwear', price: 40, release: 'released', swatch: '#28786d' },
  { id: 'trail-satchel', name: 'Trail Satchel', description: 'A plum canvas satchel with a brass catch.',
    slot: 'carry', price: 80, release: 'released', swatch: '#856392' },
  { id: 'guardian-jacket', name: 'Guardian Jacket', description: 'An indigo jacket with gold piping.',
    slot: 'top', price: 150, release: 'released', swatch: '#414e82' },
]
export const slotNames: Record<EquipmentSlot, string> = { headwear: 'Headwear', carry: 'Accessory', top: 'Top' }
export type CosmeticInventory = {
  schema: 1
  owned: Readonly<Record<string, { acquiredAt: number; transactionId: string }>>
  equipped: Equipment
}
export const emptyInventory: CosmeticInventory = { schema: 1, owned: {}, equipped: {} }
export const findCosmetic = (id: string) => cosmetics.find(item => item.id === id)
export const purchaseKey = (requestId: string) => 'cosmetic-purchase:' + requestId

export function cosmeticState(item: Cosmetic, profile: ProgressionProfile | undefined) {
  if (item.release !== 'released') return 'Coming soon'
  if (profile?.inventory?.equipped[item.slot] === item.id && Object.hasOwn(profile.inventory.owned, item.id)) return 'Equipped'
  if (profile?.inventory && Object.hasOwn(profile.inventory.owned, item.id)) return 'Owned'
  if (item.minimumLevel && guardianLevel(profile?.xp ?? 0).level < item.minimumLevel ||
    item.chapterId && !profile?.chapters[item.chapterId]?.completions) return 'Locked'
  if ((profile?.coins ?? 0) < item.price) return 'Insufficient coins'
  return 'Available'
}

type CosmeticPurchase = { error: string } |
  { purchase: CosmeticSpend; profile: ProgressionProfile & { inventory: CosmeticInventory } }

export function cosmeticPurchase(profile: ProgressionProfile, itemId: string, requestId: string, now: number): CosmeticPurchase {
  const item = findCosmetic(itemId)
  const status = item && cosmeticState(item, profile)
  if (!item || status !== 'Available') return { error: status || 'Item unavailable' }
  const inventory = profile.inventory ?? emptyInventory
  const purchase: CosmeticSpend = { kind: 'cosmetic-purchase', id: purchaseKey(requestId), profileId: profile.id,
    itemId, catalogueRevision: cosmeticRevision, coins: item.price, purchasedAt: now }
  const owned = { ...inventory.owned, [item.id]: { acquiredAt: now, transactionId: purchase.id } }
  return {
    purchase,
    profile: { ...profile, coins: profile.coins - item.price, updatedAt: Math.max(profile.updatedAt, now),
      inventory: { ...inventory, owned } },
  }
}

export function cosmeticEquipment(profile: ProgressionProfile, slot?: EquipmentSlot, itemId?: string) {
  const inventory = profile.inventory ?? emptyInventory
  const item = itemId && findCosmetic(itemId)
  if (itemId && (!item || item.release !== 'released' || item.slot !== slot || !Object.hasOwn(inventory.owned, itemId))) return
  const equipped = slot ? { ...inventory.equipped } : {}
  if (slot) {
    if (itemId) equipped[slot] = itemId
    else delete equipped[slot]
  }
  return { ...profile, inventory: { ...inventory, equipped } }
}

export function withEquipment(avatar: Avatar, profile?: ProgressionProfile): Avatar {
  const equipped: Equipment = {}
  for (const slot of equipmentSlots) {
    const id = profile?.inventory?.equipped[slot]
    const item = id && findCosmetic(id)
    if (item && item.release === 'released' && item.slot === slot && profile?.inventory && Object.hasOwn(profile.inventory.owned, item.id))
      equipped[slot] = item.id
  }
  const { cosmetics: _previous, ...base } = avatar
  return Object.keys(equipped).length ? { ...base, cosmetics: equipped } : base
}

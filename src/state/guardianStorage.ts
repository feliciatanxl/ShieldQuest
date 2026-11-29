import type { ChapterCompletion } from '../chapters/completion'
import { calculateReward, newProgression, type CosmeticSpend, type ProgressionProfile, type ProgressionReceipt, type RewardPolicy, type RewardTransaction } from '../chapters/rewards'
import { cosmeticEquipment, cosmeticPurchase, purchaseKey, type EquipmentSlot } from '../chapters/cosmetics'

const databaseName = 'shieldquest.guardian'
const onlineCache = (endpoint: string) => `shieldquest.guardian-profile.v1:${endpoint}`
type StoredAward = { completion: ChapterCompletion; reward: RewardTransaction }

function request<T>(operation: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result)
    operation.onerror = () => reject(operation.error)
  })
}

function openStorage() {
  const connection = indexedDB.open(databaseName, 1)
  connection.onupgradeneeded = () => {
    connection.result.createObjectStore('profile')
    connection.result.createObjectStore('awards')
    connection.result.createObjectStore('credentials')
  }
  return request(connection)
}

async function write<T>(stores: string[], operation: (transaction: IDBTransaction) => Promise<T>) {
  const database = await openStorage()
  try {
    const transaction = database.transaction(stores, 'readwrite')
    const committed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error ?? new Error('Guardian storage transaction cancelled.'))
    })
    void committed.catch(() => {})
    try {
      const value = await operation(transaction)
      await committed
      return value
    } catch (error) {
      if (!transaction.error) {
        try { transaction.abort() } catch { /* The transaction already closed. */ }
      }
      throw error
    }
  } finally {
    database.close()
  }
}

export async function soloProgression(initialCoins: number) {
  return write(['profile'], async transaction => {
    const store = transaction.objectStore('profile')
    const profile: ProgressionProfile | undefined = await request(store.get('solo'))
    if (profile) return profile
    const initial = newProgression(crypto.randomUUID(), 'solo', Date.now(), initialCoins)
    await request(store.add(initial, 'solo'))
    return initial
  })
}

export async function awardSoloCompletion(summary: ChapterCompletion, policy: RewardPolicy, initialCoins: number): Promise<ProgressionReceipt> {
  if (summary.mode !== 'solo') throw new Error('This is not a solo completion.')
  return write(['profile', 'awards'], async transaction => {
    const profiles = transaction.objectStore('profile')
    const awards = transaction.objectStore('awards')
    const stored: ProgressionProfile | undefined = await request(profiles.get('solo'))
    const profile = stored ?? newProgression(crypto.randomUUID(), 'solo', summary.completedAt, initialCoins)
    const existing: StoredAward | undefined = await request(awards.get(summary.rewardHook.key))
    if (existing) return { profile, runId: summary.runId, reward: existing.reward }
    const award = calculateReward(profile, summary, policy)
    if (!award) return { profile, runId: summary.runId }
    await request(profiles.put(award.profile, 'solo'))
    await request(awards.add({ completion: summary, reward: award.reward } satisfies StoredAward, award.reward.id))
    return { ...award, runId: summary.runId }
  })
}

export function buySoloCosmetic(itemId: string, requestId: string) {
  return write(['profile', 'awards'], async transaction => {
    const profiles = transaction.objectStore('profile')
    const awards = transaction.objectStore('awards')
    const profile: ProgressionProfile | undefined = await request(profiles.get('solo'))
    if (!profile) throw new Error('Guardian profile is unavailable.')
    const prior: CosmeticSpend | undefined = await request(awards.get(purchaseKey(requestId)))
    if (prior) {
      if (prior.itemId !== itemId) throw new Error('This purchase identifier belongs to another item.')
      return { purchase: prior, profile }
    }
    const result = cosmeticPurchase(profile, itemId, requestId, Date.now())
    if ('error' in result) throw new Error(result.error)
    await request(profiles.put(result.profile, 'solo'))
    await request(awards.add(result.purchase, result.purchase.id))
    return result
  })
}

export function equipSoloCosmetic(slot?: EquipmentSlot, itemId?: string) {
  return write(['profile'], async transaction => {
    const profiles = transaction.objectStore('profile')
    const profile: ProgressionProfile | undefined = await request(profiles.get('solo'))
    const equipped = profile && cosmeticEquipment(profile, slot, itemId)
    if (!equipped) throw new Error('Equip an owned item in its matching slot.')
    await request(profiles.put(equipped, 'solo'))
    return equipped
  })
}

export async function guardianSecret(endpoint: string) {
  const generate = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
  try {
    return await write(['credentials'], async transaction => {
      const store = transaction.objectStore('credentials')
      const secret: string | undefined = await request(store.get(endpoint))
      if (secret) return secret
      const generated = generate()
      await request(store.add(generated, endpoint))
      return generated
    })
  } catch {
    return generate()
  }
}

export function cacheOnlineProgression(endpoint: string, profile: ProgressionProfile) {
  if (profile.scope !== 'online') return
  try { localStorage.setItem(onlineCache(endpoint), JSON.stringify(profile)) } catch { /* The server retains the profile. */ }
}

export function readOnlineProgression(endpoint?: string): ProgressionProfile | undefined {
  if (!endpoint) return
  try {
    const profile: ProgressionProfile | null = JSON.parse(localStorage.getItem(onlineCache(endpoint)) ?? 'null')
    if (profile?.schema === 1 && profile.scope === 'online' && Number.isSafeInteger(profile.xp) && Number.isSafeInteger(profile.coins) &&
      profile.chapters && Array.isArray(profile.recent)) return profile
  } catch { /* The multiplayer lobby can retrieve the latest balance. */ }
}

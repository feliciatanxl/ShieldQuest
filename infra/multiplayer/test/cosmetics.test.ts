import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { chapterAvailability, mayPlayChapter, type ChapterAccess } from '../../../src/chapters/availability'
import { cosmeticEquipment, cosmeticPurchase, cosmetics, findCosmetic, withEquipment } from '../../../src/chapters/cosmetics'
import { chapterCatalogue, findChapter } from '../../../src/chapters/registry'
import { newProgression } from '../../../src/chapters/rewards'
import { drawAvatar, type AvatarPainter } from '../../../src/game/avatarArt'
import { parseRequest, readProfile, type Request } from '../../../src/multiplayer/protocol'
import { presets } from '../../../src/state/avatar'
import { parseClassroomRequest } from '../src/classroomProtocol'
import { MemoryStore } from '../src/memory'
import { replace, type Session } from '../src/model'
import { cosmeticRequest, privateProgression } from '../src/progression'

const cap = 'neighbourhood-cap'
const satchel = 'trail-satchel'
const jacket = 'guardian-jacket'
const safeAvatar = presets[0].avatar
const now = 900_000
const header = () => ({ requestId: randomUUID(), v: 1 } as const)

test('released chapters check prerequisites by mode and completions retain replay access', () => {
  const next: ChapterAccess = { id: 'test-chapter', release: 'released', prerequisites: ['minimart-mystery'],
    modes: ['solo', 'online', 'classroom'] }
  assert.equal(chapterAvailability(next, 'solo', new Set()), 'locked')
  assert.equal(mayPlayChapter(next, 'online', new Set()), false)
  assert.equal(chapterAvailability(next, 'classroom', new Set()), 'available')
  assert.equal(chapterAvailability(next, 'solo', new Set(['minimart-mystery'])), 'available')
  assert.equal(chapterAvailability(next, 'online', new Set([next.id])), 'completed')
  assert.equal(chapterAvailability({ ...next, modes: ['solo'] }, 'classroom', new Set()), 'unsupported')
  assert.equal(chapterAvailability(chapterCatalogue[1], 'solo', new Set(['minimart-mystery'])), 'coming-soon')
  assert.equal(findChapter(chapterCatalogue[1].id), undefined)
  assert.equal(parseRequest({ ...header(), type: 'CREATE_CHAPTER_ROOM', chapterId: 'chapter-02',
    profile: { name: 'Guardian', avatar: safeAvatar } }), null)
  assert.equal(parseClassroomRequest({ ...header(), type: 'FACILITATOR_CREATE', secret: 'a'.repeat(43),
    config: { name: 'Class', chapterId: 'chapter-02', difficulty: 'normal', participantLimit: 2, teamLimit: 1, teamSize: 2,
      admissionMinutes: 20 } }), undefined)
})

test('catalogue purchases migrate an existing wallet without changing XP or granting other items', () => {
  assert.equal(new Set(cosmetics.map(item => item.id)).size, cosmetics.length)
  assert(cosmetics.every(item => item.price > 0 && Number.isInteger(item.price)))
  const old = { ...newProgression('legacy', 'solo', now, 80), xp: 250 }
  assert.equal(old.inventory, undefined)
  const bought = cosmeticPurchase(old, cap, randomUUID(), now)
  assert('purchase' in bought)
  assert.equal(bought.profile.coins, 40)
  assert.equal(bought.profile.xp, 250)
  assert.deepEqual(Object.keys(bought.profile.inventory.owned), [cap])
  assert.deepEqual(cosmeticPurchase(bought.profile, cap, randomUUID(), now), { error: 'Owned' })
  assert.deepEqual(cosmeticPurchase(bought.profile, jacket, randomUUID(), now), { error: 'Insufficient coins' })
  assert.deepEqual(cosmeticPurchase(bought.profile, 'missing-cosmetic', randomUUID(), now), { error: 'Item unavailable' })
  assert.equal(cosmeticEquipment(bought.profile, 'top', cap), undefined)
  assert.equal(cosmeticEquipment(bought.profile, 'carry', satchel), undefined)
  const equipped = cosmeticEquipment(bought.profile, 'headwear', cap)!
  assert.deepEqual(withEquipment(safeAvatar, equipped).cosmetics, { headwear: cap })
  assert.deepEqual(withEquipment(safeAvatar, cosmeticEquipment(equipped)).cosmetics, undefined)
  assert.deepEqual(withEquipment(safeAvatar, { ...equipped, inventory: { ...equipped.inventory,
    equipped: { headwear: 'retired-item' } } }), safeAvatar)
  assert.equal(readProfile({ name: 'Guardian', avatar: { ...safeAvatar, cosmetics: { headwear: cap } } })?.avatar.cosmetics, undefined)
})

test('all catalogue items render through the existing avatar in four directions and all walk frames', () => {
  const colors = new Set<string>()
  const context: AvatarPainter = { fillStyle: '', strokeStyle: '', lineWidth: 1, clearRect() {}, save() {}, restore() {}, translate() {}, scale() {},
    strokeRect() {}, fillRect() { colors.add(String(this.fillStyle)) } }
  for (const facing of ['front', 'back', 'left', 'right'] as const) {
    for (const frame of [0, 1, 2, 3]) {
      colors.clear()
      drawAvatar(context, { ...safeAvatar, cosmetics: { headwear: cap, carry: satchel, top: jacket } }, facing, frame)
      assert(cosmetics.every(item => colors.has(item.swatch)))
    }
  }
})

test('concurrent purchases use one conditional wallet update and recover the original receipt', async () => {
  const store = new MemoryStore()
  const member: Session = { kind: 'session', pk: 'S#one', rev: 1, ttl: 10_000, id: 'one', playerId: 'one',
    tokenHash: 'test', connectionId: 'socket', expiresAt: now + 10000, recent: [], guardianId: 'owner' }
  const wallet = newProgression('owner', 'online', now, 160)
  assert(await store.commit([replace(undefined, member),
    replace(undefined, { kind: 'guardian-profile', pk: 'GP#owner', rev: 0, profile: wallet })]))
  const buy = (itemId: string) => ({ ...header(), type: 'BUY_COSMETIC', itemId } as const)
  const first = buy(jacket)
  const second = buy(cap)
  const responses = await Promise.all([cosmeticRequest(store, member, first, now), cosmeticRequest(store, member, second, now)])
  assert.equal(responses.filter(response => response.result).length, 1)
  assert.equal(responses.filter(response => response.retry).length, 1)
  const winner = responses[0].result ? first : second
  const loser = winner === first ? second : first
  const original = (await cosmeticRequest(store, member, winner, now + 1000)).result
  assert.equal(original?.purchase?.coins, findCosmetic(winner.itemId)?.price)
  assert.equal(original?.profile.coins, 160 - original!.purchase!.coins)
  assert.equal((await cosmeticRequest(store, member, loser, now)).message, 'Insufficient coins')
  assert.equal((await cosmeticRequest(store, member, { ...winner, itemId: loser.itemId }, now)).code, 'REQUEST_REUSED')
  const outsider = { ...member, id: 'other', guardianId: 'other' }
  assert.equal((await cosmeticRequest(store, outsider, winner, now)).message, 'Insufficient coins')
  const classroom = { ...member, classroomId: 'classroom' }
  assert.equal((await cosmeticRequest(store, classroom, winner, now)).code, 'SHOP_UNAVAILABLE')
  assert.equal((await privateProgression(store, classroom, now)).profile.inventory, undefined)
  assert.equal((await privateProgression(store, member, now)).profile.coins, original?.profile.coins)
})

test('purchase and equipment payloads accept a catalogue id and reject client prices and inventory claims', () => {
  const fields = { ...header(), type: 'BUY_COSMETIC', itemId: cap }
  assert.equal(parseRequest(fields)?.type, 'BUY_COSMETIC')
  assert.equal(parseRequest({ ...fields, price: 1 }), null)
  assert.equal(parseRequest({ ...fields, profileId: 'other' }), null)
  const equip: Request = { ...header(), type: 'EQUIP_COSMETIC', slot: 'headwear', itemId: cap }
  assert.deepEqual(parseRequest(equip), equip)
  assert.equal(parseRequest({ ...equip, slot: 'inventory' }), null)
  assert.equal(parseRequest({ ...equip, slot: undefined }), null)
})

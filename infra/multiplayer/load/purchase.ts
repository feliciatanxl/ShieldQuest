import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { presets } from '../../../src/state/avatar'
import { openLocalLobby } from '../src/localServer'
import { loadSettings } from './config'
import { playRoom } from './gameplay'
import { LoadStore, LoadTelemetry } from './telemetry'
import { noDelay, Wire } from './wire'

const origin = 'http://127.0.0.1:5180'
const telemetry = new LoadTelemetry()
const store = new LoadStore(telemetry)
const server = openLocalLobby({ store, port: 0, origins: new Set([origin]), handle: telemetry.handle,
  observe: (...args) => telemetry.track(...args) })
await once(server, 'listening')
const address = server.address()
assert(address && typeof address === 'object' && address.address === '127.0.0.1')
const connections: Wire[] = []
const device = randomBytes(32).toString('hex')
const open = async (guardianSecret = randomBytes(32).toString('hex')) => {
  const wire = new Wire(`ws://127.0.0.1:${address.port}`, origin, telemetry, noDelay)
  connections.push(wire)
  await wire.open()
  await wire.request({ type: 'HELLO', guardianSecret })
  return wire
}

try {
  const host = await open(device)
  const guest = await open()
  const chapterId = 'minimart-mystery'
  const created = await host.request({ type: 'CREATE_CHAPTER_ROOM', chapterId, profile: { name: 'Synthetic host', avatar: presets[0].avatar } })
  assert(created.type === 'ROOM_CREATED' && created.room)
  await guest.request({ type: 'JOIN_CHAPTER_ROOM', chapterId, code: created.room.code,
    profile: { name: 'Synthetic guest', avatar: presets[1].avatar } })
  const { runId } = await playRoom({ players: [host, guest], staff: host, staffSecret: '', classroomId: '', seed: 58104,
    verifyProgression: true }, loadSettings(['--scenario', 'A', '--players', '2', '--seconds', '0']))
  const [shopA, shopB] = await Promise.all([open(device), open(device)])
  const attempts = [
    { wire: shopA, itemId: 'neighbourhood-cap', price: 40, id: randomUUID() },
    { wire: shopB, itemId: 'trail-satchel', price: 80, id: randomUUID() },
  ]
  const results = await Promise.all(attempts.map(async ({ wire, itemId, id }) => {
    const sent = performance.now()
    const receipt = await wire.request({ type: 'BUY_COSMETIC', itemId }, { id, expected: ['PURCHASE_REJECTED'] })
    telemetry.observation('purchaseRoundTrip', performance.now() - sent)
    return receipt
  }))
  const won = results.findIndex(result => result.type === 'GUARDIAN_PROGRESSION')
  assert(won >= 0 && results.filter(result => result.type === 'GUARDIAN_PROGRESSION').length === 1)
  assert.equal(telemetry.operations.purchaseGrants, 1)
  const winner = attempts[won]
  const original = results[won]
  assert(original.type === 'GUARDIAN_PROGRESSION' && original.progression.purchase)
  await winner.wire.drop()
  // The client discards the first receipt and replays the original request on a new connection.
  const recovered = await open(device)
  const recoveryStart = performance.now()
  const repeated = await recovered.request({ type: 'BUY_COSMETIC', itemId: winner.itemId }, { id: winner.id })
  telemetry.observation('purchaseRecovered', performance.now() - recoveryStart)
  assert(repeated.type === 'GUARDIAN_PROGRESSION')
  assert.deepEqual(repeated.progression.purchase, original.progression.purchase)
  assert.equal(repeated.progression.profile.coins, 80 - winner.price)
  assert.equal(Object.keys(repeated.progression.profile.inventory?.owned ?? {}).length, 1)
  const earned = await recovered.request({ type: 'GET_PROGRESSION', runId })
  assert(earned.type === 'GUARDIAN_PROGRESSION' && earned.progression.reward?.earned.coins === 80)
  assert.equal(telemetry.operations.purchaseGrants, 1)
  console.log(JSON.stringify({ roomComplete: true, purchaseRecovered: true, committedPurchases: 1,
    price: winner.price, balance: repeated.progression.profile.coins, ...telemetry.finish() }))
} finally {
  await Promise.all(connections.map(wire => wire.drop()))
  await new Promise<void>(resolve => server.close(() => resolve()))
}

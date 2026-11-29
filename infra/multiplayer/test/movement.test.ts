import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { SHOP_DOOR, SHOP_SPAWN } from '../../../src/game/locations'
import { minimartMystery } from '../../../src/chapters/minimartMystery'
import { MotionBuffer } from '../../../src/multiplayer/interpolation'
import type { MovementIntent, WorldPlayer } from '../../../src/multiplayer/movement'
import { parseRequest, type Intent, type ServerEvent } from '../../../src/multiplayer/protocol'
import { presets } from '../../../src/state/avatar'
import { applyMovement, initialWorldPlayer } from '../src/chapterMovement'
import { createChapterSession } from '../src/chapterSession'
import { MemoryStore } from '../src/memory'
import { makeRoom, motionKey, roomKey, type Member, type Motion } from '../src/model'
import { LobbyService } from '../src/service'
import { travelDistance, walkable } from '../src/worldGeometry'

const profile = (name: string) => ({ name, avatar: presets[0].avatar })
const chapterId = minimartMystery.id
const member: Member = { ...profile('Alice'), id: 'alice', sessionId: 'session', connectionId: 'connection',
  role: 'host', ready: true, lastSeen: 1000 }
const fixture = {
  ...makeRoom('fixture-room', 'ABC234', member, 1000, chapterId), status: 'IN_GAME' as const,
  chapter: createChapterSession(minimartMystery, 'fixture-run-id-01', [member], 1000, 2),
}
const initial = initialWorldPlayer(fixture, member.id)!
function movement(pose: WorldPlayer, sequence: number, fields: Partial<MovementIntent> = {}): MovementIntent {
  return { type: 'CHAPTER_MOVE', runId: fixture.chapter.runId, sequence,
    x: pose.x, y: pose.y, location: pose.location, facing: pose.facing, moving: true, ...fields }
}
function accepted(result: Motion | string): Motion {
  assert.equal(typeof result, 'object')
  return result as Motion
}

test('validates bounds, wall sweeps, motion budget and per-connection rate and sequence', () => {
  const first = accepted(applyMovement(fixture, member.id, member.connectionId, undefined,
    movement(initial, 1, { x: initial.x - .3 }), 1100))
  assert.equal(first.player.order, 1)
  assert.equal(applyMovement(fixture, member.id, member.connectionId, first, movement(first.player, 1), 1200), 'STALE_MOVEMENT')
  assert.equal(applyMovement(fixture, member.id, member.connectionId, first, movement(first.player, 2), 1110), 'MOVEMENT_RATE')
  assert.equal(applyMovement(fixture, member.id, member.connectionId, first, movement(first.player, 2, { x: -1 }), 1200), 'INVALID_POSITION')
  assert.equal(applyMovement(fixture, member.id, member.connectionId, first, movement(first.player, 2, { location: 'Neighbourhood' }), 1200), 'SCENE_MISMATCH')
  assert.equal(applyMovement(fixture, member.id, member.connectionId, first, movement(first.player, 2, { x: 6.5, y: 3.35 }), 9000), 'MOVEMENT_SPEED')
  assert.equal(travelDistance('Minimart', { x: 8, y: 4.6 }, { x: 8, y: 6.1 }), Infinity)
  assert.equal(travelDistance('Minimart', { x: 7.2, y: 4.6 }, { x: 7.2, y: 6.1 }), 1.5)
  assert.equal(walkable('Neighbourhood', SHOP_DOOR), true)
  assert.equal(walkable('Neighbourhood', { x: -1, y: 0 }), false)
})

test('only matching nearby doors change the scene and the authority chooses the entrance spawn', () => {
  assert.equal(applyMovement(fixture, member.id, member.connectionId, undefined,
    movement(initial, 1, { door: 'exit' }), 1200), 'INVALID_DOOR')
  const pose: WorldPlayer = { ...initial, x: 8.48, y: 7.43 }
  const previous: Motion = { pk: 'motion', rev: 1, ttl: 1000, kind: 'motion', player: pose,
    connectionId: member.connectionId, sequence: 1, acceptedAt: 1000, budget: 1 }
  const outside = accepted(applyMovement(fixture, member.id, member.connectionId, previous, movement(pose, 2, { door: 'exit' }), 1200))
  assert.deepEqual([outside.player.location, outside.player.x, outside.player.y, outside.player.moving],
    ['Neighbourhood', SHOP_DOOR.x, SHOP_DOOR.y, false])
  const inside = accepted(applyMovement(fixture, member.id, 'resumed', outside, movement(outside.player, 1, { door: 'enter' }), 1400))
  assert.deepEqual([inside.player.location, inside.player.x, inside.player.y, inside.player.order],
    ['Minimart', SHOP_SPAWN.x, SHOP_SPAWN.y, 2])
})

test('movement payload rejects spoofing, bad coordinates, unrecognised directions or scenes', () => {
  const data = { ...movement(initial, 1), v: 1, requestId: randomUUID() }
  assert.ok(parseRequest(data))
  for (const bad of [{ playerId: 'other' }, { x: NaN }, { y: Infinity }, { facing: 'north' }, { location: 'House' },
    { sequence: 0 }, { door: 'house-entrance' }, { moving: 'true' }, { timestamp: 123 }]) {
    assert.equal(parseRequest({ ...data, ...bad }), null)
  }
})

test('buffer interpolates, never extrapolates, rejects old frames and snaps across scenes or gaps', () => {
  const buffer = new MotionBuffer()
  const a = { ...initial, order: 1, x: 2, moving: true }
  assert.equal(buffer.push(a, 1000), true)
  assert.equal(buffer.push({ ...a, order: 2, x: 3, facing: 'back' }, 1100), true)
  assert.equal(buffer.push({ ...a, x: 99 }, 1150), false)
  assert.equal(buffer.sample(1200)?.x, 2.5)
  assert.equal(buffer.sample(1200)?.moving, true)
  assert.equal(buffer.sample(1300)?.moving, false)
  assert.equal(buffer.sample(1320)?.facing, 'back')
  assert.equal(buffer.push({ ...a, order: 3, location: 'Neighbourhood', ...SHOP_DOOR }, 1600), true)
  assert.equal(buffer.sample(1600)?.location, 'Neighbourhood')
  assert.equal(buffer.push({ ...a, order: 4, x: 12, location: 'Neighbourhood' }, 2400), true)
  assert.equal(buffer.sample(2400)?.x, 12)
})

test('service isolates motion, preserves durable records, restores a pose, and rejects a replaced socket', async () => {
  let now = 10_000
  const events: { socket: string; message: ServerEvent }[] = []
  const store = new MemoryStore()
  const codes = ['ABC234', 'DEF234', 'GHJ234']
  const service = new LobbyService(store, async (socket, message) => { events.push({ socket, message }) }, () => now, () => codes.shift()!)
  async function send(socket: string, intent: Intent) {
    const count = events.length
    await service.message(socket, JSON.stringify({ ...intent, requestId: randomUUID(), v: 1 }))
    return events.slice(count)
  }
  const hello = (await send('a', { type: 'HELLO' }))[0].message
  assert(hello.type === 'SESSION' && hello.credential)
  for (const socket of ['b', 'x', 'y', 'house']) await send(socket, { type: 'HELLO' })
  async function room(host: string, guest: string) {
    const [created] = await send(host, { type: 'CREATE_CHAPTER_ROOM', chapterId, profile: profile(host) })
    assert('room' in created.message && created.message.room)
    const { code } = created.message.room
    await send(guest, { type: 'JOIN_CHAPTER_ROOM', code, chapterId, profile: profile(guest) })
    await send(host, { type: 'SET_READY', ready: true })
    await send(guest, { type: 'SET_READY', ready: true })
    const started = (await send(host, { type: 'START_GAME' })).find(event => event.socket === host)?.message
    assert(started && 'room' in started && started.room?.chapter)
    const run = started.room.chapter
    let playbackId: string | undefined
    for (const socket of [host, guest]) {
      const replies = await send(socket, { type: 'CHAPTER_SCENE_READY', runId: run.runId, contentRevision: run.contentRevision,
        expectedVersion: run.version, location: 'Minimart', viewed: ['opening:1'] })
      const last = replies.at(-1)?.message
      if (last && 'room' in last) playbackId = last.room?.chapter?.cutscene?.playbackId
    }
    assert.ok(playbackId)
    for (const socket of [host, guest]) await send(socket, { type: 'CUTSCENE_SKIP_VOTE', runId: run.runId, playbackId, agree: true })
    return { code, run }
  }
  const first = await room('a', 'b')
  const other = await room('x', 'y')
  await send('house', { type: 'CREATE_ROOM', profile: profile('house') })
  const before = await store.get(roomKey(first.code))
  const intent = movement(initial, 1, { runId: first.run.runId, x: initial.x - .32 })
  const deliveries = await send('a', intent)
  assert.deepEqual(deliveries.map(event => event.socket), ['b'])
  const motion = deliveries[0].message
  assert.equal(motion.type, 'CHAPTER_MOTION')
  assert.equal(motion.update.player.playerId, hello.playerId)
  assert.deepEqual(await store.get(roomKey(first.code)), before)
  const stored = await store.get(motionKey(first.run.runId, hello.playerId))
  assert.equal(stored?.kind, 'motion')
  for (const [socket, movement] of [['x', intent], ['house', intent], ['a', { ...intent, runId: other.run.runId }]] as const) {
    const rejected = (await send(socket, movement))[0].message
    assert.equal(rejected.type, 'ERROR')
    assert.equal(rejected.code, 'MOVEMENT_UNAVAILABLE')
  }
  now += 150
  await service.disconnect('a')
  await send('a2', { type: 'RESUME', credential: hello.credential })
  const rejected = (await send('a', { ...intent, sequence: 2 }))[0].message
  assert.equal(rejected.type, 'ERROR')
  assert.equal(rejected.code, 'SESSION_REQUIRED')
  const restored = (await send('a2', { type: 'GET_CHAPTER_ENTRY', runId: first.run.runId }))[0].message
  assert.equal(restored.type, 'ROOM_UPDATED')
  assert.equal(restored.world?.players.find(player => player.playerId === hello.playerId)?.x, intent.x)
  assert.ok(restored.room?.chapter)
  await send('a2', { type: 'CHAPTER_SCENE_READY', runId: first.run.runId, contentRevision: first.run.contentRevision,
    expectedVersion: restored.room.version, location: 'Minimart' })
  assert.equal((await send('a2', { ...intent, sequence: 1, moving: false }))[0].message.type, 'CHAPTER_MOTION')
})

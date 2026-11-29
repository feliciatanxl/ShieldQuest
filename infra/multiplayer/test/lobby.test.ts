import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { nextChapterEntry, nextRoom } from '../../../src/multiplayer/state'
import { parseRequest, type Intent, type Profile, type ServerEvent, type SessionCredential } from '../../../src/multiplayer/protocol'
import { presets } from '../../../src/state/avatar'
import { minimartMystery } from '../../../src/chapters/minimartMystery'
import { MemoryStore } from '../src/memory'
import { graceMs, idleMs, roomKey, staleMs, type Room } from '../src/model'
import { LobbyService } from '../src/service'
import { gatewayHandlers } from '../src/handlers'
import { chapterLoadMs } from '../src/chapterSession'
import { canStand } from '../../../src/game/isometric'
import { SHOP_SIZE } from '../../../src/game/locations'
import { shopFixtures } from '../../../src/game/minimartLayout'

function setup(codes = ['ABC234', 'DEF567', 'GHJ789']) {
  let now = 200_000
  const store = new MemoryStore()
  const updates: { socket: string; event: ServerEvent }[] = []
  const lobby = new LobbyService(store, async (socket, event) => { updates.push({ socket, event }) }, () => now,
    () => codes.shift() ?? 'KLM234')
  const send = async (socket: string, intent: Intent, requestId = randomUUID()) => {
    await lobby.message(socket, JSON.stringify({ ...intent, requestId, v: 1 }))
    const event = updates.findLast(update => update.socket === socket && update.event.requestId === requestId)?.event
    assert(event)
    return event
  }
  const advance = (ms: number) => { now += ms }
  return { store, lobby, updates, send, advance }
}

const profile = (name: string): Profile => ({ name, avatar: presets[0].avatar })
const credentials = (event: ServerEvent): SessionCredential => {
  assert.equal(event.type, 'SESSION')
  assert(event.credential)
  return event.credential
}
const snapshot = (event: ServerEvent) => {
  assert(event.type !== 'ERROR')
  assert(event.room)
  return event.room
}
const errorCode = (event: ServerEvent) => {
  assert.equal(event.type, 'ERROR')
  return event.code
}

for (const size of [2, 3, 4]) {
  test(`initializes one shared chapter for ${size} players, merges concurrent scene acknowledgements and restores private entry`, async () => {
    const { send, updates, lobby, store } = setup()
    const chapterId = minimartMystery.id
    const players = Array.from({ length: size }, (_, index) => `player${index}`)
    const [host, ...guests] = players
    const hostCredential = credentials(await send(host, { type: 'HELLO' }))
    const room = snapshot(await send(host, { type: 'CREATE_CHAPTER_ROOM', chapterId, profile: profile(host) }))
    assert.equal(room.chapterId, chapterId)
    await send(host, { type: 'SET_READY', ready: true })
    assert.equal(errorCode(await send(host, { type: 'START_GAME' })), 'NOT_READY')

    for (const guest of guests) {
      await send(guest, { type: 'HELLO' })
      await send(guest, { type: 'JOIN_CHAPTER_ROOM', chapterId, code: room.code, profile: profile(guest) })
    }
    await send('extra', { type: 'HELLO' })
    assert.equal(errorCode(await send('extra', { type: 'JOIN_ROOM', code: room.code, profile: profile('Extra') })), 'ROOM_UNAVAILABLE')
    if (size === 4) {
      assert.equal(errorCode(await send('extra', { type: 'JOIN_CHAPTER_ROOM', chapterId, code: room.code, profile: profile('Extra') })), 'ROOM_FULL')
    }
    const house = snapshot(await send('extra', { type: 'CREATE_ROOM', profile: profile('Extra') }))
    assert.equal(house.chapterId, undefined)
    await send('visitor', { type: 'HELLO' })
    assert.equal(errorCode(await send('visitor', { type: 'JOIN_CHAPTER_ROOM', chapterId, code: house.code, profile: profile('Visitor') })), 'ROOM_UNAVAILABLE')
    assert.equal(errorCode(await send(host, { type: 'START_GAME' })), 'NOT_READY')
    for (const guest of guests) await send(guest, { type: 'SET_READY', ready: true })

    const startId = randomUUID()
    const starts = await Promise.all([
      send(host, { type: 'START_GAME' }, startId),
      send(host, { type: 'START_GAME' }, startId),
    ])
    const started = snapshot(starts[0])
    const chapter = started.chapter
    assert(chapter)
    assert.equal(started.status, 'IN_GAME')
    assert.equal(started.players.length, size)
    assert.deepEqual(snapshot(starts[1]).chapter, chapter)
    assert.equal(snapshot(await send(host, { type: 'START_GAME' })).chapter?.runId, chapter.runId)
    assert.equal(chapter.status, 'loading')
    assert.deepEqual(chapter.readyPlayerIds, [])
    assert.equal(chapter.clock.runningSinceServerMs, null)
    assert.equal(chapter.clock.elapsedMs, 0)
    assert.deepEqual(chapter.investigation, { notebook: { discovered: [], interviews: [] }, completedObjectiveIds: [], story: [], contributors: {} })
    for (const guest of guests) {
      const broadcast = updates.find(update => update.socket === guest && update.event.type === 'GAME_STARTED')
      assert(broadcast)
      assert.deepEqual(snapshot(broadcast.event), started)
      assert.equal('chapterSelf' in broadcast.event, false)
    }
    const entryRequest = { type: 'GET_CHAPTER_ENTRY', runId: chapter.runId } as const
    const entries = await Promise.all(players.map(player => send(player, entryRequest)))
    const positions = new Set<string>()
    for (const [index, result] of entries.entries()) {
      assert(result.type === 'ROOM_UPDATED' && result.chapterSelf)
      assert.equal(result.chapterSelf.playerId, started.players[index].id)
      const { spawn } = result.chapterSelf
      assert.equal(spawn.location, 'Minimart')
      assert(canStand(spawn.position, SHOP_SIZE, shopFixtures))
      positions.add(JSON.stringify(spawn.position))
      assert.deepEqual(result.chapterSelf.inventory, [])
      assert.deepEqual(result.chapterSelf.assessments, {})
      assert.equal(JSON.stringify(result).includes('readyConnection'), false)
      assert.equal(JSON.stringify(result).includes('tokenHash'), false)
    }
    assert.equal(positions.size, size)
    assert.equal(errorCode(await send('extra', entryRequest)), 'CHAPTER_UNAVAILABLE')
    const ready = { type: 'CHAPTER_SCENE_READY', runId: chapter.runId, contentRevision: chapter.contentRevision,
      expectedVersion: chapter.version, location: 'Minimart' } as const
    assert.equal(errorCode(await send(host, { ...ready, location: 'House' })), 'SCENE_MISMATCH')
    assert.equal(errorCode(await send(host, { ...ready, contentRevision: chapter.contentRevision + 1 })), 'SCENE_MISMATCH')
    assert.equal(errorCode(await send(host, { ...ready, expectedVersion: 9999 })), 'INVALID_STATE_VERSION')
    assert.equal(errorCode(await send(host, { ...ready, expectedVersion: chapter.version - 1 })), 'INVALID_STATE_VERSION')
    const readyId = randomUUID()
    const partial = snapshot(await send(host, ready, readyId))
    assert.equal(partial.chapter?.status, 'loading')
    assert.deepEqual(partial.chapter.readyPlayerIds, [started.players[0].id])
    assert.equal(snapshot(await send(host, ready, readyId)).version, partial.version)
    await Promise.all(guests.map(player => send(player, ready)))
    // Concurrent ACKs used one observed version, but each committed its own seat.
    const staged = snapshot(await send(host, { type: 'HEARTBEAT' }))
    assert.equal(staged.chapter?.status, 'opening')
    assert.equal(staged.chapter.readyPlayerIds.length, size)
    assert.equal(staged.chapter.clock.runningSinceServerMs, null)
    assert.equal(nextRoom(staged, entries[0], true), staged)
    assert.equal(nextChapterEntry(undefined, entries[1], staged, started.players[0].id, true), undefined)
    const stored = await store.get(roomKey(room.code)) as Room
    assert.equal(stored.chapter?.runId, chapter.runId)
    assert.equal(Object.keys(stored.chapter.seats).length, size)

    await lobby.disconnect(host)
    const resumed = snapshot(await send('reconnected', { type: 'RESUME', credential: hostCredential }))
    assert.equal(resumed.id, started.id)
    assert.equal(resumed.status, 'IN_GAME')
    assert.equal(resumed.chapterId, chapterId)
    assert.equal(resumed.chapter?.runId, chapter.runId)
    assert.equal(resumed.chapter.readyPlayerIds.includes(started.players[0].id), false)
    assert.equal(errorCode(await send(host, entryRequest)), 'SESSION_REQUIRED')
    const restored = await send('reconnected', entryRequest)
    assert(restored.type === 'ROOM_UPDATED' && entries[0].type === 'ROOM_UPDATED')
    assert.deepEqual(restored.chapterSelf, entries[0].chapterSelf)
    assert.equal(snapshot(await send('reconnected', { ...ready, expectedVersion: resumed.version })).chapter?.readyPlayerIds.length, size)
  })
}

test('a failed scene load cannot block the surviving staged run after the loading deadline', async () => {
  const { send, advance } = setup()
  for (const socket of ['host', 'guest']) await send(socket, { type: 'HELLO' })
  const chapterId = minimartMystery.id
  const { code } = snapshot(await send('host', { type: 'CREATE_CHAPTER_ROOM', chapterId, profile: profile('Host') }))
  await send('guest', { type: 'JOIN_CHAPTER_ROOM', chapterId, code, profile: profile('Guest') })
  for (const socket of ['host', 'guest']) await send(socket, { type: 'SET_READY', ready: true })
  const { chapter } = snapshot(await send('host', { type: 'START_GAME' }))
  assert(chapter)
  const intent = { type: 'CHAPTER_SCENE_READY', runId: chapter.runId, contentRevision: chapter.contentRevision,
    location: 'Minimart', expectedVersion: chapter.version } as const
  await send('guest', intent)
  for (let elapsed = 0; elapsed < chapterLoadMs; elapsed += 15_000) {
    advance(15_000)
    await send('guest', { type: 'HEARTBEAT' })
    if (elapsed + 15_000 < chapterLoadMs) await send('host', { type: 'HEARTBEAT' })
  }
  const surviving = snapshot(await send('guest', { type: 'HEARTBEAT' }))
  assert.equal(surviving.chapter?.runId, chapter.runId)
  assert.equal(surviving.chapter.status, 'opening')
  assert.deepEqual(surviving.players.map(player => player.name), ['Guest'])
  assert.equal(errorCode(await send('host', { type: 'GET_CHAPTER_ENTRY', runId: chapter.runId })), 'ROOM_UNAVAILABLE')
  assert.equal(snapshot(await send('guest', { type: 'LEAVE_ROOM' })).status, 'CLOSED')
})

test('chapter entry parsing rejects arbitrary scene or private player replacement payloads', () => {
  const base = { v: 1, requestId: randomUUID(), runId: randomUUID() }
  assert.equal(parseRequest({ ...base, type: 'GET_CHAPTER_ENTRY', playerId: randomUUID() }), null)
  assert.equal(parseRequest({ ...base, type: 'CHAPTER_SCENE_READY', contentRevision: 1, expectedVersion: 3, location: '../Minimart' }), null)
  assert.equal(parseRequest({ ...base, type: 'CHAPTER_SCENE_READY', contentRevision: 1, expectedVersion: 3,
    location: 'Minimart', elapsedMs: 100 }), null)
  assert.equal(parseRequest({ ...base, type: 'TEAM_CHALLENGE_PLACE' }), null)
})

test('rejects unregistered chapter lobby requests', () => {
  const base = { v: 1, requestId: randomUUID(), profile: profile('Host'), chapterId: 'unknown-chapter' }
  assert.equal(parseRequest({ ...base, type: 'CREATE_CHAPTER_ROOM' }), null)
  assert.equal(parseRequest({ ...base, type: 'JOIN_CHAPTER_ROOM', code: 'ABC234' }), null)
})

test('atomic admission, room-code collisions and request idempotency', async () => {
  const { send, store } = setup(['ABC234', 'ABC234', 'DEF567'])
  for (const name of ['host', 'guest', 'third', 'other']) await send(name, { type: 'HELLO' })
  const requestId = randomUUID()
  const create: Intent = { type: 'CREATE_ROOM', profile: profile('Host') }
  const first = await send('host', create, requestId)
  assert.equal(first.type, 'ROOM_CREATED')
  const { id, code } = snapshot(first)
  assert.equal(snapshot(await send('host', create, requestId)).id, id)
  assert.equal(errorCode(await send('host', { ...create, profile: profile('Modified') }, requestId)), 'REQUEST_REUSED')
  assert.equal(errorCode(await send('host', create)), 'ALREADY_IN_ROOM')
  const joins = await Promise.all(['guest', 'third'].map(name => send(name, { type: 'JOIN_ROOM', code, profile: profile(name) })))
  assert.equal(joins.filter(event => event.type === 'PLAYER_JOINED').length, 1)
  assert.equal(errorCode(joins.find(event => event.type === 'ERROR')!), 'ROOM_FULL')
  const room = await store.get(roomKey(code)) as Room
  assert.equal(room.members.length, 2)
  assert.notEqual(snapshot(await send('other', create)).code, code)
})

test('enforces host, waiting status, readiness and connected presence before starting', async () => {
  const { send, updates } = setup()
  await send('h', { type: 'HELLO' })
  await send('g', { type: 'HELLO' })
  await send('x', { type: 'HELLO' })
  const { code } = snapshot(await send('h', { type: 'CREATE_ROOM', profile: profile('Harper') }))
  await send('h', { type: 'SET_READY', ready: true })
  assert.equal(errorCode(await send('h', { type: 'START_GAME' })), 'NOT_READY')
  assert.equal(errorCode(await send('g', { type: 'JOIN_ROOM', code: 'ZZZZZZ', profile: profile('Guest') })), 'ROOM_UNAVAILABLE')
  await send('g', { type: 'JOIN_ROOM', code, profile: profile('Guest') })
  assert.equal(errorCode(await send('h', { type: 'START_GAME' })), 'NOT_READY')
  assert.equal(errorCode(await send('g', { type: 'START_GAME' })), 'HOST_ONLY')
  const ready = snapshot(await send('g', { type: 'SET_READY', ready: true }))
  const requestId = randomUUID()
  const started = await send('h', { type: 'START_GAME' }, requestId)
  assert.equal(started.type, 'GAME_STARTED')
  const state = snapshot(started)
  assert.equal(state.version, ready.version + 2)
  assert.equal(state.status, 'IN_GAME')
  assert(updates.some(update => update.socket === 'g' && update.event.type === 'GAME_STARTED'))
  assert.equal(snapshot(await send('h', { type: 'START_GAME' }, requestId)).version, state.version)
  assert.equal(errorCode(await send('x', { type: 'JOIN_ROOM', code, profile: profile('Extra') })), 'GAME_IN_PROGRESS')
  assert.equal(nextRoom(state, { ...started, roomId: ready.id, stateVersion: ready.version, room: ready } as ServerEvent, false), state)
  assert.equal(nextRoom(state, { v: 1, type: 'PLAYER_LEFT', stateVersion: 999, roomId: 'another-room', room: { ...ready, id: 'another-room', version: 999 } }, false), state)
})

test('requires a bound session, rejects spoofing and rebinds a private resume credential', async () => {
  const { send, lobby, updates } = setup()
  await lobby.message('unknown', JSON.stringify({ v: 1, requestId: randomUUID(), type: 'LEAVE_ROOM', playerId: 'h' }))
  assert.equal(errorCode(updates.at(-1)!.event), 'SESSION_REQUIRED')
  const welcome = await send('h', { type: 'HELLO' })
  const secret = credentials(welcome)
  const { code } = snapshot(await send('h', { type: 'CREATE_ROOM', profile: profile('Host') }))
  await send('g', { type: 'HELLO' })
  await send('g', { type: 'JOIN_ROOM', code, profile: profile('Guest') })
  await send('h', { type: 'SET_READY', ready: true })
  await lobby.disconnect('h')
  const offline = updates.findLast(update => update.socket === 'g' && update.event.type === 'PLAYER_CONNECTION_CHANGED')
  assert(offline)
  assert.equal(snapshot(offline.event).players[0].connected, false)
  assert.equal(errorCode(await send('bad', { type: 'RESUME', credential: { ...secret, resumeToken: 'x'.repeat(43) } })), 'SESSION_EXPIRED')
  const resumed = await send('h2', { type: 'RESUME', credential: secret })
  assert.equal(resumed.type, 'SESSION')
  assert.equal(resumed.playerId, welcome.type === 'SESSION' && welcome.playerId)
  assert.equal(snapshot(resumed).players[0].connected, true)
  assert.equal(snapshot(resumed).players[0].ready, false)
  assert.equal(errorCode(await send('h', { type: 'SET_READY', ready: true })), 'SESSION_REQUIRED')
  await lobby.disconnect('h')
  assert.equal(snapshot(await send('g', { type: 'HEARTBEAT' })).players[0].connected, true)
  await send('h2', { type: 'LEAVE_ROOM' })
  assert(updates.some(update => update.socket === 'g' && update.event.type === 'ROOM_CLOSED'))
  assert(!JSON.stringify(updates.filter(update => update.socket === 'g')).includes(secret.resumeToken))
})

test('heartbeat detects missed disconnect, preserves grace, and sheds expired memberships', async () => {
  const { send, advance } = setup()
  await send('h', { type: 'HELLO' })
  const { code } = snapshot(await send('h', { type: 'CREATE_ROOM', profile: profile('Host') }))
  const guest = credentials(await send('g', { type: 'HELLO' }))
  await send('g', { type: 'JOIN_ROOM', code, profile: profile('Guest') })
  advance(staleMs)
  const absent = snapshot(await send('h', { type: 'HEARTBEAT' }))
  assert.equal(absent.players.length, 2)
  assert.equal(absent.players[1].connected, false)
  advance(graceMs - 1)
  assert.equal(snapshot(await send('g2', { type: 'RESUME', credential: guest })).players[1].connected, true)
  advance(1)
  await send('h', { type: 'HEARTBEAT' })
  advance(staleMs + graceMs)
  const closed = await send('g2', { type: 'HEARTBEAT' })
  assert.equal(closed.type, 'ROOM_CLOSED')
})

test('expired rooms are rejected before DynamoDB TTL deletion', async () => {
  const { send, store, advance } = setup()
  await send('host', { type: 'HELLO' })
  const { code } = snapshot(await send('host', { type: 'CREATE_ROOM', profile: profile('Host') }))
  advance(idleMs + 1)
  assert(await store.get(roomKey(code)))
  await send('guest', { type: 'HELLO' })
  assert.equal(errorCode(await send('guest', { type: 'JOIN_ROOM', code, profile: profile('Guest') })), 'ROOM_UNAVAILABLE')
})

test('validates origin, throttles connections and checks public request inputs', async () => {
  const { lobby } = setup()
  const origins = new Set(['https://example.test'])
  assert.equal(await lobby.allowConnect('https://elsewhere.test', 'addr', origins), false)
  for (let attempt = 0; attempt < 20; attempt++) assert.equal(await lobby.allowConnect('https://example.test', 'addr', origins), true)
  assert.equal(await lobby.allowConnect('https://example.test', 'addr', origins), false)
  const header = { v: 1, requestId: randomUUID(), type: 'CREATE_ROOM' }
  assert(parseRequest({ ...header, profile: profile('小林') }))
  assert.equal(parseRequest({ ...header, profile: profile('<script>') }), null)
  assert.equal(parseRequest({ ...header, profile: { ...profile('Player'), avatar: { ...profile('Player').avatar, hair: 999 } } }), null)
})

test('Gateway route adapters use the trusted connection context and send typed replies', async () => {
  const { lobby, updates } = setup()
  const routes = gatewayHandlers(() => lobby, new Set(['https://example.test']))
  const event = {
    headers: { Origin: 'https://example.test' },
    requestContext: {
      connectionId: 'gateway-connection', domainName: 'example.test', stage: 'lobby',
      identity: { sourceIp: '192.0.2.12' },
    },
  }
  assert.equal((await routes.connect(event)).statusCode, 200)
  assert.equal((await routes.connect({ ...event, headers: {} })).statusCode, 403)
  const body = JSON.stringify({ v: 1, requestId: randomUUID(), type: 'HELLO', connectionId: 'untrusted' })
  assert.equal((await routes.message({ ...event, body })).statusCode, 200)
  assert.equal(updates.at(-1)?.socket, 'gateway-connection')
  assert.equal(updates.at(-1)?.event.type, 'SESSION')
  assert.equal((await routes.message({ ...event, body, isBase64Encoded: true })).statusCode, 200)
  assert.equal(errorCode(updates.at(-1)!.event), 'INVALID_REQUEST')
  assert.equal((await routes.disconnect(event)).statusCode, 200)
})

import { SHOP_DOOR, SHOP_DOOR_RADIUS, SHOP_EXIT, SHOP_SPAWN } from '../../../src/game/locations'
import { isWorldLocation, runSpeed, type MovementIntent, type WorldPlayer } from '../../../src/multiplayer/movement'
import { distance, travelDistance, walkable } from './worldGeometry'
import { maxRoomMs, motionKey, ttl, type Motion, type Room } from './model'

export const minimumMovementGapMs = 55
const burstDistance = 1.6

export function initialWorldPlayer(room: Room, playerId: string): WorldPlayer | undefined {
  const spawn = room.chapter?.seats[playerId]?.spawn
  if (!spawn || !isWorldLocation(spawn.location)) return
  return { playerId, order: 0, location: spawn.location, ...spawn.position, facing: 'front', moving: false }
}

export function applyMovement(room: Room, playerId: string, connectionId: string,
  previous: Motion | undefined, intent: MovementIntent, now: number): Motion | string {
  const from = previous?.player ?? initialWorldPlayer(room, playerId)
  if (!from || from.location !== intent.location) return 'SCENE_MISMATCH'
  if (previous?.connectionId === connectionId) {
    if (intent.sequence <= previous.sequence) return 'STALE_MOVEMENT'
    if (now - previous.acceptedAt < minimumMovementGapMs) return 'MOVEMENT_RATE'
  }
  const next = { x: intent.x, y: intent.y }
  if (!walkable(intent.location, next)) return 'INVALID_POSITION'
  const cost = travelDistance(intent.location, from, next)
  if (!Number.isFinite(cost)) return 'BLOCKED_PATH'
  const available = previous ? Math.min(burstDistance, previous.budget + Math.max(0, now - previous.acceptedAt) * runSpeed / 1000)
    : burstDistance
  if (cost > available + 1e-8) return 'MOVEMENT_SPEED'

  let { location, moving } = intent
  let position = next
  if (intent.door) {
    const entering = intent.door === 'enter'
    if (location !== (entering ? 'Neighbourhood' : 'Minimart') ||
      distance(next, entering ? SHOP_DOOR : SHOP_EXIT) > SHOP_DOOR_RADIUS) return 'INVALID_DOOR'
    location = entering ? 'Minimart' : 'Neighbourhood'
    position = entering ? SHOP_SPAWN : SHOP_DOOR
    if (!walkable(location, position)) return 'INVALID_DOOR'
    moving = false
  }
  return {
    pk: motionKey(intent.runId, playerId), kind: 'motion', rev: previous?.rev ?? 0,
    ttl: ttl(room.createdAt + maxRoomMs) + 600, connectionId, sequence: intent.sequence, acceptedAt: now,
    budget: Math.max(0, available - cost),
    player: { playerId, order: from.order + 1, location, ...position, facing: intent.facing, moving },
  }
}

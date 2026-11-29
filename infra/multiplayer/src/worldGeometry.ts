import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadMap, neighbourhoodCollisions } from '../../../src/game/mapData'
import { shopCollisions } from '../../../src/game/minimartLayout'
import { SHOP_SIZE } from '../../../src/game/locations'
import { canStand, PLAYER_RADIUS, type Footprint } from '../../../src/game/isometric'
import type { Point } from '../../../src/state/saveGame'
import type { ResidentId } from '../../../src/game/events'
import { shopResidents } from '../../../src/game/minimartLayout'
import type { WorldLocation } from '../../../src/multiplayer/movement'

const town = loadMap(readFileSync(process.env.LAMBDA_TASK_ROOT
  ? join(process.env.LAMBDA_TASK_ROOT, 'neighbourhood.tmj')
  : new URL('../../../src/game/maps/neighbourhood.tmj', import.meta.url), 'utf8'))
const geometry = {
  Minimart: { size: SHOP_SIZE, walls: shopCollisions },
  Neighbourhood: { size: town.size, walls: neighbourhoodCollisions(town.props) },
}

export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)
export function witnessHotspot(id: ResidentId): { location: WorldLocation; at: Point; radius: number } | undefined {
  if (id === 'cashier' || id === 'jun') return { location: 'Minimart', at: shopResidents[id], radius: id === 'jun' ? .87 : .95 }
  const at = town.props.find(prop => prop.kind === id)
  if (at) return { location: 'Neighbourhood', at, radius: .95 }
}
export const walkable = (location: WorldLocation, point: Point) => {
  const { size, walls } = geometry[location]
  return canStand(point, size, walls)
}

// Sweep the same square footprint Phaser uses. Merely touching an edge does not enter the open rectangle.
function crosses(a: Point, b: Point, wall: Footprint) {
  let first = 0
  let last = 1
  for (const [from, to, min, max] of [
    [a.x, b.x, wall.x - PLAYER_RADIUS, wall.x + wall.w + PLAYER_RADIUS],
    [a.y, b.y, wall.y - PLAYER_RADIUS, wall.y + wall.d + PLAYER_RADIUS],
  ]) {
    const delta = to - from
    if (delta === 0) {
      if (from <= min || from >= max) return false
      continue
    }
    const one = (min - from) / delta
    const two = (max - from) / delta
    first = Math.max(first, Math.min(one, two))
    last = Math.min(last, Math.max(one, two))
    if (last - first <= 1e-9) return false
  }
  return last > first
}

export function travelDistance(location: WorldLocation, from: Point, to: Point) {
  if (!walkable(location, to)) return Infinity
  const clear = (start: Point, end: Point) => !geometry[location].walls.some(wall => crosses(start, end, wall))
  if (clear(from, to)) return distance(from, to)
  // Between samples Phaser can slide around a corner while resolving X and Y separately.
  for (const corner of [{ x: from.x, y: to.y }, { x: to.x, y: from.y }]) {
    if (walkable(location, corner) && clear(from, corner) && clear(corner, to)) {
      return distance(from, corner) + distance(corner, to)
    }
  }
  return Infinity
}

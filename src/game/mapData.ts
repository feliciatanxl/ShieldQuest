import type { Footprint } from './isometric'

type MapObject = { name: string; type: string; x: number; y: number; width: number; height: number;
  properties?: { name: string; value: string | number | boolean }[] }
type MapLayer = { type: 'tilelayer'; data: number[] } | { type: 'objectgroup'; objects: MapObject[] }
type TiledMap = { width: number; height: number; tileheight: number; layers: MapLayer[] }
export type MapProp = Footprint & { kind: string; name: string; properties: Record<string, unknown> }

export function loadMap(source: string) {
  const map: TiledMap = JSON.parse(source)
  const tiles = map.layers.find(layer => layer.type === 'tilelayer')?.data ?? []
  const objects = map.layers.flatMap(layer => layer.type === 'objectgroup' ? layer.objects : [])
  const props: MapProp[] = objects.map(object => ({
    kind: object.type, name: object.name,
    x: object.x / map.tileheight, y: object.y / map.tileheight,
    w: object.width / map.tileheight, d: object.height / map.tileheight,
    properties: Object.fromEntries((object.properties ?? []).map(property => [property.name, property.value])),
  }))
  return { size: { x: map.width, y: map.height }, tiles, props }
}

export function neighbourhoodCollisions(props: readonly MapProp[]): Footprint[] {
  const collisions: Footprint[] = props.filter(p => p.w > 0 && p.d > 0 && p.kind !== 'shelter' && p.kind !== 'bus')
  for (const p of props) {
    if (p.kind === 'shelter' || p.kind === 'bus') {
      for (const x of [p.x, p.x + p.w - .13]) {
        for (const y of [p.y, p.y + p.d - .13]) collisions.push({ x, y, w: .13, d: .13 })
      }
    }
    if (p.kind === 'may' || p.kind === 'amir') collisions.push(residentFootprint(p))
  }
  return collisions
}

export function residentFootprint({ x, y }: { x: number; y: number }): Footprint {
  return { x: x - .13, y: y - .13, w: .26, d: .26 }
}

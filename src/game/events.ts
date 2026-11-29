import type { Avatar } from '../state/avatar'
import type { Point } from '../state/saveGame'
import type { ClueId } from '../state/investigation'
import type { Location } from './locations'
import type { HouseObjectId } from './houseLayout'
import type { CinematicExtra, CinematicStage } from '../chapters/cutscene'
import type { MovementPose, WorldDoor } from '../multiplayer/movement'

export type ResidentId = 'may' | 'amir' | 'jun' | 'cashier'
export type EvidenceHotspotId = `evidence:${string}`
export type HotspotId = ResidentId | ClueId | HouseObjectId | 'enter' | 'exit' | 'house-entrance' | EvidenceHotspotId
export type Hotspot = { id: HotspotId; label: string; at: Point; radius: number }
export type ChapterHotspot = Hotspot & { location: Location }

export function isEvidenceHotspot(id: HotspotId): id is EvidenceHotspotId {
  return id.startsWith('evidence:')
}

export type SceneStage = { location: Location; open(extras?: readonly CinematicExtra[]): CinematicStage }

type GameEvents = {
  proximity: Hotspot | null
  interact: HotspotId
  checkpoint: { scene: Location; position: Point; distance: number }
  transition: boolean
  ready: undefined
  stageReady: SceneStage
  lock: boolean
  avatar: Avatar
  motion: boolean
  action: undefined
  direction: Point
  houseTravel: { target: 'House' | 'Neighbourhood'; position: Point }
  playerPose: MovementPose
  doorRequest: { door: WorldDoor; pose: MovementPose }
  worldCorrection: MovementPose
}

export class GameBridge {
  private target = new EventTarget()

  emit<K extends keyof GameEvents>(event: K, detail: GameEvents[K]) {
    this.target.dispatchEvent(new CustomEvent(event, { detail }))
  }

  on<K extends keyof GameEvents>(event: K, listener: (detail: GameEvents[K]) => void) {
    const handler = (incoming: Event) => listener((incoming as CustomEvent<GameEvents[K]>).detail)
    this.target.addEventListener(event, handler)
    return () => this.target.removeEventListener(event, handler)
  }
}

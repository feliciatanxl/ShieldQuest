import type { HotspotId } from '../game/events'
import type { Location } from '../game/locations'
import type { Point } from '../state/saveGame'
import type { CutsceneDefinition } from './cutscene'
import type { ChapterConversation } from './dialogue'
import type { InvestigationDefinition } from './investigation'
import type { Difficulty, MissionTimeLimit } from './timer'
import type { ChapterShieldDefinition } from './shield'
import type { ChapterEnding } from './completion'
import type { RewardPolicy } from './rewards'
import type { ChapterAccess } from './availability'

export type ObjectiveSignal =
  | { type: 'arrive'; location: Location }
  | { type: 'interact'; hotspot: HotspotId }
  | { type: 'story'; event: string }

export interface ObjectiveDefinition {
  id: string
  title: string
  after?: readonly string[]
  optional?: boolean
  detail?: string
  completeOn: ObjectiveSignal
}

export interface ChapterDefinition extends ChapterAccess {
  number: number
  title: string
  premise: string
  environment: {
    start: Location
    position: Point
    locations: readonly Location[]
    interactions: readonly HotspotId[]
  }
  multiplayer: { minPlayers: number; maxPlayers: number; contentRevision: number; entrySpawns?: readonly Point[] }
  objectives: readonly ObjectiveDefinition[]
  cutscenes: readonly CutsceneDefinition[]
  openingCutscene?: string
  ending?: ChapterEnding
  rewards?: RewardPolicy
  conversations: readonly ChapterConversation[]
  timeLimits: Readonly<Record<Difficulty, MissionTimeLimit>>
  investigation?: InvestigationDefinition
  shield?: ChapterShieldDefinition
}

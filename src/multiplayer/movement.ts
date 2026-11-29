import type { Facing } from '../state/avatar'
import type { Point } from '../state/saveGame'

export const movementIntervalMs = 100
export const interpolationDelayMs = 150
export const movementStaleMs = 650
export const walkSpeed = 3.05
export const runSpeed = 5.25
export type WorldLocation = 'Minimart' | 'Neighbourhood'
export type WorldDoor = 'enter' | 'exit'
export type MovementPose = Point & { location: WorldLocation; facing: Facing; moving: boolean }
export type MovementIntent = MovementPose & { type: 'CHAPTER_MOVE'; runId: string; sequence: number; door?: WorldDoor }
export type WorldPlayer = MovementPose & { playerId: string; order: number }
export type WorldUpdate = { runId: string; player: WorldPlayer; correction?: string; sequence?: number }
export type WorldSnapshot = { runId: string; players: readonly WorldPlayer[] }

export const isWorldLocation = (value: unknown): value is WorldLocation => value === 'Minimart' || value === 'Neighbourhood'
export const isFacing = (value: unknown): value is Facing =>
  value === 'front' || value === 'back' || value === 'left' || value === 'right'

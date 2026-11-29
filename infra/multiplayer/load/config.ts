import { parseArgs } from 'node:util'
import type { Difficulty } from '../../../src/chapters/timer'

const scenarios = {
  A: { classrooms: 1, rooms: 1, seconds: 25 },
  B: { classrooms: 1, rooms: 4, seconds: 45 },
  C: { classrooms: 1, rooms: 10, seconds: 90 },
  D: { classrooms: 1, rooms: 20, seconds: 90 },
  E: { classrooms: 1, rooms: 10, seconds: 60 },
  F: { classrooms: 2, rooms: 5, seconds: 65 },
}

export function loadSettings(args: string[]) {
  const { values } = parseArgs({ args, options: {
    scenario: { type: 'string' }, seed: { type: 'string' }, classrooms: { type: 'string' }, rooms: { type: 'string' },
    players: { type: 'string' }, seconds: { type: 'string' }, arrivals: { type: 'string' }, movement: { type: 'string' },
    difficulty: { type: 'string' }, 'puzzle-delay': { type: 'string' }, 'assessment-delay': { type: 'string' },
    'interrupt-percent': { type: 'string' }, 'offline-ms': { type: 'string' }, 'monitor-ms': { type: 'string' },
    bursts: { type: 'string' }, 'reconnect-interval-ms': { type: 'string' },
    'latency-ms': { type: 'string' }, 'jitter-ms': { type: 'string' },
  } })
  const scenario = (values.scenario ?? 'A').toUpperCase() as keyof typeof scenarios
  if (!Object.hasOwn(scenarios, scenario)) throw new Error('Choose a scenario from A through F.')
  const preset = scenarios[scenario]
  const number = (key: keyof typeof values, fallback: number, min: number, max: number) => {
    const value = values[key] === undefined ? fallback : Number(values[key])
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`--${key} must be ${min}–${max}.`)
    return value
  }
  const classrooms = number('classrooms', preset.classrooms, 1, 4)
  const rooms = number('rooms', preset.rooms, 1, 30)
  const players = number('players', 4, 2, 4)
  if (classrooms * rooms * players > 120) throw new Error('Use at most 120 participants per loopback run.')
  const difficulty = values.difficulty ?? 'normal'
  if (difficulty !== 'normal' && difficulty !== 'relaxed' && difficulty !== 'challenge') throw new Error('Choose normal, relaxed or challenge.')
  return { scenario, classrooms, rooms, players, difficulty: difficulty as Difficulty, seed: number('seed', 58104, 1, 0xffffffff),
    seconds: number('seconds', preset.seconds, 0, 600), arrivals: number('arrivals', 30, 1, 120),
    movementHz: number('movement', 10, 2, 10), puzzleMs: number('puzzle-delay', 70, 0, 5000),
    assessmentMs: number('assessment-delay', 200, 0, 5000), interruption: number('interrupt-percent', scenario === 'E' ? 100 : 0, 0, 100),
    offlineMs: number('offline-ms', 750, 1, 40_000), monitorMs: number('monitor-ms', 10_000, 0, 60_000),
    bursts: number('bursts', 1, 1, 5), reconnectIntervalMs: number('reconnect-interval-ms', 5000, 0, 120_000),
    latency: number('latency-ms', scenario === 'E' ? 25 : 0, 0, 1000), jitter: number('jitter-ms', scenario === 'E' ? 30 : 0, 0, 1000) }
}
export type LoadSettings = ReturnType<typeof loadSettings>

export function seededRandom(seed: number) {
  let state = seed >>> 0 || 1
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 0x100000000
  }
}

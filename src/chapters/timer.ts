export type Difficulty = 'relaxed' | 'normal' | 'challenge'
export interface MissionTimeLimit {
  limitMs: number | null
  warningMs?: number
}

export interface MissionClock {
  elapsedMs: number
  runningSince: number | null
}

export function resumeClock(clock: MissionClock, now: number): MissionClock {
  return clock.runningSince === null ? { ...clock, runningSince: now } : clock
}

export function pauseClock(clock: MissionClock, now: number): MissionClock {
  return clock.runningSince === null ? clock : {
    elapsedMs: elapsedTime(clock, now), runningSince: null,
  }
}

function elapsedTime(clock: MissionClock, now: number) {
  return clock.elapsedMs + (clock.runningSince === null ? 0 : Math.max(0, now - clock.runningSince))
}

export function missionTime(clock: MissionClock, rules: MissionTimeLimit, now: number) {
  const elapsedMs = elapsedTime(clock, now)
  const remaining = rules.limitMs === null ? null : rules.limitMs - elapsedMs
  return {
    elapsedMs,
    remainingMs: remaining === null ? null : Math.max(0, remaining),
    overtimeMs: remaining === null ? 0 : Math.max(0, -remaining),
    expired: remaining !== null && remaining <= 0,
    low: remaining !== null && remaining > 0 && remaining <= (rules.warningMs ?? 0),
  }
}

import { useEffect, useState } from 'react'
import { Clock } from 'lucide-react'
import { missionTime, type MissionClock, type MissionTimeLimit } from '../chapters/timer'

function duration(ms: number, round: (n: number) => number) {
  const seconds = round(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function MissionTimer({ clock, rules }: { clock: MissionClock; rules: MissionTimeLimit }) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (clock.runningSince === null) return
    const interval = window.setInterval(() => setNow(performance.now()), 250)
    return () => window.clearInterval(interval)
  }, [clock.runningSince])
  const { elapsedMs, remainingMs, overtimeMs, expired, low } = missionTime(clock, rules, now)
  const label = expired ? 'Overtime' : remainingMs === null ? 'Time elapsed' : 'Time left'
  const display = expired ? '+' + duration(overtimeMs, Math.floor) : remainingMs === null
    ? duration(elapsedMs, Math.floor) : duration(remainingMs, Math.ceil)
  return <div className="mission-clock dark-panel" data-warning={low || expired}>
    <div role="timer" aria-label={label}><Clock size={18} aria-hidden="true" /><span><small>{label}</small><strong>{display}</strong></span></div>
    {(low || expired) && <p className="sr-only" role="status">
      {expired ? 'Time is up. You can continue exploring.' : 'Mission time is running low.'}
    </p>}
  </div>
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { GameBridge, type ChapterHotspot, type Hotspot, type HotspotId, type SceneStage } from '../game/events'
import type { Point } from '../state/saveGame'
import type { RoomPlayer } from '../multiplayer/protocol'
import { MotionBuffer } from '../multiplayer/interpolation'
import { movementIntervalMs, type MovementPose, type WorldDoor, type WorldPlayer, type WorldUpdate } from '../multiplayer/movement'
import { GameCanvas } from './GameCanvas'
import { VirtualJoystick } from './VirtualJoystick'
import { Button } from './ui'

export type WorldTransport = {
  move(runId: string, pose: MovementPose, door?: WorldDoor): number | undefined
  subscribe(listener: (update: WorldUpdate) => void): () => void
}

type PendingDoor = { door: WorldDoor; pose: MovementPose; sequence?: number; deadline?: number }

export function ChapterWorld({ runId, initial, players, readyIds, self, transport, enabled, inputBlocked, reducedMotion,
  hotspots, interactions, onStage, onInteract, onLocation }: {
  runId: string; initial: WorldPlayer; players: readonly RoomPlayer[]; readyIds: readonly string[]; self: RoomPlayer
  transport: WorldTransport; enabled: boolean; inputBlocked: boolean; reducedMotion: boolean
  hotspots: readonly ChapterHotspot[]
  interactions: readonly HotspotId[]
  onStage: (stage: SceneStage | null) => void
  onInteract: (id: HotspotId) => void
  onLocation: (id: string, location: WorldPlayer['location']) => void
}) {
  const [boot, setBoot] = useState(0)
  const [failure, setFailure] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [transitioning, setTransitioning] = useState(false)
  const [nearby, setNearby] = useState<Hotspot | null>(null)
  const bridge = useMemo(() => new GameBridge(), [boot])
  const move = useCallback((direction: Point) => bridge.emit('direction', direction), [bridge])
  const roster = useRef({ players, readyIds })
  const active = useRef(false)
  const controlsLocked = useRef(true)
  const location = useRef(initial.location)
  const buffers = useRef(new Map<string, MotionBuffer>())
  const pose = useRef<MovementPose>(initial)
  const last = useRef<MovementPose | undefined>(initial)
  const sent = useRef({ at: -Infinity, sequence: 0 })
  const door = useRef<PendingDoor | undefined>(undefined)
  const arrival = useRef(false)

  useLayoutEffect(() => {
    roster.current = { players, readyIds }
    const present = new Set(players.map(player => player.id))
    for (const id of buffers.current.keys()) if (!present.has(id)) buffers.current.delete(id)
  }, [players, readyIds])

  useLayoutEffect(() => {
    active.current = enabled && loaded && !failure
    controlsLocked.current = !active.current || inputBlocked
    if (inputBlocked && pose.current.moving) pose.current = { ...pose.current, moving: false }
    bridge.emit('lock', controlsLocked.current || !!door.current || arrival.current)
  }, [bridge, enabled, failure, inputBlocked, loaded])

  useLayoutEffect(() => {
    function restore(p: WorldPlayer) {
      const changed = p.location !== location.current
      arrival.current = changed
      pose.current = { ...p, moving: false }
      last.current = pose.current
      door.current = undefined
      bridge.emit('worldCorrection', pose.current)
      if (!changed) {
        setTransitioning(false)
        bridge.emit('lock', controlsLocked.current)
      }
    }

    const unsubscribers = [
      bridge.on('stageReady', event => {
        const next = event.location
        if (next === 'House') return
        location.current = next
        arrival.current = false
        setLoaded(true)
        setTransitioning(false)
        onStage(event)
        onLocation(self.id, next)
        bridge.emit('lock', controlsLocked.current || !!door.current)
      }),
      bridge.on('proximity', setNearby),
      bridge.on('interact', onInteract),
      bridge.on('playerPose', sample => { pose.current = sample }),
      bridge.on('doorRequest', request => {
        if (controlsLocked.current || arrival.current || door.current) return
        door.current = request
        setTransitioning(true)
        bridge.emit('lock', true)
      }),
      transport.subscribe(update => {
        const { player, correction, sequence } = update
        if (update.runId !== runId) return
        if (player.playerId === self.id) {
          if (correction) {
            if (sequence === door.current?.sequence) restore(player)
            else if (sequence === sent.current.sequence) {
              if (correction === 'MOVEMENT_RATE' || correction === 'STALE_MOVEMENT') last.current = undefined
              else restore(player)
            }
          } else if (!arrival.current && player.location !== location.current) restore(player)
          return
        }
        let track = buffers.current.get(player.playerId)
        if (!track) { track = new MotionBuffer(); buffers.current.set(player.playerId, track) }
        if (track.push(player, performance.now())) onLocation(player.playerId, player.location)
      }),
    ]
    const timer = window.setInterval(() => {
      const now = performance.now()
      if (!active.current || arrival.current || now - sent.current.at < movementIntervalMs) return
      const pending = door.current
      if (pending?.sequence !== undefined) {
        if (pending.deadline !== undefined && now >= pending.deadline) {
          door.current = undefined
          setTransitioning(false)
          bridge.emit('lock', controlsLocked.current)
        }
        return
      }
      const next = pending?.pose ?? pose.current
      const previous = last.current
      if (!pending && previous && next.moving === previous.moving && next.facing === previous.facing &&
        next.location === previous.location && Math.hypot(next.x - previous.x, next.y - previous.y) < .015) return
      const sequence = transport.move(runId, next, pending?.door)
      if (sequence === undefined) return
      sent.current = { at: now, sequence }
      last.current = next
      if (pending) { pending.sequence = sequence; pending.deadline = now + 2500 }
    }, 25)
    return () => {
      window.clearInterval(timer)
      unsubscribers.forEach(unsubscribe => unsubscribe())
    }
  }, [bridge, onStage, onInteract, onLocation, runId, self.id, transport])

  useEffect(() => {
    if (loaded || failure) return
    const timeout = window.setTimeout(() => setFailure(true), 12_000)
    return () => window.clearTimeout(timeout)
  }, [boot, failure, loaded])

  const blocked = !enabled || inputBlocked || !loaded || failure || transitioning
  return <>
    {!failure && <GameCanvas key={boot} onError={() => setFailure(true)}
      launch={{ bridge, avatar: self.avatar, scene: initial.location, position: initial, worldFacing: initial.facing,
        reducedMotion, entryLocked: true, allowCinematics: true, interactions, chapterHotspots: hotspots,
        remotePlayers: now => roster.current.players.flatMap(player => {
          if (player.id === self.id || !player.connected || !roster.current.readyIds.includes(player.id)) return []
          const peer = buffers.current.get(player.id)?.sample(now)
          return peer ? [{ name: player.name, avatar: player.avatar, pose: peer }] : []
        }) }} />}
    {failure && <div className="chapter-world-retry dark-panel" role="alert">
      <p>The scene did not finish loading.</p>
      <Button className="secondary" onClick={() => {
        onStage(null)
        setFailure(false)
        setLoaded(false)
        setBoot(value => value + 1)
      }}>Retry Scene</Button>
    </div>}
    {!failure && <div className="hud"><div className="hud-bottom">
      <VirtualJoystick blocked={blocked} onMove={move} />
      {nearby && !blocked && <button type="button" className="interact dark-panel" aria-label={nearby.label}
        onClick={() => bridge.emit('action', undefined)}><kbd aria-hidden="true">E</kbd>{nearby.label}</button>}
    </div></div>}
  </>
}

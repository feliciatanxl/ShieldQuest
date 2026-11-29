import { useLayoutEffect, useRef } from 'react'
import type { Launch } from '../game/scenes/ExplorationScene'
import { sameAppearance } from '../state/avatar'

export function GameCanvas({ launch, onError }: { launch: Launch; onError?: () => void }) {
  const container = useRef<HTMLDivElement>(null)
  const initial = useRef(launch)
  const avatar = useRef(launch.avatar)
  if (!sameAppearance(avatar.current, launch.avatar)) avatar.current = launch.avatar
  const appearance = avatar.current
  const handleError = useRef(onError)

  useLayoutEffect(() => {
    const host = document.createElement('div')
    host.className = 'phaser-host'
    container.current?.append(host)
    let disposed = false
    let destroy: (() => void) | undefined
    const bridge = initial.current.bridge
    const stopReady = bridge.on('ready', () => bridge.emit('avatar', avatar.current))
    void import('../game/main').then(({ mountGame }) => {
      if (!disposed) destroy = mountGame(host, { ...initial.current, avatar: avatar.current })
    }).catch(error => {
      if (disposed) return
      if (handleError.current) handleError.current()
      else console.error('Could not load the game scene', error)
    })
    return () => {
      disposed = true
      stopReady()
      destroy?.()
      host.remove()
    }
  }, [])
  useLayoutEffect(() => { launch.bridge.emit('avatar', appearance) }, [launch.bridge, appearance])

  return <div className="game-canvas" ref={container} aria-hidden="true" />
}

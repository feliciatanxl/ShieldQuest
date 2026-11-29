import Phaser from 'phaser'
import type { CameraTarget, CinematicActor, CinematicEffect, CinematicExtra, CinematicStage } from '../chapters/cutscene'
import type { Point } from '../state/saveGame'
import { Actor } from './entities/Actor'
import type { Hotspot } from './events'
import { project } from './isometric'

export function createCinematicStage(scene: Phaser.Scene, actors: ReadonlyMap<CinematicActor, Actor>,
  hotspots: readonly Hotspot[], extras: readonly CinematicExtra[], reducedMotion: boolean,
  lifetime: AbortSignal, restoreLayout: () => void): CinematicStage {
  const camera = scene.cameras.main
  const baseZoom = camera.zoom
  const cast = new Map(actors)
  const original = [...actors.values()].map(actor => ({ actor, position: actor.position,
    facing: actor.direction, visible: actor.sprite.visible }))
  const temporary = extras.map(extra => {
    const actor = new Actor(scene, `cinematic-${extra.id}`, extra.avatar, extra.at)
    actor.show(false)
    cast.set(extra.id, actor)
    return actor
  })
  const sounds: Phaser.Sound.BaseSound[] = []
  let restored = false
  camera.stopFollow().removeBounds()
  camera.fadeEffect.reset()

  function actor(id: CinematicActor) {
    const result = cast.get(id)
    if (!result) throw new Error(`Cutscene actor "${id}" is unavailable in ${scene.scene.key}`)
    return result
  }

  function focus(target: CameraTarget) {
    if ('point' in target) return project(target.point.x, target.point.y)
    if ('actor' in target) {
      const { x, y } = actor(target.actor).position
      return project(x, y, 32)
    }
    const hotspot = hotspots.find(entry => entry.id === target.hotspot)
    if (!hotspot) throw new Error(`Cutscene hotspot "${target.hotspot}" is unavailable in ${scene.scene.key}`)
    return project(hotspot.at.x, hotspot.at.y, 20)
  }

  function ease(ms: number, update: (progress: number) => void, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      signal.throwIfAborted()
      if (reducedMotion || ms <= 0) {
        update(1)
        resolve()
        return
      }
      const tween = scene.tweens.addCounter({
        from: 0, to: 1, duration: ms, ease: 'Sine.easeInOut',
        onUpdate: current => {
          const value = current.getValue()
          if (value !== null) update(value)
        },
        onComplete: () => {
          signal.removeEventListener('abort', abort)
          resolve()
        },
      })
      function abort() {
        tween.remove()
        reject(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
    })
  }

  function fade(out: boolean, ms: number, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      signal.throwIfAborted()
      const event = out ? Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE : Phaser.Cameras.Scene2D.Events.FADE_IN_COMPLETE
      function done() {
        signal.removeEventListener('abort', abort)
        resolve()
      }
      function abort() {
        camera.off(event, done)
        camera.fadeEffect.reset()
        reject(signal.reason)
      }
      camera.once(event, done)
      signal.addEventListener('abort', abort, { once: true })
      camera.fadeEffect.start(out, reducedMotion ? 1 : Math.max(1, ms), 25, 20, 31, true)
    })
  }

  async function perform(effect: CinematicEffect, signal: AbortSignal) {
    signal.throwIfAborted()
    switch (effect.type) {
      case 'face':
        actor(effect.actor).pose(effect.facing)
        break
      case 'visibility':
        actor(effect.actor).show(effect.visible, effect.silhouette)
        break
      case 'move': {
        const subject = actor(effect.actor)
        const start = subject.position
        const delta = { x: effect.to.x - start.x, y: effect.to.y - start.y }
        const direction = project(delta.x, delta.y)
        let last: Point = start
        await ease(effect.ms, value => {
          const next = { x: start.x + delta.x * value, y: start.y + delta.y * value }
          subject.move(next, Math.hypot(next.x - last.x, next.y - last.y), direction)
          last = next
        }, signal)
        subject.move(effect.to, 0, direction)
        break
      }
      case 'animate': {
        const subject = actor(effect.actor)
        if (effect.animation === 'walk') {
          await ease(effect.ms, value => subject.pose(subject.direction, Math.floor(value * effect.ms / 100) % 4), signal)
        } else {
          subject.pose(subject.direction)
          await ease(effect.ms, () => {}, signal)
        }
        subject.pose(subject.direction)
        break
      }
      case 'pan': {
        const target = focus(effect.target)
        const start = { x: camera.scrollX + camera.width / 2, y: camera.scrollY + camera.height / 2 }
        await ease(effect.ms, value => camera.centerOn(
          Phaser.Math.Linear(start.x, target.x, value), Phaser.Math.Linear(start.y, target.y, value)), signal)
        break
      }
      case 'zoom': {
        const start = camera.zoom
        await ease(effect.ms, value => camera.setZoom(Phaser.Math.Linear(start, baseZoom * effect.scale, value)), signal)
        break
      }
      case 'fade':
        await fade(effect.direction === 'out', effect.ms, signal)
        break
      case 'sound':
        if (scene.cache.audio.exists(effect.key)) {
          const sound = scene.sound.add(effect.key)
          sounds.push(sound)
          sound.play()
        }
        break
    }
  }

  return {
    lifetime, perform,
    restore() {
      if (restored) return
      restored = true
      for (const sound of sounds) sound.destroy()
      if (lifetime.aborted) return
      for (const { actor, position, facing, visible } of original) {
        actor.move(position, 0, { x: 0, y: 0 })
        actor.pose(facing)
        actor.show(visible)
      }
      for (const actor of temporary) actor.destroy()
      camera.fadeEffect.reset()
      restoreLayout()
    },
  }
}

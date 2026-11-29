import { interpolationDelayMs, movementStaleMs, type WorldPlayer } from './movement'

type Sample = { player: WorldPlayer; at: number }

export class MotionBuffer {
  private samples: Sample[] = []

  push(player: WorldPlayer, at: number) {
    const last = this.samples.at(-1)
    if (last && player.order <= last.player.order) return false
    if (last && (last.player.location !== player.location || at - last.at > movementStaleMs)) this.samples = []
    this.samples.push({ player, at })
    if (this.samples.length > 12) this.samples.shift()
    return true
  }

  sample(now: number, delay = interpolationDelayMs): WorldPlayer | undefined {
    const last = this.samples.at(-1)
    if (!last) return
    const renderAt = now - delay
    const nextIndex = this.samples.findIndex(item => item.at > renderAt)
    if (nextIndex === 0) return this.samples[0].player
    if (nextIndex < 0) return { ...last.player, moving: false }
    const before = this.samples[nextIndex - 1]
    const after = this.samples[nextIndex]
    const alpha = (renderAt - before.at) / (after.at - before.at)
    return { ...before.player, x: before.player.x + (after.player.x - before.player.x) * alpha,
      y: before.player.y + (after.player.y - before.player.y) * alpha,
      moving: before.player.moving || Math.hypot(after.player.x - before.player.x, after.player.y - before.player.y) > .001 }
  }
}

import type Phaser from 'phaser'
import type { Avatar } from '../../state/avatar'
import type { Location } from '../locations'
import type { WorldPlayer } from '../../multiplayer/movement'
import { Actor } from './Actor'

export type RemotePose = { name: string; avatar: Avatar; pose: WorldPlayer }

export class RemotePlayers {
  private actors = new Map<string, Actor>()

  constructor(private scene: Phaser.Scene, private location: Location, private sample: (at: number) => readonly RemotePose[]) {}

  update(at: number) {
    const visible = new Set<string>()
    for (const { name, avatar, pose } of this.sample(at)) {
      if (pose.location !== this.location) continue
      visible.add(pose.playerId)
      let actor = this.actors.get(pose.playerId)
      if (!actor) {
        actor = new Actor(this.scene, 'peer-' + pose.playerId, avatar, pose, name)
        this.actors.set(pose.playerId, actor)
      }
      actor.sync(pose, pose.facing, pose.moving ? Math.floor(at / 85) % 4 : 0)
    }
    for (const [id, actor] of this.actors) {
      if (!visible.has(id)) {
        actor.destroy()
        this.actors.delete(id)
      }
    }
  }
}

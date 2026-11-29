import Phaser from 'phaser'
import type { Avatar, Facing } from '../../state/avatar'
import type { Point } from '../../state/saveGame'
import { AVATAR_HEIGHT, AVATAR_WIDTH, drawAvatar } from '../avatarArt'
import { depthAt, project } from '../isometric'

export class Actor {
  readonly sprite: Phaser.GameObjects.Image
  private shadow: Phaser.GameObjects.Ellipse
  private marker?: Phaser.GameObjects.Text
  private texture: Phaser.Textures.CanvasTexture
  private facing: Facing = 'front'
  private frame = 0
  private walked = 0
  private silhouette = false

  constructor(private scene: Phaser.Scene, key: string, private avatar: Avatar, public position: Point, private name?: string) {
    const texture = scene.textures.createCanvas(key, AVATAR_WIDTH, AVATAR_HEIGHT)
    if (!texture) throw new Error('Could not create an avatar texture')
    this.texture = texture
    this.texture.setFilter(Phaser.Textures.FilterMode.NEAREST)
    this.shadow = scene.add.ellipse(0, 0, 24, 10, 0x343246, .28)
    this.sprite = scene.add.image(0, 0, texture).setOrigin(.5, .95).setScale(1.35)
    if (key === 'player' || name) {
      this.marker = scene.add.text(0, 0, name ?? 'YOU', {
        fontFamily: 'Outfit, sans-serif', fontSize: '9px', fontStyle: 'bold',
        color: '#fff7e8', backgroundColor: '#236d69', padding: { x: 4, y: 1 },
      }).setOrigin(.5, 0)
    }
    this.repaint()
    this.place()
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.removeTexture)
  }

  private removeTexture = () => this.scene.textures.remove(this.texture.key)

  destroy() {
    this.scene.events.off(Phaser.Scenes.Events.SHUTDOWN, this.removeTexture)
    this.sprite.destroy()
    this.shadow.destroy()
    this.marker?.destroy()
    this.removeTexture()
  }

  get direction() { return this.facing }

  sync(position: Point, facing: Facing, frame = 0) {
    this.position = position
    this.place()
    this.pose(facing, frame)
  }

  pose(facing: Facing, frame = 0) {
    if (facing === this.facing && frame === this.frame) return
    this.facing = facing
    this.frame = frame
    this.repaint()
  }

  show(visible: boolean, silhouette = false) {
    this.sprite.setVisible(visible)
    if (this.silhouette !== silhouette) {
      this.silhouette = silhouette
      this.repaint()
    }
    this.shadow.setVisible(visible)
    this.marker?.setVisible(visible)
  }

  setAvatar(avatar: Avatar) {
    this.avatar = avatar
    this.repaint()
  }

  move(position: Point, distance: number, screenDirection: Point) {
    this.position = position
    this.place()
    if (!distance) this.walked = 0
    else this.walked += distance
    const frame = Math.floor(this.walked * 8) % 4
    const facing: Facing = !distance ? this.facing :
      Math.abs(screenDirection.x) > Math.abs(screenDirection.y) ? (screenDirection.x < 0 ? 'left' : 'right') :
      screenDirection.y < 0 ? 'back' : 'front'
    this.pose(facing, frame)
  }

  private place() {
    const { x, y } = project(this.position.x, this.position.y)
    const depth = depthAt(this.position.x, this.position.y)
    this.shadow.setPosition(x, y - 1).setDepth(depth - .01)
    this.sprite.setPosition(Math.round(x), Math.round(y)).setDepth(depth)
    this.marker?.setPosition(Math.round(x), Math.round(y + (this.name ? -51 : 4))).setDepth(depth + .01)
  }

  private repaint() {
    const context = this.texture.context
    drawAvatar(context, this.avatar, this.facing, this.frame)
    if (this.silhouette) {
      context.save()
      context.globalCompositeOperation = 'source-in'
      context.fillStyle = '#262330'
      context.fillRect(0, 0, AVATAR_WIDTH, AVATAR_HEIGHT)
      context.restore()
    }
    this.texture.refresh()
  }
}

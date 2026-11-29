import Phaser from 'phaser'
import { NeighbourhoodScene } from './scenes/NeighbourhoodScene'
import { MinimartScene } from './scenes/MinimartScene'
import { HouseScene } from './scenes/HouseScene'
import type { Launch } from './scenes/ExplorationScene'

export function mountGame(parent: HTMLElement, launch: Launch) {
  const neighbourhood = new NeighbourhoodScene(launch)
  const minimart = new MinimartScene(launch)
  const house = new HouseScene(launch)
  const scenes = { Neighbourhood: neighbourhood, Minimart: minimart, House: house }
  const first = scenes[launch.scene ?? 'Neighbourhood']
  let viewportObserver: ResizeObserver | undefined
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    backgroundColor: '#9caf7c',
    pixelArt: true,
    antialias: false,
    roundPixels: true,
    banner: false,
    input: { mouse: false, touch: false, keyboard: !launch.preview },
    // Reconnect and backgrounding can temporarily collapse the host. Keep the framebuffer nonzero.
    scale: { mode: Phaser.Scale.RESIZE, width: Math.max(1, parent.clientWidth), height: Math.max(1, parent.clientHeight),
      min: { width: 1, height: 1 } },
    scene: [first, ...Object.values(scenes).filter(scene => scene !== first)],
    callbacks: {
      postBoot: booted => {
        booted.canvas.setAttribute('aria-hidden', 'true')
        viewportObserver = new ResizeObserver(() => {
          const { clientWidth: width, clientHeight: height } = parent
          const size = booted.scale.gameSize
          if (width > 0 && height > 0 && (width !== size.width || height !== size.height)) {
            booted.scale.setParentSize(width, height)
          }
        })
        viewportObserver.observe(parent)
      },
    },
  })
  return () => {
    viewportObserver?.disconnect()
    neighbourhood.detach()
    minimart.detach()
    house.detach()
    game.destroy(true)
  }
}

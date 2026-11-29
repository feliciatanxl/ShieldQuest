export const shelfRows = [
  { x: 1.49, y: 2.10, w: 2.36, d: .65 },
  { x: 1.49, y: 4.05, w: 2.36, d: .65 },
  { x: 5.76, y: 2.13, w: 2.21, d: .65 },
]
export const fridge = { x: .65, y: .22, w: 3.42, d: .65 }
export const checkout = { x: 7.50, y: 5.02, w: 2.09, d: .78 }
export const display = { x: 5.38, y: 4.38, w: .90, d: .72 }
export const bag = { x: 4.91, y: 4.77, w: .35, d: .30 }
export const plants = [
  { x: .45, y: 6.60, w: .57, d: .58 },
  { x: 9.29, y: 7.09, w: .57, d: .58 },
]

export const shopFixtures = [...shelfRows, fridge, checkout, display, bag, ...plants]
import { residentFootprint } from './mapData'

export const shopResidents = { jun: { x: 4.83, y: 3.31 }, cashier: { x: 8.77, y: 4.32 } }
export const shopCollisions = [
  { x: 0, y: 0, w: 10, d: .14 }, { x: 0, y: 0, w: .14, d: 8 },
  ...shopFixtures, ...Object.values(shopResidents).map(residentFootprint),
]

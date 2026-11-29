import town from './maps/neighbourhood.tmj?raw'
import { loadMap } from './mapData'
export type { MapProp } from './mapData'

export const neighbourhood = loadMap(town)
export const groundColors = ["#a8bd83","#acc187","#aec28b","#a4b980","#d8cbbb","#dfd2bd","#dbcfbe","#d7c9b6","#878b98","#8a8e9b","#8d909d","#868a98","#dab8a5","#e2c3ab","#dcbba7","#e0bdac"]

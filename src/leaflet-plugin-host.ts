import type { HeatLayer, HeatLayerOptions } from 'leaflet'
import * as leaflet from 'leaflet'

type HeatLayerFactory = (
  latlngs: Array<[number, number, number]>,
  options?: HeatLayerOptions,
) => HeatLayer

// leaflet.heat attaches L.heatLayer to the global `L`, so expose a mutable
// copy before that module is evaluated (import order in HeatLayer.tsx).
export const L = { ...leaflet } as typeof leaflet & { heatLayer: HeatLayerFactory }
;(globalThis as unknown as { L: typeof L }).L = L

import type { Layer } from 'leaflet'

declare module 'leaflet' {
  interface HeatLayerOptions {
    radius?: number
    blur?: number
    maxZoom?: number
    max?: number
    minOpacity?: number
    gradient?: { [stop: string]: string }
  }

  interface HeatLayer extends Layer {
    setLatLngs(latlngs: Array<[number, number, number]>): this
    setOptions(options: HeatLayerOptions): this
    redraw(): this
  }
}

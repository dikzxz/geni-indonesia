import type { HeatLayer as HeatLayerInstance } from 'leaflet'
import { useEffect, useMemo, useRef } from 'react'
import { useMap } from 'react-leaflet'
import { L } from './leaflet-plugin-host'
import 'leaflet.heat'
import type { Hotspot } from './firms'
import { HEAT_GRADIENT } from './colors'

const PANE_NAME = 'heatPane'

function heatPoints(hotspots: Hotspot[]): Array<[number, number, number]> {
  let maxFrp = 0
  for (const h of hotspots) {
    const frp = Number.parseFloat(h.frp)
    if (Number.isFinite(frp) && frp > maxFrp) maxFrp = frp
  }
  return hotspots.map((h) => {
    const frp = Number.parseFloat(h.frp)
    if (!Number.isFinite(frp) || frp < 0 || maxFrp <= 0) return [h.lat, h.lng, 0.5]
    return [h.lat, h.lng, Math.min(1, 0.2 + 0.8 * (frp / maxFrp))]
  })
}

function radiusForZoom(zoom: number): { radius: number; blur: number } {
  const t = Math.min(Math.max(zoom - 5, 0), 10) / 10
  return { radius: Math.round(25 - 15 * t), blur: Math.round(20 - 12 * t) }
}

export default function HeatLayer({
  hotspots,
  visible,
}: {
  hotspots: Hotspot[]
  visible: boolean
}) {
  const map = useMap()
  const layerRef = useRef<HeatLayerInstance | null>(null)
  const points = useMemo(() => heatPoints(hotspots), [hotspots])

  useEffect(() => {
    let pane = map.getPane(PANE_NAME)
    if (!pane) {
      pane = map.createPane(PANE_NAME)
      pane.style.zIndex = '350'
      pane.style.pointerEvents = 'none'
    }
    const layer = L.heatLayer(points, {
      ...radiusForZoom(map.getZoom()),
      // keep the intensity factor at 1 for every zoom we use (the plugin
      // would otherwise dim values by 2^-(maxZoom - zoom)), so the
      // 0.2-1.0 FRP intensity maps straight onto the gradient stops
      maxZoom: map.getMinZoom(),
      gradient: HEAT_GRADIENT,
      max: 1,
    })
    map.addLayer(layer)
    // leaflet.heat appends its canvas to overlayPane; move it into the pane
    // below markers (600) so clusters and popups stay on top and clickable.
    const canvas = map.getPanes().overlayPane.querySelector('canvas.leaflet-heatmap-layer')
    if (canvas) pane.appendChild(canvas)
    layerRef.current = layer

    const onZoomEnd = () => layer.setOptions(radiusForZoom(map.getZoom()))
    map.on('zoomend', onZoomEnd)

    return () => {
      map.off('zoomend', onZoomEnd)
      layerRef.current = null
      // the plugin's onRemove expects the canvas inside overlayPane
      if (canvas) map.getPanes().overlayPane.appendChild(canvas)
      map.removeLayer(layer)
    }
  }, [map])

  useEffect(() => {
    layerRef.current?.setLatLngs(points)
  }, [points])

  useEffect(() => {
    map.getPane(PANE_NAME)?.style.setProperty('display', visible ? '' : 'none')
  }, [visible, map])

  return null
}

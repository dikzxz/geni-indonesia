import { useEffect, useMemo, useState } from 'react'
import { DomUtil } from 'leaflet'
import { GeoJSON as GeoJSONLayer, Popup, useMap } from 'react-leaflet'
import { createPM25Interpolator, pm25Category, pm25Color, type PM25Point } from './pm25'
import { INDONESIA_BOUNDARY } from './indonesia-boundary'

const PANE_NAME = 'pm25Pane'
const BOUNDARY_PANE = 'pm25BoundaryPane'
const PIXEL_STEP = 4

export default function PM25Layer({ points }: { points: PM25Point[] }) {
  const map = useMap()
  if (!map.getPane(BOUNDARY_PANE)) {
    const pane = map.createPane(BOUNDARY_PANE)
    pane.style.zIndex = '410'
    pane.style.pointerEvents = 'none'
  }
  const interpolate = useMemo(() => createPM25Interpolator(points), [points])
  const [sample, setSample] = useState<{ lat: number; lng: number; value: number } | null>(null)

  useEffect(() => {
    let pane = map.getPane(PANE_NAME)
    if (!pane) {
      pane = map.createPane(PANE_NAME)
      pane.style.zIndex = '300'
      pane.style.pointerEvents = 'none'
    }
    const canvas = document.createElement('canvas')
    canvas.className = 'pm25-canvas'
    canvas.style.position = 'absolute'
    canvas.style.left = '0'
    canvas.style.top = '0'
    canvas.style.opacity = '0.75'
    canvas.style.pointerEvents = 'none'
    pane.appendChild(canvas)
    map.attributionControl.addAttribution('Data kualitas udara: Open-Meteo (CAMS)')

    const draw = () => {
      const size = map.getSize()
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.round(size.x * dpr))
      canvas.height = Math.max(1, Math.round(size.y * dpr))
      canvas.style.width = `${size.x}px`
      canvas.style.height = `${size.y}px`
      DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]))
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.scale(dpr, dpr)
      const width = Math.max(1, Math.ceil(size.x / PIXEL_STEP))
      const height = Math.max(1, Math.ceil(size.y / PIXEL_STEP))
      const lowResolution = document.createElement('canvas')
      lowResolution.width = width
      lowResolution.height = height
      const lowContext = lowResolution.getContext('2d')
      if (!lowContext) return
      const image = lowContext.createImageData(width, height)
      for (let py = 0; py < height; py += 1) {
        for (let px = 0; px < width; px += 1) {
          const { lat, lng } = map.containerPointToLatLng([
            Math.min(px * PIXEL_STEP + PIXEL_STEP / 2, size.x),
            Math.min(py * PIXEL_STEP + PIXEL_STEP / 2, size.y),
          ])
          const value = interpolate(lat, lng) ?? 0
          const [r, g, b] = pm25Color(Math.min(value, 300))
          const offset = (py * width + px) * 4
          image.data[offset] = r
          image.data[offset + 1] = g
          image.data[offset + 2] = b
          image.data[offset + 3] = 255
        }
      }
      lowContext.putImageData(image, 0, 0)
      ctx.clearRect(0, 0, size.x, size.y)
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(lowResolution, 0, 0, size.x, size.y)
      console.debug(`[PM2.5] Canvas ${canvas.width}x${canvas.height} (DPR ${dpr}) / map ${size.x}x${size.y}`)
    }

    let frame = 0
    const scheduleDraw = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(draw)
    }
    draw()
    map.on('moveend zoomend resize', scheduleDraw)
    const onClick = (event: { latlng: { lat: number; lng: number } }) => {
      const { lat, lng } = event.latlng
      const value = interpolate(lat, lng)
      setSample(value === null ? null : { lat, lng, value })
    }
    map.on('click', onClick)

    return () => {
      cancelAnimationFrame(frame)
      map.off('moveend zoomend resize', scheduleDraw)
      map.off('click', onClick)
      map.attributionControl.removeAttribution('Data kualitas udara: Open-Meteo (CAMS)')
      pane?.removeChild(canvas)
      setSample(null)
    }
  }, [map, interpolate])

  return (
    <>
      <GeoJSONLayer
        data={INDONESIA_BOUNDARY}
        pane={BOUNDARY_PANE}
        interactive={false}
        style={{ color: '#ffffff', weight: 1, opacity: 0.8, fill: false }}
      />
      {sample && (
        <Popup position={[sample.lat, sample.lng]}>
          <div className="text-sm leading-5">
            <strong>PM2.5: {sample.value.toFixed(1)} µg/m³</strong>
            <div>{pm25Category(sample.value)}</div>
          </div>
        </Popup>
      )}
    </>
  )
}

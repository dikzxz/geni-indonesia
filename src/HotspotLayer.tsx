import { divIcon, type DivIcon, type Map as LeafletMap } from 'leaflet'
import { useEffect, useMemo, useState } from 'react'
import { Marker, useMap } from 'react-leaflet'
import Supercluster from 'supercluster'
import type { Hotspot } from './firms'
import { clusterCategory, FIRE_COLORS, MAP_OVERLAY_COLORS } from './colors'

type ViewState = {
  bounds: [number, number, number, number]
  zoom: number
}

function readView(map: LeafletMap): ViewState {
  const bounds = map.getBounds()
  return {
    bounds: [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
    zoom: Math.floor(map.getZoom()),
  }
}

const FIRE_ICON = divIcon({
  className: '',
  html: `<div style="width:28px;height:28px;border-radius:50%;background:var(--map-white);box-shadow:var(--marker-shadow);display:flex;align-items:center;justify-content:center"><svg viewBox="0 0 24 24" width="18" height="18" xmlns="http://www.w3.org/2000/svg"><path d="M12 2c0 0-1.5 2.5-3.5 5S6 12 6 14.5C6 18 8.7 21 12 21s6-3 6-6.5c0-3-1.5-5.5-3.5-8S12 2 12 2z" fill="${FIRE_COLORS.outer}"/><path d="M12 13c-1.5 1.4-2.7 2.6-2.7 4.1 0 1.6 1.2 2.8 2.7 2.8s2.7-1.2 2.7-2.8c0-1.5-1.2-2.7-2.7-4.1z" fill="${FIRE_COLORS.inner}"/></svg></div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
})

const clusterIconCache = new Map<number, DivIcon>()

function clusterIcon(count: number): DivIcon {
  const cached = clusterIconCache.get(count)
  if (cached !== undefined) return cached
  const { color, textColor } = clusterCategory(count)
  const icon = divIcon({
    className: '',
    html: `<div role="img" aria-label="${count} titik panas dalam cluster" title="${count} titik panas dalam cluster" style="width:40px;height:40px;border-radius:50%;background:${color};border:2px solid ${MAP_OVERLAY_COLORS.clusterOutline};box-shadow:var(--marker-shadow);display:flex;align-items:center;justify-content:center;color:${textColor};font:700 12px/1 system-ui,sans-serif">${count}</div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  })
  clusterIconCache.set(count, icon)
  return icon
}

export default function HotspotLayer({
  hotspots,
  onSelect,
}: {
  hotspots: Hotspot[]
  onSelect: (hotspot: Hotspot | null) => void
}) {
  const map = useMap()

  const index = useMemo(() => {
    const points = hotspots.map((h, i) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [h.lng, h.lat] },
      properties: { index: i },
    }))
    return new Supercluster<{ index: number }>({ radius: 60, maxZoom: 14 }).load(points)
  }, [hotspots])

  const [view, setView] = useState<ViewState>(() => readView(map))

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        setView(readView(map))
      }, 150)
    }
    map.on('moveend', update)
    map.on('zoomend', update)
    return () => {
      map.off('moveend', update)
      map.off('zoomend', update)
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [map])

  const clusters = useMemo(() => index.getClusters(view.bounds, view.zoom), [index, view])

  return (
    <>
      {clusters.map((feature) => {
        const [lng, lat] = feature.geometry.coordinates
        if ('cluster' in feature.properties) {
          const { cluster_id: clusterId, point_count: pointCount } = feature.properties
          return (
            <Marker
              key={`cluster-${clusterId}`}
              position={[lat, lng]}
              icon={clusterIcon(pointCount)}
              eventHandlers={{
                click: () => {
                  onSelect(null)
                  map.flyTo([lat, lng], index.getClusterExpansionZoom(clusterId))
                },
              }}
            />
          )
        }
        const hotspot = hotspots[feature.properties.index]
        return (
          <Marker
            key={`point-${feature.properties.index}`}
            position={[lat, lng]}
            icon={FIRE_ICON}
            eventHandlers={{ click: () => onSelect(hotspot) }}
          />
        )
      })}
    </>
  )
}

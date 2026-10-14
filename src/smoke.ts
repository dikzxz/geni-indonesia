import { requestNominatim } from './nominatim'
import { destinationPoint, windMovementBearing } from './wind'

export type SmokeSource = {
  id: string
  lat: number
  lng: number
  hotspotCount: number
  totalFrp: number
}

export type HourlyWind = { speedKmh: number; directionFrom: number }
export type SmokeWindTrack = { source: SmokeSource; hours: HourlyWind[] }
export type SmokeRoutePoint = SmokeSource & {
  hour: number
  bearing: number
  speedKmh: number
  distanceKm: number
}
export type SmokePrediction = {
  source: SmokeSource
  hours: number
  route: SmokeRoutePoint[]
  polygon: Array<[number, number]>
  averageSpeedKmh: number
  direction: number
}
export type SmokePlace = { name: string; region: string }

const SMOKE_WIND_CACHE_KEY = 'smoke-hourly-wind:'
const SMOKE_WIND_CACHE_TTL = 30 * 60 * 1000
const SMOKE_PLACE_CACHE_PREFIX = 'smoke-place:'
const SMOKE_PLACE_CACHE_TTL = 24 * 60 * 60 * 1000
const BATCH_SIZE = 80
const BATCH_DELAY_MS = 250
const RETRY_DELAY_MS = 1_500
const REQUEST_TIMEOUT_MS = 20_000
const CONE_HALF_ANGLE = 10 * Math.PI / 180

function smokeCacheKey(sources: SmokeSource[]) {
  return SMOKE_WIND_CACHE_KEY + sources.map(({ id, hotspotCount, totalFrp }) => `${id}:${hotspotCount}:${Math.round(totalFrp)}`).sort().join('|')
}

function readSmokeWindCache(key: string): SmokeWindTrack[] | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const cached = JSON.parse(raw) as { savedAt?: number; tracks?: SmokeWindTrack[] }
    if (!Array.isArray(cached.tracks) || typeof cached.savedAt !== 'number') return null
    return Date.now() - cached.savedAt <= SMOKE_WIND_CACHE_TTL ? cached.tracks : null
  } catch {
    return null
  }
}

function writeSmokeWindCache(key: string, tracks: SmokeWindTrack[]) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), tracks }))
  } catch {
    // sessionStorage may be unavailable or full.
  }
}

async function fetchWindBatch(sources: SmokeSource[]): Promise<SmokeWindTrack[]> {
  const params = new URLSearchParams({
    latitude: sources.map(({ lat }) => String(lat)).join(','),
    longitude: sources.map(({ lng }) => String(lng)).join(','),
    hourly: 'wind_speed_10m,wind_direction_10m',
    forecast_hours: '25',
    wind_speed_unit: 'kmh',
  })
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: controller.signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const raw: unknown = await response.json()
    const rows = Array.isArray(raw) ? raw : [raw]
    return sources.flatMap((source, index) => {
      const row = rows[index] as { hourly?: { wind_speed_10m?: Array<number | null>; wind_direction_10m?: Array<number | null> } } | undefined
      const speeds = row?.hourly?.wind_speed_10m
      const directions = row?.hourly?.wind_direction_10m
      if (!speeds || !directions) return []
      const hours: HourlyWind[] = []
      let previous: HourlyWind | null = null
      for (let hour = 1; hour <= 24; hour += 1) {
        const speedKmh = speeds[hour]
        const directionFrom = directions[hour]
        if (typeof speedKmh === 'number' && Number.isFinite(speedKmh) && typeof directionFrom === 'number' && Number.isFinite(directionFrom)) {
          previous = { speedKmh, directionFrom }
        }
        if (previous) hours.push(previous)
      }
      return hours.length === 24 ? [{ source, hours }] : []
    })
  } finally {
    clearTimeout(timeout)
  }
}

export async function loadHourlySmokeWinds(sources: SmokeSource[], bypassCache = false): Promise<SmokeWindTrack[]> {
  if (!sources.length) return []
  const cacheKey = smokeCacheKey(sources)
  const cached = bypassCache ? null : readSmokeWindCache(cacheKey)
  if (cached) return cached

  const tracks: SmokeWindTrack[] = []
  for (let start = 0; start < sources.length; start += BATCH_SIZE) {
    const batch = sources.slice(start, start + BATCH_SIZE)
    let result: SmokeWindTrack[] | null = null
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      try {
        result = await fetchWindBatch(batch)
        break
      } catch {
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
      }
    }
    if (result) tracks.push(...result)
    if (start + BATCH_SIZE < sources.length) await new Promise((resolve) => setTimeout(resolve, BATCH_DELAY_MS))
  }
  if (!tracks.length) throw new Error('Data angin per jam tidak tersedia. Coba lagi nanti.')
  writeSmokeWindCache(cacheKey, tracks)
  return tracks
}

export function initialBearing(from: { lat: number; lng: number }, to: { lat: number; lng: number }) {
  const radians = Math.PI / 180
  const lat1 = from.lat * radians
  const lat2 = to.lat * radians
  const deltaLng = (to.lng - from.lng) * radians
  const y = Math.sin(deltaLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng)
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360
}

export function buildSmokePrediction(track: SmokeWindTrack, hours: number): SmokePrediction | null {
  const route: SmokeRoutePoint[] = [{ ...track.source, hour: 0, bearing: 0, speedKmh: 0, distanceKm: 0 }]
  let current = { lat: track.source.lat, lng: track.source.lng }
  let traveled = 0
  const selectedHours = Math.min(Math.max(hours, 1), 24)
  const bearings: number[] = []
  let speedTotal = 0
  for (let index = 0; index < selectedHours; index += 1) {
    const wind = track.hours[index]
    const bearing = windMovementBearing(wind.directionFrom)
    current = destinationPoint(current, bearing, Math.max(0, wind.speedKmh))
    traveled += Math.max(0, wind.speedKmh)
    bearings.push(bearing)
    speedTotal += wind.speedKmh
    route.push({ ...track.source, lat: current.lat, lng: current.lng, hour: index + 1, bearing, speedKmh: wind.speedKmh, distanceKm: traveled })
  }
  if (traveled < 0.05) return null

  const sideA: Array<[number, number]> = []
  const sideB: Array<[number, number]> = []
  for (const point of route) {
    const widthKm = Math.max(0.08, point.distanceKm * Math.tan(CONE_HALF_ANGLE))
    const bearing = point.hour === 0 ? route[1].bearing : point.bearing
    const left = destinationPoint(point, (bearing + 270) % 360, widthKm)
    const right = destinationPoint(point, (bearing + 90) % 360, widthKm)
    sideA.push([left.lat, left.lng])
    sideB.push([right.lat, right.lng])
  }
  const polygon = [...sideA, ...sideB.reverse(), sideA[0]]
  const sinMean = bearings.reduce((sum, bearing) => sum + Math.sin(bearing * Math.PI / 180), 0)
  const cosMean = bearings.reduce((sum, bearing) => sum + Math.cos(bearing * Math.PI / 180), 0)
  const direction = (Math.atan2(sinMean, cosMean) * 180 / Math.PI + 360) % 360
  return { source: track.source, hours: selectedHours, route, polygon, averageSpeedKmh: speedTotal / selectedHours, direction }
}

export function smokeRouteSamples(prediction: SmokePrediction, maxSamples = 4) {
  const forward = prediction.route.filter((point) => point.hour > 0)
  if (!forward.length) return []
  const samples: SmokeRoutePoint[] = []
  for (let index = 1; index <= maxSamples; index += 1) {
    const routeIndex = Math.min(forward.length - 1, Math.ceil((index / maxSamples) * forward.length) - 1)
    const point = forward[routeIndex]
    if (!samples.some((sample) => sample.hour === point.hour)) samples.push(point)
  }
  return samples
}

export function smokeArrowPolygon(point: SmokeRoutePoint): Array<[number, number]> {
  const tip = { lat: point.lat, lng: point.lng }
  const base = destinationPoint(tip, (point.bearing + 180) % 360, 2.2)
  const left = destinationPoint(base, (point.bearing + 90) % 360, 0.9)
  const right = destinationPoint(base, (point.bearing + 270) % 360, 0.9)
  return [[tip.lat, tip.lng], [left.lat, left.lng], [right.lat, right.lng]]
}

export function windDirectionLabel(bearing: number) {
  const directions = ['utara', 'timur laut', 'timur', 'tenggara', 'selatan', 'barat daya', 'barat', 'barat laut']
  return directions[Math.round(bearing / 45) % 8]
}

export async function reverseSmokeArea(lat: number, lng: number, signal?: AbortSignal): Promise<SmokePlace> {
  const roundedLat = Math.round(lat * 10) / 10
  const roundedLng = Math.round(lng * 10) / 10
  const key = `${SMOKE_PLACE_CACHE_PREFIX}${roundedLat}:${roundedLng}`
  try {
    const raw = sessionStorage.getItem(key)
    if (raw) {
      const cached = JSON.parse(raw) as { savedAt?: number; place?: SmokePlace }
      if (cached.place && typeof cached.savedAt === 'number' && Date.now() - cached.savedAt < SMOKE_PLACE_CACHE_TTL) return cached.place
    }
  } catch {
    // Continue to Nominatim if the session cache is unavailable.
  }
  const params = new URLSearchParams({ format: 'jsonv2', lat: String(lat), lon: String(lng), zoom: '10', addressdetails: '1' })
  const result = await requestNominatim<{ display_name?: string; address?: Record<string, string> }>(`https://nominatim.openstreetmap.org/reverse?${params}`, signal ?? new AbortController().signal)
  const address = result.address ?? {}
  const place: SmokePlace = {
    name: address.city || address.town || address.municipality || address.county || address.village || address.suburb || result.display_name?.split(',')[0] || 'Wilayah tidak teridentifikasi',
    region: address.state || address.province || address.region || '',
  }
  try {
    sessionStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), place }))
  } catch {
    // sessionStorage may be unavailable or full.
  }
  return place
}

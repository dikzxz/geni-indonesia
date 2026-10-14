export type WindPoint = { lat: number; lng: number; u: number; v: number }

const EARTH_RADIUS_KM = 6371.0088

export function windMovementBearing(directionFrom: number): number {
  return (directionFrom + 180) % 360
}

export function destinationPoint(start: { lat: number; lng: number }, bearingDeg: number, distanceKm: number) {
  const angularDistance = distanceKm / EARTH_RADIUS_KM
  const bearing = bearingDeg * Math.PI / 180
  const latitude1 = start.lat * Math.PI / 180
  const longitude1 = start.lng * Math.PI / 180
  const latitude2 = Math.asin(Math.sin(latitude1) * Math.cos(angularDistance) + Math.cos(latitude1) * Math.sin(angularDistance) * Math.cos(bearing))
  const longitude2 = longitude1 + Math.atan2(Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(latitude1), Math.cos(angularDistance) - Math.sin(latitude1) * Math.sin(latitude2))
  return { lat: latitude2 * 180 / Math.PI, lng: ((longitude2 * 180 / Math.PI + 540) % 360) - 180 }
}

const CACHE_KEY = 'open-meteo-wind-grid'
const CACHE_TTL_MS = 60 * 60 * 1000
const GRID_STEP = 2
const BATCH_SIZE = 80
const BATCH_DELAY_MS = 300
const RETRY_DELAY_MS = 1_500
const REQUEST_TIMEOUT_MS = 20_000

export const WIND_GRID: Array<{ lat: number; lng: number }> = []
for (let lat = -11; lat <= 6; lat += GRID_STEP) {
  for (let lng = 95; lng <= 141; lng += GRID_STEP) WIND_GRID.push({ lat, lng })
}

export function readWindCache(): WindPoint[] | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { savedAt?: number; points?: WindPoint[] }
    if (!Array.isArray(parsed.points) || typeof parsed.savedAt !== 'number') return null
    if (Date.now() - parsed.savedAt > CACHE_TTL_MS) return null
    return parsed.points
  } catch {
    return null
  }
}

function writeWindCache(points: WindPoint[]) {
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), points }))
  } catch {
    // sessionStorage unavailable or quota exceeded
  }
}

// Open-Meteo's free tier is for non-commercial use only.
async function fetchBatch(locations: Array<{ lat: number; lng: number }>): Promise<WindPoint[]> {
  const params = new URLSearchParams({
    latitude: locations.map(({ lat }) => lat).join(','),
    longitude: locations.map(({ lng }) => lng).join(','),
    current: 'wind_speed_10m,wind_direction_10m',
    wind_speed_unit: 'ms',
  })
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const result: unknown = await response.json()
    const rows = Array.isArray(result) ? result : [result]
    return locations.flatMap((location, index) => {
      const row = rows[index] as {
        current?: { wind_speed_10m?: number | null; wind_direction_10m?: number | null }
      } | undefined
      const speed = row?.current?.wind_speed_10m
      const direction = row?.current?.wind_direction_10m
      if (typeof speed !== 'number' || !Number.isFinite(speed) || typeof direction !== 'number' || !Number.isFinite(direction)) return []
      const radians = (direction * Math.PI) / 180
      return [{
        ...location,
        u: -speed * Math.sin(radians),
        v: -speed * Math.cos(radians),
      }]
    })
  } finally {
    clearTimeout(timeout)
  }
}

export async function loadWindGrid(bypassCache = false): Promise<WindPoint[]> {
  const cached = bypassCache ? null : readWindCache()
  if (cached) return cached

  const points: WindPoint[] = []
  for (let start = 0; start < WIND_GRID.length; start += BATCH_SIZE) {
    const batch = WIND_GRID.slice(start, start + BATCH_SIZE)
    let result: WindPoint[] | null = null
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      try {
        result = await fetchBatch(batch)
        break
      } catch {
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
      }
    }
    if (result) points.push(...result)
    if (start + BATCH_SIZE < WIND_GRID.length) {
      await new Promise((resolve) => setTimeout(resolve, BATCH_DELAY_MS))
    }
  }

  if (!points.length) {
    throw new Error('Data angin gagal dimuat. Periksa koneksi internet lalu coba aktifkan kembali.')
  }
  const filled = fillMissingWindPoints(points)
  writeWindCache(filled)
  return filled
}

function fillMissingWindPoints(points: WindPoint[]): WindPoint[] {
  const latCount = Math.floor((6 - -11) / GRID_STEP) + 1
  const lngCount = Math.floor((141 - 95) / GRID_STEP) + 1
  const grid: Array<WindPoint | undefined> = Array(latCount * lngCount)
  for (const point of points) {
    const row = Math.round((point.lat + 11) / GRID_STEP)
    const col = Math.round((point.lng - 95) / GRID_STEP)
    if (row >= 0 && row < latCount && col >= 0 && col < lngCount) {
      grid[row * lngCount + col] = point
    }
  }
  const valid = grid.flatMap((point, index) => point ? [{
    row: Math.floor(index / lngCount),
    col: index % lngCount,
    point,
  }] : [])
  return grid.map((point, index) => {
    if (point) return point
    const row = Math.floor(index / lngCount)
    const col = index % lngCount
    const nearest = valid.map((candidate) => ({
      point: candidate.point,
      distance: (candidate.row - row) ** 2 + (candidate.col - col) ** 2,
    })).sort((a, b) => a.distance - b.distance).slice(0, 4)
    let u = 0
    let v = 0
    let totalWeight = 0
    for (const candidate of nearest) {
      const weight = candidate.distance === 0 ? Number.MAX_SAFE_INTEGER : 1 / candidate.distance
      u += candidate.point.u * weight
      v += candidate.point.v * weight
      totalWeight += weight
    }
    return {
      lat: -11 + row * GRID_STEP,
      lng: 95 + col * GRID_STEP,
      u: totalWeight ? u / totalWeight : 0,
      v: totalWeight ? v / totalWeight : 0,
    }
  })
}

export function createWindInterpolator(points: WindPoint[]) {
  const latCount = Math.floor((6 - -11) / GRID_STEP) + 1
  const lngCount = Math.floor((141 - 95) / GRID_STEP) + 1
  const values: Array<WindPoint | undefined> = Array(latCount * lngCount)
  for (const point of points) {
    const row = Math.round((point.lat + 11) / GRID_STEP)
    const col = Math.round((point.lng - 95) / GRID_STEP)
    if (row >= 0 && row < latCount && col >= 0 && col < lngCount) values[row * lngCount + col] = point
  }
  return (lat: number, lng: number) => {
    const y = Math.min(Math.max((lat + 11) / GRID_STEP, 0), latCount - 1)
    const x = Math.min(Math.max((lng - 95) / GRID_STEP, 0), lngCount - 1)
    const y0 = Math.floor(y)
    const x0 = Math.floor(x)
    const y1 = Math.min(y0 + 1, latCount - 1)
    const x1 = Math.min(x0 + 1, lngCount - 1)
    const ty = y - y0
    const tx = x - x0
    const corners = [
      [y0 * lngCount + x0, (1 - ty) * (1 - tx)],
      [y0 * lngCount + x1, (1 - ty) * tx],
      [y1 * lngCount + x0, ty * (1 - tx)],
      [y1 * lngCount + x1, ty * tx],
    ] as const
    let u = 0
    let v = 0
    for (const [index, weight] of corners) {
      const point = values[index]
      if (point) {
        u += point.u * weight
        v += point.v * weight
      }
    }
    return { u, v }
  }
}

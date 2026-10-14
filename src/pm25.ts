import { AQI_BREAKPOINTS, AQI_COLORS } from './colors'

export type PM25Point = { lat: number; lng: number; value: number | null }

const CACHE_KEY = 'open-meteo-pm25-grid'
const CACHE_TTL_MS = 60 * 60 * 1000
const GRID_STEP = 1.5
const BATCH_SIZE = 80
const BATCH_DELAY_MS = 300
const RETRY_DELAY_MS = 1_500
const REQUEST_TIMEOUT_MS = 20_000

export const PM25_GRID = (() => {
  const points: Array<{ lat: number; lng: number }> = []
  for (let lat = -11; lat <= 6; lat += GRID_STEP) {
    for (let lng = 95; lng <= 141; lng += GRID_STEP) points.push({ lat, lng })
  }
  return points
})()

export function readPM25Cache(): PM25Point[] | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { savedAt?: number; points?: PM25Point[] }
    if (!Array.isArray(parsed.points) || typeof parsed.savedAt !== 'number') return null
    if (Date.now() - parsed.savedAt > CACHE_TTL_MS) return null
    return parsed.points
  } catch {
    return null
  }
}

function writePM25Cache(points: PM25Point[]) {
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), points }))
  } catch {
    // sessionStorage unavailable or quota exceeded
  }
}

// Open-Meteo Air Quality API free tier is for non-commercial use.
async function fetchBatch(locations: typeof PM25_GRID): Promise<PM25Point[]> {
  const params = new URLSearchParams({
    latitude: locations.map(({ lat }) => lat).join(','),
    longitude: locations.map(({ lng }) => lng).join(','),
    current: 'pm2_5',
  })
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?${params}`, {
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const result: unknown = await response.json()
    const rows = Array.isArray(result) ? result : [result]
    return locations.map((location, index) => {
      const row = rows[index] as { current?: { pm2_5?: number | null } } | undefined
      const value = row?.current?.pm2_5
      return {
        ...location,
        value: typeof value === 'number' && Number.isFinite(value) ? value : null,
      }
    })
  } finally {
    clearTimeout(timeout)
  }
}

function logGrid(points: PM25Point[], source: string) {
  const valid = points.flatMap((point) => point.value === null ? [] : [point.value])
  console.info(`[PM2.5] Grid valid: ${valid.length}/${PM25_GRID.length} (${source})`)
  if (valid.length) {
    console.info(`[PM2.5] Rentang nilai: min ${Math.min(...valid).toFixed(1)}, max ${Math.max(...valid).toFixed(1)} µg/m³`)
  }
}

export async function loadPM25Grid(bypassCache = false): Promise<PM25Point[]> {
  const cached = bypassCache ? null : readPM25Cache()
  if (cached) {
    logGrid(cached, 'cache')
    return cached
  }

  const points: PM25Point[] = []
  let successfulBatches = 0
  for (let start = 0; start < PM25_GRID.length; start += BATCH_SIZE) {
    const batch = PM25_GRID.slice(start, start + BATCH_SIZE)
    const batchNumber = Math.floor(start / BATCH_SIZE) + 1
    let loaded: PM25Point[] | null = null
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      try {
        loaded = await fetchBatch(batch)
        break
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error'
        const status = message.match(/HTTP (\d+)/)?.[1] ?? 'n/a'
        console.warn(`[PM2.5] Batch ${batchNumber} failed (HTTP ${status}), attempt ${attempt + 1}/3`)
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
      }
    }
    if (loaded) {
      points.push(...loaded)
      successfulBatches += 1
    }
    if (start + BATCH_SIZE < PM25_GRID.length) {
      await new Promise((resolve) => setTimeout(resolve, BATCH_DELAY_MS))
    }
  }
  if (successfulBatches === 0 || !points.some((point) => point.value !== null)) {
    throw new Error('Data kualitas udara gagal dimuat. Periksa koneksi internet lalu coba lagi.')
  }
  writePM25Cache(points)
  logGrid(points, 'API')
  return points
}

export function createPM25Interpolator(points: PM25Point[]) {
  const latCount = Math.floor((6 - -11) / GRID_STEP) + 1
  const lngCount = Math.floor((141 - 95) / GRID_STEP) + 1
  const values: Array<number | null> = Array(latCount * lngCount).fill(null)
  for (const point of points) {
    if (point.value === null) continue
    const row = Math.round((point.lat + 11) / GRID_STEP)
    const col = Math.round((point.lng - 95) / GRID_STEP)
    if (row >= 0 && row < latCount && col >= 0 && col < lngCount) {
      values[row * lngCount + col] = point.value
    }
  }

  const valid = values.flatMap((value, index) => value === null ? [] : [{
    row: Math.floor(index / lngCount),
    col: index % lngCount,
    value,
  }])
  for (let row = 0; row < latCount; row += 1) {
    for (let col = 0; col < lngCount; col += 1) {
      const index = row * lngCount + col
      if (values[index] !== null) continue
      const nearest = valid
        .map((point) => ({
          value: point.value,
          distance: (point.row - row) ** 2 + (point.col - col) ** 2,
        }))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 4)
      let weighted = 0
      let totalWeight = 0
      for (const point of nearest) {
        const weight = point.distance === 0 ? Number.MAX_SAFE_INTEGER : 1 / point.distance
        weighted += point.value * weight
        totalWeight += weight
      }
      values[index] = totalWeight > 0 ? weighted / totalWeight : 0
    }
  }
  return (lat: number, lng: number): number | null => {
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
    let weighted = 0
    let totalWeight = 0
    for (const [index, weight] of corners) {
      const value = values[index]
      if (value !== null && value !== undefined) {
        weighted += value * weight
        totalWeight += weight
      }
    }
    return totalWeight > 0 ? weighted / totalWeight : null
  }
}

export function pm25Category(value: number) {
  let index = 0
  for (let i = 1; i < AQI_BREAKPOINTS.length; i += 1) {
    if (value >= AQI_BREAKPOINTS[i]) index = i
  }
  return AQI_COLORS[index].label
}

function hexToRgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as [number, number, number]
}

export function pm25Color(value: number): [number, number, number] {
  let index = 0
  while (index < AQI_BREAKPOINTS.length - 1 && value >= AQI_BREAKPOINTS[index + 1]) index += 1
  if (index === AQI_BREAKPOINTS.length - 1) return hexToRgb(AQI_COLORS[index].color)
  const from = AQI_BREAKPOINTS[index]
  const to = AQI_BREAKPOINTS[index + 1]
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1)
  const a = hexToRgb(AQI_COLORS[index].color)
  const b = hexToRgb(AQI_COLORS[index + 1].color)
  return [0, 1, 2].map((channel) => Math.round(a[channel] * (1 - t) + b[channel] * t)) as [number, number, number]
}

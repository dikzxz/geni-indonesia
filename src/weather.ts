type CachedTemperature = { savedAt: number; temperature: number }

const CACHE_PREFIX = 'open-meteo-current-temperature:'
const CACHE_TTL_MS = 30 * 60 * 1000
const pending = new Map<string, Promise<number>>()

function cacheKey(lat: number, lng: number) {
  return `${CACHE_PREFIX}${Math.round(lat * 2) / 2}:${Math.round(lng * 2) / 2}`
}

export async function currentTemperature(lat: number, lng: number): Promise<number> {
  const key = cacheKey(lat, lng)
  try {
    const cached = sessionStorage.getItem(key)
    if (cached) {
      const parsed = JSON.parse(cached) as CachedTemperature
      if (Date.now() - parsed.savedAt < CACHE_TTL_MS) return parsed.temperature
    }
  } catch {
    // Continue to live data if sessionStorage is unavailable or invalid.
  }
  const existing = pending.get(key)
  if (existing) return existing

  const request = (async () => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 10_000)
    try {
      const params = new URLSearchParams({
        latitude: String(lat),
        longitude: String(lng),
        current: 'temperature_2m',
      })
      const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: controller.signal })
      if (!response.ok) throw new Error('Data cuaca tidak tersedia saat ini.')
      const result = await response.json() as { current?: { temperature_2m?: number | null } }
      const temperature = result.current?.temperature_2m
      if (typeof temperature !== 'number' || !Number.isFinite(temperature)) throw new Error('Suhu untuk wilayah ini belum tersedia.')
      try {
        sessionStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), temperature } satisfies CachedTemperature))
      } catch {
        // sessionStorage may be unavailable or full.
      }
      return temperature
    } finally {
      clearTimeout(timeout)
    }
  })()
  pending.set(key, request)
  try {
    return await request
  } finally {
    pending.delete(key)
  }
}

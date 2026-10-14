export type Hotspot = {
  lat: number
  lng: number
  acqDate: string
  wibTime: string
  confidence: 'low' | 'nominal' | 'high'
  frp: string
  satellite: string
  dayNight: string
}

export const INDONESIA_BOUNDS = {
  south: -11.5,
  west: 94,
  north: 6.5,
  east: 141.5,
} as const

export const RANGE_OPTIONS = [
  { days: 1, label: '24 jam' },
  { days: 2, label: '48 jam' },
  { days: 5, label: '5 hari' },
] as const

export const DEFAULT_RANGE = RANGE_OPTIONS[0].days

const CACHE_PREFIX = 'firms-hotspots:'
const CACHE_TTL_MS = 30 * 60 * 1000
const REQUEST_TIMEOUT_MS = 10_000

export function readHotspotCache(rangeDays: number): Hotspot[] | null {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + rangeDays)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { savedAt?: number; hotspots?: Hotspot[] }
    if (!Array.isArray(parsed.hotspots) || typeof parsed.savedAt !== 'number') return null
    if (Date.now() - parsed.savedAt > CACHE_TTL_MS) return null
    return parsed.hotspots
  } catch {
    return null
  }
}

export function readStaleHotspotCache(rangeDays: number): Hotspot[] | null {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + rangeDays)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { savedAt?: number; hotspots?: Hotspot[] }
    return Array.isArray(parsed.hotspots) && typeof parsed.savedAt === 'number' ? parsed.hotspots : null
  } catch {
    return null
  }
}

export function writeHotspotCache(rangeDays: number, hotspots: Hotspot[]): void {
  try {
    sessionStorage.setItem(
      CACHE_PREFIX + rangeDays,
      JSON.stringify({ savedAt: Date.now(), hotspots }),
    )
  } catch {
    // sessionStorage unavailable or quota exceeded
  }
}

function toConfidence(value: string): Hotspot['confidence'] {
  const v = value.trim().toLowerCase()
  if (v.startsWith('l')) return 'low'
  if (v.startsWith('h')) return 'high'
  return 'nominal'
}

function toWib(acqTime: string): string {
  const raw = acqTime.trim().padStart(4, '0')
  const hours = Number(raw.slice(0, 2))
  const minutes = Number(raw.slice(2, 4))
  const total = (hours * 60 + minutes + 7 * 60) % (24 * 60)
  const h = Math.floor(total / 60)
    .toString()
    .padStart(2, '0')
  const m = (total % 60).toString().padStart(2, '0')
  return `${h}:${m}`
}

export function parseHotspots(csv: string): Hotspot[] {
  const lines = csv.trim().split(/\r?\n/)
  if (lines.length < 2) return []
  const header = lines[0].split(',').map((col) => col.trim().toLowerCase())
  const col = (name: string) => header.indexOf(name)
  const iLat = col('latitude')
  const iLng = col('longitude')
  const iDate = col('acq_date')
  const iTime = col('acq_time')
  const iConf = col('confidence')
  const iFrp = col('frp')
  const iSat = col('satellite')
  const iDayNight = col('daynight')

  const hotspots: Hotspot[] = []
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue
    const cells = line.split(',')
    const lat = Number(cells[iLat])
    const lng = Number(cells[iLng])
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
    if (
      lat < INDONESIA_BOUNDS.south ||
      lat > INDONESIA_BOUNDS.north ||
      lng < INDONESIA_BOUNDS.west ||
      lng > INDONESIA_BOUNDS.east
    )
      continue
    hotspots.push({
      lat,
      lng,
      acqDate: cells[iDate] ?? '',
      wibTime: toWib(cells[iTime] ?? ''),
      confidence: toConfidence(cells[iConf] ?? ''),
      frp: cells[iFrp] ?? '',
      satellite: cells[iSat] ?? '',
      dayNight: cells[iDayNight] ?? '',
    })
  }
  return hotspots
}

export async function fetchHotspots(rangeDays: number = DEFAULT_RANGE): Promise<Hotspot[]> {
  const key = import.meta.env.VITE_FIRMS_MAP_KEY as string | undefined
  if (!key) {
    throw new Error(
      'Kunci API VITE_FIRMS_MAP_KEY belum diatur. Isi file .env.local lalu jalankan ulang aplikasi.',
    )
  }
  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/VIIRS_NOAA20_NRT/95,-11,141,6/${rangeDays}`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(url, { signal: controller.signal })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('Permintaan data hotspot terlalu lama. Periksa koneksi lalu coba lagi.')
    }
    throw new Error('Gagal terhubung ke server NASA FIRMS. Periksa koneksi internet Anda.')
  } finally {
    clearTimeout(timeout)
  }
  if (!response.ok) {
    throw new Error(
      `Gagal memuat data hotspot dari NASA FIRMS (HTTP ${response.status}). Periksa kembali kunci API Anda.`,
    )
  }
  return parseHotspots(await response.text())
}

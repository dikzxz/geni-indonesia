import 'leaflet/dist/leaflet.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CircleMarker, MapContainer, TileLayer, ZoomControl, useMap } from 'react-leaflet'
import type { PointerEvent as ReactPointerEvent } from 'react'
import {
  DEFAULT_RANGE,
  fetchHotspots,
  INDONESIA_BOUNDS,
  RANGE_OPTIONS,
  readHotspotCache,
  readStaleHotspotCache,
  writeHotspotCache,
  type Hotspot,
} from './firms'
import HeatLayer from './HeatLayer'
import HotspotLayer from './HotspotLayer'
import { AQI_BREAKPOINTS, AQI_COLORS, CLUSTER_CATEGORIES, FIRE_COLORS, HEAT_GRADIENT, MAP_MARKER_COLORS, MAP_OVERLAY_COLORS } from './colors'
import { cartoTileUrl, hasCartoKey } from './carto'
import PM25Layer from './PM25Layer'
import { createPM25Interpolator, loadPM25Grid, pm25Category, type PM25Point } from './pm25'
import WindLayer from './WindLayer'
import { loadWindGrid, type WindPoint } from './wind'
import { requestNominatim } from './nominatim'
import { currentTemperature } from './weather'

const LABEL_PANE = 'voyagerLabels'
type Theme = 'light' | 'dark'
type SearchResult = { place_id: number; display_name: string; lat: string; lon: string }
type AreaDetail = {
  kind: 'area'; id: number; lat: number; lng: number; district: string; province: string
  pm25: number | null; temperature: number | null; placeLoading: boolean; weatherLoading: boolean
}
type Detail =
  | { kind: 'hotspot'; hotspot: Hotspot }
  | { kind: 'pm25'; lat: number; lng: number; value: number }
  | { kind: 'location'; lat: number; lng: number }
  | AreaDetail
  | null

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem('karhutla-theme')
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    // localStorage may be unavailable
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function hasManualTheme(): boolean {
  try {
    return localStorage.getItem('karhutla-theme') === 'light' || localStorage.getItem('karhutla-theme') === 'dark'
  } catch {
    return false
  }
}

function LabelsLayer() {
  const map = useMap()
  if (!map.getPane(LABEL_PANE)) {
    const pane = map.createPane(LABEL_PANE)
    pane.style.zIndex = '650'
    pane.style.pointerEvents = 'none'
  }
  return (
    <TileLayer
      pane={LABEL_PANE}
      attribution='&copy; <a href="https://carto.com/attributions">CARTO</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      url={cartoTileUrl('voyager_only_labels')}
    />
  )
}

function MapAttributions() {
  const map = useMap()
  useEffect(() => {
    const attribution = '&copy; <a href="https://nominatim.org">Nominatim</a> / OpenStreetMap · Data cuaca: Open-Meteo'
    map.attributionControl.addAttribution(attribution)
    return () => { map.attributionControl.removeAttribution(attribution) }
  }, [map])
  return null
}

function MapFocus({ focus }: { focus: { lat: number; lng: number; zoom: number } | null }) {
  const map = useMap()
  useEffect(() => {
    if (focus) map.flyTo([focus.lat, focus.lng], Math.max(map.getZoom(), focus.zoom), { duration: 0.8 })
  }, [map, focus])
  return null
}

function MapClickInspector({ onMapClick }: { onMapClick: (point: { lat: number; lng: number }) => void }) {
  const map = useMap()
  useEffect(() => {
    const onClick = (event: { latlng: { lat: number; lng: number } }) => onMapClick(event.latlng)
    map.on('click', onClick)
    return () => { map.off('click', onClick) }
  }, [map, onMapClick])
  return null
}

function FlameMark() {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none"><path d="M13.1 2.5c.5 3.6-2.8 4.7-2.2 7.3.3 1.1 1.2 1.7 2.1 1.9-.1-1.7 1.1-2.5 1.8-3.6 2.2 2.2 3.7 4.4 3.7 7a6.5 6.5 0 1 1-13 0c0-3.6 2.4-6.6 7.6-12.6Z" fill="currentColor"/><path d="M12.2 13.1c.4 1.3-.8 2-.8 3.3a1.8 1.8 0 1 0 3.6 0c0-1.2-.9-2.4-2.8-3.3Z" fill="#fff" opacity=".9"/></svg>
}

function RangeControl({ value, onChange }: { value: number; onChange: (days: number) => void }) {
  return <div className="range-segment" role="group" aria-label="Rentang waktu hotspot">{RANGE_OPTIONS.map((option) => <button key={option.days} type="button" aria-pressed={value === option.days} onClick={() => onChange(option.days)}>{option.label}</button>)}</div>
}

function LayerRow({
  icon, label, active, onToggle, status, loading, error, onRetry,
}: {
  icon: string; label: string; active: boolean; onToggle: () => void
  status: string; loading?: boolean; error?: boolean; onRetry?: () => void
}) {
  return <div className="layer-row">
    <span className="layer-icon" aria-hidden="true">{icon}</span>
    <span><span className="layer-label">{label}</span><span className={`layer-status${error ? ' error' : ''}`}>{loading ? <span className="status-skeleton" aria-label="Memuat data" /> : status}{error && onRetry && <button className="retry-button" type="button" onClick={onRetry}>Coba lagi</button>}</span></span>
    <button className="switch" type="button" role="switch" aria-checked={active} aria-label={`${label}: ${active ? 'aktif' : 'nonaktif'}`} onClick={onToggle} />
  </div>
}

function confidenceBadge(confidence: Hotspot['confidence']) {
  if (confidence === 'high') return { label: 'Keyakinan tinggi', color: '#16814b', background: '#e6f7ed' }
  if (confidence === 'low') return { label: 'Keyakinan rendah', color: '#9a5800', background: '#fff2d9' }
  return { label: 'Keyakinan sedang', color: '#356caa', background: '#e8f1ff' }
}

function healthAdvice(category: string) {
  switch (category) {
    case 'Baik': return 'Masker tidak diperlukan berdasarkan PM2.5 saat ini.'
    case 'Sedang': return 'Umumnya tidak perlu masker; kelompok sensitif sebaiknya mengurangi aktivitas berat di luar.'
    case 'Tidak sehat bagi kelompok sensitif': return 'Kelompok sensitif disarankan memakai masker KN95/N95 saat di luar.'
    case 'Tidak sehat': return 'Disarankan memakai masker KN95/N95 dan mengurangi aktivitas luar ruang.'
    case 'Sangat tidak sehat': return 'Gunakan masker KN95/N95; sebaiknya tetap di dalam ruangan.'
    default: return 'Hindari aktivitas luar. Jika harus keluar, gunakan masker KN95/N95.'
  }
}

function AreaDetailCard({ detail }: { detail: AreaDetail }) {
  const category = detail.pm25 === null ? null : pm25Category(detail.pm25)
  const categoryColor = category ? AQI_COLORS.find((item) => item.label === category)?.color ?? '#607488' : '#607488'
  return <>
    <p className="detail-muted">{detail.province ? `Provinsi ${detail.province}` : detail.placeLoading ? 'Sedang mencari provinsi…' : 'Provinsi tidak teridentifikasi'}</p>
    <p className="detail-line">Titik peta: {detail.lat.toFixed(4)}, {detail.lng.toFixed(4)}</p>
    <div className="area-weather"><strong>Cuaca saat ini</strong><span className="area-temperature">{detail.weatherLoading ? <span className="status-skeleton" aria-label="Memuat suhu" /> : detail.temperature === null ? 'Suhu tidak tersedia' : `${detail.temperature.toFixed(1)} °C`}</span></div>
    <div className="area-air"><strong>Kualitas udara · PM2.5</strong><div className="area-pm-value">{detail.pm25 === null ? '—' : `${detail.pm25.toFixed(1)} µg/m³`}</div><span className="badge" style={{ color: categoryColor, background: `${categoryColor}22` }}>{category ?? 'Data belum tersedia'}</span>
      <p className="detail-line">{category ? healthAdvice(category) : 'Data PM2.5 untuk wilayah ini belum tersedia.'}</p>
    </div>
  </>
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const q = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(q), Math.sqrt(1 - q))
}

type DataState = { status: 'loading' | 'ready' | 'error'; hotspots: Hotspot[]; error: string }

function initialDataState(): DataState {
  const cached = readHotspotCache(DEFAULT_RANGE)
  if (cached) return { status: 'ready', hotspots: cached, error: '' }
  return { status: 'loading', hotspots: readStaleHotspotCache(DEFAULT_RANGE) ?? [], error: '' }
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(readTheme)
  const [themeManual, setThemeManual] = useState(hasManualTheme)
  const [range, setRange] = useState<number>(DEFAULT_RANGE)
  const [data, setData] = useState<DataState>(initialDataState)
  const [bootLoading, setBootLoading] = useState(() => {
    const initial = initialDataState()
    return initial.status === 'loading' && initial.hotspots.length === 0
  })
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const [detail, setDetail] = useState<Detail>(null)
  const [heatOn, setHeatOn] = useState(true)
  const [firesOn, setFiresOn] = useState(true)
  const [layersOpen, setLayersOpen] = useState(() => window.matchMedia('(min-width: 768px)').matches)
  const [airOn, setAirOn] = useState(true)
  const [pm25Points, setPM25Points] = useState<PM25Point[] | null>(null)
  const [pm25Loading, setPM25Loading] = useState(false)
  const [pm25UpdatedAt, setPM25UpdatedAt] = useState<number | null>(null)
  const [pm25Error, setPM25Error] = useState('')
  const pm25Started = useRef(false)
  const [windOn, setWindOn] = useState(true)
  const [windPoints, setWindPoints] = useState<WindPoint[] | null>(null)
  const [windLoading, setWindLoading] = useState(false)
  const [windUpdatedAt, setWindUpdatedAt] = useState<number | null>(null)
  const [windError, setWindError] = useState('')
  const windStarted = useRef(false)
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [searchTarget, setSearchTarget] = useState<{ lat: number; lng: number } | null>(null)
  const [focus, setFocus] = useState<{ lat: number; lng: number; zoom: number } | null>(null)
  const [userPosition, setUserPosition] = useState<{ lat: number; lng: number } | null>(null)
  const [locationError, setLocationError] = useState('')
  const [legendOpen, setLegendOpen] = useState(() => window.matchMedia('(min-width: 768px)').matches)
  const skipSearchRef = useRef(false)
  const dragStart = useRef<number | null>(null)
  const markerTimeout = useRef(0)
  const areaRequestId = useRef(0)
  const areaController = useRef<AbortController | null>(null)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#101a23' : '#eaf0f5')
    if (themeManual) {
      try { localStorage.setItem('karhutla-theme', theme) } catch { /* localStorage may be unavailable */ }
    }
  }, [theme, themeManual])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const followSystem = () => { if (!themeManual) setTheme(media.matches ? 'dark' : 'light') }
    media.addEventListener('change', followSystem)
    return () => media.removeEventListener('change', followSystem)
  }, [themeManual])

  useEffect(() => {
    setDetail(null)
    const cached = readHotspotCache(range)
    if (cached) {
      setData({ status: 'ready', hotspots: cached, error: '' })
      setUpdatedAt(Date.now())
      setBootLoading(false)
      return
    }
    setData({ status: 'loading', hotspots: readStaleHotspotCache(range) ?? [], error: '' })
    let cancelled = false
    fetchHotspots(range)
      .then((rows) => {
        if (cancelled) return
        writeHotspotCache(range, rows)
        setData({ status: 'ready', hotspots: rows, error: '' })
        setUpdatedAt(Date.now())
        setBootLoading(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setData((current) => ({ ...current, status: 'error', error: err instanceof Error ? err.message : 'Data hotspot gagal dimuat.' }))
        setBootLoading(false)
      })
    return () => { cancelled = true }
  }, [range])

  const retryHotspots = () => {
    setData((current) => ({ ...current, status: 'loading', error: '' }))
    fetchHotspots(range).then((rows) => {
      writeHotspotCache(range, rows)
      setData({ status: 'ready', hotspots: rows, error: '' })
      setUpdatedAt(Date.now())
    }).catch((error: unknown) => setData((current) => ({ ...current, status: 'error', error: error instanceof Error ? error.message : 'Data hotspot gagal dimuat.' })))
  }

  const loadAir = (bypassCache = false) => {
    if (pm25Loading) return
    pm25Started.current = true
    setPM25Loading(true)
    setPM25Error('')
    loadPM25Grid(bypassCache).then((points) => {
      setPM25Points(points)
      setPM25UpdatedAt(Date.now())
    }).catch((error: unknown) => {
      pm25Started.current = false
      setPM25Error(error instanceof Error ? error.message : 'Data kualitas udara gagal dimuat.')
    }).finally(() => setPM25Loading(false))
  }
  const toggleAir = () => {
    if (airOn) { setAirOn(false); setDetail(null); return }
    setAirOn(true)
    if (!pm25Points && !pm25Started.current) loadAir()
  }

  const loadWind = (bypassCache = false) => {
    if (windLoading) return
    windStarted.current = true
    setWindLoading(true)
    setWindError('')
    loadWindGrid(bypassCache).then((points) => {
      setWindPoints(points)
      setWindUpdatedAt(Date.now())
    }).catch((error: unknown) => {
      windStarted.current = false
      setWindError(error instanceof Error ? error.message : 'Data angin gagal dimuat.')
    }).finally(() => setWindLoading(false))
  }
  const toggleWind = () => {
    if (windOn) { setWindOn(false); return }
    setWindOn(true)
    if (!windPoints && !windStarted.current) loadWind()
  }

  useEffect(() => {
    if (!pm25Started.current && !pm25Points) loadAir()
    if (!windStarted.current && !windPoints) loadWind()
  }, [])

  useEffect(() => {
    if (!bootLoading) return
    const timer = window.setTimeout(() => setBootLoading(false), 400)
    return () => window.clearTimeout(timer)
  }, [bootLoading])

  const retryAir = () => { setPM25Points(null); loadAir(true) }
  const retryWind = () => { setWindPoints(null); loadWind(true) }

  useEffect(() => {
    const text = search.trim()
    if (skipSearchRef.current) { skipSearchRef.current = false; return }
    if (text.length < 3) { setResults([]); setSearchError(''); return }
    let debounceTimer = 0
    let controller: AbortController | undefined
    debounceTimer = window.setTimeout(async () => {
      controller = new AbortController()
      setSearchLoading(true)
      setSearchError('')
      try {
        const params = new URLSearchParams({ format: 'jsonv2', countrycodes: 'id', limit: '5', q: text })
        setResults(await requestNominatim<SearchResult[]>(`https://nominatim.openstreetmap.org/search?${params}`, controller.signal))
      } catch (error) {
        if ((error as Error).name !== 'AbortError') { setResults([]); setSearchError('Pencarian gagal. Coba lagi sebentar.') }
      } finally { setSearchLoading(false) }
    }, 400)
    return () => { window.clearTimeout(debounceTimer); controller?.abort() }
  }, [search])

  const selectPlace = (place: SearchResult) => {
    const target = { lat: Number(place.lat), lng: Number(place.lon) }
    skipSearchRef.current = true
    setSearch(place.display_name)
    setResults([])
    setSearchTarget(target)
    window.clearTimeout(markerTimeout.current)
    markerTimeout.current = window.setTimeout(() => setSearchTarget(null), 12_000)
    setFocus({ ...target, zoom: 9 })
    setDetail(null)
  }

  const locateMe = () => {
    setLocationError('')
    setDetail(null)
    if (!navigator.geolocation) { setLocationError('Lokasi tidak tersedia di perangkat ini.'); return }
    navigator.geolocation.getCurrentPosition((position) => {
      const target = { lat: position.coords.latitude, lng: position.coords.longitude }
      setUserPosition(target)
      setFocus({ ...target, zoom: 8 })
      setDetail({ kind: 'location', ...target })
      setLayersOpen(false)
    }, (error) => {
      setLocationError(error.code === error.PERMISSION_DENIED ? 'Izin lokasi ditolak. Aktifkan izin lokasi untuk mencoba lagi.' : 'Lokasi belum dapat ditemukan. Coba lagi di area dengan sinyal lebih baik.')
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 })
  }

  const interpolatePM = useMemo(() => pm25Points ? createPM25Interpolator(pm25Points) : null, [pm25Points])
  const pm25Sample = detail?.kind === 'location' ? interpolatePM?.(detail.lat, detail.lng) ?? null : null
  const nearestHotspot = detail?.kind === 'location' && data.hotspots.length ? data.hotspots.reduce((nearest, hotspot) => {
    const distance = haversineKm(detail, { lat: hotspot.lat, lng: hotspot.lng })
    return !nearest || distance < nearest.distance ? { hotspot, distance } : nearest
  }, null as { hotspot: Hotspot; distance: number } | null) : null
  const updateLabel = (time: number | null) => time ? `Diperbarui ${new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' }).format(time)}` : 'Belum ada data'
  const showSkeleton = data.status === 'loading'
  const isMobileMap = () => window.matchMedia('(max-width: 767px)').matches
  const toggleLayerPanel = () => {
    const opening = !layersOpen
    setLayersOpen(opening)
    if (opening && isMobileMap()) setLegendOpen(false)
  }
  const toggleLegend = () => {
    const opening = !legendOpen
    setLegendOpen(opening)
    if (opening && isMobileMap()) setLayersOpen(false)
  }

  const inspectMapPoint = useCallback((point: { lat: number; lng: number }) => {
    const id = ++areaRequestId.current
    areaController.current?.abort()
    const controller = new AbortController()
    areaController.current = controller
    const { lat, lng } = point
    setLayersOpen(false)
    if (isMobileMap()) setLegendOpen(false)
    setDetail({
      kind: 'area', id, lat, lng, district: 'Mencari nama wilayah…', province: '',
      pm25: interpolatePM?.(lat, lng) ?? null, temperature: null, placeLoading: true, weatherLoading: true,
    })

    const params = new URLSearchParams({ format: 'jsonv2', lat: String(lat), lon: String(lng), zoom: '10', addressdetails: '1' })
    requestNominatim<{ display_name?: string; address?: Record<string, string> }>(
      `https://nominatim.openstreetmap.org/reverse?${params}`,
      controller.signal,
    ).then((result) => {
      const address = result.address ?? {}
      const district = address.city || address.town || address.municipality || address.county || address.village || address.suburb || result.display_name || 'Wilayah tidak diketahui'
      const province = address.state || address.province || address.region || ''
      setDetail((current) => current?.kind === 'area' && current.id === id ? { ...current, district, province, placeLoading: false } : current)
    }).catch(() => {
      if (controller.signal.aborted) return
      setDetail((current) => current?.kind === 'area' && current.id === id ? { ...current, district: 'Wilayah tidak diketahui', placeLoading: false } : current)
    })

    currentTemperature(lat, lng).then((temperature) => {
      setDetail((current) => current?.kind === 'area' && current.id === id ? { ...current, temperature, weatherLoading: false } : current)
    }).catch(() => {
      setDetail((current) => current?.kind === 'area' && current.id === id ? { ...current, weatherLoading: false } : current)
    })
  }, [interpolatePM])

  const handlePanelDragEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragStart.current === null) return
    const distance = event.clientY - dragStart.current
    if (distance > 45) setLayersOpen(false)
    else if (distance < -45) {
      setLayersOpen(true)
      if (isMobileMap()) setLegendOpen(false)
    }
    dragStart.current = null
  }
  return <div className="app-shell flex flex-col">
    <header className="app-header">
      <div className="brand"><span className="brand-mark"><FlameMark /></span><span><h1 className="brand-title">Karhutla Detection</h1><p className="brand-subtitle">Pemantauan titik panas Indonesia</p></span></div>
      <div className="header-controls">
        <div className="desktop-range"><RangeControl value={range} onChange={setRange} /></div>
        <span className="count-chip" aria-live="polite">Total hotspot: {data.hotspots.length ? data.hotspots.length.toLocaleString('id-ID') : data.status === 'ready' ? '0' : <span className="status-skeleton" aria-label="Memuat jumlah hotspot" />}</span>
        <button className="icon-button" type="button" aria-label={theme === 'dark' ? 'Aktifkan tema terang' : 'Aktifkan tema gelap'} title={theme === 'dark' ? 'Tema terang' : 'Tema gelap'} onClick={() => { setThemeManual(true); setTheme((current) => current === 'dark' ? 'light' : 'dark') }}>{theme === 'dark' ? '☀' : '☼'}</button>
      </div>
    </header>

    <main className="map-stage">
      <MapContainer center={[-2.5, 118]} zoom={5} minZoom={5} preferCanvas zoomControl={false} maxBounds={[[INDONESIA_BOUNDS.south, INDONESIA_BOUNDS.west], [INDONESIA_BOUNDS.north, INDONESIA_BOUNDS.east]]} maxBoundsViscosity={1} className="leaflet-map" scrollWheelZoom>
        <ZoomControl position="bottomright" />
        <TileLayer key={theme} attribution='&copy; <a href="https://carto.com/attributions">CARTO</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url={hasCartoKey ? cartoTileUrl(theme === 'dark' ? 'dark_all' : 'voyager_nolabels') : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'} />
        {hasCartoKey && theme === 'light' && <LabelsLayer />}
        <MapAttributions />
        <MapClickInspector onMapClick={inspectMapPoint} />
        <MapFocus focus={focus} />
        <HeatLayer hotspots={data.hotspots} visible={heatOn} />
        {airOn && pm25Points && <PM25Layer points={pm25Points} />}
        {windOn && windPoints && <WindLayer points={windPoints} />}
        {firesOn && <HotspotLayer hotspots={data.hotspots} onSelect={(hotspot) => { setDetail(hotspot ? { kind: 'hotspot', hotspot } : null); if (hotspot) { setLayersOpen(false); if (isMobileMap()) setLegendOpen(false) } }} />}
        {searchTarget && <CircleMarker center={[searchTarget.lat, searchTarget.lng]} radius={8} pathOptions={{ color: MAP_OVERLAY_COLORS.boundary, weight: 3, fillColor: MAP_MARKER_COLORS.search, fillOpacity: 1 }} />}
        {userPosition && <CircleMarker center={[userPosition.lat, userPosition.lng]} radius={8} pathOptions={{ color: MAP_OVERLAY_COLORS.boundary, weight: 3, fillColor: MAP_MARKER_COLORS.location, fillOpacity: 1 }} />}
      </MapContainer>

      <div className="search-cluster">
        <div className="search-wrap"><span className="search-symbol" aria-hidden="true">⌕</span><input className="search-input" aria-label="Cari kota atau kabupaten" placeholder="Cari kota atau kabupaten..." value={search} onChange={(event) => setSearch(event.target.value)} onFocus={() => { if (searchTarget && search === '') setSearchTarget(null) }} />
          {(results.length > 0 || searchLoading || searchError) && <div className="search-results" role="listbox">{searchLoading && <div className="search-option">Mencari lokasi…</div>}{searchError && <div className="search-option">{searchError}</div>}{results.map((place) => <button key={place.place_id} type="button" role="option" onClick={() => selectPlace(place)}>{place.display_name}</button>)}</div>}
        </div>
        <button type="button" className="locate-button" aria-label="Lokasi saya" title="Lokasi saya" onClick={locateMe}>⊙</button>
      </div>
      {detail && <section className={`detail-card${detail.kind === 'pm25' ? ' pm25-detail' : ''}`} aria-label={detail.kind === 'hotspot' ? 'Detail titik panas' : detail.kind === 'pm25' ? 'Detail kualitas udara' : detail.kind === 'area' ? 'Detail wilayah, cuaca, dan kualitas udara' : 'Detail lokasi saya'}>
        <div className="detail-title"><span>{detail.kind === 'hotspot' ? 'Titik panas' : detail.kind === 'pm25' ? 'Kualitas udara' : detail.kind === 'area' ? detail.district : 'Lokasi saya'}</span><button className="detail-close" type="button" aria-label="Tutup kartu" onClick={() => setDetail(null)}>×</button></div>
        {detail.kind === 'area' && <AreaDetailCard detail={detail} />}
        {detail.kind === 'hotspot' && <HotspotDetail hotspot={detail.hotspot} />}
        {detail.kind === 'pm25' && <PMDetail value={detail.value} />}
        {detail.kind === 'location' && <div><div className="detail-value">{pm25Sample === null ? '—' : pm25Sample.toFixed(1)} <small>µg/m³</small></div><span className="badge">{pm25Sample === null ? 'PM2.5 belum tersedia' : pm25Category(pm25Sample)}</span><p className="detail-line">PM2.5: {pm25Sample === null ? 'Aktifkan layer kualitas udara untuk memuat grid.' : healthAdvice(pm25Category(pm25Sample))}</p><p className="detail-line">Hotspot terdekat: {nearestHotspot ? `${nearestHotspot.distance.toFixed(1)} km` : 'Data belum tersedia'}</p></div>}
      </section>}
      {locationError && <div className="location-error glass-card" role="alert">{locationError}<button className="detail-close" aria-label="Tutup pesan lokasi" onClick={() => setLocationError('')}>×</button></div>}

      <section className={`layer-card glass-card${layersOpen ? ' is-open' : ''}`} aria-label="Panel lapisan peta">
        <div className="sheet-grabber" role="button" tabIndex={0} aria-label="Geser untuk membuka atau menutup lapisan" onPointerDown={(event) => { dragStart.current = event.clientY }} onPointerUp={handlePanelDragEnd} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') toggleLayerPanel() }} />
        <div className="panel-heading"><span>Lapisan peta</span><button type="button" aria-label={layersOpen ? 'Tutup lapisan' : 'Buka lapisan'} aria-expanded={layersOpen} onClick={toggleLayerPanel}>{layersOpen ? '⌃' : '⌄'}</button></div>
        <div className={`layer-body${layersOpen ? '' : ' is-collapsed'}`}>
          <div className="mobile-range"><RangeControl value={range} onChange={setRange} /></div>
          <LayerRow icon="🔥" label="Kebakaran" active={firesOn} onToggle={() => setFiresOn((on) => !on)} loading={showSkeleton && data.hotspots.length === 0} status={data.status === 'loading' ? 'Memuat titik panas…' : data.status === 'error' ? data.error : updateLabel(updatedAt)} error={data.status === 'error'} onRetry={retryHotspots} />
          <LayerRow icon="▱" label="Heatmap kepadatan" active={heatOn} onToggle={() => setHeatOn((on) => !on)} loading={showSkeleton} status={data.status === 'error' ? data.error : updateLabel(updatedAt)} error={data.status === 'error'} onRetry={retryHotspots} />
          <LayerRow icon="◉" label="Kualitas udara (PM2.5)" active={airOn} onToggle={toggleAir} loading={pm25Loading} status={pm25Error || updateLabel(pm25UpdatedAt)} error={Boolean(pm25Error)} onRetry={retryAir} />
          <LayerRow icon="≋" label="Angin" active={windOn} onToggle={toggleWind} loading={windLoading} status={windError || updateLabel(windUpdatedAt)} error={Boolean(windError)} onRetry={retryWind} />
        </div>
      </section>
      <button type="button" className="layers-launcher" aria-label={layersOpen ? 'Tutup lapisan peta' : 'Buka lapisan peta'} onClick={toggleLayerPanel}>☷<br />Lapisan</button>

      {(airOn || windOn || heatOn || firesOn) && <section className={`legend-card glass-card${legendOpen ? '' : ' collapsed'}${layersOpen ? ' layers-open' : ''}`} aria-label="Legenda peta">
        <button className="legend-mobile-toggle" type="button" aria-label={legendOpen ? 'Tutup legenda peta' : 'Buka legenda peta'} aria-expanded={legendOpen} onClick={toggleLegend}><span className="legend-desktop-label">Legenda peta</span><span className="legend-mobile-label">ⓘ Legenda</span><span aria-hidden="true">{legendOpen ? '×' : '⌃'}</span></button>
        <div className="legend-content">
          {firesOn && <section className="legend-group" aria-label="Legenda titik panas"><p className="legend-title">Titik panas</p>
            <div className="cluster-legend-list">{CLUSTER_CATEGORIES.map(({ label, color }, index) => <div className="cluster-legend-item" key={label}><span className="cluster-swatch" style={{ backgroundColor: color }}>{[5, 24, 80, 240][index]}</span><span>{label}</span></div>)}</div>
            <div className="legend-symbol-row"><span className="fire-legend-disc"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 2c0 0-1.5 2.5-3.5 5S6 12 6 14.5C6 18 8.7 21 12 21s6-3 6-6.5c0-3-1.5-5.5-3.5-8S12 2 12 2z" fill={FIRE_COLORS.outer}/><path d="M12 13c-1.5 1.4-2.7 2.6-2.7 4.1 0 1.6 1.2 2.8 2.7 2.8s2.7-1.2 2.7-2.8c0-1.5-1.2-2.7-2.7-4.1z" fill={FIRE_COLORS.inner}/></svg></span><span>1 titik panas individual (belum tergabung)</span></div>
            {searchTarget && <div className="legend-symbol-row"><span className="legend-location-dot" style={{ backgroundColor: MAP_MARKER_COLORS.search, borderColor: MAP_OVERLAY_COLORS.boundary }}/><span>Lokasi hasil pencarian</span></div>}
            {userPosition && <div className="legend-symbol-row"><span className="legend-location-dot" style={{ backgroundColor: MAP_MARKER_COLORS.location, borderColor: MAP_OVERLAY_COLORS.boundary }}/><span>Lokasi saya</span></div>}
          </section>}
          {heatOn && <section className="legend-group" aria-label="Legenda heatmap kepadatan"><p className="legend-title">Heatmap kebakaran · intensitas FRP & tumpang tindih hotspot</p><div className="legend-gradient" style={{ background: `linear-gradient(90deg,${Object.values(HEAT_GRADIENT).join(',')})` }} /><div className="legend-labels"><span>Rendah<br/>hijau/kuning</span><span>Sedang<br/>oranye</span><span>Tinggi<br/>merah/marun</span></div></section>}
          {airOn && <section className="legend-group" aria-label="Legenda kualitas udara PM2.5"><p className="legend-title">Kualitas udara · PM2.5 (µg/m³)</p><div className="legend-gradient" style={{ background: `linear-gradient(90deg,${AQI_COLORS.map(({ color }) => color).join(',')})` }} /><div className="legend-labels">{AQI_COLORS.map(({ label }, index) => { const shortLabel = index === 2 ? 'Sensitif' : label; return <span key={label}><span className="legend-category-full">{label}</span><span className="legend-category-short">{shortLabel}</span><br/><small>{AQI_BREAKPOINTS[index]}{index < AQI_BREAKPOINTS.length - 1 ? `–${(AQI_BREAKPOINTS[index + 1] - 0.1).toFixed(1)}` : '+'}</small></span> })}</div><div className="legend-symbol-row boundary-legend-row"><span className="boundary-legend-line" style={{ backgroundColor: MAP_OVERLAY_COLORS.boundary }}/><span>Garis putih tipis: batas wilayah Indonesia</span></div></section>}
          {windOn && <section className="legend-group" aria-label="Legenda partikel angin"><p className="legend-title">Angin</p><div className="wind-legend"><span className="wind-line-swatch">〰</span><span>Partikel putih menunjukkan arah aliran</span><strong>0 — 5 — 10+ m/s</strong></div></section>}
        </div>
      </section>}
      {bootLoading && <div className="loading-screen" role="status" aria-live="polite" aria-label="Memuat data Karhutla Detection">
        <div className="loading-card"><span className="loading-flame"><FlameMark /></span><strong>Karhutla Detection</strong><span className="loading-caption">Menyiapkan pemantauan titik panas Indonesia</span><span className="loading-progress" role="progressbar" aria-label="Memuat data awal"><i /></span></div>
      </div>}
    </main>
  </div>
}

function HotspotDetail({ hotspot }: { hotspot: Hotspot }) {
  const badge = confidenceBadge(hotspot.confidence)
  const coordinates = `${hotspot.lat.toFixed(4)}, ${hotspot.lng.toFixed(4)}`
  const copy = () => { void navigator.clipboard?.writeText(coordinates).catch(() => undefined) }
  return <><div className="detail-muted">Terdeteksi {hotspot.acqDate}, {hotspot.wibTime} WIB</div><p className="detail-line"><span className="badge" style={{ color: badge.color, background: badge.background }}>{badge.label}</span></p><p className="detail-line">Koordinat: {coordinates}<button type="button" className="copy-button" onClick={copy} aria-label="Salin koordinat">▢</button></p>{hotspot.satellite && <p className="detail-line">Satelit: {hotspot.satellite}</p>}</>
}

function PMDetail({ value }: { value: number }) {
  const category = pm25Category(value)
  const color = AQI_COLORS.find((item) => item.label === category)?.color ?? '#607488'
  return <><div className="detail-value">{value.toFixed(1)} <small>µg/m³</small></div><span className="badge" style={{ color, background: `${color}22` }}>{category}</span><p className="detail-line">{healthAdvice(category)}</p></>
}

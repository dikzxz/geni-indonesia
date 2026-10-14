import 'leaflet/dist/leaflet.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { MapContainer, Popup, TileLayer, useMap } from 'react-leaflet'
import {
  DEFAULT_RANGE,
  fetchHotspots,
  INDONESIA_BOUNDS,
  RANGE_OPTIONS,
  readHotspotCache,
  writeHotspotCache,
  type Hotspot,
} from './firms'
import HeatLayer from './HeatLayer'
import HotspotLayer from './HotspotLayer'
import { AQI_COLORS, DASHBOARD_COLORS } from './colors'
import { cartoTileUrl, hasCartoKey } from './carto'
import PM25Layer from './PM25Layer'
import { loadPM25Grid, type PM25Point } from './pm25'
import WindLayer from './WindLayer'
import { loadWindGrid, type WindPoint } from './wind'

const LABEL_PANE = 'voyagerLabels'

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

type DataState = {
  status: 'loading' | 'ready' | 'error'
  hotspots: Hotspot[]
  error: string
}

function initialDataState(): DataState {
  const cached = readHotspotCache(DEFAULT_RANGE)
  return cached
    ? { status: 'ready', hotspots: cached, error: '' }
    : { status: 'loading', hotspots: [], error: '' }
}

export default function App() {
  const [range, setRange] = useState<number>(DEFAULT_RANGE)
  const [data, setData] = useState<DataState>(initialDataState)
  const [selected, setSelected] = useState<Hotspot | null>(null)
  const [heatOn, setHeatOn] = useState(false)
  const [firesOn, setFiresOn] = useState(true)
  const [layersOpen, setLayersOpen] = useState(true)
  const [airOn, setAirOn] = useState(false)
  const [pm25Points, setPM25Points] = useState<PM25Point[] | null>(null)
  const [pm25Loading, setPM25Loading] = useState(false)
  const [pm25Error, setPM25Error] = useState('')
  const pm25Started = useRef(false)
  const [windOn, setWindOn] = useState(false)
  const [windPoints, setWindPoints] = useState<WindPoint[] | null>(null)
  const [windLoading, setWindLoading] = useState(false)
  const [windError, setWindError] = useState('')
  const windStarted = useRef(false)

  const toggleAir = () => {
    if (airOn) {
      setAirOn(false)
      return
    }
    setAirOn(true)
    if (pm25Points || pm25Started.current) return
    pm25Started.current = true
    setPM25Loading(true)
    setPM25Error('')
    loadPM25Grid()
      .then(setPM25Points)
      .catch((error: unknown) => {
        pm25Started.current = false
        setPM25Error(error instanceof Error ? error.message : 'Data kualitas udara gagal dimuat.')
      })
      .finally(() => setPM25Loading(false))
  }

  const toggleWind = () => {
    if (windOn) {
      setWindOn(false)
      return
    }
    setWindOn(true)
    if (windPoints || windStarted.current) return
    windStarted.current = true
    setWindLoading(true)
    setWindError('')
    loadWindGrid()
      .then(setWindPoints)
      .catch((error: unknown) => {
        windStarted.current = false
        setWindError(error instanceof Error ? error.message : 'Data angin gagal dimuat.')
      })
      .finally(() => setWindLoading(false))
  }

  useEffect(() => {
    setSelected(null)
    const cached = readHotspotCache(range)
    if (cached) {
      setData({ status: 'ready', hotspots: cached, error: '' })
      return
    }
    setData({ status: 'loading', hotspots: [], error: '' })
    let cancelled = false
    fetchHotspots(range)
      .then((rows) => {
        if (cancelled) return
        writeHotspotCache(range, rows)
        setData({ status: 'ready', hotspots: rows, error: '' })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setData({
          status: 'error',
          hotspots: [],
          error:
            err instanceof Error ? err.message : 'Terjadi kesalahan yang tidak diketahui.',
        })
      })
    return () => {
      cancelled = true
    }
  }, [range])

  const popupPosition = useMemo<[number, number] | null>(
    () => (selected ? [selected.lat, selected.lng] : null),
    [selected],
  )

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center gap-4 px-4 py-3 shadow" style={{ backgroundColor: DASHBOARD_COLORS.header }}>
        <h1 className="text-lg font-semibold text-white">
          Pantauan Titik Panas Indonesia
        </h1>
        <select
          value={range}
          onChange={(e) => setRange(Number(e.target.value))}
          aria-label="Rentang waktu data"
          className="rounded px-2 py-1 text-sm text-gray-900"
        >
          {RANGE_OPTIONS.map((option) => (
            <option key={option.days} value={option.days}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="ml-auto text-sm text-white">
          {data.status === 'loading' && 'Memuat data hotspot…'}
          {data.status === 'error' && (
            <span className="font-medium text-yellow-300">{data.error}</span>
          )}
          {data.status === 'ready' && `Total hotspot: ${data.hotspots.length}`}
        </span>
      </header>
      <div className="relative flex-1">
        <MapContainer
          center={[-2.5, 118]}
          zoom={5}
          minZoom={5}
          preferCanvas={true}
          maxBounds={[
            [INDONESIA_BOUNDS.south, INDONESIA_BOUNDS.west],
            [INDONESIA_BOUNDS.north, INDONESIA_BOUNDS.east],
          ]}
          maxBoundsViscosity={1.0}
          className="h-full w-full"
          scrollWheelZoom={true}
        >
          <TileLayer
            attribution='&copy; <a href="https://carto.com/attributions">CARTO</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url={hasCartoKey ? cartoTileUrl('voyager_nolabels') : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'}
          />
          <HeatLayer hotspots={data.hotspots} visible={heatOn} />
          {airOn && pm25Points && <PM25Layer points={pm25Points} />}
          {windOn && windPoints && <WindLayer points={windPoints} />}
          {firesOn && <HotspotLayer
              hotspots={data.hotspots}
              onSelect={(hotspot) => setSelected(hotspot ? { ...hotspot } : null)}
            />}
          {hasCartoKey && <LabelsLayer />}
          {selected && popupPosition && (
            <Popup position={popupPosition}>
              <div className="text-xs leading-5">
                <div>Latitude: {selected.lat}</div>
                <div>Longitude: {selected.lng}</div>
                <div>
                  Waktu: {selected.acqDate} {selected.wibTime} WIB
                </div>
                <div>Confidence: {selected.confidence}</div>
                <div>FRP: {selected.frp}</div>
                <div>Satellite: {selected.satellite}</div>
                <div>Day/Night: {selected.dayNight}</div>
              </div>
            </Popup>
          )}
        </MapContainer>
        <section className="absolute right-3 top-3 z-[1100] w-[min(19rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur">
          <button type="button" onClick={() => setLayersOpen((open) => !open)} aria-expanded={layersOpen} className="flex min-h-10 w-full items-center justify-between rounded-full px-3 text-sm font-semibold text-slate-800 hover:bg-slate-100">
            <span>🗺️ Lapisan peta</span><span aria-hidden="true">{layersOpen ? '⌃' : '⌄'}</span>
          </button>
          {layersOpen && <div className="mt-2 flex flex-col gap-2">
            <LayerButton icon="🔥" label="Kebakaran" active={firesOn} onClick={() => setFiresOn((on) => !on)} />
            <LayerButton icon="🌡️" label="Heatmap kepadatan" active={heatOn} onClick={() => setHeatOn((on) => !on)} />
            <LayerButton icon="🌫️" label="Kualitas udara (PM2.5)" active={airOn} onClick={toggleAir} />
            {pm25Loading && <p role="status" className="px-3 text-xs text-slate-600">Memuat data kualitas udara…</p>}
            {pm25Error && <p role="alert" className="px-3 text-xs text-red-700">{pm25Error}</p>}
            <LayerButton icon="💨" label="Angin" active={windOn} onClick={toggleWind} />
            {windLoading && <p role="status" className="px-3 text-xs text-slate-600">Memuat data angin…</p>}
            {windError && <p role="alert" className="px-3 text-xs text-red-700">{windError}</p>}
          </div>}
        </section>
        {airOn && <div aria-label="Legenda kategori kualitas udara" className="absolute bottom-3 left-3 right-3 z-[1050] flex snap-x gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white/95 p-2 shadow-lg backdrop-blur sm:right-auto sm:w-max sm:max-w-[calc(100%-1.5rem)]">
          {AQI_COLORS.map(({ label, color }) => (
            <div key={label} className="flex min-w-[6.5rem] max-w-[10rem] shrink-0 snap-start items-center gap-2 rounded-xl px-2 py-1.5 text-xs text-slate-700 sm:min-w-0">
              <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
              <span className="leading-tight">{label}</span>
            </div>
          ))}
        </div>}
        {windOn && <div aria-label="Legenda kecepatan angin" className="absolute bottom-20 right-3 z-[1050] flex items-center gap-2 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs text-slate-700 shadow-lg backdrop-blur">
          <span className="text-base" aria-hidden="true">💨</span>
          <span>Kecepatan angin (m/s)</span>
          <span className="font-semibold">0 — 5 — 10+</span>
        </div>}
      </div>
    </div>
  )
}

function LayerButton({
  icon,
  label,
  active,
  disabled = false,
  onClick,
}: {
  icon: string
  label: string
  active: boolean
  disabled?: boolean
  onClick?: () => void
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={disabled ? undefined : active} disabled={disabled} className={`flex min-h-11 items-center gap-3 rounded-full border px-3 text-left text-sm font-medium transition-colors ${disabled ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-400' : active ? 'border-red-200 bg-red-50 text-slate-900' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
      <span aria-hidden="true" className="text-base">{icon}</span><span className="flex-1">{label}</span>
      <span aria-hidden="true" className={`flex h-5 w-5 items-center justify-center rounded-full text-xs ${active && !disabled ? 'bg-red-600 text-white' : 'border border-slate-300 text-transparent'}`}>{active ? '✓' : '✓'}</span>
    </button>
  )
}

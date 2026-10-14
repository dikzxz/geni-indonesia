export const AQI_COLORS = [
  { label: 'Baik', color: '#A7C7E7' },
  { label: 'Sedang', color: '#6C8EBF' },
  { label: 'Tidak sehat bagi kelompok sensitif', color: '#7B5EA7' },
  { label: 'Tidak sehat', color: '#5B3A8C' },
  { label: 'Sangat tidak sehat', color: '#4A1D6B' },
  { label: 'Berbahaya', color: '#2E0F45' },
] as const

export const AQI_BREAKPOINTS = [0, 12.1, 35.5, 55.5, 150.5, 250.5] as const

export const HEAT_GRADIENT = {
  0.2: 'rgba(0,0,0,0)',
  0.6: '#FDBA74',
  1: '#DC2626',
}

export const FIRE_COLORS = { outer: '#DC2626', inner: '#FBBF24' }
export const MAP_MARKER_COLORS = { search: '#DC2626', location: '#2679c9' }
export const MAP_OVERLAY_COLORS = { boundary: '#ffffff', windParticle: 'rgba(255,255,255,0.9)', markerSurface: '#ffffff', clusterOutline: 'rgba(255,255,255,0.9)', onDarkMarker: '#ffffff' }
export const SMOKE_COLORS = { fill: '#8793B4', outline: '#687596', arrow: '#596783' }
export const CLUSTER_COLORS = {
  large: '#7F1D1D',
  medium: '#DC2626',
  small: '#F97316',
  few: '#FBBF24',
}

export const CLUSTER_CATEGORIES = [
  { label: '2–9 hotspot', min: 2, max: 10, color: CLUSTER_COLORS.few, textColor: '#1A1D23' },
  { label: '10–49 hotspot', min: 10, max: 50, color: CLUSTER_COLORS.small, textColor: '#1A1D23' },
  { label: '50–199 hotspot', min: 50, max: 200, color: CLUSTER_COLORS.medium, textColor: '#FFFFFF' },
  { label: '200+ hotspot', min: 200, max: Number.POSITIVE_INFINITY, color: CLUSTER_COLORS.large, textColor: '#FFFFFF' },
] as const

export function clusterCategory(count: number) {
  return CLUSTER_CATEGORIES.find(({ min, max }) => count >= min && count < max) ?? CLUSTER_CATEGORIES[CLUSTER_CATEGORIES.length - 1]
}

export function clusterColor(count: number): string {
  return clusterCategory(count).color
}

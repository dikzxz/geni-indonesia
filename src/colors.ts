export const AQI_COLORS = [
  { label: 'Baik', color: '#9ACD32' },
  { label: 'Sedang', color: '#F7D02C' },
  { label: 'Tidak sehat bagi kelompok sensitif', color: '#F28C38' },
  { label: 'Tidak sehat', color: '#E8505B' },
  { label: 'Sangat tidak sehat', color: '#9B59B6' },
  { label: 'Berbahaya', color: '#8B4C5C' },
] as const

export const AQI_BREAKPOINTS = [0, 12.1, 35.5, 55.5, 150.5, 250.5] as const

export const HEAT_GRADIENT = {
  0.2: '#a6d96a',
  0.4: '#ffe14d',
  0.6: '#fd8d3c',
  0.8: '#e31a1c',
  1: '#7f0000',
}

export const FIRE_COLORS = { outer: '#F28C38', inner: '#E8505B' }
export const MAP_MARKER_COLORS = { search: '#E5381F', location: '#2679c9' }
export const MAP_OVERLAY_COLORS = { boundary: '#ffffff', windParticle: 'rgba(255,255,255,0.9)' }
export const CLUSTER_COLORS = {
  large: '#7f1d1d',
  medium: '#ef4444',
  small: '#f97316',
  few: '#eab308',
}

export const CLUSTER_CATEGORIES = [
  { label: '2–9 hotspot', min: 2, max: 10, color: CLUSTER_COLORS.few },
  { label: '10–49 hotspot', min: 10, max: 50, color: CLUSTER_COLORS.small },
  { label: '50–199 hotspot', min: 50, max: 200, color: CLUSTER_COLORS.medium },
  { label: '200+ hotspot', min: 200, max: Number.POSITIVE_INFINITY, color: CLUSTER_COLORS.large },
] as const

export function clusterColor(count: number): string {
  return CLUSTER_CATEGORIES.find(({ min, max }) => count >= min && count < max)?.color ?? CLUSTER_COLORS.large
}

export const DASHBOARD_COLORS = { header: '#b91c1c', active: '#dc2626' }

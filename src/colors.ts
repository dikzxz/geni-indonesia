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

export const FIRE_COLORS = { outer: '#e53935', inner: '#ffca28' }
export const CLUSTER_COLORS = {
  large: '#7f1d1d',
  medium: '#ef4444',
  small: '#f97316',
  few: '#eab308',
}
export const DASHBOARD_COLORS = { header: '#b91c1c', active: '#dc2626' }

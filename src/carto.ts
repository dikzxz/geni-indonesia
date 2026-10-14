const cartoKey = import.meta.env.VITE_CARTO_KEY?.trim() ?? ''

export const hasCartoKey = cartoKey.length > 0

if (!hasCartoKey) {
  console.warn('VITE_CARTO_KEY is missing; using OpenStreetMap tiles instead of CARTO.')
}

export function cartoTileUrl(layer: 'positron_nolabels' | 'positron_only_labels' | 'dark_nolabels' | 'dark_only_labels') {
  return `https://{s}.basemaps.cartocdn.com/rastertiles/${layer}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cartoKey)}`
}

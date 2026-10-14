const ALLOWED_RANGES = new Set(['1', '2', '5'])
const TIMEOUT_MS = 10_000

export type FirmsResponse = {
  status: number
  contentType: string
  cacheControl: string
  body: string
}

export async function fetchFirmsCsv(days: string | null, key: string | undefined): Promise<FirmsResponse> {
  if (!days || !ALLOWED_RANGES.has(days)) {
    return { status: 400, contentType: 'application/json', cacheControl: 'no-store', body: JSON.stringify({ error: 'Rentang hotspot tidak valid.' }) }
  }
  if (!key) {
    return { status: 503, contentType: 'application/json', cacheControl: 'no-store', body: JSON.stringify({ error: 'Server hotspot belum dikonfigurasi.' }) }
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/VIIRS_NOAA20_NRT/95,-11,141,6/${days}`
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) {
      return { status: 502, contentType: 'application/json', cacheControl: 'no-store', body: JSON.stringify({ error: `Data NASA FIRMS gagal dimuat (HTTP ${response.status}).` }) }
    }
    return {
      status: 200,
      contentType: 'text/csv; charset=utf-8',
      cacheControl: 'public, s-maxage=300, stale-while-revalidate=600',
      body: await response.text(),
    }
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'AbortError'
    return {
      status: timedOut ? 504 : 502,
      contentType: 'application/json',
      cacheControl: 'no-store',
      body: JSON.stringify({ error: timedOut ? 'Permintaan data hotspot terlalu lama.' : 'Tidak dapat menghubungi NASA FIRMS.' }),
    }
  } finally {
    clearTimeout(timeout)
  }
}

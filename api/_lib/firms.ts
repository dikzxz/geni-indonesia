const ALLOWED_RANGES = new Set(['1', '2', '5'])
// Leave time for the proxy to merge partial feed results before the client timeout.
const TIMEOUT_MS = 7_000
const VIIRS_SOURCES = ['VIIRS_NOAA20_NRT', 'VIIRS_SNPP_NRT', 'VIIRS_NOAA21_NRT'] as const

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
    const results = await Promise.allSettled(VIIRS_SOURCES.map(async (source) => {
      const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/${source}/95,-11,141,6/${days}`
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) throw new Error(`Data NASA FIRMS ${source} gagal dimuat (HTTP ${response.status}).`)
      return response.text()
    }))
    const feeds = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
    if (feeds.length === 0) {
      const firstFailure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      throw firstFailure?.reason ?? new Error('Tidak ada feed hotspot NASA FIRMS yang dapat dimuat.')
    }
    const csv = mergeFirmsCsv(feeds)
    if (!csv) {
      return { status: 502, contentType: 'application/json', cacheControl: 'no-store', body: JSON.stringify({ error: 'Tidak ada feed hotspot NASA FIRMS yang dapat dimuat.' }) }
    }
    return {
      status: 200,
      contentType: 'text/csv; charset=utf-8',
      cacheControl: 'public, s-maxage=300, stale-while-revalidate=600',
      body: csv,
    }
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'AbortError'
    return {
      status: timedOut ? 504 : 502,
      contentType: 'application/json',
      cacheControl: 'no-store',
      body: JSON.stringify({ error: timedOut ? 'Permintaan data hotspot terlalu lama.' : error instanceof Error ? error.message : 'Tidak dapat menghubungi NASA FIRMS.' }),
    }
  } finally {
    clearTimeout(timeout)
  }
}

function mergeFirmsCsv(responses: string[]): string {
  const headerLine = responses.map((csv) => csv.trim().split(/\r?\n/, 1)[0]).find((line) => line?.toLowerCase().includes('latitude'))
  if (!headerLine) return ''
  const header = headerLine.split(',').map((column) => column.trim().toLowerCase())
  const indices = new Map(header.map((column, index) => [column, index]))
  const rows = new Map<string, string>()

  for (const csv of responses) {
    const lines = csv.trim().split(/\r?\n/)
    if (lines.length < 2) continue
    const sourceHeader = lines[0].split(',').map((column) => column.trim().toLowerCase())
    for (const line of lines.slice(1)) {
      if (!line.trim()) continue
      const cells = line.split(',')
      const row = header.map((column) => {
        const sourceIndex = sourceHeader.indexOf(column)
        return sourceIndex < 0 ? '' : cells[sourceIndex] ?? ''
      })
      const indexOf = (column: string) => indices.get(column) ?? -1
      const key = ['latitude', 'longitude', 'acq_date', 'acq_time', 'satellite'].map((column) => row[indexOf(column)] ?? '').join(':')
      rows.set(key, row.join(','))
    }
  }
  return [headerLine, ...rows.values()].join('\n')
}

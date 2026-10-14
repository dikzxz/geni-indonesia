let queue: Promise<void> = Promise.resolve()
let nextRequestAt = 0

export function requestNominatim<T>(url: string, signal: AbortSignal): Promise<T> {
  const request = queue.then(async () => {
    if (signal.aborted) throw new DOMException('Request aborted', 'AbortError')
    const wait = Math.max(0, nextRequestAt - Date.now())
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
    if (signal.aborted) throw new DOMException('Request aborted', 'AbortError')
    nextRequestAt = Date.now() + 1_000
    const response = await fetch(url, { signal, headers: { 'Accept-Language': 'id' } })
    if (!response.ok) throw new Error('Pencarian wilayah tidak tersedia.')
    return await response.json() as T
  })
  queue = request.then(() => undefined, () => undefined)
  return request
}

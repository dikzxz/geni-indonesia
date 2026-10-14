import { fetchFirmsCsv } from './_lib/firms.js'

type Request = { method?: string; query?: { days?: string | string[] } }
type Response = {
  setHeader(name: string, value: string): void
  status(code: number): Response
  send(body: string): void
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).send(JSON.stringify({ error: 'Metode tidak diizinkan.' }))
  }
  const days = Array.isArray(req.query?.days) ? req.query.days[0] : req.query?.days ?? null
  const result = await fetchFirmsCsv(days, process.env.FIRMS_MAP_KEY)
  res.setHeader('Content-Type', result.contentType)
  res.setHeader('Cache-Control', result.cacheControl)
  return res.status(result.status).send(result.body)
}

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { fetchFirmsCsv } from './api/_lib/firms.js'

function localFirmsProxy(key: string | undefined): Plugin {
  return {
    name: 'local-firms-server-proxy',
    configureServer(server) {
      server.middlewares.use('/api/hotspots', async (request, response) => {
        if (request.method !== 'GET') {
          response.statusCode = 405
          response.setHeader('Allow', 'GET')
          response.end(JSON.stringify({ error: 'Metode tidak diizinkan.' }))
          return
        }
        const url = new URL(request.url ?? '/', 'http://vite.local')
        const result = await fetchFirmsCsv(url.searchParams.get('days'), key)
        response.statusCode = result.status
        response.setHeader('Content-Type', result.contentType)
        response.setHeader('Cache-Control', result.cacheControl)
        response.end(result.body)
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const serverEnv = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react(), tailwindcss(), localFirmsProxy(serverEnv.FIRMS_MAP_KEY)],
  }
})

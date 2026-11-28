import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export const KEY = 'test-key-123'
export const state = { known: 41, increments: 0, flaky: 0, throttle: 0 }

export function startMock(port = 0): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    const send = (code: number, body: unknown, type = 'application/json') => {
      const data = typeof body === 'string' ? body : JSON.stringify(body)
      res.writeHead(code, { 'Content-Type': type })
      res.end(data)
    }
    const m = /^\/app-releases\/([^/]+)(\/update)?$/.exec(req.url ?? '')
    if (!m) return send(404, '<html>nope</html>', 'text/html')
    const [, app, upd] = m
    if (app === 'html') return send(200, '<html>login</html>', 'text/html')
    if (app === 'boom') return send(500, { message: 'Server exploded' })
    if (app === 'redirect') {
      res.writeHead(302, { Location: 'http://evil.example/' })
      return res.end()
    }
    if (app === 'badbuild') return send(200, { app, build_number: 'abc', min_build: null })
    if (app === 'flaky' && ++state.flaky <= 2) return send(503, { message: 'busy' })
    if (app === 'throttle' && ++state.throttle <= 1) return send(429, { message: 'Too Many Attempts.' })
    if (app === 'slow') return void setTimeout(() => send(200, {}), 2000)
    if (!['android', 'flaky', 'throttle'].includes(app.toLowerCase())) return send(404, { message: 'Unknown app.' })
    if (upd) {
      const k = req.headers['x-api-key']
      if (k !== KEY) return send(k ? 403 : 401, { message: 'Invalid API key.' })
      state.known++
      state.increments++
    }
    send(200, {
      app: 'android',
      build_number: state.known,
      min_build: app.toLowerCase() === 'android' ? 40 : null,
      updated_at: '2026-11-28T10:00:00+00:00'
    })
  })
  return new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () =>
      resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })
    )
  )
}

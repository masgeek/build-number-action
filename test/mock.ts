// A tiny in-process build-number server for tests and the end-to-end workflow.
//
// The app name in the URL selects the behaviour, so each test can pick the scenario it needs:
//   android / flaky / throttle  working apps (android also has min_build 40)
//   html      200 with an HTML page (wrong base-url)    boom     500 with a JSON message
//   redirect  302 to another host                       badbuild 200 with a non-integer build_number
//   slow      answers after 2 seconds (timeout tests)
//   flaky     503 twice, then works                     throttle 429 once, then works
//   anything else            404 "Unknown app."

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export const KEY = 'test-key-123'

/** Shared counters so tests can assert what the server saw. */
export const state = { buildNumber: 41, increments: 0, flakyCalls: 0, throttleCalls: 0 }

const ROUTE = /^\/(?:api\/)?app-releases\/([^/]+)(\/update)?$/
const WORKING_APPS = ['android', 'flaky', 'throttle']

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, { 'Content-Type': 'text/html' })
  res.end(html)
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  const match = ROUTE.exec(req.url ?? '')
  if (!match) return sendHtml(res, 404, '<html>not found</html>')

  const [, app, isIncrement] = match
  const name = app.toLowerCase()

  // Scenario apps that fail in a specific way.
  if (name === 'html') return sendHtml(res, 200, '<html>login page</html>')
  if (name === 'boom') return sendJson(res, 500, { message: 'Server exploded' })
  if (name === 'badbuild') return sendJson(res, 200, { app, build_number: 'abc', min_build: null })
  if (name === 'redirect') {
    res.writeHead(302, { Location: 'http://evil.example/' })
    return void res.end()
  }
  if (name === 'slow') return void setTimeout(() => sendJson(res, 200, {}), 2000)
  if (name === 'flaky' && ++state.flakyCalls <= 2) return sendJson(res, 503, { message: 'busy' })
  if (name === 'throttle' && ++state.throttleCalls <= 1)
    return sendJson(res, 429, { message: 'Too Many Attempts.' })

  if (!WORKING_APPS.includes(name)) return sendJson(res, 404, { message: 'Unknown app.' })

  if (isIncrement) {
    const apiKey = req.headers['x-api-key']
    if (apiKey !== KEY) {
      // 401 when no key was sent, 403 when the key is wrong.
      return sendJson(res, apiKey ? 403 : 401, { message: 'Invalid API key.' })
    }
    state.buildNumber++
    state.increments++
  }

  sendJson(res, 200, {
    app: 'android',
    build_number: state.buildNumber,
    min_build: name === 'android' ? 40 : null,
    updated_at: '2026-11-28T10:00:00+00:00'
  })
}

/** Starts the server on `port` (0 = any free port) and resolves with its base URL. */
export function startMock(port = 0): Promise<{ url: string; server: Server }> {
  const server = createServer(handle)
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const { port: actualPort } = server.address() as AddressInfo
      resolve({ url: `http://127.0.0.1:${actualPort}`, server })
    })
  })
}

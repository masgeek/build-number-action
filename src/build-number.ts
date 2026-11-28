// Core logic: validate inputs, call the server, return a typed result. No side effects on the runner.

export type Operation = 'get' | 'increment'

export interface Options {
  baseUrl: string
  app: string
  operation: string
  apiKey?: string
  maxAttempts?: number // default 3
  retryDelayMs?: number // base delay, multiplied by attempt (default 2000)
  timeoutMs?: number // per attempt (default 30000)
}

export interface Release {
  app: string
  buildNumber: number
  minBuild: number | null
  updatedAt: string
}

export class BuildNumberError extends Error {}

const APP_RE = /^[A-Za-z0-9_.-]{1,100}$/
const LOOPBACK_HTTP_RE = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/
// Failures where the server cannot have processed the request.
const NOT_PROCESSED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'])

export function validate(o: Options): { op: Operation; url: string } {
  const op = o.operation.trim().toLowerCase()
  if (op !== 'get' && op !== 'increment') throw new BuildNumberError("operation must be 'get' or 'increment'")
  if (!o.baseUrl) throw new BuildNumberError('base-url is required')
  if (!o.app) throw new BuildNumberError('app is required')
  if (!APP_RE.test(o.app)) throw new BuildNumberError('app must match [A-Za-z0-9_.-]{1,100}')
  const base = o.baseUrl.trim().replace(/\/+$/, '')
  if (!/^https:\/\/[^/\s]+/.test(base) && !LOOPBACK_HTTP_RE.test(base))
    throw new BuildNumberError('base-url must be an https:// URL')
  if (op === 'increment') {
    if (!o.apiKey) throw new BuildNumberError('api-key is required for increment')
    if (/[\r\n]/.test(o.apiKey)) throw new BuildNumberError('api-key contains invalid characters')
  }
  const url = `${base}/app-releases/${o.app}${op === 'increment' ? '/update' : ''}`
  return { op, url }
}

/** Single-line, length-limited server message; never the raw body. */
function serverMessage(text: string): string {
  try {
    const m = (JSON.parse(text) as { message?: unknown }).message
    if (typeof m === 'string' && m) return ` (${m.replace(/\s+/g, ' ').slice(0, 200)})`
  } catch {
    /* not JSON */
  }
  return ''
}

function errCode(e: unknown): string {
  const c = (e as { cause?: { code?: string }; code?: string })
  return c?.cause?.code ?? c?.code ?? ''
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function parseRelease(text: string): Release {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    throw new BuildNumberError('Response from the server was not JSON (HTTP 200); check base-url')
  }
  if (typeof j !== 'object' || j === null || Array.isArray(j))
    throw new BuildNumberError('Response from the server was not a JSON object (HTTP 200); check base-url')
  const r = j as Record<string, unknown>
  const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
  if (!isInt(r.build_number)) throw new BuildNumberError('Unexpected response: build_number missing or not an integer')
  if (r.min_build != null && !isInt(r.min_build))
    throw new BuildNumberError('Unexpected response: min_build is not an integer')
  const clean = (v: unknown, re: RegExp, n: number) => (typeof v === 'string' ? v.replace(re, '').slice(0, n) : '')
  return {
    app: clean(r.app, /[^A-Za-z0-9_.-]/g, 100),
    buildNumber: r.build_number,
    minBuild: r.min_build == null ? null : (r.min_build as number),
    updatedAt: clean(r.updated_at, /[^A-Za-z0-9:.+_ T-]/g, 64)
  }
}

export async function callBuildNumber(o: Options, log: (m: string) => void = () => {}): Promise<Release> {
  const { op, url } = validate(o)
  const maxAttempts = o.maxAttempts ?? 3
  const delay = o.retryDelayMs ?? 2000
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (op === 'increment') headers['X-Api-Key'] = o.apiKey as string
  const method = op === 'get' ? 'GET' : 'POST'
  const label = `${op} ${o.app}`

  for (let attempt = 1; ; attempt++) {
    let status = 0
    let text = ''
    let failure = ''
    let retry = false
    try {
      const res = await fetch(url, {
        method,
        headers,
        redirect: 'manual', // never forward the key to a redirect target
        signal: AbortSignal.timeout(o.timeoutMs ?? 30000)
      })
      status = res.status
      text = await res.text()
      // 429: throttled before processing. 5xx: ambiguous, so only safe to retry reads.
      retry = status === 429 || (op === 'get' && [500, 502, 503, 504].includes(status))
    } catch (e) {
      const code = errCode(e)
      failure = code || (e as Error).name || 'error'
      // Timeouts/resets are ambiguous: an increment may have been applied.
      retry = NOT_PROCESSED.has(code) || op === 'get'
    }
    if (retry && attempt < maxAttempts) {
      log(`Attempt ${attempt} failed (${failure || 'HTTP ' + status}); retrying`)
      await sleep(delay * attempt)
      continue
    }
    if (failure) throw new BuildNumberError(`Could not reach the server for ${label}: ${failure}`)
    switch (true) {
      case status === 200:
        return parseRelease(text)
      case status === 401 || status === 403:
        throw new BuildNumberError(
          `The server rejected the API key (HTTP ${status}) for ${label}; it needs the ci-release ability${serverMessage(text)}`
        )
      case status === 404:
        throw new BuildNumberError(`The server does not know app '${o.app}' (HTTP 404)${serverMessage(text)}`)
      case status === 429:
        throw new BuildNumberError(`The server throttled the request (HTTP 429) after ${attempt} attempts`)
      case status >= 300 && status < 400:
        throw new BuildNumberError(`The server redirected (HTTP ${status}); check base-url (not followed)`)
      default:
        throw new BuildNumberError(`The server returned HTTP ${status} for ${label}${serverMessage(text)}`)
    }
  }
}

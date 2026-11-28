// Core logic: validate inputs, call the server, return a typed result. No side effects on the runner.

import pRetry from 'p-retry'
import * as v from 'valibot'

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
  const c = e as { cause?: { code?: string }; code?: string }
  return c?.cause?.code ?? c?.code ?? ''
}

const nonNegInt = v.pipe(v.number(), v.integer(), v.minValue(0))
const ReleaseSchema = v.object({
  build_number: nonNegInt,
  min_build: v.nullish(nonNegInt),
  app: v.optional(v.string()),
  updated_at: v.optional(v.string())
})

export function parseRelease(text: string): Release {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    throw new BuildNumberError('Response from the server was not JSON (HTTP 200); check base-url')
  }
  if (typeof j !== 'object' || j === null || Array.isArray(j))
    throw new BuildNumberError('Response from the server was not a JSON object (HTTP 200); check base-url')
  const parsed = v.safeParse(ReleaseSchema, j)
  if (!parsed.success) {
    const key = parsed.issues[0]?.path?.[0]?.key
    throw new BuildNumberError(`Unexpected response: ${String(key ?? 'body')} is missing or invalid`)
  }
  const r = parsed.output
  const clean = (value: string | undefined, re: RegExp, n: number) => (value ?? '').replace(re, '').slice(0, n)
  return {
    app: clean(r.app, /[^A-Za-z0-9_.-]/g, 100),
    buildNumber: r.build_number,
    minBuild: r.min_build ?? null,
    updatedAt: clean(r.updated_at, /[^A-Za-z0-9:.+_ T-]/g, 64)
  }
}

/** A failed attempt. `retryable` is false when repeating the request could apply it twice. */
class Attempt extends Error {
  readonly status: number
  readonly failure: string
  readonly retryable: boolean
  readonly text: string
  constructor(status: number, failure: string, retryable: boolean, text = '') {
    super(failure || `HTTP ${status}`)
    this.status = status
    this.failure = failure
    this.retryable = retryable
    this.text = text
  }
}

export async function callBuildNumber(o: Options, log: (m: string) => void = () => {}): Promise<Release> {
  const { op, url } = validate(o)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (op === 'increment') headers['X-Api-Key'] = o.apiKey as string
  const method = op === 'get' ? 'GET' : 'POST'
  const label = `${op} ${o.app}`
  const maxAttempts = o.maxAttempts ?? 3

  const once = async (): Promise<{ status: number; text: string }> => {
    let status: number
    let text: string
    try {
      const res = await fetch(url, {
        method,
        headers,
        redirect: 'manual', // never forward the key to a redirect target
        signal: AbortSignal.timeout(o.timeoutMs ?? 30000)
      })
      status = res.status
      text = await res.text()
    } catch (e) {
      const code = errCode(e)
      // Timeouts/resets are ambiguous: an increment may have been applied.
      throw new Attempt(0, code || (e as Error).name || 'error', NOT_PROCESSED.has(code) || op === 'get')
    }
    // 429: throttled before processing. 5xx: ambiguous, so only safe to retry reads.
    if (status === 429) throw new Attempt(status, '', true, text)
    if (op === 'get' && [500, 502, 503, 504].includes(status)) throw new Attempt(status, '', true, text)
    return { status, text }
  }

  let res: { status: number; text: string }
  try {
    res = await pRetry(once, {
      retries: maxAttempts - 1,
      minTimeout: o.retryDelayMs ?? 2000,
      factor: 2,
      shouldRetry: ({ error }) => error instanceof Attempt && error.retryable,
      onFailedAttempt: ({ error, attemptNumber }) => log(`Attempt ${attemptNumber} failed (${error.message}); retrying`)
    })
  } catch (e) {
    if (!(e instanceof Attempt)) throw e
    if (e.status === 429)
      throw new BuildNumberError(`The server throttled the request (HTTP 429) after ${maxAttempts} attempts`)
    if (e.status)
      throw new BuildNumberError(`The server returned HTTP ${e.status} for ${label}${serverMessage(e.text)}`)
    throw new BuildNumberError(`Could not reach the server for ${label}: ${e.failure}`)
  }

  const { status, text } = res
  switch (true) {
    case status === 200:
      return parseRelease(text)
    case status === 401 || status === 403:
      throw new BuildNumberError(
        `The server rejected the API key (HTTP ${status}) for ${label}; it needs the ci-release ability${serverMessage(text)}`
      )
    case status === 404:
      throw new BuildNumberError(`The server does not know app '${o.app}' (HTTP 404)${serverMessage(text)}`)
    case status >= 300 && status < 400:
      throw new BuildNumberError(`The server redirected (HTTP ${status}); check base-url (not followed)`)
    default:
      throw new BuildNumberError(`The server returned HTTP ${status} for ${label}${serverMessage(text)}`)
  }
}

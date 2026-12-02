// Public entry point of the client: validate, call the server (with safe retries), parse the result.
// Has no side effects on the runner; src/main.ts handles inputs, outputs and masking.

import pRetry from 'p-retry'
import { BuildNumberError } from './errors.ts'
import { prepareRequest, type PreparedRequest } from './request.ts'
import { parseRelease, serverMessage } from './response.ts'
import type { Options, Release } from './types.ts'

export { BuildNumberError } from './errors.ts'
export type { Operation, Options, Release } from './types.ts'

const DEFAULT_MAX_ATTEMPTS = 3
const DEFAULT_RETRY_DELAY_MS = 2000
const DEFAULT_TIMEOUT_MS = 30_000

/** Node error codes meaning the request never reached the server, so repeating it is always safe. */
const NEVER_REACHED_SERVER = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH'
])

/** Statuses a read may retry. 429 is handled separately because it is safe for any operation. */
const RETRYABLE_READ_STATUSES = new Set([500, 502, 503, 504])

interface ServerResponse {
  status: number
  body: string
}

/** A failed attempt, with whether trying again is allowed. */
class FailedAttempt extends Error {
  readonly status: number // 0 when there was no HTTP response
  readonly reason: string // network error code or name, when there was no response
  readonly body: string
  readonly canRetry: boolean

  constructor(details: { status: number; reason: string; body: string; canRetry: boolean }) {
    super(details.reason || `HTTP ${details.status}`)
    this.status = details.status
    this.reason = details.reason
    this.body = details.body
    this.canRetry = details.canRetry
  }
}

/**
 * Reads or increments the build number.
 *
 * `increment` is not idempotent, so it is only retried when the server cannot have applied it:
 * connection failures and HTTP 429. Timeouts and 5xx are never retried for increments.
 */
export async function callBuildNumber(
  options: Options,
  log: (message: string) => void = () => {}
): Promise<Release> {
  const request = prepareRequest(options)
  const debug = options.debug ?? (() => {})
  debug(`${request.method} ${request.url}`)
  debug(`Headers sent: ${Object.keys(request.headers).join(', ')}`)
  const label = `${request.operation} ${options.app}`
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS

  const response = await sendWithRetries(request, options, log).catch((error: unknown) => {
    throw describeFailure(error, label, maxAttempts)
  })

  return interpret(response, label, options.app)
}

/** Sends the request, retrying only the failures that are safe to retry for this operation. */
function sendWithRetries(
  request: PreparedRequest,
  options: Options,
  log: (message: string) => void
): Promise<ServerResponse> {
  const isRead = request.operation === 'get'

  const debug = options.debug ?? (() => {})
  let attemptNumber = 0

  async function attempt(): Promise<ServerResponse> {
    let response: ServerResponse
    const startedAt = Date.now()
    debug(`Attempt ${++attemptNumber}: ${request.method} ${request.url}`)
    try {
      const res = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        redirect: 'manual', // never forward the API key to a redirect target
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      })
      response = { status: res.status, body: await res.text() }
      debug(
        `Attempt ${attemptNumber}: HTTP ${res.status} in ${Date.now() - startedAt} ms, ` +
          `${res.headers.get('content-type') ?? 'no content-type'}, ${response.body.length} bytes`
      )
    } catch (error) {
      const code = networkErrorCode(error)
      // A timeout or reset is ambiguous: the increment may have been applied.
      const canRetry = NEVER_REACHED_SERVER.has(code) || isRead
      debug(
        `Attempt ${attemptNumber}: no response (${code || (error as Error).name}), retryable: ${canRetry}`
      )
      throw new FailedAttempt({
        status: 0,
        reason: code || (error as Error).name || 'error',
        body: '',
        canRetry
      })
    }

    const throttled = response.status === 429 // rejected before processing, safe for any operation
    const readFailedTransiently = isRead && RETRYABLE_READ_STATUSES.has(response.status)
    if (throttled || readFailedTransiently) {
      throw new FailedAttempt({ status: response.status, reason: '', body: response.body, canRetry: true })
    }
    return response
  }

  return pRetry(attempt, {
    retries: (options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS) - 1,
    minTimeout: options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
    factor: 2,
    shouldRetry: ({ error }) => error instanceof FailedAttempt && error.canRetry,
    onFailedAttempt: ({ error, attemptNumber }) =>
      log(`Attempt ${attemptNumber} failed (${error.message}); retrying`)
  })
}

function networkErrorCode(error: unknown): string {
  const e = error as { cause?: { code?: string }; code?: string }
  return e.cause?.code ?? e.code ?? ''
}

/** Turns the error left after all attempts into a message for the workflow log. */
function describeFailure(error: unknown, label: string, maxAttempts: number): unknown {
  if (!(error instanceof FailedAttempt)) return error
  if (error.status === 429) {
    return new BuildNumberError(`The server throttled the request (HTTP 429) after ${maxAttempts} attempts`)
  }
  if (error.status) {
    return new BuildNumberError(
      `The server returned HTTP ${error.status} for ${label}${serverMessage(error.body)}`
    )
  }
  return new BuildNumberError(`Could not reach the server for ${label}: ${error.reason}`)
}

/** Maps the final HTTP response to a Release, or to a clear error. */
function interpret({ status, body }: ServerResponse, label: string, app: string): Release {
  if (status === 200) return parseRelease(body)

  const detail = serverMessage(body)
  if (status === 401 || status === 403) {
    throw new BuildNumberError(
      `The server rejected the API key (HTTP ${status}) for ${label}; it needs the ci-release ability${detail}`
    )
  }
  if (status === 404) {
    throw new BuildNumberError(`The server does not know app '${app}' (HTTP 404)${detail}`)
  }
  if (status >= 300 && status < 400) {
    throw new BuildNumberError(`The server redirected (HTTP ${status}); check base-url (not followed)`)
  }
  throw new BuildNumberError(`The server returned HTTP ${status} for ${label}${detail}`)
}

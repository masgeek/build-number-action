import { BuildNumberError } from './errors.ts'
import type { Operation, Options } from './types.ts'

export const DEFAULT_READ_PATH = '/api/app-releases/{app}'
export const DEFAULT_INCREMENT_PATH = '/api/app-releases/{app}/update'

const APP_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/
const ROUTE_PATTERN = /^\/[A-Za-z0-9_./{}-]*$/
const HTTPS_URL_PATTERN = /^https:\/\/[^/\s]+/
const LOOPBACK_HTTP_PATTERN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/

export interface PreparedRequest {
  operation: Operation
  method: 'GET' | 'POST'
  url: string
  headers: Record<string, string>
}

/** Checks the inputs and turns them into the HTTP request to send. Throws BuildNumberError. */
export function prepareRequest(options: Options): PreparedRequest {
  const operation = parseOperation(options.operation)
  const app = parseApp(options.app)
  const baseUrl = parseBaseUrl(options.baseUrl)

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (operation === 'increment') {
    headers['X-Api-Key'] = parseApiKey(options.apiKey)
  }

  const route =
    operation === 'increment'
      ? fillRoute(options.incrementPath, DEFAULT_INCREMENT_PATH, app, 'increment-path')
      : fillRoute(options.readPath, DEFAULT_READ_PATH, app, 'read-path')

  return {
    operation,
    method: operation === 'increment' ? 'POST' : 'GET',
    url: `${baseUrl}${route}`,
    headers
  }
}

function parseOperation(value: string): Operation {
  const operation = value.trim().toLowerCase()
  if (operation !== 'get' && operation !== 'increment') {
    throw new BuildNumberError("operation must be 'get' or 'increment'")
  }
  return operation
}

function parseApp(app: string): string {
  if (!app) throw new BuildNumberError('app is required')
  if (!APP_NAME_PATTERN.test(app)) throw new BuildNumberError('app must match [A-Za-z0-9_.-]{1,100}')
  return app
}

/** Returns the base URL without a trailing slash. Plain HTTP is only allowed for loopback testing. */
function parseBaseUrl(value: string): string {
  if (!value) throw new BuildNumberError('base-url is required')
  const baseUrl = value.trim().replace(/\/+$/, '')
  if (!HTTPS_URL_PATTERN.test(baseUrl) && !LOOPBACK_HTTP_PATTERN.test(baseUrl)) {
    throw new BuildNumberError('base-url must be an https:// URL')
  }
  return baseUrl
}

function parseApiKey(apiKey: string | undefined): string {
  if (!apiKey) throw new BuildNumberError('api-key is required for increment')
  // A newline would let the value inject extra HTTP headers.
  if (/[\r\n]/.test(apiKey)) throw new BuildNumberError('api-key contains invalid characters')
  return apiKey
}

/**
 * Validates a route template and substitutes the app name for `{app}`.
 * Templates must be absolute paths with exactly one `{app}`; no `..`, `//`, query or fragment,
 * so a configured route can never point at another host or escape the path.
 */
function fillRoute(template: string | undefined, fallback: string, app: string, inputName: string): string {
  const route = template?.trim() || fallback
  if (!ROUTE_PATTERN.test(route) || route.includes('..') || route.includes('//')) {
    throw new BuildNumberError(
      `${inputName} must be an absolute path of [A-Za-z0-9_./{}-] without '..' or '//'`
    )
  }
  if (route.split('{app}').length !== 2) {
    throw new BuildNumberError(`${inputName} must contain {app} exactly once`)
  }
  return route.replace('{app}', app)
}

import * as v from 'valibot'
import { BuildNumberError } from './errors.ts'
import type { Release } from './types.ts'

const nonNegativeInteger = v.pipe(v.number(), v.integer(), v.minValue(0))

/** The flat JSON object a compatible server returns on success. */
const ReleaseSchema = v.object({
  build_number: nonNegativeInteger,
  min_build: v.nullish(nonNegativeInteger),
  app: v.optional(v.string()),
  updated_at: v.optional(v.string())
})

/** Keeps only the allowed characters and caps the length, because the values end up in step outputs. */
function sanitize(value: string | undefined, disallowed: RegExp, maxLength: number): string {
  return (value ?? '').replace(disallowed, '').slice(0, maxLength)
}

/** Validates a 200 response body. Throws BuildNumberError when it is not the expected JSON. */
export function parseRelease(body: string): Release {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    throw new BuildNumberError('Response from the server was not JSON (HTTP 200); check base-url')
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new BuildNumberError('Response from the server was not a JSON object (HTTP 200); check base-url')
  }

  const result = v.safeParse(ReleaseSchema, json)
  if (!result.success) {
    const field = result.issues[0]?.path?.[0]?.key ?? 'body'
    throw new BuildNumberError(`Unexpected response: ${String(field)} is missing or invalid`)
  }

  const data = result.output
  return {
    app: sanitize(data.app, /[^A-Za-z0-9_.-]/g, 100),
    buildNumber: data.build_number,
    minBuild: data.min_build ?? null,
    updatedAt: sanitize(data.updated_at, /[^A-Za-z0-9:.+_ T-]/g, 64)
  }
}

/**
 * Extracts the server's short `message` from an error body, formatted for appending to our own
 * message (" (text)"), or "" when there is none. The raw body is never returned.
 */
export function serverMessage(body: string): string {
  try {
    const message = (JSON.parse(body) as { message?: unknown }).message
    if (typeof message === 'string' && message) {
      return ` (${message.replace(/\s+/g, ' ').slice(0, 200)})`
    }
  } catch {
    // Not JSON (for example an HTML error page): print nothing.
  }
  return ''
}

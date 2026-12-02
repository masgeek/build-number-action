export type Operation = 'get' | 'increment'

/** Everything the client needs to talk to the server. */
export interface Options {
  /** Site root, e.g. https://builds.example.com (HTTPS only, except loopback). */
  baseUrl: string
  /** App name as registered on the server. */
  app: string
  /** 'get' or 'increment' (case-insensitive). */
  operation: string
  /** Needed for 'increment'. Sent as the X-Api-Key header. */
  apiKey?: string
  /** Route template for 'get'. Must include {app}, e.g. /v1/app-releases/{app}. */
  readPath: string
  /** Route template for 'increment' (POST). Must include {app}, e.g. /v1/app-releases/{app}/update. */
  incrementPath: string
  /** Total attempts including the first. Default: 3 */
  maxAttempts?: number
  /** Delay before the first retry in ms; doubles on each retry. Default: 2000 */
  retryDelayMs?: number
  /** Timeout for a single attempt in ms. Default: 30000 */
  timeoutMs?: number
  /** Receives diagnostic lines (never secrets or response bodies). Default: ignored. */
  debug?: (message: string) => void
}

/** The server's answer, validated and sanitized. */
export interface Release {
  app: string
  buildNumber: number
  /** Minimum supported build, or null when there is no forced update. */
  minBuild: number | null
  updatedAt: string
}

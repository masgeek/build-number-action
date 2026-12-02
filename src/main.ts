// GitHub Action adapter: reads inputs, masks the API key, calls the client, writes outputs.
// All HTTP and validation logic lives in build-number.ts so it can be tested without a runner.

import * as core from '@actions/core'
import { BuildNumberError, callBuildNumber } from './build-number.ts'

/** Reads an optional numeric environment override (a hidden tuning knob, not an action input). */
function numberFromEnv(name: string, minimum: number): number | undefined {
  const raw = process.env[name]
  if (!raw) return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value >= minimum ? value : undefined
}

async function run(): Promise<void> {
  // Mask the key first so it can never appear in any later log line.
  const apiKey = core.getInput('api-key')
  if (apiKey) core.setSecret(apiKey)
  if (/^\$\{\{|^(secrets|env|vars)\./.test(apiKey)) {
    core.warning('api-key looks like an unevaluated expression; write it as ${{ secrets.NAME }}')
  }
  // With debug: true the lines show in the normal log; otherwise only when GitHub debug logging is on.
  const debug = core.getBooleanInput('debug') ? core.info : core.debug
  debug(`api-key: ${apiKey ? `${apiKey.length} characters` : 'not set'}`)

  const release = await callBuildNumber(
    {
      baseUrl: core.getInput('base-url'),
      app: core.getInput('app'),
      operation: core.getInput('operation') || 'get',
      apiKey: apiKey || undefined,
      readPath: core.getInput('read-path'),
      incrementPath: core.getInput('increment-path'),
      maxAttempts: numberFromEnv('BUILD_NUMBER_MAX_ATTEMPTS', 1),
      retryDelayMs: numberFromEnv('BUILD_NUMBER_RETRY_DELAY_MS', 0),
      debug
    },
    (message) => core.warning(message)
  )

  core.setOutput('build-number', release.buildNumber)
  core.setOutput('min-build', release.minBuild ?? '')
  core.setOutput('updated-at', release.updatedAt)
  core.setOutput('app', release.app)

  const minSupported = release.minBuild === null ? '' : ` (min supported: ${release.minBuild})`
  core.info(`Build number: ${release.buildNumber}${minSupported}`)
}

run().catch((error: unknown) => {
  const message =
    error instanceof BuildNumberError ? error.message : `Unexpected error: ${(error as Error).message}`
  core.setFailed(message)
})

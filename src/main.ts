import * as core from '@actions/core'
import { BuildNumberError, callBuildNumber } from './build-number.ts'

async function run(): Promise<void> {
  const apiKey = core.getInput('api-key')
  if (apiKey) core.setSecret(apiKey) // before anything else can print it

  const r = await callBuildNumber(
    {
      baseUrl: core.getInput('base-url'),
      app: core.getInput('app'),
      operation: core.getInput('operation') || 'get',
      apiKey: apiKey || undefined,
      maxAttempts: Number(process.env.BUILD_NUMBER_MAX_ATTEMPTS) || undefined,
      retryDelayMs: process.env.BUILD_NUMBER_RETRY_DELAY_MS
        ? Number(process.env.BUILD_NUMBER_RETRY_DELAY_MS)
        : undefined
    },
    (m) => core.warning(m)
  )

  core.setOutput('build-number', r.buildNumber)
  core.setOutput('min-build', r.minBuild ?? '')
  core.setOutput('updated-at', r.updatedAt)
  core.setOutput('app', r.app)
  core.info(`Build number: ${r.buildNumber}${r.minBuild != null ? ` (min supported: ${r.minBuild})` : ''}`)
}

run().catch((e: unknown) => {
  core.setFailed(e instanceof BuildNumberError ? e.message : `Unexpected error: ${(e as Error).message}`)
})

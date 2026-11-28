// IITA Internal Use
import { appendFileSync } from 'node:fs'
import { callFuelrod, FuelrodError } from './fuelrod.ts'

const input = (name: string) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim()
const escape = (s: string) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')

async function run(): Promise<void> {
  const apiKey = process.env['INPUT_API-KEY'] ?? ''
  if (apiKey) console.log(`::add-mask::${escape(apiKey)}`) // before anything else can print it
  const r = await callFuelrod(
    {
      baseUrl: input('base-url'),
      app: input('app'),
      operation: input('operation') || 'get',
      apiKey: apiKey.trim() || undefined,
      maxAttempts: Number(process.env.FUELROD_MAX_ATTEMPTS) || undefined,
      retryDelayMs: process.env.FUELROD_RETRY_DELAY_MS ? Number(process.env.FUELROD_RETRY_DELAY_MS) : undefined
    },
    (m) => console.error(m)
  )
  const out = process.env.GITHUB_OUTPUT
  if (out) {
    appendFileSync(
      out,
      `build-number=${r.buildNumber}\nmin-build=${r.minBuild ?? ''}\nupdated-at=${r.updatedAt}\napp=${r.app}\n`
    )
  }
  console.log(`Build number: ${r.buildNumber}${r.minBuild != null ? ` (min supported: ${r.minBuild})` : ''}`)
}

run().catch((e: unknown) => {
  const msg = e instanceof FuelrodError ? e.message : `Unexpected error: ${(e as Error).message}`
  console.log(`::error::${escape(msg)}`)
  process.exitCode = 1
})

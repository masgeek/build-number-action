import { test, expect, beforeAll, afterAll } from 'vitest'
import type { Server } from 'node:http'
import { callBuildNumber, BuildNumberError, type Options } from '../src/build-number.ts'
import { KEY, startMock, state } from './mock.ts'

let url = ''
let server: Server
beforeAll(async () => ({ url, server } = await startMock()))
afterAll(() => server.close())

const opts = (o: Partial<Options>): Options => ({
  baseUrl: url,
  app: 'android',
  operation: 'get',
  readPath: '/api/v1/app-releases/{app}',
  incrementPath: '/api/v1/app-releases/{app}/update',
  retryDelayMs: 0,
  ...o
})
const rejects = async (o: Partial<Options>, re: RegExp) => {
  const p = callBuildNumber(opts(o))
  await expect(p).rejects.toBeInstanceOf(BuildNumberError)
  await expect(p).rejects.toThrow(re)
}

test('get', async () => {
  const r = await callBuildNumber(opts({}))
  expect(r).toEqual({ app: 'android', buildNumber: 41, minBuild: 40, updatedAt: '2026-11-28T10:00:00+00:00' })
})
test('get is case-insensitive and tolerates trailing slash/operation case', async () => {
  expect(
    (await callBuildNumber(opts({ app: 'ANDROID', baseUrl: url + '/', operation: ' GET ' }))).buildNumber
  ).toBe(41)
})
test('null min_build', async () =>
  expect((await callBuildNumber(opts({ app: 'throttle' }))).minBuild).toBeNull()) // also 429 retry
test('increment bumps exactly once', async () => {
  const before = state.increments
  expect((await callBuildNumber(opts({ operation: 'increment', apiKey: KEY }))).buildNumber).toBe(42)
  expect(state.increments).toBe(before + 1)
})
test('increment without key', () => rejects({ operation: 'increment' }, /api-key is required/))
test('401/403', () =>
  rejects({ operation: 'increment', apiKey: 'wrong' }, /rejected the API key \(HTTP 403\).*Invalid API key/))
test('404 with message', () => rejects({ app: 'nope' }, /does not know app 'nope' \(HTTP 404\).*Unknown app/))
test('500 shows message only', () => rejects({ app: 'boom' }, /HTTP 500.*Server exploded/))
test('non-JSON 200', () => rejects({ app: 'html' }, /not JSON/))
test('bad build_number', () => rejects({ app: 'badbuild' }, /build_number is missing or invalid/))
test('get retries 503', async () =>
  expect((await callBuildNumber(opts({ app: 'flaky' }))).buildNumber).toBeGreaterThanOrEqual(41))
test('redirect is not followed', () => rejects({ app: 'redirect' }, /redirected \(HTTP 302\)/))
test('bad operation', () => rejects({ operation: 'delete' }, /operation must be/))
test('bad app', () => rejects({ app: 'a/../b' }, /app must match/))
test('remote http rejected', () => rejects({ baseUrl: 'http://example.com' }, /must be an https/))
test('unreachable', () =>
  rejects({ baseUrl: 'http://127.0.0.1:1', maxAttempts: 2 }, /Could not reach the server/))
test('key with newline rejected', () =>
  rejects({ operation: 'increment', apiKey: 'a\nb' }, /invalid characters/))
test('increment never retries a timeout', async () => {
  const t = Date.now()
  await rejects(
    { app: 'slow', operation: 'increment', apiKey: KEY, timeoutMs: 200, maxAttempts: 3 },
    /Could not reach/
  )
  expect(Date.now() - t).toBeLessThan(1500)
})

test('custom routes', async () => {
  const r = await callBuildNumber(opts({ readPath: '/api/v1/app-releases/{app}' }))
  expect(r.buildNumber).toBeGreaterThanOrEqual(41)
  await rejects({ readPath: '/api/app-releases/{app}' }, /does not know app/) // mock 404s unknown paths
  await rejects({ readPath: '/v1/x' }, /must contain \{app\} exactly once/)
  await rejects({ readPath: 'v1/{app}' }, /absolute path/)
  await rejects({ readPath: '/v1/../{app}' }, /absolute path/)
  await rejects({ incrementPath: '/v1/{app}/{app}', operation: 'increment', apiKey: KEY }, /exactly once/)
  await rejects({ readPath: '' }, /read-path is required/)
  await rejects({ incrementPath: '  ', operation: 'increment', apiKey: KEY }, /increment-path is required/)
})

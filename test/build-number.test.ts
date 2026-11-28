import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import { callBuildNumber, BuildNumberError, type Options } from '../src/build-number.ts'
import { KEY, startMock, state } from './mock.ts'

let url = ''
let server: Server
before(async () => ({ url, server } = await startMock()))
after(() => server.close())

const opts = (o: Partial<Options>): Options => ({ baseUrl: url, app: 'android', operation: 'get', retryDelayMs: 0, ...o })
const rejects = (o: Partial<Options>, re: RegExp) => assert.rejects(callBuildNumber(opts(o)), (e) => e instanceof BuildNumberError && re.test(e.message))

test('get', async () => {
  const r = await callBuildNumber(opts({}))
  assert.deepEqual(r, { app: 'android', buildNumber: 41, minBuild: 40, updatedAt: '2026-11-28T10:00:00+00:00' })
})
test('get is case-insensitive and tolerates trailing slash/operation case', async () => {
  assert.equal((await callBuildNumber(opts({ app: 'ANDROID', baseUrl: url + '/', operation: ' GET ' }))).buildNumber, 41)
})
test('null min_build', async () => assert.equal((await callBuildNumber(opts({ app: 'throttle' }))).minBuild, null)) // also 429 retry
test('increment bumps exactly once', async () => {
  const before = state.increments
  assert.equal((await callBuildNumber(opts({ operation: 'increment', apiKey: KEY }))).buildNumber, 42)
  assert.equal(state.increments, before + 1)
})
test('increment without key', () => rejects({ operation: 'increment' }, /api-key is required/))
test('401/403', () => rejects({ operation: 'increment', apiKey: 'wrong' }, /rejected the API key \(HTTP 403\).*Invalid API key/))
test('404 with message', () => rejects({ app: 'nope' }, /does not know app 'nope' \(HTTP 404\).*Unknown app/))
test('500 shows message only', () => rejects({ app: 'boom' }, /HTTP 500.*Server exploded/))
test('non-JSON 200', () => rejects({ app: 'html' }, /not JSON/))
test('bad build_number', () => rejects({ app: 'badbuild' }, /build_number missing or not an integer/))
test('get retries 503', async () => assert.ok((await callBuildNumber(opts({ app: 'flaky' }))).buildNumber >= 41))
test('redirect is not followed', () => rejects({ app: 'redirect' }, /redirected \(HTTP 302\)/))
test('bad operation', () => rejects({ operation: 'delete' }, /operation must be/))
test('bad app', () => rejects({ app: 'a/../b' }, /app must match/))
test('remote http rejected', () => rejects({ baseUrl: 'http://example.com' }, /must be an https/))
test('unreachable', () => rejects({ baseUrl: 'http://127.0.0.1:1', maxAttempts: 2 }, /Could not reach the server/))
test('key with newline rejected', () => rejects({ operation: 'increment', apiKey: 'a\nb' }, /invalid characters/))
test('increment never retries a timeout', async () => {
  const t = Date.now()
  await rejects({ app: 'slow', operation: 'increment', apiKey: KEY, timeoutMs: 200, maxAttempts: 3 }, /Could not reach/)
  assert.ok(Date.now() - t < 1500)
})

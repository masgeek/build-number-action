// IITA Internal Use. Starts the mock Fuelrod server on PORT (default 18765) for end-to-end workflow tests.
import { startMock } from './mock.ts'
const { url } = await startMock(Number(process.env.PORT) || 18765)
console.log(`mock listening on ${url}`)

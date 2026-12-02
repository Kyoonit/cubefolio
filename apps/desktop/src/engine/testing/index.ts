// TEST CODE ONLY: entry point of the test engine (`electron-vite build --mode e2e`, npm run
// test:e2e). The same engine as src/engine/index.ts over the test backend: offline catalog, fake
// agent, synthetic jar. It runs only with `testMode: true`, which the production engine refuses.
// MAS_E2E_RENDER_DELAY_MS slows each render job (tests of cancellation and of closing the window).
import { runEngineProcess } from '../runtime.ts'
import { createTestBackend } from './testBackend.ts'

function delayFromEnv(): number | undefined {
  const text = process.env['MAS_E2E_RENDER_DELAY_MS']
  if (text === undefined || !/^\d{1,5}$/.test(text.trim())) return undefined
  return Number(text.trim())
}

const renderDelayMs = delayFromEnv()

runEngineProcess({
  expectTestMode: true,
  backendFor: () => createTestBackend(renderDelayMs === undefined ? {} : { renderDelayMs }),
  // A replaced export stays aside: the test build never sends anything to the machine's Recycle Bin (D-93).
  recycle: () =>
    Promise.resolve({
      recycled: false,
      reason: 'unsupported-platform',
      detail: 'the test build never uses the Recycle Bin of the machine',
    }),
})

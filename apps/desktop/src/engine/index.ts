// Production entry point of the engine process (out/main/engine.js): @mas/core over the real data
// folder and the built agents. It refuses `testMode: true`: the fake agent exists only in the test
// build (src/engine/testing/, `electron-vite build --mode e2e`), which this file never imports.
import { createLogger } from '@mas/core'
import { createSystemBackend } from './backend.ts'
import { runEngineProcess } from './runtime.ts'

runEngineProcess({
  expectTestMode: false,
  backendFor: (init) =>
    createSystemBackend(
      init.agentsDir,
      init.agentsSha256,
      createLogger({
        scope: 'engine',
        level: 'warn',
        // stderr is piped to the main process, which keeps it in logs/main.log (src/main/logFile.ts).
        sink: (record) => process.stderr.write(`[engine] ${JSON.stringify(record)}\n`),
      }),
    ),
})

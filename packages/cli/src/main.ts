#!/usr/bin/env node
// Entry point of the `mas` binary. Node runs this TypeScript file directly (type stripping).
import { run } from './cli.ts'

try {
  process.exitCode = await run(process.argv.slice(2))
} catch (error) {
  process.stderr.write(`mas: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
  process.exitCode = 1
}

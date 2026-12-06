// Helpers shared by the release scripts (scripts/release/*.mjs): arguments, errors, hashes, the
// context a script runs in. Every script exports `main(argv, ctx)` that returns an exit code and
// never calls process.exit, so that it can run in process.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { isScript } from '../../isScript.mjs'

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

/** A failure the owner can read and act on: printed as `error: <message>`, exit code 1. */
export class ReleaseError extends Error {}
/** A wrong command line: printed with the usage, exit code 2. */
export class UsageError extends Error {}

/** The default context; tests pass their own root, environment and output. */
export function makeContext(overrides = {}) {
  return {
    root: REPO_ROOT,
    env: process.env,
    run: runCapture,
    log: (line) => console.log(line),
    err: (line) => console.error(line),
    ...overrides,
  }
}

/**
 * Parses `--name value` options and `--flag` switches; everything else is positional.
 * @param {string[]} argv
 * @param {{ values?: string[], flags?: string[] }} spec
 */
export function parseArgs(argv, spec) {
  const values = {}
  const flags = new Set()
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      positional.push(arg)
    } else if (spec.flags?.includes(arg)) {
      flags.add(arg)
    } else if (spec.values?.includes(arg)) {
      const value = argv[++i]
      if (value === undefined || value.startsWith('--')) throw new UsageError(`${arg} needs a value`)
      values[arg] = value
    } else {
      throw new UsageError(`unknown option ${arg}`)
    }
  }
  return { positional, values, flags }
}

/** Runs `body`, turns the expected failures into messages and an exit code. */
export async function guarded(usage, ctx, body) {
  try {
    return (await body()) ?? 0
  } catch (error) {
    if (error instanceof UsageError) {
      ctx.err(`error: ${error.message}`)
      ctx.err(`usage: ${usage}`)
      return 2
    }
    ctx.err(`error: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

/** Calls `main` with the command line when the module is the script that node was started with. */
export function runAsScript(metaUrl, main) {
  // Compared by real path: started through a junction, the script still runs (scripts/isScript.mjs).
  if (isScript(metaUrl)) {
    main(process.argv.slice(2), makeContext()).then(
      (code) => {
        process.exitCode = code
      },
      (error) => {
        console.error(`error: ${error instanceof Error ? error.message : String(error)}`)
        process.exitCode = 1
      },
    )
  }
}

export function readJson(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    throw new ReleaseError(`cannot read ${file}`)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new ReleaseError(`${file} is not valid JSON`)
  }
}

export function desktopVersion(root) {
  const version = readJson(join(root, 'apps', 'desktop', 'package.json')).version
  if (typeof version !== 'string') throw new ReleaseError('apps/desktop/package.json has no version')
  return version
}

/**
 * The version of the release: that of apps/desktop/package.json, or --version for a TEST build
 * only (the local update test builds a second version with electron-builder's extraMetadata,
 * without touching package.json). A production run refuses --version.
 */
export function releaseVersion(root, override, testFile) {
  if (override === undefined) return desktopVersion(root)
  if (testFile === null) {
    throw new ReleaseError('--version is only for a test build (--test-config or MAS_UPDATE_TEST_CONFIG)')
  }
  return override
}

async function hashFile(file, algorithm, encoding) {
  if (!existsSync(file)) throw new ReleaseError(`missing file ${file}`)
  const hash = createHash(algorithm)
  await pipeline(createReadStream(file), hash)
  return hash.digest(encoding)
}
/** SHA-512 in base64, the form latest.yml uses. */
export const sha512Base64 = (file) => hashFile(file, 'sha512', 'base64')
export const sha256Hex = (file) => hashFile(file, 'sha256', 'hex')

/**
 * The few top-level scalars of an electron-builder update file (latest.yml, beta.yml) that matter:
 * version, path, sha512. Nested lines (the `files:` list) are indented and ignored.
 */
export function parseUpdateYml(text, label) {
  const top = {}
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Za-z][A-Za-z0-9_]*):[ \t]*(.*?)[ \t]*$/.exec(line)
    if (match === null) continue
    top[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  for (const key of ['version', 'path', 'sha512']) {
    if (typeof top[key] !== 'string' || top[key] === '') throw new ReleaseError(`${label} has no top-level "${key}"`)
  }
  return { version: top.version, path: top.path, sha512: top.sha512 }
}

export function readUpdateYml(file) {
  if (!existsSync(file)) throw new ReleaseError(`missing update file ${file}`)
  return parseUpdateYml(readFileSync(file, 'utf8'), file)
}

/**
 * Runs a program with fixed arguments and returns { status, stdout, stderr }. Tests replace it with
 * `ctx.run`. On Windows npm and git run through the shell (npm is a .cmd): the arguments are
 * constants of our scripts, never user input.
 */
export function runCapture(file, args, options = {}) {
  const windows = process.platform === 'win32'
  // One command string on Windows: spawnSync with shell and an argument list is deprecated.
  const result = spawnSync(windows ? [file, ...args].join(' ') : file, windows ? [] : args, {
    cwd: options.cwd,
    encoding: 'utf8',
    shell: windows,
    maxBuffer: 512 * 1024 * 1024,
    env: options.env ?? process.env,
  })
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

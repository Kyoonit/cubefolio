// Builds or tests the capture agents with their own Gradle wrapper, one standalone build at a time.
//   node scripts/build-agents.mjs build   compile, test and assemble (gradlew build)
//   node scripts/build-agents.mjs test    run every test task (gradlew check)
// Builds: agents/common, then each agents/adapters/* that has a gradlew.
// In build mode, each adapter's descriptor build/mas/agent.json is validated (same rules as
// AgentEntrySchema of @mas/contracts, checked by hand: this script has no npm dependency), its jar is
// copied to agents/dist/ and agents/dist/agents.json is written atomically, once every build passed.
// No adapter: the manifest holds an empty list. Two agents claiming one game version: failure.
// An adapter whose gradle.properties lists "minecraft_versions=<v>,<v>" is built once per version
// ("gradlew <task> -Pminecraft_version=<v>", in that order): one jar and one manifest entry each, and
// each descriptor must claim exactly its version. Without that line, one plain run.
// Works when the repository path contains spaces; exits with the first failing build's code.
// --root <folder> builds the agents of another tree.
//   node scripts/build-agents.mjs --try <version> [--adapter <name>] [--root <folder>]
// Compiles one adapter (fabric-26 by default) against a version it does not declare, with each of its
// source variants (src/mc*), newest first: "compiles" or "needs adaptation" (wave U4). Nothing is
// built into agents/dist/ and no version is declared by this: only a real trial does that. The
// dependencies of an undeclared version have no checksum yet, so Gradle's verification only warns
// for this run (--dependency-verification=lenient, D-130 stays strict for every build).
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readTry, variantsOf } from './agentTry.mjs'
import { isScript } from './isScript.mjs'

const TASKS = { build: ['build'], test: ['check'] }
const USAGE = `Usage: node scripts/build-agents.mjs build|test [--root <folder>]
       node scripts/build-agents.mjs --try <version> [--adapter <name>] [--root <folder>]`

function usage() {
  console.error(USAGE)
  process.exit(2)
}

// The tree whose agents are built: set by main() from --root, this repository by default.
let root = join(dirname(fileURLToPath(import.meta.url)), '..')

function builds() {
  const found = [join(root, 'agents', 'common')]
  const adapters = join(root, 'agents', 'adapters')
  if (existsSync(adapters)) {
    for (const entry of readdirSync(adapters, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) found.push(join(adapters, entry.name))
    }
  }
  return found
}

function gradle(dir, tasks, extra, capture = false) {
  const args = [...tasks, '--console=plain', '--warning-mode=fail', ...extra]
  if (process.env.CI) args.push('--no-daemon')
  // gradlew.bat is a batch file, which Windows starts only through cmd.exe. With /s, cmd removes the
  // outer pair of quotes of the command, so the quoted script path (it may contain spaces) gets a
  // second pair around the whole command. The arguments are plain words, without quotes.
  if (process.platform === 'win32') {
    const script = join(dir, 'gradlew.bat')
    return spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `""${script}" ${args.join(' ')}"`], {
      cwd: dir,
      ...(capture ? { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 } : { stdio: 'inherit' }),
      windowsVerbatimArguments: true,
    })
  }
  return spawnSync(join(dir, 'gradlew'), args, {
    cwd: dir,
    ...(capture ? { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 } : { stdio: 'inherit' }),
  })
}

const FAMILY = /^[a-z][a-z0-9.-]*$/
// A game version given to Gradle as a property: a plain word, safe on a cmd.exe command line.
const GAME_VERSION = /^[0-9A-Za-z][0-9A-Za-z._-]*$/
const JAR_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*\.jar$/
// AGENT_LOADERS of @mas/contracts, spelled out: this script has no npm dependency.
export const LOADERS = ['fabric', 'ornithe', 'neoforge']
// RENDER_TYPES of @mas/contracts, spelled out: this script has no npm dependency.
const RENDER_TYPES = ['inventory', 'blockstate', 'entity']
const isNonEmptyString = (value) => typeof value === 'string' && value.length > 0
const isCount = (value, min) => Number.isInteger(value) && value >= min
const posix = (path) => path.replaceAll('\\', '/')

class DescriptorError extends Error {}

/**
 * The game versions an adapter is built for, one run each, from "minecraft_versions" in its
 * gradle.properties; null when there is no such line (one plain run).
 */
function gameVersionsOf(dir, name) {
  const file = join(dir, 'gradle.properties')
  if (!existsSync(file)) return null
  const line = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((text) => /^\s*minecraft_versions\s*[=:]\s*(.*?)\s*$/.exec(text))
    .find((match) => match !== null)
  if (line === undefined) return null
  const versions = line[1].split(',').map((version) => version.trim())
  if (versions.some((version) => !GAME_VERSION.test(version))) {
    throw new DescriptorError(
      `${name}: "minecraft_versions" of gradle.properties is not a list of versions: ${line[1]}`,
    )
  }
  if (new Set(versions).size !== versions.length) {
    throw new DescriptorError(`${name}: "minecraft_versions" of gradle.properties lists a version twice`)
  }
  return versions
}

/** Writes through a temporary file in the same folder, then renames: never a half-written target. */
function atomicWrite(target, write) {
  const temp = join(dirname(target), `.${basename(target)}.${randomBytes(6).toString('hex')}.tmp`)
  write(temp)
  renameSync(temp, target)
}

/**
 * Reads and checks build/mas/agent.json of an adapter; returns its manifest entry and the jar's bytes,
 * read at once (the next run of an adapter built per version rewrites its build folder).
 */
function readDescriptor(dir, name) {
  const buildDir = join(dir, 'build')
  const file = join(buildDir, 'mas', 'agent.json')
  if (!existsSync(file)) {
    throw new DescriptorError(`${name}: Gradle succeeded but wrote no descriptor (${posix(relative(root, file))})`)
  }
  let d
  try {
    d = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new DescriptorError(`${name}: descriptor is not valid JSON (${error.message})`)
  }
  const bad = (what) => new DescriptorError(`${name}: invalid descriptor: ${what}`)
  if (d === null || typeof d !== 'object' || Array.isArray(d)) throw bad('not an object')
  if (typeof d.family !== 'string' || !FAMILY.test(d.family)) throw bad('"family" is not a family name')
  if (d.family !== basename(dir)) throw bad(`"family" is "${d.family}", expected the folder name "${basename(dir)}"`)
  if (!isNonEmptyString(d.agentVersion)) throw bad('"agentVersion" is empty')
  if (!isCount(d.renderRevision, 0)) throw bad('"renderRevision" is not an integer >= 0')
  if (!Array.isArray(d.protocol) || d.protocol.length === 0 || !d.protocol.every((v) => isCount(v, 1))) {
    throw bad('"protocol" is not a non-empty list of integers >= 1')
  }
  if (!Array.isArray(d.gameVersions) || d.gameVersions.length === 0 || !d.gameVersions.every(isNonEmptyString)) {
    throw bad('"gameVersions" is not a non-empty list of versions')
  }
  if (new Set(d.gameVersions).size !== d.gameVersions.length) throw bad('"gameVersions" lists a version twice')
  const loader = d.loader
  if (
    loader === null ||
    typeof loader !== 'object' ||
    !LOADERS.includes(loader.kind) ||
    !isNonEmptyString(loader.version)
  ) {
    throw bad(`"loader" must be {"kind": ${LOADERS.join(' | ')}, "version": non-empty}`)
  }
  if (
    d.coverage !== undefined &&
    (!Array.isArray(d.coverage) ||
      d.coverage.length === 0 ||
      !d.coverage.every((value) => RENDER_TYPES.includes(value)) ||
      new Set(d.coverage).size !== d.coverage.length)
  ) {
    throw bad(`"coverage" is not a list of ${RENDER_TYPES.join(', ')}`)
  }
  if (!isNonEmptyString(d.jar) || d.jar.includes('\0') || /^[\\/]/.test(d.jar) || /^[A-Za-z]:/.test(d.jar)) {
    throw bad('"jar" is not a relative path')
  }
  const parts = d.jar.split(/[\\/]+/)
  if (parts.some((part) => part === '..' || part === '.' || part === '')) {
    throw bad(`"jar" is not a clean path inside build/: ${d.jar}`)
  }
  const jarName = parts[parts.length - 1]
  if (!JAR_NAME.test(jarName)) throw bad(`jar name is not a plain .jar file name: ${jarName}`)
  const jarPath = join(buildDir, ...parts)
  if (!existsSync(jarPath) || !statSync(jarPath).isFile()) throw bad(`jar not found in build/: ${d.jar}`)
  return {
    bytes: readFileSync(jarPath),
    entry: {
      family: d.family,
      agentVersion: d.agentVersion,
      renderRevision: d.renderRevision,
      protocol: d.protocol,
      gameVersions: d.gameVersions,
      ...(d.coverage === undefined ? {} : { coverage: d.coverage }),
      loader: { kind: loader.kind, version: loader.version },
      jar: { file: jarName },
    },
  }
}

/**
 * Throws DescriptorError when two manifest entries claim one game version for the same choice of the
 * engine, or one jar name. A version has at most one NeoForge agent (chosen only for NeoForge mods)
 * and at most one other agent, Fabric or Ornithe (D-228).
 */
export function checkClaims(entries) {
  const versionOwner = new Map()
  const jarOwner = new Map()
  for (const entry of entries) {
    const neoforge = entry.loader.kind === 'neoforge'
    for (const version of entry.gameVersions) {
      const key = `${neoforge ? 'neoforge' : 'other'}\0${version}`
      const other = versionOwner.get(key)
      if (other !== undefined) {
        throw new DescriptorError(
          `game version ${version} is claimed by two ${neoforge ? 'NeoForge ' : ''}agents: ${other} and ${entry.family}`,
        )
      }
      versionOwner.set(key, entry.family)
    }
    const other = jarOwner.get(entry.jar.file)
    if (other !== undefined) {
      throw new DescriptorError(`jar name ${entry.jar.file} is produced by two agents: ${other} and ${entry.family}`)
    }
    jarOwner.set(entry.jar.file, entry.family)
  }
}

/** Copies the jars to agents/dist/ and writes agents.json; throws DescriptorError on a conflict. */
function publish(found) {
  checkClaims(found.map(({ entry }) => entry))
  const dist = join(root, 'agents', 'dist')
  mkdirSync(dist, { recursive: true })
  const agents = found
    .map(({ entry, bytes }) => {
      atomicWrite(join(dist, entry.jar.file), (temp) => writeFileSync(temp, bytes))
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      return { ...entry, jar: { file: entry.jar.file, sha256, size: bytes.length } }
    })
    // A stable sort: the entries of one family keep the order of its minecraft_versions.
    .sort((a, b) => a.family.localeCompare(b.family))
  const manifest = { schema: 1, generatedAt: new Date().toISOString(), agents }
  const target = join(dist, 'agents.json')
  atomicWrite(target, (temp) => writeFileSync(temp, `${JSON.stringify(manifest, null, 2)}\n`))
  console.log(`\nAgents manifest: ${agents.length} agent(s) in ${posix(relative(root, target))}`)
}

/** Runs `fn`; a DescriptorError ends the script with its message and exit code 1. */
function orExit(fn) {
  try {
    return fn()
  } catch (error) {
    if (!(error instanceof DescriptorError)) throw error
    console.error(error.message)
    process.exit(1)
  }
}

/** --try: one compile of an adapter against `version`, with each of its source variants. */
function tryVersion(version, adapter) {
  if (!GAME_VERSION.test(version)) {
    console.error(`"${version}" is not a version id`)
    process.exit(2)
  }
  const dir = join(root, 'agents', 'adapters', adapter)
  if (!existsSync(join(dir, 'gradlew'))) {
    console.error(`agents/adapters/${adapter}: no such adapter`)
    process.exit(2)
  }
  const sources = join(dir, 'src')
  const variants = variantsOf(existsSync(sources) ? readdirSync(sources) : [])
  let refused = null
  for (const variant of variants.length === 0 ? [null] : variants) {
    const extra = [`-Pminecraft_version=${version}`, '--dependency-verification=lenient']
    if (variant !== null) extra.push(`-Pmas_variant=${variant}`)
    console.log(`\n== ${adapter}, Minecraft ${version}${variant === null ? '' : `, sources ${variant}`}`)
    const result = gradle(dir, ['compileJava'], extra, true)
    if (result.error) {
      console.error(`could not try: cannot start Gradle (${result.error.message})`)
      process.exit(2)
    }
    const read = readTry(result.status, `${result.stdout ?? ''}\n${result.stderr ?? ''}`)
    for (const line of read.lines) console.log(`  ${line}`)
    if (read.outcome === 'compiles') {
      console.log(
        `\n${version}: compiles${variant === null ? '' : ` with the ${variant} sources`}. Not declared: a real trial decides (docs/MAINTENANCE.md, section 2.5).`,
      )
      process.exit(0)
    }
    if (read.outcome === 'not-tried') {
      console.error(`\n${version}: could not try (Gradle failed before compiling the sources).`)
      process.exit(2)
    }
    refused = read
  }
  console.log(`\n${version}: needs adaptation (no source variant of ${adapter} compiles).`)
  process.exit(refused === null ? 2 : 1)
}

/** Reads the command line, then builds, tests or tries the agents. */
function main() {
  const [mode, ...argv] = process.argv.slice(2)
  const options = {}
  let tried = null
  if (mode === '--try') {
    tried = argv.shift() ?? usage()
  }
  while (argv.length > 0) {
    const name = argv.shift()
    const value = argv.shift()
    if (value === undefined || (name !== '--root' && !(name === '--adapter' && tried !== null))) usage()
    options[name.slice(2)] = value
  }
  if (tried === null && !Object.hasOwn(TASKS, mode)) usage()
  if (options.root !== undefined) root = resolve(options.root)

  if (tried !== null) tryVersion(tried, options.adapter ?? 'fabric-26')

  const found = []
  for (const dir of builds()) {
    const name = relative(root, dir).replaceAll('\\', '/')
    if (!existsSync(join(dir, 'gradlew'))) {
      console.error(`${name}: no Gradle wrapper (gradlew); every agent build has its own`)
      process.exit(1)
    }
    const adapter = dirname(dir) === join(root, 'agents', 'adapters')
    const versions = adapter ? orExit(() => gameVersionsOf(dir, name)) : null
    for (const version of versions ?? [null]) {
      const extra = version === null ? [] : [`-Pminecraft_version=${version}`]
      console.log(`\n== ${name}: gradlew ${[...TASKS[mode], ...extra].join(' ')}`)
      const result = gradle(dir, TASKS[mode], extra)
      if (result.error) {
        console.error(`${name}: cannot start Gradle (${result.error.message})`)
        process.exit(1)
      }
      if (result.status !== 0) {
        console.error(`${name}: Gradle failed (exit code ${result.status ?? `signal ${result.signal}`})`)
        process.exit(result.status || 1)
      }
      if (mode === 'build' && adapter) {
        const built = orExit(() => readDescriptor(dir, name))
        const claimed = built.entry.gameVersions
        if (version !== null && (claimed.length !== 1 || claimed[0] !== version)) {
          console.error(
            `${name}: the build for Minecraft ${version} claims ${JSON.stringify(claimed)}, not ["${version}"]`,
          )
          process.exit(1)
        }
        found.push(built)
      }
    }
  }
  if (mode === 'build') {
    try {
      publish(found)
    } catch (error) {
      if (!(error instanceof DescriptorError)) throw error
      console.error(`agents: ${error.message}`)
      process.exit(1)
    }
  }
  console.log(`\nAgents: ${mode} succeeded.`)
}

// Run as a script only: the tests import checkClaims and LOADERS without building anything.
if (isScript(import.meta.url)) main()

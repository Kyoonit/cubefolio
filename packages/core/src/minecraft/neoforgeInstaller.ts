// NeoForge installation (wave U6C, D-233). NeoForge has no profile server: its installer jar carries
// the launcher profile (version.json) and an install profile (install_profile.json) that lists
// libraries and "processors", Java tools that turn Mojang's client jar into the jars NeoForge runs on.
// This file does what NeoForge's own installer (legacyinstaller 3.0.48, PostProcessors.process and
// ClientInstall.run, read from its sources) does for a client, with the engine's rules:
// - every file comes through the Downloader (official hosts, SHA-1): the installer jar with the SHA-1
//   published next to it (D-31), the libraries with the SHA-1 of the install profile;
// - DOWNLOAD_MOJMAPS, the only processor that opens the network (and checks nothing), is not run:
//   the engine downloads the version's `client_mappings` itself, with the version file's SHA-1;
// - the other processors run with the version's Mojang Java runtime (never the system Java), in the
//   shared store only (`{ROOT}` is <data>/minecraft, never a Minecraft installation, I-3); only the
//   known tools and tasks are run, an unknown one is refused;
// - the installer declares no output checksum: the engine records each output's SHA-256 in
//   versions/<profile>/mas-neoforge-install.json and checks them at every install (status: presence
//   and size), so a second install downloads and processes nothing.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { openArchive } from '../platform/archive.ts'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import type { Logger } from '../platform/logger.ts'
import { killProcessTree } from '../platform/processTree.ts'
import { safeJoin } from '../platform/safePath.ts'
import { javaRequirementOf } from './javaRuntimes.ts'
import {
  checkLoaderSpec,
  findLoaderProfile,
  LoaderProfileError,
  parseLoaderProfile,
  profilePathOf,
  recordLoaderProfile,
  type LoaderProfile,
} from './loaderInstaller.ts'
import type { DownloadItem, DownloadOptions, DownloadReport, Downloader, JavaRuntimes, LoaderSpec } from './types.ts'

/** NeoForge's Maven repository (official host, officialHosts.ts). */
export const NEOFORGE_MAVEN = 'https://maven.neoforged.net/releases/'

/** Written in versions/<profile id>/ once the processors' outputs are recorded. */
export const NEOFORGE_INSTALL_RECORD = 'mas-neoforge-install.json'
/** What the processors printed, appended at each run, next to the record. */
export const NEOFORGE_PROCESSOR_LOG = 'mas-neoforge-processors.log'

/** A processor that has not ended after this long is killed (a client jar takes well under a minute). */
export const NEOFORGE_PROCESSOR_TIMEOUT_MS = 20 * 60 * 1000

/** The profile id NeoForge's installer writes: "neoforge-21.1.268". */
export function neoforgeProfileId(neoforgeVersion: string): string {
  return `neoforge-${neoforgeVersion}`
}

export function neoforgeInstallerUrl(neoforgeVersion: string): string {
  const v = encodeURIComponent(neoforgeVersion)
  return `${NEOFORGE_MAVEN}net/neoforged/neoforge/${v}/neoforge-${v}-installer.jar`
}

/** The installation of a NeoForge profile cannot be done as the installer asks (explicit, never a fallback). */
export class NeoForgeInstallError extends Error {
  readonly neoforgeVersion: string

  constructor(neoforgeVersion: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'NeoForgeInstallError'
    this.neoforgeVersion = neoforgeVersion
  }
}

// ---------------------------------------------------------------------------------------------
// Maven coordinates and tokens, as the installer reads them

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/

/**
 * The path under libraries/ of "group:name:version[:classifier][@ext]" (installer's Artifact.from:
 * extension "jar" unless given after "@"). Every part is checked: it becomes a path segment.
 */
export function artifactPath(descriptor: string): string {
  const parts = descriptor.split(':')
  if (parts.length < 3 || parts.length > 4) throw new Error(`not Maven coordinates: ${JSON.stringify(descriptor)}`)
  let ext = 'jar'
  const last = parts.length - 1
  const at = parts[last]!.indexOf('@')
  if (at !== -1) {
    ext = parts[last]!.slice(at + 1)
    parts[last] = parts[last]!.slice(0, at)
  }
  const [group, name, version, classifier] = parts as [string, string, string, string | undefined]
  const groupParts = group.split('.')
  for (const part of [...groupParts, name, version, ext, ...(classifier === undefined ? [] : [classifier])]) {
    if (!SEGMENT.test(part)) throw new Error(`unsafe Maven coordinates: ${JSON.stringify(descriptor)}`)
  }
  const file = `${name}-${version}${classifier === undefined ? '' : `-${classifier}`}.${ext}`
  return [...groupParts, name, version, file].join('/')
}

/**
 * The installer's Util.replaceTokens: `{KEY}` is the data value (a missing key is an error),
 * `'text'` is the text itself, `\` escapes the next character.
 */
export function replaceTokens(tokens: ReadonlyMap<string, string>, value: string): string {
  let out = ''
  for (let x = 0; x < value.length; x++) {
    const c = value[x]!
    if (c === '\\') {
      if (x === value.length - 1) throw new Error(`illegal pattern (bad escape): ${value}`)
      out += value[++x]
    } else if (c === '{' || c === "'") {
      let key = ''
      let closed = false
      for (let y = x + 1; y < value.length; y++) {
        const d = value[y]!
        if (d === '\\') {
          if (y === value.length - 1) throw new Error(`illegal pattern (bad escape): ${value}`)
          key += value[++y]
        } else if ((c === '{' && d === '}') || (c === "'" && d === "'")) {
          x = y
          closed = true
          break
        } else key += d
      }
      if (!closed) throw new Error(`illegal pattern (unclosed ${c}): ${value}`)
      if (c === "'") out += key
      else {
        const token = tokens.get(key)
        if (token === undefined) throw new Error(`illegal pattern: ${value} (missing key ${key})`)
        out += token
      }
    } else out += c
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// The install profile

const Sha1 = z.string().regex(/^[0-9a-f]{40}$/i)

const InstallLibrarySchema = z.looseObject({
  name: z.string().min(1),
  downloads: z.looseObject({
    artifact: z.looseObject({
      path: z.string().min(1),
      url: z.string(),
      sha1: Sha1,
      size: z.number().int().nonnegative(),
    }),
  }),
})

const ProcessorSchema = z.looseObject({
  sides: z.array(z.string()).optional(),
  jar: z.string().min(1),
  classpath: z.array(z.string()).default([]),
  args: z.array(z.string().min(1)).default([]),
  outputs: z.record(z.string(), z.string()).optional(),
})

/** What the engine relies on in install_profile.json (spec 1, the only one NeoForge publishes). */
export const NeoForgeInstallProfileSchema = z.looseObject({
  spec: z.literal(1),
  version: z.string().min(1),
  minecraft: z.string().min(1),
  json: z.string().min(1),
  data: z.record(z.string(), z.looseObject({ client: z.string().min(1) })).default({}),
  processors: z.array(ProcessorSchema).default([]),
  libraries: z.array(InstallLibrarySchema),
})
export type NeoForgeInstallProfile = z.infer<typeof NeoForgeInstallProfileSchema>

/**
 * The processors the engine runs, by "group:name": each read from its sources (u6c-N0.md, Q9) and
 * found without network code. installertools also has tasks that write outside the libraries or
 * fetch files; only these are run. DOWNLOAD_MOJMAPS is replaced by the Downloader.
 */
const KNOWN_PROCESSORS: ReadonlyMap<string, ReadonlySet<string> | null> = new Map([
  ['net.neoforged.installertools:installertools', new Set(['MCP_DATA', 'MERGE_MAPPING', 'PROCESS_MINECRAFT_JAR'])],
  ['net.neoforged.installertools:jarsplitter', null],
  ['net.neoforged:AutoRenamingTool', null],
  ['net.neoforged.installertools:binarypatcher', null],
])

const DOWNLOAD_MOJMAPS = 'DOWNLOAD_MOJMAPS'

// ---------------------------------------------------------------------------------------------
// The record of an installation

const RelativePath = z.string().regex(/^[A-Za-z0-9._+-]+(\/[A-Za-z0-9._+-]+)*$/)

export const NeoForgeInstallRecordSchema = z.object({
  schema: z.literal(1),
  neoforgeVersion: z.string(),
  gameVersion: z.string(),
  profileId: z.string(),
  /** Paths relative to the store, with forward slashes. */
  installer: z.object({ path: RelativePath, sha1: Sha1, size: z.number().int().nonnegative() }),
  javaComponent: z.string(),
  /** Mojang's client mappings the engine downloaded in place of DOWNLOAD_MOJMAPS, or null (26.x). */
  mappings: z.object({ path: RelativePath, sha1: Sha1 }).nullable(),
  /** The install profile's libraries (processor tools, NeoForge's universal jar…). */
  libraries: z.array(z.object({ path: RelativePath, size: z.number().int().nonnegative() })),
  processors: z.array(
    z.object({
      jar: z.string(),
      task: z.string().nullable(),
      outputs: z.array(
        z.object({
          path: RelativePath,
          size: z.number().int().nonnegative(),
          sha256: z.string().regex(/^[0-9a-f]{64}$/),
        }),
      ),
    }),
  ),
  installedAt: z.string(),
})
export type NeoForgeInstallRecord = z.infer<typeof NeoForgeInstallRecordSchema>

// ---------------------------------------------------------------------------------------------
// Running a processor

export interface NeoForgeProcessorRun {
  readonly executable: string
  readonly args: readonly string[]
  readonly cwd: string
  /** stdout and stderr are appended to this file. */
  readonly logFile: string
  readonly signal?: AbortSignal
}

/** Runs one processor; resolves with its exit code. Tests inject one that writes the outputs. */
export type NeoForgeProcessorRunner = (run: NeoForgeProcessorRun) => Promise<{ readonly exitCode: number | null }>

/**
 * Spawns `java` without a shell, output appended to the log; killed (whole tree) on abort or after
 * NEOFORGE_PROCESSOR_TIMEOUT_MS.
 */
export const spawnNeoForgeProcessor: NeoForgeProcessorRunner = async (run) => {
  const log = await open(run.logFile, 'a')
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(run.executable, [...run.args], {
        cwd: run.cwd,
        shell: false,
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['ignore', log.fd, log.fd],
      })
      const stop = () => {
        if (child.pid !== undefined) void killProcessTree(child.pid).catch(() => {})
      }
      const timer = setTimeout(stop, NEOFORGE_PROCESSOR_TIMEOUT_MS)
      run.signal?.addEventListener('abort', stop, { once: true })
      child.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        run.signal?.removeEventListener('abort', stop)
        resolve({ exitCode: code })
      })
    })
  } finally {
    await log.close()
  }
}

/**
 * JVM options of a processor. The tools run are read and open no URL (u6c-N0.md, Q9); as a second
 * guard, Java's URL connections are sent to a proxy that does not exist, so a tool that tried to
 * download anything would fail instead of reaching a host outside the allowlist.
 */
export const NEOFORGE_PROCESSOR_JVM_ARGS: readonly string[] = Object.freeze([
  '-Djava.net.useSystemProxies=false',
  '-Dhttp.proxyHost=127.0.0.1',
  '-Dhttp.proxyPort=9',
  '-Dhttps.proxyHost=127.0.0.1',
  '-Dhttps.proxyPort=9',
])

// ---------------------------------------------------------------------------------------------

export interface NeoForgeInstallOptions {
  /** <data>/minecraft, absolute. */
  readonly storeDir: string
  readonly downloader: Downloader
  readonly gameVersion: string
  readonly loader: LoaderSpec
  /** The processors run with the version's Mojang Java runtime: required unless nothing has to run. */
  readonly javaRuntimes?: JavaRuntimes | undefined
  readonly runProcessor?: NeoForgeProcessorRunner | undefined
  readonly download?: DownloadOptions | undefined
  readonly logger?: Logger | undefined
}

export interface InstalledNeoForgeProfile {
  readonly profileId: string
  readonly profile: LoaderProfile
  /** True when the profile, its record and every output were already right (nothing processed). */
  readonly reused: boolean
  /** Processors run by this call (0 on a second install). */
  readonly processorsRun: number
  readonly report: DownloadReport
  readonly record: NeoForgeInstallRecord
}

interface Paths {
  readonly libraries: string
  readonly installerJar: string
  readonly installerRelative: string
  readonly profileDir: string
  readonly dataDir: string
  readonly record: string
  readonly log: string
  readonly clientJar: string
  readonly vanillaJson: string
}

function pathsOf(storeDir: string, gameVersion: string, neoforgeVersion: string): Paths {
  const profileId = neoforgeProfileId(neoforgeVersion)
  const installerRelative = artifactPath(`net.neoforged:neoforge:${neoforgeVersion}:installer`)
  const profileDir = path.dirname(profilePathOf(storeDir, profileId))
  return {
    libraries: safeJoin(storeDir, 'libraries'),
    installerJar: safeJoin(storeDir, 'libraries', installerRelative),
    installerRelative: `libraries/${installerRelative}`,
    profileDir,
    dataDir: safeJoin(profileDir, 'installer-data'),
    record: safeJoin(profileDir, NEOFORGE_INSTALL_RECORD),
    log: safeJoin(profileDir, NEOFORGE_PROCESSOR_LOG),
    clientJar: safeJoin(storeDir, 'versions', gameVersion, `${gameVersion}.jar`),
    vanillaJson: safeJoin(storeDir, 'versions', gameVersion, `${gameVersion}.json`),
  }
}

const relativeTo = (storeDir: string, file: string) => path.relative(storeDir, file).split(path.sep).join('/')
const absoluteOf = (storeDir: string, relative: string) => safeJoin(storeDir, ...relative.split('/'))

function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(candidate))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

const looksAbsolute = (value: string) => path.isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value)

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

const ZERO: DownloadReport = { downloadedFiles: 0, downloadedBytes: 0, keptFiles: 0 }
const addReports = (a: DownloadReport, b: DownloadReport): DownloadReport => ({
  downloadedFiles: a.downloadedFiles + b.downloadedFiles,
  downloadedBytes: a.downloadedBytes + b.downloadedBytes,
  keptFiles: a.keptFiles + b.keptFiles,
})

const VanillaFileSchema = z.looseObject({
  downloads: z.looseObject({
    client: z.looseObject({ url: z.string(), sha1: Sha1, size: z.number().int().nonnegative() }),
    client_mappings: z.looseObject({ url: z.string(), sha1: Sha1, size: z.number().int().nonnegative() }).optional(),
  }),
})

async function readRecord(file: string): Promise<NeoForgeInstallRecord | null> {
  try {
    return NeoForgeInstallRecordSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  } catch {
    return null
  }
}

/** The Main-Class of a jar's manifest (the installer runs the processor's jar by it). */
async function mainClassOf(jar: string): Promise<string> {
  const reader = await openArchive(jar, { include: (name) => name === 'META-INF/MANIFEST.MF' })
  let text: string
  try {
    text = (await reader.read('META-INF/MANIFEST.MF', { maxBytes: 1024 * 1024 })).toString('utf8')
  } finally {
    reader.close()
  }
  // Main attributes end at the first blank line; a line starting with a space continues the previous.
  const lines: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (line === '') break
    if (line.startsWith(' ') && lines.length > 0) lines[lines.length - 1] += line.slice(1)
    else lines.push(line)
  }
  const value = lines
    .find((line) => line.startsWith('Main-Class:'))
    ?.slice('Main-Class:'.length)
    .trim()
  if (value === undefined || !/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(value)) {
    throw new Error(`the processor jar ${jar} has no valid Main-Class`)
  }
  return value
}

interface ProcessorStep {
  readonly jar: string
  readonly task: string | null
  readonly mainJar: string
  readonly classpath: readonly string[]
  readonly args: readonly string[]
  readonly outputs: readonly string[]
  /** Output → SHA-1 the profile declares (none of NeoForge's do, the installer's rule is kept). */
  readonly declared: ReadonlyMap<string, string>
}

interface ProcessorPlan {
  readonly steps: readonly ProcessorStep[]
  /** Where DOWNLOAD_MOJMAPS would have written Mojang's client mappings, or null. */
  readonly mojmaps: string | null
  /** Files the data map takes out of the installer jar (entry → destination). */
  readonly dataFiles: readonly { readonly entry: string; readonly path: string }[]
}

/** Resolves the client processors as PostProcessors.process does, and refuses what the engine does not run. */
function planProcessors(
  install: NeoForgeInstallProfile,
  paths: Paths,
  storeDir: string,
  gameVersion: string,
  downloaded: ReadonlySet<string>,
  fail: (message: string) => never,
): ProcessorPlan {
  const artifact = (descriptor: string) => {
    try {
      return safeJoin(paths.libraries, artifactPath(descriptor))
    } catch (error) {
      return fail(`the install profile names unsafe coordinates ${JSON.stringify(descriptor)}: ${String(error)}`)
    }
  }
  const tokens = new Map<string, string>()
  const artifactKeys = new Set<string>()
  const dataFiles: { entry: string; path: string }[] = []
  for (const [key, value] of Object.entries(install.data)) {
    const text = value.client
    if (text.startsWith('[') && text.endsWith(']')) {
      tokens.set(key, artifact(text.slice(1, -1)))
      artifactKeys.add(key)
    } else if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
      tokens.set(key, text.slice(1, -1))
    } else {
      // A file of the installer jar ("/data/client.lzma"), taken out next to the profile.
      const entry = text.replace(/^\/+/, '')
      let target: string
      try {
        target = safeJoin(paths.dataDir, ...entry.split('/'))
      } catch (error) {
        return fail(`the install profile names an unsafe installer file ${JSON.stringify(text)}: ${String(error)}`)
      }
      dataFiles.push({ entry, path: target })
      tokens.set(key, target)
    }
  }
  tokens.set('SIDE', 'client')
  tokens.set('MINECRAFT_JAR', paths.clientJar)
  tokens.set('MINECRAFT_VERSION', install.minecraft)
  tokens.set('ROOT', storeDir)
  tokens.set('INSTALLER', paths.installerJar)
  tokens.set('LIBRARY_DIR', paths.libraries)

  const produced = new Set<string>()
  const steps: ProcessorStep[] = []
  let mojmaps: string | null = null
  for (const processor of install.processors) {
    if (processor.sides !== undefined && !processor.sides.includes('client')) continue
    const coordinates = processor.jar.split(':')
    const tool = `${coordinates[0]}:${coordinates[1]}`
    const taskIndex = processor.args.indexOf('--task')
    const task = taskIndex === -1 ? null : (processor.args[taskIndex + 1] ?? null)
    const resolve = (arg: string): string => {
      try {
        return arg.startsWith('[') && arg.endsWith(']') ? artifact(arg.slice(1, -1)) : replaceTokens(tokens, arg)
      } catch (error) {
        return fail(`processor ${processor.jar}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const args = processor.args.map(resolve)
    for (const arg of args) {
      // I-3: a processor only reads and writes inside the store.
      if (looksAbsolute(arg) && !isInside(storeDir, arg)) {
        fail(`processor ${processor.jar} names a path outside the store (${arg}); refused`)
      }
    }
    if (task === DOWNLOAD_MOJMAPS) {
      const option = (name: string) => {
        const at = processor.args.indexOf(name)
        return at === -1 ? undefined : args[at + 1]
      }
      if (option('--version') !== gameVersion || option('--side') !== 'client' || option('--output') === undefined) {
        fail(`processor ${processor.jar} DOWNLOAD_MOJMAPS does not ask for the client mappings of ${gameVersion}`)
      }
      mojmaps = path.resolve(option('--output')!)
      // Written by the engine itself: inside the libraries, like every processor output (a relative
      // value would resolve against the engine's working folder).
      if (!isInside(paths.libraries, mojmaps)) {
        fail(`processor ${processor.jar} DOWNLOAD_MOJMAPS writes ${mojmaps}, outside the libraries`)
      }
      produced.add(mojmaps)
      continue
    }
    if (!KNOWN_PROCESSORS.has(tool)) fail(`processor ${processor.jar} is not one the engine runs (unknown tool)`)
    const tasks = KNOWN_PROCESSORS.get(tool)
    if (tasks !== null && tasks !== undefined && (task === null || !tasks.has(task))) {
      fail(`processor ${processor.jar} task ${String(task)} is not one the engine runs`)
    }
    const mainJar = artifact(processor.jar)
    const classpath = [mainJar, ...processor.classpath.map(artifact)]
    for (const file of classpath) {
      if (!downloaded.has(file))
        fail(`processor ${processor.jar} needs ${file}, which the install profile does not list`)
    }
    // Outputs: the artifacts it names that nothing downloaded and no earlier processor produced.
    const referenced: string[] = []
    processor.args.forEach((arg, i) => {
      const whole = /^\{([^{}]+)\}$/.exec(arg)
      if ((arg.startsWith('[') && arg.endsWith(']')) || (whole !== null && artifactKeys.has(whole[1]!))) {
        referenced.push(path.resolve(args[i]!))
      }
    })
    const outputs = [...new Set(referenced.filter((file) => !downloaded.has(file) && !produced.has(file)))]
    const declared = new Map<string, string>()
    for (const [key, value] of Object.entries(processor.outputs ?? {})) {
      declared.set(path.resolve(resolve(key)), resolve(value).toLowerCase())
    }
    for (const file of declared.keys()) if (!outputs.includes(file)) outputs.push(file)
    if (outputs.length === 0) fail(`processor ${processor.jar} ${task ?? ''} produces no file the engine can record`)
    for (const file of outputs) {
      if (!isInside(paths.libraries, file)) fail(`processor ${processor.jar} writes ${file}, outside the libraries`)
      produced.add(file)
    }
    steps.push({ jar: processor.jar, task, mainJar, classpath, args, outputs, declared })
  }
  return { steps, mojmaps, dataFiles }
}

/** True when the record names the same processors and outputs, each present with its SHA-256. */
async function recordStillHolds(
  record: NeoForgeInstallRecord,
  plan: ProcessorPlan,
  storeDir: string,
  installerSha1: string,
): Promise<boolean> {
  if (record.installer.sha1 !== installerSha1) return false
  if (record.processors.length !== plan.steps.length) return false
  for (const [i, step] of plan.steps.entries()) {
    const kept = record.processors[i]!
    if (kept.jar !== step.jar || kept.task !== step.task) return false
    const keptPaths = kept.outputs.map((output) => output.path)
    const wanted = step.outputs.map((file) => relativeTo(storeDir, file))
    if (keptPaths.length !== wanted.length || keptPaths.some((p, j) => p !== wanted[j])) return false
    for (const output of kept.outputs) {
      const file = absoluteOf(storeDir, output.path)
      const info = await stat(file).catch(() => null)
      if (info === null || !info.isFile() || info.size !== output.size) return false
      if ((await sha256Of(file)) !== output.sha256) return false
    }
  }
  return true
}

/**
 * Makes the NeoForge profile `neoforge-<version>` complete in the store: installer jar, its profile,
 * the install profile's libraries, Mojang's client mappings, the processors' outputs (recorded with
 * their SHA-256), then the profile, the record and the profile index entry, in that order (the index
 * entry is written last: a profile found through it is complete). Already complete: nothing is
 * downloaded or run, the files are only checked.
 */
export async function installNeoForgeProfile(options: NeoForgeInstallOptions): Promise<InstalledNeoForgeProfile> {
  const { storeDir, downloader, gameVersion, loader, logger } = options
  checkLoaderSpec(gameVersion, loader)
  if (loader.kind !== 'neoforge') {
    throw new LoaderProfileError(loader.kind, gameVersion, `not a NeoForge loader: ${loader.kind}`)
  }
  const neoforgeVersion = loader.version
  const fail: (message: string, cause?: unknown) => never = (message, cause) => {
    throw new NeoForgeInstallError(
      neoforgeVersion,
      `NeoForge ${neoforgeVersion} for Minecraft ${gameVersion}: ${message}`,
      cause === undefined ? undefined : { cause },
    )
  }
  const profileId = neoforgeProfileId(neoforgeVersion)
  const paths = pathsOf(storeDir, gameVersion, neoforgeVersion)
  const download = options.download ?? {}
  const phase = (name: string): DownloadOptions => ({ ...download, phase: name })
  const signal = download.signal === undefined ? {} : { signal: download.signal }
  let report = ZERO

  const existing = await findLoaderProfile(storeDir, gameVersion, loader, logger)
  const record = existing?.profileId === profileId ? await readRecord(paths.record) : null
  const recordUsable =
    record !== null &&
    record.profileId === profileId &&
    record.gameVersion === gameVersion &&
    record.neoforgeVersion === neoforgeVersion &&
    record.installer.path === paths.installerRelative

  // 1. The installer jar: its SHA-1 is the `.sha1` published next to it (D-31), or the recorded one.
  const url = neoforgeInstallerUrl(neoforgeVersion)
  let installerSha1: string
  if (recordUsable) installerSha1 = record.installer.sha1
  else {
    const text = await downloader.fetchText(`${url}.sha1`, signal)
    const token = /^\s*([0-9a-f]{40})(?![0-9a-f])/i.exec(text)?.[1]
    installerSha1 = token === undefined ? fail(`${url}.sha1 is not a SHA-1`) : token.toLowerCase()
  }
  report = addReports(
    report,
    await downloader.ensure(
      [
        {
          path: paths.installerJar,
          urls: [url],
          sha1: installerSha1,
          ...(recordUsable ? { size: record.installer.size } : {}),
        },
      ],
      phase('neoforge-installer'),
    ),
  )
  const installerSize = (await stat(paths.installerJar)).size

  // 2. Its install profile and launcher profile (an untrusted archive: bounded reads, checked names).
  const reader = await openArchive(paths.installerJar).catch((error: unknown) =>
    fail(`the installer jar cannot be read: ${String(error)}`, error),
  )
  let install: NeoForgeInstallProfile
  let profile: LoaderProfile
  let dataBytes: Map<string, Buffer>
  try {
    try {
      install = NeoForgeInstallProfileSchema.parse(
        JSON.parse((await reader.read('install_profile.json', { maxBytes: 16 * 1024 * 1024 })).toString('utf8')),
      )
    } catch (error) {
      return fail(`its install_profile.json is not valid: ${String(error)}`, error)
    }
    if (install.version !== profileId || install.minecraft !== gameVersion) {
      fail(
        `the installer is for ${install.version} on Minecraft ${install.minecraft}, not ${profileId} on ${gameVersion}`,
      )
    }
    const jsonEntry = install.json.replace(/^\/+/, '')
    const versionText = (await reader.read(jsonEntry, { maxBytes: 16 * 1024 * 1024 })).toString('utf8')
    profile = parseLoaderProfile(versionText, loader, gameVersion)
    if (profile.id !== profileId) fail(`its launcher profile is ${profile.id}, not ${profileId}`)
    dataBytes = new Map()
    for (const value of Object.values(install.data)) {
      const text = value.client
      if (text.startsWith('[') || text.startsWith("'")) continue
      const entry = text.replace(/^\/+/, '')
      if (!dataBytes.has(entry)) dataBytes.set(entry, await reader.read(entry, { maxBytes: 256 * 1024 * 1024 }))
    }
  } finally {
    reader.close()
  }

  // 3. The vanilla client jar (the processors' input) and the install profile's libraries.
  let vanilla: z.infer<typeof VanillaFileSchema>
  let javaComponent: string
  try {
    const json: unknown = JSON.parse(await readFile(paths.vanillaJson, 'utf8'))
    vanilla = VanillaFileSchema.parse(json)
    javaComponent = javaRequirementOf(json).component
  } catch (error) {
    return fail(
      `the version file of Minecraft ${gameVersion} is not in the store or not valid: ${String(error)}`,
      error,
    )
  }
  const client = vanilla.downloads.client
  report = addReports(
    report,
    await downloader.ensure(
      [{ path: paths.clientJar, urls: [client.url], sha1: client.sha1.toLowerCase(), size: client.size }],
      phase('client'),
    ),
  )
  const libraryItems: DownloadItem[] = install.libraries.map((library) => {
    const artifactInfo = library.downloads.artifact
    if (artifactInfo.url === '') fail(`library ${library.name} has no URL in the install profile`)
    let file: string
    try {
      file = safeJoin(paths.libraries, artifactInfo.path)
    } catch (error) {
      return fail(`library ${library.name} has an unsafe path ${JSON.stringify(artifactInfo.path)}`, error)
    }
    return { path: file, urls: [artifactInfo.url], sha1: artifactInfo.sha1.toLowerCase(), size: artifactInfo.size }
  })
  report = addReports(report, await downloader.ensure(libraryItems, phase('neoforge-libraries')))
  const downloaded = new Set(libraryItems.map((item) => path.resolve(item.path)))
  downloaded.add(path.resolve(paths.clientJar))

  // 4. The processors, as the installer would run them for a client.
  const plan = planProcessors(install, paths, storeDir, gameVersion, downloaded, fail)
  if (plan.mojmaps !== null) {
    const mappings = vanilla.downloads.client_mappings
    if (mappings === undefined) fail(`Minecraft ${gameVersion} publishes no client mappings, which the installer needs`)
    report = addReports(
      report,
      await downloader.ensure(
        [{ path: plan.mojmaps, urls: [mappings.url], sha1: mappings.sha1.toLowerCase(), size: mappings.size }],
        phase('neoforge-mappings'),
      ),
    )
  }

  const upToDate = recordUsable && existing !== null && (await recordStillHolds(record, plan, storeDir, installerSha1))
  if (upToDate) {
    logger?.info('NeoForge profile already installed: nothing processed', { profileId, ...report })
    return { profileId, profile: existing.profile, reused: true, processorsRun: 0, report, record }
  }

  await mkdir(paths.profileDir, { recursive: true })
  for (const file of plan.dataFiles) {
    await mkdir(path.dirname(file.path), { recursive: true })
    await atomicWriteFile(file.path, dataBytes.get(file.entry)!)
  }
  const runProcessor = options.runProcessor ?? spawnNeoForgeProcessor
  let java: string | null = null
  if (plan.steps.length > 0) {
    if (options.javaRuntimes === undefined) fail('its processors need the Java runtime of the version, none was given')
    java = (await options.javaRuntimes.ensure(javaComponent, phase(`java:${javaComponent}`))).executable
  }
  const processed: NeoForgeInstallRecord['processors'] = []
  for (const step of plan.steps) {
    const label = step.task === null ? step.jar : `${step.jar} ${step.task}`
    // A file left by a run that stopped half way is never taken for an output.
    for (const file of step.outputs) await rm(file, { force: true })
    const mainClass = await mainClassOf(step.mainJar).catch((error: unknown) =>
      fail(`processor ${label}: ${String(error)}`, error),
    )
    const args = [...NEOFORGE_PROCESSOR_JVM_ARGS, '-cp', step.classpath.join(path.delimiter), mainClass, ...step.args]
    const started = Date.now()
    logger?.info('NeoForge processor started', { profileId, processor: label })
    const { exitCode } = await runProcessor({
      executable: java!,
      args,
      cwd: paths.profileDir,
      logFile: paths.log,
      ...signal,
    })
    if (download.signal?.aborted === true) throw download.signal.reason
    if (exitCode !== 0) fail(`processor ${label} ended with code ${String(exitCode)}; see ${paths.log}`)
    const outputs: NeoForgeInstallRecord['processors'][number]['outputs'] = []
    for (const file of step.outputs) {
      const info = await stat(file).catch(() => null)
      if (info === null || !info.isFile() || info.size === 0) {
        fail(`processor ${label} did not write ${file}; see ${paths.log}`)
      }
      const expected = step.declared.get(file)
      if (expected !== undefined) {
        const sha1 = createHash('sha1')
          .update(await readFile(file))
          .digest('hex')
        if (sha1 !== expected) fail(`processor ${label} wrote ${file} with SHA-1 ${sha1}, the profile says ${expected}`)
      }
      outputs.push({ path: relativeTo(storeDir, file), size: info.size, sha256: await sha256Of(file) })
    }
    processed.push({ jar: step.jar, task: step.task, outputs })
    logger?.info('NeoForge processor done', { profileId, processor: label, durationMs: Date.now() - started })
  }

  // 5. Profile, record, then the index entry that makes them found.
  const recordOut: NeoForgeInstallRecord = {
    schema: 1,
    neoforgeVersion,
    gameVersion,
    profileId,
    installer: { path: paths.installerRelative, sha1: installerSha1, size: installerSize },
    javaComponent,
    mappings:
      plan.mojmaps === null
        ? null
        : { path: relativeTo(storeDir, plan.mojmaps), sha1: vanilla.downloads.client_mappings!.sha1.toLowerCase() },
    libraries: libraryItems.map((item) => ({ path: relativeTo(storeDir, item.path), size: item.size! })),
    processors: processed,
    installedAt: new Date().toISOString(),
  }
  await atomicWriteFile(profilePathOf(storeDir, profileId), `${JSON.stringify(profile, null, 2)}\n`)
  await atomicWriteFile(paths.record, `${JSON.stringify(recordOut, null, 2)}\n`)
  await recordLoaderProfile(storeDir, gameVersion, loader, profileId, logger)
  logger?.info('NeoForge profile installed', { profileId, processorsRun: processed.length, ...report })
  return { profileId, profile, reused: false, processorsRun: processed.length, report, record: recordOut }
}

/**
 * Status without network or hashing: whether the record of this NeoForge profile is there and every
 * file it names (installer, install profile libraries, mappings, outputs) is present with its size.
 */
export async function readNeoForgeInstallState(
  storeDir: string,
  gameVersion: string,
  loader: LoaderSpec,
): Promise<{ readonly recorded: boolean; readonly present: number; readonly total: number }> {
  let paths: Paths
  try {
    paths = pathsOf(storeDir, gameVersion, loader.version)
  } catch {
    return { recorded: false, present: 0, total: 0 }
  }
  const record = await readRecord(paths.record)
  if (record === null || record.profileId !== neoforgeProfileId(loader.version) || record.gameVersion !== gameVersion) {
    return { recorded: false, present: 0, total: 0 }
  }
  const files: { path: string; size?: number }[] = [
    { path: record.installer.path, size: record.installer.size },
    ...record.libraries,
    ...(record.mappings === null ? [] : [{ path: record.mappings.path }]),
    ...record.processors.flatMap((processor) => processor.outputs),
  ]
  let present = 0
  for (const file of files) {
    try {
      const info = await stat(absoluteOf(storeDir, file.path))
      if (info.isFile() && (file.size === undefined || info.size === file.size)) present++
    } catch (error) {
      if (errorCode(error) !== 'ENOENT' && errorCode(error) !== 'ENOTDIR') throw error
    }
  }
  return { recorded: true, present, total: files.length }
}

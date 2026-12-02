// Java runtimes of Mojang (D-05): the official "all" manifest names, per platform and component, a
// manifest of files with their SHA-1. A component is installed under <data>/runtimes/<component>/,
// every file verified through the Downloader, and a sheet (.mas-runtime.json) is written last, once
// everything is verified. The Java of the system is never used. The sheet's format is defined in
// @mas/contracts (minecraftCache.ts); the formats of Mojang stay here.
import { JAVA_RUNTIME_SHEET_FILE, JavaRuntimeSheetSchema, type JavaRuntimeSheet as Sheet } from '@mas/contracts'
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, readFile, readdir, readlink, rm, stat, symlink } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import type { Logger } from '../platform/logger.ts'
import { safeJoin } from '../platform/safePath.ts'
import type { DownloadItem, DownloadOptions, Downloader, JavaRuntime, JavaRuntimes } from './types.ts'

/** Same URL as DEFAULT_RUNTIME_ALL_URL of @xmcl/installer, kept here so this file needs no xmcl. */
export const JAVA_RUNTIME_ALL_URL =
  'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json'

/** The sheet written once a component is installed and verified. */
export const RUNTIME_SHEET_NAME = JAVA_RUNTIME_SHEET_FILE
const MANIFEST_COPY_NAME = '.mas-manifest.json'
const RESERVED_NAMES = new Set([RUNTIME_SHEET_NAME, MANIFEST_COPY_NAME])

/** What a version file says about the Java it needs. Old version files have no such field. */
export interface JavaRequirement {
  readonly component: string
  readonly majorVersion: number
}

const LEGACY_JAVA: JavaRequirement = { component: 'jre-legacy', majorVersion: 8 }

const JavaVersionField = z.object({ component: z.string().min(1), majorVersion: z.number().int().positive() })

/**
 * The runtime component a version file asks for (`javaVersion`). Files without the field (the old
 * versions, such as 1.8) mean Java 8: component jre-legacy.
 */
export function javaRequirementOf(versionFile: unknown): JavaRequirement {
  if (typeof versionFile !== 'object' || versionFile === null || !('javaVersion' in versionFile)) return LEGACY_JAVA
  const parsed = JavaVersionField.safeParse(versionFile.javaVersion)
  if (!parsed.success) {
    throw new JavaRuntimeError('invalid-manifest', 'the version file has a malformed javaVersion field')
  }
  return parsed.data
}

export type JavaRuntimeProblem = 'unavailable' | 'invalid-manifest' | 'unsafe-path' | 'incomplete'

export class JavaRuntimeError extends Error {
  readonly problem: JavaRuntimeProblem

  constructor(problem: JavaRuntimeProblem, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'JavaRuntimeError'
    this.problem = problem
  }
}

/** Mojang's key for a platform in the "all" manifest. */
export function javaPlatformKey(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
  if (platform === 'win32') return arch === 'arm64' ? 'windows-arm64' : arch === 'ia32' ? 'windows-x86' : 'windows-x64'
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-os-arm64' : 'mac-os'
  return arch === 'ia32' ? 'linux-i386' : 'linux'
}

const DownloadInfo = z.object({
  sha1: z.string().regex(/^[0-9a-f]{40}$/i),
  size: z.number().int().nonnegative(),
  url: z.url(),
})

const AllManifest = z.record(
  z.string(),
  z.record(z.string(), z.array(z.object({ manifest: DownloadInfo, version: z.object({ name: z.string().min(1) }) }))),
)

const ComponentManifest = z.object({
  files: z.record(
    z.string(),
    z.discriminatedUnion('type', [
      z.object({
        type: z.literal('file'),
        executable: z.boolean().optional(),
        downloads: z.object({ raw: DownloadInfo }),
      }),
      z.object({ type: z.literal('directory') }),
      z.object({ type: z.literal('link'), target: z.string().min(1) }),
    ]),
  ),
})

export interface JavaRuntimesDeps {
  /** <data>/runtimes */
  readonly runtimesDir: string
  readonly downloader: Downloader
  /** Default: the key of this machine. */
  readonly platformKey?: string
  readonly allManifestUrl?: string
  readonly logger?: Logger
  readonly now?: () => Date
}

const COMPONENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const sha1Hex = (text: string) => createHash('sha1').update(text).digest('hex')
const isInside = (root: string, candidate: string) => {
  const rel = path.relative(root, candidate)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

async function readSheet(dir: string): Promise<Sheet | null> {
  try {
    return JavaRuntimeSheetSchema.parse(JSON.parse(await readFile(path.join(dir, RUNTIME_SHEET_NAME), 'utf8')))
  } catch {
    return null
  }
}

/** Where the Java home is: macOS runtimes keep it in jre.bundle/Contents/Home. */
async function homeOf(dir: string): Promise<string> {
  const bundle = path.join(dir, 'jre.bundle', 'Contents', 'Home')
  return (await stat(bundle).catch(() => null))?.isDirectory() === true ? bundle : dir
}

function executableName(): string {
  return process.platform === 'win32' ? 'java.exe' : 'java'
}

async function runtimeFromSheet(dir: string, sheet: Sheet): Promise<JavaRuntime | null> {
  const home = await homeOf(dir)
  const executable = path.join(home, 'bin', executableName())
  if (!(await stat(executable).catch(() => null))?.isFile()) return null
  return { component: sheet.component, version: sheet.version, home, executable }
}

export function createJavaRuntimes(deps: JavaRuntimesDeps): JavaRuntimes {
  const key = deps.platformKey ?? javaPlatformKey()
  const allUrl = deps.allManifestUrl ?? JAVA_RUNTIME_ALL_URL
  const now = deps.now ?? (() => new Date())

  async function list(): Promise<readonly JavaRuntime[]> {
    let names: string[]
    try {
      names = await readdir(deps.runtimesDir)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return []
      throw error
    }
    const found: JavaRuntime[] = []
    for (const name of names.sort()) {
      const dir = path.join(deps.runtimesDir, name)
      const sheet = await readSheet(dir)
      if (sheet === null || sheet.component !== name) continue
      const runtime = await runtimeFromSheet(dir, sheet)
      if (runtime !== null) found.push(runtime)
    }
    return found
  }

  /** The verified manifest of a component: from the copy kept by an earlier install, or the network. */
  async function loadManifest(
    component: string,
    dir: string,
    sheet: Sheet | null,
    options: DownloadOptions | undefined,
  ): Promise<{
    manifest: z.infer<typeof ComponentManifest>
    sheetSeed: Omit<Sheet, 'files' | 'bytes' | 'executable' | 'verifiedAt'>
  }> {
    const copyPath = path.join(dir, MANIFEST_COPY_NAME)
    if (sheet !== null) {
      const text = await readFile(copyPath, 'utf8').catch(() => null)
      if (text !== null && sha1Hex(text) === sheet.manifestSha1) {
        return {
          manifest: ComponentManifest.parse(JSON.parse(text)),
          sheetSeed: {
            schema: 1,
            component,
            version: sheet.version,
            platform: sheet.platform,
            manifestSha1: sheet.manifestSha1,
            manifestUrl: sheet.manifestUrl,
          },
        }
      }
    }
    const all = AllManifest.parse(JSON.parse(await deps.downloader.fetchText(allUrl, signalOf(options))))
    const target = all[key]?.[component]?.[0]
    if (target === undefined) {
      throw new JavaRuntimeError('unavailable', `Mojang offers no Java runtime "${component}" for ${key}`)
    }
    // A sheet that does not match the manifest is stale: remove it first, it is written again last.
    await rm(path.join(dir, RUNTIME_SHEET_NAME), { force: true })
    await mkdir(dir, { recursive: true })
    await deps.downloader.ensure(
      [
        {
          path: copyPath,
          urls: [target.manifest.url],
          sha1: target.manifest.sha1.toLowerCase(),
          size: target.manifest.size,
        },
      ],
      { ...options, phase: `java:${component}` },
    )
    const text = await readFile(copyPath, 'utf8')
    return {
      manifest: ComponentManifest.parse(JSON.parse(text)),
      sheetSeed: {
        schema: 1,
        component,
        version: target.version.name,
        platform: key,
        manifestSha1: target.manifest.sha1.toLowerCase(),
        manifestUrl: target.manifest.url,
      },
    }
  }

  async function ensure(component: string, options?: DownloadOptions): Promise<JavaRuntime> {
    if (!COMPONENT_NAME.test(component)) {
      throw new JavaRuntimeError('unsafe-path', `invalid Java runtime component name: ${component}`)
    }
    const dir = safeJoin(deps.runtimesDir, component)
    const sheet = await readSheet(dir)
    const { manifest, sheetSeed } = await loadManifest(component, dir, sheet, options)

    const items: DownloadItem[] = []
    const executables: string[] = []
    const directories: string[] = []
    const links: { path: string; target: string }[] = []
    let bytes = 0
    for (const [relative, entry] of Object.entries(manifest.files)) {
      let target: string
      try {
        target = safeJoin(dir, relative)
      } catch (error) {
        throw new JavaRuntimeError('unsafe-path', `unsafe path in the Java runtime manifest: ${relative}`, {
          cause: error,
        })
      }
      if (RESERVED_NAMES.has(path.relative(dir, target))) {
        throw new JavaRuntimeError('unsafe-path', `reserved name in the Java runtime manifest: ${relative}`)
      }
      if (entry.type === 'directory') directories.push(target)
      else if (entry.type === 'link') {
        // A link may point to a sibling folder ("../lib/x") but never leave the component folder.
        const resolved = path.resolve(path.dirname(target), entry.target)
        if (path.isAbsolute(entry.target) || /^[A-Za-z]:/.test(entry.target) || !isInside(dir, resolved)) {
          throw new JavaRuntimeError(
            'unsafe-path',
            `link ${relative} points outside the runtime folder: ${entry.target}`,
          )
        }
        links.push({ path: target, target: entry.target })
      } else {
        bytes += entry.downloads.raw.size
        items.push({
          path: target,
          urls: [entry.downloads.raw.url],
          sha1: entry.downloads.raw.sha1.toLowerCase(),
          size: entry.downloads.raw.size,
        })
        if (entry.executable === true) executables.push(target)
      }
    }
    await mkdir(dir, { recursive: true })
    for (const directory of directories) await mkdir(directory, { recursive: true })
    await deps.downloader.ensure(items, { ...options, phase: `java:${component}` })

    if (process.platform !== 'win32') {
      for (const file of executables) await chmod(file, 0o755)
      for (const link of links) await placeLink(link.path, link.target)
    } else if (links.length > 0) {
      deps.logger?.warn('links of the Java runtime manifest are not created on Windows', {
        component,
        count: links.length,
      })
    }

    const runtime = await runtimeFromSheet(dir, {
      ...sheetSeed,
      files: items.length,
      bytes,
      executable: '',
      verifiedAt: '',
    })
    if (runtime === null) {
      throw new JavaRuntimeError(
        'incomplete',
        `Java runtime ${component} is installed but ${executableName()} is missing from bin/`,
      )
    }
    const sheetOut: Sheet = {
      ...sheetSeed,
      files: items.length,
      bytes,
      executable: path.relative(dir, runtime.executable).split(path.sep).join('/'),
      verifiedAt: now().toISOString(),
    }
    await atomicWriteFile(path.join(dir, RUNTIME_SHEET_NAME), `${JSON.stringify(sheetOut, null, 2)}\n`)
    deps.logger?.info('java runtime verified', { component, version: runtime.version, files: items.length, bytes })
    return runtime
  }

  return { list, ensure }
}

function signalOf(options: DownloadOptions | undefined): { readonly signal?: AbortSignal } {
  return options?.signal === undefined ? {} : { signal: options.signal }
}

async function placeLink(linkPath: string, target: string): Promise<void> {
  const existing = await lstat(linkPath).catch(() => null)
  if (existing?.isSymbolicLink() === true && (await readlink(linkPath)) === target) return
  if (existing !== null) await rm(linkPath, { force: true })
  await mkdir(path.dirname(linkPath), { recursive: true })
  await symlink(target, linkPath)
}

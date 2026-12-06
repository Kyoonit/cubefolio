// Loader profiles (Fabric, Ornithe): the launcher profile published by each loader's meta server is
// validated, corrected where the game would not start, and written into the shared store as a
// version that inherits from the vanilla one. The libraries it lists are installed by installer.ts.
// The format of the loader profile index is defined in @mas/contracts (minecraftCache.ts).
import {
  AGENT_LOADERS,
  LOADER_PROFILE_INDEX_FILE,
  LoaderProfileIndexSchema,
  type AgentLoader,
  type LoaderProfileIndex,
} from '@mas/contracts'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import type { Logger } from '../platform/logger.ts'
import { safeJoin } from '../platform/safePath.ts'
import type { Downloader, LoaderSpec } from './types.ts'

/** Pointer file in the store: which profile id belongs to which (loader, game version, loader version). */
export const LOADER_INDEX_NAME = LOADER_PROFILE_INDEX_FILE

const SAFE_VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/
const SHA1 = /^[0-9a-f]{40}$/i

const ProfileLibrary = z.looseObject({
  name: z.string().min(1),
  url: z.string().optional(),
  sha1: z.string().regex(SHA1).optional(),
  size: z.number().int().nonnegative().optional(),
})

/** What the engine relies on in a loader profile; every other field is kept as it came. */
export const LoaderProfileSchema = z.looseObject({
  id: z.string().min(1),
  inheritsFrom: z.string().min(1),
  mainClass: z.string().min(1),
  libraries: z.array(ProfileLibrary),
})
export type LoaderProfile = z.infer<typeof LoaderProfileSchema>

export class LoaderProfileError extends Error {
  readonly loader: string
  readonly gameVersion: string

  constructor(loader: string, gameVersion: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'LoaderProfileError'
    this.loader = loader
    this.gameVersion = gameVersion
  }
}

/**
 * The Mojang versions Ornithe knows by another id (wave U5B). Ornithe calls Mojang's "1.0" "1.0.0":
 * its meta server also answers for "1.0", but with a profile that lists no calamus-intermediary-gen2
 * (the game could not load an agent), while the "1.0.0" profile lists calamus-intermediary-gen2:1.0.0.
 * Same game: Mojang's 1.0.json and Ornithe's 1.0.0.json name the same client jar (sha1
 * b679fea27f2284836202e9365e13a82552092e5d, 2362837 bytes, checked on 2026-12-05). From 1.1 on, the ids
 * are the same.
 */
const ORNITHE_IDS: ReadonlyMap<string, string> = new Map([['1.0', '1.0.0']])

/** The id a loader's meta server knows a Mojang game version by. */
function loaderGameId(kind: AgentLoader, gameVersion: string): string {
  return kind === 'ornithe' ? (ORNITHE_IDS.get(gameVersion) ?? gameVersion) : gameVersion
}

/** The profile URL of each loader, on its official meta server. */
export function loaderProfileUrl(kind: AgentLoader, gameVersion: string, loaderVersion: string): string {
  const mc = encodeURIComponent(loaderGameId(kind, gameVersion))
  const lv = encodeURIComponent(loaderVersion)
  switch (kind) {
    case 'fabric':
      return `https://meta.fabricmc.net/v2/versions/loader/${mc}/${lv}/profile/json`
    case 'ornithe':
      return `https://meta.ornithemc.net/v3/versions/fabric-loader/${mc}/${lv}/profile/json`
    case 'neoforge':
      // Wave U6C (D-233): NeoForge publishes no profile server; its profile comes out of its installer
      // jar (neoforgeInstaller.ts).
      throw new LoaderProfileError(
        kind,
        gameVersion,
        'the NeoForge profile comes from its installer, not a meta server',
      )
  }
}

/** Refuses an unknown loader and a version string that could not be a path segment. */
export function checkLoaderSpec(gameVersion: string, loader: LoaderSpec): void {
  if (!AGENT_LOADERS.includes(loader.kind)) {
    throw new LoaderProfileError(
      loader.kind,
      gameVersion,
      `unsupported loader "${loader.kind}" (expected: ${AGENT_LOADERS.join(', ')})`,
    )
  }
  for (const value of [gameVersion, loader.version]) {
    if (!SAFE_VERSION.test(value)) {
      throw new LoaderProfileError(loader.kind, gameVersion, `invalid version string: ${JSON.stringify(value)}`)
    }
  }
}

/**
 * Validates a profile and fixes its inheritance. Ornithe inherits from "<id>-vanilla", a version
 * only its own installer creates, <id> being Ornithe's id of the game (ORNITHE_IDS); the plain Mojang
 * version is the same game, so the profile is pointed at it. Any other parent is refused: the store
 * holds Mojang versions only.
 */
export function parseLoaderProfile(text: string, loader: LoaderSpec, gameVersion: string): LoaderProfile {
  let profile: LoaderProfile
  try {
    profile = LoaderProfileSchema.parse(JSON.parse(text))
  } catch (error) {
    throw new LoaderProfileError(
      loader.kind,
      gameVersion,
      `the ${loader.kind} profile for ${gameVersion} is not valid: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
  if (profile.inheritsFrom === `${loaderGameId(loader.kind, gameVersion)}-vanilla`) {
    profile = { ...profile, inheritsFrom: gameVersion }
  }
  if (profile.inheritsFrom !== gameVersion) {
    throw new LoaderProfileError(
      loader.kind,
      gameVersion,
      `the ${loader.kind} profile inherits from "${profile.inheritsFrom}", expected ${gameVersion}`,
    )
  }
  if (!SAFE_VERSION.test(profile.id)) {
    throw new LoaderProfileError(loader.kind, gameVersion, `unsafe profile id: ${JSON.stringify(profile.id)}`)
  }
  return profile
}

export function loaderIndexKey(loader: LoaderSpec, gameVersion: string): string {
  return `${loader.kind}/${gameVersion}/${loader.version}`
}

interface IndexRead {
  readonly file: string
  readonly entries: LoaderProfileIndex
  /** Why an index that exists could not be used (it is then read as empty); null otherwise. */
  readonly unreadable: string | null
}

function reasonOf(error: unknown): string {
  if (error instanceof z.ZodError) return `not a map of profile ids: ${z.prettifyError(error)}`
  if (error instanceof Error) {
    const code = errorCode(error)
    return code === undefined ? error.message : `${error.message} (${code})`
  }
  return String(error)
}

async function readIndex(storeDir: string): Promise<IndexRead> {
  const file = path.join(storeDir, LOADER_INDEX_NAME)
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { file, entries: {}, unreadable: null }
    return { file, entries: {}, unreadable: reasonOf(error) }
  }
  try {
    return { file, entries: LoaderProfileIndexSchema.parse(JSON.parse(text)), unreadable: null }
  } catch (error) {
    return { file, entries: {}, unreadable: reasonOf(error) }
  }
}

/**
 * Copies an unreadable index next to itself, under a new name, before it is rewritten: the entries
 * it may still hold stay readable by hand, nothing is deleted. Throws when the copy fails, so that
 * the index is never replaced without being kept.
 */
async function keepAside(file: string, reason: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  for (let n = 1; ; n++) {
    const target = `${file}.unreadable-${stamp}${n === 1 ? '' : `-${n}`}`
    try {
      await copyFile(file, target, constants.COPYFILE_EXCL)
      return target
    } catch (error) {
      if (errorCode(error) === 'EEXIST' && n < 100) continue
      throw new Error(
        `the loader profile index ${file} is unreadable (${reason}) and could not be kept aside before ` +
          `being rewritten: ${reasonOf(error)}`,
        { cause: error },
      )
    }
  }
}

export function profilePathOf(storeDir: string, profileId: string): string {
  return safeJoin(storeDir, 'versions', profileId, `${profileId}.json`)
}

/**
 * The profile already in the store for this loader, valid and correctly inherited, or null. No network.
 * An index that exists but cannot be read is said on `logger` and read as empty.
 */
export async function findLoaderProfile(
  storeDir: string,
  gameVersion: string,
  loader: LoaderSpec,
  logger?: Logger,
): Promise<{ readonly profileId: string; readonly profile: LoaderProfile } | null> {
  const index = await readIndex(storeDir)
  if (index.unreadable !== null) {
    logger?.warn('the loader profile index is unreadable, it is read as empty', {
      file: index.file,
      reason: index.unreadable,
    })
  }
  const profileId = index.entries[loaderIndexKey(loader, gameVersion)]
  if (profileId === undefined) return null
  try {
    const text = await readFile(profilePathOf(storeDir, profileId), 'utf8')
    const profile = parseLoaderProfile(text, loader, gameVersion)
    return profile.id === profileId ? { profileId, profile } : null
  } catch {
    return null
  }
}

export interface InstalledLoaderProfile {
  readonly profileId: string
  readonly profile: LoaderProfile
  /** True when the profile was already in the store (nothing fetched). */
  readonly reused: boolean
}

/**
 * Makes the loader profile present in `<store>/versions/<id>/<id>.json`. A valid profile already
 * there is reused, so an installed game starts offline; otherwise it is fetched from the loader's
 * meta server (official host, through the Downloader), validated and written atomically. An
 * unreadable index is copied aside (and said on `logger`) before it is rewritten.
 */
export async function installLoaderProfile(options: {
  readonly storeDir: string
  readonly downloader: Downloader
  readonly gameVersion: string
  readonly loader: LoaderSpec
  readonly signal?: AbortSignal
  readonly logger?: Logger
}): Promise<InstalledLoaderProfile> {
  const { storeDir, downloader, gameVersion, loader, logger } = options
  checkLoaderSpec(gameVersion, loader)
  const existing = await findLoaderProfile(storeDir, gameVersion, loader, logger)
  if (existing !== null) return { ...existing, reused: true }

  const url = loaderProfileUrl(loader.kind, gameVersion, loader.version)
  const text = await downloader.fetchText(url, options.signal === undefined ? {} : { signal: options.signal })
  const profile = parseLoaderProfile(text, loader, gameVersion)
  const file = profilePathOf(storeDir, profile.id)
  await mkdir(path.dirname(file), { recursive: true })
  await atomicWriteFile(file, `${JSON.stringify(profile, null, 2)}\n`)
  await recordLoaderProfile(storeDir, gameVersion, loader, profile.id, logger)
  return { profileId: profile.id, profile, reused: false }
}

/**
 * Writes `profileId` in the store's loader profile index for this loader, once the profile is written:
 * the entry is what makes an installed profile found again (findLoaderProfile). An unreadable index is
 * copied aside (and said on `logger`) before it is rewritten.
 */
export async function recordLoaderProfile(
  storeDir: string,
  gameVersion: string,
  loader: LoaderSpec,
  profileId: string,
  logger?: Logger,
): Promise<void> {
  const index = await readIndex(storeDir)
  if (index.unreadable !== null) {
    const keptAs = await keepAside(index.file, index.unreadable)
    logger?.warn('the unreadable loader profile index is kept aside, then rewritten with this loader only', {
      file: index.file,
      reason: index.unreadable,
      keptAs,
    })
  }
  const entries: LoaderProfileIndex = { ...index.entries, [loaderIndexKey(loader, gameVersion)]: profileId }
  await atomicWriteFile(index.file, `${JSON.stringify(entries, null, 2)}\n`)
}

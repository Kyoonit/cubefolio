// Reading and writing the shared settings.json. A damaged file is an explicit error, never a
// silent reset: the user's choices (library folder…) must not disappear without notice.
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from '@mas/contracts'
import { z } from 'zod'
import { atomicWriteFile, errorCode } from './atomicWrite.ts'
import { currentPathContext, resolvePaths, type MasPaths, type PathContext } from './paths.ts'

export class SettingsError extends Error {
  readonly file: string

  constructor(message: string, file: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SettingsError'
    this.file = file
  }
}

/** Reads settings.json. A missing file gives the default settings. */
export async function readSettings(file: string): Promise<Settings> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { ...DEFAULT_SETTINGS }
    throw new SettingsError(`cannot read ${file}`, file, { cause: error })
  }
  let json: unknown
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new SettingsError(`${file} is not valid JSON; fix or rename it`, file, { cause: error })
  }
  const parsed = SettingsSchema.safeParse(json)
  if (!parsed.success) {
    throw new SettingsError(`${file} does not match the settings format:\n${z.prettifyError(parsed.error)}`, file)
  }
  return parsed.data
}

/** Validates then writes settings.json atomically, creating its folder if needed. */
export async function writeSettings(file: string, settings: Settings): Promise<void> {
  const valid = SettingsSchema.parse(settings)
  await mkdir(dirname(file), { recursive: true })
  await atomicWriteFile(file, `${JSON.stringify(valid, null, 2)}\n`)
}

/** Reads, changes and writes settings.json. Unknown fields are kept. */
export async function updateSettings(file: string, change: (current: Settings) => Settings): Promise<Settings> {
  const next = change(await readSettings(file))
  await writeSettings(file, next)
  return next
}

/** Resolves the three locations, reading the library folder chosen in settings.json. */
export async function loadPaths(context: PathContext = currentPathContext()): Promise<MasPaths> {
  const { settingsFile } = resolvePaths(context)
  return resolvePaths(context, await readSettings(settingsFile))
}

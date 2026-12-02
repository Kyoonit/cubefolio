// The rendering studio (wave 08): its snapshot, the full journal of a session, and the folder of a
// session for mas-asset://session/… (the latest renders). The journal is the session's own file,
// `<data>/sessions/<id>/session.log` (JSON lines written by @mas/core, the token redacted), read
// again at each page: it survives an engine restart and holds every attempt of the session. The
// standard output of the game (game.log, next to it) is not part of it.
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { IsoDateSchema } from '@mas/contracts'
import { STUDIO_LOG_LEVELS, type StudioLogLine, type StudioLogPage } from '@mas/contracts/ipc'
import { dataFolders } from '@mas/core'
import type { CommandHandlers, EngineContext } from './context.ts'
import { sessionFolderOf, studioOf } from './studioObserver.ts'

export const SESSION_LOG_FILE = 'session.log'
const MESSAGE_MAX = 4000
/** Fields of a journal record that are not told again after the message. */
const KNOWN_FIELDS = new Set(['time', 'level', 'scope', 'message', 'session'])

const LEVELS: ReadonlySet<string> = new Set(STUDIO_LOG_LEVELS)

/** One line of session.log as the studio shows it; a line that is not a record is kept as it is. */
export function journalLine(raw: string): StudioLogLine {
  let record: unknown
  try {
    record = JSON.parse(raw)
  } catch {
    return { at: null, level: 'info', source: 'engine', message: raw.slice(0, MESSAGE_MAX) }
  }
  if (typeof record !== 'object' || record === null || Array.isArray(record)) {
    return { at: null, level: 'info', source: 'engine', message: raw.slice(0, MESSAGE_MAX) }
  }
  const fields = record as Record<string, unknown>
  const time =
    typeof fields['time'] === 'string' && IsoDateSchema.safeParse(fields['time']).success ? fields['time'] : null
  const level = typeof fields['level'] === 'string' && LEVELS.has(fields['level']) ? fields['level'] : 'info'
  const scope = typeof fields['scope'] === 'string' ? fields['scope'] : ''
  const source: StudioLogLine['source'] = scope.endsWith('.agent')
    ? 'agent'
    : scope.includes('game')
      ? 'game'
      : 'engine'
  const extra = Object.fromEntries(Object.entries(fields).filter(([key]) => !KNOWN_FIELDS.has(key)))
  const text = typeof fields['message'] === 'string' ? fields['message'] : ''
  const message = Object.keys(extra).length === 0 ? text : `${text} ${JSON.stringify(extra)}`
  return { at: time, level: level as StudioLogLine['level'], source, message: message.slice(0, MESSAGE_MAX) }
}

async function isDirectory(folder: string): Promise<boolean> {
  return stat(folder).then(
    (info) => info.isDirectory(),
    () => false,
  )
}

/** The folder of a session: one this engine opened, or one of `<data>/sessions`; null when there is none. */
export async function sessionFolder(ctx: EngineContext, sessionId: string): Promise<string | null> {
  const known = studioOf(ctx).sessionDir(sessionId)
  const folder = known ?? sessionFolderOf(dataFolders((await ctx.locations()).paths.dataDir.path).sessions, sessionId)
  return folder !== null && path.isAbsolute(folder) && (await isDirectory(folder)) ? folder : null
}

/** One page of the journal of a session (all its attempts, oldest first). */
export async function readJournalPage(
  folder: string | null,
  sessionId: string | null,
  offset: number,
  limit: number,
): Promise<StudioLogPage> {
  if (folder === null || sessionId === null) return { sessionId, total: 0, offset, lines: [] }
  let text: string
  try {
    text = await readFile(path.join(folder, SESSION_LOG_FILE), 'utf8')
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return { sessionId, total: 0, offset, lines: [] }
    throw error
  }
  const raw = text.split(/\r?\n/).filter((line) => line.trim() !== '')
  return { sessionId, total: raw.length, offset, lines: raw.slice(offset, offset + limit).map(journalLine) }
}

export const studioCommands = {
  'studio.status': (ctx) => Promise.resolve(studioOf(ctx).snapshot()),

  'studio.log': async (ctx, { sessionId, offset, limit }) => {
    const id = sessionId ?? studioOf(ctx).latestSessionId()
    return readJournalPage(id === null ? null : await sessionFolder(ctx, id), id, offset, limit)
  },

  'paths.session': async (ctx, { sessionId }) => ({ path: await sessionFolder(ctx, sessionId) }),
} satisfies Pick<CommandHandlers, 'studio.status' | 'studio.log' | 'paths.session'>

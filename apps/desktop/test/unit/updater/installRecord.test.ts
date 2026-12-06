import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  INSTALLER_LOG_LIMITS,
  createInstallRecordStore,
  decodeInstallerLog,
  installAttempt,
  installAttemptFile,
  installerLinesSince,
  installerLogFile,
} from '../../../src/main/updater/installRecord.ts'

/** A local time written the way the installer writes it. */
function stamp(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(
    date.getMinutes(),
  )}:${two(date.getSeconds())}`
}

const STARTED = new Date(2026, 11, 4, 10, 0, 0)
const at = (minutes: number) => new Date(STARTED.getTime() + minutes * 60_000)

function utf16le(text: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
}

const folders: string[] = []
function tempFolder(): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'cubefolio-install-record-'))
  folders.push(folder)
  return folder
}
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

describe('paths', () => {
  it('puts the marker in <data>\\updates and the log under LOCALAPPDATA\\<executable name>\\logs', () => {
    expect(installAttemptFile(path.join('D:', 'data'))).toBe(path.join('D:', 'data', 'updates', 'install-attempt.json'))
    const local = path.resolve('/Users/me/AppData/Local')
    expect(installerLogFile({ LOCALAPPDATA: local }, '/home', 'Cubefolio U2 Trial')).toBe(
      path.join(local, 'Cubefolio U2 Trial', 'logs', 'installer.log'),
    )
    const home = path.resolve('/home/me')
    expect(installerLogFile({}, home, 'Cubefolio')).toBe(
      path.join(home, 'AppData', 'Local', 'Cubefolio', 'logs', 'installer.log'),
    )
    expect(installerLogFile({ LOCALAPPDATA: 'relative' }, home, 'Cubefolio')).toBe(
      path.join(home, 'AppData', 'Local', 'Cubefolio', 'logs', 'installer.log'),
    )
  })
})

describe('installer log', () => {
  it('decodes UTF-16LE with its BOM and UTF-8', () => {
    const text = `${stamp(at(0))} start version=1.1.0 updated=1 silent=1\r\n`
    expect(decodeInstallerLog(utf16le(text))).toBe(text)
    expect(decodeInstallerLog(Buffer.from(text, 'utf8'))).toBe(text)
    expect(decodeInstallerLog(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]))).toBe(text)
  })

  it('keeps the lines dated from two minutes before the start, undated lines with the line before', () => {
    const text = [
      `${stamp(at(-60))} start version=1.0.0 updated=0 silent=0`,
      `${stamp(at(-60))} installed version=1.0.0`,
      'an undated line of the old run',
      `${stamp(at(-1))} start version=1.1.0 updated=1 silent=1`,
      'detail of that line',
      `${stamp(at(1))} error code=5`,
      '',
    ].join('\r\n')
    expect(installerLinesSince(text, STARTED)).toEqual([
      `${stamp(at(-1))} start version=1.1.0 updated=1 silent=1`,
      'detail of that line',
      `${stamp(at(1))} error code=5`,
    ])
  })

  it('keeps the last 40 lines, each cut to 500 characters, without control characters', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `${stamp(at(1))} line=${i}`)
    lines[49] = `${stamp(at(1))} ${'x'.repeat(800)}\u0007`
    const kept = installerLinesSince(lines.join('\n'), STARTED)
    expect(kept).toHaveLength(INSTALLER_LOG_LIMITS.lines)
    expect(kept[0]).toContain('line=10')
    expect(kept.at(-1)).toHaveLength(INSTALLER_LOG_LIMITS.chars)
    expect(kept.at(-1)).not.toContain('\u0007')
  })
})

describe('store on disk', () => {
  it('writes, reads and removes the marker; reads the log of the attempt', async () => {
    const folder = tempFolder()
    const logFile = path.join(folder, 'logs', 'installer.log')
    const store = createInstallRecordStore({ markerFile: installAttemptFile(folder), installerLogFile: logFile })
    expect(await store.read()).toEqual({ kind: 'absent' })
    expect(await store.installerLog(STARTED)).toEqual({ exists: false, lines: [] })

    const attempt = installAttempt('1.0.0', '1.1.0', STARTED, 'now')
    await store.write(attempt)
    expect(await store.read()).toEqual({ kind: 'ok', attempt })
    store.writeSync({ ...attempt, via: 'on-quit' })
    expect(JSON.parse(readFileSync(installAttemptFile(folder), 'utf8'))).toMatchObject({
      format: 'mas.install-attempt',
      via: 'on-quit',
    })

    await store.write(attempt)
    mkdirSync(path.dirname(logFile), { recursive: true })
    writeFileSync(logFile, utf16le(`${stamp(at(0))} start version=1.1.0 updated=1 silent=1\r\n`))
    expect(await store.installerLog(STARTED)).toEqual({
      exists: true,
      lines: [`${stamp(at(0))} start version=1.1.0 updated=1 silent=1`],
    })

    await store.remove()
    expect(await store.read()).toEqual({ kind: 'absent' })
    await store.remove()
  })

  it('reports an unreadable marker without touching it', async () => {
    const folder = tempFolder()
    const marker = installAttemptFile(folder)
    const store = createInstallRecordStore({ markerFile: marker, installerLogFile: path.join(folder, 'x.log') })
    await store.write(installAttempt('1.0.0', '1.1.0', STARTED, 'now'))
    writeFileSync(marker, '{ broken')
    expect((await store.read()).kind).toBe('unreadable')
    writeFileSync(marker, JSON.stringify({ format: 'other' }))
    expect((await store.read()).kind).toBe('unreadable')
    expect(readFileSync(marker, 'utf8')).toBe(JSON.stringify({ format: 'other' }))
  })
})

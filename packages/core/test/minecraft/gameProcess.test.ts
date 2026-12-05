// The crash evidence of startGame after an abnormal exit (wave U6B, D-227): a Fabric Loader refusal
// read from logs/latest.log when there is no crash report. The "game" is Node itself, which writes
// the files a real game would write and exits.
import { mkdir, mkdtemp, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { startGame } from '../../src/minecraft/gameProcess.ts'

const REFUSAL = [
  '[12:00:00] [main/INFO]: Loading Minecraft 1.21.4 with Fabric Loader 0.20.1',
  '[12:00:01] [main/ERROR]: Incompatible mods found!',
  'net.fabricmc.loader.impl.FormattedException: duplicate mod twin',
  '\tat net.fabricmc.loader.impl.FabricLoaderImpl.load(FabricLoaderImpl.java:186) ~[fabric-loader-0.20.1.jar:?]',
  '',
].join('\n')

async function gameDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'cubefolio-game-test-'))
}

/** A "game" that writes `files` (relative to its folder) and exits with `code`. */
function run(dir: string, files: Record<string, string>, code: number) {
  const script = `
    const fs = require('node:fs'), path = require('node:path')
    for (const [name, text] of Object.entries(${JSON.stringify(files)})) {
      fs.mkdirSync(path.dirname(name), { recursive: true })
      fs.writeFileSync(name, text)
    }
    process.exit(${code})`
  return startGame(
    {
      launch: { command: process.execPath, args: ['-e', script], cwd: dir },
      logFile: path.join(dir, 'game.log'),
      gameDir: dir,
    },
    { drainMs: 200 },
  )
}

describe('startGame crash evidence', () => {
  it('names the loader refusal read from logs/latest.log', async () => {
    const dir = await gameDir()
    const exit = await (await run(dir, { 'logs/latest.log': REFUSAL }, 1)).exited
    expect(exit.code).toBe(1)
    expect(exit.crash).toEqual({
      kind: 'fabric-loader',
      file: path.join(dir, 'logs', 'latest.log'),
      summary: 'duplicate mod twin',
    })
  })

  it('keeps the crash report first when there is one', async () => {
    const dir = await gameDir()
    const report = '---- Minecraft Crash Report ----\nDescription: Initializing game\n'
    const exit = await (await run(dir, { 'logs/latest.log': REFUSAL, 'crash-reports/crash-1.txt': report }, 1)).exited
    expect(exit.crash?.kind).toBe('crash-report')
    expect(exit.crash?.summary).toBe('Initializing game')
  })

  it('ignores a game log older than the launch, and a log without a loader error', async () => {
    const stale = await gameDir()
    await mkdir(path.join(stale, 'logs'))
    await writeFile(path.join(stale, 'logs', 'latest.log'), REFUSAL)
    const old = new Date(Date.now() - 60_000)
    await utimes(path.join(stale, 'logs', 'latest.log'), old, old)
    const fromStale = await (await run(stale, {}, 1)).exited
    expect(fromStale.crash).toEqual({ kind: 'exit-code', file: null, summary: 'the game exited with code 1' })

    const clean = await gameDir()
    const normal = '[12:00:00] [main/INFO]: Loading Minecraft 1.21.4 with Fabric Loader 0.20.1\n'
    const fromClean = await (await run(clean, { 'logs/latest.log': normal }, 1)).exited
    expect(fromClean.crash?.kind).toBe('exit-code')
  })

  it('reads no loader refusal after a stop by the engine: a cancellation is not a refusal (U6B review P3)', async () => {
    const dir = await gameDir()
    const script = `
      const fs = require('node:fs')
      fs.mkdirSync('logs', { recursive: true })
      fs.writeFileSync('logs/latest.log', ${JSON.stringify(REFUSAL)})
      fs.writeFileSync('ready', '')
      setInterval(() => {}, 1000)`
    const game = await startGame(
      {
        launch: { command: process.execPath, args: ['-e', script], cwd: dir },
        logFile: path.join(dir, 'game.log'),
        gameDir: dir,
      },
      { drainMs: 200 },
    )
    const deadline = Date.now() + 10_000
    while (!(await stat(path.join(dir, 'ready')).catch(() => null)) && Date.now() < deadline) {
      await new Promise((done) => setTimeout(done, 50))
    }
    const exit = await game.kill()
    expect(exit.forced).toBe(true)
    expect(exit.crash).toEqual({
      kind: 'exit-code',
      file: null,
      summary: 'the game was stopped by the engine (process tree killed)',
    })
  })

  it('gives no evidence after a clean exit, whatever the log says', async () => {
    const dir = await gameDir()
    const exit = await (await run(dir, { 'logs/latest.log': REFUSAL }, 0)).exited
    expect(exit.crash).toBeNull()
  })
})

// Wave U6C (D-233): FancyModLoader never ends a launch it refuses (an error screen or window waits for a
// click, FML 12 exits only under CI), so the launch is watched: once FML's refusal is in the game's log,
// the game is stopped within seconds with FML's sentence. A stop by the engine for any other reason is
// never read as a refusal.
const FML_REFUSAL = [
  '[12:00:02] [main/ERROR]: Missing or unsupported mandatory dependencies:',
  "\tMod ID: 'mas_t_dep', Requested by: 'mas_t_missing', Expected range: '[1.0,)', Actual version: '[MISSING]'",
  '',
].join('\n')

/** A "game" that writes `files` once started, then runs until it is stopped. */
function hang(dir: string, files: Record<string, string>, options: Parameters<typeof startGame>[1]) {
  const script = `
    const fs = require('node:fs'), path = require('node:path')
    for (const [name, text] of Object.entries(${JSON.stringify(files)})) {
      fs.mkdirSync(path.dirname(name), { recursive: true })
      fs.writeFileSync(name, text)
    }
    fs.writeFileSync('ready', '')
    setInterval(() => {}, 1000)`
  return startGame(
    {
      launch: { command: process.execPath, args: ['-e', script], cwd: dir },
      logFile: path.join(dir, 'game.log'),
      gameDir: dir,
    },
    { drainMs: 200, ...options },
  )
}

describe('startGame and a NeoForge launch', () => {
  it("stops a launch FML refused within seconds, with FML's own sentence", async () => {
    const dir = await gameDir()
    const game = await hang(
      dir,
      { 'logs/latest.log': FML_REFUSAL },
      { loader: 'neoforge', watchIntervalMs: 50, watchGraceMs: 100 },
    )
    const exit = await game.exited
    expect(exit.forced).toBe(true)
    expect(exit.crash).toEqual({
      kind: 'neoforge-loader',
      file: path.join(dir, 'logs', 'latest.log'),
      summary:
        "Missing or unsupported mandatory dependencies: Mod ID: 'mas_t_dep', Requested by: 'mas_t_missing', Expected range: '[1.0,)', Actual version: '[MISSING]'",
    })
    expect(exit.durationMs).toBeLessThan(5000)
  })

  it('reads a stop by the engine before the watch acted as a stop, never as a refusal', async () => {
    const dir = await gameDir()
    const game = await hang(
      dir,
      { 'logs/latest.log': FML_REFUSAL },
      { loader: 'neoforge', watchIntervalMs: 50, watchGraceMs: 60_000 },
    )
    const deadline = Date.now() + 10_000
    while (!(await stat(path.join(dir, 'ready')).catch(() => null)) && Date.now() < deadline) {
      await new Promise((done) => setTimeout(done, 50))
    }
    const exit = await game.kill()
    expect(exit.crash).toEqual({
      kind: 'exit-code',
      file: null,
      summary: 'the game was stopped by the engine (process tree killed)',
    })
  })

  it("reads FML 12's error on stderr after it exits by itself, and passes the environment asked for", async () => {
    const dir = await gameDir()
    const script = `
      require('node:fs').writeFileSync('ci', String(process.env.CI))
      process.stderr.write('There was a fatal startup error:\\nFile bad.jar is not a jar file\\n')
      process.exit(1)`
    const game = await startGame(
      {
        launch: { command: process.execPath, args: ['-e', script], cwd: dir },
        logFile: path.join(dir, 'game.log'),
        gameDir: dir,
      },
      { drainMs: 200, loader: 'neoforge', env: { CI: 'true' }, watchIntervalMs: 60_000 },
    )
    const exit = await game.exited
    expect(exit.forced).toBe(false)
    expect(exit.crash).toEqual({
      kind: 'neoforge-loader',
      file: path.join(dir, 'game.log'),
      summary: 'File bad.jar is not a jar file',
    })
    expect(await readFile(path.join(dir, 'ci'), 'utf8')).toBe('true')
  })

  it('never reads the output of an earlier launch, and keeps a crash report when FML said nothing', async () => {
    const dir = await gameDir()
    await writeFile(path.join(dir, 'game.log'), 'There was a fatal startup error:\nFile old.jar is not a jar file\n')
    const exit = await (await run(dir, {}, 1)).exited
    expect(exit.crash?.kind).toBe('exit-code')

    const neo = await gameDir()
    await writeFile(path.join(neo, 'game.log'), 'There was a fatal startup error:\nFile old.jar is not a jar file\n')
    const report = '---- Minecraft Crash Report ----\nDescription: Rendering overlay\n'
    const script = `
      const fs = require('node:fs')
      fs.mkdirSync('crash-reports')
      fs.writeFileSync('crash-reports/crash-1.txt', ${JSON.stringify(report)})
      process.exit(1)`
    const game = await startGame(
      {
        launch: { command: process.execPath, args: ['-e', script], cwd: neo },
        logFile: path.join(neo, 'game.log'),
        gameDir: neo,
      },
      { drainMs: 200, loader: 'neoforge' },
    )
    const crashed = await game.exited
    expect(crashed.crash?.kind).toBe('crash-report')
    expect(crashed.crash?.summary).toBe('Rendering overlay')
  })
})

// `mas doctor`: checks the environment and says what blocks the use of Cubefolio.
import { exec, execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { open, rm, stat, statfs } from 'node:fs/promises'
import { arch, release } from 'node:os'
import path from 'node:path'
import {
  DOCTOR_REPORT_SCHEMA_VERSION,
  DoctorReportSchema,
  type DoctorCheck,
  type DoctorReport,
  type DoctorStatus,
} from '@mas/contracts'
import { currentPathContext, errorCode, loadPaths, type PathContext, type ResolvedPath } from '@mas/core'

/** Minimum versions. Node and npm come from package.json "engines"; Java 17 is what Gradle 9 needs. */
export const REQUIREMENTS = {
  nodeMajor: 24,
  npmMajor: 11,
  javaMajor: 17,
  /** JDK of docs/TECHNICAL_DECISIONS.md, part 3 (required by Minecraft 26.x). */
  javaRecommendedMajor: 25,
} as const

/** Below this much free space nothing can be generated; below the warning level it will run out soon. */
export const DISK_FAIL_BYTES = 1024 ** 3
export const DISK_WARN_BYTES = 10 * 1024 ** 3

/**
 * Longest data folder before Windows paths risk the 260-character limit: the deepest files of the
 * Minecraft store (libraries\org\lwjgl\…\*-natives-windows-arm64.jar) add about 150 characters.
 */
export const MAX_DATA_DIR_LENGTH = 100

export interface DoctorEnvironment {
  readonly nodeVersion: string
  readonly platform: { readonly os: string; readonly release: string; readonly arch: string }
  readonly pathContext: PathContext
  /** Combined stdout and stderr of a command, or null when it cannot be run. */
  commandOutput(command: string, args: readonly string[]): Promise<string | null>
}

export function systemEnvironment(): DoctorEnvironment {
  return {
    nodeVersion: process.version,
    platform: { os: process.platform, release: release(), arch: arch() },
    pathContext: currentPathContext(),
    commandOutput,
  }
}

const COMMAND_TIMEOUT_MS = 15_000

function commandOutput(command: string, args: readonly string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const done = (error: Error | null, stdout: string, stderr: string) =>
      resolve(error === null ? `${stdout}${stderr}` : null)
    const options = { timeout: COMMAND_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' as const }
    // npm is a .cmd script on Windows, which only a shell can start. The command line is constant.
    if (process.platform === 'win32' && command === 'npm') exec(['npm', ...args].join(' '), options, done)
    else execFile(command, [...args], options, done)
  })
}

const majorOf = (version: string) => Number.parseInt(version.replace(/^v/, ''), 10)

function check(
  id: string,
  label: string,
  status: DoctorStatus,
  value: string | null,
  message: string,
  details: DoctorCheck['details'] = {},
): DoctorCheck {
  return { id, label, status, value, message, details }
}

function checkNode(version: string): DoctorCheck {
  const ok = majorOf(version) >= REQUIREMENTS.nodeMajor
  return check(
    'node',
    'Node.js',
    ok ? 'ok' : 'fail',
    version,
    ok ? 'supported version' : `Node.js ${REQUIREMENTS.nodeMajor} or later is required (see .nvmrc)`,
  )
}

async function checkNpm(env: DoctorEnvironment): Promise<DoctorCheck> {
  const output = await env.commandOutput('npm', ['--version'])
  const version = output?.trim().split(/\s+/).pop() ?? null
  if (version === null || Number.isNaN(majorOf(version))) {
    return check('npm', 'npm', 'fail', null, 'npm not found: it comes with Node.js')
  }
  const ok = majorOf(version) >= REQUIREMENTS.npmMajor
  return check(
    'npm',
    'npm',
    ok ? 'ok' : 'fail',
    version,
    ok ? 'supported version' : `npm ${REQUIREMENTS.npmMajor} or later is required`,
  )
}

/** Major version from the output of `java -version` ("1.8.0_402" → 8, "25.0.5" → 25). */
export function javaMajorOf(output: string): { version: string; major: number } | null {
  const match = /version "([^"]+)"/.exec(output)
  const version = match?.[1]
  if (version === undefined) return null
  const parts = version.split(/[._+-]/).map((part) => Number.parseInt(part, 10))
  const major = parts[0] === 1 ? parts[1] : parts[0]
  return major === undefined || Number.isNaN(major) ? null : { version, major }
}

async function checkJava(env: DoctorEnvironment): Promise<DoctorCheck> {
  const javaHome = env.pathContext.env['JAVA_HOME']?.trim()
  const p = env.platform.os === 'win32' ? path.win32 : path.posix
  const command = javaHome ? p.join(javaHome, 'bin', env.platform.os === 'win32' ? 'java.exe' : 'java') : 'java'
  const found = javaMajorOf((await env.commandOutput(command, ['-version'])) ?? '')
  const details = { command }
  if (found === null) {
    return check(
      'java',
      'Java',
      'fail',
      null,
      `Java not found (${command}): install JDK ${REQUIREMENTS.javaRecommendedMajor} to build the capture agents`,
      details,
    )
  }
  if (found.major < REQUIREMENTS.javaMajor) {
    return check(
      'java',
      'Java',
      'fail',
      found.version,
      `Java ${REQUIREMENTS.javaMajor} or later is required by Gradle; JDK ${REQUIREMENTS.javaRecommendedMajor} is recommended`,
      details,
    )
  }
  if (found.major < REQUIREMENTS.javaRecommendedMajor) {
    return check(
      'java',
      'Java',
      'warn',
      found.version,
      `works, but JDK ${REQUIREMENTS.javaRecommendedMajor} is the recommended version`,
      details,
    )
  }
  return check('java', 'Java', 'ok', found.version, 'supported version', details)
}

async function checkGit(env: DoctorEnvironment): Promise<DoctorCheck> {
  const output = await env.commandOutput('git', ['--version'])
  const version = output === null ? null : (/git version (\S+)/.exec(output)?.[1] ?? null)
  return version === null
    ? check('git', 'Git', 'fail', null, 'Git not found: the project lives in a Git repository')
    : check('git', 'Git', 'ok', version, 'found')
}

async function nearestExisting(dir: string): Promise<string> {
  for (let current = path.resolve(dir); ;) {
    try {
      await stat(current)
      return current
    } catch (error) {
      const parent = path.dirname(current)
      if (errorCode(error) !== 'ENOENT' || parent === current) throw error
      current = parent
    }
  }
}

/** Writes and removes a probe file: on Windows, access rights are only known by trying. */
async function probeWrite(dir: string): Promise<string | null> {
  const probe = path.join(dir, `.mas-doctor-${randomBytes(4).toString('hex')}.tmp`)
  try {
    const handle = await open(probe, 'wx')
    await handle.close()
  } catch (error) {
    return `cannot write in ${dir} (${errorCode(error) ?? String(error)})`
  }
  await rm(probe, { force: true })
  return null
}

async function checkFolder(id: string, label: string, resolved: ResolvedPath): Promise<DoctorCheck> {
  const details = { source: resolved.source, exists: false }
  try {
    const existing = await nearestExisting(resolved.path)
    details.exists = existing === path.resolve(resolved.path)
    if (!(await stat(existing)).isDirectory()) {
      return check(id, label, 'fail', resolved.path, `${existing} is a file, not a folder`, details)
    }
    const problem = await probeWrite(existing)
    if (problem !== null) return check(id, label, 'fail', resolved.path, problem, details)
    return check(
      id,
      label,
      'ok',
      resolved.path,
      details.exists ? 'writable' : 'will be created (parent folder is writable)',
      details,
    )
  } catch (error) {
    return check(
      id,
      label,
      'fail',
      resolved.path,
      `cannot check the folder (${errorCode(error) ?? String(error)})`,
      details,
    )
  }
}

function checkPathLength(env: DoctorEnvironment, dataDir: string): DoctorCheck {
  const length = dataDir.length
  const details = { length, limit: MAX_DATA_DIR_LENGTH }
  if (env.platform.os !== 'win32')
    return check('pathLength', 'Path length', 'info', String(length), 'no 260-character limit on this system', details)
  return length > MAX_DATA_DIR_LENGTH
    ? check(
        'pathLength',
        'Path length',
        'warn',
        String(length),
        `the data folder is ${length} characters long: Minecraft files inside it may exceed the Windows 260-character limit; choose a shorter MAS_DATA_DIR`,
        details,
      )
    : check(
        'pathLength',
        'Path length',
        'ok',
        String(length),
        `data folder under ${MAX_DATA_DIR_LENGTH} characters`,
        details,
      )
}

const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GiB`

async function checkDisk(dirs: Readonly<Record<string, string>>): Promise<DoctorCheck> {
  const details: Record<string, number> = {}
  try {
    for (const [name, dir] of Object.entries(dirs)) {
      const stats = await statfs(await nearestExisting(dir))
      details[`${name}FreeBytes`] = stats.bavail * stats.bsize
    }
  } catch (error) {
    return check(
      'diskSpace',
      'Free disk space',
      'warn',
      null,
      `cannot measure the free space (${errorCode(error) ?? String(error)})`,
      details,
    )
  }
  const free = Math.min(...Object.values(details))
  const value = gib(free)
  if (free < DISK_FAIL_BYTES)
    return check(
      'diskSpace',
      'Free disk space',
      'fail',
      value,
      `at least ${gib(DISK_FAIL_BYTES)} free is required`,
      details,
    )
  if (free < DISK_WARN_BYTES)
    return check(
      'diskSpace',
      'Free disk space',
      'warn',
      value,
      `less than ${gib(DISK_WARN_BYTES)} free: Minecraft versions and collections will soon fill it`,
      details,
    )
  return check('diskSpace', 'Free disk space', 'ok', value, 'enough free space', details)
}

async function checkGpu(env: DoctorEnvironment): Promise<DoctorCheck> {
  let names: string[] = []
  if (env.platform.os === 'win32') {
    const output = await env.commandOutput('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }',
    ])
    names = (output ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  } else if (env.platform.os === 'linux') {
    const output = await env.commandOutput('lspci', [])
    names = (output ?? '')
      .split('\n')
      .filter((line) => /VGA|3D|Display/.test(line))
      .map((line) => line.replace(/^\S+\s+/, '').trim())
  }
  return names.length > 0
    ? check('gpu', 'Graphics card', 'info', names.join('; '), 'detected (information only)', { count: names.length })
    : check('gpu', 'Graphics card', 'info', null, 'not detected (information only; rendering needs one)', { count: 0 })
}

export async function runDoctor(env: DoctorEnvironment, toolVersion: string): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [checkNode(env.nodeVersion)]
  checks.push(...(await Promise.all([checkNpm(env), checkJava(env), checkGit(env)])))
  try {
    const paths = await loadPaths(env.pathContext)
    checks.push(
      await checkFolder('configDir', 'Settings folder', paths.configDir),
      await checkFolder('dataDir', 'Data folder', paths.dataDir),
      await checkFolder('libraryDir', 'Library folder', paths.libraryDir),
      checkPathLength(env, paths.dataDir.path),
      await checkDisk({ data: paths.dataDir.path, library: paths.libraryDir.path }),
    )
  } catch (error) {
    // A damaged settings.json: the folders cannot be resolved until it is fixed.
    checks.push(
      check('settings', 'settings.json', 'fail', null, error instanceof Error ? error.message : String(error)),
    )
  }
  checks.push(await checkGpu(env))
  return DoctorReportSchema.parse({
    schema: DOCTOR_REPORT_SCHEMA_VERSION,
    tool: { name: 'mas', version: toolVersion },
    platform: env.platform,
    ok: checks.every((c) => c.status !== 'fail'),
    checks,
  })
}

const MARKS: Record<DoctorStatus, string> = { ok: 'ok  ', warn: 'WARN', fail: 'FAIL', info: 'info' }

export function formatDoctorReport(report: DoctorReport): string {
  const width = Math.max(...report.checks.map((c) => c.label.length))
  const lines = [
    `mas ${report.tool.version} doctor (${report.platform.os} ${report.platform.release} ${report.platform.arch})`,
    '',
  ]
  for (const c of report.checks) {
    lines.push(`  [${MARKS[c.status]}] ${c.label.padEnd(width)}  ${c.value ?? '-'}`)
    if (c.status !== 'ok') lines.push(`  ${' '.repeat(8 + width)}${c.message}`)
  }
  const failures = report.checks.filter((c) => c.status === 'fail').length
  const warnings = report.checks.filter((c) => c.status === 'warn').length
  lines.push(
    '',
    report.ok
      ? `Ready (${warnings} warning(s)).`
      : `Not ready: ${failures} blocking problem(s), ${warnings} warning(s).`,
    '',
  )
  return lines.join('\n')
}

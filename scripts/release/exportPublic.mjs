// Writes the tree of the public repository Kyoonit/cubefolio (D-135): the files committed in this
// development copy, without the tests and the tools that only run them, and with the npm scripts
// that need them taken out. The public repository holds the code and what rebuilds it; the tests
// stay in the maintainer's development copy.
//   node scripts/release/exportPublic.mjs --out <folder>
// <folder> is a clone of the public repository with nothing uncommitted (or an empty folder after
// `git init`): its tracked files are replaced one by one by the export (its .git folder stays), and the
// result is staged with the executable mode of the gradlew scripts. Commit and push there.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { guarded, parseArgs, ReleaseError, runAsScript, UsageError } from './lib/common.mjs'

const USAGE = 'node scripts/release/exportPublic.mjs --out <folder>'

/** What the public repository leaves out: folder prefixes (ending in /), files, patterns. */
export const LEFT_OUT = [
  'tests/',
  'apps/desktop/test/',
  /^packages\/[^/]+\/test\//,
  /^agents\/(?:.+\/)?src\/test\//,
  'scripts/perf/',
  'scripts/test-mc.mjs',
  'scripts/release/localUpdateTest.mjs',
  'playwright.config.ts',
  'tsconfig.playwright.json',
  'apps/desktop/vite.ui.config.ts',
  'vitest.config.ts',
  'docs/TEST_PLAN.md',
  '.github/workflows/',
]

/** The npm scripts that need what is left out, per package.json. */
export const DROPPED_SCRIPTS = {
  'package.json': [
    'test',
    'test:ui',
    'test:e2e',
    'perf:explorer',
    'perf:core',
    'agents:test',
    'test:mc',
    'check:all',
    'test:packaged',
    'test:update',
  ],
  'apps/desktop/package.json': ['build:e2e'],
}

/** The root `check` of the public repository: the same checks, without the tests. */
export const PUBLIC_CHECK = 'npm run lint && npm run typecheck && npm run hygiene:check && npm run docs:check'

/** The rule of LEFT_OUT that leaves `file` (a path relative to the root, with /) out; undefined if kept. */
export function leftOutBy(file) {
  return LEFT_OUT.find((rule) =>
    typeof rule === 'string' ? (rule.endsWith('/') ? file.startsWith(rule) : file === rule) : rule.test(file),
  )
}

export const isLeftOut = (file) => leftOutBy(file) !== undefined

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Removes the line of each dropped script, keeping the file's own layout. */
export function publicPackageJson(text, file) {
  let result = text
  for (const name of DROPPED_SCRIPTS[file] ?? []) {
    const line = new RegExp(`^[ \\t]*"${escaped(name)}": "(?:[^"\\\\]|\\\\.)*",?\\r?\\n`, 'm')
    if (!line.test(result)) throw new ReleaseError(`${file}: no script "${name}" to leave out`)
    result = result.replace(line, '')
  }
  if (file === 'package.json') {
    const check = /^([ \t]*"check": )"(?:[^"\\]|\\.)*"/m
    if (!check.test(result)) throw new ReleaseError('package.json: no "check" script')
    result = result.replace(check, `$1${JSON.stringify(PUBLIC_CHECK)}`)
  }
  // A dropped last entry leaves a comma before the closing brace.
  result = result.replace(/,(\r?\n[ \t]*\})/g, '$1')
  JSON.parse(result)
  return result
}

/** The root tsconfig.json without its reference to the Playwright project. */
export function publicTsconfig(text) {
  const reference = /\{\s*"path": "tsconfig\.playwright\.json"\s*\},?\s*/
  if (!reference.test(text)) throw new ReleaseError('tsconfig.json: no reference to tsconfig.playwright.json')
  const result = text.replace(reference, '').replace(/,(\s*\])/g, '$1')
  JSON.parse(result)
  return result
}

/** The content written for `file`, or null when it is copied unchanged. */
export function transformed(file, text) {
  if (file in DROPPED_SCRIPTS) return publicPackageJson(text, file)
  if (file === 'tsconfig.json') return publicTsconfig(text)
  return null
}

function git(ctx, cwd, args) {
  const result = ctx.run('git', args, { cwd })
  if (result.status !== 0) throw new ReleaseError(`git ${args.join(' ')} failed: ${result.stderr.trim()}`)
  return result.stdout
}

const tracked = (ctx, cwd) =>
  git(ctx, cwd, ['ls-files', '-z'])
    .split('\0')
    .filter((file) => file !== '')

/**
 * The files that `git ls-files --stage -z` lists with the executable mode (the `gradlew` scripts).
 * Windows does not record this mode, so a copy loses it: the export sets it again in the clone's index.
 */
export function executableFiles(stage) {
  return stage
    .split('\0')
    .map((entry) => /^100755 [0-9a-f]+ \d+\t(.+)$/.exec(entry)?.[1])
    .filter((file) => file !== undefined)
}

/** Empties a clone of the public repository of its tracked files, one file at a time. */
function emptyClone(ctx, out) {
  if (git(ctx, out, ['status', '--porcelain']).trim() !== '') {
    throw new ReleaseError(`${out} has uncommitted changes: commit or discard them first`)
  }
  const folders = new Set()
  for (const file of tracked(ctx, out)) {
    unlinkSync(join(out, file))
    for (let folder = dirname(file); folder !== '.'; folder = dirname(folder)) folders.add(folder)
  }
  // Deepest first; a folder that still holds an untracked or ignored file stays.
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
    const path = join(out, folder)
    if (existsSync(path) && readdirSync(path).length === 0) rmdirSync(path)
  }
}

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, () => {
    const { values } = parseArgs(argv, { values: ['--out'] })
    if (values['--out'] === undefined) throw new UsageError('--out <folder> is required')
    const out = resolve(values['--out'])
    // Inside the project, in the folder Git ignores: never a folder next to the project.
    const inside = relative(join(ctx.root, '.mas-data'), out)
    if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
      throw new ReleaseError(
        'the export goes to a folder under .mas-data/ (ignored by Git), for example .mas-data/public-repo',
      )
    }
    if (git(ctx, ctx.root, ['status', '--porcelain']).trim() !== '') {
      throw new ReleaseError('the development copy has uncommitted changes: the export takes committed files only')
    }
    if (!existsSync(join(out, '.git'))) {
      throw new ReleaseError(
        `${out} is not a Git repository: clone the public repository there first ` +
          '(git clone https://github.com/Kyoonit/cubefolio.git .mas-data/public-repo)',
      )
    }
    emptyClone(ctx, out)

    let written = 0
    const left = new Map()
    for (const file of tracked(ctx, ctx.root)) {
      const rule = leftOutBy(file)
      if (rule !== undefined) {
        left.set(String(rule), (left.get(String(rule)) ?? 0) + 1)
        continue
      }
      const target = join(out, file)
      mkdirSync(dirname(target), { recursive: true })
      const source = join(ctx.root, file)
      const content = file.endsWith('.json') ? transformed(file, readFileSync(source, 'utf8')) : null
      if (content === null) copyFileSync(source, target)
      else writeFileSync(target, content, 'utf8')
      written += 1
    }
    // Staged, with the executable mode the copy lost, so that `git status` in the clone shows the change.
    git(ctx, out, ['add', '-A'])
    const executables = executableFiles(git(ctx, ctx.root, ['ls-files', '--stage', '-z'])).filter(
      (file) => !isLeftOut(file),
    )
    if (executables.length > 0) git(ctx, out, ['update-index', '--chmod=+x', '--', ...executables])
    const commit = git(ctx, ctx.root, ['rev-parse', '--short', 'HEAD']).trim()
    ctx.log(`exported ${written} files of ${commit} to ${out}, staged (${executables.length} executable)`)
    for (const [rule, count] of left) ctx.log(`  left out ${String(count).padStart(4)}  ${rule}`)
    return 0
  })
}

runAsScript(import.meta.url, main)

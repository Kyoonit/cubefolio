// Sets one version in every package of the release and commits it (docs/RELEASE_GUIDE.md, section 5).
//   node scripts/release/prepare.mjs <version> [--dry-run] [--no-commit] [--allow-dirty] [--root <repo>]
// One version for the root, packages/contracts, packages/core, packages/cli and apps/desktop, with the
// internal @mas/* references between all packages and the matching fields of package-lock.json.
// packages/sdk keeps its own version (D-98: the SDK follows the export contract, not the application);
// only its @mas/* references move. CHANGELOG.md must hold the section of the version. The working
// tree must be clean; the commit is "Release: version X.Y.Z" without any trailer.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { RELEASE_VERSION_PATTERN } from '../../packages/contracts/src/release.ts'
import { readChangelog, releaseNotes } from './lib/changelog.mjs'
import { guarded, parseArgs, ReleaseError, runAsScript, UsageError } from './lib/common.mjs'

const USAGE = 'node scripts/release/prepare.mjs <version> [--dry-run] [--no-commit] [--allow-dirty]'

/** Packages that take the release version, and the one that only follows its references. */
const VERSIONED = [
  'package.json',
  'packages/contracts/package.json',
  'packages/core/package.json',
  'packages/cli/package.json',
  'apps/desktop/package.json',
]
const REFERENCING = [...VERSIONED, 'packages/sdk/package.json']
/** The names whose version moves with the release (the SDK's does not). */
const MOVING_NAMES = ['@mas/contracts', '@mas/core', '@mas/cli', '@mas/desktop']
const DEPENDENCY_SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })

/** Edits only the version text of a package.json, so that its formatting stays as Prettier wrote it. */
function rewritePackage(text, version, setOwnVersion) {
  let out = text
  if (setOwnVersion) out = out.replace(/^( {2}"version": ")[^"]*(")/m, `$1${version}$2`)
  return out.replace(/^(\s+"@mas\/(?:contracts|core|cli|desktop)": ")[^"]*(")/gm, `$1${version}$2`)
}

function rewriteLockEntry(entry, version, setOwnVersion) {
  if (entry === undefined) return
  if (setOwnVersion) entry.version = version
  for (const section of DEPENDENCY_SECTIONS) {
    for (const name of MOVING_NAMES) if (entry[section]?.[name] !== undefined) entry[section][name] = version
  }
}

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, async () => {
    const { positional, values, flags } = parseArgs(argv, {
      values: ['--root'],
      flags: ['--dry-run', '--no-commit', '--allow-dirty'],
    })
    if (positional.length !== 1) throw new UsageError('give exactly one version')
    const version = positional[0]
    const root = values['--root'] ?? ctx.root
    const dryRun = flags.has('--dry-run')
    if (!RELEASE_VERSION_PATTERN.test(version)) {
      throw new ReleaseError(`"${version}" is not a release version (X.Y.Z or X.Y.Z-beta.N)`)
    }

    // The notes must exist before anything is touched.
    const { heading } = releaseNotes(readChangelog(root), version)
    ctx.log(`CHANGELOG.md: section [${heading}] found`)

    const status = git(root, ['status', '--porcelain'])
    if (status.status !== 0) throw new ReleaseError(`git status failed in ${root}`)
    const dirty = status.stdout.trim() !== ''
    if (dirty && !flags.has('--allow-dirty')) {
      const message = 'the working tree has uncommitted changes (commit or stash them, or pass --allow-dirty)'
      if (!dryRun) throw new ReleaseError(message)
      ctx.log(`warning: ${message}; a real run would refuse`)
    }

    // Compute every new text first: nothing is written unless all of them are ready.
    const writes = []
    for (const file of REFERENCING) {
      const path = join(root, file)
      if (!existsSync(path)) throw new ReleaseError(`missing ${file}`)
      const before = readFileSync(path, 'utf8')
      const after = rewritePackage(before, version, VERSIONED.includes(file))
      const parsed = JSON.parse(after)
      if (VERSIONED.includes(file) && parsed.version !== version)
        throw new ReleaseError(`${file}: no "version" line found`)
      writes.push({ file, path, before, after })
    }
    const lockPath = join(root, 'package-lock.json')
    if (existsSync(lockPath)) {
      const before = readFileSync(lockPath, 'utf8')
      const lock = JSON.parse(before)
      const eol = before.includes('\r\n') ? '\r\n' : '\n'
      const render = (value) => `${JSON.stringify(value, null, 2)}\n`.replaceAll('\n', eol)
      if (render(lock) !== before)
        throw new ReleaseError('package-lock.json is not in the format npm writes (2 spaces)')
      lock.version = version
      rewriteLockEntry(lock.packages?.[''], version, true)
      for (const file of REFERENCING) {
        const directory = file.slice(0, -'/package.json'.length)
        if (file !== 'package.json') rewriteLockEntry(lock.packages?.[directory], version, VERSIONED.includes(file))
      }
      writes.push({ file: 'package-lock.json', path: lockPath, before, after: render(lock) })
    }

    const changed = writes.filter((write) => write.before !== write.after)
    for (const write of writes) ctx.log(`${write.before === write.after ? 'unchanged' : 'update   '} ${write.file}`)
    if (dryRun) {
      ctx.log(`dry run: nothing written; ${changed.length} file(s) would change to ${version}`)
      if (!flags.has('--no-commit') && changed.length > 0)
        ctx.log(`dry run: would commit "Release: version ${version}"`)
      return 0
    }
    for (const write of changed) writeFileSync(write.path, write.after)

    if (flags.has('--no-commit')) {
      ctx.log(`versions set to ${version}; no commit (--no-commit)`)
      return 0
    }
    if (changed.length === 0) {
      ctx.log(`everything is already at ${version}; nothing to commit`)
      return 0
    }
    const files = changed.map((write) => write.file)
    const add = git(root, ['add', '--', ...files])
    if (add.status !== 0) throw new ReleaseError(`git add failed: ${add.stderr.trim()}`)
    const commit = git(root, ['commit', '-m', `Release: version ${version}`, '--', ...files])
    if (commit.status !== 0) throw new ReleaseError(`git commit failed: ${(commit.stderr || commit.stdout).trim()}`)
    ctx.log(`committed "Release: version ${version}" (${files.length} file(s))`)
    return 0
  })
}

runAsScript(import.meta.url, main)

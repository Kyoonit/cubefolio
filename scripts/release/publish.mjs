// Publishes a signed release to the public releases repository with the GitHub CLI.
//   node scripts/release/publish.mjs <version> [--yes] [--dir apps/desktop/dist] [--root <repo>]
// Without --yes: a dry run. It prints the plan and runs nothing. With --yes, and GH_TOKEN in the
// environment (never printed): verify (verify.mjs), extract the notes (notes.mjs), then on
// PRODUCT.releases create the release as a draft when it is missing (pre-release for a beta), upload
// ONLY the files of the release list that the release lacks (lib/releaseFiles.mjs, never the whole
// build folder), check that all of them are there, and publish the draft. It can be run again after
// any failure: what is already uploaded with the right size is not uploaded again, an upload that
// stopped halfway is replaced, and nothing is created twice.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PRODUCT } from '../../apps/desktop/src/shared/product.ts'
import { readChangelog, releaseNotes } from './lib/changelog.mjs'
import { guarded, parseArgs, ReleaseError, runAsScript, UsageError } from './lib/common.mjs'
import { testConfigFile } from './lib/keys.mjs'
import { releaseFiles } from './lib/releaseFiles.mjs'
import { main as verifyMain } from './verify.mjs'

const USAGE = 'node scripts/release/publish.mjs <version> [--yes] [--dir apps/desktop/dist]'

/** The GitHub CLI, run without a shell. Tests inject their own `ctx.gh`. */
export function runGh(args, options = {}) {
  const result = spawnSync('gh', args, {
    encoding: 'utf8',
    env: options.env ?? process.env,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error !== undefined)
    return { status: 127, stdout: '', stderr: 'the GitHub CLI (gh) is not installed or not on the PATH' }
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

/** What would be published, from the version alone. */
export function publishPlan(version) {
  const files = releaseFiles(version)
  return {
    tag: `v${version}`,
    repo: `${PRODUCT.releases.owner}/${PRODUCT.releases.repo}`,
    title: `${PRODUCT.name} ${version}`,
    prerelease: files.channel === 'beta',
    files: files.all,
  }
}

const NOT_FOUND = /not found|HTTP 404/i

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, async () => {
    const { positional, values, flags } = parseArgs(argv, { values: ['--dir', '--root'], flags: ['--yes'] })
    if (positional.length !== 1) throw new UsageError('give exactly one version')
    const version = positional[0]
    const root = values['--root'] ?? ctx.root
    const dir = resolve(root, values['--dir'] ?? join('apps', 'desktop', 'dist'))
    const plan = publishPlan(version)
    const gh = ctx.gh ?? runGh
    const target = ['--repo', plan.repo]

    if (!flags.has('--yes')) {
      ctx.log(`DRY RUN: nothing is verified, created or uploaded. Add --yes to publish.`)
      ctx.log(`release ${plan.tag} in ${plan.repo} (${plan.prerelease ? 'pre-release' : 'stable'}), "${plan.title}"`)
      ctx.log('files (only the ones the release lacks are uploaded):')
      for (const name of plan.files) {
        const file = join(dir, name)
        ctx.log(
          `  ${existsSync(file) ? `${String(statSync(file).size).padStart(11)} bytes` : '    MISSING    '}  ${name}`,
        )
      }
      ctx.log('steps with --yes:')
      ctx.log(`  1. verify ${dir} (tag ${plan.tag})`)
      ctx.log('  2. notes from the CHANGELOG.md section of the version')
      ctx.log(
        `  3. gh release view ${plan.tag} ${target.join(' ')}; if missing: gh release create ${plan.tag} --draft${plan.prerelease ? ' --prerelease' : ''} ...`,
      )
      ctx.log(
        `  4. gh release upload ${plan.tag} <missing files> ${target.join(' ')} (an unfinished upload is deleted first)`,
      )
      ctx.log(`  5. gh release edit ${plan.tag} --draft=false ${target.join(' ')} (publishes the draft)`)
      if (testConfigFile(undefined, ctx.env) !== null)
        ctx.log('MAS_UPDATE_TEST_CONFIG is set: --yes would refuse to publish (a test build is never published)')
      return 0
    }

    // A test build (D-103) is never published: it trusts a test key and reads a feed on this
    // computer. The verification below is always the production one, whatever the environment.
    if (testConfigFile(undefined, ctx.env) !== null) {
      throw new ReleaseError(
        'MAS_UPDATE_TEST_CONFIG is set: a test build is never published (unset it, then build again without it)',
      )
    }
    const token = ctx.env.GH_TOKEN
    if (token === undefined || token === '')
      throw new ReleaseError('GH_TOKEN is not set: it must hold a token allowed to write the releases of ' + plan.repo)

    ctx.log(`1/5 verifying ${dir}`)
    const productionEnv = { ...ctx.env }
    delete productionEnv.MAS_UPDATE_TEST_CONFIG
    const verified = await verifyMain(['--dir', dir, '--tag', plan.tag, '--root', root], { ...ctx, env: productionEnv })
    if (verified !== 0) throw new ReleaseError('verification failed: nothing was published')

    ctx.log('2/5 release notes')
    const notes = releaseNotes(readChangelog(root), version).body
    const notesFolder = mkdtempSync(join(tmpdir(), 'mas-notes-'))
    const notesFile = join(notesFolder, 'notes.md')
    writeFileSync(notesFile, `${notes}\n`)
    try {
      const run = (args) => {
        const result = gh(args, { env: ctx.env })
        return result
      }
      const view = () => {
        const result = run(['release', 'view', plan.tag, ...target, '--json', 'isDraft,isPrerelease,assets'])
        if (result.status === 0) return JSON.parse(result.stdout)
        if (NOT_FOUND.test(result.stderr)) return null
        throw new ReleaseError(`gh release view failed: ${result.stderr.trim().split('\n')[0]}`)
      }
      const must = (result, what) => {
        if (result.status !== 0) throw new ReleaseError(`${what} failed: ${result.stderr.trim().split('\n')[0]}`)
      }

      ctx.log(`3/5 release ${plan.tag} in ${plan.repo}`)
      let release = view()
      if (release === null) {
        const create = [
          'release',
          'create',
          plan.tag,
          ...target,
          '--draft',
          '--title',
          plan.title,
          '--notes-file',
          notesFile,
        ]
        if (plan.prerelease) create.push('--prerelease')
        must(run(create), 'gh release create')
        ctx.log('    created as a draft')
        release = view() ?? { isDraft: true, assets: [] }
      } else {
        ctx.log(`    already exists (${release.isDraft ? 'draft' : 'published'}), reusing it`)
      }

      // What the release already holds: a file counts only when fully uploaded with the right size.
      const localSize = (name) => statSync(join(dir, name)).size
      const state = () => {
        const held = new Map((release.assets ?? []).map((asset) => [asset.name, asset]))
        const good = []
        const broken = []
        const absent = []
        for (const name of plan.files) {
          const asset = held.get(name)
          if (asset === undefined) absent.push(name)
          else if (asset.state !== undefined && asset.state !== 'uploaded') broken.push(name)
          else if (asset.size !== undefined && asset.size !== localSize(name)) broken.push(name)
          else good.push(name)
        }
        return { good, broken, absent }
      }

      let { good, broken, absent } = state()
      ctx.log(`4/5 files: ${good.length} already there, ${broken.length} to replace, ${absent.length} to upload`)
      for (const name of broken)
        must(run(['release', 'delete-asset', plan.tag, name, ...target, '--yes']), `gh release delete-asset ${name}`)
      const upload = [...broken, ...absent]
      if (upload.length > 0) {
        must(
          run(['release', 'upload', plan.tag, ...upload.map((name) => join(dir, name)), ...target]),
          'gh release upload',
        )
        release = view() ?? release
        ;({ good, broken, absent } = state())
      }
      if (broken.length + absent.length > 0) {
        throw new ReleaseError(
          `the release still lacks ${[...broken, ...absent].join(', ')}: it stays a draft, run this command again`,
        )
      }

      if (release.isDraft) {
        must(
          run(['release', 'edit', plan.tag, ...target, '--draft=false', `--prerelease=${String(plan.prerelease)}`]),
          'gh release edit',
        )
        ctx.log(`5/5 published ${plan.tag}`)
      } else {
        ctx.log('5/5 already published: nothing more to do')
      }
      return 0
    } finally {
      rmSync(notesFolder, { recursive: true, force: true })
    }
  })
}

runAsScript(import.meta.url, main)

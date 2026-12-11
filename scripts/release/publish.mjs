// Publishes a signed release to the public releases repository with the GitHub CLI.
//   node scripts/release/publish.mjs <version> [--yes] [--drop-agents-pack] [--dir apps/desktop/dist] [--root <repo>]
// Without --yes: a dry run. It prints the plan and runs nothing. With --yes, and GH_TOKEN in the
// environment (never printed): verify (verify.mjs), extract the notes (notes.mjs), then on
// PRODUCT.releases create the release as a draft when it is missing (pre-release for a beta), upload
// ONLY the published files of the release list that the release lacks (lib/releaseFiles.mjs: the
// installer and the updater's files, never the whole build folder), remove any other file from the
// release but those of an agents pack (agents.json, agents.json.sig and the jars that release:agents
// uploaded, D-247), check that all of them are there, publish the draft, and delete the published releases
// older than the KEPT_RELEASES newest, keeping their tags (D-136). It can be run again after any
// failure: what is already uploaded with the right size is not uploaded again, an upload that stopped
// halfway is replaced, and nothing is created twice. D-247: an agents pack already on the release is
// kept only while it works with the installer published (the one of --dir, win-unpacked included):
// later than the agents it bundles, and every jar it names either on the release with its size or
// bundled by it. Otherwise nothing is changed and the command stops, unless --drop-agents-pack, which
// removes the pack's files with the other stray files (run release:agents again for this installer).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AGENTS_PACK_FILES, releaseTag } from '../../packages/contracts/src/release.ts'
import { PRODUCT } from '../../apps/desktop/src/shared/product.ts'
import { readChangelog, releaseNotes } from './lib/changelog.mjs'
import { guarded, parseArgs, ReleaseError, runAsScript, UsageError } from './lib/common.mjs'
import { testConfigFile } from './lib/keys.mjs'
import { isAgentsPackAsset, releaseFiles } from './lib/releaseFiles.mjs'
import { readBundle, readPack } from './agentsPack.mjs'
import { main as verifyMain } from './verify.mjs'

const USAGE = 'node scripts/release/publish.mjs <version> [--yes] [--drop-agents-pack] [--dir apps/desktop/dist]'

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

/** How many published releases stay on GitHub: the newest ones (D-136). Their tags always stay. */
export const KEPT_RELEASES = 2

/** The title of the release of `version`: "Cubefolio 1.0.0", or "Cubefolio 1.0.0 Beta 2" for a beta. */
export function releaseTitle(version) {
  const beta = /^(\d+\.\d+\.\d+)-beta\.(\d+)$/.exec(version)
  return beta === null ? `${PRODUCT.name} ${version}` : `${PRODUCT.name} ${beta[1]} Beta ${beta[2]}`
}

/**
 * The tags of the published releases to delete so that only `keep` stay: `current` and the newest
 * others by publication date. A draft is never deleted (an unfinished run may still need it).
 */
export function releasesToDelete(releases, current, keep = KEPT_RELEASES) {
  const others = releases
    .filter((release) => !release.isDraft && release.tagName !== current)
    .sort((a, b) => String(b.publishedAt ?? '').localeCompare(String(a.publishedAt ?? '')))
  return others.slice(Math.max(0, keep - 1)).map((release) => release.tagName)
}

/** What would be published, from the version alone. */
export function publishPlan(version) {
  const files = releaseFiles(version)
  return {
    tag: releaseTag(version),
    repo: `${PRODUCT.releases.owner}/${PRODUCT.releases.repo}`,
    title: releaseTitle(version),
    prerelease: files.channel === 'beta',
    files: files.published,
  }
}

const NOT_FOUND = /not found|HTTP 404/i

/**
 * D-247: why an agents pack (its agents.json) would no longer work with the installer whose bundled
 * agents are `bundle` (readBundle), the release holding `assets` (name -> size); null when it works.
 * The application refuses a pack that is not later than its bundled agents, and fails on a jar it can
 * neither copy from its own resources (same SHA-256) nor download from the release.
 */
export function stalePackReason(pack, bundle, assets) {
  const problems = []
  if (!(Date.parse(pack.generatedAt) > Date.parse(bundle.manifest.generatedAt))) {
    problems.push(
      `its agents (generatedAt ${pack.generatedAt}) are not later than the ones this installer bundles (${bundle.manifest.generatedAt})`,
    )
  }
  const jars = new Map(pack.agents.map((agent) => [agent.jar.file, agent.jar]))
  const missing = [...jars.values()]
    .filter((jar) => !bundle.sha256s.has(jar.sha256) && assets.get(jar.file) !== jar.size)
    .map((jar) => jar.file)
    .sort()
  if (missing.length > 0) {
    problems.push(`it relies on ${missing.join(', ')}, which neither the release holds nor this installer bundles`)
  }
  return problems.length === 0 ? null : problems.join('; ')
}

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, async () => {
    const { positional, values, flags } = parseArgs(argv, {
      values: ['--dir', '--root'],
      flags: ['--yes', '--drop-agents-pack'],
    })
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
        `  4. gh release upload ${plan.tag} <missing files> ${target.join(' ')} (an unfinished upload, and any file not listed above, is deleted first; the files of an agents pack, agents.json, agents.json.sig and the jars, are kept)`,
      )
      ctx.log(
        flags.has('--drop-agents-pack')
          ? '     --drop-agents-pack: an agents pack on the release is removed with the other files (run release:agents again for this installer)'
          : '     an agents pack on the release is first checked against the agents of this installer (win-unpacked): one that would no longer work stops the command before any change (--drop-agents-pack removes it)',
      )
      ctx.log(`  5. gh release edit ${plan.tag} --draft=false ${target.join(' ')} (publishes the draft)`)
      ctx.log(
        `  6. gh release delete <tag> ${target.join(' ')} --yes for every published release but the ${KEPT_RELEASES} newest (tags stay)`,
      )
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

    ctx.log(`1/6 verifying ${dir}`)
    const productionEnv = { ...ctx.env }
    delete productionEnv.MAS_UPDATE_TEST_CONFIG
    const verified = await verifyMain(['--dir', dir, '--tag', plan.tag, '--root', root], { ...ctx, env: productionEnv })
    if (verified !== 0) throw new ReleaseError('verification failed: nothing was published')

    ctx.log('2/6 release notes')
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

      ctx.log(`3/6 release ${plan.tag} in ${plan.repo}`)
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

      // D-247: an agents pack on the release must still work with this installer, or go on request.
      const assets = new Map((release.assets ?? []).map((asset) => [asset.name, asset.size]))
      const dropPack = flags.has('--drop-agents-pack')
      if (assets.has(AGENTS_PACK_FILES.manifest) && !dropPack) {
        const bundle = readBundle(dir, version)
        const packFolder = join(notesFolder, 'agents-pack')
        must(
          run([
            'release',
            'download',
            plan.tag,
            ...target,
            '--pattern',
            AGENTS_PACK_FILES.manifest,
            '--dir',
            packFolder,
          ]),
          'gh release download agents.json',
        )
        const why = stalePackReason(readPack(packFolder).manifest, bundle, assets)
        if (why !== null) {
          throw new ReleaseError(
            `the agents pack on ${plan.tag} would no longer work with this installer: ${why}. Nothing was changed. Publish with --drop-agents-pack to remove it (then run "npm run release:agents -- ${version}" again for this installer), or publish the installer it was made for`,
          )
        }
        ctx.log('    its agents pack still works with this installer: kept')
      }

      // Any other file (a screenshot, a build record, a file of an older chain) leaves the release,
      // but those of an agents pack (D-247): release:agents uploads them after the release.
      const others = (release.assets ?? []).map((asset) => asset.name).filter((name) => !plan.files.includes(name))
      const extra = others.filter((name) => dropPack || !isAgentsPackAsset(name))
      const kept = others.length - extra.length
      let { good, broken, absent } = state()
      ctx.log(
        `4/6 files: ${good.length} already there, ${broken.length} to replace, ${absent.length} to upload, ${extra.length} to remove, ${kept} of an agents pack kept`,
      )
      for (const name of [...extra, ...broken])
        must(run(['release', 'delete-asset', plan.tag, name, ...target, '--yes']), `gh release delete-asset ${name}`)
      if (extra.length > 0) ctx.log(`    removed ${extra.join(', ')}`)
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
        ctx.log(`5/6 published ${plan.tag}`)
      } else {
        ctx.log('5/6 already published')
      }

      // Only the newest releases stay on the page (D-136); the updater only ever reads the latest one.
      const listed = run(['release', 'list', ...target, '--json', 'tagName,isDraft,publishedAt', '--limit', '200'])
      must(listed, 'gh release list')
      const old = releasesToDelete(JSON.parse(listed.stdout), plan.tag)
      ctx.log(`6/6 older releases: ${old.length === 0 ? 'none to delete' : `${old.length} to delete`}`)
      for (const tag of old) {
        must(run(['release', 'delete', tag, ...target, '--yes']), `gh release delete ${tag}`)
        ctx.log(`    deleted ${tag} (its tag stays)`)
      }
      return 0
    } finally {
      rmSync(notesFolder, { recursive: true, force: true })
    }
  })
}

runAsScript(import.meta.url, main)

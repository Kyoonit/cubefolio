// Writes the channel files of the release, build-info.json and sbom.cdx.json beside the installer.
//   node scripts/release/buildInfo.mjs [--dir apps/desktop/dist] [--version <v>] [--root <repo>]
// Channel files: electron-builder (github provider) writes only latest.yml, even for a beta; the
// release needs beta.yml (and latest.yml for a stable), so beta.yml is written as a byte copy of it
// (lib/releaseFiles.mjs, writeChannelFiles; D-104). Both first receive the release notes of every
// version, one top-level `releaseNotes` line from CHANGELOG.md (lib/feedNotes.mjs, wave U2): only two
// GitHub releases stay (D-136), so the application reads the notes of the versions in between there.
// A TEST build of a version without a CHANGELOG.md section takes the [Unreleased] section.
// --version is accepted only with MAS_UPDATE_TEST_CONFIG (a test build of another version).
// build-info.json (BuildInfoSchema): commit, dirty, date, tool versions, the SHA-256 of the capture
// agents (agents/dist/agents.json) and the update keys and feed the build trusts: those of
// releaseKeys.json and GitHub, or, when MAS_UPDATE_TEST_CONFIG names a test configuration, its keys
// (marked `test`) and its generic feed. scripts/release/verify.mjs refuses such a build in production.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BuildInfoSchema, RELEASE_FORMATS, channelOfVersion } from '../../packages/contracts/src/release.ts'
import { PRODUCT } from '../../apps/desktop/src/shared/product.ts'
import { readChangelog } from './lib/changelog.mjs'
import { guarded, parseArgs, readJson, ReleaseError, releaseVersion, runAsScript } from './lib/common.mjs'
import { readReleaseKeys, readTestConfig, testConfigFile } from './lib/keys.mjs'
import { BUILD_INFO_FILE, SBOM_FILE, writeChannelFiles } from './lib/releaseFiles.mjs'

const USAGE = 'node scripts/release/buildInfo.mjs [--dir apps/desktop/dist] [--version <v>]'

function packageVersion(root, name, declared) {
  const file = join(root, 'node_modules', name, 'package.json')
  if (existsSync(file)) {
    const version = readJson(file).version
    if (typeof version === 'string') return version
  }
  return declared ?? 'unknown'
}

function readAgents(root) {
  const file = join(root, 'agents', 'dist', 'agents.json')
  if (!existsSync(file)) {
    throw new ReleaseError(
      'agents/dist/agents.json is missing: run "npm run agents:build" first (an installer ships the agents)',
    )
  }
  const manifest = readJson(file)
  if (!Array.isArray(manifest.agents) || manifest.agents.length === 0) {
    throw new ReleaseError('agents/dist/agents.json lists no agent')
  }
  return manifest.agents.map((agent) => ({ file: agent.jar?.file, sha256: agent.jar?.sha256 }))
}

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, () => {
    const { values } = parseArgs(argv, { values: ['--dir', '--version', '--root'] })
    const root = values['--root'] ?? ctx.root
    const dir = resolve(root, values['--dir'] ?? join('apps', 'desktop', 'dist'))
    const appPackage = readJson(join(root, 'apps', 'desktop', 'package.json'))
    const testFile = testConfigFile(undefined, ctx.env)
    const version = releaseVersion(root, values['--version'], testFile)
    const channel = channelOfVersion(version)
    if (channel === null) throw new ReleaseError(`"${version}" is not a release version`)
    // First, so that a build of another version is refused before anything is written.
    const channelFiles = writeChannelFiles(dir, version, { changelog: readChangelog(root), test: testFile !== null })

    const head = ctx.run('git', ['rev-parse', 'HEAD'], { cwd: root })
    const status = ctx.run('git', ['status', '--porcelain'], { cwd: root })
    if (head.status !== 0 || status.status !== 0) throw new ReleaseError('git could not describe the working tree')

    let updateKeys
    let feed
    if (testFile === null) {
      updateKeys = readReleaseKeys(root).map((key) => ({ keyId: key.keyId, source: 'release' }))
      feed = { provider: 'github', owner: PRODUCT.releases.owner, repo: PRODUCT.releases.repo }
    } else {
      const config = readTestConfig(testFile)
      updateKeys = config.keys.map((key) => ({ keyId: key.keyId, source: 'test' }))
      feed = { provider: 'generic', url: config.feedUrl }
    }

    const developerDependencies = appPackage.devDependencies ?? {}
    const npmVersion = ctx.run('npm', ['--version'], { cwd: root })
    const info = BuildInfoSchema.parse({
      format: RELEASE_FORMATS.buildInfo.format,
      version: RELEASE_FORMATS.buildInfo.version,
      product: { name: PRODUCT.name, id: PRODUCT.appUserModelId },
      appVersion: version,
      channel,
      commit: head.stdout.trim(),
      dirty: status.stdout.trim() !== '',
      builtAt: new Date().toISOString(),
      tools: {
        node: process.versions.node,
        npm: npmVersion.status === 0 ? npmVersion.stdout.trim() : 'unknown',
        electron: packageVersion(root, 'electron', developerDependencies.electron),
        'electron-builder': packageVersion(root, 'electron-builder', developerDependencies['electron-builder']),
        'electron-updater': packageVersion(root, 'electron-updater', developerDependencies['electron-updater']),
        platform: `${process.platform}-${process.arch}`,
      },
      agents: readAgents(root),
      updateKeys,
      feed,
    })

    // The inventory of the dependencies. The application bundles its libraries at build time, so
    // they sit in devDependencies: `npm sbom` lists those too (it does not drop them by default).
    const sbom = ctx.run('npm', ['sbom', '--sbom-format', 'cyclonedx'], { cwd: root })
    if (sbom.status !== 0) throw new ReleaseError(`npm sbom failed: ${sbom.stderr.trim().split('\n')[0]}`)
    let bom
    try {
      bom = JSON.parse(sbom.stdout)
    } catch {
      throw new ReleaseError('npm sbom did not write JSON')
    }
    if (bom.bomFormat !== 'CycloneDX') throw new ReleaseError('npm sbom did not write a CycloneDX document')

    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, BUILD_INFO_FILE), `${JSON.stringify(info, null, 2)}\n`)
    writeFileSync(join(dir, SBOM_FILE), `${JSON.stringify(bom, null, 2)}\n`)
    ctx.log(
      `release notes of ${channelFiles.notes.length} version${channelFiles.notes.length === 1 ? '' : 's'} written into latest.yml (${channelFiles.notes.join(', ')})${channelFiles.dropped > 0 ? `, ${channelFiles.dropped} older left out (FEED_NOTES_LIMITS)` : ''}`,
    )
    if (channelFiles.written.length > 0) {
      ctx.log(`wrote ${channelFiles.written.join(', ')} (copy of latest.yml) in ${dir}`)
    }
    ctx.log(
      `wrote ${BUILD_INFO_FILE} (commit ${info.commit.slice(0, 12)}, dirty ${String(info.dirty)}) and ${SBOM_FILE} in ${dir}`,
    )
    if (testFile !== null) ctx.log('warning: this is a TEST build (test keys, generic feed): it can never be published')
    if (info.dirty) ctx.log('warning: the working tree has uncommitted changes: verify.mjs refuses to publish it')
    return 0
  })
}

runAsScript(import.meta.url, main)

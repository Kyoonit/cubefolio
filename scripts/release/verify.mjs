// Checks a signed release folder before it is published (and again in CI).
//   node scripts/release/verify.mjs [--dir apps/desktop/dist] [--tag vX.Y.Z] [--test-config <file> [--version <v>]] [--root <repo>]
// Checks: every file of the release exists; every .sig is good for one accepted key; the SHA-512 of
// the installer is the one the update files give; SHA256SUMS.txt matches the files; the versions of
// package.json, the update files, build-info.json and the tag agree; every update file carries the
// release notes line of release:build-info, readable and starting with the version built. Production mode (no test
// configuration) also refuses an empty releaseKeys.json, a build made with a test key or a generic
// feed, and a build made from a dirty tree. Prints every problem, exits 1 if there is one.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BuildInfoSchema, channelOfVersion, releaseTag } from '../../packages/contracts/src/release.ts'
import { PRODUCT } from '../../apps/desktop/src/shared/product.ts'
import {
  guarded,
  parseArgs,
  readUpdateYml,
  ReleaseError,
  releaseVersion,
  runAsScript,
  sha256Hex,
  sha512Base64,
} from './lib/common.mjs'
import { feedNotesProblems, readFeedNotes } from './lib/feedNotes.mjs'
import { acceptedKeys, testConfigFile } from './lib/keys.mjs'
import { BUILD_INFO_FILE, releaseFiles, SUMS_FILE } from './lib/releaseFiles.mjs'
import { checkSignature } from './lib/signature.mjs'

const USAGE =
  'node scripts/release/verify.mjs [--dir apps/desktop/dist] [--tag vX.Y.Z] [--test-config <file> [--version <v>]]'

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, async () => {
    const { values } = parseArgs(argv, { values: ['--dir', '--tag', '--test-config', '--version', '--root'] })
    const root = values['--root'] ?? ctx.root
    const dir = resolve(root, values['--dir'] ?? join('apps', 'desktop', 'dist'))
    const testFile = testConfigFile(values['--test-config'], ctx.env)
    const production = testFile === null
    const version = releaseVersion(root, values['--version'], testFile)
    const files = releaseFiles(version)
    const problems = []
    const problem = (text) => problems.push(text)

    const tag = releaseTag(version)
    if (values['--tag'] !== undefined && values['--tag'] !== tag) {
      problem(
        `the tag ${values['--tag']} does not match the version ${version} of apps/desktop/package.json (expected ${tag})`,
      )
    }

    const keys = acceptedKeys(root, testFile)
    if (production && keys.length === 0)
      problem('releaseKeys.json lists no key: no application would accept this release')

    const missing = files.all.filter((name) => !existsSync(join(dir, name)))
    for (const name of missing) problem(`missing file ${name}`)
    const present = (name) => !missing.includes(name)

    // Update files, signatures and the installer they vouch for.
    const installerHash = present(files.installer) ? await sha512Base64(join(dir, files.installer)) : null
    for (const name of files.updateFiles) {
      if (!present(name)) continue
      let yml
      try {
        yml = readUpdateYml(join(dir, name))
      } catch (error) {
        problem(error instanceof ReleaseError ? error.message : String(error))
        continue
      }
      if (yml.version !== version) problem(`${name} is for version ${yml.version}, expected ${version}`)
      if (yml.path !== files.installer) problem(`${name} names ${yml.path}, expected ${files.installer}`)
      if (installerHash !== null && yml.sha512 !== installerHash) {
        problem(`${name}: the SHA-512 of ${files.installer} is not the one the file gives`)
      }
      try {
        const notes = readFeedNotes(readFileSync(join(dir, name), 'utf8'), name)
        for (const text of feedNotesProblems(notes, version)) problem(`${name} ${text}`)
      } catch (error) {
        problem(error instanceof ReleaseError ? error.message : String(error))
      }
      const signatureName = `${name}.sig`
      if (present(signatureName)) {
        const reason = checkSignature(readFileSync(join(dir, signatureName), 'utf8'), name, yml, keys)
        if (reason !== null) problem(`${signatureName} ${reason}`)
      }
    }

    // SHA256SUMS.txt.
    if (present(SUMS_FILE)) {
      const listed = new Map()
      for (const line of readFileSync(join(dir, SUMS_FILE), 'utf8').split(/\r?\n/)) {
        if (line === '') continue
        const match = /^([0-9a-f]{64}) [ *](\S.*)$/.exec(line)
        if (match === null) problem(`${SUMS_FILE}: unreadable line "${line.slice(0, 80)}"`)
        else listed.set(match[2], match[1])
      }
      for (const name of files.summed) {
        if (!listed.has(name)) problem(`${SUMS_FILE} does not list ${name}`)
        else if (present(name) && (await sha256Hex(join(dir, name))) !== listed.get(name)) {
          problem(`${SUMS_FILE}: the SHA-256 of ${name} does not match`)
        }
      }
      for (const name of listed.keys())
        if (!files.summed.includes(name)) problem(`${SUMS_FILE} lists ${name}, which is not a file of the release`)
    }

    // build-info.json.
    if (present(BUILD_INFO_FILE)) {
      let info = null
      try {
        const parsed = BuildInfoSchema.safeParse(JSON.parse(readFileSync(join(dir, BUILD_INFO_FILE), 'utf8')))
        if (parsed.success) info = parsed.data
        else problem(`${BUILD_INFO_FILE} does not follow the mas.build-info format`)
      } catch {
        problem(`${BUILD_INFO_FILE} is not valid JSON`)
      }
      if (info !== null) {
        if (info.appVersion !== version)
          problem(`${BUILD_INFO_FILE} is for version ${info.appVersion}, expected ${version}`)
        if (info.channel !== channelOfVersion(version)) problem(`${BUILD_INFO_FILE} says channel ${info.channel}`)
        if (info.product.id !== PRODUCT.appUserModelId)
          problem(`${BUILD_INFO_FILE} is for another product (${info.product.id})`)
        for (const key of info.updateKeys) {
          if (!keys.some((accepted) => accepted.keyId === key.keyId))
            problem(`${BUILD_INFO_FILE}: the build trusts key ${key.keyId}, which is not accepted`)
        }
        if (production) {
          if (info.updateKeys.length === 0) problem(`${BUILD_INFO_FILE}: the build trusts no update key`)
          if (info.updateKeys.some((key) => key.source === 'test'))
            problem(`${BUILD_INFO_FILE}: the build trusts a TEST key and can never be published`)
          if (info.feed.provider !== 'github')
            problem(
              `${BUILD_INFO_FILE}: the build reads its updates from a generic (test) feed and can never be published`,
            )
          else if (info.feed.owner !== PRODUCT.releases.owner || info.feed.repo !== PRODUCT.releases.repo) {
            problem(
              `${BUILD_INFO_FILE}: the build reads its updates from ${info.feed.owner}/${info.feed.repo}, not ${PRODUCT.releases.owner}/${PRODUCT.releases.repo}`,
            )
          }
          if (info.dirty)
            problem(`${BUILD_INFO_FILE}: the build was made from a tree with uncommitted changes (dirty: true)`)
        }
      }
    }

    if (problems.length > 0) {
      ctx.err(`verification of ${dir} FAILED (${problems.length} problem${problems.length === 1 ? '' : 's'}):`)
      for (const text of problems) ctx.err(`  - ${text}`)
      return 1
    }
    ctx.log(
      `verified ${files.all.length} files of ${PRODUCT.artifactName} ${version} (${files.channel}) in ${dir}${production ? '' : ' [test mode]'}`,
    )
    return 0
  })
}

runAsScript(import.meta.url, main)

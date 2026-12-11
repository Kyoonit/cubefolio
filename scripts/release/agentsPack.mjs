// Makes and publishes an agents pack (D-247): new capture agents for an application version that is
// already released, without a new release of the application. The pack is attached to the GitHub
// release v<appVersion> of PRODUCT.releases: agents.json (the one of agents/dist, byte for byte), its
// signature agents.json.sig (Ed25519, the key and accepted keys of the update files) and only the jars
// that the installer of that version does not bundle. A jar whose bytes the installer bundles, whatever
// its name, is never uploaded: the application copies it from its own resources.
//   node scripts/release/agentsPack.mjs <appVersion> [--yes] [--from agents/dist] [--dir apps/desktop/dist]
//        [--out .mas-data/release/agents-pack] [--test-config <file>] [--root <repo>]
// The bundle of that version is read from its build folder (--dir): build-info.json, whose appVersion
// must be <appVersion>, and win-unpacked/resources/agents/agents.json, whose jars (name and SHA-256)
// must be exactly those build-info.json lists. The pack (--from) is refused when it is not later than
// the bundle, when an agent speaks no protocol version of the application, when a Minecraft version
// has two agents in one slot (NeoForge, or the main one), when one jar name has two SHA-256, when a
// jar is not the one agents.json describes, or when a file exceeds AGENTS_PACK_LIMITS.
// Without --yes: a dry run. It prints what the pack changes against the bundle and the files it would
// upload, and reads no key, writes nothing and runs nothing. With --yes: reads the signing key
// (lib/keys.mjs, readSigningKey), which must be accepted (releaseKeys.json, plus the test keys in test
// mode) and trusted by the application of that version (its build-info.json), writes <out>/<appVersion>/
// holding exactly the files to upload, and checks the signature again. With a test configuration
// (--test-config or MAS_UPDATE_TEST_CONFIG) it stops there: a TEST pack is served by release:test-feed,
// never uploaded. Otherwise, with GH_TOKEN in the environment (never printed), on the release that must
// exist: uploads the jars, then agents.json and its .sig together (so that a pack never names a jar
// that is not there yet), removes the .jar files of the release that the pack does not upload (those of
// an earlier pack; nothing else is ever removed), and checks that every file is there with its size.
// It can be run again after any failure. release:publish keeps the files of a pack (publish.mjs).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SUPPORTED_PROTOCOL_VERSIONS } from '../../packages/contracts/src/agentProtocol.ts'
import { AgentsManifestSchema } from '../../packages/contracts/src/agentsManifest.ts'
import {
  AGENTS_PACK_FILES,
  AGENTS_PACK_LIMITS,
  BuildInfoSchema,
  RELEASE_VERSION_PATTERN,
  releaseTag,
} from '../../packages/contracts/src/release.ts'
import { PRODUCT } from '../../apps/desktop/src/shared/product.ts'
import { guarded, parseArgs, readJson, ReleaseError, runAsScript, UsageError } from './lib/common.mjs'
import { acceptedKeys, keyIdOf, publicKeyBase64, readSigningKey, testConfigFile } from './lib/keys.mjs'
import { BUILD_INFO_FILE, isAgentsPackAsset } from './lib/releaseFiles.mjs'
import { buildAgentsSignature, checkAgentsSignature } from './lib/signature.mjs'
import { runGh } from './publish.mjs'
import { listedJars, sha256Of } from './stageAgents.mjs'

const USAGE =
  'node scripts/release/agentsPack.mjs <appVersion> [--yes] [--from agents/dist] [--dir apps/desktop/dist] [--out .mas-data/release/agents-pack] [--test-config <file>]'

/** Where the unpacked application of a build folder holds the agents its installer ships (extraResources). */
export const BUNDLED_MANIFEST_PATH = ['win-unpacked', 'resources', 'agents', AGENTS_PACK_FILES.manifest]

const NOT_FOUND = /not found|HTTP 404/i
const firstLine = (text) => text.trim().split('\n')[0]
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const mib = (bytes) => `${Math.round(bytes / (1024 * 1024))} MiB`

/** The slot of an agent in its Minecraft versions: a version has at most one agent per slot (D-228). */
export const slotOf = (agent) => (agent.loader.kind === 'neoforge' ? 'neoforge' : 'main')
const slotLabel = (gameVersion, slot) => (slot === 'main' ? gameVersion : `${gameVersion} (NeoForge)`)

function parseManifest(bytes, label) {
  let json
  try {
    json = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw new ReleaseError(`${label} is not valid JSON`)
  }
  const parsed = AgentsManifestSchema.safeParse(json)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue === undefined || issue.path.length === 0 ? '' : ` at ${issue.path.join('.')}`
    throw new ReleaseError(`${label} is not an agents manifest${where}: ${issue?.message ?? 'unknown error'}`)
  }
  return parsed.data
}

/** The agents of a manifest by Minecraft version and slot: Map("<version> <slot>" -> { label, agent }). */
function bySlot(manifest) {
  const map = new Map()
  for (const agent of manifest.agents) {
    const slot = slotOf(agent)
    for (const gameVersion of agent.gameVersions) {
      map.set(`${gameVersion} ${slot}`, { label: slotLabel(gameVersion, slot), agent })
    }
  }
  return map
}

/**
 * The agents the installer of `version` bundles, read from its build folder: build-info.json and the
 * agents.json of win-unpacked, which must list the same jars.
 */
export function readBundle(dir, version) {
  const infoFile = join(dir, BUILD_INFO_FILE)
  const elsewhere = `give --dir the build folder of version ${version}`
  if (!existsSync(infoFile)) throw new ReleaseError(`${infoFile} is missing: ${elsewhere}`)
  const parsed = BuildInfoSchema.safeParse(readJson(infoFile))
  if (!parsed.success) throw new ReleaseError(`${infoFile} does not follow the mas.build-info format`)
  const info = parsed.data
  if (info.appVersion !== version) {
    throw new ReleaseError(`${infoFile} is for version ${info.appVersion}: ${elsewhere}`)
  }
  const manifestFile = join(dir, ...BUNDLED_MANIFEST_PATH)
  if (!existsSync(manifestFile)) {
    throw new ReleaseError(`${manifestFile} is missing: ${elsewhere}, with its unpacked application`)
  }
  const manifest = parseManifest(readFileSync(manifestFile), manifestFile)
  const pairs = (jars) => new Set(jars.map((jar) => `${jar.file} ${jar.sha256}`))
  const unpacked = pairs(manifest.agents.map((agent) => agent.jar))
  const listed = pairs(info.agents)
  if (unpacked.size !== listed.size || [...unpacked].some((pair) => !listed.has(pair))) {
    throw new ReleaseError(
      `the agents of ${manifestFile} are not the ones ${infoFile} lists: the unpacked application and build-info.json come from different builds (build version ${version} again)`,
    )
  }
  return { dir, info, manifest, sha256s: new Set(manifest.agents.map((agent) => agent.jar.sha256)) }
}

/** agents.json of the pack, its exact bytes and its content. */
export function readPack(from) {
  const manifestFile = join(from, AGENTS_PACK_FILES.manifest)
  if (!existsSync(manifestFile)) throw new ReleaseError(`${manifestFile} is missing: run "npm run agents:build" first`)
  const bytes = readFileSync(manifestFile)
  if (bytes.length > AGENTS_PACK_LIMITS.manifestBytes) {
    throw new ReleaseError(
      `${manifestFile} is ${bytes.length} bytes, more than the ${AGENTS_PACK_LIMITS.manifestBytes} an application reads`,
    )
  }
  return { from, manifestFile, bytes, manifest: parseManifest(bytes, manifestFile) }
}

/**
 * Refuses a pack the application would refuse or misread, then checks every jar it lists in `from`
 * against its SHA-256 and size. Returns the jars, one per file name: Map(file -> { file, sha256, size }).
 */
export function checkPack(pack, bundle, version) {
  const { manifest, manifestFile } = pack
  if (manifest.agents.length > AGENTS_PACK_LIMITS.agents) {
    throw new ReleaseError(
      `${manifestFile} lists ${manifest.agents.length} agents, more than the ${AGENTS_PACK_LIMITS.agents} an application reads`,
    )
  }
  if (Date.parse(manifest.generatedAt) <= Date.parse(bundle.manifest.generatedAt)) {
    throw new ReleaseError(
      `the pack (generatedAt ${manifest.generatedAt}) is not later than the agents the installer of ${version} bundles (${bundle.manifest.generatedAt}): run "npm run agents:build" to build the agents again`,
    )
  }
  for (const agent of manifest.agents) {
    if (!agent.protocol.some((value) => SUPPORTED_PROTOCOL_VERSIONS.includes(value))) {
      throw new ReleaseError(
        `${agent.jar.file} speaks protocol ${agent.protocol.join(', ')}, none of the versions the application speaks (${SUPPORTED_PROTOCOL_VERSIONS.join(', ')})`,
      )
    }
  }
  const slots = new Map()
  const hashes = new Map()
  for (const agent of manifest.agents) {
    const slot = slotOf(agent)
    for (const gameVersion of agent.gameVersions) {
      const other = slots.get(`${gameVersion} ${slot}`)
      if (other !== undefined) {
        throw new ReleaseError(
          `Minecraft ${slotLabel(gameVersion, slot)} has two agents, ${other.jar.file} and ${agent.jar.file}: a version has at most one agent per slot`,
        )
      }
      slots.set(`${gameVersion} ${slot}`, agent)
    }
    const known = hashes.get(agent.jar.file)
    if (known !== undefined && known !== agent.jar.sha256) {
      throw new ReleaseError(`${manifestFile} lists ${agent.jar.file} with two different SHA-256`)
    }
    hashes.set(agent.jar.file, agent.jar.sha256)
  }

  const jars = new Map()
  for (const jar of listedJars(pack.bytes.toString('utf8'))) {
    if (jars.has(jar.file)) continue
    const file = join(pack.from, jar.file)
    if (!existsSync(file)) throw new ReleaseError(`${file} is missing: run "npm run agents:build" again`)
    if (statSync(file).size > AGENTS_PACK_LIMITS.jarBytes) {
      throw new ReleaseError(
        `${jar.file} is larger than the ${mib(AGENTS_PACK_LIMITS.jarBytes)} an application downloads`,
      )
    }
    const bytes = readFileSync(file)
    if (sha256Of(bytes) !== jar.sha256) {
      throw new ReleaseError(`${jar.file}: its SHA-256 differs from agents.json (run "npm run agents:build" again)`)
    }
    if (jar.size !== null && bytes.length !== jar.size) {
      throw new ReleaseError(`${jar.file}: ${bytes.length} bytes, agents.json says ${jar.size}`)
    }
    jars.set(jar.file, { file: jar.file, sha256: jar.sha256, size: bytes.length })
  }
  return jars
}

/**
 * What the pack changes against the bundle, and what is uploaded: the jars whose bytes the installer
 * does not bundle (by SHA-256, whatever their name), by name.
 */
export function packPlan(pack, bundle, jars) {
  const before = bySlot(bundle.manifest)
  const after = bySlot(pack.manifest)
  const added = [...after.keys()].filter((key) => !before.has(key)).map((key) => after.get(key).label)
  const removed = [...before.keys()].filter((key) => !after.has(key)).map((key) => before.get(key).label)
  const changed = [...after.entries()]
    .filter(([key, entry]) => before.has(key) && before.get(key).agent.jar.sha256 !== entry.agent.jar.sha256)
    .map(([key, entry]) => `${entry.label}: ${before.get(key).agent.jar.file} -> ${entry.agent.jar.file}`)
  const all = [...jars.values()].sort((a, b) => byName(a.file, b.file))
  const upload = all.filter((jar) => !bundle.sha256s.has(jar.sha256))
  const bundled = all.filter((jar) => bundle.sha256s.has(jar.sha256)).map((jar) => jar.file)
  const total = upload.reduce((sum, jar) => sum + jar.size, 0)
  if (total > AGENTS_PACK_LIMITS.totalBytes) {
    throw new ReleaseError(
      `the jars to upload make ${mib(total)}, more than the ${mib(AGENTS_PACK_LIMITS.totalBytes)} an application downloads for a pack`,
    )
  }
  const names = [...upload.map((jar) => jar.file), AGENTS_PACK_FILES.manifest, AGENTS_PACK_FILES.signature]
  return { added, removed, changed, jars: upload, bundled, names }
}

/** Empties the pack folder of an earlier run, file by file; refuses a folder holding anything else. */
function emptyPackFolder(folder) {
  if (!existsSync(folder)) return
  const entries = readdirSync(folder, { withFileTypes: true })
  const foreign = entries.filter((entry) => !entry.isFile() || !isAgentsPackAsset(entry.name))
  if (foreign.length > 0) {
    throw new ReleaseError(
      `${folder} holds ${foreign.map((entry) => entry.name).join(', ')}, which no pack holds: move it away or give another --out`,
    )
  }
  for (const entry of entries) rmSync(join(folder, entry.name))
}

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, async () => {
    const { positional, values, flags } = parseArgs(argv, {
      values: ['--from', '--dir', '--out', '--test-config', '--root'],
      flags: ['--yes'],
    })
    if (positional.length !== 1) throw new UsageError('give exactly one application version')
    const version = positional[0]
    if (!RELEASE_VERSION_PATTERN.test(version)) {
      throw new UsageError(`"${version}" is not a release version (X.Y.Z or X.Y.Z-beta.N)`)
    }
    const root = values['--root'] ?? ctx.root
    const from = resolve(root, values['--from'] ?? join('agents', 'dist'))
    const dir = resolve(root, values['--dir'] ?? join('apps', 'desktop', 'dist'))
    const folder = join(resolve(root, values['--out'] ?? join('.mas-data', 'release', 'agents-pack')), version)
    const testFile = testConfigFile(values['--test-config'], ctx.env)
    const test = testFile !== null
    const tag = releaseTag(version)
    const repo = `${PRODUCT.releases.owner}/${PRODUCT.releases.repo}`
    const target = ['--repo', repo]

    const bundle = readBundle(dir, version)
    if (
      !test &&
      (bundle.info.feed.provider !== 'github' || bundle.info.updateKeys.some((key) => key.source === 'test'))
    ) {
      throw new ReleaseError(
        `${dir} holds a TEST build (test keys, generic feed): give --dir the build folder of the published release, or add --test-config for a test pack`,
      )
    }
    const pack = readPack(from)
    const jars = checkPack(pack, bundle, version)
    const plan = packPlan(pack, bundle, jars)
    const list = (items) => (items.length === 0 ? 'none' : items.join(', '))

    const dryRun = !flags.has('--yes')
    if (dryRun) ctx.log('DRY RUN: no key is read, nothing is written or uploaded. Add --yes to make the pack.')
    ctx.log(
      test
        ? `TEST agents pack of ${PRODUCT.name} ${version} (test configuration ${testFile}): never uploaded`
        : `agents pack of ${PRODUCT.name} ${version}: release ${tag} in ${repo}`,
    )
    ctx.log(`bundled agents: ${bundle.manifest.agents.length}, generatedAt ${bundle.manifest.generatedAt} (${dir})`)
    ctx.log(`pack agents: ${pack.manifest.agents.length}, generatedAt ${pack.manifest.generatedAt} (${from})`)
    ctx.log(`Minecraft versions added: ${list(plan.added)}`)
    ctx.log(`Minecraft versions removed: ${list(plan.removed)}`)
    ctx.log(plan.changed.length === 0 ? 'agents changed: none' : 'agents changed:')
    for (const line of plan.changed) ctx.log(`  ${line}`)
    ctx.log('files to upload:')
    for (const jar of plan.jars) ctx.log(`  ${String(jar.size).padStart(11)} bytes  ${jar.file}`)
    ctx.log(`  ${String(pack.bytes.length).padStart(11)} bytes  ${AGENTS_PACK_FILES.manifest}`)
    ctx.log(`  ${'signed with --yes'.padStart(17)}  ${AGENTS_PACK_FILES.signature}`)
    if (plan.bundled.length > 0) {
      ctx.log(`not uploaded, the installer bundles the same bytes: ${plan.bundled.join(', ')}`)
    }

    if (dryRun) {
      ctx.log('steps with --yes:')
      ctx.log(
        `  1. read the signing key (MAS_UPDATE_SIGNING_KEY_FILE or UPDATE_SIGNING_KEY): accepted${test ? ' (release or test keys)' : ' (releaseKeys.json)'} and trusted by the application ${version} (${BUILD_INFO_FILE})`,
      )
      ctx.log(`  2. write ${folder} holding exactly the files above, sign agents.json, check the signature`)
      if (test) {
        ctx.log(`  3. stop: a TEST pack is never uploaded; serve it with npm run release:test-feed -- --dir ${folder}`)
        return 0
      }
      ctx.log(`  3. gh release view ${tag} ${target.join(' ')}; if it is missing: stop (publish the application first)`)
      if (plan.jars.length > 0) {
        ctx.log(`  4. gh release upload ${tag} <the ${plan.jars.length} jars above> ${target.join(' ')} --clobber`)
      } else {
        ctx.log('  4. no jar to upload')
      }
      ctx.log(`  5. gh release upload ${tag} agents.json agents.json.sig ${target.join(' ')} --clobber`)
      ctx.log(
        `  6. gh release delete-asset ${tag} <jar> ${target.join(' ')} --yes for every .jar of the release not listed above (an earlier pack's)`,
      )
      ctx.log(`  7. gh release view ${tag} again: every file above must be there with its size`)
      return 0
    }

    // GH_TOKEN first: a production run that cannot upload stops before the key is even read.
    if (!test && (ctx.env.GH_TOKEN ?? '') === '') {
      throw new ReleaseError(`GH_TOKEN is not set: it must hold a token allowed to write the releases of ${repo}`)
    }
    const privateKey = readSigningKey(ctx.env)
    const keyId = keyIdOf(publicKeyBase64(privateKey))
    const keys = acceptedKeys(root, testFile)
    if (!keys.some((key) => key.keyId === keyId)) {
      throw new ReleaseError(
        `the public key of the signing key (${keyId}) is not accepted (releaseKeys.json${test ? ' or the test configuration' : ''}): refusing to sign a pack no application would accept`,
      )
    }
    if (!bundle.info.updateKeys.some((key) => key.keyId === keyId)) {
      throw new ReleaseError(
        `the application ${version} does not trust the key ${keyId} (updateKeys of its ${BUILD_INFO_FILE}): it would refuse this pack`,
      )
    }

    emptyPackFolder(folder)
    mkdirSync(folder, { recursive: true })
    for (const jar of plan.jars) {
      const bytes = readFileSync(join(from, jar.file))
      if (sha256Of(bytes) !== jar.sha256) {
        throw new ReleaseError(`${jar.file} changed in ${from} while the pack was made: run this command again`)
      }
      writeFileSync(join(folder, jar.file), bytes)
    }
    writeFileSync(join(folder, AGENTS_PACK_FILES.manifest), pack.bytes)
    const signature = buildAgentsSignature(privateKey, { version, manifestBytes: pack.bytes })
    writeFileSync(join(folder, AGENTS_PACK_FILES.signature), `${JSON.stringify(signature, null, 2)}\n`)
    const reason = checkAgentsSignature(
      readFileSync(join(folder, AGENTS_PACK_FILES.signature), 'utf8'),
      { version, manifestBytes: readFileSync(join(folder, AGENTS_PACK_FILES.manifest)) },
      keys.filter((key) => key.keyId === keyId),
    )
    if (reason !== null) throw new ReleaseError(`${AGENTS_PACK_FILES.signature} ${reason}`)
    const written = readdirSync(folder).sort(byName)
    if (written.join('\n') !== [...plan.names].sort(byName).join('\n')) {
      throw new ReleaseError(`${folder} does not hold exactly the files of the pack: run this command again`)
    }
    ctx.log(`wrote ${folder}: ${written.length} files, agents.json signed with key ${keyId}`)

    if (test) {
      ctx.log('this is a TEST pack: it is never uploaded. Serve it with:')
      ctx.log(`  npm run release:test-feed -- --dir ${folder}`)
      return 0
    }

    const gh = ctx.gh ?? runGh
    const run = (args) => gh(args, { env: ctx.env })
    const must = (result, what) => {
      if (result.status !== 0) throw new ReleaseError(`${what} failed: ${firstLine(result.stderr)}`)
    }
    const view = () => {
      const result = run(['release', 'view', tag, ...target, '--json', 'isDraft,assets'])
      if (result.status === 0) return JSON.parse(result.stdout)
      if (NOT_FOUND.test(result.stderr)) return null
      throw new ReleaseError(`gh release view failed: ${firstLine(result.stderr)}`)
    }

    const release = view()
    if (release === null) {
      throw new ReleaseError(
        `the release ${tag} does not exist in ${repo}: publish the application first (npm run release:publish -- ${version} --yes)`,
      )
    }
    ctx.log(`release ${tag} in ${repo} (${release.isDraft ? 'draft' : 'published'})`)
    if (plan.jars.length > 0) {
      must(
        run(['release', 'upload', tag, ...plan.jars.map((jar) => join(folder, jar.file)), ...target, '--clobber']),
        'gh release upload (jars)',
      )
      ctx.log(`  uploaded ${plan.jars.length} jar${plan.jars.length === 1 ? '' : 's'}`)
    }
    must(
      run([
        'release',
        'upload',
        tag,
        join(folder, AGENTS_PACK_FILES.manifest),
        join(folder, AGENTS_PACK_FILES.signature),
        ...target,
        '--clobber',
      ]),
      'gh release upload (agents.json)',
    )
    ctx.log(`  uploaded ${AGENTS_PACK_FILES.manifest} and ${AGENTS_PACK_FILES.signature}`)
    const stale = (release.assets ?? [])
      .map((asset) => asset.name)
      .filter((name) => name.endsWith('.jar') && !plan.names.includes(name))
    for (const name of stale) {
      must(run(['release', 'delete-asset', tag, name, ...target, '--yes']), `gh release delete-asset ${name}`)
    }
    if (stale.length > 0) ctx.log(`  removed the jars of an earlier pack: ${stale.join(', ')}`)

    const held = new Map(((view() ?? {}).assets ?? []).map((asset) => [asset.name, asset]))
    const lacking = plan.names.filter((name) => {
      const asset = held.get(name)
      if (asset === undefined) return true
      if (asset.state !== undefined && asset.state !== 'uploaded') return true
      return asset.size !== undefined && asset.size !== statSync(join(folder, name)).size
    })
    if (lacking.length > 0) {
      throw new ReleaseError(
        `the release ${tag} lacks ${lacking.join(', ')}, or holds another size: run this command again`,
      )
    }
    ctx.log(`agents pack of ${version} published: ${plan.names.length} files in release ${tag} of ${repo}`)
    return 0
  })
}

runAsScript(import.meta.url, main)

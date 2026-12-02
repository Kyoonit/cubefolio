// Signs the update files of a build and writes SHA256SUMS.txt.
//   node scripts/release/sign.mjs [--dir apps/desktop/dist] [--test-config <file> [--version <v>]] [--root <repo>]
// The private key comes from exactly one of:
//   MAS_UPDATE_SIGNING_KEY_FILE  path of a PEM file outside the repository (manual release)
//   UPDATE_SIGNING_KEY           the PEM text itself (GitHub Actions secret)
// Its public key must be listed in releaseKeys.json (or in the test configuration of a test build).
// For each update file of the release (latest.yml, beta.yml) it checks the version, recomputes the
// SHA-512 of the installer and refuses a mismatch, then writes <file>.sig. The key is never logged.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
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
import { acceptedKeys, keyIdOf, privateKeyFromPem, publicKeyBase64, testConfigFile } from './lib/keys.mjs'
import { releaseFiles, SUMS_FILE } from './lib/releaseFiles.mjs'
import { buildSignature } from './lib/signature.mjs'

const USAGE = 'node scripts/release/sign.mjs [--dir apps/desktop/dist] [--test-config <file> [--version <v>]]'

function readPrivateKey(env) {
  const file = env.MAS_UPDATE_SIGNING_KEY_FILE ?? ''
  const pem = env.UPDATE_SIGNING_KEY ?? ''
  if (file !== '' && pem !== '') {
    throw new ReleaseError('set only one of MAS_UPDATE_SIGNING_KEY_FILE and UPDATE_SIGNING_KEY')
  }
  if (file === '' && pem === '') {
    throw new ReleaseError(
      'no signing key: set MAS_UPDATE_SIGNING_KEY_FILE (path of the PEM file) or UPDATE_SIGNING_KEY (PEM text)',
    )
  }
  if (file !== '') {
    if (!existsSync(file)) throw new ReleaseError('MAS_UPDATE_SIGNING_KEY_FILE does not name an existing file')
    return privateKeyFromPem(readFileSync(file, 'utf8'))
  }
  return privateKeyFromPem(pem)
}

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, async () => {
    const { values } = parseArgs(argv, { values: ['--dir', '--test-config', '--version', '--root'] })
    const root = values['--root'] ?? ctx.root
    const dir = resolve(root, values['--dir'] ?? join('apps', 'desktop', 'dist'))
    const testFile = testConfigFile(values['--test-config'], ctx.env)
    const version = releaseVersion(root, values['--version'], testFile)
    const files = releaseFiles(version)

    const privateKey = readPrivateKey(ctx.env)
    const keyId = keyIdOf(publicKeyBase64(privateKey))
    const keys = acceptedKeys(root, testFile)
    if (!keys.some((key) => key.keyId === keyId)) {
      throw new ReleaseError(
        `the public key of the signing key (${keyId}) is not in releaseKeys.json: refusing to sign what no application would accept`,
      )
    }

    // Everything but the signatures and the sums must exist before anything is written.
    const missing = files.summed.filter((name) => !files.signatures.includes(name) && !existsSync(join(dir, name)))
    if (missing.length > 0) {
      throw new ReleaseError(
        `missing in ${dir}: ${missing.join(', ')} (build the installer, then run release:build-info)`,
      )
    }

    const installerHash = await sha512Base64(join(dir, files.installer))
    const signatures = []
    for (const name of files.updateFiles) {
      const yml = readUpdateYml(join(dir, name))
      if (yml.version !== version) {
        throw new ReleaseError(`${name} is for version ${yml.version} but apps/desktop/package.json is ${version}`)
      }
      if (yml.path !== files.installer) throw new ReleaseError(`${name} names ${yml.path}, expected ${files.installer}`)
      if (yml.sha512 !== installerHash) {
        throw new ReleaseError(
          `${name}: the SHA-512 of ${files.installer} does not match the one the file gives: refusing to sign`,
        )
      }
      signatures.push({
        name: `${name}.sig`,
        content: `${JSON.stringify(buildSignature(privateKey, name, yml), null, 2)}\n`,
      })
    }
    for (const signature of signatures) writeFileSync(join(dir, signature.name), signature.content)

    const lines = []
    for (const name of files.summed) lines.push(`${await sha256Hex(join(dir, name))}  ${name}`)
    writeFileSync(join(dir, SUMS_FILE), `${lines.join('\n')}\n`)
    ctx.log(
      `signed ${files.updateFiles.join(', ')} with key ${keyId}; wrote ${SUMS_FILE} (${lines.length} files) in ${dir}`,
    )
    return 0
  })
}

runAsScript(import.meta.url, main)

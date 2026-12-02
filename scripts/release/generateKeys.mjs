// Generates the Ed25519 key pair that signs the updates.
//   node scripts/release/generateKeys.mjs --out <file> [--note <text>] [--root <repo>]
// The private key (PKCS8 PEM) is written to <file>, which must be OUTSIDE the repository and must not
// exist. This script prints only the public key, its id, the entry for releaseKeys.json and the
// commands the owner runs to store the key: it never prints the private key and nobody reads the file.
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { guarded, parseArgs, ReleaseError, runAsScript, UsageError } from './lib/common.mjs'
import { keyIdOf, publicKeyBase64 } from './lib/keys.mjs'
import { PRODUCT } from '../../apps/desktop/src/shared/product.ts'

const USAGE = 'node scripts/release/generateKeys.mjs --out <file> [--note <text>]'
const SECRETS_REPO = `${PRODUCT.releases.owner}/${PRODUCT.releases.repo}`

/** The real path of a file that may not exist yet: the real path of its nearest existing folder + the rest. */
function realTarget(file) {
  let current = resolve(file)
  const rest = []
  while (!existsSync(current)) {
    rest.unshift(basename(current))
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return join(realpathSync(current), ...rest)
}

/** True when `target` is `folder` or inside it; case-insensitive on Windows and macOS. */
export function isInside(folder, target) {
  const fold =
    process.platform === 'win32' || process.platform === 'darwin' ? (text) => text.toLowerCase() : (text) => text
  const path = relative(fold(realpathSync(folder)), fold(target))
  return path === '' || (!path.startsWith('..') && !isAbsolute(path))
}

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, () => {
    const { values } = parseArgs(argv, { values: ['--out', '--note', '--root'] })
    const out = values['--out']
    if (out === undefined) throw new UsageError('--out <file> is required')
    const root = values['--root'] ?? ctx.root
    const target = realTarget(out)
    if (isInside(root, target)) {
      throw new ReleaseError('refusing to write the private key inside the repository: choose a folder outside it')
    }
    if (existsSync(target)) throw new ReleaseError(`${out} already exists: refusing to overwrite a key`)

    const { privateKey } = generateKeyPairSync('ed25519')
    const publicBase64 = publicKeyBase64(privateKey)
    const keyId = keyIdOf(publicBase64)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 })

    const entry = {
      keyId,
      publicKey: publicBase64,
      addedAt: new Date().toISOString().slice(0, 10),
      note: values['--note'] ?? `${PRODUCT.name} update signing key`,
    }
    ctx.log(`Private key written to ${target} (not shown, never read by these scripts).`)
    ctx.log(`Public key: ${publicBase64}`)
    ctx.log(`Key id:     ${keyId}`)
    ctx.log('')
    ctx.log('1. Add this entry to the "keys" array of apps/desktop/src/main/updater/releaseKeys.json, then commit:')
    ctx.log(JSON.stringify(entry, null, 2))
    ctx.log('')
    ctx.log('2. Back that file up offline twice, on two separate media (encrypted USB key, password manager),')
    ctx.log('   and make no other copy. Since D-132 no GitHub secret holds a copy: losing every copy means a new')
    ctx.log('   key and a manual reinstall for every installed application.')
    ctx.log('')
    ctx.log('3. To sign a release from this PC (docs/RELEASE_GUIDE.md, section 6), in PowerShell:')
    ctx.log(`   $env:MAS_UPDATE_SIGNING_KEY_FILE = "${target}"`)
    ctx.log('')
    ctx.log(
      'Only if publication through GitHub Actions comes back (D-132), store it as a secret (the maintainer runs this command):',
    )
    ctx.log(`   bash:        gh secret set UPDATE_SIGNING_KEY --repo ${SECRETS_REPO} < "${target}"`)
    ctx.log(`   PowerShell:  Get-Content -Raw "${target}" | gh secret set UPDATE_SIGNING_KEY --repo ${SECRETS_REPO}`)
    return 0
  })
}

runAsScript(import.meta.url, main)

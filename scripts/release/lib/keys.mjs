// Ed25519 keys of the update signatures: public key = 32 raw bytes in base64, keyId = first 16 hex
// characters of the SHA-256 of those bytes (packages/contracts/src/release.ts).
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PublicKeySchema, readReleaseKeysFile } from '../../../packages/contracts/src/release.ts'
import { ReleaseError, readJson } from './common.mjs'

// The fixed DER prefix of an Ed25519 SubjectPublicKeyInfo; the 32 raw key bytes follow.
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export const RELEASE_KEYS_PATH = ['apps', 'desktop', 'src', 'main', 'updater', 'releaseKeys.json']

export function keyIdOf(publicKeyBase64Text) {
  return createHash('sha256').update(Buffer.from(publicKeyBase64Text, 'base64')).digest('hex').slice(0, 16)
}

/** The public key (raw, base64) of a private KeyObject. */
export function publicKeyBase64(privateKey) {
  const der = createPublicKey(privateKey).export({ format: 'der', type: 'spki' })
  return der.subarray(SPKI_PREFIX.length).toString('base64')
}

export function publicKeyObject(publicKeyBase64Text) {
  return createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, Buffer.from(publicKeyBase64Text, 'base64')]),
    format: 'der',
    type: 'spki',
  })
}

/** A private key from PEM text; the message never contains the text. */
export function privateKeyFromPem(pem) {
  let key
  try {
    key = createPrivateKey(pem)
  } catch {
    throw new ReleaseError('the signing key is not a readable PEM private key')
  }
  if (key.asymmetricKeyType !== 'ed25519') throw new ReleaseError('the signing key is not an Ed25519 key')
  return key
}

/**
 * The private signing key of the release scripts (sign.mjs, agentsPack.mjs, testFeed.mjs), from
 * exactly one of MAS_UPDATE_SIGNING_KEY_FILE (path of a PEM file outside the repository) and
 * UPDATE_SIGNING_KEY (the PEM text itself). No message ever contains the key.
 */
export function readSigningKey(env) {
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

function acceptedKey(publicKey, source) {
  if (
    typeof publicKey !== 'string' ||
    !PublicKeySchema.safeParse(publicKey).success ||
    Buffer.from(publicKey, 'base64').length !== 32
  ) {
    throw new ReleaseError(`${source} key is not an Ed25519 public key (32 bytes in base64)`)
  }
  return { keyId: keyIdOf(publicKey), publicKey, source }
}

/**
 * The keys of releaseKeys.json (source `release`), read by readReleaseKeysFile() of the contracts,
 * as the application reads them: any defect (a wrong keyId included) stops the script.
 */
export function readReleaseKeys(root) {
  const file = join(root, ...RELEASE_KEYS_PATH)
  const reading = readReleaseKeysFile(readJson(file), keyIdOf)
  if (!reading.ok) throw new ReleaseError(`${reading.reason} (${file})`)
  return reading.keys.map((entry) => acceptedKey(entry.publicKey, 'release'))
}

/** MAS_UPDATE_TEST_CONFIG / --test-config: { "publicKeys": [base64], "feedUrl": "http://127.0.0.1:<port>/" }. */
export function readTestConfig(file) {
  if (!existsSync(file)) throw new ReleaseError(`missing test configuration ${file}`)
  let json
  try {
    json = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new ReleaseError(`${file} is not valid JSON`)
  }
  if (
    json === null ||
    typeof json !== 'object' ||
    !Array.isArray(json.publicKeys) ||
    json.publicKeys.length === 0 ||
    typeof json.feedUrl !== 'string' ||
    json.feedUrl === ''
  ) {
    throw new ReleaseError(`${file} must hold { "publicKeys": [base64...], "feedUrl": "http://..." }`)
  }
  return { keys: json.publicKeys.map((key) => acceptedKey(key, 'test')), feedUrl: json.feedUrl }
}

/** The test configuration file named by --test-config or MAS_UPDATE_TEST_CONFIG, or null. */
export function testConfigFile(option, env) {
  const file = option ?? env.MAS_UPDATE_TEST_CONFIG
  return file === undefined || file === '' ? null : file
}

/** Every key a build or a signature may use: the release keys, plus the test keys in test mode. */
export function acceptedKeys(root, testFile) {
  const keys = readReleaseKeys(root)
  if (testFile === null) return keys
  return [...keys, ...readTestConfig(testFile).keys]
}

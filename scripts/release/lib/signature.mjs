// Building and checking the <channel file>.sig of an update file, and the agents.json.sig of an
// agents pack (D-247). The signed messages come from updateSignatureMessage() and
// agentsSignatureMessage() of @mas/contracts, the functions the application uses to check them.
import { createHash, sign, verify } from 'node:crypto'
import {
  AGENTS_SIGNATURE_KIND,
  AgentsSignatureSchema,
  agentsSignatureMessage,
  channelOfFile,
  RELEASE_FORMATS,
  UpdateSignatureSchema,
  updateSignatureMessage,
} from '../../../packages/contracts/src/release.ts'
import { PRODUCT } from '../../../apps/desktop/src/shared/product.ts'
import { ReleaseError } from './common.mjs'
import { keyIdOf, publicKeyBase64, publicKeyObject } from './keys.mjs'

/** What the signature of `fileName` (latest.yml, beta.yml) vouches for, read from the update file. */
export function signedFields(fileName, yml) {
  return {
    product: PRODUCT.appUserModelId,
    version: yml.version,
    channel: channelOfFile(fileName),
    file: yml.path,
    sha512: yml.sha512,
  }
}

/** The content of <fileName>.sig. */
export function buildSignature(privateKey, fileName, yml) {
  const fields = signedFields(fileName, yml)
  const signature = sign(null, Buffer.from(updateSignatureMessage(fields), 'utf8'), privateKey).toString('base64')
  return {
    format: RELEASE_FORMATS.updateSignature.format,
    version: RELEASE_FORMATS.updateSignature.version,
    algorithm: 'ed25519',
    keyId: keyIdOf(publicKeyBase64(privateKey)),
    product: fields.product,
    appVersion: fields.version,
    channel: fields.channel,
    file: fields.file,
    sha512: fields.sha512,
    signature,
  }
}

/**
 * Checks a signature file against the update file it sits beside and the accepted keys.
 * Returns null when it is good, else the reason. The message is rebuilt from the update file and
 * from what we expect (our product, the channel of the file name), never from the fields of the .sig.
 */
export function checkSignature(signatureText, fileName, yml, keys) {
  let json
  try {
    json = JSON.parse(signatureText)
  } catch {
    return 'is not valid JSON'
  }
  const parsed = UpdateSignatureSchema.safeParse(json)
  if (!parsed.success) return 'does not follow the mas.update-signature format'
  const claimed = parsed.data
  const key = keys.find((candidate) => candidate.keyId === claimed.keyId)
  if (key === undefined) return `was made with key ${claimed.keyId}, which is not accepted`
  const fields = signedFields(fileName, yml)
  const message = Buffer.from(updateSignatureMessage(fields), 'utf8')
  let good
  try {
    good = verify(null, message, publicKeyObject(key.publicKey), Buffer.from(claimed.signature, 'base64'))
  } catch {
    good = false
  }
  if (!good) return `has a signature that does not match ${fileName} (wrong product, version, channel, file or SHA-512)`
  const repeated = {
    product: fields.product,
    appVersion: fields.version,
    channel: fields.channel,
    file: fields.file,
    sha512: fields.sha512,
  }
  for (const [name, value] of Object.entries(repeated)) {
    if (claimed[name] !== value) return `repeats a different ${name} than the one it signs`
  }
  return null
}

// ---- Agents packs (D-247)

/** The `generatedAt` an agents.json gives, as written in it, or null when it has none. */
function generatedAtOf(manifestBytes) {
  try {
    const value = JSON.parse(Buffer.from(manifestBytes).toString('utf8'))?.generatedAt
    return typeof value === 'string' && value !== '' ? value : null
  } catch {
    return null
  }
}

/**
 * What the signature of a pack vouches for: the product, the application version whose release
 * holds it, the SHA-256 of the exact bytes of agents.json and the generatedAt written in it.
 * Null when agents.json is not JSON or has no generatedAt.
 */
export function agentsSignedFields({ version, manifestBytes, product = PRODUCT.appUserModelId }) {
  const generatedAt = generatedAtOf(manifestBytes)
  if (generatedAt === null) return null
  const sha256 = createHash('sha256').update(Buffer.from(manifestBytes)).digest('hex')
  return { product, version, sha256, generatedAt }
}

/** The content of agents.json.sig for the bytes of an agents.json (`product` is for the test feed). */
export function buildAgentsSignature(privateKey, { version, manifestBytes, product = PRODUCT.appUserModelId }) {
  const fields = agentsSignedFields({ version, manifestBytes, product })
  if (fields === null) throw new ReleaseError('agents.json is not JSON with a "generatedAt": nothing to sign')
  const signature = sign(null, Buffer.from(agentsSignatureMessage(fields), 'utf8'), privateKey).toString('base64')
  return {
    format: RELEASE_FORMATS.agentsSignature.format,
    version: RELEASE_FORMATS.agentsSignature.version,
    algorithm: 'ed25519',
    keyId: keyIdOf(publicKeyBase64(privateKey)),
    product: fields.product,
    appVersion: fields.version,
    kind: AGENTS_SIGNATURE_KIND,
    sha256: fields.sha256,
    generatedAt: fields.generatedAt,
    signature,
  }
}

/**
 * Checks an agents.json.sig against the bytes of the agents.json it sits beside and the accepted
 * keys. Returns null when it is good, else the reason. As for the update files, the message is
 * rebuilt from what we expect (our product, the version) and from agents.json, never from the fields
 * of the .sig, which are only compared afterwards.
 */
export function checkAgentsSignature(
  signatureText,
  { version, manifestBytes, product = PRODUCT.appUserModelId },
  keys,
) {
  let json
  try {
    json = JSON.parse(signatureText)
  } catch {
    return 'is not valid JSON'
  }
  const parsed = AgentsSignatureSchema.safeParse(json)
  if (!parsed.success) return `does not follow the ${RELEASE_FORMATS.agentsSignature.format} format`
  const claimed = parsed.data
  const key = keys.find((candidate) => candidate.keyId === claimed.keyId)
  if (key === undefined) return `was made with key ${claimed.keyId}, which is not accepted`
  const fields = agentsSignedFields({ version, manifestBytes, product })
  if (fields === null) return 'cannot be checked: agents.json is not JSON with a "generatedAt"'
  let good
  try {
    const message = Buffer.from(agentsSignatureMessage(fields), 'utf8')
    good = verify(null, message, publicKeyObject(key.publicKey), Buffer.from(claimed.signature, 'base64'))
  } catch {
    good = false
  }
  if (!good) return 'has a signature that does not match agents.json (wrong product, version, SHA-256 or generatedAt)'
  const repeated = {
    product: fields.product,
    appVersion: fields.version,
    sha256: fields.sha256,
    generatedAt: fields.generatedAt,
  }
  for (const [name, value] of Object.entries(repeated)) {
    if (claimed[name] !== value) return `repeats a different ${name} than the one it signs`
  }
  return null
}

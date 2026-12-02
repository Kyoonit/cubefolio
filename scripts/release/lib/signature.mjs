// Building and checking the <channel file>.sig of an update file. The signed message comes from
// updateSignatureMessage() of @mas/contracts, the function the application uses to check it.
import { sign, verify } from 'node:crypto'
import {
  channelOfFile,
  RELEASE_FORMATS,
  UpdateSignatureSchema,
  updateSignatureMessage,
} from '../../../packages/contracts/src/release.ts'
import { PRODUCT } from '../../../apps/desktop/src/shared/product.ts'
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

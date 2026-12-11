// Ed25519 check of an update file (wave 10, section 6.3). The signed message is rebuilt from what
// the application expects (its own product, its channel) and from the update file electron-updater
// read (version, installer, SHA-512); the fields repeated in the .sig file are never trusted.
import { createHash, createPublicKey, verify } from 'node:crypto'
import { UpdateSignatureSchema, updateSignatureMessage, type UpdateChannel, type UpdateSignature } from '@mas/contracts'

/** First 16 hexadecimal characters of the SHA-256 of the raw public key (base64 in, as in releaseKeys.json). */
export function keyIdOf(publicKey: string): string {
  return createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex').slice(0, 16)
}

/** What the update file read by electron-updater says about the installer. */
export interface SignedUpdate {
  readonly version: string
  /** The installer's file name (`path` of the update file). */
  readonly path: string
  /** The installer's SHA-512 in base64 (`sha512` of the update file). */
  readonly sha512: string
}

export interface VerifyInput {
  /** The text of <channel file>.sig, as downloaded. */
  readonly signatureText: string
  /** Accepted public keys (raw base64), several during a rotation. */
  readonly keys: readonly string[]
  /** The signed `product` the application expects (PRODUCT.appUserModelId). */
  readonly product: string
  readonly channel: UpdateChannel
  readonly update: SignedUpdate
}

export type SignatureVerdict =
  { readonly ok: true; readonly keyId: string } | { readonly ok: false; readonly reason: string }

function parseSignature(text: string): UpdateSignature | null {
  try {
    const parsed = UpdateSignatureSchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function toBase64Url(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Whether `signature` (base64) is an Ed25519 signature of `message` (UTF-8) by `publicKey` (raw, base64). */
export function verifyEd25519(publicKey: string, message: string, signature: string): boolean {
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: toBase64Url(publicKey) }, format: 'jwk' })
    return verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(signature, 'base64'))
  } catch {
    return false
  }
}

export function verifyUpdateSignature(input: VerifyInput): SignatureVerdict {
  const signature = parseSignature(input.signatureText)
  if (signature === null) return { ok: false, reason: 'the signature file is unreadable' }
  let message: string
  try {
    message = updateSignatureMessage({
      product: input.product,
      version: input.update.version,
      channel: input.channel,
      file: input.update.path,
      sha512: input.update.sha512,
    })
  } catch {
    return { ok: false, reason: 'the update file does not hold what a signature can vouch for' }
  }
  // The key id of the .sig only chooses a key; a key that does not match it is not tried.
  const candidates = input.keys.filter((key) => keyIdOf(key) === signature.keyId)
  if (candidates.length === 0)
    return { ok: false, reason: 'the signature was made by a key this version does not know' }
  for (const key of candidates) {
    if (verifyEd25519(key, message, signature.signature)) return { ok: true, keyId: signature.keyId }
  }
  return { ok: false, reason: 'the signature does not match this version, channel and installer' }
}

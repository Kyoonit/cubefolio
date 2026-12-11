// Formats of a release of the desktop application (wave 10, docs/RELEASE_GUIDE.md): the signature
// of an update file (latest.yml, beta.yml) and build-info.json. Pure: no cryptography here, the
// signing script (scripts/release/) and the application (apps/desktop/src/main/updater/) both build
// the signed message with updateSignatureMessage(), so that they can never disagree.
import { z } from 'zod'

export const RELEASE_FORMATS = {
  /** <channel file>.sig beside latest.yml or beta.yml. */
  updateSignature: { format: 'mas.update-signature', version: '1.0' },
  /** build-info.json joined to every release. */
  buildInfo: { format: 'mas.build-info', version: '1.0' },
  /**
   * Wave U2: <data>\updates\install-attempt.json, written by the application just before the
   * installer of an update runs; read at the next start to tell a finished update from a failed one.
   */
  installAttempt: { format: 'mas.install-attempt', version: '1.0' },
  /** D-247: agents.json.sig beside the agents.json of an agents pack (AGENTS_PACK_FILES). */
  agentsSignature: { format: 'mas.agents-signature', version: '1.0' },
} as const

/** The Git tag of a release version (`v1.0.0-beta.2`): the one place the `v` prefix is written. */
export function releaseTag(version: string): string {
  return `v${version}`
}

/**
 * Wave U2: the release notes the release chain writes into latest.yml and beta.yml
 * (`releaseNotes: [{ version, note }]`, Markdown from CHANGELOG.md, newest first), so that the
 * application can show every version between the installed one and the latest, even those whose
 * GitHub release was deleted (D-136). Bounds of what is written.
 */
export const FEED_NOTES_LIMITS = {
  /** Versions written, newest first. */
  versions: 40,
  /** UTF-8 bytes of all the notes together; older versions are left out beyond it. */
  bytes: 96 * 1024,
} as const

/** Update channels: `stable` follows the tags vX.Y.Z, `beta` the tags vX.Y.Z-beta.N (D-13). */
export const UPDATE_CHANNELS = ['stable', 'beta'] as const
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number]

/** The update file electron-builder writes for each channel, read by electron-updater. */
export const CHANNEL_FILES: Readonly<Record<UpdateChannel, string>> = {
  stable: 'latest.yml',
  beta: 'beta.yml',
}

/** The signature of an update file is that file's name followed by this suffix. */
export const SIGNATURE_SUFFIX = '.sig'

/** The channel an update file serves, or null for a file of no channel of ours (alpha.yml…). */
export function channelOfFile(fileName: string): UpdateChannel | null {
  for (const channel of UPDATE_CHANNELS) if (CHANNEL_FILES[channel] === fileName) return channel
  return null
}

/** A release version: X.Y.Z (stable) or X.Y.Z-beta.N (beta). Anything else is never published. */
export const RELEASE_VERSION_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-beta\.([1-9][0-9]*))?$/
export const ReleaseVersionSchema = z.string().regex(RELEASE_VERSION_PATTERN)

/** The channel a version is published on: a beta version on `beta`, every other on `stable`. */
export function channelOfVersion(version: string): UpdateChannel | null {
  const match = RELEASE_VERSION_PATTERN.exec(version)
  if (match === null) return null
  return match[4] === undefined ? 'stable' : 'beta'
}

/** Ed25519 public key: the 32 raw bytes in standard base64 (44 characters). */
export const PublicKeySchema = z.string().regex(/^[A-Za-z0-9+/]{43}=$/)
/** First 16 hexadecimal characters of the SHA-256 of the raw public key. */
export const KeyIdSchema = z.string().regex(/^[0-9a-f]{16}$/)

/**
 * Semantic version order of two release versions (beta.N before the release it leads to): negative
 * when `a` is older than `b`, 0 when equal, positive when newer; null when either is not a release
 * version. Exact for any number of digits (RELEASE_VERSION_PATTERN allows no leading zero).
 */
export function compareReleaseVersions(a: string, b: string): number | null {
  const left = RELEASE_VERSION_PATTERN.exec(a)
  const right = RELEASE_VERSION_PATTERN.exec(b)
  if (left === null || right === null) return null
  for (const part of [1, 2, 3, 4]) {
    const x = left[part]
    const y = right[part]
    if (x === y) continue
    // No pre-release number: the release itself, which comes after all of its betas.
    if (x === undefined) return 1
    if (y === undefined) return -1
    if (x.length !== y.length) return x.length < y.length ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

/**
 * One entry of apps/desktop/src/main/updater/releaseKeys.json, exactly as `npm run release:keys`
 * prints it. Strict: a misspelt or extra field in this hand-edited file is a mistake, never ignored.
 */
export const ReleaseKeyEntrySchema = z.strictObject({
  keyId: KeyIdSchema,
  publicKey: PublicKeySchema,
  /** The day the key was generated, YYYY-MM-DD. */
  addedAt: z.iso.date(),
  note: z.string(),
})
export type ReleaseKeyEntry = z.infer<typeof ReleaseKeyEntrySchema>

/** releaseKeys.json: the public keys whose signatures the application accepts for its updates. */
export const ReleaseKeysSchema = z
  .strictObject({ keys: z.array(ReleaseKeyEntrySchema) })
  .meta({ title: 'MAS release keys', description: 'releaseKeys.json embedded in the desktop application.' })
export type ReleaseKeys = z.infer<typeof ReleaseKeysSchema>

export type ReleaseKeysReading =
  { readonly ok: true; readonly keys: readonly ReleaseKeyEntry[] } | { readonly ok: false; readonly reason: string }

/**
 * The one reading of releaseKeys.json, shared by the release scripts (which then stop) and the
 * application (which then trusts no key), so that a file gives the same keys on both sides. A file
 * with any defect is refused whole: a key id that does not match its key, or a key listed twice,
 * included. `keyIdOf` is injected because this package does no cryptography.
 */
export function readReleaseKeysFile(file: unknown, keyIdOf: (publicKey: string) => string): ReleaseKeysReading {
  const parsed = ReleaseKeysSchema.safeParse(file)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue === undefined || issue.path.length === 0 ? '' : ` at ${issue.path.join('.')}`
    return { ok: false, reason: `releaseKeys.json is invalid${where}: ${issue?.message ?? 'unknown error'}` }
  }
  const seen = new Set<string>()
  for (const entry of parsed.data.keys) {
    const actual = keyIdOf(entry.publicKey)
    if (entry.keyId !== actual) {
      return { ok: false, reason: `releaseKeys.json: keyId ${entry.keyId} does not match its public key (${actual})` }
    }
    if (seen.has(entry.keyId)) return { ok: false, reason: `releaseKeys.json: key ${entry.keyId} is listed twice` }
    seen.add(entry.keyId)
  }
  return { ok: true, keys: parsed.data.keys }
}
/** SHA-512 in base64, as electron-builder writes it in latest.yml (88 characters). */
export const Sha512Base64Schema = z.string().regex(/^[A-Za-z0-9+/]{86}==$/)

/** What a signature of an update file vouches for. */
export interface UpdateSignedFields {
  /** The application's stable identifier (PRODUCT.appUserModelId), not its display name. */
  readonly product: string
  readonly version: string
  readonly channel: UpdateChannel
  /** The installer's file name, as the update file names it (`path`). */
  readonly file: string
  /** The installer's SHA-512, as the update file gives it (`sha512`). */
  readonly sha512: string
}

/**
 * The exact bytes that are signed (UTF-8): one field per line, in this order, newline-terminated.
 * The application rebuilds it from what it expects (its own product, its channel) and from the
 * update file it read, never from the fields written in the .sig file.
 */
export function updateSignatureMessage(fields: UpdateSignedFields): string {
  for (const value of Object.values(fields)) {
    if (typeof value !== 'string' || value === '' || /[\r\n]/.test(value)) {
      throw new Error('a signed field is empty or holds a line break')
    }
  }
  return [
    `${RELEASE_FORMATS.updateSignature.format}/${RELEASE_FORMATS.updateSignature.version}`,
    `product=${fields.product}`,
    `version=${fields.version}`,
    `channel=${fields.channel}`,
    `file=${fields.file}`,
    `sha512=${fields.sha512}`,
    '',
  ].join('\n')
}

/** <channel file>.sig: the fields are repeated for people; the application does not trust them. */
export const UpdateSignatureSchema = z
  .looseObject({
    format: z.literal(RELEASE_FORMATS.updateSignature.format),
    version: z.literal(RELEASE_FORMATS.updateSignature.version),
    algorithm: z.literal('ed25519'),
    keyId: KeyIdSchema,
    product: z.string().min(1),
    appVersion: ReleaseVersionSchema,
    channel: z.enum(UPDATE_CHANNELS),
    file: z.string().min(1),
    sha512: Sha512Base64Schema,
    /** The 64-byte Ed25519 signature in base64. */
    signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
  })
  .meta({ title: 'MAS update signature', description: 'latest.yml.sig or beta.yml.sig of a release.' })
export type UpdateSignature = z.infer<typeof UpdateSignatureSchema>

const sha256 = z.string().regex(/^[0-9a-f]{64}$/)

// ---- Agents packs (D-247): new capture agents for an application version, without a new release.

/**
 * The files of an agents pack, attached to the GitHub release of the application version they are
 * for (`v<version>`), beside the installer: the manifest, its signature, and only the jars that the
 * installer of that version does not already bundle (named as the manifest names them).
 */
export const AGENTS_PACK_FILES = { manifest: 'agents.json', signature: 'agents.json.sig' } as const

/** The `kind` line of the signed message of a pack: an update signature can never pass for one. */
export const AGENTS_SIGNATURE_KIND = 'agents'

/**
 * Bounds of what the application downloads for a pack; anything larger is refused before it is
 * read whole. A manifest of today's 105 agents is about 40 KiB, a jar about 0.3 MiB.
 */
export const AGENTS_PACK_LIMITS = {
  manifestBytes: 1024 * 1024,
  signatureBytes: 16 * 1024,
  jarBytes: 64 * 1024 * 1024,
  /** All the jars of one pack together. */
  totalBytes: 512 * 1024 * 1024,
  agents: 2000,
} as const

/** What the signature of a pack vouches for. */
export interface AgentsSignedFields {
  /** The application's stable identifier (PRODUCT.appUserModelId). */
  readonly product: string
  /** The application version whose release holds the pack. */
  readonly version: string
  /** SHA-256 of the exact bytes of agents.json, lowercase hexadecimal. */
  readonly sha256: string
  /** The `generatedAt` of that agents.json, as written in it. */
  readonly generatedAt: string
}

/**
 * The exact bytes that are signed for a pack (UTF-8): a header of its own (never the one of an update
 * signature), then one field per line, newline-terminated. The application rebuilds it from what it
 * expects (its own product and version, the kind) and from the agents.json it downloaded (its
 * SHA-256 and its generatedAt), never from the fields written in the .sig file.
 */
export function agentsSignatureMessage(fields: AgentsSignedFields): string {
  for (const value of Object.values(fields)) {
    if (typeof value !== 'string' || value === '' || /[\r\n]/.test(value)) {
      throw new Error('a signed field is empty or holds a line break')
    }
  }
  if (!/^[0-9a-f]{64}$/.test(fields.sha256)) throw new Error('the SHA-256 of a pack is 64 lowercase hex characters')
  return [
    `${RELEASE_FORMATS.agentsSignature.format}/${RELEASE_FORMATS.agentsSignature.version}`,
    `product=${fields.product}`,
    `version=${fields.version}`,
    `kind=${AGENTS_SIGNATURE_KIND}`,
    `sha256=${fields.sha256}`,
    `generatedAt=${fields.generatedAt}`,
    '',
  ].join('\n')
}

/** agents.json.sig: the fields are repeated for people; the application does not trust them. */
export const AgentsSignatureSchema = z
  .looseObject({
    format: z.literal(RELEASE_FORMATS.agentsSignature.format),
    version: z.literal(RELEASE_FORMATS.agentsSignature.version),
    algorithm: z.literal('ed25519'),
    keyId: KeyIdSchema,
    product: z.string().min(1),
    appVersion: ReleaseVersionSchema,
    kind: z.literal(AGENTS_SIGNATURE_KIND),
    sha256,
    generatedAt: z.iso.datetime({ offset: true }),
    /** The 64-byte Ed25519 signature in base64. */
    signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
  })
  .meta({ title: 'MAS agents signature', description: 'agents.json.sig of an agents pack (D-247).' })
export type AgentsSignature = z.infer<typeof AgentsSignatureSchema>

/** build-info.json: what was built, from what, with which tools (docs/RELEASE_GUIDE.md, section 9). */
export const BuildInfoSchema = z
  .looseObject({
    format: z.literal(RELEASE_FORMATS.buildInfo.format),
    version: z.literal(RELEASE_FORMATS.buildInfo.version),
    product: z.object({ name: z.string().min(1), id: z.string().min(1) }),
    appVersion: ReleaseVersionSchema,
    channel: z.enum(UPDATE_CHANNELS),
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    /** Uncommitted changes when the build was made: never true for a published release. */
    dirty: z.boolean(),
    builtAt: z.iso.datetime({ offset: true }),
    tools: z.record(z.string(), z.string()),
    /** The capture agents shipped in the installer, with their SHA-256 (agents.json). */
    agents: z.array(z.object({ file: z.string().min(1), sha256 })),
    /** The keys the build accepts for its updates; a key marked `test` is never published. */
    updateKeys: z.array(z.object({ keyId: KeyIdSchema, source: z.enum(['release', 'test']) })),
    /** Where the build looks for its updates. */
    feed: z.discriminatedUnion('provider', [
      z.object({ provider: z.literal('github'), owner: z.string().min(1), repo: z.string().min(1) }),
      z.object({ provider: z.literal('generic'), url: z.string().min(1) }),
    ]),
  })
  .meta({ title: 'MAS build info', description: 'build-info.json joined to a release.' })
export type BuildInfo = z.infer<typeof BuildInfoSchema>

/** install-attempt.json: the installation that was started, to be confirmed at the next start. */
export const InstallAttemptSchema = z
  .strictObject({
    format: z.literal(RELEASE_FORMATS.installAttempt.format),
    version: z.literal(RELEASE_FORMATS.installAttempt.version),
    /** The version that ran when the installer was started. */
    from: z.string().min(1).max(64),
    /** The version being installed. */
    to: ReleaseVersionSchema,
    startedAt: z.iso.datetime({ offset: true }),
    via: z.enum(['now', 'on-quit']),
  })
  .meta({ title: 'MAS install attempt', description: 'updates/install-attempt.json in the data folder.' })
export type InstallAttempt = z.infer<typeof InstallAttemptSchema>

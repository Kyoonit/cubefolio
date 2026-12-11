// Agents packs for the tests (D-247): synthetic jars (a few bytes, never a real agent), manifests and
// a real Ed25519 key that signs them as `npm run release:agents` does.
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  AGENTS_SIGNATURE_KIND,
  RELEASE_FORMATS,
  agentsSignatureMessage,
  type AgentEntry,
  type AgentLoader,
  type AgentsManifest,
} from '@mas/contracts'
import type { PackRules } from '../../../src/main/agentPacks/packCheck.ts'
import { keyIdOf } from '../../../src/main/updater/updateSignature.ts'

export const PRODUCT_ID = 'io.github.kyoonit.cubefolio'
export const APP_VERSION = '1.0.0-beta.5'
export const BUNDLED_AT = '2026-12-08T23:24:16.191Z'
export const PACK_AT = '2026-12-10T09:30:00.000Z'

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** The variant each jar's bytes were made with, by SHA-256 (writeAgents writes the same bytes). */
const VARIANTS = new Map<string, string>()

/** A synthetic jar: its bytes name it, so every jar has its own hash. */
export function jarBytes(name: string, variant = ''): Buffer {
  return Buffer.from(`synthetic jar ${name}${variant}`, 'utf8')
}

export function agent(
  version: string,
  options: { loader?: AgentLoader; variant?: string; protocol?: number[]; renderRevision?: number; file?: string } = {},
): AgentEntry {
  const loader = options.loader ?? 'fabric'
  const family = loader === 'neoforge' ? 'neoforge-1.21.x' : 'fabric-26.x'
  const file = options.file ?? `mas-agent-${family}-1.0.0+${version}.jar`
  const bytes = jarBytes(file, options.variant)
  VARIANTS.set(sha256(bytes), options.variant ?? '')
  return {
    family,
    agentVersion: options.variant === undefined || options.variant === '' ? '1.0.0' : '1.0.1',
    renderRevision: options.renderRevision ?? 1,
    protocol: options.protocol ?? [1],
    gameVersions: [version],
    loader: { kind: loader, version: '0.1.0' },
    jar: { file, sha256: sha256(bytes), size: bytes.length },
  }
}

export function manifestOf(generatedAt: string, agents: AgentEntry[]): AgentsManifest {
  return { schema: 1, generatedAt, agents }
}

export function bytesOf(manifest: AgentsManifest): Buffer {
  return Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
}

export function createSigner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64')
  return {
    publicKey: raw,
    /** agents.json.sig for these exact bytes, as the release script writes it. */
    sign(
      manifestBytes: Uint8Array,
      options: { version?: string; product?: string; generatedAt?: string } = {},
    ): string {
      const manifest = JSON.parse(Buffer.from(manifestBytes).toString('utf8')) as AgentsManifest
      const fields = {
        product: options.product ?? PRODUCT_ID,
        version: options.version ?? APP_VERSION,
        sha256: sha256(manifestBytes),
        generatedAt: options.generatedAt ?? manifest.generatedAt,
      }
      return `${JSON.stringify({
        format: RELEASE_FORMATS.agentsSignature.format,
        version: RELEASE_FORMATS.agentsSignature.version,
        algorithm: 'ed25519',
        keyId: keyIdOf(raw),
        product: fields.product,
        appVersion: fields.version,
        kind: AGENTS_SIGNATURE_KIND,
        sha256: fields.sha256,
        generatedAt: fields.generatedAt,
        signature: sign(null, Buffer.from(agentsSignatureMessage(fields), 'utf8'), privateKey).toString('base64'),
      })}\n`
    },
  }
}

export function rulesFor(keys: readonly string[], bundledGeneratedAt = BUNDLED_AT): PackRules {
  return { product: PRODUCT_ID, appVersion: APP_VERSION, keys, protocols: [1], bundledGeneratedAt }
}

/** Writes a manifest and its synthetic jars in a folder (the bundled agents, or a pack folder). */
export async function writeAgents(
  dir: string,
  manifest: AgentsManifest,
  extra: { signature?: string; manifestBytes?: Buffer; variants?: Record<string, string> } = {},
): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'agents.json'), extra.manifestBytes ?? bytesOf(manifest))
  if (extra.signature !== undefined) await writeFile(path.join(dir, 'agents.json.sig'), extra.signature)
  for (const entry of manifest.agents) {
    await writeFile(path.join(dir, entry.jar.file), jarBytes(entry.jar.file, variantOf(entry)))
  }
}

function variantOf(entry: AgentEntry): string {
  return VARIANTS.get(entry.jar.sha256) ?? ''
}

/** An agent whose jar differs from agent(version)'s (another build). */
export function changedAgent(version: string, variant = '-b', loader: AgentLoader = 'fabric'): AgentEntry {
  return agent(version, { variant, loader })
}

// The checks an agents pack must pass before it is offered, installed or used (D-247). Pure: the
// bytes are given. The whole trust chain of a pack is here, in this order:
//   1. agents.json and agents.json.sig are not larger than AGENTS_PACK_LIMITS;
//   2. agents.json is a valid manifest (AgentsManifestSchema), read from its exact bytes;
//   3. the Ed25519 signature: the message is rebuilt from what the application expects (its own
//      product and version, the kind `agents`) and from those bytes (their SHA-256, the generatedAt
//      written in them), never from the fields repeated in the .sig; the .sig's key id only chooses
//      among the accepted keys;
//   4. no downgrade: generatedAt is strictly later than the bundled agents.json's;
//   5. every agent speaks a protocol version this application speaks;
//   6. the list is consistent: one agent per version and slot, one hash per jar name, sizes bounded.
// Each jar is then checked against the SHA-256 and the size this verified manifest gives (packStore.ts).
import { createHash } from 'node:crypto'
import {
  AGENTS_PACK_LIMITS,
  AgentsManifestSchema,
  AgentsSignatureSchema,
  agentsSignatureMessage,
  type AgentEntry,
  type AgentsManifest,
  type AgentsSignature,
} from '@mas/contracts'
import type { AgentsPackError } from '@mas/contracts/ipc'
import { keyIdOf, verifyEd25519 } from '../updater/updateSignature.ts'

/** What a pack is checked against: the application itself, never the pack. */
export interface PackRules {
  /** The signed `product` (PRODUCT.appUserModelId). */
  readonly product: string
  /** The version of this application: only the pack of its own release is accepted. */
  readonly appVersion: string
  /** Accepted public keys (raw base64): those of the update files. */
  readonly keys: readonly string[]
  /** Protocol versions this application speaks (SUPPORTED_PROTOCOL_VERSIONS). */
  readonly protocols: readonly number[]
  /** generatedAt of the agents.json bundled with this version. */
  readonly bundledGeneratedAt: string
}

export type PackCheck =
  | { readonly ok: true; readonly manifest: AgentsManifest; readonly sha256: string }
  | { readonly ok: false; readonly error: AgentsPackError }

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const refuse = (code: AgentsPackError['code'], message: string): PackCheck => ({ ok: false, error: { code, message } })

/** The main slot (Fabric or Ornithe) or the NeoForge one: a version has at most one agent in each. */
export function slotOf(agent: AgentEntry): 'main' | 'neoforge' {
  return agent.loader.kind === 'neoforge' ? 'neoforge' : 'main'
}

function parseSignature(text: string): AgentsSignature | null {
  try {
    const parsed = AgentsSignatureSchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export interface AgentsSignatureInput {
  /** The text of agents.json.sig, as downloaded. */
  readonly signatureText: string
  readonly keys: readonly string[]
  readonly product: string
  readonly version: string
  /** SHA-256 of the exact bytes of agents.json. */
  readonly sha256: string
  /** generatedAt as written in that agents.json. */
  readonly generatedAt: string
}

export type AgentsSignatureVerdict =
  { readonly ok: true; readonly keyId: string } | { readonly ok: false; readonly reason: string }

/** Step 3: the signature of agents.json, on a message rebuilt from what is expected. */
export function verifyAgentsSignature(input: AgentsSignatureInput): AgentsSignatureVerdict {
  const signature = parseSignature(input.signatureText)
  if (signature === null) return { ok: false, reason: 'the signature file of the agents is unreadable' }
  let message: string
  try {
    message = agentsSignatureMessage({
      product: input.product,
      version: input.version,
      sha256: input.sha256,
      generatedAt: input.generatedAt,
    })
  } catch {
    return { ok: false, reason: 'the agents manifest does not hold what a signature can vouch for' }
  }
  // The key id of the .sig only chooses a key; a key that does not match it is not tried.
  const candidates = input.keys.filter((key) => keyIdOf(key) === signature.keyId)
  if (candidates.length === 0) {
    return { ok: false, reason: 'the agents were signed by a key this version does not know' }
  }
  for (const key of candidates) {
    if (verifyEd25519(key, message, signature.signature)) return { ok: true, keyId: signature.keyId }
  }
  return { ok: false, reason: 'the signature does not match these agents, this application and this version' }
}

/** Steps 1 to 6 on the bytes of agents.json and the text of agents.json.sig. */
export function checkPack(manifestBytes: Uint8Array, signatureText: string, rules: PackRules): PackCheck {
  if (manifestBytes.length > AGENTS_PACK_LIMITS.manifestBytes) {
    return refuse('manifest', `agents.json is larger than ${String(AGENTS_PACK_LIMITS.manifestBytes)} bytes`)
  }
  if (signatureText.length > AGENTS_PACK_LIMITS.signatureBytes) {
    return refuse('signature', 'the signature file of the agents is too large')
  }
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes))
  } catch {
    return refuse('manifest', 'agents.json is not valid JSON')
  }
  const parsed = AgentsManifestSchema.safeParse(json)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue === undefined || issue.path.length === 0 ? '' : ` at ${issue.path.join('.')}`
    return refuse('manifest', `agents.json is not a valid agents manifest${where}`)
  }
  const manifest = parsed.data
  const sha256 = sha256Hex(manifestBytes)
  const verdict = verifyAgentsSignature({
    signatureText,
    keys: rules.keys,
    product: rules.product,
    version: rules.appVersion,
    sha256,
    generatedAt: manifest.generatedAt,
  })
  if (!verdict.ok) return refuse('signature', verdict.reason)

  const packTime = Date.parse(manifest.generatedAt)
  const bundledTime = Date.parse(rules.bundledGeneratedAt)
  if (!(packTime > bundledTime)) {
    return refuse(
      'older',
      `these agents (${manifest.generatedAt}) are not newer than the agents bundled with this version (${rules.bundledGeneratedAt})`,
    )
  }

  if (manifest.agents.length > AGENTS_PACK_LIMITS.agents) {
    return refuse('manifest', `agents.json lists more than ${String(AGENTS_PACK_LIMITS.agents)} agents`)
  }
  for (const agent of manifest.agents) {
    if (!agent.protocol.some((version) => rules.protocols.includes(version))) {
      return refuse(
        'protocol',
        `the agent ${agent.family} ${agent.agentVersion} speaks protocol ${agent.protocol.join(', ')}; this version speaks ${rules.protocols.join(', ')}`,
      )
    }
  }

  const slots = new Map<string, string>()
  const jars = new Map<string, { readonly sha256: string; readonly size: number }>()
  let total = 0
  for (const agent of manifest.agents) {
    for (const version of agent.gameVersions) {
      const slot = `${slotOf(agent)}:${version}`
      const other = slots.get(slot)
      if (other !== undefined) {
        return refuse('manifest', `agents.json gives Minecraft ${version} to two agents (${other} and ${agent.family})`)
      }
      slots.set(slot, agent.family)
    }
    const { file, sha256: jarSha, size } = agent.jar
    if (size > AGENTS_PACK_LIMITS.jarBytes) {
      return refuse('manifest', `${file} is larger than ${String(AGENTS_PACK_LIMITS.jarBytes)} bytes`)
    }
    const known = jars.get(file)
    if (known === undefined) {
      jars.set(file, { sha256: jarSha, size })
      total += size
    } else if (known.sha256 !== jarSha || known.size !== size) {
      return refuse('manifest', `agents.json lists ${file} twice with different contents`)
    }
  }
  if (total > AGENTS_PACK_LIMITS.totalBytes) {
    return refuse('manifest', `the jars of these agents are larger than ${String(AGENTS_PACK_LIMITS.totalBytes)} bytes`)
  }
  return { ok: true, manifest, sha256 }
}

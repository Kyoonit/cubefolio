// Source fingerprints (decision D-11, first stage): one SHA-256 per render target over a canonical
// form (JSON, keys sorted) of everything that determines its image without rendering it.
//
// In the digest:
//   - every dependency of the resource graph, as (path in the jar, SHA-256 of its bytes), by path;
//   - from the enumeration entry: kind, id, variant, variantProps, data (sent to the agent as is),
//     the legacy metadata (`legacy.meta`), codeDriven and renderHints (what the game said about its
//     look: a change there means the game draws it differently);
//   - the render type and the camera of the target;
//   - the render settings that change pixels: size, supersample, the padding of this render type,
//     glint, alpha; for entity portraits also the scale mode (`entity.scale`);
//   - the agent family and its renderRevision;
//   - the format tag FINGERPRINT_FORMAT (a change of this list changes every fingerprint).
// Left out, because they do not change the image: names in every language, the creative tabs and
// rank, maxStackSize, traits, isBlock, legacy.numericId and legacy.unlocalizedName, the entity group
// and spawnable flag, the padding of the other render types, the list of cameras and the entity
// variant options (they decide which targets exist, not how one looks), the target key, and the
// Minecraft version itself (unchanged files across versions keep their fingerprint).
import { createHash } from 'node:crypto'
import type { CameraPreset, InventoryEntry, RenderSettings, RenderType } from '@mas/contracts'
import type { ResourceGraph, ResourceTarget } from './resourceGraph.ts'
import type { ResourceReader } from './resourceReader.ts'

export const FINGERPRINT_FORMAT = 'mas-source-fingerprint-v1'

export interface FingerprintDep {
  readonly path: string
  /** SHA-256 of the file, lower-case hex. */
  readonly sha256: string
}

/** The agent that renders: its family and the revision of its rendering code. */
export interface AgentRenderIdentity {
  readonly family: string
  readonly renderRevision: number
}

export interface FingerprintInput {
  readonly deps: readonly FingerprintDep[]
  readonly entry: InventoryEntry
  readonly render: RenderType
  readonly camera: CameraPreset
  readonly settings: RenderSettings
  readonly agent: AgentRenderIdentity
}

const SHA256_HEX = /^[0-9a-f]{64}$/

/**
 * JSON with the keys of every object sorted, no spaces: the same value always gives the same text.
 * Array order is kept. Refuses what JSON cannot hold faithfully (undefined in an array, non-finite
 * numbers, functions, symbols, bigints); undefined object properties are left out.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`canonicalJson: ${value} is not a finite number`)
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value
      .map((item: unknown) => {
        if (item === undefined) throw new Error('canonicalJson: undefined in an array')
        return canonicalJson(item)
      })
      .join(',')}]`
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    const fields = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    return `{${fields.join(',')}}`
  }
  throw new Error(`canonicalJson: a ${typeof value} cannot be written as JSON`)
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

/** The data of an entry that the image depends on (see the list at the top of this file). */
export function entryImageData(entry: InventoryEntry): Record<string, unknown> {
  return {
    kind: entry.kind,
    id: entry.id,
    variant: entry.variant,
    variantProps: entry.variantProps,
    data: entry.data,
    legacyMeta: entry.legacy?.meta ?? null,
    codeDriven: entry.codeDriven,
    renderHints: entry.renderHints,
  }
}

/** The render settings that change the pixels of one render type (see the list at the top). */
export function imageSettings(render: RenderType, settings: RenderSettings): Record<string, unknown> {
  return {
    size: settings.size,
    supersample: settings.supersample,
    padding: settings.padding[render],
    glint: settings.glint,
    alpha: settings.alpha,
    ...(render === 'entity' ? { entityScale: settings.entity.scale } : {}),
  }
}

/** SHA-256 hex of the settings of one render type: equal digests, same pixels for the same target. */
export function renderSettingsDigest(render: RenderType, settings: RenderSettings): string {
  return sha256(canonicalJson({ format: FINGERPRINT_FORMAT, render, settings: imageSettings(render, settings) }))
}

/** SHA-256 hex of the canonical form of one target. Throws on a dependency listed twice or a bad hash. */
export function computeFingerprint(input: FingerprintInput): string {
  const deps = [...input.deps].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  for (const [index, dep] of deps.entries()) {
    if (!SHA256_HEX.test(dep.sha256)) throw new Error(`dependency ${dep.path} has no SHA-256 hex hash`)
    if (index > 0 && deps[index - 1]?.path === dep.path) throw new Error(`dependency ${dep.path} is listed twice`)
  }
  return sha256(
    canonicalJson({
      format: FINGERPRINT_FORMAT,
      render: input.render,
      camera: input.camera,
      entry: entryImageData(input.entry),
      settings: imageSettings(input.render, input.settings),
      agent: { family: input.agent.family, renderRevision: input.agent.renderRevision },
      deps: deps.map((dep) => [dep.path, dep.sha256]),
    }),
  )
}

export interface TargetFingerprint {
  readonly fingerprint: string
  /** From the resource graph: true when only a render can tell whether the image changed. */
  readonly codeDriven: boolean
  readonly reason: string | null
}

export interface TargetFingerprints {
  /** One per target key, in target order. */
  readonly fingerprints: ReadonlyMap<string, TargetFingerprint>
  /** Every file used by the targets, path → SHA-256 hex, sorted by path. */
  readonly resources: Readonly<Record<string, string>>
}

/** Hashes read at the same time. */
const CONCURRENCY = 16

/**
 * Fingerprints of the targets of a graph (built with the same targets). Every dependency is hashed
 * once from the jar. Throws when a target has no node in the graph or a file cannot be read.
 */
export async function fingerprintTargets(
  reader: Pick<ResourceReader, 'sha256'>,
  graph: ResourceGraph,
  targets: readonly ResourceTarget[],
  settings: RenderSettings,
  agent: AgentRenderIdentity,
): Promise<TargetFingerprints> {
  const paths = new Set<string>()
  for (const target of targets) {
    const node = graph.nodes.get(target.key)
    if (node === undefined) throw new Error(`target ${target.key} is not in the resource graph`)
    for (const dep of node.deps) paths.add(dep)
  }
  const sorted = [...paths].sort()
  const hashes = new Map<string, string>()
  let next = 0
  const worker = async () => {
    while (next < sorted.length) {
      const path = sorted[next++] as string
      hashes.set(path, await reader.sha256(path))
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, sorted.length) }, worker))

  const fingerprints = new Map<string, TargetFingerprint>()
  for (const target of targets) {
    const node = graph.nodes.get(target.key)
    if (node === undefined) throw new Error(`target ${target.key} is not in the resource graph`)
    const fingerprint = computeFingerprint({
      deps: node.deps.map((path) => ({ path, sha256: hashes.get(path) as string })),
      entry: target.entry,
      render: target.render,
      camera: target.camera ?? 'default',
      settings,
      agent,
    })
    fingerprints.set(target.key, { fingerprint, codeDriven: node.codeDriven, reason: node.reason })
  }
  const resources: Record<string, string> = {}
  for (const path of sorted) resources[path] = hashes.get(path) as string
  return { fingerprints, resources }
}

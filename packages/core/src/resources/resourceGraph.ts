// Resource dependency graph of the render targets of one version (decision D-11, first stage): for
// each icon (`inventory`) and block view (`blockstate`) described by files, the closure of the files
// of the jar that determine its image: item definition (1.21.4 and later), item and block models
// with their parents, block state files, textures with their .mcmeta, colour maps when a tint is
// involved. One analyser per epoch of the resource format, chosen from the version string alone
// (this folder may not import minecraft/).
//
// Never ignore what cannot be resolved: a target whose look is not certain from the files alone is
// `codeDriven: true` with the reason (decision D-11, second stage: checked by pixels). That covers
// entity portraits, entries the agent marks code-driven, builtin parents other than a generated
// item with layers, `minecraft:special` and other item models chosen or drawn by code, tints
// computed by code, overrides, missing or unreadable files, unresolved texture variables, models
// without geometry, block states the files do not map with certainty.
import type { CameraPreset, InventoryEntry, RenderType } from '@mas/contracts'
import type { ResourceSource } from './resourceReader.ts'

export const RESOURCE_EPOCHS = ['legacy', 'flattened', 'item-definitions'] as const
/**
 * `legacy`: 1.8 to 1.12.2 (numeric metadata, models under `block/` and `item/`, block state
 * mappers in code). `flattened`: 1.13 to 1.21.3 (one item model per item id, full model paths).
 * `item-definitions`: 1.21.4 and later, the 26.x versions included (`assets/<ns>/items/*.json`).
 */
export type ResourceEpoch = (typeof RESOURCE_EPOCHS)[number]

export class ResourceEpochError extends Error {
  readonly version: string
  constructor(version: string, message: string) {
    super(message)
    this.name = 'ResourceEpochError'
    this.version = version
  }
}

/** Weekly snapshots: `14w25a` (first JSON models, 1.8), `17w47a` (flattening), `24w45a` (item definitions). */
const SNAPSHOT_FIRST_MODELS = 1425
const SNAPSHOT_FLATTENING = 1747
const SNAPSHOT_ITEM_DEFINITIONS = 2445

/**
 * The resource format of a version, from its name alone: `1.8`…`1.12.2` legacy, `1.13`…`1.21.3`
 * flattened, `1.21.4` and later item definitions, as are the year-numbered versions (`26.3`,
 * `26.4-pre-2`). Pre-releases and weekly snapshots follow their release. Throws ResourceEpochError
 * for a version before 1.8 (no model files) or a name it cannot read.
 */
export function resourceEpochFor(version: string): ResourceEpoch {
  const text = version.trim()
  const release = /^1\.(\d+)(?:\.(\d+))?(?:[-_ ].*)?$/i.exec(text)
  if (release !== null) {
    const minor = Number(release[1])
    const patch = release[2] === undefined ? 0 : Number(release[2])
    if (minor < 8) {
      throw new ResourceEpochError(version, `Minecraft ${version} has no model files (they appeared in 1.8)`)
    }
    if (minor <= 12) return 'legacy'
    if (minor < 21 || (minor === 21 && patch < 4)) return 'flattened'
    return 'item-definitions'
  }
  const snapshot = /^(\d{2})w(\d{2})[a-z]$/.exec(text)
  if (snapshot !== null) {
    const code = Number(snapshot[1]) * 100 + Number(snapshot[2])
    if (code < SNAPSHOT_FIRST_MODELS) {
      throw new ResourceEpochError(version, `snapshot ${version} has no model files (they appeared in 14w25a)`)
    }
    if (code < SNAPSHOT_FLATTENING) return 'legacy'
    if (code < SNAPSHOT_ITEM_DEFINITIONS) return 'flattened'
    return 'item-definitions'
  }
  const yearly = /^(\d+)\.(\d+)(?:\.\d+)?(?:-[a-z0-9.-]+)?$/i.exec(text)
  if (yearly !== null && Number(yearly[1]) >= 25) return 'item-definitions'
  throw new ResourceEpochError(version, `cannot tell the resource format of version "${version}"`)
}

/** One render target: the key is opaque here (the caller's asset key). */
export interface ResourceTarget {
  readonly key: string
  readonly render: RenderType
  readonly entry: InventoryEntry
  /** Read by the fingerprinter only; `default` when absent. */
  readonly camera?: CameraPreset
}

export interface ResourceNode {
  /** Paths in the jar, sorted, without duplicates. */
  readonly deps: readonly string[]
  readonly codeDriven: boolean
  /** Why the node is code-driven (several reasons joined by `; `); null when it is not. */
  readonly reason: string | null
}

export interface ResourceGraph {
  readonly epoch: ResourceEpoch
  readonly version: string
  /** One node per target key, in target order. */
  readonly nodes: ReadonlyMap<string, ResourceNode>
}

/** The graph as plain JSON (METADATA/resource-graph.json), keys sorted. */
export function resourceGraphToJson(graph: ResourceGraph): {
  epoch: ResourceEpoch
  version: string
  nodes: Record<string, ResourceNode>
} {
  const nodes: Record<string, ResourceNode> = {}
  for (const key of [...graph.nodes.keys()].sort()) {
    const node = graph.nodes.get(key) as ResourceNode
    nodes[key] = { deps: [...node.deps], codeDriven: node.codeDriven, reason: node.reason }
  }
  return { epoch: graph.epoch, version: graph.version, nodes }
}

// ---- identifiers and small helpers --------------------------------------------------------------

const COLORMAP_FOLDER = 'assets/minecraft/textures/colormap/'
/** Reasons shown in a node; the rest is counted. */
const MAX_REASONS = 5
/** Parents followed before the chain is declared broken (vanilla chains are under 10). */
const MAX_PARENT_DEPTH = 64
/** `#a` → `#b` → … hops before a texture variable is declared unresolved. */
const MAX_TEXTURE_HOPS = 32
/** Targets resolved at the same time (reads overlap; the caches are shared). */
const CONCURRENCY = 32

type Json = unknown
type JsonRecord = Record<string, Json>

function isRecord(value: Json): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface ResourceId {
  readonly ns: string
  readonly path: string
}

/** `ns:path` or `path` (namespace `minecraft`); null when it holds anything a resource id cannot. */
function parseId(ref: string): ResourceId | null {
  const colon = ref.indexOf(':')
  const ns = colon === -1 ? 'minecraft' : ref.slice(0, colon)
  const path = colon === -1 ? ref : ref.slice(colon + 1)
  if (!/^[a-z0-9_.-]+$/.test(ns) || !/^[a-z0-9_./-]+$/.test(path)) return null
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..')) return null
  return { ns, path }
}

const idText = (id: ResourceId) => `${id.ns}:${id.path}`

/** `minecraft:select` and `select` name the same item model type. */
function typeName(value: Json): string {
  return typeof value === 'string' ? value.replace(/^minecraft:/, '') : String(value)
}

interface BlockState {
  readonly id: string
  readonly props: Readonly<Record<string, string>>
}

/** `minecraft:oak_door[facing=north,half=lower]` (the agents' serialisation); null when malformed. */
function parseState(text: Json): BlockState | null {
  if (typeof text !== 'string') return null
  const match = /^([a-z0-9_.-]+:[a-z0-9_./-]+)(?:\[(.*)\])?$/.exec(text)
  if (match === null) return null
  const props: Record<string, string> = {}
  if (match[2] !== undefined && match[2] !== '') {
    for (const pair of match[2].split(',')) {
      const equals = pair.indexOf('=')
      if (equals <= 0) return null
      props[pair.slice(0, equals)] = pair.slice(equals + 1)
    }
  }
  return { id: match[1] as string, props }
}

const stateText = (state: Readonly<Record<string, string>>) =>
  Object.keys(state)
    .sort()
    .map((name) => `${name}=${state[name]}`)
    .join(',')

/** `facing=east,half=lower` → its pairs; `` and `normal` → none. Null when malformed. */
function parseVariantKey(key: string): Record<string, string> | null {
  const props: Record<string, string> = {}
  if (key === '' || key === 'normal') return props
  for (const pair of key.split(',')) {
    const equals = pair.indexOf('=')
    if (equals <= 0) return null
    props[pair.slice(0, equals)] = pair.slice(equals + 1)
  }
  return props
}

function variantMatches(variant: Readonly<Record<string, string>>, state: Readonly<Record<string, string>>): boolean {
  return Object.entries(variant).every(([name, value]) => state[name] === value)
}

/** A multipart `when`: true, false, or unknown when it names a property the state does not have. */
function whenMatches(when: Json, state: Readonly<Record<string, string>>): boolean | 'unknown' {
  if (!isRecord(when)) return 'unknown'
  const combine = (list: Json, every: boolean): boolean | 'unknown' => {
    if (!Array.isArray(list)) return 'unknown'
    const results = list.map((item) => whenMatches(item, state))
    if (results.includes('unknown')) return 'unknown'
    return every ? results.every((r) => r === true) : results.some((r) => r === true)
  }
  if ('OR' in when) return combine(when.OR, false)
  if ('AND' in when) return combine(when.AND, true)
  for (const [name, expected] of Object.entries(when)) {
    const actual = state[name]
    if (actual === undefined) return 'unknown'
    const text = String(expected)
    const negated = text.startsWith('!')
    const allowed = (negated ? text.slice(1) : text).split('|')
    if (allowed.includes(actual) === negated) return false
  }
  return true
}

function summarize(reasons: readonly string[]): string | null {
  const unique = [...new Set(reasons)]
  if (unique.length === 0) return null
  const shown = unique.slice(0, MAX_REASONS).join('; ')
  return unique.length > MAX_REASONS ? `${shown}; and ${unique.length - MAX_REASONS} more` : shown
}

/** Why the agent says the entry is drawn by code, from its render hints. */
function agentReason(entry: InventoryEntry): string {
  const hints = entry.renderHints
  const parts: string[] = []
  if (typeof hints.special === 'string') parts.push(`special: ${hints.special}`)
  for (const flag of ['tinted', 'animated', 'overrides', 'glint'] as const) {
    if (hints[flag] === true) parts.push(flag)
  }
  if (typeof hints.modelKind === 'string' && hints.modelKind !== 'cuboid') parts.push(`model kind: ${hints.modelKind}`)
  return parts.length === 0
    ? 'the agent marks the entry code-driven'
    : `the agent marks the entry code-driven (${parts.join(', ')})`
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await run(items[index] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

// ---- per-epoch analysers ------------------------------------------------------------------------

/** Where a model reference was found: legacy block states name models relative to `block/`. */
type ModelContext = 'blockstate' | 'parent' | 'override' | 'item-definition'

type ModelRef =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'builtin'; readonly name: string }
  | { readonly kind: 'invalid'; readonly ref: string }

/** An item root: the model or the item definition the icon starts from. */
type ItemRoot =
  | { readonly kind: 'model'; readonly path: string; readonly expectedParticle: string | null }
  | { readonly kind: 'definition'; readonly path: string }
  | { readonly kind: 'unresolved'; readonly reason: string }

interface EpochAnalyzer {
  readonly epoch: ResourceEpoch
  modelRef(ref: string, context: ModelContext): ModelRef
  itemRoot(entry: InventoryEntry): ItemRoot
  /**
   * Legacy block states: exact key (properties sorted, `normal` when none), else a state mapper
   * that ignores properties (one variant matches and every key names the same properties).
   * Later epochs: the game's predicate, every listed property equal.
   */
  selectVariants(keys: readonly string[], state: Readonly<Record<string, string>>): string[]
  /** The legacy agents give the particle sprite: a cross-check of the files the analyser chose. */
  readonly checksParticle: boolean
}

function modelFile(id: ResourceId, folder: string): ModelRef {
  return { kind: 'file', path: `assets/${id.ns}/models/${folder}${id.path}.json` }
}

function classifyModel(ref: string, folder: (id: ResourceId) => string): ModelRef {
  const id = parseId(ref)
  if (id === null) return { kind: 'invalid', ref }
  if (id.path.startsWith('builtin/')) return { kind: 'builtin', name: id.path.slice('builtin/'.length) }
  return modelFile(id, folder(id))
}

function subsetVariants(keys: readonly string[], state: Readonly<Record<string, string>>): string[] {
  return keys.filter((key) => {
    const variant = parseVariantKey(key)
    return variant !== null && variantMatches(variant, state)
  })
}

const LEGACY: EpochAnalyzer = {
  epoch: 'legacy',
  checksParticle: true,
  modelRef: (ref, context) => classifyModel(ref, () => (context === 'blockstate' ? 'block/' : '')),
  itemRoot(entry) {
    const location = entry.renderHints.model
    if (typeof location !== 'string') {
      return { kind: 'unresolved', reason: 'the agent gave no item model location (legacy item)' }
    }
    const hash = location.indexOf('#')
    const name = hash === -1 ? location : location.slice(0, hash)
    const variant = hash === -1 ? 'inventory' : location.slice(hash + 1)
    if (variant !== 'inventory') {
      return { kind: 'unresolved', reason: `model location ${location} is not an inventory model` }
    }
    const id = parseId(name)
    if (id === null) return { kind: 'unresolved', reason: `invalid model location ${location}` }
    const particle = entry.renderHints.texture
    return {
      kind: 'model',
      path: `assets/${id.ns}/models/item/${id.path}.json`,
      expectedParticle: typeof particle === 'string' ? particle : null,
    }
  },
  selectVariants(keys, state) {
    const exact = Object.keys(state).length === 0 ? 'normal' : stateText(state)
    if (keys.includes(exact)) return [exact]
    const relevant = keys.filter((key) => key !== 'inventory')
    const names = relevant.map((key) => {
      const variant = parseVariantKey(key)
      return variant === null ? null : Object.keys(variant).sort().join(',')
    })
    const first = names[0]
    if (first === undefined || first === null || names.some((n) => n !== first)) return []
    if (first.split(',').some((name) => name !== '' && !(name in state))) return []
    const matching = subsetVariants(relevant, state)
    return matching.length === 1 ? matching : []
  },
}

function modernItemModel(entry: InventoryEntry): ItemRoot {
  const id = parseId(entry.id)
  if (id === null) return { kind: 'unresolved', reason: `invalid item id ${entry.id}` }
  return { kind: 'model', path: `assets/${id.ns}/models/item/${id.path}.json`, expectedParticle: null }
}

const FLATTENED: EpochAnalyzer = {
  epoch: 'flattened',
  checksParticle: false,
  modelRef: (ref) => classifyModel(ref, () => ''),
  itemRoot: modernItemModel,
  selectVariants: subsetVariants,
}

const ITEM_DEFINITIONS: EpochAnalyzer = {
  epoch: 'item-definitions',
  checksParticle: false,
  modelRef: (ref) => classifyModel(ref, () => ''),
  itemRoot(entry) {
    // The item_model component the agent read (it defaults to the item id).
    const model = entry.renderHints.model
    const ref = typeof model === 'string' ? model : entry.id
    const id = parseId(ref)
    if (id === null) return { kind: 'unresolved', reason: `invalid item model id ${ref}` }
    return { kind: 'definition', path: `assets/${id.ns}/items/${id.path}.json` }
  },
  selectVariants: subsetVariants,
}

const ANALYZERS: { readonly [E in ResourceEpoch]: EpochAnalyzer } = {
  legacy: LEGACY,
  flattened: FLATTENED,
  'item-definitions': ITEM_DEFINITIONS,
}

// ---- closures -----------------------------------------------------------------------------------

interface ModelClosure {
  readonly deps: readonly string[]
  readonly problems: readonly string[]
  /** A face of the geometry has a tint index (its colour comes from code or a colour map). */
  readonly tinted: boolean
  /** Texture id of the particle (legacy: layer0 of a generated item), null when unresolved. */
  readonly particle: string | null
  /** Model references of the leaf's `overrides` (before 1.21.4). */
  readonly overrides: readonly string[]
}

type JsonResult = { readonly ok: true; readonly value: Json } | { readonly ok: false; readonly problem: string }

/** What one target gathers: files, problems, and whether a colour map is involved. */
class Gathered {
  readonly deps = new Set<string>()
  readonly problems: string[] = []
  tinted = false

  add(closure: ModelClosure): void {
    for (const dep of closure.deps) this.deps.add(dep)
    this.problems.push(...closure.problems)
  }
}

function normalizeTextures(value: Json, model: string, problems: string[]): Record<string, string> {
  const textures: Record<string, string> = {}
  if (!isRecord(value)) return textures
  for (const [name, texture] of Object.entries(value)) {
    if (typeof texture === 'string') textures[name] = texture
    else if (isRecord(texture) && typeof texture.sprite === 'string') textures[name] = texture.sprite
    else problems.push(`texture "${name}" of ${model} is not understood`)
  }
  return textures
}

class GraphBuilder {
  private readonly json = new Map<string, Promise<JsonResult>>()
  private readonly models = new Map<string, Promise<ModelClosure>>()
  private colormaps: readonly string[] | null = null
  private readonly source: ResourceSource
  private readonly analyzer: EpochAnalyzer

  constructor(source: ResourceSource, analyzer: EpochAnalyzer) {
    this.source = source
    this.analyzer = analyzer
  }

  readJson(path: string): Promise<JsonResult> {
    let result = this.json.get(path)
    if (result === undefined) {
      result = this.source.read(path).then(
        (bytes): JsonResult => {
          const text = Buffer.from(bytes)
            .toString('utf8')
            .replace(/^\uFEFF/, '')
          try {
            return { ok: true, value: JSON.parse(text) as Json }
          } catch (error) {
            return { ok: false, problem: `unreadable JSON ${path} (${(error as Error).message})` }
          }
        },
        (error: unknown): JsonResult => ({
          ok: false,
          problem: `cannot read ${path} (${error instanceof Error ? error.message : String(error)})`,
        }),
      )
      this.json.set(path, result)
    }
    return result
  }

  colormapFiles(): readonly string[] {
    this.colormaps ??= this.source.list(COLORMAP_FOLDER).filter((path) => path.endsWith('.png'))
    return this.colormaps
  }

  addTint(gathered: Gathered): void {
    gathered.tinted = true
    for (const path of this.colormapFiles()) gathered.deps.add(path)
  }

  model(path: string): Promise<ModelClosure> {
    let closure = this.models.get(path)
    if (closure === undefined) {
      closure = this.resolveModel(path)
      this.models.set(path, closure)
    }
    return closure
  }

  /** A model by reference: the closure, or a problem for a builtin or invalid reference. */
  async modelByRef(ref: string, context: ModelContext, gathered: Gathered): Promise<ModelClosure | null> {
    const resolved = this.analyzer.modelRef(ref, context)
    if (resolved.kind === 'invalid') {
      gathered.problems.push(`invalid model reference ${ref}`)
      return null
    }
    if (resolved.kind === 'builtin') {
      gathered.problems.push(`builtin/${resolved.name} model: drawn by code`)
      return null
    }
    const closure = await this.model(resolved.path)
    gathered.add(closure)
    return closure
  }

  private async resolveModel(leaf: string): Promise<ModelClosure> {
    const deps: string[] = []
    const problems: string[] = []
    const chain: JsonRecord[] = []
    let builtin: string | null = null
    const visited = new Set<string>()
    let current: string | null = leaf
    while (current !== null) {
      if (visited.has(current) || visited.size >= MAX_PARENT_DEPTH) {
        problems.push(`model parents of ${leaf} loop or go deeper than ${MAX_PARENT_DEPTH}`)
        break
      }
      visited.add(current)
      if (!this.source.has(current)) {
        problems.push(`missing model ${current}`)
        break
      }
      deps.push(current)
      const read = await this.readJson(current)
      if (!read.ok) {
        problems.push(read.problem)
        break
      }
      if (!isRecord(read.value)) {
        problems.push(`model ${current} is not a JSON object`)
        break
      }
      chain.push(read.value)
      const parent = read.value.parent
      if (parent === undefined) break
      if (typeof parent !== 'string') {
        problems.push(`model ${current} has a parent that is not a string`)
        break
      }
      const ref = this.analyzer.modelRef(parent, 'parent')
      if (ref.kind === 'invalid') {
        problems.push(`invalid parent ${parent} in ${current}`)
        break
      }
      if (ref.kind === 'builtin') {
        builtin = ref.name
        break
      }
      current = ref.path
    }

    // The leaf's textures win over its parents'.
    const textures: Record<string, string> = {}
    for (let index = chain.length - 1; index >= 0; index--) {
      Object.assign(textures, normalizeTextures((chain[index] as JsonRecord).textures, leaf, problems))
    }
    const resolve = (variable: string): string | null => {
      let name = variable.startsWith('#') ? variable.slice(1) : variable
      for (let hop = 0; hop < MAX_TEXTURE_HOPS; hop++) {
        const value = textures[name]
        if (value === undefined) return null
        if (!value.startsWith('#')) return value
        name = value.slice(1)
      }
      return null
    }

    const used = new Set<string>()
    let tinted = false
    let particle = resolve('particle')
    if (builtin === 'generated') {
      for (let layer = 0; textures[`layer${layer}`] !== undefined; layer++) {
        const texture = resolve(`layer${layer}`)
        if (texture === null) problems.push(`unresolved texture layer${layer} in ${leaf}`)
        else used.add(texture)
      }
      if (used.size === 0) problems.push(`builtin/generated without layer0 in ${leaf}: drawn by code`)
      particle ??= resolve('layer0')
    } else if (builtin === 'entity') {
      problems.push(`builtin/entity parent of ${leaf}: drawn by a block entity renderer`)
    } else if (builtin !== null) {
      problems.push(`builtin/${builtin} parent of ${leaf}: drawn by code`)
    } else if (chain.length > 0) {
      const elements = chain.find((model) => Array.isArray(model.elements))?.elements
      if (!Array.isArray(elements) || elements.length === 0) {
        problems.push(`no geometry in ${leaf} or its parents: drawn by code`)
      } else {
        for (const element of elements) {
          const faces = isRecord(element) && isRecord(element.faces) ? element.faces : {}
          for (const face of Object.values(faces)) {
            if (!isRecord(face)) continue
            if (typeof face.tintindex === 'number' && face.tintindex >= 0) tinted = true
            if (typeof face.texture !== 'string') {
              problems.push(`a face of ${leaf} has no texture`)
              continue
            }
            const texture = resolve(face.texture)
            if (texture === null) problems.push(`unresolved texture ${face.texture} in ${leaf}`)
            else used.add(texture)
          }
        }
      }
    }

    for (const texture of [...used].sort()) {
      const id = parseId(texture)
      if (id === null) {
        problems.push(`invalid texture id ${texture} in ${leaf}`)
        continue
      }
      const file = `assets/${id.ns}/textures/${id.path}.png`
      if (!this.source.has(file)) {
        problems.push(`missing texture ${file}`)
        continue
      }
      deps.push(file)
      if (this.source.has(`${file}.mcmeta`)) deps.push(`${file}.mcmeta`)
    }

    const leafJson = chain[0]
    const overrides =
      leafJson !== undefined && Array.isArray(leafJson.overrides)
        ? leafJson.overrides.flatMap((override) =>
            isRecord(override) && typeof override.model === 'string' ? [override.model] : [],
          )
        : []
    const particleId = particle === null ? null : parseId(particle)
    return { deps, problems, tinted, particle: particleId === null ? null : idText(particleId), overrides }
  }

  // ---- targets ----------------------------------------------------------------------------------

  async node(target: ResourceTarget): Promise<ResourceNode> {
    const { entry, render } = target
    const reasons: string[] = []
    if (entry.codeDriven) reasons.push(agentReason(entry))
    const gathered = new Gathered()
    if (render === 'entity') {
      reasons.push('entity portrait: drawn by code')
    } else if (render === 'inventory' && entry.kind === 'item') {
      await this.inventory(entry, gathered)
    } else if (render === 'blockstate' && entry.kind === 'block') {
      await this.blockView(entry, gathered)
    } else {
      gathered.problems.push(`a ${render} render of a ${entry.kind} entry is not described by files`)
    }
    reasons.push(...gathered.problems)
    const reason = summarize(reasons)
    return { deps: [...gathered.deps].sort(), codeDriven: reason !== null, reason }
  }

  private async inventory(entry: InventoryEntry, gathered: Gathered): Promise<void> {
    const root = this.analyzer.itemRoot(entry)
    if (root.kind === 'unresolved') {
      gathered.problems.push(root.reason)
      return
    }
    if (root.kind === 'definition') {
      await this.itemDefinition(root.path, gathered)
      return
    }
    if (!this.source.has(root.path)) {
      gathered.problems.push(`missing item model ${root.path}`)
      return
    }
    const closure = await this.model(root.path)
    gathered.add(closure)
    if (closure.tinted) {
      this.addTint(gathered)
      gathered.problems.push(`tint colour of ${root.path} computed by code`)
    }
    if (closure.overrides.length > 0) {
      gathered.problems.push(`${root.path} has overrides: the model is chosen by code`)
      for (const ref of closure.overrides) await this.modelByRef(ref, 'override', gathered)
    }
    this.checkParticle(root.expectedParticle, [closure], gathered)
  }

  /** Legacy agents give the particle sprite of the game's model: a different one means a wrong guess. */
  private checkParticle(expected: string | null, closures: readonly ModelClosure[], gathered: Gathered): void {
    if (!this.analyzer.checksParticle || expected === null) return
    const expectedId = parseId(expected)
    const found = closures.map((closure) => closure.particle).filter((particle) => particle !== null)
    if (expectedId === null || found.length === 0) return
    if (!found.includes(idText(expectedId))) {
      gathered.problems.push(`the game draws ${expected}, the files chosen give ${found.join(', ')}`)
    }
  }

  private async itemDefinition(path: string, gathered: Gathered): Promise<void> {
    if (!this.source.has(path)) {
      gathered.problems.push(`no item definition ${path}`)
      return
    }
    gathered.deps.add(path)
    const read = await this.readJson(path)
    if (!read.ok) {
      gathered.problems.push(read.problem)
      return
    }
    if (!isRecord(read.value) || !isRecord(read.value.model)) {
      gathered.problems.push(`item definition ${path} has no model`)
      return
    }
    await this.itemModel(read.value.model, path, gathered, 0)
  }

  /** One node of an item definition; every branch is followed (the one drawn is chosen by code). */
  private async itemModel(node: Json, path: string, gathered: Gathered, depth: number): Promise<void> {
    if (depth > MAX_PARENT_DEPTH) {
      gathered.problems.push(`item definition ${path} nests deeper than ${MAX_PARENT_DEPTH}`)
      return
    }
    if (!isRecord(node)) {
      gathered.problems.push(`item definition ${path} holds a model that is not an object`)
      return
    }
    const type = typeName(node.type)
    const branches: Json[] = []
    switch (type) {
      case 'model': {
        if (typeof node.model !== 'string') {
          gathered.problems.push(`a minecraft:model of ${path} names no model`)
          break
        }
        await this.modelByRef(node.model, 'item-definition', gathered)
        if (Array.isArray(node.tints) && node.tints.length > 0) {
          this.addTint(gathered)
          for (const tint of node.tints) {
            const tintType = isRecord(tint) ? typeName(tint.type) : 'unknown'
            if (tintType !== 'constant')
              gathered.problems.push(`tint minecraft:${tintType} of ${path} computed by code`)
          }
        }
        break
      }
      case 'composite':
        if (Array.isArray(node.models)) branches.push(...(node.models as Json[]))
        else gathered.problems.push(`a minecraft:composite of ${path} has no models`)
        break
      case 'condition':
        gathered.problems.push(`${path}: model chosen by code (condition on ${String(node.property)})`)
        branches.push(node.on_true, node.on_false)
        break
      case 'select':
        gathered.problems.push(`${path}: model chosen by code (select on ${String(node.property)})`)
        if (Array.isArray(node.cases)) {
          for (const choice of node.cases) branches.push(isRecord(choice) ? choice.model : choice)
        }
        if (node.fallback !== undefined) branches.push(node.fallback)
        break
      case 'range_dispatch':
        gathered.problems.push(`${path}: model chosen by code (range_dispatch on ${String(node.property)})`)
        if (Array.isArray(node.entries)) {
          for (const choice of node.entries) branches.push(isRecord(choice) ? choice.model : choice)
        }
        if (node.fallback !== undefined) branches.push(node.fallback)
        break
      case 'special': {
        const special = isRecord(node.model) ? typeName(node.model.type) : 'unknown'
        gathered.problems.push(`${path}: special renderer minecraft:${special}, drawn by code`)
        if (typeof node.base === 'string') await this.modelByRef(node.base, 'item-definition', gathered)
        break
      }
      case 'bundle/selected_item':
        gathered.problems.push(`${path}: bundle contents drawn by code`)
        break
      case 'empty':
        break
      default:
        gathered.problems.push(`${path}: unknown item model type ${String(node.type)}`)
    }
    for (const branch of branches) await this.itemModel(branch, path, gathered, depth + 1)
  }

  private async blockView(entry: InventoryEntry, gathered: Gathered): Promise<void> {
    const data = entry.data
    const hints = entry.renderHints
    const state = parseState(data.state)
    /** Block state files to read, with the state to match (null: every variant, kept on purpose). */
    const wanted: { blockId: string; state: Readonly<Record<string, string>> | null }[] = []
    if (Array.isArray(data.parts) && data.parts.length > 0) {
      for (const part of data.parts) {
        const partState = parseState(isRecord(part) ? part.state : undefined)
        if (partState === null) {
          gathered.problems.push(`a part of ${entry.id} has no readable block state`)
          continue
        }
        wanted.push({ blockId: partState.id, state: partState.props })
      }
    } else {
      const blockId = typeof hints.blockstate === 'string' ? hints.blockstate : (state?.id ?? entry.id)
      // An assembly without its parts (later agents send the first state only): every variant.
      const exact = state !== null && state.id === blockId && data.assembly === undefined
      wanted.push({ blockId, state: exact ? state.props : null })
    }
    if (typeof hints.otherBlocks === 'string') {
      for (const other of hints.otherBlocks.split(',')) if (other !== '') wanted.push({ blockId: other, state: null })
    }

    const firstModels: ModelClosure[] = []
    for (const [index, item] of wanted.entries()) {
      const closures = await this.blockStateFile(item.blockId, item.state, gathered)
      if (index === 0) firstModels.push(...closures)
    }
    const particle = hints.texture
    this.checkParticle(typeof particle === 'string' ? particle : null, firstModels, gathered)
  }

  private async blockStateFile(
    blockId: string,
    state: Readonly<Record<string, string>> | null,
    gathered: Gathered,
  ): Promise<ModelClosure[]> {
    const id = parseId(blockId)
    if (id === null) {
      gathered.problems.push(`invalid block id ${blockId}`)
      return []
    }
    const path = `assets/${id.ns}/blockstates/${id.path}.json`
    if (!this.source.has(path)) {
      gathered.problems.push(`no block state file ${path} (state mapped by code?)`)
      return []
    }
    gathered.deps.add(path)
    const read = await this.readJson(path)
    if (!read.ok) {
      gathered.problems.push(read.problem)
      return []
    }
    const file = read.value
    const applied: Json[] = []
    if (isRecord(file) && isRecord(file.variants)) {
      const keys = Object.keys(file.variants)
      const selected = state === null ? keys : this.analyzer.selectVariants(keys, state)
      if (selected.length === 0) {
        gathered.problems.push(`no variant of ${path} matches [${stateText(state ?? {})}] with certainty`)
      }
      for (const key of selected) applied.push(file.variants[key])
    }
    if (isRecord(file) && Array.isArray(file.multipart)) {
      let matched = 0
      for (const part of file.multipart) {
        if (!isRecord(part)) continue
        const keep = state === null || part.when === undefined || whenMatches(part.when, state) !== false
        if (keep) {
          matched++
          applied.push(part.apply)
        }
      }
      if (matched === 0) gathered.problems.push(`no part of ${path} applies to [${stateText(state ?? {})}]`)
    }
    if (!isRecord(file) || (!isRecord(file.variants) && !Array.isArray(file.multipart))) {
      gathered.problems.push(`${path} has neither variants nor multipart`)
    }

    const closures: ModelClosure[] = []
    for (const apply of applied) {
      for (const choice of Array.isArray(apply) ? apply : [apply]) {
        if (!isRecord(choice) || typeof choice.model !== 'string') {
          gathered.problems.push(`${path} holds a variant without a model`)
          continue
        }
        const closure = await this.modelByRef(choice.model, 'blockstate', gathered)
        if (closure === null) continue
        closures.push(closure)
        if (closure.tinted && !gathered.tinted) {
          this.addTint(gathered)
          gathered.problems.push(`tint colour of ${blockId} computed by code`)
        }
      }
    }
    return closures
  }
}

/**
 * The dependency closure of every target, read from the jar of `version`. Throws
 * ResourceEpochError for a version it cannot place, and on a key given twice. Read failures of
 * individual files never throw: the node is code-driven with the reason.
 */
export async function buildResourceGraph(
  source: ResourceSource,
  version: string,
  targets: readonly ResourceTarget[],
): Promise<ResourceGraph> {
  const epoch = resourceEpochFor(version)
  const keys = new Set<string>()
  for (const target of targets) {
    if (keys.has(target.key)) throw new Error(`target key given twice: ${target.key}`)
    keys.add(target.key)
  }
  const builder = new GraphBuilder(source, ANALYZERS[epoch])
  const built = await mapWithConcurrency(targets, CONCURRENCY, (target) => builder.node(target))
  const nodes = new Map<string, ResourceNode>()
  targets.forEach((target, index) => nodes.set(target.key, built[index] as ResourceNode))
  return { epoch, version, nodes }
}

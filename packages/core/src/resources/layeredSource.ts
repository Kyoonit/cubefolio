// Layered resource sources (wave U6A, D-217): the client jar of a version at the bottom, the resource
// packs of a collection's environment above it (mods join with wave U6B), read as the game reads
// them: for each path, the highest layer that holds the file wins; a layer may hide the files of the
// layers below it (pack.mcmeta `filter`); the `.mcmeta` of a resource is never taken from a layer
// below the one whose resource wins. The resource graph and the fingerprints read a layered
// source like a jar. A collection without packs never builds one: it reads the jar alone, so its
// fingerprints stay exactly those of earlier versions.
import { ArchiveError } from '../platform/archive.ts'
import type { ResourceSource } from './resourceReader.ts'

const MCMETA = '.mcmeta'

/** What one layer gives: a resource source that can also hash its files. */
export interface LayerSource extends ResourceSource {
  /** SHA-256 of the file's bytes, lower-case hex. */
  sha256(path: string): Promise<string>
}

export interface ResourceLayer {
  /** The source id (contracts `AssetSourceIdSchema`): `minecraft`, `pack-<12 hex>`. */
  readonly id: string
  readonly source: LayerSource
  /**
   * True for a path that this layer hides in every layer below it (pack.mcmeta `filter.block`). The
   * layer's own files are never hidden by its own filter.
   */
  readonly hides?: ((path: string) => boolean) | undefined
}

/** A stack of layers read as one source; every answer names the layer it came from. */
export interface LayeredResources extends LayerSource {
  /** Source ids of the layers, highest priority first, each once (at its highest layer). */
  readonly layers: readonly string[]
  /** The sources whose layers hold `path` and are not hidden from above, highest first, each once; empty when none. */
  providers(path: string): readonly string[]
  /** The source of the layer whose file wins for `path`, or null. */
  winner(path: string): string | null
}

/**
 * Reads `layers` (highest priority first, the game's jar last) as one source. Throws on an empty
 * list or a layer (or its source) given twice. Several layers may name one source id: the containers
 * of one mod are each a layer at their own place in the game's order, all named by the jar the user
 * imported (D-224, U6B P2-3); an answer names that source once, at its highest layer. `read` and
 * `sha256` of an absent path throw ArchiveError `not-found`.
 */
export function layerResources(layers: readonly ResourceLayer[]): LayeredResources {
  if (layers.length === 0) throw new Error('a layered source needs at least one layer')
  const ids = [...new Set(layers.map((layer) => layer.id))]
  const sources = new Set(layers.map((layer) => layer.source))
  if (new Set(layers).size !== layers.length || sources.size !== layers.length) {
    throw new Error(`a layer is given twice: ${layers.map((layer) => layer.id).join(', ')}`)
  }
  const once = (found: readonly ResourceLayer[]): string[] => [...new Set(found.map((layer) => layer.id))]

  /** Layers that hold `path` and are not hidden from above, down to the layer at index `lowest`. */
  function holders(path: string, lowest: number): ResourceLayer[] {
    const found: ResourceLayer[] = []
    for (let index = 0; index <= lowest; index++) {
      const layer = layers[index] as ResourceLayer
      if (layer.source.has(path)) found.push(layer)
      if (layer.hides?.(path) === true) break
    }
    return found
  }

  function visibleProviders(path: string): ResourceLayer[] {
    let lowest = layers.length - 1
    // The metadata `X.mcmeta` of a resource X comes from a layer at or above the one whose X wins,
    // never from below it (FallbackResourceManager.getResource / createStackMetadataFinder, from 1.6
    // to 26.x; the filter stops that search too): a pack that replaces an animated texture with a
    // still one is not animated by the jar's .mcmeta. A .mcmeta without its resource keeps the rule.
    if (path.endsWith(MCMETA) && path.length > MCMETA.length) {
      const resource = holders(path.slice(0, -MCMETA.length), lowest)[0]
      if (resource !== undefined) lowest = layers.indexOf(resource)
    }
    return holders(path, lowest)
  }

  function winnerOf(path: string): ResourceLayer {
    const top = visibleProviders(path)[0]
    if (top === undefined) {
      throw new ArchiveError(
        'not-found',
        'layered resources',
        path,
        `${path} is in none of the layers ${ids.join(', ')}`,
      )
    }
    return top
  }

  return {
    layers: ids,
    has: (path) => visibleProviders(path).length > 0,
    providers: (path) => once(visibleProviders(path)),
    winner: (path) => visibleProviders(path)[0]?.id ?? null,
    read: async (path) => winnerOf(path).source.read(path),
    sha256: async (path) => winnerOf(path).source.sha256(path),
    list(prefix) {
      const paths = new Set<string>()
      for (const layer of layers) for (const path of layer.source.list(prefix)) paths.add(path)
      return [...paths].filter((path) => visibleProviders(path).length > 0).sort()
    },
  }
}

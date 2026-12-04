// Translation files, one JSON file per namespace: locales/en/<namespace>.json. The window is English
// only (D-134): no other language, no language setting, but every string of the interface still lives
// in these files, never in the code. A screen adds its namespace by adding its file; it is found here
// without any other change. No value may be empty.
import type { Resource, ResourceKey } from 'i18next'

/** The one locale of the window (D-134). */
export const APP_LANGUAGE = 'en'

export const DEFAULT_NAMESPACE = 'common'

export interface TranslationResources {
  readonly resources: Resource
  /** Namespaces found, in alphabetical order. */
  readonly namespaces: readonly string[]
}

const LOCALE_PATH = /(?:^|\/)locales\/en\/([^/]+)\.json$/
const NAMESPACE_NAME = /^[a-z][a-zA-Z0-9]*$/

/**
 * Turns the modules of a glob over `locales/en/<namespace>.json` into i18next resources. A file
 * elsewhere (another language folder included), a badly named namespace or a file that is not an
 * object is an error: a translation file that would be silently ignored is a defect.
 */
export function buildResources(modules: Readonly<Record<string, unknown>>): TranslationResources {
  const byNamespace: Record<string, ResourceKey> = {}
  const namespaces = new Set<string>()
  for (const [path, content] of Object.entries(modules)) {
    const match = LOCALE_PATH.exec(path.replaceAll('\\', '/'))
    if (match === null) throw new Error(`Not a translation file (locales/en/<namespace>.json): ${path}`)
    const [, namespace = ''] = match
    if (!NAMESPACE_NAME.test(namespace)) throw new Error(`Namespace "${namespace}" must be camelCase: ${path}`)
    if (typeof content !== 'object' || content === null || Array.isArray(content)) {
      throw new Error(`A translation file holds one JSON object: ${path}`)
    }
    byNamespace[namespace] = content
    namespaces.add(namespace)
  }
  return { resources: { [APP_LANGUAGE]: byNamespace }, namespaces: [...namespaces].sort() }
}

/** Merges resources, the later ones adding namespaces (the demonstration page adds its own). */
export function mergeResources(...parts: readonly TranslationResources[]): TranslationResources {
  let byNamespace: Record<string, ResourceKey> = {}
  const namespaces = new Set<string>()
  for (const part of parts) {
    byNamespace = { ...byNamespace, ...part.resources[APP_LANGUAGE] }
    for (const namespace of part.namespaces) namespaces.add(namespace)
  }
  return { resources: { [APP_LANGUAGE]: byNamespace }, namespaces: [...namespaces].sort() }
}

/** The translations of the application, bundled with the window (no file is read at run time). */
export const APP_RESOURCES: TranslationResources = buildResources(
  import.meta.glob<unknown>('./locales/en/*.json', { eager: true, import: 'default' }),
)

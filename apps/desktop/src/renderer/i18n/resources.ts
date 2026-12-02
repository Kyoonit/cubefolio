// Translation files, one JSON file per namespace and language: locales/<language>/<namespace>.json.
// A screen adds its namespace by adding its file (locales/en/, the only language, D-134); it is found
// here without any other change. test/renderer/i18n/locales.test.ts checks that no value is empty.
import type { Resource, ResourceKey } from 'i18next'
import { APP_LANGUAGES } from './languages.ts'

export const DEFAULT_NAMESPACE = 'common'

export interface TranslationResources {
  readonly resources: Resource
  /** Namespaces found, in alphabetical order. */
  readonly namespaces: readonly string[]
}

const LOCALE_PATH = /(?:^|\/)locales\/([^/]+)\/([^/]+)\.json$/
const NAMESPACE_NAME = /^[a-z][a-zA-Z0-9]*$/

/**
 * Turns the modules of a glob over `locales/<language>/<namespace>.json` into i18next resources.
 * An unknown language, a badly named namespace or a file that is not an object is an error: a
 * translation file that would be silently ignored is a defect.
 */
export function buildResources(modules: Readonly<Record<string, unknown>>): TranslationResources {
  const resources: Record<string, Record<string, ResourceKey>> = {}
  const namespaces = new Set<string>()
  for (const [path, content] of Object.entries(modules)) {
    const match = LOCALE_PATH.exec(path.replaceAll('\\', '/'))
    if (match === null) throw new Error(`Not a translation file (locales/<language>/<namespace>.json): ${path}`)
    const [, language = '', namespace = ''] = match
    if (!(APP_LANGUAGES as readonly string[]).includes(language)) {
      throw new Error(`Unknown language "${language}" in ${path} (languages: ${APP_LANGUAGES.join(', ')})`)
    }
    if (!NAMESPACE_NAME.test(namespace)) throw new Error(`Namespace "${namespace}" must be camelCase: ${path}`)
    if (typeof content !== 'object' || content === null || Array.isArray(content)) {
      throw new Error(`A translation file holds one JSON object: ${path}`)
    }
    resources[language] ??= {}
    resources[language][namespace] = content
    namespaces.add(namespace)
  }
  return { resources, namespaces: [...namespaces].sort() }
}

/** Merges resources, the later ones adding namespaces (the demonstration page adds its own). */
export function mergeResources(...parts: readonly TranslationResources[]): TranslationResources {
  const resources: Record<string, Record<string, ResourceKey>> = {}
  const namespaces = new Set<string>()
  for (const part of parts) {
    for (const [language, byNamespace] of Object.entries(part.resources)) {
      resources[language] = { ...resources[language], ...byNamespace }
    }
    for (const namespace of part.namespaces) namespaces.add(namespace)
  }
  return { resources, namespaces: [...namespaces].sort() }
}

/** The translations of the application, bundled with the window (no file is read at run time). */
export const APP_RESOURCES: TranslationResources = buildResources(
  import.meta.glob<unknown>('./locales/*/*.json', { eager: true, import: 'default' }),
)

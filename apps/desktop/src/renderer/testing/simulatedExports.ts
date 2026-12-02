// Exports of the simulated engine (wave 09): the profiles of settings.json, the plan and the export
// operation, and shell.openExport. Same refusals and codes as the real engine
// (src/engine/exportCommands.ts, packages/core/src/export/) on the synthetic world: nothing is
// written, the destinations exported to are only remembered, so that a second export to the same
// place asks for the replacement. Synthetic data only.
import {
  BUILT_IN_EXPORT_PROFILES,
  CLI_OUTPUT_SCHEMA_VERSION,
  EXPORT_FILES,
  EXPORT_SCHEMA_DIR,
  FILE_FORMATS,
  isBuiltInExportProfileName,
  manifestScope,
  MAX_EXPORT_KEYS,
  MAX_PERSONAL_EXPORT_PROFILES,
  PUBLIC_SCHEMA_NAMES,
  type AssetRecord,
  type ExportManifest,
  type ExportPlan,
  type ExportProblem,
  type ExportProblemCode,
  type ExportProfile,
  type ExportProfilesListOutput,
  type ExportRunOutput,
  type ExportScope,
  type Settings,
} from '@mas/contracts'
import { type IpcCommandName, type IpcPayload, type IpcResult, type ExportRequest } from '@mas/contracts/ipc'
import { fakeSha256 } from './simulatedCatalog.ts'
import { SimError } from './simulatedErrors.ts'
import { GENERATOR } from './simulatedReports.ts'
import { explorerSearchOf } from './simulatedSearch.ts'
import { progressSteps, type OperationSpec, type RunningInfo } from './simulatedWorkflows.ts'
import { indexOf, isoSecond, type SimCollection, type SimWorld } from './simulatedWorld.ts'

/** The folder the system picker gives for an export: it holds other exports, so it is not empty. */
export const EXPORT_FOLDER = 'D:\\Demo\\Exports'

const MAX_PROBLEM_KEYS = 50
/** Rough size of one exported PNG, per pixel: transparent renders compress well. */
const BYTES_PER_PIXEL = 0.35
const MANIFEST_BYTES = 4096

export interface ExportsContext {
  readonly world: SimWorld
  now(): Date
  libraryDir(): string
  /** The collection opened, or not-found, invalid-manifest. */
  open(id: string): SimCollection
  /** Every running operation, exports included. */
  running(): readonly RunningInfo[]
  start(spec: OperationSpec): { operationId: string }
}

export type ExportCommand = Extract<IpcCommandName, `exports.${string}`> | 'shell.openExport'
type Handler<C extends IpcCommandName> = (payload: IpcPayload<C>) => IpcResult<C>
export type ExportHandlers = { readonly [C in ExportCommand]: Handler<C> }

function problem(code: ExportProblemCode, message: string, keys: readonly string[] = []): ExportProblem {
  return { code, message, keys: keys.slice(0, MAX_PROBLEM_KEYS), count: keys.length }
}

/** The ExportError of the core, as the engine sends it: its code, its messages, its problems in the detail. */
function exportFailure(problems: readonly ExportProblem[]): SimError {
  const first = problems[0]
  if (first === undefined) throw new RangeError('a failure needs a problem')
  return new SimError(
    first.code,
    problems.map((item) => item.message).join('\n'),
    problems.map((item) => `${item.code}: ${item.message}`).join('\n'),
  )
}

const personalOf = (settings: Settings): readonly ExportProfile[] => settings.exports?.profiles ?? []

function listOf(settings: Settings): ExportProfilesListOutput {
  const personal = [...personalOf(settings)].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    profiles: [
      ...BUILT_IN_EXPORT_PROFILES.map((profile) => ({ builtIn: true, profile })),
      ...personal.map((profile) => ({ builtIn: false, profile })),
    ],
  }
}

function findProfile(settings: Settings, name: string): ExportProfile | null {
  return (
    BUILT_IN_EXPORT_PROFILES.find((profile) => profile.name === name) ??
    personalOf(settings).find((profile) => profile.name === name) ??
    null
  )
}

const lower = (value: string): string => value.toLowerCase()
const inside = (child: string, parent: string): boolean =>
  lower(child) === lower(parent) || lower(child).startsWith(`${lower(parent)}\\`)

function stamp(at: Date): string {
  return isoSecond(at).replace(/[-:]/g, '').replace('T', '-').replace('Z', '')
}

function withZip(destination: string, zip: boolean): string {
  return zip && !lower(destination).endsWith('.zip') ? `${destination}.zip` : destination
}

function sizeOf(profile: ExportProfile, collection: SimCollection): number {
  return profile.size === 'source' ? collection.profile.render.size : profile.size
}

function included(profile: ExportProfile, record: AssetRecord): boolean {
  const { types, renders, categories, statuses, variants } = profile.include
  return (
    (types === null || types.includes(record.type)) &&
    (renders === null || renders.includes(record.render)) &&
    (categories === null || categories.includes(record.category)) &&
    statuses.includes(record.status) &&
    (variants || record.variant === null)
  )
}

function schemasOf(profile: ExportProfile): string[] {
  const names: string[] = []
  if (profile.formats.includes('json')) names.push(PUBLIC_SCHEMA_NAMES.assetIndex)
  if (profile.formats.includes('sprites')) names.push(PUBLIC_SCHEMA_NAMES.spriteSheets)
  names.push(PUBLIC_SCHEMA_NAMES.exportManifest)
  return names.map((name) => `${EXPORT_SCHEMA_DIR}/${name}.schema.json`)
}

interface Prepared {
  readonly collection: SimCollection
  readonly profile: ExportProfile
  readonly scope: ExportScope
  readonly zip: boolean
  readonly destination: string
  readonly plan: ExportPlan
}

export function createSimulatedExports(ctx: ExportsContext): { readonly handlers: ExportHandlers } {
  /** Destinations that hold an export (lower case): a second export there replaces it. */
  const exported = new Set<string>()

  function scopeOf(collection: SimCollection, request: ExportRequest): ExportScope {
    const scope = request.scope
    if (scope.kind !== 'explorer') return scope
    if (scope.text.trim() === '' && Object.values(scope.filters).every((value) => value === undefined)) {
      return { kind: 'collection' }
    }
    if (indexOf(collection) === null) {
      throw exportFailure([problem('not-generated', `the collection "${collection.id}" was never generated`)])
    }
    const found = explorerSearchOf(collection, {
      collectionId: collection.id,
      text: scope.text,
      language: scope.language,
      filters: scope.filters,
      group: false,
      sort: 'game',
      offset: 0,
      limit: MAX_EXPORT_KEYS + 1,
    })
    if (found.total === 0) {
      throw exportFailure([problem('nothing-selected', 'the search of the explorer matches no element')])
    }
    if (found.total > MAX_EXPORT_KEYS) {
      throw new SimError(
        'too-many-elements',
        `the search of the explorer matches ${String(found.total)} elements, more than the ${String(MAX_EXPORT_KEYS)} an export of chosen elements takes`,
      )
    }
    return { kind: 'keys', keys: found.items.map((item) => item.key) }
  }

  function destinationState(
    destination: string,
    zip: boolean,
  ): { state: ExportPlan['destination']['state']; problem: ExportProblem | null } {
    const library = ctx.libraryDir()
    if (inside(destination, library) || inside(library, destination)) {
      return {
        state: 'unwritable',
        problem: problem(
          'destination-unwritable',
          `${destination} is inside the library or holds it: an export never writes into the library`,
        ),
      }
    }
    if (exported.has(lower(destination))) return { state: 'previous-export', problem: null }
    if (lower(destination) === lower(withZip(EXPORT_FOLDER, zip))) {
      return {
        state: 'not-empty',
        problem: problem(
          'destination-not-empty',
          `${destination} already holds other files and is not a previous export`,
        ),
      }
    }
    return { state: 'missing', problem: null }
  }

  function prepare(request: ExportRequest): Prepared {
    if (!/^[A-Za-z]:\\/.test(request.destination) && !request.destination.startsWith('\\\\')) {
      throw new SimError(
        'invalid-path',
        `the destination of an export must be an absolute path: ${request.destination}`,
      )
    }
    const collection = ctx.open(request.collectionId)
    const found = findProfile(ctx.world.settings, request.profile)
    if (found === null) {
      throw exportFailure([problem('unknown-profile', `no export profile is named "${request.profile}"`)])
    }
    const zip = request.zip ?? found.zip
    const profile = zip === found.zip ? found : { ...found, zip }
    const scope = scopeOf(collection, request)
    const destination = withZip(request.destination, zip)
    const index = indexOf(collection)
    const problems: ExportProblem[] = []
    let records: readonly AssetRecord[] = []
    if (index === null) {
      problems.push(problem('not-generated', `the collection "${collection.id}" has no LIBRARY/index.json yet`))
    } else {
      let chosen: readonly AssetRecord[] = index.records
      if (scope.kind === 'categories') chosen = chosen.filter((record) => scope.categories.includes(record.category))
      if (scope.kind === 'keys') {
        const unknown = scope.keys.filter((key) => !index.byKey.has(key))
        if (unknown.length > 0) problems.push(problem('unknown-keys', 'elements chosen are not in the index', unknown))
        const keys = new Set(scope.keys)
        chosen = chosen.filter((record) => keys.has(record.key))
      }
      records = chosen.filter((record) => included(profile, record))
      if (records.length === 0 && problems.length === 0) {
        problems.push(problem('nothing-selected', 'the profile and the scope leave no element to export'))
      }
      const side = sizeOf(profile, collection)
      if (side > collection.profile.render.size) {
        problems.push(
          problem(
            'upscale',
            `the profile asks for ${String(side)} px, more than the ${String(collection.profile.render.size)} px of the collection: images are never enlarged`,
            records.map((record) => record.key),
          ),
        )
      }
      const missing = records.filter((record) => collection.missing.has(record.key)).map((record) => record.key)
      if (missing.length > 0)
        problems.push(problem('missing-images', 'images are missing: verify the library', missing))
    }
    const target = destinationState(destination, zip)
    if (target.problem !== null) problems.push(target.problem)
    const side = index === null ? null : sizeOf(profile, collection)
    const images = profile.formats.includes('png') ? records.length : 0
    const extra =
      (profile.formats.includes('json') ? 1 : 0) +
      (profile.formats.includes('csv') ? 1 : 0) +
      (profile.formats.includes('catalogue') ? 1 : 0) +
      (profile.sprites === null ? 0 : 2) +
      schemasOf(profile).length
    const files = images + extra + 1
    const imageBytes = side === null ? 0 : Math.round(side * side * BYTES_PER_PIXEL)
    const plan: ExportPlan = {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: ctx.libraryDir(),
      collectionId: collection.id,
      revision: collection.revision,
      profile,
      size: side,
      assets: records.length,
      files,
      estimatedBytes: images * imageBytes + extra * 20_000 + MANIFEST_BYTES,
      destination: { path: destination, state: target.state },
      problems,
    }
    return { collection, profile, scope, zip, destination, plan }
  }

  function manifestOf(prepared: Prepared): ExportManifest {
    const { collection, profile, scope, plan } = prepared
    return {
      format: FILE_FORMATS.exportManifest.format,
      formatVersion: FILE_FORMATS.exportManifest.version,
      generator: GENERATOR,
      exportedAt: isoSecond(ctx.now()),
      collection: {
        id: collection.id,
        name: collection.name,
        kind: collection.kind,
        minecraftVersion: collection.minecraftVersion,
        revision: collection.revision,
      },
      sourceIndexSha256: fakeSha256(`${collection.id}:${String(collection.revision)}`),
      profile,
      scope: manifestScope(scope),
      size: plan.size ?? collection.profile.render.size,
      counts: { assets: plan.assets, files: plan.files - 1, bytes: plan.estimatedBytes - MANIFEST_BYTES },
      contents: {
        index: profile.formats.includes('json') ? EXPORT_FILES.index : null,
        csv: profile.formats.includes('csv') ? EXPORT_FILES.csv : null,
        sprites: profile.formats.includes('sprites') ? EXPORT_FILES.sprites : null,
        catalogue: profile.formats.includes('catalogue') ? EXPORT_FILES.catalogue : null,
        schemas: schemasOf(profile),
      },
    }
  }

  function setPersonal(profiles: readonly ExportProfile[]): ExportProfilesListOutput {
    const settings = ctx.world.settings
    ctx.world.settings = { ...settings, exports: { ...settings.exports, profiles: [...profiles] } }
    return listOf(ctx.world.settings)
  }

  const invalid = (message: string): SimError => exportFailure([problem('invalid-profile', message)])

  const handlers: ExportHandlers = {
    'exports.profiles': () => listOf(ctx.world.settings),

    'exports.saveProfile': ({ profile, replaces }) => {
      const saved = profile as ExportProfile
      if (isBuiltInExportProfileName(saved.name)) {
        throw invalid(`"${saved.name}" is the name of a built-in profile: choose another name`)
      }
      if (replaces !== null && isBuiltInExportProfileName(replaces)) {
        throw invalid(`"${replaces}" is a built-in profile: it cannot be changed, duplicate it instead`)
      }
      const current = personalOf(ctx.world.settings)
      if (current.some((existing) => existing.name === saved.name && existing.name !== replaces)) {
        throw invalid(`a personal profile is already named "${saved.name}"`)
      }
      if (replaces === null) {
        if (current.length >= MAX_PERSONAL_EXPORT_PROFILES) {
          throw invalid(`at most ${String(MAX_PERSONAL_EXPORT_PROFILES)} personal profiles can be kept`)
        }
        return setPersonal([...current, saved])
      }
      if (!current.some((existing) => existing.name === replaces)) {
        throw exportFailure([problem('unknown-profile', `no personal profile is named "${replaces}"`)])
      }
      return setPersonal(current.map((existing) => (existing.name === replaces ? saved : existing)))
    },

    'exports.deleteProfile': ({ name }) => {
      if (isBuiltInExportProfileName(name)) throw invalid(`"${name}" is a built-in profile: it cannot be deleted`)
      const current = personalOf(ctx.world.settings)
      if (!current.some((profile) => profile.name === name)) {
        throw exportFailure([problem('unknown-profile', `no personal profile is named "${name}"`)])
      }
      return setPersonal(current.filter((profile) => profile.name !== name))
    },

    'exports.plan': (request) => prepare(request).plan,

    'exports.run': ({ replace, ...request }) => {
      const prepared = prepare(request)
      const { plan, destination, zip, collection } = prepared
      if (plan.problems.length > 0) throw exportFailure(plan.problems)
      if (plan.destination.state === 'previous-export' && !replace) {
        throw exportFailure([
          problem(
            'destination-not-empty',
            `${destination} holds a previous export: confirm its replacement (it is moved aside, never deleted)`,
          ),
        ])
      }
      if (ctx.running().some((item) => item.kind === 'export' && item.collectionId === collection.id)) {
        throw new SimError(
          'busy',
          `an export of the collection "${collection.id}" already runs: wait for it or cancel it`,
        )
      }
      const startedAt = ctx.now().getTime()
      return ctx.start({
        kind: 'export',
        collectionId: collection.id,
        steps: progressSteps('exporting', Math.max(1, plan.assets), 'elements', 6),
        finish: (): ExportRunOutput => {
          const replaced = plan.destination.state === 'previous-export'
          const extension = zip ? '.zip' : ''
          const stem = zip ? destination.slice(0, -extension.length) : destination
          exported.add(lower(destination))
          return {
            schema: CLI_OUTPUT_SCHEMA_VERSION,
            library: ctx.libraryDir(),
            collectionId: collection.id,
            destination,
            zip,
            previous: replaced ? `${stem}.replaced-${stamp(ctx.now())}${extension}` : null,
            manifest: manifestOf(prepared),
            durationMs: Math.max(0, ctx.now().getTime() - startedAt),
            warnings: [],
          }
        },
        changes: [],
        version: null,
        game: null,
      })
    },

    'shell.openExport': ({ path }) => ({ opened: exported.has(lower(path)) }),
  }
  return { handlers }
}

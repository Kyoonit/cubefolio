// Exports of the simulated engine (wave 09): the profiles of settings.json, the plan and the export
// operation, and shell.openExport. Same refusals and codes as the real engine
// (src/engine/exportCommands.ts, packages/core/src/export/) on the synthetic world: nothing is
// written, the destinations exported to are only remembered, so that a second export to the same
// place asks for the replacement. Synthetic data only. Wave U3: exports of several sizes (one `<N>px/`
// folder each, export.json 1.1, D-154), and the exports kept in step with a collection (D-155).
import {
  BUILT_IN_EXPORT_PROFILES,
  CLI_OUTPUT_SCHEMA_VERSION,
  EXPORT_FILES,
  EXPORT_SCHEMA_DIR,
  exportManifestFormatVersion,
  ExportProfileSchema,
  exportProfileSizes,
  FILE_FORMATS,
  isBuiltInExportProfileName,
  keptOutputKey,
  manifestScope,
  MAX_EXPORT_KEYS,
  MAX_KEPT_OUTPUTS,
  MAX_PERSONAL_EXPORT_PROFILES,
  PUBLIC_SCHEMA_NAMES,
  sizeFolder,
  sortedSizes,
  withExportSizes,
  type AssetRecord,
  type KeptOutput,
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

/** The sides an export writes, `source` resolved to the collection's master size, as the profile lists them. */
function sidesOf(profile: ExportProfile, collection: SimCollection): number[] {
  return exportProfileSizes(profile).map((size) => (size === 'source' ? collection.profile.render.size : size))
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

export interface SimulatedExports {
  readonly handlers: ExportHandlers
  /** Wave U3 (D-155): after an integration of the collection succeeded, its kept outputs are exported again. */
  refreshKept(collectionId: string, report?: (state: 'running' | 'done' | 'failed') => void): void
  /** The collection has kept outputs in the open library. */
  hasKept(collectionId: string): boolean
}

export function createSimulatedExports(ctx: ExportsContext): SimulatedExports {
  /** Destinations that hold an export (lower case): a second export there replaces it. Kept outputs hold one. */
  const exported = new Set<string>(
    (ctx.world.settings.exports?.keptOutputs ?? []).map((output) => output.destination.toLowerCase()),
  )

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
    let profile: ExportProfile = zip === found.zip ? found : { ...found, zip }
    // Wave U3 (D-154): the sizes of the request replace the profile's, checked by the contract.
    if (request.sizes !== undefined) {
      const parsed = ExportProfileSchema.safeParse(withExportSizes(profile, request.sizes))
      if (!parsed.success) {
        throw exportFailure([problem('invalid-profile', parsed.error.issues.map((issue) => issue.message).join('; '))])
      }
      profile = parsed.data
    }
    const sides = sidesOf(profile, collection)
    if (new Set(sides).size !== sides.length) {
      throw exportFailure([
        problem(
          'invalid-profile',
          `a size is listed twice once the source size (${String(collection.profile.render.size)} px) is resolved`,
        ),
      ])
    }
    const several = sides.length >= 2 ? sortedSizes(sides) : null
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
      const side = Math.max(...sides)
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
      // Wave U7 (D-238): an environment line after the last integration: export.json would lie.
      const lastIntegration = collection.history.findLastIndex((entry) => entry.operation === 'integration')
      if (collection.history.some((entry, at) => at > lastIntegration && entry.operation === 'environment')) {
        problems.push(
          problem(
            'environment-changed',
            'the resource packs or mods changed after the last generation; render the collection again (update or regeneration) before exporting',
          ),
        )
      }
    }
    const target = destinationState(destination, zip)
    if (target.problem !== null) problems.push(target.problem)
    const side = index === null ? null : Math.max(...sides)
    // Each size writes its images and, in its folder, its own lists (D-154); the schemas once.
    const perSize = profile.formats.includes('png') ? records.length : 0
    const lists =
      (profile.formats.includes('json') ? 1 : 0) +
      (profile.formats.includes('csv') ? 1 : 0) +
      (profile.formats.includes('catalogue') ? 1 : 0)
    const images = perSize * sides.length
    const extra = lists * sides.length + (profile.sprites === null ? 0 : 2) + schemasOf(profile).length
    const files = images + extra + 1
    const imageBytes =
      index === null ? 0 : sides.reduce((total, size) => total + Math.round(size * size * BYTES_PER_PIXEL) * perSize, 0)
    const plan: ExportPlan = {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: ctx.libraryDir(),
      collectionId: collection.id,
      revision: collection.revision,
      profile,
      size: side,
      sizes: index === null ? null : several,
      assets: records.length,
      files,
      estimatedBytes: imageBytes + extra * 20_000 + MANIFEST_BYTES,
      destination: { path: destination, state: target.state },
      problems,
    }
    return { collection, profile, scope, zip, destination, plan }
  }

  function manifestOf(prepared: Prepared): ExportManifest {
    const { collection, profile, scope, plan } = prepared
    const several = plan.sizes ?? undefined
    const has = (format: ExportProfile['formats'][number]): boolean => profile.formats.includes(format)
    return {
      format: FILE_FORMATS.exportManifest.format,
      // An export of one size stays exactly mas.export 1.0 (D-154).
      formatVersion: exportManifestFormatVersion(several),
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
      ...(several === undefined ? {} : { sizes: several }),
      counts: { assets: plan.assets, files: plan.files - 1, bytes: plan.estimatedBytes - MANIFEST_BYTES },
      contents: {
        index: several === undefined && has('json') ? EXPORT_FILES.index : null,
        csv: several === undefined && has('csv') ? EXPORT_FILES.csv : null,
        sprites: several === undefined && has('sprites') ? EXPORT_FILES.sprites : null,
        catalogue: several === undefined && has('catalogue') ? EXPORT_FILES.catalogue : null,
        schemas: schemasOf(profile),
        ...(several === undefined
          ? {}
          : {
              sizes: several.map((size) => {
                const folder = sizeFolder(size)
                return {
                  size,
                  folder,
                  index: has('json') ? `${folder}/${EXPORT_FILES.index}` : null,
                  csv: has('csv') ? `${folder}/${EXPORT_FILES.csv}` : null,
                  catalogue: has('catalogue') ? `${folder}/${EXPORT_FILES.catalogue}` : null,
                }
              }),
            }),
      },
    }
  }

  function setPersonal(profiles: readonly ExportProfile[]): ExportProfilesListOutput {
    const settings = ctx.world.settings
    ctx.world.settings = { ...settings, exports: { ...settings.exports, profiles: [...profiles] } }
    return listOf(ctx.world.settings)
  }

  const invalid = (message: string): SimError => exportFailure([problem('invalid-profile', message)])

  /**
   * Starts an export operation after the same refusals as the engine; `done` runs when it succeeded
   * (a kept output is recorded, or its last run, only then).
   */
  function startExport(
    request: ExportRequest,
    replace: boolean,
    done: (destination: string) => void,
  ): { operationId: string } {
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
        const output: ExportRunOutput = {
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
        done(destination)
        return output
      },
      changes: [],
      version: null,
      game: null,
    })
  }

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

    'exports.run': ({ replace, keepInStep, ...request }) => {
      if (keepInStep === true) {
        if (request.scope.kind !== 'collection') {
          throw new SimError(
            'invalid-input',
            'only an export of the whole collection can be kept in step with it: export the whole collection',
          )
        }
        const lib = ctx.libraryDir()
        const full = keptOutputs().length >= MAX_KEPT_OUTPUTS
        const known = keptOutputs().some(
          (output) =>
            keptOutputKey(output) ===
            keptOutputKey({ library: lib, collectionId: request.collectionId, destination: request.destination }),
        )
        if (full && !known) {
          throw new SimError(
            'too-many-kept-outputs',
            `at most ${String(MAX_KEPT_OUTPUTS)} exports can be kept in step: stop keeping another one first`,
          )
        }
      }
      return startExport(request, replace, (destination) => {
        if (keepInStep === true) keep(request, destination)
      })
    },

    'exports.kept': ({ collectionId }) => ({ outputs: keptOf(collectionId) }),

    'exports.forget': ({ collectionId, destination }) => {
      const key = keptOutputKey({ library: ctx.libraryDir(), collectionId, destination })
      const current = keptOutputs()
      if (!current.some((output) => keptOutputKey(output) === key)) {
        throw new SimError('not-found', `no export of "${collectionId}" to ${destination} is kept in step`)
      }
      // Only the line of settings.json goes: the exported files are never touched.
      setKept(current.filter((output) => keptOutputKey(output) !== key))
      return { outputs: keptOf(collectionId) }
    },

    'shell.openExport': ({ path }) => ({ opened: exported.has(lower(path)) }),
  }

  // ---- kept outputs (wave U3, D-155)

  function keptOutputs(): readonly KeptOutput[] {
    return ctx.world.settings.exports?.keptOutputs ?? []
  }

  function setKept(outputs: readonly KeptOutput[]): void {
    const settings = ctx.world.settings
    ctx.world.settings = { ...settings, exports: { ...settings.exports, keptOutputs: [...outputs] } }
  }

  /** The kept outputs of the open library: one collection's, or all of them. */
  function keptOf(collectionId: string | null): KeptOutput[] {
    const library = lower(ctx.libraryDir())
    return keptOutputs().filter(
      (output) => lower(output.library) === library && (collectionId === null || output.collectionId === collectionId),
    )
  }

  /** Records an export that succeeded with keepInStep (a line already there for that place is replaced). */
  function keep(request: ExportRequest, destination: string): void {
    const output: KeptOutput = {
      library: ctx.libraryDir(),
      collectionId: request.collectionId,
      profile: request.profile,
      ...(request.sizes === undefined ? {} : { sizes: [...request.sizes] }),
      destination,
      zip: lower(destination).endsWith('.zip'),
      since: isoSecond(ctx.now()),
      lastRun: null,
    }
    const key = keptOutputKey(output)
    setKept([...keptOutputs().filter((item) => keptOutputKey(item) !== key), output])
  }

  function setLastRun(output: KeptOutput, ok: boolean, message: string | null): void {
    const key = keptOutputKey(output)
    const lastRun = { at: isoSecond(ctx.now()), ok, message }
    setKept(keptOutputs().map((item) => (keptOutputKey(item) === key ? { ...item, lastRun } : item)))
  }

  /**
   * After an integration of `collectionId` succeeded: one export per kept output of the open library,
   * replacing a previous export (or writing into a place that is absent or empty); anything else is
   * refused by the plan and recorded as a failed last run. `report` follows the whole round (the
   * `export` stage of the studio): `running`, then `done`, or `failed` when one export failed.
   */
  function refreshKept(collectionId: string, report?: (state: 'running' | 'done' | 'failed') => void): void {
    // One after the other: two exports of one collection never run at once (`busy`).
    const queue = [...keptOf(collectionId)]
    if (queue.length === 0) return
    let failed = false
    report?.('running')
    const next = (): void => {
      const output = queue.shift()
      if (output === undefined) {
        report?.(failed ? 'failed' : 'done')
        return
      }
      const request: ExportRequest = {
        collectionId,
        profile: output.profile,
        scope: { kind: 'collection' },
        destination: output.destination,
        zip: output.zip,
        ...(output.sizes === undefined ? {} : { sizes: [...output.sizes] }),
      }
      try {
        startExport(request, true, () => {
          setLastRun(output, true, null)
          next()
        })
      } catch (error) {
        setLastRun(output, false, error instanceof Error ? error.message : String(error))
        failed = true
        next()
      }
    }
    next()
  }

  return { handlers, refreshKept, hasKept: (collectionId) => keptOf(collectionId).length > 0 }
}

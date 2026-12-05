// The Mods part of the Environment screen on the components page (wave U6B): the list of mods, the mods
// kept, the checks at each level, the result of an import with refusals and the warning before a first
// launch, and elements whose reasons hold long paths (U6B R-3), with the synthetic mods of the simulated
// engine, so that the 280 to 900 px sweep covers them.
// Wave U6C: the loaders a version offers (Fabric Loader and NeoForge, D-228), a NeoForge list with its
// Jar-in-Jar jars and dependencies (D-230), its checks at each level, the `wrong-loader` check of a Fabric
// mod among NeoForge mods, and kept mods of the other loader (D-231).
// Removals and additions work, in memory only; nothing is imported or launched.
import { type EnvironmentView, type ModImport, type ModRecord, type ModSupport, sortModRefs } from '@mas/contracts'
import { useState } from 'react'
import { ElementItems, type ElementItemsProps } from '../screens/environment/ElementClasses.tsx'
import { firstLaunchWarning } from '../screens/environment/environmentLogic.ts'
import { FirstLaunchWarning, ModChecks } from '../screens/environment/ModChecks.tsx'
import { ImportResult } from '../screens/environment/ModImport.tsx'
import { KeptMods, ModList } from '../screens/environment/ModList.tsx'
import { ModSupportList } from '../screens/environment/ModsSection.tsx'
import {
  addMods,
  type EnvironmentMod,
  keptModNote,
  modOfRecord,
  modRefsOf,
  modSupportLines,
  removeMod,
} from '../screens/environment/modsLogic.ts'
import {
  CHOSEN_MODS,
  COPPER_GOLEMS,
  COPPER_PIPES,
  DEMO_MODS,
  FABRIC_API,
  GLOW_LIB,
  importOf,
  LONG_MOD,
  modChecksOf,
  NEOFORGE_DEMO_MODS,
  QUARREL_TWEAKS,
  RUBY_TOOLS,
} from '../testing/simulatedMods.ts'

const VERSION = '26.2'
/** 26.2 offers both loaders (D-228); the Fabric list below runs on Fabric Loader. */
const LOADERS: ModSupport['loaders'] = [
  { kind: 'fabric', family: 'fabric-26', version: '0.17.3' },
  { kind: 'neoforge', family: 'neoforge-26', version: '26.2.0.95' },
]
const SUPPORT: ModSupport = {
  supported: true,
  family: 'fabric-26',
  loader: { kind: 'fabric', version: '0.17.3' },
  java: 25,
  modLoader: 'fabric',
  loaders: LOADERS,
}
const NEOFORGE_SUPPORT: ModSupport = {
  supported: true,
  family: 'neoforge-1.21.5-1.21.11',
  loader: { kind: 'neoforge', version: '21.11.48' },
  java: 21,
  modLoader: 'neoforge',
  loaders: [
    { kind: 'fabric', family: 'fabric-1.21.5-1.21.11', version: '0.17.3' },
    { kind: 'neoforge', family: 'neoforge-1.21.5-1.21.11', version: '21.11.48' },
  ],
}
const KEPT = new Map(DEMO_MODS.map((record) => [record.sha256, record]))

/** Ruby Tools as a generation drew it: every class of element at least once. */
const withElements = (record: ModRecord): EnvironmentMod => ({
  ...modOfRecord(record),
  elements:
    record === RUBY_TOOLS ? { 'in-files': 4, registered: 1, generated: 1, environment: 1, 'not-renderable': 1 } : null,
})

/** The import of the simulated picker: a new Fabric and a new NeoForge mod, Forge and two-loader jars refused. */
function sampleImport(): ModImport {
  const result: ModImport = { imported: [], refused: [] }
  for (const path of CHOSEN_MODS) {
    const outcome = importOf(path, '2026-12-05T10:00:00Z')
    if ('sha256' in outcome) result.imported.push({ mod: outcome, alreadyPresent: KEPT.has(outcome.sha256) })
    else result.refused.push(outcome)
  }
  return result
}

/** The parts of a view the support lines read. */
const supportView = (
  modSupport: ModSupport,
  minecraftVersion: string,
  mods: readonly EnvironmentMod[],
): Pick<EnvironmentView, 'modSupport' | 'minecraftVersion' | 'mods'> => ({
  modSupport,
  minecraftVersion,
  mods: [...mods],
})

export function ModsSpecimen() {
  const [mods, setMods] = useState<readonly EnvironmentMod[]>(() =>
    [FABRIC_API, RUBY_TOOLS, COPPER_PIPES, LONG_MOD].map(withElements),
  )
  // Wave U6C: a NeoForge list; Quarrel Tweaks and a Fabric mod give every NeoForge check and `wrong-loader`.
  const [neoMods, setNeoMods] = useState<readonly EnvironmentMod[]>(() =>
    [GLOW_LIB, COPPER_GOLEMS, QUARREL_TWEAKS].map(withElements),
  )
  // A mod of the list whose jar is no longer kept (D-219: the list keeps its name).
  const lost: EnvironmentMod = {
    ref: { sha256: 'e'.repeat(64), name: 'Lantern Lights' },
    record: null,
    namespaces: [],
    elements: null,
  }
  const shown = new Set(mods.map((mod) => mod.ref.sha256))
  const available = DEMO_MODS.filter((record) => !shown.has(record.sha256))
  const checks = modChecksOf(SUPPORT, VERSION, sortModRefs(modRefsOf(mods)), KEPT)
  const neoView = supportView(NEOFORGE_SUPPORT, '1.21.11', neoMods)
  const neoChecks = modChecksOf(
    NEOFORGE_SUPPORT,
    '1.21.11',
    sortModRefs([...modRefsOf(neoMods), { sha256: RUBY_TOOLS.sha256, name: RUBY_TOOLS.name }]),
    KEPT,
  )
  const neoShown = new Set(neoMods.map((mod) => mod.ref.sha256))
  const neoAvailable = [...NEOFORGE_DEMO_MODS, RUBY_TOOLS].filter((record) => !neoShown.has(record.sha256))
  const warning = firstLaunchWarning([COPPER_PIPES.name, LONG_MOD.name])
  return (
    <>
      <ModSupportList lines={modSupportLines(supportView(SUPPORT, VERSION, mods))} />
      <ModList mods={[...mods, lost]} locked={false} onRemove={(sha256) => setMods(removeMod(mods, sha256))} />
      <KeptMods
        mods={available}
        version={VERSION}
        block={null}
        max={256}
        onAdd={(record) => setMods(addMods(mods, [record]))}
        noteOf={(record) => keptModNote(supportView(SUPPORT, VERSION, mods), mods, record)}
      />
      <ModChecks
        view={{ minecraftVersion: VERSION }}
        loader="fabric"
        checks={checks}
        draft
        checking={false}
        error={null}
      />
      <ModSupportList lines={modSupportLines(neoView)} />
      <ModSupportList lines={modSupportLines(supportView(NEOFORGE_SUPPORT, '1.21.11', []))} />
      <ModList mods={neoMods} locked={false} onRemove={(sha256) => setNeoMods(removeMod(neoMods, sha256))} />
      <KeptMods
        mods={neoAvailable}
        version="1.21.11"
        block={null}
        max={256}
        onAdd={(record) => setNeoMods(addMods(neoMods, [record]))}
        noteOf={(record) => keptModNote(neoView, neoMods, record)}
      />
      <ModChecks
        view={{ minecraftVersion: '1.21.11' }}
        loader="neoforge"
        checks={neoChecks}
        draft
        checking={false}
        error={null}
      />
      <ImportResult result={sampleImport()} outcome={{ added: true, blocked: false, otherLoader: 1, notOffered: 1 }} />
      <p>{warning === null ? null : <FirstLaunchWarning lines={warning} />}</p>
      <ElementItems items={LONG_REASONS} mods={mods} sources={[]} />
    </>
  )
}

/**
 * Elements whose reasons hold the long paths of the real trial (U6B R-3: an armour icon's trim textures,
 * a mod's nested model): they wrap after their separators in every width of the sweep.
 */
const LONG_REASONS: ElementItemsProps['items'] = [
  {
    key: 'inventory/minecraft:chainmail_leggings',
    namespace: 'minecraft',
    mod: null,
    origin: 'generated',
    failureCode: null,
    reason:
      'missing texture assets/minecraft/textures/trims/items/leggings_trim_quartz.png; missing texture ' +
      'assets/minecraft/textures/trims/items/leggings_trim_netherite_darker.png',
    winner: null,
    path: 'items/minecraft/chainmail_leggings.png',
  },
  {
    key: 'inventory/rubytools:ruby_lens',
    namespace: 'rubytools',
    mod: RUBY_TOOLS.sha256,
    origin: 'registered',
    failureCode: null,
    reason: 'missing model rubytools:item/ruby_lens_overlay_with_a_long_name; the game draws its missing model',
    winner: null,
    path: 'items/rubytools/ruby_lens.png',
  },
]

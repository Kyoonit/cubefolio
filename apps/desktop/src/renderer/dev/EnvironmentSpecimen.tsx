// The resource packs of the Environment screen on the components page (wave U6A): the priority list,
// the packs kept and the limits of the conflict view, with the synthetic packs of the simulated engine,
// so that the 280 to 900 px sweep covers them. Moves, removals and acceptance work, in memory only.
import { useState } from 'react'
import { ConflictLimits } from '../screens/environment/ConflictsSection.tsx'
import {
  acceptPack,
  addPack,
  type AvailablePack,
  type EnvironmentPack,
  movePack,
  removePack,
} from '../screens/environment/environmentLogic.ts'
import { KeptPacks, PackList } from '../screens/environment/PackList.tsx'
import {
  compatibilityOf,
  CRISP,
  LONG_PACK,
  NIGHT_SKY,
  OLD_GLASS,
  PASTEL,
  refOf,
} from '../testing/simulatedEnvironments.ts'

const SUPPORT = { format: { major: 81, minor: 0 }, limit: null } as const
const VERSION = '26.2'

const pack = (record: typeof CRISP, allow = false): EnvironmentPack => ({
  ref: refOf(record, allow),
  record,
  compatibility: compatibilityOf(record.metadata, SUPPORT),
})

const kept = (record: typeof CRISP): AvailablePack => ({
  record,
  compatibility: compatibilityOf(record.metadata, SUPPORT),
})

export function EnvironmentSpecimen() {
  const [packs, setPacks] = useState<readonly EnvironmentPack[]>(() => [
    pack(PASTEL, true),
    pack(CRISP),
    pack(LONG_PACK),
  ])
  const shown = new Set(packs.map((item) => item.ref.sha256))
  const available = [NIGHT_SKY, OLD_GLASS, CRISP, LONG_PACK, PASTEL]
    .filter((record) => !shown.has(record.sha256))
    .map(kept)
  return (
    <>
      <PackList
        packs={packs}
        version={VERSION}
        locked={false}
        onMove={(index, delta) => setPacks(movePack(packs, index, delta))}
        onRemove={(sha256) => setPacks(removePack(packs, sha256))}
        onAccept={(sha256, allow) => setPacks(acceptPack(packs, sha256, allow))}
      />
      <KeptPacks packs={available} version={VERSION} block={null} onAdd={(item) => setPacks(addPack(packs, item))} />
      <ConflictLimits />
    </>
  )
}

// The options.txt values that select the resource packs of an environment (wave U6A, D-214), in each
// era's own option names, as the game of that era reads them (GameOptions and the pack classes of
// 1.6.4, 1.7.2, 1.7.10, 1.8, 1.8.9, 1.12.2, 1.13.2 and 1.14.4, Options of 1.16.5 to 26.4-pre-2):
// - before 1.6.1: texture packs, which Cubefolio does not load (D-213): refused;
// - 1.6.1 to 1.6.4: `skin:<file name>`, one pack at a time (ResourcePacks selects the pack of
//   resourcepacks/ whose file name equals GameOptions.skin); the pack format is never compared;
// - 1.7.2 to 1.12.2: `resourcePacks:<JSON list of file names>`, lowest priority first (the pack
//   screen saves its list reversed, FallbackResourceManager reads the packs from the last). From 1.8.9
//   the ResourcePacks constructor drops a selected pack whose pack_format is not the version's unless
//   `incompatibleResourcePacks` names it. That line is written from 1.7.2: 1.7.x and 1.8 have no
//   branch for it in GameOptions.load and ignore it, so the 1.8.x versions not read here are right too;
// - 1.13 on: the same two options with the pack repository's ids, `vanilla` and `file/<file name>`.
//   `vanilla` is required and goes to the bottom anyway; it is listed first, as the pack screen saves
//   it. Options.loadSelectedResourcePacks drops a pack the game deems incompatible unless listed in
//   `incompatibleResourcePacks`, and skips for that launch a compatible pack that is listed there: the
//   list must name exactly the `partial` packs the user accepted.
// The agents' loader (Fabric Loader, through Ornithe up to 1.14.4) adds no pack: no adapter build
// includes Fabric API or Ornithe's libraries, the agent jar is the only mod.
import { InstanceError, type OptionsPreset } from './types.ts'

/** One pack of the instance, as resourcepacks/ holds it. */
export interface ResourcePackSelection {
  /** Its file name in game/resourcepacks/ (instancePackFileName). */
  readonly fileName: string
  /**
   * The game of the version deems it incompatible (a `partial` pack) and the user accepted it: listed
   * in `incompatibleResourcePacks`. Never true for a pack the game deems compatible (see above).
   */
  readonly acceptIncompatible: boolean
}

/** How a version stores its pack selection in options.txt. */
export type ResourcePackOptionsEra = 'one-pack' | 'file-names' | 'pack-ids'

/** The SHA-256 prefix of a copy's name: 64 bits, unique among the at most 32 packs of an instance. */
const NAME_HEX_DIGITS = 16

/**
 * The name of a pack's copy in game/resourcepacks/: stable, from its SHA-256, and free of what the
 * options' syntax reads (`:` splits a 1.6.x line, quotes end a JSON string).
 */
export function instancePackFileName(sha256: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256))
    throw new InstanceError(`not a SHA-256 of a resource pack: ${JSON.stringify(sha256)}`)
  return `cubefolio-${sha256.slice(0, NAME_HEX_DIGITS)}.zip`
}

/** 1.6.1 as a number of the form minor × 1000 + patch; a pre-release sits half a step before its release. */
const FIRST_RESOURCE_PACKS = 6001
/** The ranges read in the game's code, ends included; a release between two of them is refused. */
const RELEASE_ERAS: readonly { readonly era: ResourcePackOptionsEra; readonly from: number; readonly to: number }[] = [
  { era: 'one-pack', from: 6001, to: 6004 },
  { era: 'file-names', from: 7002, to: 12002 },
  { era: 'pack-ids', from: 13000, to: Number.POSITIVE_INFINITY },
]
/** 18w30a, the first weekly snapshot after 1.13 (between 1.13 and 1.13.1, both `pack-ids`). */
const FIRST_PACK_IDS_SNAPSHOT = 1830

/**
 * The era of a version's pack options. InstanceError for the texture-pack era (before 1.6.1, D-213)
 * and for an id that falls outside the ranges read in the game's code.
 */
export function resourcePackOptionsEra(gameVersion: string): ResourcePackOptionsEra {
  const text = gameVersion.trim()
  const unverified = () =>
    new InstanceError(`the resource pack options of Minecraft ${JSON.stringify(gameVersion)} are not known (D-214)`)
  const release = /^1\.(\d+)(?:\.(\d+))?(-pre\d+|-rc\d+| Pre-Release \d+)?$/i.exec(text)
  if (release !== null) {
    const key = Number(release[1]) * 1000 + Number(release[2] ?? 0) - (release[3] === undefined ? 0 : 0.5)
    if (key < FIRST_RESOURCE_PACKS) {
      throw new InstanceError(
        `Minecraft ${gameVersion} reads texture packs, not resource packs: Cubefolio does not load them (D-213)`,
      )
    }
    const found = RELEASE_ERAS.find((range) => range.from <= key && key <= range.to)
    if (found === undefined) throw unverified()
    return found.era
  }
  const weekly = /^(\d{2})w(\d{2})[a-z]+$/.exec(text)
  if (weekly !== null) {
    if (Number(weekly[1]) * 100 + Number(weekly[2]) >= FIRST_PACK_IDS_SNAPSHOT) return 'pack-ids'
    throw unverified()
  }
  const yearly = /^(\d+)\.\d+(?:\.\d+)?(?:-(?:snapshot|pre|rc)-\d+)?$/i.exec(text)
  if (yearly !== null && Number(yearly[1]) >= 25) return 'pack-ids'
  throw unverified()
}

const jsonList = (values: readonly string[]) => JSON.stringify(values)

/**
 * The options.txt values that make the game of `gameVersion` load `packs` (top first: the first
 * wins) and nothing else, in the version's own names; merged into the family's preset at every
 * launch. InstanceError before 1.6.1, for more than one pack in 1.6.x (environments/ refuses both
 * first) and for a version whose options are not known.
 */
export function resourcePackOptions(gameVersion: string, packs: readonly ResourcePackSelection[]): OptionsPreset {
  const era = resourcePackOptionsEra(gameVersion)
  // The game lists the lowest priority first: the reverse of Cubefolio's order.
  const lowestFirst = [...packs].reverse()
  if (era === 'one-pack') {
    const [pack, ...others] = packs
    if (others.length > 0) {
      throw new InstanceError(
        `Minecraft ${gameVersion} applies one resource pack at a time; the environment has ${String(packs.length)} (D-214)`,
      )
    }
    return { skin: pack === undefined ? 'Default' : pack.fileName }
  }
  const idOf = era === 'pack-ids' ? (fileName: string) => `file/${fileName}` : (fileName: string) => fileName
  const ids = lowestFirst.map((pack) => idOf(pack.fileName))
  return {
    resourcePacks: jsonList(era === 'pack-ids' ? ['vanilla', ...ids] : ids),
    incompatibleResourcePacks: jsonList(
      lowestFirst.filter((pack) => pack.acceptIncompatible).map((pack) => idOf(pack.fileName)),
    ),
  }
}

// What integrating a staged plan changes (wave 06, section 6.7; decision D-12), computed without
// touching the disk: the records of the new index, the old images to copy into ARCHIVE/, the images
// to move into LIBRARY/, and the keys newly removed. The library's transaction carries it out.
import {
  type AssetIndex,
  type AssetRecord,
  type PlanEntry,
  type UpdatePlan,
  archiveAssetPath,
  AssetRecordSchema,
  compareAssets,
  findIndexDuplicates,
  libraryAssetPath,
} from '@mas/contracts'
import { refreshedRecord, UpdatePlanError } from './updatePlanner.ts'

/** One file operation, paths relative to the collection folder. */
export interface FileTransfer {
  readonly from: string
  readonly to: string
  /** SHA-256 of the file moved or copied. */
  readonly sha256: string
}

export interface IntegrationCounts {
  /** Records of the new index, removed ones included. */
  readonly assets: number
  /** New elements accepted. */
  readonly added: number
  /** Updated elements accepted: their old image is archived. */
  readonly replaced: number
  /** Unchanged elements: image kept, metadata refreshed, verifiedWith advanced. */
  readonly verified: number
  /** Elements newly marked removed: their image is kept. */
  readonly removed: number
  /** Removed elements active again (verified or replaced). */
  readonly reappeared: number
  /** Images moved inside LIBRARY/ because their path changed (category corrected). */
  readonly relocated: number
  /** Failed renders: the element in place, if any, is kept as it was. */
  readonly failed: number
  /** New and updated elements rejected, or still pending: not integrated. */
  readonly rejected: number
  readonly pending: number
}

export interface IntegrationPlan {
  /** Every record of the new index, sorted by compareAssets. */
  readonly assets: AssetRecord[]
  /** Copies first: each replaced image, LIBRARY/<path> → ARCHIVE/<its renderedWith>/<path>. */
  readonly archive: FileTransfer[]
  /**
   * Then moves, in this order: images relocated inside LIBRARY/ (LIBRARY/<old> → LIBRARY/<new>,
   * ordered so that no move lands on an image still to move), then staged images into LIBRARY/
   * (NEW|UPDATED/<version>/<path> → LIBRARY/<path>), which replace the image in place.
   */
  readonly moves: FileTransfer[]
  /** Keys newly marked removed, sorted. */
  readonly removed: string[]
  /**
   * Where each key of the new index takes its entry of METADATA/fingerprints.json from: `current`,
   * the enumeration of the target version (its image is verified for it); `previous`, the last
   * fingerprints (image kept unverified: failed, rejected, pending, or out of the plan), so that a
   * change not integrated is found again by the next plan.
   */
  readonly fingerprints: { readonly current: string[]; readonly previous: string[] }
  readonly counts: IntegrationCounts
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function checkPlan(plan: UpdatePlan, previousIndex: AssetIndex | null): void {
  if (plan.status !== 'staged')
    throw new UpdatePlanError(`only a staged plan is integrated; this one is ${plan.status}`)
  if (previousIndex === null) {
    if (plan.mode !== 'generation') throw new UpdatePlanError(`an ${plan.mode} is integrated into an existing index`)
    return
  }
  if (plan.mode === 'generation') throw new UpdatePlanError('a first generation is integrated into no index')
  if (previousIndex.collection.id !== plan.collection.id) {
    throw new UpdatePlanError(`the index is the one of ${previousIndex.collection.id}, not of ${plan.collection.id}`)
  }
  if (previousIndex.collection.revision !== plan.collection.revision) {
    throw new UpdatePlanError(
      `the plan was made at revision ${plan.collection.revision}, the index is at ${previousIndex.collection.revision}: make a new plan`,
    )
  }
}

function needRecord(entry: PlanEntry): AssetRecord {
  if (entry.record === null) throw new UpdatePlanError(`${entry.key} (${entry.class}) has no record to write`)
  return entry.record
}

/**
 * Orders relocations so that a move never lands on a file another relocation has still to move
 * away; a cycle (two images swapping paths) throws, since it would need a temporary name.
 */
function orderRelocations(relocations: readonly FileTransfer[]): FileTransfer[] {
  const bySource = new Map(relocations.map((move) => [move.from, move]))
  const done = new Set<string>()
  const visiting = new Set<string>()
  const ordered: FileTransfer[] = []
  const visit = (move: FileTransfer): void => {
    if (done.has(move.from)) return
    if (visiting.has(move.from)) {
      throw new UpdatePlanError(`images swap their paths (${move.from} ↔ ${move.to}): integrate them in two steps`)
    }
    visiting.add(move.from)
    const blocking = bySource.get(move.to)
    if (blocking !== undefined) visit(blocking)
    visiting.delete(move.from)
    done.add(move.from)
    ordered.push(move)
  }
  for (const move of [...relocations].sort((a, b) => compareText(a.from, b.from))) visit(move)
  return ordered
}

/**
 * The integration of a staged plan into the index it was made on (null for a first generation):
 * - new accepted: added; new rejected or pending: absent;
 * - updated accepted: replaced (renderedWith, verifiedWith and updatedIn are the target version,
 *   addedIn kept), the old image archived under the version it represented; updated rejected or
 *   pending: the old record unchanged;
 * - unchanged: metadata refreshed from the enumeration, image and entity block kept, verifiedWith
 *   advanced; a reappeared element is active again (removedIn null, addedIn kept);
 * - removed: status removed, removedIn the target version, image kept;
 * - failed: the record in place, if any, unchanged;
 * - a path that changed (category corrected) moves the image inside LIBRARY/, never deletes it;
 * - records the plan does not name are kept as they are.
 * Pure: the same plan and index always give the same result. A plan that does not match the index
 * (other collection or revision, record missing), or a result with two elements on one path,
 * throws an UpdatePlanError.
 */
export function planIntegration(plan: UpdatePlan, previousIndex: AssetIndex | null): IntegrationPlan {
  checkPlan(plan, previousIndex)
  const version = plan.toVersion
  const records = new Map<string, AssetRecord>((previousIndex?.assets ?? []).map((asset) => [asset.key, asset]))
  const fromPrevious = new Set(records.keys())
  const fromCurrent = new Set<string>()
  const archive: FileTransfer[] = []
  const relocations: FileTransfer[] = []
  const staged: FileTransfer[] = []
  const removed: string[] = []
  const counts = {
    added: 0,
    replaced: 0,
    verified: 0,
    removed: 0,
    reappeared: 0,
    relocated: 0,
    failed: 0,
    rejected: 0,
    pending: 0,
  }
  const current = (key: string, record: AssetRecord) => {
    records.set(key, record)
    fromPrevious.delete(key)
    fromCurrent.add(key)
  }
  const relocate = (old: AssetRecord, path: string) => {
    if (old.path === path) return
    relocations.push({ from: libraryAssetPath(old.path), to: libraryAssetPath(path), sha256: old.sha256 })
    counts.relocated += 1
  }

  for (const entry of plan.entries) {
    const old = records.get(entry.key)
    switch (entry.class) {
      case 'new': {
        if (old !== undefined) throw new UpdatePlanError(`${entry.key} is new in the plan but in the index already`)
        if (entry.decision !== 'accepted') {
          counts[entry.decision === 'rejected' ? 'rejected' : 'pending'] += 1
          break
        }
        const record = needRecord(entry)
        if (entry.staged === null) throw new UpdatePlanError(`${entry.key} is accepted but not staged`)
        current(entry.key, {
          ...record,
          status: 'active',
          renderedWith: version,
          verifiedWith: version,
          addedIn: version,
          updatedIn: null,
          removedIn: null,
        })
        staged.push({ from: entry.staged.path, to: libraryAssetPath(entry.path), sha256: entry.staged.sha256 })
        counts.added += 1
        break
      }
      case 'updated': {
        if (old === undefined)
          throw new UpdatePlanError(`${entry.key} is updated in the plan but absent from the index`)
        if (entry.decision !== 'accepted') {
          counts[entry.decision === 'rejected' ? 'rejected' : 'pending'] += 1
          break
        }
        const record = needRecord(entry)
        if (entry.staged === null) throw new UpdatePlanError(`${entry.key} is accepted but not staged`)
        archive.push({
          from: libraryAssetPath(old.path),
          to: archiveAssetPath(old.renderedWith, old.path),
          sha256: old.sha256,
        })
        relocate(old, entry.path)
        current(entry.key, {
          ...record,
          status: 'active',
          renderedWith: version,
          verifiedWith: version,
          addedIn: old.addedIn,
          updatedIn: version,
          removedIn: null,
        })
        staged.push({ from: entry.staged.path, to: libraryAssetPath(entry.path), sha256: entry.staged.sha256 })
        counts.replaced += 1
        if (old.status === 'removed') counts.reappeared += 1
        break
      }
      case 'unchanged': {
        if (old === undefined)
          throw new UpdatePlanError(`${entry.key} is unchanged in the plan but absent from the index`)
        relocate(old, entry.path)
        current(entry.key, refreshedRecord(old, needRecord(entry), version))
        counts.verified += 1
        if (old.status === 'removed') counts.reappeared += 1
        break
      }
      case 'removed': {
        if (old === undefined || old.status !== 'active') {
          throw new UpdatePlanError(`${entry.key} is removed in the plan but not active in the index`)
        }
        records.set(entry.key, { ...old, status: 'removed', removedIn: version })
        removed.push(entry.key)
        counts.removed += 1
        break
      }
      case 'failed':
        counts.failed += 1
        break
      case 'candidate':
        throw new UpdatePlanError(`${entry.key} is still a candidate: the plan is not rendered`)
    }
  }

  const assets = [...records.values()].map((record) => AssetRecordSchema.parse(record)).sort(compareAssets)
  const duplicates = findIndexDuplicates(assets)
  if (duplicates.keys.length > 0 || duplicates.paths.length > 0) {
    throw new UpdatePlanError(
      `the integration would put two elements on one path: ${[...duplicates.keys, ...duplicates.paths].join(', ')}`,
    )
  }
  return {
    assets,
    archive,
    moves: [...orderRelocations(relocations), ...staged],
    removed: removed.sort(compareText),
    fingerprints: {
      current: [...fromCurrent].sort(compareText),
      previous: [...fromPrevious].sort(compareText),
    },
    counts: { assets: assets.length, ...counts },
  }
}

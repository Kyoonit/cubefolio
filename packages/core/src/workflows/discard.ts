// Discarding a preview (wave 06, section 6.7): after an explicit confirmation, the staging area of
// one version (NEW/<version>/ and UPDATED/<version>/: its images, its plan, its difference images)
// is emptied by library/staging.ts, then a report and a history line say so. LIBRARY/ and ARCHIVE/
// are never touched; a frozen collection refuses it like every change.
import type { UpdatePlan } from '@mas/contracts'
import { buildReport } from '../diff/reportWriter.ts'
import { discardStaging, readUpdatePlan } from '../library/staging.ts'
import { runTransaction } from '../library/transaction.ts'
import {
  freeReportFiles,
  isPendingStaging,
  reportAndHistorySteps,
  reportProgress,
  selectStagedVersion,
  stagedImageCount,
  withCollectionChange,
} from './context.ts'
import { type DiscardOptions, type DiscardResult, WorkflowError, type WorkflowEnv } from './types.ts'

/** Empties the staging area of `version` (by default the only version that waits or holds images). */
export async function discardPreview(options: DiscardOptions, env: WorkflowEnv): Promise<DiscardResult> {
  if (options.confirm !== true) {
    throw new WorkflowError(
      'not-confirmed',
      'discarding a preview removes its staged images, its plan and its difference images: confirm it explicitly',
    )
  }
  const id = options.collection
  reportProgress(env, id, 'opening')
  return withCollectionChange(options.library, id, 'discard a preview', env, async (context) => {
    const startedAt = context.now()
    const explicit = options.version !== null && options.version !== undefined
    const staged = await selectStagedVersion(
      context.dir,
      id,
      options.version,
      (item) => item.areas.length > 0 && (explicit || isPendingStaging(item) || stagedImageCount(item) > 0),
      'staging area to discard',
    )
    const version = staged.minecraftVersion
    let plan: UpdatePlan | null
    try {
      plan = await readUpdatePlan(context.dir, version)
    } catch {
      plan = null // an unreadable plan is discarded with the rest
    }
    reportProgress(env, id, 'discarding')
    const discarded = await discardStaging(context.handle, version, { confirmed: true })

    const manifest = context.manifest
    const at = context.now()
    const files = await freeReportFiles(context.dir, 'discard', at, version)
    const pending = plan !== null && plan.status !== 'integrated' && plan.status !== 'discarded'
    const report = buildReport({
      kind: 'discard',
      id: files.id,
      collection: { id, name: manifest.name, kind: manifest.kind, revision: manifest.revision },
      generator: env.generator,
      startedAt,
      finishedAt: at,
      plan: pending && plan !== null ? { ...plan, status: 'discarded', updatedAt: at.toISOString() } : null,
      planPath: null,
      versions: { from: plan?.fromVersion ?? manifest.minecraftVersion, to: version },
    })
    const steps = await reportAndHistorySteps(
      context.dir,
      files,
      report,
      {
        at: at.toISOString(),
        operation: 'discard',
        revision: manifest.revision,
        minecraftVersion: version,
        summary: `staging area of ${version} discarded: ${discarded.files} file(s) removed, LIBRARY/ untouched`,
        summaryCode: 'discard',
        summaryParams: { version, files: discarded.files },
      },
      env,
    )
    await runTransaction(
      context.handle,
      { operation: 'discard', steps, minecraftVersion: version },
      { now: context.now },
    )
    return { collection: id, version, files: discarded.files, report: files }
  })
}

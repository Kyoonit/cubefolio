// Decisions on a staged preview (wave 06, section 6.6): accept, reject or leave pending the new and
// updated elements, by keys, patterns, all new or all updated. Only the plan changes: a rejected
// element stays staged in NEW/ or UPDATED/ and out of the index; LIBRARY/ is not touched.
import { UpdatePlanError, applyDecisions } from '../diff/updatePlanner.ts'
import { readUpdatePlan, writeUpdatePlan } from '../library/staging.ts'
import { isPendingStaging, reportProgress, selectStagedVersion, withCollectionChange } from './context.ts'
import { type DecideOptions, type DecideResult, WorkflowError, type WorkflowEnv } from './types.ts'

/** Applies one decision to the elements `selection` names in the staged plan of a collection. */
export async function decideElements(options: DecideOptions, env: WorkflowEnv): Promise<DecideResult> {
  const id = options.collection
  reportProgress(env, id, 'opening')
  return withCollectionChange(options.library, id, 'decide on a preview', env, async (context) => {
    const staged = await selectStagedVersion(context.dir, id, options.version, isPendingStaging, 'preview to decide on')
    const version = staged.minecraftVersion
    const plan = await readUpdatePlan(context.dir, version)
    if (plan === null || plan.status !== 'staged') {
      throw new WorkflowError(
        'plan-state',
        `the ${version} preview of "${id}" is ${plan === null ? 'without a plan' : plan.status}: decisions are taken on a rendered preview (run the preview again to finish it)`,
        [version],
      )
    }
    let decided: ReturnType<typeof applyDecisions>
    try {
      decided = applyDecisions(plan, options.selection, options.decision, { now: context.now() })
    } catch (error) {
      if (error instanceof UpdatePlanError || error instanceof RangeError) {
        throw new WorkflowError('invalid-input', error.message, [], { cause: error })
      }
      throw error
    }
    const planPath = await writeUpdatePlan(context.handle, decided.plan)
    return {
      collection: id,
      version,
      plan: decided.plan,
      planPath,
      selected: decided.selected,
      counts: decided.plan.counts,
    }
  })
}

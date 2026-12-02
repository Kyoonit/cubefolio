// The regeneration of chosen elements (wave 06, section 6.9): keys and categories rendered again in
// the version of the collection, through the same path as a preview (enumeration, plan with the
// reason `requested`, targeted render, comparison, staging, report). Decisions and the integration
// then work as for any preview.
import { regenerationScope, runPreview } from './preview.ts'
import type { PreviewResult, RegenerateOptions, WorkflowEnv } from './types.ts'

/** Renders again the elements `scope` names; refuses an empty scope and another version than the collection's. */
export async function regenerateCollection(options: RegenerateOptions, env: WorkflowEnv): Promise<PreviewResult> {
  const scope = regenerationScope(options.scope)
  return runPreview(
    {
      library: options.library,
      collection: options.collection,
      game: options.game,
      full: false,
      latestVersion: null,
      scope,
    },
    env,
  )
}

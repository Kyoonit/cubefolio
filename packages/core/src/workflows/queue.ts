// A queue of operations on several collections (wave 06, section 6.10): they run one after the
// other (one game at a time, one lock at a time), a failure is recorded and the next operation still
// runs, and each one gets its result. Once the signal is aborted, what is left is skipped.
import { decideElements } from './decisions.ts'
import { discardPreview } from './discard.ts'
import { integrateCollection } from './integrate.ts'
import { previewCollection } from './preview.ts'
import { regenerateCollection } from './regenerate.ts'
import type { QueueOutcome, QueueTask, QueueTaskResult, WorkflowEnv } from './types.ts'

function runTask(task: QueueTask, env: WorkflowEnv): Promise<QueueTaskResult> {
  switch (task.kind) {
    case 'preview':
      return previewCollection(task.options, env)
    case 'regenerate':
      return regenerateCollection(task.options, env)
    case 'decide':
      return decideElements(task.options, env)
    case 'integrate':
      return integrateCollection(task.options, env)
    case 'discard':
      return discardPreview(task.options, env)
  }
}

function describeError(error: unknown): NonNullable<QueueOutcome['error']> {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code
    return { name: error.name, code: typeof code === 'string' ? code : null, message: error.message }
  }
  return { name: 'Error', code: null, message: String(error) }
}

/** Runs `tasks` in order; never throws for a task, one outcome per task. */
export async function runCollectionQueue(tasks: readonly QueueTask[], env: WorkflowEnv): Promise<QueueOutcome[]> {
  const outcomes: QueueOutcome[] = []
  for (const task of tasks) {
    const collection = task.options.collection
    if (env.signal?.aborted === true) {
      outcomes.push({ collection, kind: task.kind, status: 'skipped', result: null, error: null, durationMs: 0 })
      continue
    }
    const started = performance.now()
    try {
      const result = await runTask(task, env)
      outcomes.push({
        collection,
        kind: task.kind,
        status: 'done',
        result,
        error: null,
        durationMs: Math.round(performance.now() - started),
      })
    } catch (error) {
      env.logger?.warn('a queued operation failed; the queue goes on', {
        collection,
        kind: task.kind,
        error: error instanceof Error ? error.message : String(error),
      })
      outcomes.push({
        collection,
        kind: task.kind,
        status: 'failed',
        result: null,
        error: describeError(error),
        durationMs: Math.round(performance.now() - started),
      })
    }
  }
  return outcomes
}

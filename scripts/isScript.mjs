// Whether a module runs as the script Node was started with, rather than imported by a test. Node resolves
// links and junctions in `import.meta.url` but not in `process.argv[1]`: both are compared by their real
// path, or a script started through a junction would do nothing and exit 0, a hidden failure (I-8).
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** True when the module of `metaUrl` (its `import.meta.url`) is the script Node runs. */
export function isScript(metaUrl) {
  const started = process.argv[1]
  if (started === undefined || started === '') return false
  try {
    return realpathSync(resolve(started)) === realpathSync(fileURLToPath(metaUrl))
  } catch {
    return false
  }
}

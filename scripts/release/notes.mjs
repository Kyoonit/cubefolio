// Extracts the release notes of a version from CHANGELOG.md, heading removed.
//   node scripts/release/notes.mjs <version> [--out <file>] [--root <repo>]
// A beta (X.Y.Z-beta.N) uses its own section when it has one, else the section of X.Y.Z.
import { writeFileSync } from 'node:fs'
import { readChangelog, releaseNotes } from './lib/changelog.mjs'
import { guarded, parseArgs, runAsScript, UsageError } from './lib/common.mjs'

const USAGE = 'node scripts/release/notes.mjs <version> [--out <file>]'

export async function main(argv, ctx) {
  return guarded(USAGE, ctx, () => {
    const { positional, values } = parseArgs(argv, { values: ['--out', '--root'] })
    if (positional.length !== 1) throw new UsageError('give exactly one version')
    const { body } = releaseNotes(readChangelog(values['--root'] ?? ctx.root), positional[0])
    if (values['--out'] === undefined) ctx.log(body)
    else writeFileSync(values['--out'], `${body}\n`)
    return 0
  })
}

runAsScript(import.meta.url, main)

// The pure part of `node scripts/build-agents.mjs --try <version>` (wave U4, D-162): which source
// variants to try, and what a Gradle run says. A run that fails before javac (network, a version
// Loom does not know, a plugin error) must never be read as "needs adaptation".

const VARIANT = /^mc([0-9]+)(?:s([0-9]+))?$/

/**
 * Where a variant sits in time: its series, then the snapshot it starts at. `mc264s2` serves the 26.4
 * series from its snapshot 2 until the next variant; `mc264`, without a suffix, is the latest form of
 * the series, so it comes after every `mc264s<n>`.
 * @param {string} name
 * @returns {[number, number]}
 */
function placeOf(name) {
  const [, series = '0', snapshot] = VARIANT.exec(name) ?? []
  return [Number(series), snapshot === undefined ? Number.POSITIVE_INFINITY : Number(snapshot)]
}

/**
 * The source variants of an adapter (`src/mc<digits>`, or `src/mc<digits>s<digits>` for one that
 * starts at a snapshot of its series), newest first: a newer game most likely has the newest API.
 * @param {readonly string[]} folderNames
 * @returns {string[]}
 */
export function variantsOf(folderNames) {
  return folderNames
    .filter((name) => VARIANT.test(name))
    .sort((a, b) => {
      const [seriesA, startA] = placeOf(a)
      const [seriesB, startB] = placeOf(b)
      return seriesB - seriesA || startB - startA
    })
}

/**
 * `compiles`, `needs-adaptation` (javac ran and refused the sources) or `not-tried` (Gradle failed
 * for another reason), with the first lines that say why.
 * @param {number | null} status exit code of Gradle
 * @param {string} output its stdout and stderr
 * @returns {{ outcome: 'compiles' | 'needs-adaptation' | 'not-tried', lines: string[] }}
 */
export function readTry(status, output) {
  if (status === 0) return { outcome: 'compiles', lines: [] }
  const lines = output.split(/\r?\n/)
  if (output.includes('Compilation failed') || lines.some((line) => /\.java:\d+: error: /.test(line))) {
    const errors = lines.filter((line) => /\.java:\d+: (error|warning): /.test(line))
    const count = lines.find((line) => /^\d+ errors?\b/.test(line.trim()))
    return { outcome: 'needs-adaptation', lines: [...errors.slice(0, 5), ...(count ? [count.trim()] : [])] }
  }
  const start = lines.findIndex((line) => line.startsWith('* What went wrong:'))
  const why = start < 0 ? lines.filter((line) => line.trim() !== '').slice(-8) : lines.slice(start + 1, start + 8)
  return { outcome: 'not-tried', lines: why.filter((line) => line.trim() !== '') }
}

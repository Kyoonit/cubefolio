// Checks that apps/desktop/electron-builder.yml agrees with apps/desktop/src/shared/product.ts, the
// single source of the product's identity (wave U2): appId, productName, artifactName and the one
// publish entry (the GitHub repository of the releases), and that PRODUCT.updateMirror is empty or a
// plain https address. Run by `npm run check` (`npm run product:check`).
//   node scripts/check-product.mjs [--root <folder>]
// No dependency: a small strict reader of the few keys checked. A shape it does not understand
// (flow style, anchors, tags, block scalars, a repeated key…) is refused, never guessed.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const BUILDER_CONFIG = join('apps', 'desktop', 'electron-builder.yml')
const CHECKED_SCALARS = ['appId', 'productName', 'artifactName']
/** The keys a publish entry may hold; anything else would change where or how updates are read. */
const PUBLISH_KEYS = ['provider', 'owner', 'repo', 'releaseType']

/** A YAML scalar written on one line: plain, 'single' or "double" quoted (no escape). */
function scalar(text, where) {
  const value = text.trim()
  if (value.startsWith("'")) {
    const match = /^'((?:[^']|'')*)'(?:\s+#.*)?$/.exec(value)
    if (match === null) throw new Error(`${where}: a single-quoted value this check does not understand`)
    return match[1].replaceAll("''", "'")
  }
  if (value.startsWith('"')) {
    const match = /^"([^"\\]*)"(?:\s+#.*)?$/.exec(value)
    if (match === null) throw new Error(`${where}: a double-quoted value this check does not understand (no escapes)`)
    return match[1]
  }
  const plain = value.replace(/\s+#.*$/, '')
  // Refused: empty, an indicator YAML gives a meaning to (flow, anchor, alias, tag, block scalar,
  // directive, reserved, comment), a list or mapping indicator, or ": " inside the value.
  if (plain === '' || /^[[\]{}&*!|>%@`#,]/.test(plain) || /^[-?:](\s|$)/.test(plain) || /:\s/.test(plain)) {
    throw new Error(`${where}: "${plain}" is not a plain value this check understands`)
  }
  return plain
}

/**
 * Reads the top-level keys `appId`, `productName`, `artifactName` (one-line scalars) and `publish`
 * (a block list of flat mappings of scalars) of an electron-builder configuration. Other top-level
 * keys are skipped with their indented lines. Throws on anything it does not understand.
 * @returns {{ scalars: Record<string, string>, publish: Record<string, string>[] | null }}
 */
export function readBuilderConfig(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const scalars = {}
  let publish = null
  const seen = new Set()
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const where = `line ${i + 1}`
    if (/^\s*(#.*)?$/.test(line)) continue
    if (/^\t/.test(line) || /^ +\t/.test(line)) throw new Error(`${where}: a tab in the indentation`)
    // A publish nested in a platform or target section (win, nsis…) overrides the top-level one in
    // app-update.yml: only the top-level list is allowed, so that it is the one checked.
    if (/^\s+(-\s+)?publish\s*:/.test(line)) throw new Error(`${where}: "publish" is allowed at the top level only`)
    if (/^\s/.test(line)) continue // inside a key that is not checked
    if (/^(---|\.\.\.|%)/.test(line)) throw new Error(`${where}: a YAML document marker or directive`)
    const match = /^([A-Za-z][A-Za-z0-9_-]*):(?:[ \t]+(.*))?$/.exec(line)
    if (match === null) throw new Error(`${where}: "${line.slice(0, 60)}" is not a top-level "key: value" line`)
    const [, key, rest = ''] = match
    if (seen.has(key)) throw new Error(`${where}: "${key}" is written twice`)
    seen.add(key)
    if (CHECKED_SCALARS.includes(key)) {
      scalars[key] = scalar(rest, `${where} (${key})`)
    } else if (key === 'publish') {
      if (rest.replace(/^#.*$/, '').trim() !== '') {
        throw new Error(`${where}: "publish" must be a block list ("publish:" then "  - provider: …")`)
      }
      const block = []
      while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || /^\s*(#.*)?$/.test(lines[i + 1]))) {
        i++
        if (!/^\s*(#.*)?$/.test(lines[i])) block.push({ text: lines[i], where: `line ${i + 1}` })
      }
      publish = readPublishList(block)
    }
  }
  return { scalars, publish }
}

function readPublishList(block) {
  const entries = []
  let entryIndent = null
  let keyIndent = null
  for (const { text, where } of block) {
    if (text.includes('\t')) throw new Error(`${where}: a tab in "publish"`)
    const item = /^( +)- +([A-Za-z][A-Za-z0-9_-]*):(?:[ \t]+(.*))?$/.exec(text)
    const field = /^( +)([A-Za-z][A-Za-z0-9_-]*):(?:[ \t]+(.*))?$/.exec(text)
    let indent
    let key
    let rest
    if (item !== null) {
      if (entryIndent !== null && item[1].length !== entryIndent)
        throw new Error(`${where}: uneven indentation in "publish"`)
      entryIndent = item[1].length
      keyIndent = text.indexOf(item[2])
      entries.push({})
      ;[, , key, rest] = item
    } else if (field !== null && entries.length > 0) {
      indent = field[1].length
      if (indent !== keyIndent) throw new Error(`${where}: uneven indentation in "publish"`)
      ;[, , key, rest] = field
    } else {
      throw new Error(
        `${where}: "${text.trim().slice(0, 60)}" is not a "- key: value" or "key: value" line of "publish"`,
      )
    }
    if (rest === undefined || rest.trim() === '')
      throw new Error(`${where}: "${key}" in "publish" has no one-line value`)
    const entry = entries[entries.length - 1]
    if (Object.hasOwn(entry, key)) throw new Error(`${where}: "${key}" is written twice in a publish entry`)
    entry[key] = scalar(rest, `${where} (publish ${key})`)
  }
  return entries
}

/** Problems of PRODUCT.updateMirror: '' (no mirror, T-3) or an https address ending with `/`. */
export function mirrorProblems(mirror) {
  if (mirror === '') return []
  if (typeof mirror !== 'string') return ['PRODUCT.updateMirror must be a string']
  let url
  try {
    url = new URL(mirror)
  } catch {
    return [`PRODUCT.updateMirror "${mirror}" is not an address`]
  }
  const problems = []
  if (url.protocol !== 'https:') problems.push(`PRODUCT.updateMirror must use https, not ${url.protocol}`)
  if (url.hostname === '') problems.push('PRODUCT.updateMirror has no host')
  if (url.username !== '' || url.password !== '') problems.push('PRODUCT.updateMirror must not hold credentials')
  if (url.search !== '' || mirror.includes('?')) problems.push('PRODUCT.updateMirror must not hold a query')
  if (url.hash !== '' || mirror.includes('#')) problems.push('PRODUCT.updateMirror must not hold a fragment')
  if (!mirror.endsWith('/')) problems.push('PRODUCT.updateMirror must end with "/"')
  return problems
}

/** Every disagreement between electron-builder.yml (its text) and PRODUCT; empty when they agree. */
export function productProblems(text, product) {
  let config
  try {
    config = readBuilderConfig(text)
  } catch (error) {
    return [`electron-builder.yml: ${error instanceof Error ? error.message : String(error)}`]
  }
  const problems = []
  const expected = {
    appId: product.appUserModelId,
    productName: product.name,
    artifactName: `${product.artifactName}-Setup-\${version}.\${ext}`,
  }
  for (const [key, value] of Object.entries(expected)) {
    const actual = config.scalars[key]
    if (actual === undefined) problems.push(`electron-builder.yml has no top-level "${key}" (expected "${value}")`)
    else if (actual !== value) {
      problems.push(`electron-builder.yml: ${key} is "${actual}", product.ts gives "${value}"`)
    }
  }
  const { owner, repo } = product.releases
  if (config.publish === null) {
    problems.push(`electron-builder.yml has no "publish" (expected one github entry ${owner}/${repo})`)
  } else if (config.publish.length !== 1) {
    problems.push(`electron-builder.yml: "publish" has ${config.publish.length} entries, exactly one is expected`)
  } else {
    const entry = config.publish[0]
    for (const key of Object.keys(entry)) {
      if (!PUBLISH_KEYS.includes(key)) {
        problems.push(
          `electron-builder.yml: publish key "${key}" is not checked here (allowed: ${PUBLISH_KEYS.join(', ')})`,
        )
      }
    }
    if (entry.provider !== 'github') {
      problems.push(`electron-builder.yml: publish provider is "${String(entry.provider)}", expected "github"`)
    }
    if (entry.owner !== owner || entry.repo !== repo) {
      problems.push(
        `electron-builder.yml: publish repository is ${String(entry.owner)}/${String(entry.repo)}, product.ts gives ${owner}/${repo}`,
      )
    }
  }
  return [...problems, ...mirrorProblems(product.updateMirror)]
}

export async function main(argv) {
  const rootArg = argv.indexOf('--root')
  if (rootArg !== -1 && !argv[rootArg + 1]) {
    console.error('Product check: --root expects a folder')
    return 2
  }
  const root = rootArg === -1 ? join(dirname(fileURLToPath(import.meta.url)), '..') : resolve(argv[rootArg + 1])
  const { PRODUCT } = await import(pathToFileURL(join(root, 'apps', 'desktop', 'src', 'shared', 'product.ts')).href)
  let text
  try {
    text = readFileSync(join(root, BUILDER_CONFIG), 'utf8')
  } catch {
    console.error(`Product check: cannot read ${BUILDER_CONFIG}`)
    return 1
  }
  const problems = productProblems(text, PRODUCT)
  if (problems.length > 0) {
    console.error(`Product check: ${problems.length} problem(s)\n`)
    for (const problem of problems) console.error(`  - ${problem}`)
    return 1
  }
  console.log(
    `Product check: electron-builder.yml agrees with product.ts (${PRODUCT.appUserModelId}, ${PRODUCT.name}, ${PRODUCT.releases.owner}/${PRODUCT.releases.repo}, ${PRODUCT.updateMirror === '' ? 'no mirror' : 'mirror set'}).`,
  )
  return 0
}

if (process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      console.error(`Product check: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    },
  )
}

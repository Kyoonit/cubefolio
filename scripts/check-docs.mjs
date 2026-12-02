// Checks that every relative link of every tracked Markdown file points to an existing file or folder.
//   node scripts/check-docs.mjs [--root <folder>]
// External links (http, https, mailto) and pure #anchors are ignored; #anchors of file links are
// stripped. Without Git, every .md file below the root (outside node_modules) is examined.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootArg = process.argv.indexOf('--root')
if (rootArg !== -1 && !process.argv[rootArg + 1]) {
  console.error('Docs check: --root expects a folder')
  process.exit(2)
}
const root = rootArg === -1 ? join(dirname(fileURLToPath(import.meta.url)), '..') : resolve(process.argv[rootArg + 1])

function markdownFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '*.md'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const files = out.split('\0').filter(Boolean)
    if (files.length) return files
  } catch {
    // not a Git checkout: walk the folder
  }
  const walk = (dir, acc = []) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.git') continue
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full, acc)
      else if (name.endsWith('.md')) acc.push(relative(root, full).replaceAll('\\', '/'))
    }
    return acc
  }
  return walk(root)
}

/** Link targets of a Markdown text, outside fenced code blocks and inline code. */
function linkTargets(text) {
  const targets = []
  let fenced = false
  for (const rawLine of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(rawLine)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const line = rawLine.replace(/`[^`]*`/g, '')
    for (const m of line.matchAll(/!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) {
      targets.push(m[1].replace(/^<|>$/g, ''))
    }
    const ref = /^\s{0,3}\[[^\]]+\]:\s*(\S+)/.exec(line)
    if (ref) targets.push(ref[1].replace(/^<|>$/g, ''))
  }
  return targets
}

const files = markdownFiles()
const broken = []
let linkCount = 0
for (const file of files) {
  const path = join(root, file)
  if (!existsSync(path)) continue // file deleted but still indexed
  for (const target of linkTargets(readFileSync(path, 'utf8'))) {
    if (!target || target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue
    const withoutAnchor = target.split('#')[0].split('?')[0]
    if (!withoutAnchor) continue
    linkCount += 1
    let decoded = withoutAnchor
    try {
      decoded = decodeURIComponent(withoutAnchor)
    } catch {
      // keep the raw text
    }
    const resolved = decoded.startsWith('/') ? join(root, decoded) : resolve(dirname(path), decoded)
    if (!existsSync(resolved)) broken.push(`${file} : ${target}`)
  }
}

if (broken.length) {
  console.error(`Docs check: ${broken.length} broken relative link(s)\n`)
  for (const b of broken) console.error(`  - ${b}`)
  process.exit(1)
}
console.log(`Docs check: ${files.length} Markdown files, ${linkCount} relative links, all resolve.`)

// Refuses in the repository: game files, generated images, large files, secrets.
// No dependency. Inspects the files tracked by Git (or the whole folder outside Git).
//   node scripts/check-repo-hygiene.mjs [--root <folder>]
// --root inspects another repository with the same rules (used by tests/tooling/hygiene.test.ts).
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootArg = process.argv.indexOf('--root')
if (rootArg !== -1 && !process.argv[rootArg + 1]) {
  console.error('Repository hygiene: --root expects a folder')
  process.exit(2)
}
const root = rootArg === -1 ? join(dirname(fileURLToPath(import.meta.url)), '..') : resolve(process.argv[rootArg + 1])
const MAX_BYTES = 1024 * 1024

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|tga|ico)$/i
const IMAGE_ALLOWED = [/^assets\/branding\//, /^apps\/desktop\/build\//, /^apps\/desktop\/resources\//, /^docs\/images\//, /^tests\/fixtures\/synthetic\//]
const JAR_ALLOWED = /(^|\/)gradle\/wrapper\/gradle-wrapper\.jar$/
const BIG_ALLOWED = [/(^|\/)package-lock\.json$/, JAR_ALLOWED, /^apps\/desktop\/resources\/.*\.woff2$/]
const FORBIDDEN_NAME = [
  [/(^|\/)\.env(\.(?!example$)[^/]*)?$/, 'environment file'],
  [/(^|\/)launcher_(accounts|profiles)\.json$/, 'launcher session file'],
  [/\.(pem|key|pfx|p12|jks|keystore)$/i, 'key or certificate'],
  [/(^|\/)(assets\/minecraft|\.minecraft|saves|resourcepacks)\//, 'game file'],
  [/\.(mca|nbt)$/i, 'Minecraft world data'],
]
// Patterns assembled at run time so that this file does not flag itself.
const SECRET = [
  [new RegExp('gh' + 'p_[A-Za-z0-9]{36}'), 'GitHub token'],
  [new RegExp('github' + '_pat_[A-Za-z0-9_]{40,}'), 'fine-grained GitHub token'],
  [new RegExp('-----BEGIN ' + '(?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'), 'private key'],
  [new RegExp('AKIA' + '[0-9A-Z]{16}'), 'AWS key'],
  [new RegExp('xox' + '[baprs]-[A-Za-z0-9-]{10,}'), 'Slack token'],
]
const TEXT = /\.(md|json|ya?ml|js|mjs|cjs|ts|tsx|jsx|html|css|java|kts|gradle|properties|toml|txt|ps1|bat|sh|nsh|xml|svg)$|(^|\/)\.[a-z]+(rc|ignore|config|attributes)$/i

function trackedFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    return out.split('\0').filter(Boolean)
  } catch {
    const skip = new Set(['node_modules', '.git', '.gradle', '.mas-data'])
    const walk = (dir, acc = []) => {
      for (const name of readdirSync(dir)) {
        if (skip.has(name)) continue
        const full = join(dir, name)
        if (statSync(full).isDirectory()) walk(full, acc)
        else acc.push(relative(root, full).replace(/\\/g, '/'))
      }
      return acc
    }
    return walk(root)
  }
}

const problems = []
const files = trackedFiles()
for (const file of files) {
  let size
  try {
    size = statSync(join(root, file)).size
  } catch {
    continue // file deleted but still indexed
  }
  if (/\.jar$/i.test(file) && !JAR_ALLOWED.test(file)) problems.push(`${file} : .jar file refused (only the Gradle wrapper is allowed)`)
  if (IMAGE.test(file) && !IMAGE_ALLOWED.some((re) => re.test(file))) problems.push(`${file} : image outside the allowed folders (never a game image or a generated render in Git)`)
  if (size > MAX_BYTES && !BIG_ALLOWED.some((re) => re.test(file))) problems.push(`${file} : ${(size / MAX_BYTES).toFixed(1)} MB, above the 1 MB limit`)
  // The sources of the synthetic test fixtures (made by us) may imitate the layout of a jar;
  // the jars themselves are assembled at test time, never versioned.
  const synthetic = file.startsWith('tests/fixtures/synthetic/')
  for (const [re, label] of FORBIDDEN_NAME) {
    if (re.test(file) && !(synthetic && label === 'game file')) problems.push(`${file} : ${label}, not allowed in the repository`)
  }
  if (TEXT.test(file) && size <= MAX_BYTES) {
    const text = readFileSync(join(root, file), 'utf8')
    for (const [re, label] of SECRET) if (re.test(text)) problems.push(`${file} : contains what looks like a secret (${label})`)
  }
}

// A Gradle wrapper script must be executable in the index, or spawning it fails with EACCES on Linux CI.
try {
  const staged = execFileSync('git', ['ls-files', '-s', '-z'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  for (const entry of staged.split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t')
    const mode = entry.slice(0, entry.indexOf(' '))
    const path = entry.slice(tab + 1)
    if (/(^|\/)gradlew$/.test(path) && mode !== '100755') problems.push(`${path} : gradlew must be mode 100755 in the index (found ${mode}); fix with: git update-index --chmod=+x ${path}`)
  }
} catch {
  // not a Git checkout: no index to inspect
}

if (problems.length) {
  console.error(`Repository hygiene: ${problems.length} problem(s)\n`)
  for (const p of problems) console.error(`  - ${p}`)
  process.exit(1)
}
console.log(`Repository hygiene: ${files.length} files inspected, no game file, no image outside the allow-list, no secret.`)

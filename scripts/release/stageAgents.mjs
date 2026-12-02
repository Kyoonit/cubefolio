// Stages the capture agents for the installer (wave 10, lot D): agents/dist/agents.json and exactly
// the jars it lists, each checked against its SHA-256 and size, into a clean folder that
// electron-builder copies to resources/agents/. agents/dist/ also keeps older jars from earlier
// builds: they are never staged. Our own code only: no Minecraft file, no loader (I-4).
// Run: node scripts/release/stageAgents.mjs [--from agents/dist] [--to .mas-data/release/agents]
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DEFAULT_FROM = path.join(repository, 'agents', 'dist')
export const DEFAULT_TO = path.join(repository, '.mas-data', 'release', 'agents')

/** The jars an agents.json lists: [{ file, sha256, size }]. Throws on an unusable manifest. */
export function listedJars(manifestText) {
  const manifest = JSON.parse(manifestText)
  if (manifest === null || typeof manifest !== 'object' || !Array.isArray(manifest.agents)) {
    throw new Error('agents.json has no "agents" list')
  }
  return manifest.agents.map((agent, index) => {
    const jar = agent?.jar
    if (typeof jar?.file !== 'string' || typeof jar.sha256 !== 'string') {
      throw new Error(`agents.json: agent #${index} has no jar.file / jar.sha256`)
    }
    if (jar.file !== path.basename(jar.file) || !jar.file.endsWith('.jar')) {
      throw new Error(`agents.json: "${jar.file}" is not a plain .jar file name`)
    }
    return { file: jar.file, sha256: jar.sha256, size: typeof jar.size === 'number' ? jar.size : null }
  })
}

export function sha256Of(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/** Copies agents.json and its listed jars from `from` to a new `to`; returns what was staged. */
export function stageAgents(from = DEFAULT_FROM, to = DEFAULT_TO) {
  const manifestText = readFileSync(path.join(from, 'agents.json'), 'utf8')
  const jars = listedJars(manifestText)
  rmSync(to, { recursive: true, force: true })
  mkdirSync(to, { recursive: true })
  for (const jar of jars) {
    const bytes = readFileSync(path.join(from, jar.file))
    if (sha256Of(bytes) !== jar.sha256)
      throw new Error(`${jar.file}: SHA-256 differs from agents.json (rebuild the agents)`)
    if (jar.size !== null && bytes.length !== jar.size)
      throw new Error(`${jar.file}: ${bytes.length} bytes, agents.json says ${jar.size}`)
    copyFileSync(path.join(from, jar.file), path.join(to, jar.file))
  }
  copyFileSync(path.join(from, 'agents.json'), path.join(to, 'agents.json'))
  return { to, jars }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => {
    const at = process.argv.indexOf(name)
    return at === -1 ? fallback : path.resolve(process.argv[at + 1] ?? '')
  }
  const { to, jars } = stageAgents(arg('--from', DEFAULT_FROM), arg('--to', DEFAULT_TO))
  console.log(`staged agents.json and ${jars.length} jars into ${to}`)
}

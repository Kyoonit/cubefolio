// The render revision of an agent (D-56) is written once, in its gradle.properties. The Ornithe
// adapters also spell it in Java (`RENDER_REVISION`, reported to the engine): both must agree, or the
// engine refuses every session of that agent as `agent-mismatch` (wave U5: legacy-1.9-1.12 went to 2
// in gradle.properties while its Java still said 1).
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ADAPTERS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'agents', 'adapters')

function javaFilesUnder(folder: string): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.java'))
    .map((entry) => path.join(entry.parentPath, entry.name))
}

/** Every `RENDER_REVISION = <n>;` of a Java source, a long literal (`2L`) included. */
function javaRevisions(source: string): string[] {
  return [...source.matchAll(/\bRENDER_REVISION\s*=\s*(\d+)[lL]?\s*;/g)].map((match) => match[1] as string)
}

const adapters = readdirSync(ADAPTERS).filter((name) => existsSync(path.join(ADAPTERS, name, 'gradle.properties')))

describe('the Java render revision', () => {
  it('is read from an int or a long literal', () => {
    expect(javaRevisions('static final long RENDER_REVISION = 2;')).toEqual(['2'])
    expect(javaRevisions('static final long RENDER_REVISION = 2L;')).toEqual(['2'])
    expect(javaRevisions('static final long RENDER_REVISION = 3l ;')).toEqual(['3'])
  })
})

describe('the render revision of each adapter', () => {
  it.each(adapters)('is the same in the Java of %s as in its gradle.properties', (adapter) => {
    const properties = readFileSync(path.join(ADAPTERS, adapter, 'gradle.properties'), 'utf8')
    const declared = /^render_revision=(\d+)\s*$/m.exec(properties)?.[1]
    expect(declared, 'render_revision in gradle.properties').toBeDefined()
    for (const file of javaFilesUnder(path.join(ADAPTERS, adapter, 'src'))) {
      for (const revision of javaRevisions(readFileSync(file, 'utf8'))) {
        expect(revision, path.relative(ADAPTERS, file)).toBe(declared)
      }
    }
  })
})

// `node scripts/build-agents.mjs --try <version>` (wave U4): the variants tried and what a Gradle
// run says. A run that fails before javac is never read as "needs adaptation".
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readTry, variantsOf } from '../agentTry.mjs'

const ADAPTERS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'agents', 'adapters')

const REFUSED = `
> Task :compileJava FAILED
C:\\repo\\agents\\adapters\\fabric-26\\src\\main\\java\\X.java:12: error: cannot find symbol
        GpuCalls.render(pass);
                ^
1 error

* What went wrong:
Execution failed for task ':compileJava'.
> Compilation failed; see the compiler error output for details.
`

const UNRESOLVED = `
* What went wrong:
A problem occurred configuring root project 'mas-agent-fabric-26'.
> Failed to setup Minecraft, java.lang.RuntimeException: Failed to find minecraft version: 26.9

* Try:
> Run with --stacktrace
`

describe('variantsOf', () => {
  it('keeps the mc folders, newest first', () => {
    expect(variantsOf(['main', 'mc263', 'mc262', 'mc264', 'test'])).toEqual(['mc264', 'mc263', 'mc262'])
  })

  it('puts a variant that starts at a snapshot before the latest form of its series', () => {
    expect(variantsOf(['mc263', 'mc264s2', 'mc264', 'mc264x', 'mc264s10', 'mc1000'])).toEqual([
      'mc1000',
      'mc264',
      'mc264s10',
      'mc264s2',
      'mc263',
    ])
  })

  // The order is numeric, so it is the order of the versions only when every variant of an adapter
  // spells its version with the same number of digits (mc1150, mc1152, mc1160: not mc115, mc1152).
  it.each(readdirSync(ADAPTERS).filter((name) => existsSync(path.join(ADAPTERS, name, 'src'))))(
    'finds the variants of %s spelled with the same number of digits',
    (adapter) => {
      const lengths = new Map<number, string[]>()
      for (const name of variantsOf(readdirSync(path.join(ADAPTERS, adapter, 'src')))) {
        const digits = /^mc([0-9]+)/.exec(name)?.[1]?.length ?? 0
        lengths.set(digits, [...(lengths.get(digits) ?? []), name])
      }
      expect(lengths.size, JSON.stringify(Object.fromEntries(lengths))).toBeLessThanOrEqual(1)
    },
  )
})

describe('readTry', () => {
  it('reads a success', () => {
    expect(readTry(0, 'BUILD SUCCESSFUL')).toEqual({ outcome: 'compiles', lines: [] })
  })

  it('reads a compiler refusal and keeps its first errors', () => {
    const read = readTry(1, REFUSED)
    expect(read.outcome).toBe('needs-adaptation')
    expect(read.lines[0]).toContain('X.java:12: error: cannot find symbol')
    expect(read.lines).toContain('1 error')
  })

  it('reads a failure before compiling as not tried', () => {
    const read = readTry(1, UNRESOLVED)
    expect(read.outcome).toBe('not-tried')
    expect(read.lines.join('\n')).toContain('Failed to find minecraft version')
  })
})

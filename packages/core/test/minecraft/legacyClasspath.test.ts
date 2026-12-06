// Wave U5B: Minecraft 1.5.2's version file puts Mojang's ASM 4.1 (`org.ow2.asm:asm-all`, for
// launchwrapper) on the classpath, and Ornithe's loader profile brings ASM 9 (`org.ow2.asm:asm` and the
// other asm-* jars). Fabric Loader refuses to start with both (trial smoke-20261204-223958-0d42:
// "duplicate ASM classes found on classpath"). The launch leaves the all-in-one jar out when the
// profile has the split one; any other list of libraries (1.8 and later) is unchanged.
import { describe, expect, it } from 'vitest'
import { classpathLibraries } from '../../src/minecraft/legacyClasspath.ts'

interface Library {
  readonly name: string
  readonly groupId: string
  readonly artifactId: string
  readonly isNative: boolean
}

/** Libraries shaped as xmcl resolves them (`group:artifact:version`). */
function libraries(...names: string[]): Library[] {
  return names.map((name) => native(name, false))
}

function native(name: string, isNative = true): Library {
  const [groupId = '', artifactId = ''] = name.split(':')
  return { name, groupId, artifactId, isNative }
}

const names = (list: readonly Library[]): string[] => list.map((library) => library.name)

describe('classpathLibraries', () => {
  it('leaves Mojang ASM 4.1 out when the Ornithe loader profile brings ASM 9 (1.5.2)', () => {
    const merged = libraries(
      'net.minecraft:launchwrapper:1.5',
      'net.sf.jopt-simple:jopt-simple:4.5',
      'org.ow2.asm:asm-all:4.1',
      'org.lwjgl.lwjgl:lwjgl:2.9.0',
      'org.ow2.asm:asm:9.10.1',
      'org.ow2.asm:asm-tree:9.10.1',
      'net.fabricmc:fabric-loader:0.20.1',
    )
    expect(names(classpathLibraries(merged))).toEqual([
      'net.minecraft:launchwrapper:1.5',
      'net.sf.jopt-simple:jopt-simple:4.5',
      'org.lwjgl.lwjgl:lwjgl:2.9.0',
      'org.ow2.asm:asm:9.10.1',
      'org.ow2.asm:asm-tree:9.10.1',
      'net.fabricmc:fabric-loader:0.20.1',
    ])
  })

  it('keeps ASM 4.1 when nothing replaces it (a vanilla profile launched by launchwrapper)', () => {
    const vanilla = libraries(
      'net.minecraft:launchwrapper:1.5',
      'org.ow2.asm:asm-all:4.1',
      'org.lwjgl.lwjgl:lwjgl:2.9.0',
    )
    expect(names(classpathLibraries(vanilla))).toEqual(names(vanilla))
  })

  it('returns the libraries of a profile without asm-all as they are (1.8 and later)', () => {
    const modern = libraries(
      'com.mojang:netty:1.8.8',
      'org.lwjgl.lwjgl:lwjgl:2.9.4-nightly-20150209',
      'org.ow2.asm:asm:9.10.1',
      'org.ow2.asm:asm-commons:9.10.1',
      'net.fabricmc:fabric-loader:0.20.1',
    )
    const kept = classpathLibraries(modern)
    expect(kept).toHaveLength(modern.length)
    kept.forEach((library, index) => expect(library).toBe(modern[index]))
  })

  it('never touches natives', () => {
    const merged = [
      ...libraries('org.ow2.asm:asm-all:4.1', 'org.ow2.asm:asm:9.10.1'),
      native('org.lwjgl.lwjgl:lwjgl-platform:2.9.0'),
    ]
    expect(names(classpathLibraries(merged))).toEqual([
      'org.ow2.asm:asm:9.10.1',
      'org.lwjgl.lwjgl:lwjgl-platform:2.9.0',
    ])
  })

  it('does not count a natives jar as the replacement', () => {
    const merged = [...libraries('org.ow2.asm:asm-all:4.1'), native('org.ow2.asm:asm:9.10.1')]
    expect(names(classpathLibraries(merged))).toEqual(names(merged))
  })
})

// The libraries a launch puts on the classpath (wave U5B). xmcl merges the libraries of a loader profile
// with those of the Minecraft version it inherits from, keyed by group and artifact: two artifacts that
// hold the same classes under different names both stay. That happens before 1.8 only: Mojang's version
// files of that era bring ASM 4.1 as one `org.ow2.asm:asm-all` jar (for launchwrapper), Ornithe's loader
// profile brings ASM 9 as `org.ow2.asm:asm` and its companions, and Fabric Loader refuses to start with
// both ("duplicate ASM classes found on classpath", trial smoke-20261204-223958-0d42 on 1.5.2). Ornithe's
// own launcher files make the same replacement. A list without a replaced artifact (every version from
// 1.8 on, and a vanilla profile) is returned as it is.
// The rule reads only group, artifact and the natives flag, so it needs no import of xmcl (D-05).

/** What the rule reads of a library: the fields of xmcl's ResolvedLibrary it needs. */
export interface ClasspathLibrary {
  readonly groupId: string
  readonly artifactId: string
  readonly isNative: boolean
}

/** Artifacts (`group:artifact`) that another artifact of the same launch replaces when both are present. */
const REPLACED_BY: ReadonlyArray<{ readonly replaced: string; readonly by: string }> = [
  { replaced: 'org.ow2.asm:asm-all', by: 'org.ow2.asm:asm' },
]

const artifactOf = (library: ClasspathLibrary): string => `${library.groupId}:${library.artifactId}`

/** The libraries of a resolved launch profile without those another of its libraries replaces; natives untouched. */
export function classpathLibraries<T extends ClasspathLibrary>(libraries: readonly T[]): T[] {
  const present = new Set(libraries.filter((library) => !library.isNative).map(artifactOf))
  const dropped = new Set(REPLACED_BY.filter((rule) => present.has(rule.by)).map((rule) => rule.replaced))
  if (dropped.size === 0) return [...libraries]
  return libraries.filter((library) => library.isNative || !dropped.has(artifactOf(library)))
}

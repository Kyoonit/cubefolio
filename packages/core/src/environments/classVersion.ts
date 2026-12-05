// The Java release a mod's classes need (wave U6B, D-221): the highest class file major version of the
// classes of a jar and of its nested jars, checked against the Java runtime of a version before any
// launch (modChecks.ts, `class-version`). A class file starts with the magic 0xCAFEBABE, then its minor
// and major versions, two bytes each, big-endian (JVM specification, 4.1); the JVM refuses to load a
// class whose major is above its own (UnsupportedClassVersionError), which stops the game at launch.
import { type ClassVersion, javaOfClassMajor } from '@mas/contracts'

const MAGIC = 0xcafebabe
/** The first major the contract keeps (Java 1.0 and 1.1). */
const MIN_CLASS_MAJOR = 45
/** The contract's ceiling: a higher major (no JVM reads it) is kept as this one, still refused everywhere. */
const MAX_CLASS_MAJOR = 255

/** The major version of a class file (52 for Java 8), or null when the bytes do not start like one. */
export function classFileMajor(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 8) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, 8)
  if (view.getUint32(0) !== MAGIC) return null
  return view.getUint16(6)
}

/** The path inside the innermost jar: `a.jar!/x/Y.class` gives `x/Y.class`. */
const innerPath = (name: string) => name.slice(name.lastIndexOf('!/') + 1).replace(/^\//, '')

/**
 * Classes the JVM never needs to load to run the mod on an older Java:
 * - `module-info.class` describes a module; on the class path (where Fabric Loader puts mods) it is
 *   never loaded as a class, and on Java 8 it is ignored altogether;
 * - `META-INF/versions/<n>/…`: a multi-release jar's classes for Java <n> and later (JEP 238), chosen
 *   only by a runtime of release <n> or later; an older runtime reads the classes at the root.
 */
function isLoadedByEveryRuntime(name: string): boolean {
  const inner = innerPath(name)
  if (!inner.endsWith('.class')) return false
  if (inner === 'module-info.class' || inner.endsWith('/module-info.class')) return false
  return !inner.startsWith('META-INF/versions/')
}

/**
 * The highest class version among the entries (each a class's path, `a.jar!/x/Y.class` inside a nested
 * jar, and its major from classFileMajor), or null when none counts. Ties: the first path in code-unit
 * order, so that the same jar always names the same class. A major below 45 is not a class file the
 * JVM reads and is skipped; one above 255 is kept as 255.
 */
export function highestClassVersion(
  entries: Iterable<{ readonly name: string; readonly major: number | null }>,
): ClassVersion | null {
  let best: { major: number; file: string } | null = null
  for (const { name, major } of entries) {
    if (major === null || major < MIN_CLASS_MAJOR || !isLoadedByEveryRuntime(name)) continue
    const kept = Math.min(major, MAX_CLASS_MAJOR)
    if (best === null || kept > best.major || (kept === best.major && name < best.file))
      best = { major: kept, file: name }
  }
  if (best === null) return null
  return { classMajor: best.major, java: javaOfClassMajor(best.major), file: best.file }
}

// Text a mod jar gives (its name, description, version, predicates, file and nested jar names) is
// untrusted, and the user reads it in the warning before a mod's first launch (D-225), the checks, the
// diagnostics and the command line (U6B review P3). A bidirectional control (U+202E RIGHT-TO-LEFT
// OVERRIDE…) or an invisible character could make a name read as another one there: names and
// descriptions lose them when the record is written (stripInvisible); a value kept as the jar gives it,
// because Fabric Loader reads it so (a version, a predicate), shows them escaped (showInvisible).

/**
 * Bidirectional controls (ALM, LRM, RLM, LRE…RLO, LRI…PDI), zero-width characters and other invisible
 * format characters (ZWSP, ZWNJ, ZWJ, WJ, invisible operators, BOM), the line and paragraph separators.
 */
const INVISIBLE = /[\u061C\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu
/** C0 and C1 control characters, DEL: matched on purpose, hence the two lint exceptions. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/gu
// eslint-disable-next-line no-control-regex
const EITHER = /[\u0000-\u001f\u007f-\u009f\u061C\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu

/**
 * A name or a description as kept: invisible and bidirectional characters removed, the other control
 * characters (but those `keep` lists, such as a line break) replaced by a space.
 */
export function stripInvisible(text: string, keep: readonly string[] = []): string {
  return text.replace(INVISIBLE, '').replace(CONTROL, (character) => (keep.includes(character) ? character : ' '))
}

/** A value shown as the jar gives it, each invisible, bidirectional or control character written `<U+202E>`. */
export function showInvisible(text: string): string {
  return text.replace(
    EITHER,
    (character) => `<U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}>`,
  )
}

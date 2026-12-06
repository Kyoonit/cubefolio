// A message of the engine shown as it is (why an agent cannot be used, why a version could not be
// compared). It may carry paths, URLs, identifiers and fingerprints: paths break at their
// separators (BreakableText), and a long run of hexadecimal digits is code, which may break
// anywhere. A word of the sentence never splits (docs/UI_DESIGN.md).
import { BreakableText } from '../../components/BreakableText.tsx'
import './versions.css'

/** Captured, so that `split` keeps the fingerprints, at the odd places of the result. */
const FINGERPRINT = /([0-9a-f]{32,})/i

export function EngineText({ text }: { readonly text: string }) {
  return (
    <>
      {text.split(FINGERPRINT).map((piece, index) =>
        index % 2 === 1 ? (
          <code key={index} className="mas-versions-fingerprint">
            {piece}
          </code>
        ) : (
          <BreakableText key={index} text={piece} />
        ),
      )}
    </>
  )
}

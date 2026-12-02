// Numbers, dates and durations as the language of the window writes them (wave 07: "numbers and
// dates formatted by the language"). Pure: the language is given, never read from the window, so the
// screens and the tests agree.

/** 4812 → "4,812" (en) or "4 812" (fr). */
export function formatNumber(language: string, value: number): string {
  return new Intl.NumberFormat(language).format(value)
}

/** 0.62 → "62%" (en) or "62 %" (fr). */
export function formatPercent(language: string, ratio: number): string {
  return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(ratio)
}

/** An ISO date as a day ("26 Nov 2026"), or a day and a time ("26 Nov 2026, 14:02"). */
export function formatDate(language: string, iso: string, withTime = false): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat(language, {
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' } : {}),
  }).format(date)
}

/**
 * A duration in the largest units that matter, at most two of them: "41 min", "3 min 12 s",
 * "1 hr 5 min" (the words are the language's own, from Intl).
 */
export function formatDuration(language: string, milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.round(milliseconds / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const unit = (value: number, name: 'hour' | 'minute' | 'second'): string =>
    new Intl.NumberFormat(language, { style: 'unit', unit: name, unitDisplay: 'short' }).format(value)
  if (hours > 0) return minutes > 0 ? `${unit(hours, 'hour')} ${unit(minutes, 'minute')}` : unit(hours, 'hour')
  if (minutes > 0)
    return seconds > 0 ? `${unit(minutes, 'minute')} ${unit(seconds, 'second')}` : unit(minutes, 'minute')
  return unit(seconds, 'second')
}

/** Time between two ISO dates, in milliseconds (0 when either cannot be read or they are reversed). */
export function elapsedBetween(fromIso: string, toIso: string): number {
  const elapsed = Date.parse(toIso) - Date.parse(fromIso)
  return Number.isFinite(elapsed) && elapsed > 0 ? elapsed : 0
}

/** ["a", "b", "c"] → "a, b and c" (en) or "a, b et c" (fr). */
export function formatList(language: string, items: readonly string[]): string {
  return new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(items)
}

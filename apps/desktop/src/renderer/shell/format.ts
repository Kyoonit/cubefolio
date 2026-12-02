// Numbers, sizes and dates in the language shown, English (D-134), by Intl: no unit or date pattern
// is written in the code, so "812 MB" needs no translation key.

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const

export function formatNumber(value: number, language: string): string {
  return new Intl.NumberFormat(language).format(value)
}

/** A size in bytes, in decimal units (1 MB = 1 000 000 bytes), one decimal below 10. */
export function formatBytes(bytes: number, language: string): string {
  let value = Math.max(0, bytes)
  let index = 0
  while (value >= 1000 && index < BYTE_UNITS.length - 1) {
    value /= 1000
    index += 1
  }
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: BYTE_UNITS[index] ?? 'byte',
    unitDisplay: 'short',
    maximumFractionDigits: index > 0 && value < 10 ? 1 : 0,
  }).format(value)
}

/** A share from 0 to 1, as a whole percentage. */
export function formatPercent(ratio: number, language: string): string {
  const clamped = Math.min(1, Math.max(0, ratio))
  return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(clamped)
}

/** Date and time, as the language writes them ("28 Nov 2026, 14:02"). */
export function formatDateTime(iso: string, language: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

/** The time of day alone ("14:02"). */
export function formatTime(iso: string, language: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(date)
}

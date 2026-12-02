// The words of the missing-library screen (wave 07, section 6.6), without React: a folder on a
// drive or a network share that is not connected says so; any other folder that cannot be found
// is said to be missing. Nothing is ever created elsewhere in its place.

/** The drive (`E:`) or the network share (`\\server\share`) a Windows path lives on, if any. */
export function driveOf(path: string): string | null {
  const drive = /^([A-Za-z]:)(?:[\\/]|$)/.exec(path)
  if (drive?.[1] !== undefined) return drive[1].toUpperCase()
  const share = /^(\\\\[^\\/]+[\\/][^\\/]+)/.exec(path)
  return share?.[1] ?? null
}

/** The description key (libraryMissing namespace) and its values. */
export function missingDescription(path: string): {
  readonly key: string
  readonly values: Readonly<Record<string, string>>
} {
  const drive = driveOf(path)
  return drive === null
    ? { key: 'description.folder', values: { path } }
    : { key: 'description.drive', values: { path, drive } }
}

// Choosing another library folder (first run, missing folder, Settings): the system dialog, then a
// confirmation that says what changes and what is not moved, then `library.setFolder` with
// `confirm: true`. Pure helpers here; the hook and the dialog are in FolderChange.tsx (useFolderChange).

/** Windows paths compare without case and without a trailing separator. */
export function isSameFolder(a: string, b: string): boolean {
  const normal = (path: string): string =>
    path
      .trim()
      .replace(/[\\/]+$/, '')
      .replaceAll('/', '\\')
      .toLowerCase()
  return normal(a) === normal(b)
}

/** What follows the system dialog: nothing (cancelled), a new read (same folder), or the confirmation. */
export function afterChoosing(current: string | null, chosen: string | null): 'nothing' | 'reload' | 'confirm' {
  if (chosen === null) return 'nothing'
  if (current !== null && isSameFolder(current, chosen)) return 'reload'
  return 'confirm'
}

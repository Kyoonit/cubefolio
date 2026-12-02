/** Joins the class names that are set: `classNames('a', cond && 'b', undefined)` → 'a b'. */
export function classNames(...names: readonly (string | false | null | undefined)[]): string {
  return names.filter((name): name is string => typeof name === 'string' && name.length > 0).join(' ')
}

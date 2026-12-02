// File names of rendered images (docs/ASSET_FORMAT.md, A.2). The render session already names its
// files this way so that the export (wave 06) has nothing to rename. Two elements that would get
// the same path are an explicit error: never a silent rename.
import type { CameraPreset, RenderType } from './agentProtocol.ts'

/**
 * The one definition of the names Windows reserves for devices (audit of wave 11, AUD-C-04): `con`,
 * `prn`, `aux`, `nul`, `com0-9` and `lpt0-9` (also with the superscript digits), `conin$` and
 * `conout$`, whatever the case, alone or followed by a dot or a space and anything (`nul.png`,
 * `aux .txt`: Windows strips the trailing dots and spaces and the extension).
 */
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)([ .].*)?$/i

/** True when a file or folder name (one path segment) is a Windows device name. */
export function isWindowsDeviceName(name: string): boolean {
  return WINDOWS_DEVICE_NAME.test(name)
}

/**
 * `<name>[__<variant>][@<camera>].png` for an identifier, its variant key and its camera: the
 * identifier's path with `/` turned into `.`; `@<camera>` only for a camera other than `default`
 * (entity portraits); a namespace other than `minecraft` becomes a sub-folder; a Windows reserved
 * name gets a final `_`. Returns a relative path with `/` separators.
 */
export function assetFileName(id: string, variant: string | null, camera: CameraPreset = 'default'): string {
  const colon = id.indexOf(':')
  if (colon <= 0 || colon === id.length - 1) throw new RangeError(`not a namespaced identifier: ${id}`)
  const namespace = id.slice(0, colon)
  let name = id.slice(colon + 1).replaceAll('/', '.')
  if (variant !== null) name += `__${variant}`
  const head = /^[^.@]*/.exec(name)?.[0] ?? name
  if (isWindowsDeviceName(head)) name = `${head}_${name.slice(head.length)}`
  if (camera !== 'default') name += `@${camera}`
  const file = `${name.toLowerCase()}.png`
  return namespace === 'minecraft' ? file : `${namespace.toLowerCase()}/${file}`
}

/** Folder of the session's images: `images/<render>/`. */
export const SESSION_IMAGES_DIR = 'images'

/** Path of a rendered image inside the session folder. */
export function sessionImagePath(
  render: RenderType,
  id: string,
  variant: string | null,
  camera: CameraPreset = 'default',
): string {
  return `${SESSION_IMAGES_DIR}/${render}/${assetFileName(id, variant, camera)}`
}

/**
 * `<render>:<id>#<variant>[@<camera>]` (empty after `#` without a variant; `@<camera>` only for a
 * camera other than `default`): the one key of a render target, used by the jobs of a session, the
 * witnesses of the expectations and the references.
 */
export function targetKey(
  render: RenderType,
  id: string,
  variant: string | null,
  camera: CameraPreset = 'default',
): string {
  return `${render}:${id}#${variant ?? ''}${camera === 'default' ? '' : `@${camera}`}`
}

export interface NamedTarget {
  readonly render: RenderType
  readonly id: string
  readonly variant: string | null
  /** `default` when absent. */
  readonly camera?: CameraPreset
}

export interface NameCollision {
  /** The shared path, lower-cased. */
  readonly file: string
  /** `<render>:<id>#<variant>` of every element that gets it, sorted. */
  readonly keys: readonly string[]
}

/** Paths shared by two elements or more; paths that differ only by case collide too. */
export function findNameCollisions(targets: Iterable<NamedTarget>): NameCollision[] {
  const byFile = new Map<string, string[]>()
  for (const target of targets) {
    const file = sessionImagePath(target.render, target.id, target.variant, target.camera).toLowerCase()
    const key = targetKey(target.render, target.id, target.variant, target.camera)
    const keys = byFile.get(file)
    if (keys === undefined) byFile.set(file, [key])
    else keys.push(key)
  }
  return [...byFile]
    .filter(([, keys]) => keys.length > 1)
    .map(([file, keys]) => ({ file, keys: [...keys].sort() }))
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
}

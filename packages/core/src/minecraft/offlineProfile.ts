// Offline player profile (D-06): no account, a fixed name and the UUID Minecraft itself derives
// for an offline player.
import { createHash } from 'node:crypto'

export interface OfflinePlayer {
  readonly name: string
  readonly uuid: string
}

/** Name of the studio player. */
export const DEFAULT_PLAYER_NAME = 'MAS'

/**
 * The UUID of an offline player: the version 3 (MD5) UUID of the UTF-8 bytes of
 * "OfflinePlayer:<name>", as `UUID.nameUUIDFromBytes` computes it in Minecraft.
 */
export function offlinePlayer(name: string = DEFAULT_PLAYER_NAME): OfflinePlayer {
  if (name === '') throw new Error('the offline player name must not be empty')
  const bytes = createHash('md5').update(`OfflinePlayer:${name}`, 'utf8').digest()
  bytes[6] = (bytes[6]! & 0x0f) | 0x30
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  return { name, uuid }
}

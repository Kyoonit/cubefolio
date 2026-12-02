// The product name and what goes with it, in one place (D-14: the name is Cubefolio and changes
// here only). Shared by the main process and the window; the window never hard-codes the name.
import type { ExternalLink } from '@mas/contracts/ipc'

export const PRODUCT = {
  /** Display name. Not translated: the same in every language. */
  name: 'Cubefolio',
  /** Windows application id (taskbar grouping, notifications, single instance). */
  appUserModelId: 'io.github.kyoonit.cubefolio',
  /**
   * File names of the installer and its update files, without spaces (GitHub renames spaces in
   * release assets): <artifactName>-Setup-<version>.exe. Follows the name (D-14).
   */
  artifactName: 'Cubefolio',
  /**
   * The public repository that holds both the source code and the GitHub Releases, read by the
   * installed application without a token (D-133).
   */
  releases: { owner: 'Kyoonit', repo: 'cubefolio' },
} as const

/**
 * The only addresses the window may open in the system browser (wave 07, section 6.2: external
 * links are checked before they are opened). The window names a link, never a URL.
 */
export const EXTERNAL_LINK_URLS: Readonly<Record<ExternalLink, string>> = {
  'minecraft-eula': 'https://www.minecraft.net/en-us/eula',
  'minecraft-usage-guidelines': 'https://www.minecraft.net/en-us/usage-guidelines',
}

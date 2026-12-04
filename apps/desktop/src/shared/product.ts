// The product name and what goes with it, in one place (D-14: the name is Cubefolio and changes
// here only). Shared by the main process, the window and the release scripts; the window never
// hard-codes the name. `npm run check` refuses an apps/desktop/electron-builder.yml whose appId,
// productName, artifactName or publish repository disagrees with this file (wave U2).
import { releaseTag } from '@mas/contracts'
import type { ExternalLink } from '@mas/contracts/ipc'

/**
 * Optional mirror of the update feed (decision T-3 of the major update plan: none for now). When
 * set, an https address ending with `/` that serves, at its root, the same files as the latest
 * GitHub release: latest.yml, beta.yml, their Ed25519 signatures (.sig) and the installers with
 * their blockmaps. It is tried only when GitHub cannot be reached; the signature check makes a
 * mirror unable to offer anything the release key did not sign. Empty: no mirror.
 */
const UPDATE_MIRROR: string = ''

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
   * installed application without a token (D-133). The only place it is written (wave U2).
   */
  releases: { owner: 'Kyoonit', repo: 'cubefolio' },
  /** See UPDATE_MIRROR. */
  updateMirror: UPDATE_MIRROR,
} as const

const REPOSITORY_URL = `https://github.com/${PRODUCT.releases.owner}/${PRODUCT.releases.repo}`

/** A file of the GitHub release of a version (what electron-updater's github provider downloads). */
export function releaseAssetUrl(version: string, file: string): string {
  return `${REPOSITORY_URL}/releases/download/${releaseTag(version)}/${encodeURIComponent(file)}`
}

/** The GitHub page of the release of a version, or the list of releases when the version is null. */
export function releasePageUrl(version: string | null): string {
  return version === null
    ? `${REPOSITORY_URL}/releases`
    : `${REPOSITORY_URL}/releases/tag/${encodeURIComponent(releaseTag(version))}`
}

/**
 * The only addresses the window may open in the system browser (wave 07, section 6.2: external
 * links are checked before they are opened). The window names a link, never a URL.
 */
export const EXTERNAL_LINK_URLS: Readonly<Record<ExternalLink, string>> = {
  'minecraft-eula': 'https://www.minecraft.net/en-us/eula',
  'minecraft-usage-guidelines': 'https://www.minecraft.net/en-us/usage-guidelines',
}

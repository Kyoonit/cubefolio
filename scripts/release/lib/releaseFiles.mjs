// THE list of the files of a release (docs/RELEASE_GUIDE.md, section 3). Signing, verification and
// publication all read it from here, so none of them can drift: publication uploads these names
// and nothing else, never the whole build folder (which also holds the unpacked application).
import { copyFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { CHANNEL_FILES, channelOfVersion, SIGNATURE_SUFFIX } from '../../../packages/contracts/src/release.ts'
import { PRODUCT } from '../../../apps/desktop/src/shared/product.ts'
import { readUpdateYml, ReleaseError } from './common.mjs'

export const SUMS_FILE = 'SHA256SUMS.txt'
export const BUILD_INFO_FILE = 'build-info.json'
export const SBOM_FILE = 'sbom.cdx.json'

/**
 * The one update file electron-builder writes with the github publish provider, whatever the
 * version: a beta build gets a latest.yml too (app-builder-lib, computeChannelNames: on GitHub the
 * pre-release flag of the release is meant to tell the channels apart, so it writes one channel
 * file and ignores generateUpdatesFilesForAllChannels). Measured on the builds of wave 10.
 */
export const BUILDER_UPDATE_FILE = 'latest.yml'

export const installerName = (version) => `${PRODUCT.artifactName}-Setup-${version}.exe`

/**
 * The files of the release of `version`. A stable build serves both channels (a beta user must
 * be offered the next stable one: electron-updater reads beta.yml of the latest release), a beta
 * build only the beta channel. The channel files come from writeChannelFiles.
 *
 * `summed` is the list SHA256SUMS.txt covers (every file but itself); `all` adds SHA256SUMS.txt and
 * is what signing and verification check in the build folder. `published` is what the GitHub release
 * holds (D-136): the installer and the files the updater reads, nothing else. SHA256SUMS.txt,
 * build-info.json and the SBOM stay in the build folder as the maintainer's record of the build.
 */
export function releaseFiles(version) {
  const channel = channelOfVersion(version)
  if (channel === null) throw new ReleaseError(`"${version}" is not a release version (X.Y.Z or X.Y.Z-beta.N)`)
  const installer = installerName(version)
  const updateFiles = channel === 'stable' ? [CHANNEL_FILES.stable, CHANNEL_FILES.beta] : [CHANNEL_FILES.beta]
  const signatures = updateFiles.map((name) => `${name}${SIGNATURE_SUFFIX}`)
  const published = [installer, `${installer}.blockmap`, ...updateFiles, ...signatures]
  const summed = [...published, BUILD_INFO_FILE, SBOM_FILE]
  return {
    version,
    channel,
    installer,
    blockmap: `${installer}.blockmap`,
    updateFiles,
    signatures,
    published,
    summed,
    all: [...summed, SUMS_FILE],
  }
}

/**
 * Writes the channel files of the release of `version` in `dir` from the update file electron-builder
 * wrote (BUILDER_UPDATE_FILE): each one is a byte copy of it (same version, installer, SHA-512, date),
 * which is what electron-updater reads on that channel. It checks first that the file is for this
 * version and names this installer. For a beta, the latest.yml left in the folder is not a file of
 * the release: nothing signs, sums or publishes it. Returns the names written.
 */
export function writeChannelFiles(dir, version) {
  const files = releaseFiles(version)
  const source = join(dir, BUILDER_UPDATE_FILE)
  if (!existsSync(source)) {
    throw new ReleaseError(`${BUILDER_UPDATE_FILE} is missing in ${dir}: build the installer first (npm run dist)`)
  }
  const yml = readUpdateYml(source)
  if (yml.version !== version) {
    throw new ReleaseError(
      `${BUILDER_UPDATE_FILE} is for version ${yml.version}, not ${version}: build the installer again`,
    )
  }
  if (yml.path !== files.installer) {
    throw new ReleaseError(`${BUILDER_UPDATE_FILE} names ${yml.path}, expected ${files.installer}`)
  }
  const written = []
  for (const name of files.updateFiles) {
    if (name === BUILDER_UPDATE_FILE) continue
    copyFileSync(source, join(dir, name))
    written.push(name)
  }
  return written
}

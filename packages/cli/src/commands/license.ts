// Attestation of licence ownership (wave 02, prompt section 6.8): no command downloads or launches
// the game before the user attested owning Minecraft: Java Edition. The attestation lives in the
// shared settings.json, which the application reads too.
import { readSettings, updateSettings } from '@mas/core'
import { locations, type CommandContext } from './shared.ts'

export const ACCEPT_LICENSE_OPTION = 'accept-license-ownership'

/**
 * True when the attestation is recorded, or was just recorded because the user passed
 * --accept-license-ownership. Otherwise prints an explicit refusal and returns false.
 */
export async function ensureLicenseOwnership(ctx: CommandContext, command: string, accept: boolean): Promise<boolean> {
  const { settingsFile } = await locations(ctx.deps)
  const settings = await readSettings(settingsFile)
  if (settings.licenseOwnership !== undefined) return true
  if (!accept) {
    ctx.io.stderr(
      `mas ${command}: refused. Cubefolio downloads and launches Minecraft: Java Edition only for ` +
        `people who own it. If you own a licence, rerun with --${ACCEPT_LICENSE_OPTION}: the attestation is ` +
        `recorded once in ${settingsFile}, shared with the application.\n`,
    )
    return false
  }
  const acceptedAt = ctx.deps.now().toISOString()
  await updateSettings(settingsFile, (current) => ({ ...current, licenseOwnership: { acceptedAt, via: 'cli' } }))
  ctx.io.stderr(`Recorded in ${settingsFile}: you attest that you own Minecraft: Java Edition (${acceptedAt}).\n`)
  return true
}

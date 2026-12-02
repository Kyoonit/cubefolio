// Export profiles (docs/ASSET_FORMAT.md, C.1): the five built-in ones of @mas/contracts and the
// user's personal ones, kept in settings.json (`exports.profiles`). Personal names are unique and
// never a built-in name; a built-in profile is never changed nor deleted.
import {
  BUILT_IN_EXPORT_PROFILES,
  builtInExportProfile,
  type ExportProfile,
  type ExportProfileInput,
  ExportProfileSchema,
  type ExportProfilesListOutput,
  isBuiltInExportProfileName,
  MAX_PERSONAL_EXPORT_PROFILES,
  type Settings,
} from '@mas/contracts'
import { updateSettings } from '../platform/settings.ts'
import { ExportError, exportProblem } from './exportError.ts'

function compareNames(a: ExportProfile, b: ExportProfile): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

function personalProfiles(settings: Settings): readonly ExportProfile[] {
  return settings.exports?.profiles ?? []
}

/** The built-in profiles first, in the order of C.1, then the personal ones by name. */
export function listExportProfiles(settings: Settings): ExportProfilesListOutput['profiles'] {
  return [
    ...BUILT_IN_EXPORT_PROFILES.map((profile) => ({ builtIn: true, profile })),
    ...[...personalProfiles(settings)].sort(compareNames).map((profile) => ({ builtIn: false, profile })),
  ]
}

/** The profile of that name, built-in or personal, or null. */
export function findExportProfile(
  settings: Settings,
  name: string,
): { readonly builtIn: boolean; readonly profile: ExportProfile } | null {
  const builtIn = builtInExportProfile(name)
  if (builtIn !== undefined) return { builtIn: true, profile: builtIn }
  const personal = personalProfiles(settings).find((profile) => profile.name === name)
  return personal === undefined ? null : { builtIn: false, profile: personal }
}

function invalid(message: string): ExportError {
  return new ExportError(exportProblem('invalid-profile', message))
}

/** The profile validated, or an ExportError 'invalid-profile' that says each broken rule. */
function validProfile(input: ExportProfileInput): ExportProfile {
  const parsed = ExportProfileSchema.safeParse(input)
  if (!parsed.success) {
    const rules = parsed.error.issues.map((issue) =>
      issue.path.length === 0 ? issue.message : `${issue.path.map(String).join('.')}: ${issue.message}`,
    )
    throw invalid(`the profile is not valid: ${rules.join('; ')}`)
  }
  return parsed.data
}

function withProfiles(settings: Settings, profiles: readonly ExportProfile[]): Settings {
  return { ...settings, exports: { ...settings.exports, profiles: [...profiles] } }
}

/**
 * Saves a personal profile and returns the settings written. `replaces` null adds a profile (a
 * duplicate is a new profile with a new name); otherwise the personal profile of that name is
 * replaced, renamed when the names differ. ExportError 'invalid-profile' for an invalid profile, a
 * built-in name or a name already taken, or beyond MAX_PERSONAL_EXPORT_PROFILES; 'unknown-profile'
 * when `replaces` names no personal profile.
 */
export async function saveExportProfile(
  settingsFile: string,
  profile: ExportProfileInput,
  replaces: string | null,
): Promise<Settings> {
  const valid = validProfile(profile)
  if (isBuiltInExportProfileName(valid.name)) {
    throw invalid(`"${valid.name}" is the name of a built-in profile: choose another name`)
  }
  if (replaces !== null && isBuiltInExportProfileName(replaces)) {
    throw invalid(`"${replaces}" is a built-in profile: it cannot be changed, duplicate it instead`)
  }
  return updateSettings(settingsFile, (settings) => {
    const current = personalProfiles(settings)
    const taken = current.some((existing) => existing.name === valid.name && existing.name !== replaces)
    if (taken) throw invalid(`a personal profile is already named "${valid.name}"`)
    if (replaces === null) {
      if (current.length >= MAX_PERSONAL_EXPORT_PROFILES) {
        throw invalid(`at most ${String(MAX_PERSONAL_EXPORT_PROFILES)} personal profiles can be kept`)
      }
      return withProfiles(settings, [...current, valid])
    }
    const position = current.findIndex((existing) => existing.name === replaces)
    if (position < 0) {
      throw new ExportError(exportProblem('unknown-profile', `no personal profile is named "${replaces}"`))
    }
    return withProfiles(
      settings,
      current.map((existing, at) => (at === position ? valid : existing)),
    )
  })
}

/**
 * Deletes a personal profile and returns the settings written. ExportError 'invalid-profile' for a
 * built-in profile, 'unknown-profile' when no personal profile has that name.
 */
export async function deleteExportProfile(settingsFile: string, name: string): Promise<Settings> {
  if (isBuiltInExportProfileName(name)) throw invalid(`"${name}" is a built-in profile: it cannot be deleted`)
  return updateSettings(settingsFile, (settings) => {
    const current = personalProfiles(settings)
    if (!current.some((profile) => profile.name === name)) {
      throw new ExportError(exportProblem('unknown-profile', `no personal profile is named "${name}"`))
    }
    return withProfiles(
      settings,
      current.filter((profile) => profile.name !== name),
    )
  })
}

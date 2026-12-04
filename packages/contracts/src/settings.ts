// settings.json, shared by the command line and the application (docs/ARCHITECTURE.md, section 4).
import { z } from 'zod'
import { ProfileRenderSchema } from './collection.ts'
import { ExportProfileSchema, isBuiltInExportProfileName, MAX_PERSONAL_EXPORT_PROFILES } from './exportProfile.ts'
import { channelOfVersion, UPDATE_CHANNELS, type UpdateChannel } from './release.ts'

export const SETTINGS_FILE_NAME = 'settings.json'
export const SETTINGS_SCHEMA_VERSION = 1

/** Where the user attested that they own Minecraft: Java Edition (D-06). */
export const LICENSE_ATTESTATION_SOURCES = ['cli', 'desktop'] as const

export const LicenseOwnershipSchema = z.object({
  /** When the user attested owning a Minecraft: Java Edition licence. */
  acceptedAt: z.iso.datetime({ offset: true }),
  via: z.enum(LICENSE_ATTESTATION_SOURCES),
})
export type LicenseOwnership = z.infer<typeof LicenseOwnershipSchema>

/** Themes of the window (docs/UI_DESIGN.md, section 4): `system` follows Windows. */
export const UI_THEMES = ['system', 'dark', 'light'] as const
export type UiTheme = (typeof UI_THEMES)[number]

/** Thumbnail sizes of the explorer grid (wave 08). */
export const EXPLORER_THUMB_SIZES = ['small', 'medium', 'large'] as const
export type ExplorerThumbSize = (typeof EXPLORER_THUMB_SIZES)[number]

/** Memory given to a game session, in MiB (minecraft/types.ts, memoryMb). */
export const GAME_MEMORY_MB = { min: 1024, max: 16384, default: 2048 } as const

/** Preferences of the window (wave 07). The command line ignores them. */
export const DesktopPreferencesSchema = z.looseObject({
  theme: z.enum(UI_THEMES).optional(),
  // `language` (D-18, removed by D-134: the window is English only) may still be in an older file:
  // the loose object keeps it as an unknown field and nothing reads it.
  /** Set when the first-run wizard ends (attestation, library folder). */
  firstRunCompletedAt: z.iso.datetime({ offset: true }).optional(),
  /** Size of the explorer's thumbnails (wave 08). */
  explorerThumbSize: z.enum(EXPLORER_THUMB_SIZES).optional(),
  /** Show snapshot and pre-release versions in the Versions screen (wave 08); off by default. */
  showSnapshots: z.boolean().optional(),
})
export type DesktopPreferences = z.infer<typeof DesktopPreferencesSchema>

/** How the game sessions run (wave 07, Settings). */
export const GameSettingsSchema = z.looseObject({
  memoryMb: z.int().min(GAME_MEMORY_MB.min).max(GAME_MEMORY_MB.max).optional(),
})
export type GameSettings = z.infer<typeof GameSettingsSchema>

/**
 * Export settings (wave 09): the user's personal profiles, created, changed, duplicated and deleted
 * in Settings. Names are unique and never one of the built-in profiles.
 */
export const ExportSettingsSchema = z
  .looseObject({
    profiles: z.array(ExportProfileSchema).max(MAX_PERSONAL_EXPORT_PROFILES).optional(),
  })
  .superRefine((settings, ctx) => {
    const names = new Set<string>()
    for (const profile of settings.profiles ?? []) {
      if (isBuiltInExportProfileName(profile.name)) {
        ctx.addIssue({ code: 'custom', message: `a personal profile cannot be named ${profile.name}` })
      }
      if (names.has(profile.name)) ctx.addIssue({ code: 'custom', message: `profile listed twice: ${profile.name}` })
      names.add(profile.name)
    }
  })
export type ExportSettings = z.infer<typeof ExportSettingsSchema>

/**
 * Updates of the application (wave 10): automatic check (on by default), automatic download (off by
 * default) and channel (by default the one of the installed version: see defaultUpdateChannel). Read
 * by the main process through settings.get.
 */
export const UpdateSettingsSchema = z.looseObject({
  autoCheck: z.boolean().optional(),
  autoDownload: z.boolean().optional(),
  channel: z.enum(UPDATE_CHANNELS).optional(),
})
export type UpdateSettings = z.infer<typeof UpdateSettingsSchema>

/** What an absent autoCheck or autoDownload means; an absent channel is defaultUpdateChannel(). */
export const DEFAULT_UPDATE_SETTINGS = { autoCheck: true, autoDownload: false } as const

/**
 * The channel followed while the user has chosen none: `beta` for a pre-release (its next versions
 * are pre-releases too, and the stable channel may offer none yet), `stable` otherwise.
 */
export function defaultUpdateChannel(installedVersion: string): UpdateChannel {
  return channelOfVersion(installedVersion) === 'beta' ? 'beta' : 'stable'
}

/**
 * Light settings. Unknown fields are kept, so that an older tool never erases what a newer one
 * wrote. Fields are added by the waves that need them.
 */
export const SettingsSchema = z
  .looseObject({
    schema: z.literal(SETTINGS_SCHEMA_VERSION),
    /** Library folder chosen by the user. MAS_LIBRARY_DIR takes precedence over it. */
    libraryDir: z.string().min(1).optional(),
    /** Attestation of licence ownership. No game is installed or launched without it (wave 02). */
    licenseOwnership: LicenseOwnershipSchema.optional(),
    /** Preferences of the window (wave 07). */
    desktop: DesktopPreferencesSchema.optional(),
    /** Game sessions (wave 07). */
    game: GameSettingsSchema.optional(),
    /** Render settings a new collection starts with (wave 07); DEFAULT_COLLECTION_PROFILE otherwise. */
    renderDefaults: ProfileRenderSchema.optional(),
    /** Personal export profiles (wave 09). */
    exports: ExportSettingsSchema.optional(),
    /** Updates of the application (wave 10). */
    updates: UpdateSettingsSchema.optional(),
  })
  .meta({ title: 'MAS settings', description: 'settings.json in the settings folder.' })

export type Settings = z.infer<typeof SettingsSchema>

export const DEFAULT_SETTINGS: Settings = { schema: SETTINGS_SCHEMA_VERSION }

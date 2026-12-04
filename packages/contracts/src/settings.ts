// settings.json, shared by the command line and the application (docs/ARCHITECTURE.md, section 4).
import { z } from 'zod'
import { ProfileRenderSchema } from './collection.ts'
import {
  ExportProfileNameSchema,
  ExportProfileSchema,
  ExportSizeSchema,
  isBuiltInExportProfileName,
  MAX_PERSONAL_EXPORT_PROFILES,
} from './exportProfile.ts'
import { CollectionIdSchema } from './library.ts'
import { channelOfVersion, UPDATE_CHANNELS, type UpdateChannel } from './release.ts'
import { MAX_SIZES } from './sizes.ts'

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
  /**
   * Wave U3 (D-156): reduce the window's animations (the studio's render feed shows its tiles
   * without motion), whatever the system says; off by default, the system's `prefers-reduced-motion`
   * is always honoured.
   */
  reduceMotion: z.boolean().optional(),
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
/** Kept outputs remembered in settings.json, every library included. */
export const MAX_KEPT_OUTPUTS = 50

/**
 * Wave U3 (D-155): an export of a whole collection kept in step with it. After each integration of
 * that collection in the window, the engine exports it again to the same place, replacing the
 * previous export (moved aside, then to the Recycle Bin, D-93; never deleted for good). Per machine:
 * the destination is a path of this computer, so it lives in settings.json, never in the library.
 * Loose: a field a later version adds to a line survives a rewrite by this one.
 */
export const KeptOutputSchema = z.looseObject({
  /** Real path of the root of the library the collection belongs to: nothing runs for another library. */
  library: z.string().min(1),
  collectionId: CollectionIdSchema,
  /** A built-in or personal profile, by name (a profile deleted later makes the next export fail). */
  profile: ExportProfileNameSchema,
  /** Replaces the profile's size or sizes (ExportRequest.sizes); absent: the profile's. */
  sizes: z.array(ExportSizeSchema).min(1).max(MAX_SIZES).optional(),
  /** Absolute: the folder, or the .zip file. */
  destination: z.string().min(1),
  zip: z.boolean(),
  /** When the user asked to keep it in step. */
  since: z.iso.datetime({ offset: true }),
  /** The last export made after an integration: when, whether it succeeded, and why not; null before the first. */
  lastRun: z
    .object({
      at: z.iso.datetime({ offset: true }),
      ok: z.boolean(),
      /** In English, from the engine (the IPC error's message); null when it succeeded. */
      message: z.string().min(1).nullable(),
    })
    .nullable(),
})
export type KeptOutput = z.infer<typeof KeptOutputSchema>

export const ExportSettingsSchema = z
  .looseObject({
    profiles: z.array(ExportProfileSchema).max(MAX_PERSONAL_EXPORT_PROFILES).optional(),
    /** Wave U3 (D-155): exports kept in step with their collection. */
    keptOutputs: z.array(KeptOutputSchema).max(MAX_KEPT_OUTPUTS).optional(),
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
    const kept = new Set<string>()
    for (const output of settings.keptOutputs ?? []) {
      const key = keptOutputKey(output)
      if (kept.has(key)) ctx.addIssue({ code: 'custom', message: `kept output listed twice: ${output.destination}` })
      kept.add(key)
    }
  })

/** What makes a kept output unique: its library, its collection and its destination, case ignored (Windows). */
export function keptOutputKey(output: Pick<KeptOutput, 'library' | 'collectionId' | 'destination'>): string {
  return [output.library, output.collectionId, output.destination].map((part) => part.toLowerCase()).join('\n')
}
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

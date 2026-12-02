// Formats of the engine's own cache files under the data folder (issue #20, TEC-02): the sheet of an
// installed Java runtime and the loader profile index of the shared game store. Internal files: the
// engine alone writes and reads them, nothing else does (no JSON schema is published for them).
// The formats of Mojang and of the loaders (manifests, asset index, profiles) stay in core/minecraft.
import { z } from 'zod'

/** Written in <data>/runtimes/<component>/, last, once every file of the runtime is verified. */
export const JAVA_RUNTIME_SHEET_FILE = '.mas-runtime.json'

export const JavaRuntimeSheetSchema = z.object({
  schema: z.literal(1),
  component: z.string(),
  version: z.string(),
  platform: z.string(),
  manifestSha1: z.string(),
  manifestUrl: z.string(),
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  /** Relative to the component folder, with forward slashes. */
  executable: z.string(),
  verifiedAt: z.string(),
})
export type JavaRuntimeSheet = z.infer<typeof JavaRuntimeSheetSchema>

/** In the shared store <data>/minecraft/: which profile id belongs to which loader install. */
export const LOADER_PROFILE_INDEX_FILE = 'mas-loader-profiles.json'

/** Key "<loader>/<game version>/<loader version>" (for example "fabric/1.21.11/0.17.3"), value: the profile id. */
export const LoaderProfileIndexSchema = z.record(z.string(), z.string())
export type LoaderProfileIndex = z.infer<typeof LoaderProfileIndexSchema>

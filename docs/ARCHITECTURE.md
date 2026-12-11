# Architecture

This document describes the **target** architecture. Until a part is built, it carries the wave
that builds it. When the code departs from this document, the document is corrected in the same
commit (never documentation that describes an architecture that is gone).

The reasons for the choices are in [TECHNICAL_DECISIONS.md](TECHNICAL_DECISIONS.md) (`D-xx`
references).

## 1. Overview

```text
┌─────────────────────────── Desktop application (Electron) ───────────────────────────┐
│                                                                                       │
│  Window (React)   ⇄  Main process      ⇄  Engine process (utilityProcess)            │
│  apps/desktop        windows, menus,      packages/core                               │
│  renderer            app updates,         ┌───────────────────────────────────┐      │
│                      typed IPC            │ minecraft/  versions, Java, launch   │      │
│                                           │ session/    render sessions, queue   │      │
│  Command line ──────────────────────────▶│ resources/  jar, graph, fingerprints │      │
│  packages/cli (mas)   same engine,        │ library/    collections, transactions│      │
│                       without Electron    │ diff/       comparison, update plan  │      │
│                                           │ workflows/  complete sequences       │      │
│                                           │ environments/ packs, mods, layers    │      │
│                                           │ export/     PNG, JSON, CSV, ZIP, sprites
│                                           └──────────────┬────────────────────┘      │
└──────────────────────────────────────────────────────────┼───────────────────────────┘
                                                           │ TCP 127.0.0.1, JSON per line
                                                           │ (docs/AGENT_PROTOCOL.md)
                              ┌────────────────────────────▼─────────────────────────────┐
                              │ Official Minecraft client (Java), the collection's version │
                              │ + mod loader + CAPTURE AGENT (agents/…)                    │
                              │ studio world → enumeration → off-screen render → PNG       │
                              └────────────────────────────────┬─────────────────────────┘
                                                               │ PNG files
                                                               ▼
      Session folder (temporary)  →  staging area  →  the collection's library
                                                               │
                                                               ▼  index.json (public contract)
                                             Hemisphere launcher, Herald, others (packages/sdk)
```

Three documented boundaries, and only three:

| Boundary | Between | Contract |
|---|---|---|
| Application IPC | Window ⇄ engine | Typed commands and events, zod schemas in `packages/contracts` |
| Agent protocol | Engine ⇄ Minecraft client | [AGENT_PROTOCOL.md](AGENT_PROTOCOL.md) |
| Export contract | Library ⇄ consumers | [ASSET_FORMAT.md](ASSET_FORMAT.md) |

## 2. Repository layout

```text
cubefolio/
├── apps/
│   └── desktop/                 Electron application (waves 07, 08, 10)
│       ├── src/main/            Main process: windows, IPC, application updates
│       ├── src/engine/          Entry point of the engine process (loads packages/core)
│       ├── src/preload/         Secure bridge
│       ├── src/renderer/        React interface (the window)
│       ├── src/shared/          Constants and functions shared by the main process and the window
│       └── resources/           Bundled licences; the agent jars are not there (see 3.6)
├── packages/
│   ├── contracts/               zod schemas + types: protocol, index, profiles, reports, IPC
│   ├── core/                    The engine (no dependency on Electron or React)
│   ├── cli/                     Command line `mas`
│   └── sdk/                     Reading an exported library, for the launcher and Herald
├── agents/
│   ├── common/                  Java 8, without Minecraft: protocol, session loop, image
│   └── adapters/
│       ├── fabric-26/           One self-contained Gradle build per version family
│       ├── legacy-1.8/
│       └── …
├── docs/                        Documentation
├── scripts/                     Repository tools (checks, agent build, release)
├── assets/                      Application identity only
└── .github/                     Issue and pull request templates, (disabled) workflows
```

Conventions taken from the launcher: files in `camelCase.ts`, components in `PascalCase.tsx`,
aliases `@shared`, `@renderer` in the application. The lint rule `mas/filename-case` checks the
case of file names.

The tree above is the target. What really exists (state of wave 05 for the rendering packages; the
`packages/core` and `packages/sdk` lines go up to wave 09 and the `apps/desktop` line up to wave 10):

| Folder | Actual content |
|---|---|
| `packages/contracts` | `agentProtocol` (envelope and fourteen messages: `hello`, `welcome`, `ready`, `heartbeat`, `log`, `error`, `shutdown`, `bye`, then `enumerate`, `inventory`, `render`, `rendered`, `failed`, `cancel`), `agentsManifest` (manifest of the built agents), `cliOutput` (`--json` outputs of the command line), `renderSettings`, `sessionManifest`, `visualExpectations`, `assetNaming`, `assetFormat` (format version number; contract 1.0 frozen in wave 09, D-97), `exportProfile`, `spriteSheets`, `exportManifest` and `exportCliOutput` (wave 09: export profiles, `sprites.json`, `export.json`, outputs of `mas export`), `doctor`, `settings` (including the licence attestation), `jsonSchemas`; JSON schemas generated in `schemas/` |
| `packages/core` | `src/platform/` (paths, atomic write, safe join, settings, logging, archives, locks, process tree), `src/minecraft/` (versions, instances, agent choice by family), `src/session/` (render sessions, checks, expectations), `src/imaging/` (PNG, image statistics, comparison), `src/resources/` (jar reading, graph, fingerprints), `src/library/` (library, collections, transactions), `src/diff/` (update plan, integration, reports) and `src/watch/` (latest version) and, since wave 09, `src/export/` (exports to a folder or a ZIP), since wave U6A `src/environments/` (resource packs of collection environments, since wave U6B their Fabric mods, since wave U6C their NeoForge mods); `minecraft`, `session` and `environments` each have their own `README.md` |
| `packages/cli` | `mas --version`, `mas doctor`; in `src/commands/`: `versions list\|install\|status` (and `diff\|scan`, wave U4), `java list`, `cache status\|clean`, `session smoke` (wave 02); `render run\|check`, `contact-sheet`, `reference bless\|compare`, `bench render` (waves 03 and 04); `export run\|profiles list\|profiles show` (wave 09) |
| `packages/sdk` | Wave 09: `@mas/sdk` 1.0.0 (1.2.0 since wave U6A, 1.3.0 since wave U6B), read-only reading of a library or an export, no runtime dependency (D-95), example `examples/hemisphere-sd.ts`, public schemas copied; described in 3.4 |
| `agents/common` | Java 8 without any Minecraft class, packages of `io.github.kyoonit.mas`: `protocol`, `session` (`MasAgent`, `AgentConfig`, `LineReader`, `AgentInfo`), `bridge` (interface `GameBridge`), `imaging`, `framing`, `studio`, `catalog` (including `ComponentVariantProps`) |
| `agents/adapters` | One standalone Gradle build per family, one jar per declared version (94 versions after waves U5A and U5B and the release of 26.4). On Fabric: `fabric-26` (26.2, 26.3, 26.4, eleven 26.4 snapshots), `fabric-1.21.5-1.21.11`, `fabric-1.21.2-1.21.4`, `fabric-1.20.5-1.21.1`, `fabric-1.19.3-1.20.4`, `fabric-1.17-1.19.2`, `fabric-1.15-1.16`; on Ornithe: `legacy-1.13-1.14`, `legacy-1.9-1.12` (1.9.4, 1.10.2, 1.11.2, 1.12.2), `legacy-1.8` (1.8, 1.8.9), `legacy-1.7` (1.7.2 to 1.7.10), `legacy-1.6` (1.6.1, 1.6.2, 1.6.4), `legacy-1.3-1.5` (1.3.1 to 1.5.2), `legacy-1.0-1.2` (1.0, 1.1, 1.2.1 to 1.2.5). Icons, block views and entity portraits (`docs/VERSION_COMPATIBILITY.md`, `agents/README.md`) |
| `scripts/eslint/` | Local ESLint extension: rules `mas/boundaries` and `mas/filename-case` |
| `apps/desktop` | Waves 07 to 10 (wave 09 adds export, wave 10 the application updates, the installer and the fuses, described in 3.6 and in section 7); wave 07: main process, bridge, engine and window (components, layout, texts, states, First run, Dashboard, Collections and Settings screens, simulated engine), described in 3.6 and in `apps/desktop/README.md` |

The packages publish their TypeScript source: Node 24 runs it directly (type erasure),
`tsc --build` is only used to check types.

## 3. The modules and their responsibilities

The eight components requested by the specification correspond to the following modules.

| Requested component | Module | Wave |
|---|---|---|
| Desktop UI | `apps/desktop/src/renderer` | 07, 08 |
| Backend | `packages/core` + `apps/desktop/src/engine` | 02 to 06 |
| Minecraft Version Manager | `packages/core/src/minecraft` | 02 |
| Rendering Engine | `packages/core/src/session` + `agents/*` | 03 |
| Entity Capture Engine | `agents/*` (entity studio) + `session` | 04 |
| Asset Database | `packages/core/src/library` + `resources` + `diff` | 06 |
| Update Manager | `apps/desktop/src/main/updater` | 10 |
| GitHub Release Manager | `scripts/release` (run from the maintainer's PC, D-132) | 10 |

### 3.1 `packages/contracts`

Single source of all formats. Each format is a zod schema, from which the TypeScript type and a
published JSON schema are derived (`packages/contracts/schemas/*.schema.json`, copied into each
export).

- `agentProtocol`: engine ⇄ agent messages (wave 00: envelope and six messages; wave 02:
  `ready`, `log`, levels `AGENT_LOG_LEVELS`).
- `agentsManifest`: `agents/dist/agents.json`, the list of built agents, their exact versions,
  their loader and the fingerprint of their jar (wave 02).
- `cliOutput`: `--json` outputs of `mas versions`, `mas java`, `mas cache`, `mas session smoke`
  (wave 02).
- `doctor`: report of `mas doctor`; `settings`: settings file (wave 00), `licenseOwnership`
  ownership attestation (wave 02).
- `assetFormat`: version of the export format (wave 00); `assetIndex`: the public index of a
  collection.
- `exportProfile` (the five provided profiles and the rules for personal profiles), `spriteSheets`
  (`sprites.json`), `exportManifest` (`export.json`) and `exportCliOutput` (plan, result and profiles of
  `mas export`, problems of an export): wave 09. Contract 1.0 is frozen (D-97): the three public
  schemas were pinned by fingerprint by a test, since retired (D-137): changing one is a written decision.
- `minecraftCache`: record of an installed Java runtime (`.mas-runtime.json`) and index of the
  loader profiles (`mas-loader-profiles.json`). These are internal cache files of the engine, with
  no published JSON schema (TEC-02, D-119). The formats of Mojang and of the loaders stay in
  `core/minecraft`.
- `profile`, `collection`, `libraryManifest`.
- `environment` (pack formats, `pack.mcmeta` as read, compatibility verdicts, the pack record
  `mas.resource-pack`, the packs of a profile), `environmentViews` (what the window and `mas packs`,
  `mas environment` show) and `assetSources` (the sources of an image, index and graph 1.1): wave
  U6A, D-210 to D-218.
- `mods` (wave U6B, D-219 to D-227): fabric.mod.json as read, the mod record `mas.mod`, the mods of
  a profile (`collection.json` 1.2), the import and its refusals, the checks before a launch with
  their levels and effects (`MOD_CHECK_RULES`), the ids Cubefolio treats specially (renderers it
  refuses, resource loaders, Fabric Loader's own mods) and the classes of elements; the views of
  mods, elements and diagnostics are in `environmentViews`, the source kind `mod` in `assetSources`.
  Wave U6C (D-228 to D-234): `neoforge.mods.toml` as read (`NeoForgeModMetadataSchema`, Jar-in-Jar
  entries), the record a union on `loader` (`FabricModRecordSchema` 1.0, `NeoForgeModRecordSchema`
  1.1, `modIdOf`, `modVersionOf`), `KEPT_MOD_LOADERS`, `NEOFORGE_BUILTIN_MOD_IDS`, the refusal
  `several-loaders`, the checks `wrong-loader`, `incompatible`, `discouraged` and `dependency-cycle`;
  `collection` gains `profile.modLoader` (`collection.json` 1.3, `collectionModLoader`),
  `agentsManifest` the loader `neoforge`, `environmentViews` `ModSupport.modLoader` and `.loaders`.
- `updatePlan`, `report`, `journal`.
- `ipc`: commands and events between window and engine.
- Wave U7 (D-235 to D-240): `renderCache` (the bucket `mas.render-cache-bucket` 1.0, its key, the use
  of a preview, the summary of Settings › Cache); `updatePlan` 1.1 (`cache`, `cached`,
  `updatePlanFormatVersion`); `cliOutput` the cache part `renders`; `assetChanges` the image facts of
  a comparison (`IMAGE_ALPHA_KINDS`, `FileImageChangeSchema`); `exportManifest` 1.2 (`environment`,
  `ExportManifestWithoutEnvironmentSchema`) and `exportManifestSchemaText`; `libraryCliOutput`
  `history.environmentChanges`; `ipc` the command `versions.compare`, the operation kind `compare`,
  `CacheDetail.renders`, the explorer's new filters and facets (`EXPLORER_SOURCE_KINDS`) and
  `ExplorerProvenanceSchema`.
- D-248: `expectedFailures` (`METADATA/expected-failures.json`, `mas.expected-failures` 1.0; the
  matching of a failure, same key and same code, `splitFailures`, `noLongerExpected`); `report` 1.1
  (`expected` on a failure, `lists.noLongerExpected`, `reportFormatVersion`); `updateCliOutput` the
  same marks in `mas update show --json`; `ipc` the commands `collections.expectFailures` and
  `collections.unexpectFailures`, `CollectionDetail.expectedFailures`, the report result `expected`
  and `ReportEntry.expectedFailures`, the `expected` studio error groups.

Rule: no module redefines a format locally.

### 3.2 `packages/core` — the engine

No import of Electron, React or the DOM. Runs under Node (command line, tests) as well as in the
engine process of the application.

| Folder | Role | Main interfaces |
|---|---|---|
| `minecraft/` | Version manifest, agent choice, verified downloads, installation of the game and loaders, Java runtimes, isolated instances, launch and monitoring of the process; version series, support status of a version and the files a comparison of assets needs (wave U4); families from 1.0, language code per version, the legacy asset indexes laid out by name before a launch (`legacyAssets.ts`) and the ASM 4.1 of old versions left off the classpath (`legacyClasspath.ts`), Ornithe's id of Mojang 1.0 (`loaderInstaller.ts`) (wave U5); an environment's mods in the instance's `mods/` and Fabric Loader's lines and launch errors read from the game's log (`fabricLog.ts`) (wave U6B); NeoForge's installer, its processors run in the store (`neoforgeInstaller.ts`), NeoForge instances and FancyModLoader's refusals read while the game starts (`neoforgeLog.ts`) (wave U6C) | `Downloader`, `VersionCatalog`, `AgentCatalog`, `MinecraftRuntime`, `JavaRuntimes`, `InstanceManager`, `GameProcess`, `prepareVersion`, `createMinecraftServices`; `versionSeries`, `supportOf`, `canRender`, `fetchVersionAssets` (wave U4); `readFabricLog`, `fabricLogTail` (wave U6B); `installNeoForgeProfile`, `readNeoForgeLog`, `neoforgeLogTail`, `AgentCatalog.choose(v, 'neoforge')`, `agentsOf` (wave U6C) |
| `session/` | Protocol server, handshake, session life cycle, launching the game with the agent, session logs (wave 02); render plan, job queue with back-pressure, quality checks, session manifest, resume and quarantine, visual expectations (wave 03) | `RenderSession`, `SessionLauncher`, `AgentLink`, `startAgentServer`, `createGameLauncher`; `planRender`, `runRender`, `checkRenderedFile`, `createManifestWriter`, `readSessionManifest`, `evaluateExpectations` (wave 03) |
| `resources/` | Safe reading of a version's jar, resource dependency graph, source fingerprints (wave 06); comparison of the assets of two versions (`assetDiff.ts`, wave U4); layered resource sources, the jar at the bottom and the packs above it, read like a jar by the graph and the fingerprints (`layeredSource.ts`, wave U6A, D-217) | `openResourceReader`, `openVersionResources`, `buildResourceGraph`, `fingerprintTargets`, `computeFingerprint`; `visualPlaceOf`, `readAssetInventory`, `compareAssetInventories` (wave U4); `layerResources` (wave U6A) |
| `environments/` | The resource packs of collection environments (wave U6A, D-210 to D-217): the pack store under `<data>/environments/packs/` (import of a ZIP or a folder as untrusted input, by SHA-256, never deleted), `pack.mcmeta`, the pack format of a version and the compatibility of a pack with it by that version's own rule, the environment of a collection, its packs opened as layers (overlays, filter). Their Fabric mods (wave U6B, D-219 to D-224): the mod store under `<data>/environments/mods/` (a jar imported as untrusted input, its nested jars extracted, never deleted), `fabric.mod.json`, Fabric Loader's versions and predicates, the Java of a jar's classes, the checks before a launch, the mods opened as layers when a resource loader is there. Their NeoForge mods (wave U6C, D-230, D-231, D-234): the same store, `neoforge.mods.toml` and Jar-in-Jar read by FancyModLoader's rules, Maven versions and ranges, the checks of FancyModLoader, every NeoForge mod a layer in FancyModLoader's load order; detail in its `README.md` | `createPackStore`, `PackImportError`, `parsePackMetadata`, `versionPackFormat`, `packLimitFor`, `packCompatibility`, `environmentId`, `resolveEnvironment`, `environmentSources`, `EnvironmentError`, `openEnvironmentLayers`; `createModStore`, `ModImportError`, `parseFabricModJson`, `matchesPredicate`, `fabricMinecraftVersion`, `classFileMajor`, `checkMods`, `describeModCheck`, `agentModIdOf`, `openModLayers`, `stripInvisible`, `showInvisible` (`displayText.ts`: the invisible and bidirectional characters of a jar's text) (wave U6B); `parseNeoForgeModsToml`, `parseVersionRange`, `checkNeoForgeMods`, `describeNeoForgeModCheck`, `javaFmlVersionOf`, `neoforgeLoadOrder`, `modLayerOrder` (wave U6C) |
| `imaging/` | PNG reading and writing, pixel hash, image measurements, comparison of two images (pure functions); comparison of two PNG files and difference image (wave 06); reduction of an image to a maximum size, by area average in premultiplied alpha, without native dependency (`resize.ts`, wave 08, D-82); writing of a PNG in bands of rows for large sprite sheets (`pngStream.ts`, wave 09, D-91, Node only); the dimensions and alpha kind (opaque, cutout, translucent) of a PNG, refused from its header above 16 MiB or 2^24 pixels, decoded at any bit depth and with interlacing for the comparator only (`alphaKind.ts`, `decodePngAnyDepth` in `png.ts`, wave U7, D-236) | `decodePng`, `encodePng`, `pixelHash`, `imageStats`, `compareImages`, `silhouetteIoU`; `compareImageBuffers`, `differenceImage`; `resizeToFit`, `fittedSize`; `createPngStreamEncoder`; `imageFactsOf`, `alphaKindOf`, `pngHeaderSize` (wave U7) |
| `library/` | Library, collections, profiles, index, staging area, journal, verification (wave 06); search index of the explorer, in memory, one simple typo tolerated (`search.ts`, wave 08, D-83), with filters and facets by namespace, source kind, source, mod and rendering version since wave U7 (D-240); the environment changes since the previous rendering line of the history (`history.ts`, wave U7, D-239); the staging areas listed without one `lstat` per file, eight collections at a time (`staging.ts`, `library.ts`, wave U7, D-241) | `initLibrary`, `openLibrary`, `createCollection`, `openCollection`, `runTransaction`, `recoverCollection`, `buildAssetIndex`, `verifyCollection`; `buildSearchIndex`; `isRenderingLine`, `historyEnvironmentChanges`, `listWaitingVersions`, `hasPendingStaging` (wave U7) |
| `diff/` | Comparison of an enumeration with a collection, update plan, integration plan, reports (wave 06) | `planUpdate`, `applyRenderResults`, `applyDecisions`, `planIntegration`, `buildReport`, `renderReportHtml` |
| `export/` | Exports of a collection to a self-contained folder or a ZIP file (wave 09, ASSET_FORMAT part C): provided and personal profiles, plan and writing, sizes without enlargement, the export's `index.json`, CSV, sprite sheets, HTML catalogue, streamed ZIP (through `platform/zipWriter.ts` since wave U6A); described after the table | `listExportProfiles`, `findExportProfile`, `saveExportProfile`, `deleteExportProfile`, `planExport`, `runExport`, `exportDestination`, `ExportError`, `buildSpriteSheets`, `csvText`, `catalogueHtml` |
| `watch/` | Detection of a new Minecraft version (wave 06) | `checkLatestRelease` |
| `workflows/` | The complete sequences: session → plan → staging area → integration, collection queue, search, mappings, verification, watch (wave 06); 128 px thumbnails, on demand and in the background after an integration (`thumbnails.ts`, wave 08, D-82); asset comparisons over files the caller fetches, and the file that keeps their results (`versionScan.ts`, wave U4); a collection's environment: its view, its change after approval, the elements a pack overrides and the conflict view of one element (`environment.ts`, wave U6A, D-216, D-218); the failures a collection acknowledged as expected, read, added and taken back through a transaction (`expectedFailures.ts`, D-248); the checks of a draft list of mods, the class of each element of the last generation (`modElements.ts`) and the diagnostics text (`environmentDiagnostics.ts`) (wave U6B, D-222, D-226, D-227); the render cache shared across collections, its keys, its eligibility rule, its check sample (`cacheCheckSample(servedByBucket, percent, seed)`, at least one per serving bucket) and its locked reads and writes (`renderCache.ts`, used by `preview.ts`), the dimensions and transparency of each PNG of a version comparison (`versionScan.ts`), the class of one element (`modElements.ts`, `elementClassifier`) (wave U7, D-235 to D-237) | `previewCollection`, `regenerateCollection`, `decideElements`, `integrateCollection`, `discardPreview`, `runCollectionQueue`, `findElement`, `addMapping`, `verifyLibrary`, `watchLibrary`; `ensureThumbnail`, `pregenerateThumbnails`, `thumbnailPath`; `diffVersions`, `scanVersions`, `readAssetChanges`, `saveAssetChange`, `currentAssetChange` (wave U4); `environmentView`, `setEnvironment`, `environmentOverrides`, `environmentAsset` (wave U6A); `environmentModChecks`, `environmentElements`, `environmentDiagnostics` (wave U6B); `renderCacheAccessOf`, `renderCacheKey`, `renderCacheBucketId`, `cacheableEntry`, `cacheCheckSample`, `openRenderCache`, `elementClassifier`, `readLastResourceGraph` (wave U7); `expectedFailuresOf`, `knownFailures`, `expectFailures`, `unexpectFailures` (D-248) |
| `platform/` | Paths, settings, atomic writes, safe join of paths coming from outside, logging (wave 00); safe reading of archives, file locks, process tree (wave 02); the streamed ZIP writer, moved from `export/` in wave U6A because the pack store zips folders with it too (`zipWriter.ts`, D-94, D-210) | `resolvePaths`, `loadPaths`, `readSettings`, `atomicWriteFile`, `safeJoin`, `safeJoinReal`, `createLogger`, `extractArchive`, `readArchiveEntry`, `acquireLock`, `killProcessTree`; `createZipWriter`, `ZipLimitError` |

Allowed dependencies between folders (an arrow = "may import"):

```text
workflows    ─▶ session, diff, library, resources, export, imaging, watch, environments
diff         ─▶ library, resources, imaging
export       ─▶ library, imaging, platform
session      ─▶ minecraft, imaging
watch        ─▶ minecraft
environments ─▶ resources, platform
library, resources, imaging, minecraft ─▶ platform
```

`environments` (wave U6A) imports `resources` only, for the layer types of `layeredSource.ts`;
`workflows` imports it (preview, integration and the environment views), and `minecraft` does not:
the instance manager receives the packs of an instance as plain data (`InstanceEnvironment`,
`minecraft/types.ts`), built by the caller. Wave U6B keeps these arrows: the mods reach the instance
the same way (`InstanceEnvironment.mods`, each jar's path and SHA-256), and what the checks need of
the game (the version, its agent family and Fabric Loader, the major of its Java, the agent's mod id)
is a plain `ModGame` the caller builds from `minecraft/`, never read by `environments` or `workflows`
themselves.


`library`, `resources` and `imaging` import no other folder of `core` (the table in
`scripts/eslint/mas-plugin.mjs` gives them an empty list; `platform` and `contracts` are free):
in particular `library` does not depend on `imaging` and receives the PNG decoder as a parameter
(`PngDecoder`, `library/indexBuilder.ts`); `diff` or `workflows` provides it. The table above and
the `mas/boundaries` rule agree: no discrepancy found.

`diff` never starts a session: it receives an enumeration (a `contracts` format) and an index.
`workflows` is the only folder that chains the others; none of them imports it. Everyone may
import `contracts` and `platform`. Nothing imports `cli` or `apps/desktop`.

The lint rule `mas/boundaries` (`scripts/eslint/mas-plugin.mjs`, run by `npm run lint`)
checks these boundaries, and also:

- between packages: `core` and `sdk` import only `contracts` (in fact, the SDK imports it only in its tests: no runtime dependency, D-95); `cli` imports `contracts` and `core`;
  `contracts` imports no package of the repository; no package imports `apps/*`;
- no package imports Electron or React;
- a folder of `core` does not import the package's `src/index.ts` (no detour through the entry
  point), and a folder absent from the table above is refused until it is added to it;
- `@xmcl/*` is imported only by `packages/core/src/minecraft/minecraftRuntime.ts` (D-05): import,
  re-export, dynamic import and type import are refused everywhere else.

#### `export/` and `imaging/pngStream.ts` as wave 09 built them

`export/` imports only `library/`, `imaging/`, `platform/` and `@mas/contracts` (rule `mas/boundaries`).
It reads only `LIBRARY/index.json` and the images of `LIBRARY/` of the last integrated revision, never
`NEW/` or `UPDATED/`: an export can therefore run during a generation, and nothing is written into the
library. Images go through one by one: memory does not grow with the collection.

| File | Role |
|---|---|
| `exporter.ts` | `planExport` (writes nothing: elements, files, estimated size, state of the destination, blocking problems) and `runExport`: writing under a temporary name next to the destination, `export.json` last, then renaming; an interrupted export leaves nothing that looks like a valid export; stops if the collection changes during the export |
| `destination.ts` | Folder or `.zip` file; only an absent destination, an empty folder or a previous export is written; a previous export is replaced only on request: it is moved aside, then sent to the Recycle Bin on a fixed local drive (`platform/recycleBin.ts`), never permanently deleted (D-93); a destination inside the user's Minecraft folder, or containing it, is refused (`destination-in-minecraft`, `platform/minecraftFolder.ts`, D-110) |
| `profiles.ts` | The five provided profiles of the contract (`launcher`, `herald`, `archive`, `web`, `sprites-64`, read-only) and the personal profiles of `settings.json` (`exports.profiles`): unique names, never a provided name |
| `resize.ts` | Size of an exported image: reduction by area average in premultiplied alpha (`imaging/resizeToFit`), never an enlargement, an image already at the right size copied byte for byte (D-92); tile of a sheet |
| `layout.ts` | Image paths: layouts `category`, `type` and `flat`; two paths equal up to case are a collision, nothing is renamed (D-96) |
| `exportIndex.ts`, `csvWriter.ts` | The export's `index.json` (format of part B restricted to the exported elements) and `index.csv` (C.3) |
| `spriteSheetBuilder.ts` | Sheets `sheets/<group>-<n>.png` and `sprites.json` (C.4): one row of tiles at a time, streamed by `imaging/pngStream.ts` |
| `catalogue.ts` | `catalogue.html`: a self-contained page, inline style and script allowed by their fingerprints, nothing loaded from elsewhere |
| `platform/zipWriter.ts` | ZIP written on the fly, UTF-8 names, PNG stored, without ZIP64: beyond 65,534 entries or 4 GiB, `ZipLimitError` (D-94); in `export/` until wave U6A, now in `platform/` (D-210) |
| `exportError.ts` | `ExportError`: a code from `EXPORT_PROBLEM_CODES` and the problems found, each with at most 50 element keys and their count |

`imaging/pngStream.ts` writes a PNG in bands of rows, with the same filter choice as `encodePng`:
memory holds only the last row, the rows not yet compressed and the compressed output.
It is used for sprite sheets, too large to be held whole. Images are reduced in pure JavaScript,
without `sharp` (D-91). The export writes into no library and therefore does not use
`library/Transaction`; destination paths go through `safeJoin`, reading a previous ZIP goes through
`listArchiveEntries` and personal profiles through `updateSettings`, all from `platform/`.

#### `library/`, `resources/`, `diff/`, `watch/` as wave 06 built them

Only `library/transaction.ts` and `library/staging.ts` write into a library
(a test used to check it, retired with D-137); everything else goes through them. `export/`
never writes into a library: it writes its destination, kept outside the library, and
`settings.json`, only from `exporter.ts`, `destination.ts`, `zipWriter.ts` (in `platform/` since
wave U6A) and `profiles.ts` (same rule). The pack store (`environments/packStore.ts`) writes only
under `<data>/environments/packs/`, never into a library. Deleting a collection (D-243,
`library/deletion.ts`) removes nothing itself: the collection's folder is sent to the Windows Recycle Bin
by `platform/recycleBin.ts` (the helper of D-93, never a permanent deletion), then `library.json` is
replaced through `transaction.ts`.

| File | Role | Main functions |
|---|---|---|
| `library/transaction.ts` | Journaled transaction, recovery after a cut, collection and library locks, refusal of frozen collections, links and full disk | `runTransaction`, `recoverCollection`, `acquireCollectionLock`, `acquireLibraryLock`, `requireWriteLock`, `assertNotFrozen`, `assertDiskReady`, `LibraryError` |
| `library/staging.ts` | Staging area: pending images, difference images, update plan, discard | `stageImage`, `stageDiffImage`, `writeUpdatePlan`, `readUpdatePlan`, `listStagedVersions`, `discardStaging` |
| `library/library.ts`, `collection.ts` | Library folder; creation, opening, renaming, freezing and duplication of collections | `initLibrary`, `openLibrary`, `withLibraryLock`, `listCollections`; `createCollection`, `openCollection`, `renameCollection`, `freezeCollection`, `duplicateCollection` |
| `library/deletion.ts` | Deletion of a collection (D-243), confirmed: checks (library lock, safe and real path inside the library, no link, collection lock, no open journal), the folder to the Recycle Bin, then its line out of `library.json`; `not-recycled` and `delete-incomplete` said plainly | `deleteCollection`, `describeCollectionDeletion` |
| `library/indexBuilder.ts` | Public index of a collection; the PNG decoder is a parameter (`PngDecoder`); since wave U6A, the `sources` of an index 1.1 and the `source` of each element (D-211) | `buildAssetIndex`, `buildAssetRecord`, `imageFacts`, `readCollectionIndex`; `recordSource`, `indexSources` |
| `library/naming.ts`, `categories.ts`, `profiles.ts`, `history.ts`, `archive.ts` | Collision-free asset paths, categories (rules, carry-overs, corrections), profiles, history, archive copies of replaced images | `assignPaths`, `decideCategory`, `validateProfile`, `appendHistory`, `integrationImageSteps` |
| `library/verifier.ts` | Verification of a collection | `verifyCollection` |
| `resources/resourceReader.ts`, `resourceGraph.ts`, `fingerprinter.ts` | Jar reading (size limits), resource graph by era (`textures` before 1.8, `legacy`, `flattened`, `item-definitions`; D-182), fingerprint of each render target | `openResourceReader`, `openVersionResources`, `buildResourceGraph`, `fingerprintTargets`, `computeFingerprint` |
| `resources/layeredSource.ts` (wave U6A) | Several sources read as one, top first, the jar last: the highest layer holding a path wins; `providers` and `winner` of a path; a layer may hide the files below it (`filter`); a resource's `.mcmeta` never from a layer below its winner (D-217) | `layerResources` |
| `diff/updatePlanner.ts` | Compares an enumeration with the index, produces the plan, takes renders into account, applies decisions | `planUpdate`, `applyRenderResults`, `applyDecisions`, `isPlanStale`, `planAlerts` |
| `diff/controlSample.ts` | Deterministic control sample | `selectControlSample` |
| `diff/integrationPlan.ts` | Integration plan of a validated plan (files to copy, next index) | `planIntegration` |
| `diff/reportWriter.ts` | Update report, as data then as HTML | `buildReport`, `renderReportHtml` |
| `watch/versionWatcher.ts` | Latest stable version of the catalogue, state of each tracked collection (`up-to-date`, `behind`, `not-tracked`) | `checkLatestRelease` |
| `imaging/imageComparer.ts` | Comparison of two PNGs: `identical`, `equivalent`, `different`, `incomparable` | `compareImageBuffers`, `differenceImage` |

`workflows/` chains session, plan, staging area and integration; it is the only one to assemble
these folders. It does not prepare the game: the caller (CLI, window) passes it a `GameAccess`
(`workflows/types.ts`: version, client jar, agent, sessions folder, opening of a session),
because `workflows` does not import `minecraft`. Render sessions live outside the library
(D-73).

Wave U6A: `GameAccess.environment` is the environment the caller resolved from the collection's
`profile.resourcePacks` (`resolveEnvironment`) and launched the game with; absent or null for the
game alone. A preview refuses a game prepared with other packs than the profile's
(`assertEnvironment`, `invalid-input`), then reads the graph and the fingerprints through the packs
above the jar (D-217), and writes the resource graph 1.1; the integration writes the index 1.1
(D-211). Without packs the workflows read the jar alone and write the files of before the wave.
`workflows/environment.ts` gives the views and the change of an environment (D-216, D-218) through
an `EnvironmentAccess` the caller fills: the pack store, the client jar of the version or null when
it is not installed, whether an operation holds the collection (`busy`), and the instance folder and
its size (the caller names it, `workflows` not importing `minecraft`).

Wave U6B: the environment the caller resolves holds the profile's mods too (`profile.mods`,
`ResolvedEnvironment.mods`, with their checks and `modResourcesLoaded`). A preview refuses a game
prepared with other mods than the profile's, as a set (`assertEnvironment`), opens the mods' layers
between the packs and the jar only when a mod loads mod resources (D-224), and folds the mods into
the settings fingerprint; without mods every file is written as in U6A. `EnvironmentAccess` gains the
mod store (`modStore`), what the version gives mods (`modGame`, null when the version has no agent),
the instance of a list of packs and mods (`instance(resourcePacks, mods)`), and for the diagnostics
the instance's logs folder and the tail of its game log (`logFolder`, `logTail`) and the data and
home folders the text replaces by `<data>` and `~` (`dataDir`, `homeDir`): all filled by the engine
or the command line from `minecraft/`, which `workflows` does not import (D-227). The command line
and the engine build the same `GameAccess` and launch the instance named by the environment id.
`setEnvironment` takes optional `mods` (absent: the collection's mods untouched),
`environmentModChecks` gives the checks of a draft list, and `environmentElements` takes an optional
`{ modStore, logger }`, without which no namespace has a mod owner.

Wave U6C (D-228 to D-234): the loader of a collection's mods is `collectionModLoader(profile)`, and
every workflow passes it on (`resolveEnvironment`, `checkMods`, `openModLayers`). `ModGame` is built
by one function shared by the engine and the command line (`modGameOf`, `noModGame`,
`workflows/environment.ts`). A collection with NeoForge mods is prepared with the version's NeoForge
agent (`collectionAgentLoader`, then `prepareVersion(services, v, { loader: 'neoforge' })`), and a
preview refuses a game whose agent family is not `neoforge-*` for it (`assertLoader`); every other
collection keeps its agent. `EnvironmentAccess` gains `neoforgeModGame` (what the version's NeoForge
agent gives mods), `instance(resourcePacks, mods, loader)` and `logTail(loader)`; `GameAccess` gains
`modOrder` (the agent's mod id and file name in `mods/`, which take part in FancyModLoader's order,
D-234). `setEnvironment` takes the loader from the records of the new list and refuses a list of two
loaders (D-231); the view's `modSupport` describes the collection's loader and lists every loader the
version takes (`environmentModSupport`).

#### `minecraft/` and `session/` as wave 02 built them

File-by-file detail: `packages/core/src/minecraft/README.md` and
`packages/core/src/session/README.md`.

- `createMinecraftServices({ dataDir })` assembles, on a data folder, the official `Downloader`,
  the `VersionCatalog`, the `AgentCatalog` (`agents/dist/` or `MAS_AGENTS_DIR`), the
  `MinecraftRuntime`, the `JavaRuntimes` and the `InstanceManager`.
- `prepareVersion` fixes the order: agent of the exact version, then game and loader, then Java.
- `MinecraftRuntime`: `install` (through `installer.ts` and the `Downloader`, never through `@xmcl`),
  `status` (without network), `buildLaunch` (natives and command line, through `@xmcl/core`).
- `session/gameLauncher.ts` is the real `SessionLauncher`: it prepares the instance, builds the
  command with the `-Dmas.*` properties and starts the `GameProcess`. `createRenderSession` receives a
  `SessionLauncher`: tests give it a fake game (`session/testing/`).
- The engine's only network access is the `Downloader` (`download.ts`), controlled by the allow-list
  of `officialHosts.ts`.
- Wave U6A (D-214, D-215): `InstanceManager.prepare` takes an optional `environment` (its id and
  its packs, top first, each with its kept ZIP and SHA-256, and whether it is an accepted `partial`
  pack). The game alone keeps the instance `<version>__<family>`; an environment gets
  `<version>__<family>__<env-id>`, its packs copied into `game/resourcepacks/` and checked by SHA-256
  at every launch, and the lines of `options.txt` that select them in the version's own option names
  (`resourcePackOptions.ts`: `skin` in 1.6.x, `resourcePacks` and `incompatibleResourcePacks` from
  1.7.2, with `file/<name>` ids from 1.13). `createGameLauncher` passes the environment through.
- Wave U6B (D-223, D-227): the `environment` also carries its mods (`InstanceEnvironment.mods`, each
  kept jar and its SHA-256; absent or empty for packs alone). `mods/` is then synchronised rather than
  emptied (`layOutMods`): the agent and one copy of each mod, `cubefolio-mod-<16 hex>.jar`, a copy
  that matches its SHA-256 kept, a missing or changed one copied again; of the other entries only what
  Fabric Loader would load (`DirectoryModCandidateFinder`: regular, non-hidden `*.jar` files not
  starting with `.`) is removed, the rest is left and logged. Without mods it holds the agent alone,
  as before. Every Fabric launch carries `-Dfabric.noGui=true` (`session/gameLauncher.ts`,
  `loaderJvmArgs`), read by Fabric Loader only to skip its error window on a refused launch (D-227).
  `fabricLog.ts` reads what Fabric Loader writes into the game's `logs/latest.log`: its launch errors
  (`readFabricLog`, the kinds of `FABRIC_LOG_ERROR_KINDS`, `mixin-config` included) and a tail of its
  lines and the errors for the diagnostics (`fabricLogTail`). Wave U6C (D-233): an instance asked
  with `loader: 'neoforge'` (a `neoforge-*` family) follows FancyModLoader's rule for `mods/` (any
  name ending `.jar` without regard to case, hidden files included), and gets `config/fml.toml` and
  `config/neoforge-client.toml` as NeoForge saves them for the version (`neoforgeConfigFiles`),
  rewritten before a launch only when they differ, and `mod_resources` in `options.txt` below the
  packs; `gameProcess.ts` reads the logs of a NeoForge launch as they grow and stops the game once
  FancyModLoader has refused (`neoforgeLog.ts`), evidence `neoforge-loader`. `gameProcess.ts` turns such an error
  into the crash evidence `fabric-loader`, only when the game ended on its own.


Differences from the original plan, written down so they are not lost:

- `@xmcl/installer` is no longer a dependency (removed at the end of wave 02): installation goes
  through `installer.ts`, `loaderInstaller.ts` and `javaRuntimes.ts` (D-05). Only `@xmcl/core` remains.
- Legacy Fabric, the second choice for old versions (D-02), is not supported: no `legacy-fabric`
  loader type, and its hosts are not in the allow-list (D-37). The known loaders are `fabric` and
  `ornithe`.
- Wave 03: the job queue is not a separate `JobQueue` class. `runRender`
  (`session/renderRun.ts`) sends at most 16 jobs at a time, writes the session manifest
  (`sessionStore.ts`), checks each image (`qualityChecks.ts`), restarts the game after a crash
  and quarantines an element that makes it crash three times (D-42).
- Wave U5B: the checks of an image also read its entry's hints and the session's version
  (`opaqueSprite`, the paper missing texture before 1.6: D-189, D-190). A recorded job is checked
  through `qualityInputForJob` (entry from the manifest's enumeration, version from its request),
  by the render run, `mas render check` and `mas reference bless` alike (D-188). The safe archive
  reader of `platform/` accepts a Windows device name (`aux.class` of the 1.5 and 1.6 jars) in
  memory, never in a name written to disk (D-185).

### 3.3 `packages/cli` — `mas`

Thin wrapper around the engine. Used in waves 01 to 06, in end-to-end tests and for troubleshooting; since wave 09, `mas export run|profiles list|profiles show` exports a whole collection (categories and the explorer selection go through the application).
Shape of the commands: `mas <domain> <action> [options]`, human-readable output by default, `--json` for
machine output. The list is kept up to date in `packages/cli/README.md` (wave 00: `mas --version`,
`mas doctor`).

### 3.4 `packages/sdk`

Read-only library for the Hemisphere launcher, Herald and build scripts (wave 09,
version 1.0.0). It is no longer a skeleton. It **has no runtime dependency** (D-95): neither
`@mas/core`, nor zod, nor even `@mas/contracts` (a development dependency, for tests); it
uses only `node:fs` (`realpathSync`, in `paths.ts`), `node:fs/promises` and `node:path`, so that its folder can be copied as is into
another repository. It never writes and never reads outside the folder it is given.

- `openLibrary(folder)` opens the `LIBRARY/` folder of a collection or an export folder and returns
  a `Library` (`src/library.ts`): header, elements in index order, lookup by key,
  identifier and variant, filters by type, category, creative tab, status and entity group,
  image path kept inside the folder, `export.json` and sprite sheets of an export.
- `validate.ts` checks the format and the major version first (an unknown major names the SDK to use,
  `SdkFormatError`), ignores the fields of a newer minor, refuses a duplicate key, a sprite
  on a missing sheet and any path that leaves the folder (`paths.ts`); errors in `errors.ts`.
- `types.ts` redeclares the types of the contracts: a test checks that they agree and that the SDK reads
  the files with the same values as `@mas/contracts`. `schemas/` carries the three public JSON schemas
  as an exact copy, compared with `packages/contracts/schemas/`.
- Its major version follows that of the formats it reads (D-98): SDK 1.x reads `mas.asset-index`,
  `mas.sprite-sheets` and `mas.export` 1.x. `examples/hemisphere-sd.ts` shows the launcher's icon
  chain (ASSET_FORMAT D.5). Installation and detail: `packages/sdk/README.md`.
- Versions: 1.1.0 (wave U3) reads exports of several sizes (D-154); 1.2.0 (wave U6A) reads the
  `sources` and `source` of an index 1.1 (D-211); 1.3.0 (wave U6B) knows the source kind `mod`
  (D-224); 1.4.0 (wave U7) reads the `environment` of `export.json` 1.2 (D-238).

### 3.5 `agents/` — the capture agents

```text
agents/common            Java 8, no Minecraft class (package io.github.kyoonit.mas)
  protocol/              messages, strict JSON codec, protocol version        (waves 00, 02)
  session/               connection, handshake, heartbeats, watchdog, shutdown
                         (MasAgent, AgentConfig, LineReader: wave 02); JobScheduler, session
                         files, job failures (wave 03)
  imaging/               transparency by double render, content frame, PNG    (wave 01);
                         pass composition, missing-texture checkerboard       (wave 03)
  framing/               automatic framing (AutoFraming)                      (wave 03)
  catalog/               merging of entries, variant keys, inventory, catalogue of
                         assemblies (resources/catalog/assemblies.json)       (wave 03)
  bridge/                GameBridge interface that each adapter implements    (wave 02)
  studio/                shared elements of the studio world (`Camera`)

agents/adapters/<family>    self-contained Gradle build
  src/…/*.java           GameBridge implementation for this family, entry point of the mod
  src/…/mixin/           hooks into the game
  src/main/resources/catalog/entities.json   entity catalogue of the family
```

Each build writes a descriptor (family, exact game versions, loader, protocol);
`scripts/build-agents.mjs` derives `agents/dist/agents.json` from them (`AgentsManifestSchema`), with the SHA-256
and the size of each jar. The engine chooses the agent in this manifest by exact version (D-28).

`GameBridge`, the interface that each adapter provides. Wave 02 (real code):

| Method | Role |
|---|---|
| `describe()` | `GameDescription`, the content of `hello` except the token: agent (family, version, render revision), game (version, loader, Java), graphics card, capabilities (D-35: all false in wave 02) |
| `enterStudio(settings, listener)` | Create or open the studio world with the settings of `welcome`, then notify the agent (`StudioListener`): ready (`StudioReport`) or failure |
| `shutdown(reason)` | Ask the game to close; callable from any thread |

Since wave 03, `renderBackend()` gives access to the game for `enumerate` and `render`: a
`RenderBackend` (`bridge/RenderBackend.java`), used on the render thread only. It returns `null`
if the adapter renders nothing; the agent then answers `unsupported`. Its methods: `maxCanvas()`, `enumerate(kinds, includeVariants)`,
`prepare(target)`, `draw(prepared, placement, canvas, background)` (one render pass) and `release(prepared)`.

Everything that does not depend on the version (protocol, double render, framing, PNG writing, job
queue) is in `common` and is written only once.

Agent security: without the session system properties (`mas.port`, `mas.token`), the mod does
**nothing**. It therefore cannot act if it ends up by mistake in another installation.

### 3.6 `apps/desktop`

Electron 44 application, built by electron-vite (`apps/desktop/electron.vite.config.ts`).
Four parts, one `src/` folder each, each built for its process:

| Part | Folder | Content | Rules |
|---|---|---|---|
| Main process | `src/main/` | Single instance, window, `mas-asset://` protocol, IPC router, engine host, close guard | No long work, no direct access to a library. |
| Bridge | `src/preload/` | `window.mas` (type `MasBridge`) | Sandbox script, built as CommonJS (`out/preload/index.cjs`). |
| Engine | `src/engine/` | `utilityProcess` that runs `@mas/core` | An engine crash does not take the window down. |
| Window | `src/renderer/` | React 19, Tailwind 4 | `contextIsolation`, sandbox, no Node. |

`src/shared/` carries `product.ts` (product name, Windows application model identifier,
external addresses) and `assetUrls.ts` (constants and functions: reading and building the `mas-asset://`
addresses).

**Application updates** (wave 10, `src/main/updater/`, D-100 to D-107). The main process
checks, downloads and installs updates through `electron-updater`. It verifies the
**Ed25519** signature of the channel file (`latest.yml` or `beta.yml`, with its `.sig`) against the
keys of `releaseKeys.json` before offering the version, then recomputes the **SHA-512** of the
installer before it can be launched; a file that does not match is deleted. Two
channels: `stable` (never a pre-release) and `beta` (which also receives the next stable release).
"Install now" is refused during an engine operation or while a studio game client is running;
the request is kept and offered again. Detail: `updateManager.ts`,
`updateSignature.ts`, `channels.ts`.

Wave U2 (D-143 to D-152) adds: one source for the repository (`src/shared/product.ts`, held to
`electron-builder.yml` by `npm run check`); a download watchdog (60 s without data: cancel and
start again, three times) and the server's wait honoured on 429 and 403 (`updateErrors.ts`); the
SHA-512 checked again before installing at exit, the installer started by our own `quit` listener;
an installation marker and the installer's log, read at the next start to report an update that did
not finish (`installRecord.ts`); release notes for every version, read from the channel file and
parsed into a small tree (`releaseNotes.ts`) that the window draws with React elements, links opened
by number (`appUpdate.open`); an optional mirror of the feed, empty; and an indicator at the end of
the title bar (`renderer/shell/UpdateIndicator.tsx`).

**Agents packs** (`src/main/agentPacks/`, D-247). New capture agents for the installed version, read
from the GitHub release of that version with every update check: `agents.json`, its Ed25519
`.sig` (the keys of the updates, a message rebuilt by the application) and the jars its installer
lacks (`packCheck.ts`, `packPlan.ts`; downloads on the allow-list of `@mas/core/hosts`,
`packFetch.ts`). Installed on the user's click under `agent-packs\` of the data folder
(`packStore.ts`; never through a link or junction), checked again in full at every start before
the engine is given the folder as `agentsDir` with the SHA-256 of the `agents.json` checked
(`agentsSha256`: the engine's catalog refuses any other manifest, at that start and every later
one), the bundled agents otherwise (`startup.ts`). After an installation the engine restarts on
the new folder (`EngineHost.reload`: the `reload` message, which the engine refuses with
`reload-refused` while it answers a request, runs an operation or has a game client open, and the
host does not send while a request is in flight; otherwise a clean stop, then `init` with the new
folder; the window sees `starting`, never a crash), never while work runs
(`agentPackManager.ts`).

**Main process.**

- *Single instance* (`requestSingleInstanceLock`): a second launch brings the window back.
- *Window*: minimum size 960 × 600, position and size remembered in `window-state.json` of the
  configuration folder (schema `WindowStateSchema`, `packages/contracts/src/windowState.ts`;
  position brought back onto a screen that still exists, centred by default if the file is missing or
  unreadable). Title bar hidden, replaced by the native overlay bar
  (`titleBarOverlay`, 36 px) in the theme's colours (`src/main/commands/titleBar.ts`).
- *IPC router* (`ipcRouter.ts`): validates the envelope, the command and the payload before relaying,
  and the result of `main` commands; the engine host (below) validates each result and
  each engine event before forwarding them. Commands whose
  owner is `main` run here (`commands/mainCommands.ts`: dialogs, opening a
  folder, external links, title bar theme, answer to closing); the others are
  relayed to the engine.
- *`mas-asset://` protocol* (`assetProtocol.ts`, D-84): the window reads PNG images through three
  hosts, and nothing else: `mas-asset://collection/<collectionId>/<zone>/<path>.png` (image of a
  collection), `mas-asset://thumbnail/<collectionId>/<sha256>.png` (128 px thumbnail, D-82) and
  `mas-asset://session/<sessionId>/<path>.png` (render of a running game session, for the
  studio). A single function, `parseAssetUrl` of `src/shared/assetUrls.ts`, reads the raw address
  segment by segment before any normalisation (`..`, `.`, device names, query,
  fragment, identifiers and port refused, 403); the window builds its addresses with the
  functions of the same file (`src/renderer/ipc/imageUrls.ts`). The folder comes from the engine; the
  path is followed through links by `safeJoinReal` of `@mas/core/safePath` and kept inside that
  folder.
- *Window security*: `security.ts` and `contentSecurityPolicy.ts` (section 7).
- *Close guard* (`closeGuard.ts`): closing during an operation is held back, the window
  receives `app.closeRequested` and answers `keep-running` or `stop-and-close` (clean engine
  shutdown, game sessions included).
- *Engine host* (`engineHost.ts`, `restartPolicy.ts`): starts the engine, relays its messages,
  restarts it after its death with a delay that doubles (500 ms to 8 s); beyond three deaths in two
  minutes it stays in the `crashed` state and waits for `engine.restart`. `reload` stops a ready
  engine that works on nothing (reload handshake) and starts it again with another `agentsDir` (D-247).

**Bridge.** `src/preload/` imports only `electron` and `@mas/contracts/ipc/channels` (constants without
zod). It exposes `window.mas` through `contextBridge`; `ipcRenderer` never reaches the page.

**Engine.** `src/engine/` loads `@mas/core`, revalidates everything it receives and runs the commands
and long operations: a single game session at a time, cancellation through `operations.cancel`,
clean shutdown on `shutdown`, and on `reload` only when nothing runs (D-247). `src/engine/testing/` is the test entry point (fake agent of
`@mas/core/testing`, synthetic jar written under `<data>/e2e-synthetic/`): it is built only
by `electron-vite build --mode e2e` and accepts only `testMode: true`; the production entry point
refuses `testMode`.

**Window.** `src/renderer/`: `styles/` (tokens, CSS of components and layout, embedded
fonts), `components/`, `layout/` (title bar, rail, context bar, inspector, activity
banner), `i18n/` (one JSON file per namespace for the single language `en`; no language setting, D-134), `state/` (state stores),
`ipc/` (typed IPC client on top of `window.mas`), `navigation/` (in-memory routes),
`shell/` (assembled structure, entry gates: start-up, first run, folder not found),
`screens/` (`firstRun/`, `libraryMissing/`, `dashboard/`, `collections/`, `settings/`, and since
wave 08 `explorer/`, `updates/`, `studio/`, `versions/`, `reports/`, then `exports/` in wave 09),
`testing/` (simulated engine, reserved for development and the trial pages) and `dev/`
(`components.html`, `app.html`: pages served by Vite, never built for production). Style rules: [UI_DESIGN.md](UI_DESIGN.md).

**Window ⇄ engine contract** (`packages/contracts/src/ipc/`, D-76): 83 commands, each with a
request schema, a result schema and an owner (`main` for 19, including the six
`appUpdate.*`: four of wave 10, `open` and `dismissFailure` of wave U2, `dialog.choosePack` of
wave U6A and `dialog.chooseMods` of wave U6B; `engine` for the other 64, `collections.delete` of D-243 and `collections.expectFailures` and `collections.unexpectFailures` of D-248 included); 7 events (`engine.status`,
`operation.updated`, `library.changed`, `library.recovered`, `studio.updated`, `app.closeRequested`,
`appUpdate.state`); 14 long operations
(`library.verify`, `collections.generate`, `collections.integrate`, `collections.discard`,
`collections.verify`, `collections.regenerate`, `updates.preview`, `versions.install`,
`cache.clean`, `exports.run` since wave 09, `versions.scan` since wave U4, `packs.import` since
wave U6A, `mods.import` since wave U6B and `versions.compare` since wave U7), which answer with an `op-…` identifier then each time send a complete
snapshot; error codes (`{ code, message, detail? }`, those of core pass through unchanged). A
new command is added to the contract first. Wave 08 added the commands of the explorer
(`explorer.search`, `explorer.asset`, `explorer.across`, `thumbnails.ensure`), of updates
(`updates.preview`, `updates.decide`, `updates.integrationSummary`, `collections.regenerate`), of the
studio (`studio.status`, `studio.log`), of reports (`reports.list`, `reports.get`), of versions
(`versions.install`, `versions.verify`; wave U4: `versions.scan`), the paths (`paths.image`, `paths.report`,
`paths.session`) and, on the `main` side, `shell.openImage` and `shell.openReport` (schemas in
`ipc/workflows.ts`).

**Export (wave 09).** The window only asks for an export; the engine writes it
(`src/engine/exportCommands.ts`, which calls the `export/` folder of `@mas/core`). The contract adds five
engine commands: `exports.profiles` (the provided profiles, then the personal ones), `exports.saveProfile`,
`exports.deleteProfile` (with confirmation), `exports.plan` (what the export would write, nothing written) and
`exports.run`, which is an **operation** of kind `export` (followed by snapshots like the others, cancellable;
it only reads the collection: it runs alongside any other operation, and only a second export of
the same collection is refused). The scope of a request (`ExportRequest`) is the whole collection, some
categories, element keys or the explorer's current search, which the engine converts into keys
(`explorerCommands.ts`). On the `main` side, `dialog.chooseFolder` takes a purpose (`library` or `export`) and
`shell.openExport` opens an export's folder or shows its ZIP file. Screens: `screens/exports/`
(panel, summary, result) opened from a collection's page and the explorer, and the "Export
profiles" section of Settings. Detail: `apps/desktop/README.md`.

**Sizes and kept outputs (wave U3).** A request may carry `sizes` (D-154), applied to the profile by
`withExportSizes` before planning. `exports.run` with `keepInStep` records a kept output in
`settings.json` once the export succeeded; `exports.kept` lists them and `exports.forget` removes
one (with confirmation). After each successful `collections.integrate`, the engine
(`src/engine/keptOutputs.ts`) exports that collection's kept outputs again, one export operation
after the other, and records each run (D-155). The studio's observer (`studioObserver.ts`) derives
the four stages of a run and the feed's tiles from the engine's reports only, and follows the
integration and that refresh for the collection of the run shown (D-157).

**Environments (wave U6A, D-210 to D-218).** Seven commands: on the `main` side
`dialog.choosePack` (a `.zip` file or a folder); on the engine side `packs.list`, `packs.import`
(an operation of kind `pack-import`, stage `importing`, cancellable, result `PackImport`),
`environment.get`, `environment.set` (with `confirm: true`, sent only from the window's confirmation,
I-6), `environment.overrides` (one page of the elements a pack overrides) and `environment.asset`
(the conflict view of one element). The engine answers them in `src/engine/environmentCommands.ts`
through `workflows/environment.ts` and the pack store: `busy` is an operation running on the
collection (an export apart) or a command holding it, and a change then is refused `locked` by core;
`environment.set` holds the collection while it writes and always sends `library.changed`. Before a
generation, an update or a regeneration of a collection that has packs, the engine checks its
environment at once when the version is installed (`assertEnvironmentReady`), else once the version
is prepared, before any launch (`backend.ts`, `gameEnvironment`), launches the environment's
instance and passes the environment in the `GameAccess`. The window (`errors.ts`, the details naming
the pack) and `mas` show one set of codes for packs: an `EnvironmentError` by its problem
(`pack-missing`, `pack-incompatible`, `pack-not-accepted`, `texture-packs`, `too-many-packs`,
`version-format-unknown`); a refused import by its `PackImportError` code (`not-found`,
`not-a-zip`, `not-a-folder`, `unreadable`, `unsafe-entry`, `encrypted`, `link`, `device-name`,
`too-many-entries`, `too-large`, `corrupt`, `nested-folder`, `no-pack-mcmeta`,
`invalid-pack-mcmeta`, `cancelled`); and `pack-unreadable` (`PackLayerError`: a filter pattern, an
overlay or a damaged kept ZIP), `pack-pattern` (`PackPatternError` alone),
`version-format-unreadable` (`VersionPackFormatError`) and `pack-record-unreadable`
(`PackRecordError`: a record that cannot be read, or a kept ZIP of another size). A studio tile of
a run with packs has the source `resource-packs` (`IMAGE_SOURCES`, D-157). Screens: `screens/environment/` (routes `environment` and `environment-asset`), opened
from a collection's page.

**Mods (wave U6B, D-219 to D-227).** Six more commands: on the `main` side `dialog.chooseMods`
(one or several `.jar` files, at most 64); on the engine side `mods.list`, `mods.import` (an
operation of kind `mod-import`, stage `importing`, cancellable, result `ModImport`: each jar kept or
refused with its code, a refused jar not stopping the others), `environment.modChecks` (the checks
of a list of mods for the collection's version, what the confirmation shows; nothing is changed),
`environment.elements` (one page of the elements of the last generation with their class, D-226)
and `environment.diagnostics` (the text of "Copy diagnostics" and the instance's logs folder,
D-227). `environment.set` carries the mods and the approval with the packs. The bridge gains
`pathForFile`, the path of a file dropped on the window (the jars dragged onto the Mods part), and
`shell.openFolder` and `paths.folder` the target `environment-logs` (the game's `logs/` of the
instance of a collection's environment). Before a generation, an update or a regeneration, the environment is
checked with its mods as with its packs, and a launch refused by the checks or failed in Fabric
Loader names the mod and the rule. The error codes add, for mods, the `EnvironmentError` problems
`mods-not-supported`, `mod-missing`, `mod-not-approved` and `mod-checks` (with the failing checks)
and the `ModImportError` codes of D-220 (`loader-not-supported` for a Forge jar among them since
wave U6C, D-229, and `several-loaders`, D-230), with `mod-unreadable` (`ModLayerError`), `mod-record-unreadable` (`ModRecordError`),
`fabric-launch-refused` (a launch Fabric Loader refused: its sentence, the log in the detail),
`environment-not-launched` and `too-many-files`. The engine answers in
`src/engine/environmentCommands.ts` (`mods.import` refuses a relative path, `invalid-path`) and
`settingsCommands.ts` (`paths.folder`); `backend.ts` builds the `ModGame` (`modGameOf`) and the
instance's mods, and `errors.ts` explains each code. The window takes a dropped file's path through
`IpcClient.pathForFile` (empty when the file is not on disk). A studio tile of a run with mods keeps
the sources of `IMAGE_SOURCES` (`vanilla`, `resource-packs`): there is no value of its own for mods.

**NeoForge mods (wave U6C, D-228 to D-234).** No new command: `mods.import` keeps NeoForge jars,
`environment.set` writes `profile.modLoader` with NeoForge mods and refuses a list of two loaders
(`wrong-loader`), and the views carry `ModSupport.modLoader`, `ModSupport.loaders` and
`profile.modLoader`. The error codes add `wrong-loader`, `several-loaders`, `neoforge-launch-refused`
(FML's sentence), `neoforge-install-failed` and `neoforge-download-failed` (`errors.ts`).
`backend.ts` uses core's `modGameOf` and `noModGame`; `prepareGame` takes the collection's
`modLoader` and prepares a NeoForge collection with its NeoForge agent (`agentLoaderOf`, the version's
own agent otherwise), with `GameAccess.modOrder` naming the agent's mod id and file. The picker of
`dialog.chooseMods` names its filter "Mods". `versions.install` still installs the version's own
agent only: NeoForge is installed at the first generation of a NeoForge collection.

**Render cache, comparator, provenance (wave U7, D-235 to D-240).** One new command,
`versions.compare` (an operation of kind `compare`, stages `preparing` then `comparing`, cancellable,
result `VersionsDiff`): `versionCommands.ts` refuses a version compared with itself, then checks the
attestation and the versions, and holds both versions so that no game starts on them (`gameVersions.ts`);
`operations.ts` counts `compare` among the operations that use the store (a cache cleaning waits) and
keeps a scan and a comparison from running together; `backend.ts` calls core's `diffVersions` with the
store's asset objects (`testBackend.ts` over the synthetic jars). `backend.ts` also passes the render
cache to every preview (`GameAccess.renderCache`, `renderCacheAccessOf`), as `mas` does
(`gameAccess.ts`). `cache.status` gains `renders` (buckets, refused buckets, entries, images, bytes,
`locked`) and `cache.clean` the part `renders`, refused while a preview holds the cache
(`minecraft/cache.ts`). `explorer.search` answers `sources` and `mods` and takes the five new filters;
`explorer.asset` answers `provenance`; `explorerCommands.ts` keeps per collection the index, the
manifest, the mods and their records and the classes of the last generation, stamped by
`index.json`, `history.json`, `resource-graph.json` and `collection.json`. `collections.get` carries
`history.environmentChanges` (core's `collectionShowOutput`). The simulated engine follows
(`testing/simulatedRenderCache.ts`, `testing/simulatedProvenance.ts`, `simulatedAssetChanges.ts`,
`simulatedSearch.ts`, `simulatedWorkflows.ts`). Screens: `screens/versions/CompareVersionsScreen.tsx`
and `compareLogic.ts` (route `versions-compare`), the cache part in `screens/settings/CacheSection.tsx`,
the cache line of `screens/updates/PlanSection.tsx`, the filters and the Provenance section in
`screens/explorer/`, the changes in the history of `screens/collections/CollectionScreen.tsx`.

**Window routes** (`src/renderer/navigation/navigation.ts`, D-86): a union of eighteen
screens (`environment` and `environment-asset` since wave U6A, `versions-compare` since wave U7); a route may carry what the screen opens (explorer filter, collection of the updates,
reports filter), and the screen is remounted from scratch when these fields change
(`routeKey`). Comparison, an element's history, the review of an update, a session's log
and a report are full pages, not overlaid windows.

**Boundaries** (ESLint rule `mas/boundaries`, `scripts/eslint/mas-plugin.mjs`):

| Folder | May import |
|---|---|
| `src/main/` | `electron`, `@mas/contracts`; from `@mas/core`, only `@mas/core/paths`, `@mas/core/safePath` and `@mas/core/hosts` (the allow-list of the agents packs' downloads, D-247) |
| `src/preload/` | `electron` and `@mas/contracts/ipc/channels`; the rest as `import type` |
| `src/engine/` | `@mas/core`; `@mas/core/testing` only from `src/engine/testing/` |
| `src/renderer/` | `@mas/contracts` and `src/shared/`; neither Electron, nor Node, nor `@mas/core` |
| everywhere | never `@mas/cli` or `@mas/sdk`; no relative import that leaves `apps/desktop/src` |

The rule `mas/no-literal-ui-text` forbids any hard-coded text in the window (outside
`src/renderer/dev/` and tests).

**Language.** The interface is English only (D-134). The texts stay in i18next translation files
(`src/renderer/i18n/locales/en/<namespace>.json`), one file per namespace; `resources.ts` declares the
single locale `en` (`APP_LANGUAGE`) and reads only `locales/en/`, and there is no language setting
(U1 removed the last multi-language residues; an old `language` key in `settings.json` is still read
and ignored).

**Folders**: configuration `%APPDATA%/Cubefolio` (this is also Electron's `userData`), data
`%LOCALAPPDATA%/Cubefolio`, library
`Documents/Cubefolio Library` by default; `MAS_CONFIG_DIR`, `MAS_DATA_DIR` and
`MAS_LIBRARY_DIR` override them (tests, trials). The agent jars are not in the repository:
`scripts/release/stageAgents.mjs` places those of `agents/dist/agents.json` in
`.mas-data/release/agents/`, and electron-builder copies them into `resources/agents/` of the package.

**Differences from the original plan.** The plan placed the window in `src/renderer/src/…`; the
code places it directly in `src/renderer/`. Translations are split by namespace
(`locales/<language>/<namespace>.json`) rather than in a single file per language.

## 4. Data on disk

Three distinct locations, never mixed.

```text
%APPDATA%\Cubefolio\            Light settings (Electron's userData folder)
  settings.json, window state

%LOCALAPPDATA%\Cubefolio\         Heavy data, rebuildable (except environments\)
  minecraft\   versions\ libraries\ assets\  Shared store, official layout;
               mas-loader-profiles.json      which loader profile belongs to which version
  runtimes\    <Java component>\             Mojang Java runtimes (.mas-runtime.json written last)
  instances\   <version>__<family>\          Isolated instance (wave 02):
                 game\                       game folder: options.txt, mods\ (the agent only),
                                             saves\ (studio world), logs\, crash-reports\
                 natives\                    natives extracted at launch
                 instance.lock               lock: one session at a time per instance
               <version>__<family>__env-<12 hex>\  Instance of an environment (wave U6A, D-215): the
                                             same, plus game\resourcepacks\ (copies of its packs,
                                             cubefolio-<16 hex>.zip, checked at every launch)
                                             and, with mods (wave U6B, D-223), game\mods\ holding
                                             the agent and copies of its mods,
                                             cubefolio-mod-<16 hex>.jar; with NeoForge mods
                                             (wave U6C) the family is a neoforge-* one and
                                             game\config\ holds fml.toml and
                                             neoforge-client.toml (D-233)
  environments\ packs\<sha256>.zip, .json    Resource packs imported (wave U6A, D-210): kept by
                                             SHA-256, never deleted, not downloadable again
               mods\<sha256>.jar, .json      Fabric and NeoForge mods imported (waves U6B and
                                             U6C, D-220, D-230): kept the same
               mods\nested\<sha256>.jar      way; the jars nested in them, by their own SHA-256
  sessions\    <id>\                         session.log, game.log; session.json (manifest
                                             mas-session/1), images\, rejected\,
                                             contact-sheet.html (wave 03);
                                             session.lock: held by a render (D-120)
  references\  <version>\                    Local reproducibility references (wave 03)
  thumbnails\  <collection>\<sha[0..2]>\     128 px thumbnails, one per image, named by the fingerprint
               <sha256>.png                  of their source (wave 08, D-82); never in the library,
                                             never deleted automatically
  render-cache\ buckets\<bucketId>.json      Render cache shared across collections (wave U7,
               images\<sha[0..2]>\<sha256>.png  D-235): one bucket per exact rendering context,
               locks\                        images by SHA-256; never in a library
  catalog\     version_manifest_v2.json      Copy of Mojang's version manifest (wave 02)
               asset-changes.json            Results of the asset comparisons (wave U4)
               asset-indexes\<sha1>.json     Asset indexes of the compared versions, by fingerprint
  agent-packs\ <appVersion>\<generatedAt>\   Capture agents published after the release (D-247):
                                             agents.json, its .sig and the jars, checked at
                                             every start; only the folder in use is kept
  logs\        main.log, main.1.log          Log of the main process and of the engine (D-109): 1 MiB, one previous file kept

<Chosen library folder>\                     Default: Documents\Cubefolio Library
  library.json
  collections\<id>\  LIBRARY\ NEW\ UPDATED\ ARCHIVE\ REPORTS\ METADATA\ TEMP\
```

- The three locations are computed by `platform/paths`, **not by Electron**: the command
  line and the application therefore read the same `settings.json` (licence attestation, library
  folder, default settings).
- In development and in tests, the `MAS_DATA_DIR` variable replaces `%LOCALAPPDATA%\…` (for example
  `.mas-data/`, ignored by Git), `MAS_LIBRARY_DIR` replaces the library folder and
  `MAS_CONFIG_DIR` replaces the settings folder.
- `sessions\` grows without limit: nothing in it is deleted automatically. Its size is given by
  `mas cache status` and Settings › Cache. It is emptied with `mas cache clean --sessions --yes`, refused
  while a render holds a session (D-120).
- `environments\` is not a cache part: `mas cache clean` and Settings › Cache never touch it. A pack
  removed from there by hand makes the collections that use it refuse to render (`pack-missing`)
  until the same pack is imported again; a mod or one of its nested jars likewise (`mod-missing`).
  Each environment instance takes the room of an instance plus its packs and mods, and is listed
  and cleaned with the other instances.
- `render-cache\` is the cache part `renders`: Settings › Cache and `mas cache clean --renders` empty
  it (except `locks\`), refused while a preview uses it; nothing in it is deleted automatically. A
  preview reads it only for a bucket whose key matches exactly, checks a sample of what it serves by
  rendering it again, and copies what it serves into the collection's staging area (D-235;
  [ASSET_FORMAT.md](ASSET_FORMAT.md), A.9).
- Uninstalling removes the application, not the data or the library.
- The library detail is in [ASSET_FORMAT.md](ASSET_FORMAT.md).

## 5. How a generation runs

```text
1. Profile          The collection provides version, categories, render settings.
2. Preparation      minecraft/ (prepareVersion): the agent of the exact version is chosen, otherwise
                    refusal before any download; then the version, its loader, its
                    libraries, its resources and its Java are present and verified;
                    the isolated instance is locked and receives the agent's jar alone.
                    With resource packs (wave U6A): the environment is resolved first
                    (every pack kept, compatible or accepted, within the version's limit),
                    and the environment's own instance receives its packs and their
                    options.txt lines.
                    With Fabric mods (wave U6B): the mods are checked against the
                    version, its Fabric Loader and its Java (D-222) and must be approved
                    (D-225); the instance's mods\ receives the agent and the mods.
                    With NeoForge mods (wave U6C): the version's NeoForge agent is chosen,
                    NeoForge installed in the store (its installer's processors run with
                    the version's Java, D-233), and the mods checked by FancyModLoader's
                    rules (D-231).
3. Launch           session/ opens the local server (127.0.0.1, single-use token), launches the
                    client with the -Dmas.* properties, waits for hello and answers welcome.
4. Studio           The agent enters the studio world and sends ready; its capabilities are
                    in the hello.
5. Enumeration      The agent sends the list of elements. The engine crosses it with the profile.
6. Planning         diff/ decides what to render: everything (first generation) or only what is
                    needed (update, D-11). Since wave U7, when a bucket of the shared
                    render cache matches the exact context, the eligible elements are
                    served from it and a sample of them is rendered again to check
                    them byte for byte (D-235).
7. Render           The engine sends jobs in batches; the agent renders, computes the
                    transparency, writes the PNG into the session folder, answers.
8. Check            The engine checks each image (dimensions, not empty, content not cut off,
                    no missing texture) and computes its fingerprint.
9. Staging area     Images go into NEW/ and UPDATED/, with the plan and the report.
10. Integration     After validation: transaction to LIBRARY/, archive, new index.
11. Shutdown        The engine sends shutdown and waits for bye or for the game to exit; failing that, it
                    kills the game's process tree and logs it. The instance lock is
                    released when the game exits.
```

Wave 02 implemented steps 2, 3, 4 and 11 (`mas session smoke`); the others arrived with waves
03 to 06.

A first generation follows the same path: everything is `new`, and integration remains an
explicit step (I-6). With a matching bucket of the render cache, a first generation enumerates first
and then renders only what the cache does not serve, plus the check sample.

## 6. Failures and recovery

| Failure | Behaviour |
|---|---|
| The client crashes or freezes (no more heartbeat) | The session goes to error, the process is killed, the jobs not done remain pending. Resuming restarts a client and continues. |
| A render fails | The job is marked `failed` with the reason. The session continues. The report lists the failures. No replacement image. |
| Three crashes on the same element | The element is quarantined for the session and reported. |
| The application closes during a generation | The session state is on disk; at restart, a resume is offered. |
| Cut during an integration | The journal is replayed or rolled back at start-up (D-12). |
| Version not supported by an agent | `UnsupportedVersionError` before any download and any launch: version, expected family, built versions, what to do. |
| Download cut or file damaged | The partial `.part` file is kept and resumed (`Range`); a wrong fingerprint deletes it; three attempts per URL, then the next URL; in the end, `DownloadError` with the list of attempts. Nothing is installed without a verified fingerprint. |
| Offline | The version catalogue falls back to its dated copy, with a warning; loader profiles and Java runtimes already installed are read back from disk. Open point: a loader library without SHA-1 in its profile makes the `.sha1` file be requested at each installation, even if already present; an offline restart is therefore not guaranteed. |
| Instance already in use | `InstanceLockedError`; a lock left by a dead process on the same machine is taken over, with a warning. |
| Mods refused or failed (wave U6B) | Before any launch, a mod no longer kept, not approved or failing a check of level error refuses the render with the mod and the rule (`EnvironmentError`, D-222, D-225). A launch Fabric Loader stops is read from the game's log (`readFabricLog`) and named; nothing is rendered and the collection is unchanged. "Copy diagnostics" gives the whole state (D-227). A launch FancyModLoader refuses (wave U6C) is seen in the log while the game starts, the game stopped and FML's sentence named (D-233). |
| The engine dies during a session | On the engine side, the exit hooks kill the game's tree; if the engine is killed without being able to react, the agent's watchdog closes the game, then `Runtime.halt(70)` after 15 s. No orphan Java. |
| Disk full | Space checked per volume before any download (`InsufficientSpaceError`, margin of 256 MiB); check before generation (later); clear error during, without corruption (atomic writes). |

## 7. Security

Summary; the detail is in [SECURITY.md](../SECURITY.md).

- Isolated window, IPC validated by schema, no remote content loaded. Settings checked in the
  code of `apps/desktop/src/main/`:
  - `webPreferences` (`security.ts`): `contextIsolation`, sandbox, neither Node nor `<webview>`,
    `webSecurity`, mixed content refused, `devTools` only in development;
  - a single permission granted, writing to the clipboard, to the main frame of an entry
    page; no other (camera, notifications, devices), no download;
  - library folder refused if it is a network folder, a drive root, inside `.minecraft` or inside the
    application folders (`src/engine/folderPolicy.ts`);
  - any request that does not target the window's files (`out/renderer`), `data:`, `blob:`,
    `mas-asset:` or, in development, `devtools:` and the local Vite server is cancelled;
  - navigation limited to the window's entry pages (a reload), redirects and new
    windows refused; links to the Internet go through the `shell.openExternal` command;
  - content security policy (`contentSecurityPolicy.ts`): `default-src 'none'`,
    `script-src 'self'`, no remote source; the one in `index.html` is the production
    policy (a test compares them), the development one adds only what Vite needs.
    `frame-ancestors` is not there: a `meta` element cannot carry it, and the window is
    never framed;
  - `mas-asset://`: PNG images through three hosts only (`collection`, `thumbnail`, `session`),
    GET method only, path guarded by `safeJoinReal` (section 3.6);
  - bridge: `window.mas` alone, without `ipcRenderer`; the main process and the engine revalidate
    each message; the development server is loaded only outside a packaged application and at
    a local address;
  - Electron fuses set at packaging (`apps/desktop/electron-builder.yml`, D-107):
    `runAsNode`, `enableNodeOptionsEnvironmentVariable` and `enableNodeCliInspectArguments`
    turned off; `enableCookieEncryption`, `enableEmbeddedAsarIntegrityValidation` and
    `onlyLoadAppFromAsar` turned on.
- Downloads only from official hosts (allow-list), fingerprints verified.
- Archive reading protected against outgoing paths and abusive sizes. An imported resource pack is
  untrusted input: a ZIP is checked as a whole (names, links, encryption, entry count, real sizes)
  on the copy that is kept, a folder is walked without following any link or junction (D-210).
  An imported mod is untrusted input in the same way (its jar and the jars nested in it, D-220),
  and more: once launched, a mod is code that runs with the user's rights. Cubefolio checks what a
  mod declares, not what it does; the environment instance isolates the user's own Minecraft
  (I-3), it is not a sandbox. The first launch of a set of mods therefore needs the owner's
  approval after a warning that says so (D-225), and no mod is ever downloaded.
- Protocol server bound to `127.0.0.1`, single-use token per session.
- No account sign-in (D-06). No embedded secret.

## 8. What the architecture makes possible later

| Evolution | Extension point already planned |
|---|---|
| Resource packs | Done in wave U6A (D-210 to D-218): the profile lists the packs, the environment's own instance loads them, the fingerprints read the winning file of each dependency. |
| Fabric mods | Done in wave U6B (D-219 to D-227): the profile lists the mods beside the packs, the mods' layers sit between the packs and the jar when a mod loads mod resources (`layerResources`), `mods/` of the environment instance is synchronised instead of emptied, the index has a source kind `mod`. |
| NeoForge mods | Done in wave U6C (D-228 to D-234): one loader per collection (`profile.modLoader`), NeoForge agents sharing the Fabric families' code, NeoForge installed by Cubefolio from its installer, FancyModLoader's rules for the checks and the layers. |
| Forge mods | Not supported (D-229): a Forge jar is recognised and refused at import. Adding Forge would take its own installer, hosts, agents and checks, as NeoForge did. |
| Equipment, saddles, held items, poses | The entity render job carries a `staging` field (equipment, pose) ignored in version 1. |
| Several viewing angles | The camera is a named preset of the job; adding one does not change the protocol. |
| Animations | The job carries a frozen `tick`; a sequence is a list of jobs. |
| Other systems (Linux, macOS) | The engine uses only `platform/` for paths and processes. |
| Modded content | Identifiers always keep their namespace. |

# Minecraft: catalog, verified installation, Java, instances and processes

This folder prepares a Minecraft version for a session: it reads the official version catalog,
chooses the capture agent, installs the game, its loader and its Java while verifying every file,
prepares an isolated instance and launches the game process. It does not talk to the agent: that is
the role of `session/` (`session/README.md`).

| File | Role |
|---|---|
| `types.ts` | Interfaces frozen before the wave 02 packages: `Downloader`, `VersionCatalog`, `JavaRuntimes`, `MinecraftRuntime`, `InstanceManager`, `GameProcess`, their data, `UnsupportedVersionError`, `InstanceLockedError`. Changing one is a coordination decision. |
| `officialHosts.ts` | Host allowlist (`OFFICIAL_HOSTS`) and `assertOfficialUrl` |
| `download.ts` | `createDownloader`: the engine's only network access; files verified by SHA-1, resumption, bounded parallelism, disk space |
| `versionCatalog.ts` | `createVersionCatalog`: Mojang's `version_manifest_v2.json` manifest, disk cache, offline fallback; `selectVersions`, `findVersion` |
| `families.ts` | `expectedFamily`: **names** the family that would cover a version, for the refusal message and the support status. Never chooses an agent. Families from `legacy-1.0-1.2` (1.0) to `fabric-26`; a version before the oldest first version the catalog knows (alphas, betas) has none; every version, snapshots included, is named by its release date (a weekly snapshot released while the previous line was still patched gets that line's family, D-158, D-191). Wave U6C (D-228): `expectedFamily(v, snapshot, 'neoforge')` names the NeoForge family of the same versions (`NEOFORGE_FAMILIES`: `fabric-1.20.5-1.21.1` → `neoforge-1.20.5-1.21.1`, and so on up to `neoforge-26`), null before 1.20.5 |
| `agentCatalog.ts` | `loadAgentCatalog`: reads `agents/dist/agents.json`, chooses the agent by exact version, verifies its jar (SHA-256 and size); `problemOf` says why a listed agent cannot be used (jar missing or modified), hashing the jar again only when its size or date changed. Wave U6C (D-228): a version has its own agent (Fabric or Ornithe) and at most one NeoForge agent; `choose(v)` takes the first, `choose(v, 'neoforge')` the NeoForge one (refused before any download when there is none, naming the NeoForge family, never the Fabric agent instead); `agentsOf(v)` lists both, unverified, for the views. A manifest giving one version to two agents of one kind is refused |
| `versionSeries.ts` | `versionSeries(versions)`: built once over Mojang's list, answers `seriesOf`, `isAprilFools`, `previousOf`, `versionsOf`, `scanPairs`: the series of a version and the version it is compared with (wave U4, D-158, D-159; pure) |
| `versionSupport.ts` | `supportOf`: `supported`, `partial`, `not-yet` or `error`, with its reason; `canRender` (wave U4, D-158; pure) |
| `versionAssets.ts` | `fetchVersionAssets`: the version file and client jar into the store, the asset index into `catalog/asset-indexes/`, only what is missing, through the `Downloader` (wave U4, D-159) |
| `installer.ts` | `installGame`, `readInstallStatus`: version file, loader profile, client jar, libraries, resource index and objects, all through the `Downloader`. Does not import `@xmcl`. Step 2 sends the `neoforge` loader to `neoforgeInstaller.ts` (wave U6C); its status counts the NeoForge profile only with a valid install record, and adds the record's files to the libraries |
| `loaderInstaller.ts` | Fabric and Ornithe profiles: downloaded from the loader's `meta` server, validated, inheritance fixed, written to the store. Ornithe knows Mojang's 1.0 as `1.0.0` (`ORNITHE_IDS`, D-201): its profile is asked under that id and its parent `1.0.0-vanilla` read as 1.0. NeoForge has no meta server (`loaderProfileUrl('neoforge')` throws); `checkLoaderSpec` and `recordLoaderProfile` (the index entry, same bytes for Fabric and Ornithe) are shared with it |
| `neoforgeInstaller.ts` | Wave U6C (D-233): `installNeoForgeProfile`, `readNeoForgeInstallState`. The installer jar from `maven.neoforged.net` (`NEOFORGE_MAVEN`; SHA-1 from the `.sha1` next to it, D-31), its `install_profile.json` and `version.json` read through `openArchive` and validated; the vanilla client jar and every install-profile library through the `Downloader` with their SHA-1; `DOWNLOAD_MOJMAPS` replaced by the version's `client_mappings` downloaded with the SHA-1 of the version file; the other client processors planned as the official installer does (`artifactPath`, `replaceTokens`, ported from `legacyinstaller` 3.0.48) and run with the version's Mojang Java (`spawnNeoForgeProcessor`: no shell, `NEOFORGE_PROCESSOR_JVM_ARGS` pointing Java's proxies at `127.0.0.1:9`, 20 min at most, `NEOFORGE_PROCESSOR_TIMEOUT_MS`); only known tools and tasks run, nothing outside the store; each output recorded with its size and SHA-256 (`NeoForgeInstallRecordSchema`, `mas-neoforge-install.json`), the index entry written last. A matching record runs nothing again |
| `neoforgeLog.ts` | Wave U6C (D-233): `readNeoForgeLog`: what a game log says of FancyModLoader 3 to 12 (its version line from FML 10, the "Mod List" from FML 4, the errors with their exact lines: missing or optional dependency, incompatible mod, duplicate mod, ordering cycle, broken file, language loader, Jar-in-Jar, class loading, mod construction, mixin, feature bounds; `NEOFORGE_LOG_ERROR_KINDS`) and `refused`; `neoforgeFailureMessage` (FML's sentence, at most 500 characters); `neoforgeLogTail` (for "Copy diagnostics"); `mayHoldNeoForgeRefusal`. Formats read from FML's own code, in Mojang's log layout and FML's |
| `minecraftRuntime.ts` | **The only file in the repository that imports `@xmcl`** (D-05, ESLint rule `mas/boundaries`): reads the version files (inheritance, libraries, natives), extracts the natives, lays out the legacy assets, builds the command line. Wave U6C (D-233): `checkIgnoredGameJar` refuses a NeoForge 20.6 to 21.8 launch (BootstrapLauncher) whose classpath holds the vanilla client jar under a name `-DignoreList` does not cover |
| `legacyAssets.ts` | `layOutLegacyAssets`: before each launch, the objects of a `virtual` asset index are copied by name into `<store>/assets/virtual/<id>/`, those of a `map_to_resources` index into the instance's `game/resources/` (before 1.7.3 the game reads them by name); each copy checked by SHA-1, written atomically, kept when right, nothing deleted; an index with neither flag writes nothing; an index that is not JSON stops the launch with its file named (wave U5B, D-187) |
| `legacyClasspath.ts` | `classpathLibraries`: the classpath of a launch leaves out `org.ow2.asm:asm-all` (ASM 4.1 of the version files before 1.8) when the profile has `org.ow2.asm:asm` (the loader's ASM 9), which Fabric Loader refuses side by side; the install plan is unchanged (wave U5B, D-191) |
| `javaRuntimes.ts` | Mojang's Java runtimes in `<data>/runtimes/<component>/`, never the system's Java; `javaRequirementOf` |
| `instanceManager.ts` | Isolated instances per version and family pair, lock, `mods/` reduced to the agent alone, `options.txt` per family (option names of the era), the language code per version (`languageCodeFor`: `en_US` before 1.11, `en_us` after, D-164), with the game's data version (`version:`) when the file has none; graphics backend from `MAS_GRAPHICS_BACKEND` (`default`, `opengl`, `vulkan`; `opengl` by default) for `fabric-26` (D-124). Wave U6A (D-215): a collection's environment gets its own instance `<version>__<family>__<env-id>` (`instanceFolderName`); its `game/resourcepacks/` holds exactly the environment's packs, each copied from `<data>/environments/packs/<sha256>.zip` to `cubefolio-<16 hex>.zip`, checked by SHA-256 and copied again only when missing or different, every other entry removed; the pack lines are written at every launch. Without an environment, folder and `options.txt` are unchanged, byte for byte. Wave U6B (D-223): `game/mods/` holds the agent and the environment's mods, each copied from `<data>/environments/mods/<sha256>.jar` to `cubefolio-mod-<16 hex>.jar` (`instanceModFileName`), checked by SHA-256, kept when right, written atomically; every other entry Fabric Loader would load (`isFabricModFileName`: a regular file, or a link to one, whose name ends with `.jar` and does not start with a dot, as `DirectoryModCandidateFinder` reads mods/) is removed, anything else is left and logged as a warning. The game alone and a packs-only environment keep the agent alone, as before; an environment with mods but no pack writes no pack line. Wave U6C (D-233, D-234): a NeoForge instance (`loader: 'neoforge'`, a `neoforge-*` family; any other pairing is refused) applies FancyModLoader's rule to `mods/` instead (`isNeoForgeModFileName`: a name whose lower-cased form ends with `.jar`, hidden files included, loaded when it is a regular file once links are followed); its `config/fml.toml` and `config/neoforge-client.toml` are written whole before a launch when their text differs, as NeoForge saves them for the version (`neoforgeConfigFiles`, `NEOFORGE_CONFIG_FILES` per version, an `InstanceError` for another version: no early window, no update check, load warnings logged instead of shown, `dependencyOverrides = {}` from FML 4.0.45, the `[client]` table on 20.6); its `options.txt` lists `mod_resources` just above `vanilla`, below the packs (`withModResources`). The presets of the `neoforge-*` families are those of their Fabric families |
| `resourcePackOptions.ts` | `resourcePackOptions(version, packs)`: the `options.txt` values that select the packs (top first) in the version's own option names (D-214), read from the game's code: `skin:<file>` (one pack, 1.6.1 to 1.6.4); `resourcePacks` as a JSON list of file names, lowest priority first, with `incompatibleResourcePacks` (1.7.2 to 1.12.2; read from 1.8.9, ignored before); the same with the ids `vanilla` and `file/<file>` (1.13 on). Refuses the texture-pack era (before 1.6.1, D-213), two packs in 1.6.x and a version between the eras read (`resourcePackOptionsEra`); `instancePackFileName` |
| `gameProcess.ts` | `startGame`: process without a shell, output in a log, tree killed, crash evidence: crash report, then hs_err file, then (wave U6B, D-227) a Fabric Loader refusal read from the end of `logs/latest.log` written during the launch (`fabric-loader`, the loader's own sentence), otherwise the exit code. Wave U6C (D-233): with `loader: 'neoforge'` the game's `logs/latest.log` and output are read as they grow (every 500 ms, `watchIntervalMs`); once FancyModLoader has refused (`neoforgeLog.ts`), it gets 1 s to finish writing (`watchGraceMs`), then the game is stopped and the evidence is `neoforge-loader` with FML's sentence; `env` adds variables to the game's environment |
| `fabricLog.ts` | `readFabricLog`: what a game log says of Fabric Loader 0.20.1 (its version line, the mod tree with nested mods under their parent, the errors with their exact lines: incompatible set, missing or wrong dependency, breaks, duplicate mods, mixin apply and prepare failures, `UnsupportedClassVersionError`, a mod crashing on start); `fabricFailureMessage`; `fabricLogTail` (the loader and error lines of a log, bounded, for "Copy diagnostics"); `readLogTail` (the last 512 KiB of a file). Formats read from the loader's own code (D-227) |
| `offlineProfile.ts` | Offline profile (D-06): name `MAS`, UUID v3 of `OfflinePlayer:MAS` |
| `versionSetup.ts` | `prepareVersion`: the order that upholds the invariants (below); `{ loader: 'neoforge' }` for a collection with NeoForge mods (wave U6C) |
| `services.ts` | `createMinecraftServices`: assembles everything on a data folder; `dataFolders`, `defaultAgentsDir` |

`session/gameLauncher.ts` (in `session/`) connects this folder to the session: locked instance,
command line with the `-Dmas.*` properties, watched process, lock released when the game exits. A
`fabric` launch also gets `-Dfabric.noGui=true` (`loaderJvmArgs`, D-227): a launch Fabric Loader
refuses exits with code 1 instead of waiting on its error window. A `neoforge` launch (wave U6C,
D-233) asks the instance for NeoForge's `mods/` rule and starts the game with `loaderStartOptions`:
the watch of FancyModLoader's refusal, and from NeoForge 26.3 (FML 12) the variable `CI=true`, which
makes FML print its error and exit instead of opening a dialog.

## Data on disk (`dataFolders`)

```text
<data>/                            MAS_DATA_DIR, otherwise %LOCALAPPDATA%\Cubefolio
  minecraft/                       shared store, official layout
    versions/<id>/<id>.json, <id>.jar
    libraries/  assets/indexes/  assets/objects/  assets/log_configs/
    assets/virtual/<id>/           objects of a `virtual` asset index, by name (legacyAssets.ts)
    mas-loader-profiles.json       which profile belongs to (loader, game version, loader version);
                                   for NeoForge `neoforge/<mc>/<v>`, written last (wave U6C)
    versions/neoforge-<v>/         NeoForge's profile (neoforge-<v>.json), its install record
                                   (mas-neoforge-install.json), the processors' log
                                   (mas-neoforge-processors.log), installer-data/ (files the
                                   install profile takes out of the installer jar)
    libraries/net/neoforged/neoforge/<v>/neoforge-<v>-installer.jar, the install-profile libraries
                                   and the processors' outputs, in the Maven layout
  runtimes/<component>/            a Mojang Java runtime, .mas-runtime.json written last
  instances/<version>__<family>/   the game alone, shared by its collections
    game/                          game folder: options.txt, mods/, saves/, logs/, crash-reports/,
                                   resources/ (objects of a `map_to_resources` index)
    natives/                       natives extracted for the launch
    instance.lock                  instance lock
  instances/<version>__<family>__<env-id>/  one per environment (D-215), the same layout, and
    game/resourcepacks/            the environment's packs, cubefolio-<16 hex of the SHA-256>.zip
    game/mods/                     the agent and the environment's mods, cubefolio-mod-<16 hex>.jar
  instances/<version>__neoforge-<range>__<env-id>/  an environment with NeoForge mods (wave U6C),
    game/config/                   fml.toml and neoforge-client.toml, as NeoForge saves them for
                                   the version, rewritten before a launch only when they differ
  environments/packs/<sha256>.zip  resource packs kept by Cubefolio (environments/), never in the cache
  environments/mods/<sha256>.jar   mods kept by Cubefolio (D-220, D-230)
  sessions/<id>/                   session.log, game.log, agent outputs
  catalog/version_manifest_v2.json copy of the version manifest
  catalog/asset-changes.json       results of the asset comparisons (workflows/versionScan.ts)
  catalog/asset-indexes/<sha1>.json  asset indexes of the compared versions, by their SHA-1
```

All paths go through `safeJoin` (`platform/safePath.ts`): a name coming from a manifest or an archive
never leaves the intended folder.

## Preparing a version (`prepareVersion`)

1. **Agent first.** `agents.choose(version)`: the agent that lists exactly this version, its jar
   verified. Without an agent: `UnsupportedVersionError` **before any download** (I-1, D-28), with the
   version, the expected family (`expectedFamily`, from the catalog) and the steps to follow. With
   `{ loader: 'neoforge' }` (wave U6C), `agents.choose(version, 'neoforge')`: the version's NeoForge
   agent, refused the same way when there is none.
2. **Game and loader.** `runtime.install(version, agent.entry.loader)` (`installGame`):
   1. version file, with the SHA-1 of Mojang's catalog;
   2. loader profile (reused without a request if already valid in the store); for NeoForge, the
      installer, its libraries and its processors (`neoforgeInstaller.ts`, D-233), reused without a
      request or a processor when its record matches;
   3. client jar, then libraries (SHA-1 of the version file, otherwise of the profile, otherwise of
      the `.sha1` file published next to it on the same official Maven repository, otherwise
      `MissingChecksumError`, D-31);
   4. log configuration and resource index, then the objects the index lists.
3. **Java.** `javaRuntimes.ensure(game.javaComponent)`: the component requested by the `javaVersion`
   field of the version file; a file without this field (1.8) requests `jre-legacy` (Java 8).

A second run downloads nothing: a file already present with the right size and the right SHA-1 is
kept; a damaged file is deleted and downloaded again. Zero-byte files (SHA-1 of the empty content)
are created in place, without a request.

## Default values

| Value | Default | Where |
|---|---|---|
| Validity of the cached catalog | 10 min (`DEFAULT_CATALOG_TTL_MS`) | `versionCatalog.ts` |
| Simultaneous downloads | 8 (`concurrency`) | `download.ts` |
| Attempts per URL | 3 (`attemptsPerUrl`), pause of 300 ms × (n − 1) before attempt n | `download.ts` |
| Request inactivity | 30,000 ms without data: request cut (`idleTimeoutMs`) | `download.ts` |
| Redirects | 5 at most (`MAX_REDIRECTS`), each checked against the allowlist | `download.ts` |
| Disk space margin | 256 MiB on top of the bytes to download, per volume (`DISK_SPACE_MARGIN_BYTES`) | `download.ts` |
| Text document (manifest, profile) | 16 MiB at most (`MAX_TEXT_BYTES`) | `download.ts` |
| Final rename blocked (antivirus: `EBUSY`, `EPERM`, `EACCES`) | 8 attempts, pause of 100 ms × n | `download.ts` |
| Progress events | one every 100 ms at most, the last one always sent | `download.ts` |
| Natives extraction | 500 entries, 64 MiB per entry, 256 MiB in total | `minecraftRuntime.ts` |
| Archive reading (outside natives) | 20,000 entries, 256 MiB per entry, 1 GiB in total (`DEFAULT_ARCHIVE_LIMITS`) | `platform/archive.ts` |
| Unreadable lock | considered being created for 10,000 ms, taken over afterwards | `platform/lock.ts` |
| Game output | 1,000 ms to drain stdout and stderr; `kill()` fails if the process is still alive after 10,000 ms | `gameProcess.ts` |
| Game memory | 2,048 MB (`DEFAULT_GAME_MEMORY_MB`) | `session/gameLauncher.ts` |
| Game window | 854 × 480 (`DEFAULT_GAME_WINDOW`) | `session/gameLauncher.ts` |
| Player | `MAS`, dummy access token `0`, type `legacy`, launcher `MAS` | `offlineProfile.ts`, `minecraftRuntime.ts` |

## Official hosts

`OFFICIAL_HOSTS` (`officialHosts.ts`): exact names, never by suffix.

| Source | Hosts |
|---|---|
| Mojang: manifests, version files, jars, indexes, Java runtimes | `piston-meta.mojang.com`, `piston-data.mojang.com`, `launchermeta.mojang.com`, `launcher.mojang.com` |
| Mojang: libraries and resource objects | `libraries.minecraft.net`, `resources.download.minecraft.net` |
| Fabric | `meta.fabricmc.net`, `maven.fabricmc.net` |
| Ornithe (loader of the families up to 1.14.4, from wave 01) | `meta.ornithemc.net`, `maven.ornithemc.net` |
| NeoForge (wave U6C, D-233): installers and the libraries their profiles list | `maven.neoforged.net` |

Eleven hosts, nothing else (D-37, amended by D-233): the real installations of 26.3 and 1.8 contact
no other, and the real NeoForge installations of 1.21.1 and 1.21.11 contacted only
`piston-meta.mojang.com`, `piston-data.mojang.com`, `libraries.minecraft.net` and
`maven.neoforged.net`. A new loader or repository is added by a reviewed change to this file, never
at run time. A URL is refused (`DisallowedHostError`) if it is not `https`, carries a credential or a
port, or targets another host. The check happens at every request and every redirect (redirects are
followed by hand). The known loaders are `fabric`, `ornithe` and `neoforge` (`AGENT_LOADERS`). A
NeoForge processor never downloads: Mojang's mappings, which the official `DOWNLOAD_MOJMAPS` would
fetch unchecked, are downloaded by the `Downloader` with the version file's SHA-1.

## Agents folder

`MAS_AGENTS_DIR` replaces the folder of built agents; without it, the repository's `agents/dist/`
(development, command line). A missing `agents.json` gives an empty catalog with the instruction
`npm run agents:build` (`notice`); an invalid manifest, or two agents for the same version and kind
(two NeoForge agents, or two others), is refused.

## Errors

| Error | Cause |
|---|---|
| `UnsupportedVersionError` | No agent built for this exact version |
| `UnknownVersionError` | Version absent from Mojang's manifest |
| `AgentCatalogError` | `agents.json` unreadable or invalid, jar missing or modified |
| `CatalogUnavailableError` | Neither network nor cached copy for the manifest |
| `DisallowedHostError` | URL outside the allowlist, not `https`, with a credential or port |
| `DownloadError` | File impossible to obtain verified; list of attempts (`attempts`) |
| `InsufficientSpaceError` | Not enough space on a volume, before any request |
| `MissingChecksumError` | File without a known SHA-1: never installed |
| `LoaderProfileError` | Unknown loader, invalid profile or one inheriting from another version |
| `NeoForgeInstallError` | NeoForge installer or profile not as expected, an unknown processor tool or task, an argument or output outside the store, a processor that failed or timed out (its log named), an output missing or empty (wave U6C) |
| `JavaRuntimeError` | Component missing for the platform, invalid manifest, dangerous path, `java.exe` missing |
| `InstanceLockedError` | Instance already in use (holder's pid when readable) |
| `InstanceError` | Instance impossible to prepare: invalid version, family or environment id, client jar missing, a resource pack or mod no longer kept or not matching its SHA-256, the agent jar missing, pack options refused (texture packs before 1.6.1, two packs in 1.6.x, a version between the eras read) |
| `UnknownFamilyError` | No `options.txt` preset for the family (known: `fabric-26`, `fabric-1.21.5-1.21.11`, `fabric-1.21.2-1.21.4`, `fabric-1.20.5-1.21.1`, `neoforge-26`, `neoforge-1.21.5-1.21.11`, `neoforge-1.21.2-1.21.4`, `neoforge-1.20.5-1.21.1`, `fabric-1.19.3-1.20.4`, `fabric-1.17-1.19.2`, `fabric-1.15-1.16`, `legacy-1.13-1.14`, `legacy-1.9-1.12`, `legacy-1.8`, `legacy-1.7`, `legacy-1.6`, `legacy-1.3-1.5`, `legacy-1.0-1.2`) |
| `GameStartError` | Process impossible to create (executable missing, log not writable) |
| `GraphicsBackendError` | Unknown `MAS_GRAPHICS_BACKEND` value, or `vulkan` for a family that only renders with OpenGL |

## What remains to be proved with the real game

The tests of this folder run without Minecraft, against a local server that imitates the official
hosts (`test/minecraft/support/officialTestServer.ts`) and synthetic version files. The real
installation of 26.3 and 1.8 through `createMinecraftServices` and `prepareVersion` was done in wave
02 (D-05); the real launch was proved by the real-game tests until they were retired (D-137). Wave
U6C installed the 11 pinned NeoForge releases with the real hosts, the three installer eras
included, and captured each version for real through `mas update preview` (D-228, D-233). The
NeoForge config texts of 1.20.6 and 26.x were compared with NeoForge's saved files, not launched.

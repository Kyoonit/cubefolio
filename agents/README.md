# Capture agents

A capture agent is a mod loaded into a real version of Minecraft: it receives jobs from the engine
through the MAP protocol (`docs/AGENT_PROTOCOL.md`), has the game engine render the images and writes
the PNGs into the session folder. Target structure: `docs/ARCHITECTURE.md`, section 3.5.

## Structure

```text
agents/common              Java 8, no Minecraft class (standalone Gradle build)
  src/main/java/io/github/kyoonit/mas/
    protocol/              envelope, messages, strict JSON codec       (wave 00)
    session/  imaging/  framing/  catalog/  bridge/                    (waves 03 and 04)
agents/adapters/<family>   one standalone Gradle build per family of versions (from wave 01)
  legacy-1.0-1.2           Ornithe, Java 8: 1.0, 1.1, 1.2.1 to 1.2.5 (seven)     (wave U5B)
  legacy-1.3-1.5           Ornithe, Java 8: 1.3.1 to 1.5.2 (nine releases)       (wave U5B)
  legacy-1.6               Ornithe, Java 8: 1.6.1, 1.6.2, 1.6.4                  (wave U5B)
  legacy-1.7               Ornithe, Java 8: 1.7.2 to 1.7.10                      (wave U5B)
  legacy-1.8               Ornithe, Java 8: 1.8, 1.8.9                           (waves 01, U5A)
  legacy-1.9-1.12          Ornithe, Java 8: 1.9.4, 1.10.2, 1.11.2, 1.12.2        (waves 05, U5A)
  legacy-1.13-1.14         Ornithe, Java 8: 1.13 to 1.14.4                       (wave U5A)
  fabric-1.15-1.16         Fabric, obfuscated game, Java 8: 1.15 to 1.16.5       (waves 05, U5A)
  fabric-1.17-1.19.2       Fabric, obfuscated game, Java 16/17: 1.17 to 1.19.2   (wave U5A)
  fabric-1.19.3-1.20.4     Fabric, obfuscated game, Java 17: 1.19.3 to 1.20.4    (waves 05, U5A)
  fabric-1.20.5-1.21.1     Fabric, obfuscated game, Java 21: 1.20.5 to 1.21.1    (wave U5A)
  fabric-1.21.2-1.21.4     Fabric, obfuscated game, Java 21: 1.21.2 to 1.21.4    (wave U5A)
  fabric-1.21.5-1.21.11    Fabric, obfuscated game, Java 21: 1.21.5 to 1.21.11   (waves 05, U5A)
  fabric-26                Fabric, unobfuscated game, Java 25: 26.2, 26.3 and    (waves 01, 05, U4)
                           eleven 26.4 snapshots
  neoforge-1.20.5-1.21.1   NeoForge, Mojang's names, Java 21: 1.20.6, 1.21, 1.21.1  (wave U6C)
  neoforge-1.21.2-1.21.4   NeoForge, Mojang's names, Java 21: 1.21.3, 1.21.4        (wave U6C)
  neoforge-1.21.5-1.21.11  NeoForge, Mojang's names, Java 21: 1.21.5, 1.21.8,       (wave U6C)
                           1.21.10, 1.21.11
  neoforge-26              NeoForge, Java 25: 26.2, 26.3                            (wave U6C)
```

Fourteen Fabric and Ornithe families declare 93 versions, and four NeoForge families 11 more, one
jar each (`npm run agents:build`); a NeoForge agent shares its game version with a Fabric agent
(section "NeoForge agents"). Each family only
declares the versions proved by a real run, never its whole range: the state of each family is in
`docs/VERSION_COMPATIBILITY.md`, sections 3, 5.7, 5.8 and 7. `legacy-1.8` stays at agent 0.4.0
(D-62), the families of 1.0 to 1.7.10 start at 0.1.0, the others are at 0.5.0. Every adapter builds
its studio report before it sends `ready`, so that a failure there reaches the engine as
`studio_failed` (D-203).

## Building

Building the agents needs a **JDK 25** on the `PATH` (or in `JAVA_HOME`) and nothing else: each
build uses its own Gradle wrapper (`gradlew`), so no Gradle installation is required. Gradle then
compiles each agent for the Java release of its game version (see below).

## `common`

- **Java 8** bytecode (`--release 8`): every Minecraft version since 1.8 runs on Java 8 or later.
  JDK 25 can still produce this bytecode; the "release 8 is obsolete" warning is hidden
  (`-Xlint:-options`), any other warning fails the compilation.
- **Gson as `compileOnly`**: the game provides it at run time since 1.8. The code only uses the
  **Gson 2.2.4** API (the one of 1.8): no `JsonParser.parseString`, no `JsonElement.deepCopy`, no
  `JsonArray.add(Number)`.
- **Strict JSON reading** (`StrictJson`): Gson's reader, even in strict mode, accepts what
  `JSON.parse` refuses (upper-case literals, `\'`, raw control characters, byte order mark), and
  these tolerances vary from one Gson version to another. The codec therefore reads the JSON itself
  (RFC 8259) and builds Gson trees; Gson is used for the tree model and for writing.
- **Classes assembled in wave 05** (D-59), with no game class and on the Gson 2.2.4 API:
  - `session/AgentInfo`: reads `mas_agent.properties` (family, agent version, `renderRevision`,
    loader version) through `AgentInfo.class.getResourceAsStream("/mas_agent.properties")`. The
    adapter's `jar` task copies the classes of `common` into its jar: the class and the file are in
    the same jar, loaded by the same class loader. Explicit errors (`IllegalStateException`):
    resource missing or unreadable, non-integer `renderRevision`, missing or empty key. It replaces
    one copy per modern Fabric adapter;
  - `catalog/ComponentVariantProps`: variant properties drawn from item components (1.20.5 and
    later), `of(JsonElement patch)` returns a `LinkedHashMap` in the patch's order. Used by
    `fabric-26` and `fabric-1.21.5-1.21.11`. Tests: `AgentInfoTest` and
    `ComponentVariantPropsTest`, with the same result as the old copies (300,000 random patches
    compared under three Gson versions).
  - What stays in the adapters, because it handles game or loader types: the NBT `VariantProps` of
    `fabric-1.19.3-1.20.4` (that adapter's jar also embeds `ComponentVariantProps`, unused),
    `fabric-1.15-1.16` has its own, the mixins, `ItemScene`, `GameFacts`, `Enumerator`,
    `StudioDriver`, `Assemblies`, `EntityVariants`, the bridges, the OpenGL code of the legacy
    adapters (LWJGL 2 versus LWJGL 3). Future candidates: a sorted SNBT writer with no game class,
    and a common `NbtVariantProps` for the NBT eras (`fabric-1.19.3-1.20.4`, `fabric-1.15-1.16`,
    `legacy-1.9-1.12`).
- The codec (`MessageCodec`) gives **the same verdict** as `decodeMessage` of `@mas/contracts` for
  each line: same rejection codes, in the same order (`docs/AGENT_PROTOCOL.md`, section 2.1).
- **Adapter errors during a render** (`JobScheduler`, TEC-10): an error thrown while closing a pass
  or releasing the prepared target is no longer swallowed. A `VirtualMachineError` (out of memory,
  stack) fails the job (`game_error`), the buffer pair is returned and the other pass closed; any
  other error is written to the session log as `warn`, with the job identifier, and the image
  already read stays written.
- **Exit guard** (`session/ExitGuard`, COMP-01): 1.12.2 sometimes stays stuck in the sound shutdown
  (paulscode `SoundSystem.cleanup`) after saving the world, and the engine killed it after
  `stopMs`. An adapter calls `ExitGuard.arm(agent, serverThread)` when the client closes without a
  crash, after `clientStopping`. Nothing happens if the agent did not write its `bye`
  (`MasAgent.saidBye()`). Otherwise a daemon thread waits for the integrated server thread to end
  (10 s at most; if it is still running, it writes it with the stack of both threads and leaves the
  exit to the game, then to the engine), then 3 s; if the JVM is still alive, it writes where the
  game thread stands (state, lock, first 16 stack lines) and stops the JVM with status 0, that of
  the game's `System.exit(0)`. The connection is closed at that moment: these lines go into the
  session's `game.log` (`[mas] warn: the game had not exited …`). Wired into `legacy-1.9-1.12` and,
  as a precaution, into `legacy-1.8` (same paulscode, no blocking observed). Tests: `ExitGuardTest`,
  `JobSchedulerTest`, `MasAgentTest`.

## `imaging`: exact transparency and PNG

Package `io.github.kyoonit.mas.imaging`, pure Java 8: no `java.awt` and no `javax.imageio` in the
main code (AWT conflicts with the game's windowing; only the tests use it, to cross-check the PNG
output).

- `Transparency.fromPasses(black, white, width, height, supersample, flipVertically)`: the game
  renders the same scene twice, on opaque black (N) and on opaque white (B). Per pixel,
  `a_c = 1 − (B_c − N_c)`; alpha is the mean of the three channels, clamped to [0,1]. Below 1/255
  the pixel is transparent (0,0,0,0); otherwise the premultiplied color is `min(N_c, alpha)`.
  Supersampling (1, 2 or 4) averages alpha and premultiplied color per block: alpha-weighted color
  average, so no dark fringe. A single quantization, at the end. Output: straight (non-premultiplied)
  RGBA, rows from top to bottom; `flipVertically` for OpenGL reads.
- Two renders that differ (B < N − 2/255 on a channel) throw `InconsistentPassesException` (number of
  pixels and first faulty pixel); the tolerance is never widened to hide it.
- Additive effects (glows, particles) on an empty background cannot be represented exactly: they give
  a light semi-transparent pixel (approximation documented in `Transparency`).
- `ContentBox.of(image)` (bounding rectangle of pixels with alpha > 0, `null` if the image is empty)
  and `ContentBox.touchesBorder(image)`.
- `PixelHash.of(image)`: `sha256:` + lower-case hexadecimal SHA-256 of the width (4 bytes big-endian
  unsigned), the height (same), then the RGBA bytes row by row from top to bottom.
- `PngWriter.write(image)`: 8-bit RGBA, non-interlaced, `IHDR`, `IDAT`, `IEND` chunks only; the
  filter of each row is chosen by the minimum sum of absolute values (0 to 4), zlib at a fixed
  level: same pixels, same bytes. `PngReader.read(bytes)` reads this format back (the five filters)
  and refuses everything else with `PngFormatException`, which allows recomputing the `pixelHash` of
  a written file.

## Tests

The Java tests were retired (D-137) and are archived in the private repository
`Kyoonit/minecraft-asset-studio` (commit 01b9ab9). The Gradle configuration keeps the two test tasks
below; they ran the JUnit test of the codec on the protocol fixtures against two Gson versions:

| Gradle task | Gson at run time |
|---|---|
| `test` | 2.2.4 (Minecraft 1.8, the oldest) |
| `testLatestGson` | 2.15.0 (the most recent) |

`gradlew check` would run both; no test source remains in the repository.

## Commands

From the repository root (JDK 25 on the `PATH` or in `JAVA_HOME`; Gradle comes from each build's
wrapper):

```text
npm run agents:build    gradlew build in each agent build
```

`scripts/build-agents.mjs` runs `agents/common` then each `agents/adapters/*`, each with its own
wrapper, stops at the first failure and returns its exit code. It works when the repository path
contains spaces.

## Dependency verification (D-130)

Each build has its `gradle/verification-metadata.xml` (SHA-256, plugins included): Gradle refuses a
dependency whose hash differs. In an adapter, its file also applies to the included `agents/common`.
Only the game jar remapped by Loom (`net.minecraft:minecraft-merged*`) and the layered mappings
(`loom:mappings:layered+hash.*`), produced locally, are in `trusted-artifacts`.

After a change of dependency, plugin or Minecraft version, in the build's folder:

```text
gradlew --write-verification-metadata sha256 --refresh-dependencies build
```

For an adapter with `minecraft_versions`, once per declared version, with
`-Pminecraft_version=<version>`.
Review the diff, remove the added `loom` and `net.minecraft` lines, then `npm run agents:build`.

## One build per version (`minecraft_versions`)

When a family proves several Minecraft versions whose compiled code cannot be loaded from one to
another, it produces **one jar per version**.

- `gradle.properties`: `minecraft_version=<v>` is the version of a plain `gradlew build`;
  `minecraft_versions=<v>,<v>` lists the **proved** versions, in build order (example: `fabric-26`
  declares `26.2,26.3`). Without this line, a single build takes place.
- `scripts/build-agents.mjs` reads the list before launching any Gradle (simple words, no empty
  entry or duplicate, otherwise failure), then runs `gradlew <task> -Pminecraft_version=<v>` for each
  version, in `build` mode as in `test` mode.
- After each build, it reads the descriptor and **the jar's bytes immediately** (the next build
  rewrites `build/`). The descriptor must declare exactly `["<v>"]`, otherwise failure.
- Result: one entry of `agents/dist/agents.json` per jar (format unchanged), the entries of a family
  keeping the order of `minecraft_versions`. Two jars never carry the same game version or the same
  file name (`mas-agent-<family>-<agent>+<version>.jar`).
- `build.gradle.kts` then chooses the version's **source variant** (D-57, D-170), a folder
  `src/mc<digits>` that holds what differs (`GameCalls`, and per family `GpuCalls`, `Gl`,
  `GameRegistries`, mixins whose target changes, an entity catalog), the rest of `src/main` being
  shared. A version no rule covers fails the build; `-Pminecraft_version=<v>` chooses the version
  and `-Pmas_variant=<folder>` forces a variant. Every variant of an adapter spells its version with
  the same number of digits, so that `--try` (which sorts them as numbers) tries the newest first
  (`scripts/test/agentTry.test.ts`). Code shared by several variants lives in folders not named
  `mc*`, never tried alone, which `build.gradle.kts` adds to the variants that use them. A file under
  `src/<folder>/resources` replaces the shared file of the same path. Variants today:

  | Adapter | Variants (versions) | Shared folders |
  |---|---|---|
  | `legacy-1.0-1.2` | `mc100` (1.0), `mc110` (1.1 to 1.2.5): the class `Era` | — |
  | `legacy-1.3-1.5` | `mc130` (1.3.1, 1.3.2), `mc142` (1.4.2), `mc144` (1.4.4, 1.4.5), `mc146` (1.4.6, 1.4.7), `mc150` (1.5.1, 1.5.2) | `era14`, `dyn14`, `wither`, `since146`/`before146`, `hitbox`/`nohitbox`; entity catalog of 1.3 in `mc130` |
  | `legacy-1.6`, `legacy-1.7` | None: one source folder (`src/main`) for every version; a version outside 1.6.x or 1.7.x fails the build | — |
  | `legacy-1.8` | `mc180` (1.8), `mc189` (1.8.9) | — |
  | `legacy-1.9-1.12` | `mc109`, `mc110`, `mc111`, `mc112` | — (pre-1.11 entity catalogs in `mc109`, `mc110`) |
  | `legacy-1.13-1.14` | `mc1130` (1.13), `mc1131` (1.13.1, 1.13.2), `mc1140` (1.14 to 1.14.4) | `common113` (1.13 to 1.13.2) |
  | `fabric-1.15-1.16` | `mc1150` (1.15, 1.15.1), `mc1152`, `mc1160` (1.16, 1.16.1), `mc1162` (1.16.2 to 1.16.5) | Eras `v115`, `v116` |
  | `fabric-1.17-1.19.2` | `mc1170` (1.17.x), `mc1180` (1.18, 1.18.1), `mc1182`, `mc1190` (1.19.x) | Catalogs `catalog1170`, `catalog1190` |
  | `fabric-1.19.3-1.20.4` | `mc1193`, `mc1194`, `mc1200` (1.20 to 1.20.2), `mc1203` (1.20.3, 1.20.4); `mc1200` and `mc1203` add their `DisplayAccessor` to the mixins list at build time (D-207) | — |
  | `fabric-1.20.5-1.21.1` | `mc1205` (1.20.5, 1.20.6), `mc1210` (1.21, 1.21.1) | — |
  | `fabric-1.21.2-1.21.4` | `mc1212` (1.21.2, 1.21.3), `mc1214` (1.21.4), each with its mixins file | — |
  | `fabric-1.21.5-1.21.11` | `mc12105`, `mc12106` (1.21.6 to 1.21.8), `mc12109` (1.21.9, 1.21.10), `mc12111` | `layer-to12110`, `layer-gpu12106`, `layer-immediate`, `layer-submit`, `layer-tagvalue`; the mixins file is a template (`${variantMixins}`) |
  | `fabric-26` | `mc262`, `mc263`, `mc264s2`, `mc264` (`GpuCalls`, `GameCalls`) | — |
  `fabric.mod.json` requires `minecraft` equal to the jar's version, written in Fabric Loader's form
  for snapshots (D-161): the loader refuses a jar of another version, and the engine picks the jar
  by exact match on Mojang's id.
- Before declaring a version, `node scripts/build-agents.mjs --try <v>` says whether the sources
  compile against it (D-162; `docs/MAINTENANCE.md`, section 2.5).
## Adapter convention (from wave 01)

- One folder per family of versions in `agents/adapters/<family>` (examples: `fabric-26`,
  `legacy-1.8`), with **its own Gradle wrapper**: Fabric Loom and the tooling of older versions
  require different Gradle versions (`docs/TECHNICAL_DECISIONS.md`, D-04).
- `agents/common` is included as a composite build (`includeBuild("../../common")`); it never
  depends on an adapter.
- Java package: `io.github.kyoonit.mas.adapter.<family>`; the adapter implements `GameBridge` and
  increments `renderRevision` on every code change that alters the images: `render_revision` in
  `gradle.properties`, and `RENDER_REVISION` in the `LegacyBridge` of an Ornithe adapter, which
  `scripts/test/adapterRevisions.test.ts` checks against it (D-204).
- Without the session system properties (`mas.port`, `mas.token`), the mod does nothing.
- Add the folder to the Gradle `directories` list in `.github/dependabot.yml`.
- Generate its `gradle/verification-metadata.xml` (section "Dependency verification").
- Nothing from the game in Git: no jar, no texture, no render (invariant I-4). Only
  `gradle/wrapper/gradle-wrapper.jar` is allowed, its checksum verified.

## Descriptor and manifest (wave 02)

During `gradlew build`, each adapter writes a **descriptor** `build/mas/agent.json`:

```json
{"family":"fabric-26","agentVersion":"0.2.0","renderRevision":0,"protocol":[1],
 "gameVersions":["26.3"],"loader":{"kind":"fabric","version":"0.20.1"},
 "jar":"libs/mas-agent-fabric-26-0.2.0+26.3.jar"}
```

- `family` is the name of the adapter's folder; `gameVersions` is the **exact** list of Minecraft
  versions of the jar (never a range; with `minecraft_versions`, a single version per jar);
  `coverage`, optional, lists the render types a real trial proved when it proved only some
  (a `coverage_<version>=…` line in `gradle.properties`, read by the Fabric adapters and
  `legacy-1.13-1.14`; D-158); absent, the three;
  `loader.kind` is `fabric`, `ornithe` or `neoforge` (`loader.version`: the NeoForge release the jar
  is built against); `jar` is a path relative to the adapter's `build/` folder,
  without `..`, ending with a simple file name in `.jar`.
- `npm run agents:build` (`scripts/build-agents.mjs build`) reads and validates each adapter's
  descriptor after its `gradlew build` (same rules as `AgentEntrySchema` of `packages/contracts`),
  copies the jar into `agents/dist/`, computes its SHA-256 and size, then writes
  `agents/dist/agents.json` (`schema: 1`, `generatedAt`, agents sorted by family) by atomic write.
  `agents/dist/` is ignored by Git (invariant I-4).
- The script fails, without writing a manifest, if a descriptor is missing or invalid, if the jar is
  absent, if two jars have the same name, or if two agents claim the same game version, unless
  exactly one of them is a NeoForge agent (D-228: at most one NeoForge agent and one other agent per
  version; `checkClaims`, `scripts/test/buildAgents.test.ts`). Without any adapter, the list is empty.
  The script has no npm dependency (it runs without
  `npm ci`).
- The engine picks the agent with `loadAgentCatalog` (`packages/core/src/minecraft/agentCatalog.ts`):
  exact version match, SHA-256 and jar size verification before any use. A version without an agent
  is refused with the steps to follow (`docs/MAINTENANCE.md`, section 2).

## NeoForge agents (wave U6C, D-228)

A NeoForge agent is the Fabric family's agent of the same versions with another loader entry: it is
only used for a collection with NeoForge mods (`AgentCatalog.choose(v, 'neoforge')`). Since 1.20.5
NeoForge runs the game in Mojang's names, the names the Fabric families of 1.20.5 and later are written
in: the same sources compile against NeoForge's game, the jar is not remapped and the mixins need no
refmap. NeoForge before 1.20.5 and its beta releases are not offered.

| NeoForge family | Shares the folders of | Versions (NeoForge release) |
|---|---|---|
| `neoforge-1.20.5-1.21.1` | `fabric-1.20.5-1.21.1`: `src/main`, `src/mc1205` or `src/mc1210` | 1.20.6 (20.6.144), 1.21 (21.0.167), 1.21.1 (21.1.268) |
| `neoforge-1.21.2-1.21.4` | `fabric-1.21.2-1.21.4`: `src/main`, `src/mc1212` or `src/mc1214` (java and resources) | 1.21.3 (21.3.100), 1.21.4 (21.4.161) |
| `neoforge-1.21.5-1.21.11` | `fabric-1.21.5-1.21.11`: `src/main`, the variant `src/mc*` and its `src/layer-*` | 1.21.5 (21.5.101), 1.21.8 (21.8.57), 1.21.10 (21.10.64), 1.21.11 (21.11.48) |
| `neoforge-26` | `fabric-26`: `src/main`, `src/mc262` or `src/mc263` | 26.2 (26.2.0.95), 26.3 (26.3.0.119) |

- **Build**: NeoForge's ModDevGradle (`net.neoforged.moddev`, from `maven.neoforged.net`), the same
  Gradle wrapper as the Fabric builds and `includeBuild("../../common")`. `gradle.properties` gives
  `minecraft_versions`, one `neoforge_version_<mc>` per version, `agent_version`, `fabric_adapter`
  (the Fabric family whose folders are compiled) and `render_revision`, which must equal the Fabric
  family's (same code, same images; the build fails otherwise). `build.gradle.kts` repeats the Fabric
  family's table of source variants for the versions it builds. Jar:
  `mas-agent-<family>-<agentVersion>+<mc>.jar`, descriptor `loader: {kind: "neoforge", version}`.
- **What is not shared**: the Fabric family's client entry (`Fabric…Client.java`), its bridge
  (`Fabric…Bridge.java`), `fabric.mod.json` and its `mas_agent.properties` are excluded by path; in
  `neoforge-1.20.5-1.21.1` and `neoforge-1.21.2-1.21.4`, its `ChristmasChestMixin.java` too, replaced
  by the NeoForge build's own class of the same name (NeoForge moves the call that mixin targets out of
  `ChestRenderer.render`). The
  NeoForge build provides `NeoForgeClient` (the `@Mod(value = "mas_agent", dist = Dist.CLIENT)` entry,
  inert without `mas.port` and `mas.token`, as the Fabric entry), `META-INF/neoforge.mods.toml`
  (`minecraft` at the jar's exact version, `neoforge` from the pinned release, the mixins file) and its
  own `mas_agent.properties` (family and NeoForge release). The bridge, which the shared `AgentHooks`
  creates, is **generated** by the `neoforgeBridge` task from the Fabric family's: three lines change
  (the loader version read from NeoForge's mod list, `game.loader` = `neoforge <version>`), and a change
  of those lines in the Fabric file fails the build instead of drifting. The mixins file is the Fabric
  family's, so the list of mixins is the same (with `ChristmasChestMixin` in those two families
  naming the NeoForge build's own class).
- **Compiler**: the Fabric family's flags plus `-Xlint:-deprecation`: NeoForge marks deprecated the
  vanilla methods it offers a replacement for, which the shared code calls on purpose (the Fabric
  build keeps that warning).
- **Java**: ModDevGradle asks for the game's Java as its toolchain; the build sets the JDK 25 for
  compiling and for its NeoForm runtime tasks (which build the game jar in Mojang's names into
  `build/moddev/`, ignored by Git), and `options.release` gives the game's bytecode.
- **Development launch** (trial that NeoForge loads the agent and applies its mixins): `runClient` runs
  on the game's Java, as the engine does; give Gradle a Mojang runtime of the right version, for
  example `gradlew runClient -Pminecraft_version=1.21.11
  "-Porg.gradle.java.installations.paths=<…/runtimes/java-runtime-delta>"` (`java-runtime-epsilon`
  for 26.x; a path without spaces, such as its short form). The game folder is `run/<version>/`
  (ignored by Git). `-Dmixin.debug.export=true` in `JAVA_TOOL_OPTIONS` writes the transformed classes
  to `run/<version>/.mixin.out/`.

## Adding a family

Concrete procedure. A new version of an existing family follows `docs/MAINTENANCE.md`, section 2
instead. A family is finished before the next one starts. The steps of a family were: study,
skeleton, dialog, enumeration, icons, block views, entities, expectations, full generation,
measurements, documentation, backup.

1. **Copy the closest adapter** (same era, same Loom plugin) without `build/` or `.gradle/`, under
   `agents/adapters/<family>`, with its own Gradle wrapper. Rename the Java package to
   `io.github.kyoonit.mas.adapter.<package>`.
2. **`gradle.properties`**: `minecraft_version`, `loader_version`, `agent_version`,
   `render_revision`; `minecraft_versions` only if several versions are proved.
3. **Loom plugin according to the game**:
   - unobfuscated game (26.x): `net.fabricmc.fabric-loom`, no remapping and no `mappings`;
   - obfuscated game (examples: 1.21.11, 1.20.1): `fabric-loom` with
     `mappings(loom.officialMojangMappings())`, jar remapped by `remapJar`. Loom remaps the Mixin
     annotations: no refmap to provide;
   - obfuscated game without core shaders (example: 1.16.5, `fabric-1.15-1.16`): same plugin and same
     mappings, `release` 8; off-screen drawing goes through the fixed-function OpenGL matrices;
   - versions before 1.14 (examples: 1.12.2, `legacy-1.9-1.12`; 1.13 to 1.14.4, `legacy-1.13-1.14`;
     1.0 to 1.7.10): `fabric-loom` with `ploceus`, Ornithe's gen2 intermediary and Feather
     mappings (build 2), Ornithe loader; start from the closest legacy adapter (`legacy-1.7` came
     from `legacy-1.8`, `legacy-1.6` and `legacy-1.0-1.2` from `legacy-1.3-1.5`). Fabric has no
     intermediary before 1.14 (D-164). Ornithe may know the version under another id (1.0 is
     `1.0.0`: `build.gradle.kts` of `legacy-1.0-1.2` asks Loom for it, D-201). A game without Gson
     (before 1.6) gets Gson 2.2.4 in the agent's jar (`bundled` configuration of `legacy-1.3-1.5`);
     a game without a framebuffer class (before 1.7) draws into the agent's own OpenGL 3.0
     framebuffer.
4. **Java `release` = the game's Java** (`options.release`, table in `docs/VERSION_COMPATIBILITY.md`,
   section 2: 8 up to 1.16.5, 16 for 1.17.x, 17 for 1.18 to 1.20.4, 21 for 1.20.5 to 1.21.11, 25
   for 26.x; an adapter whose versions need two releases sets it per version), with `-Xlint:all`;
   the Fabric adapters add `-Werror`, the legacy adapters do not. `fabric.mod.json`
   requires `java` and `minecraft` (`${minecraft}`).
5. **Mod identifier `mas_agent…`** and a Mixin file of the same name: `mas_agent` in `fabric-26`,
   `fabric-1.21.5-1.21.11`, `fabric-1.21.2-1.21.4`, `fabric-1.20.5-1.21.1` and
   `fabric-1.19.3-1.20.4`; `mas_agent_fabric_1_17_1_19_2`, `mas_agent_fabric_1_15_1_16`,
   `mas_agent_legacy_1_13_1_14`, `mas_agent_legacy_1_9_1_12`, `mas_agent_legacy_1_8`,
   `mas_agent_legacy_1_7`, `mas_agent_legacy_1_6`, `mas_agent_legacy_1_3_1_5` and
   `mas_agent_legacy_1_0_1_2` for the others.
6. **Inert agent**: without `mas.port` or `mas.token`, the mod's entry point writes
   `[mas] agent inactive: no session properties` and does nothing.
7. **Descriptor**: the `masDescriptor` task (`agentDescriptor` in the Ornithe families) writes
   `build/mas/agent.json`; `verifyJar` checks the jar
   (adapter classes, `agents/common` classes, `catalog/assemblies.json`, `catalog/entities.json`).
   For a remapped Loom adapter (every Fabric family from 1.15 to 1.21.4), there is no refmap (Loom
   remaps the Mixin annotations in the classes themselves): `verifyJar` checks that each Mixin class
   names the game in intermediary names (`net/minecraft/class_…`) and no official name any more;
   `legacy-1.13-1.14` checks the same in Ornithe's names (`net/minecraft/unmapped/C_…`) on the
   `remapJar` output. Several also check the classes of the variant (`GameCalls.class`), and
   `fabric-1.17-1.19.2` the catalog of its era and the class-file version. `fabric-26` and
   `fabric-1.21.5-1.21.11` only check that the Mixin file is in the jar; the Ornithe families other
   than `legacy-1.13-1.14` have no `verifyJar`; none checks a refmap.
8. **Entity catalog**: `src/main/resources/catalog/entities.json` (`mas-entity-catalog/1`, D-50),
   which only contains property and value names (I-4), discovered in the game of the version; a
   variant or era folder may carry its own (`legacy-1.9-1.12` before 1.11, `legacy-1.13-1.14`,
   `fabric-1.17-1.19.2`, `legacy-1.3-1.5` for 1.3).
9. **Engine**: an entry in `OPTIONS_PRESETS` of `packages/core/src/minecraft/instanceManager.ts`
   (without it, `UnknownFamilyError`) and the family's range in `families.ts`; the language code
   is written per version (D-164). Nothing else on the engine side: installation, launch,
   rendering, check and comparison accept the version and the family as they are.
10. **Visual expectations** (optional): `tests/visual/expectations/<version>.json`, derived from the
    version's jar, read by `mas render check` from the current folder when the file exists. The
    repository no longer carries them (D-137).
11. **Dependabot**: add `/agents/adapters/<family>` to the `directories` of the `gradle` ecosystem in
    `.github/dependabot.yml`.
12. **Real proof**, locally: `mas versions install <v>`, `mas session smoke --version <v>`,
    `mas render run` twice, `mas render check`, `mas reference bless` then `mas reference compare`
    between the two sessions.
13. **Lessons from wave 05**:
    - start from the closest adapter **by API era** (1.16.5 started from 1.20.1 for the dialog and
      the catalog, from `legacy-1.8` for OpenGL reading); decompile the game sources with
      `genSources` and check each call in them, not from memory;
    - a neighboring version is not free: compare the compiled jar's references against the other jar
      (26.2 against 26.3: 12 classes and 10 members are missing) and only declare the versions
      tried;
    - what the game does on the client side may be missing: sky light zero under the platform, mob
      data read by a `ServerLevel`, a constructor that changes client-side state (bat); a mixin
      limited to the active agent fixes it without touching the players' game;
    - a type the game refuses to create (`fishing_bobber` in 1.16.5) stays an explicit failure
      (D-61);
    - two complete sessions of the same jar must give the same images before blessing, then
      `reference compare` on the final session;
    - a work package's trials are done with `MAS_AGENTS_DIR` set to a folder of test jars, never on
      `agents/dist`; `gradlew --stop` stops the daemons of all packages (same Gradle version).
14. **Documentation**: the family's row in `docs/VERSION_COMPATIBILITY.md` (sections 3 and 7, and an
    entry in section 5 for the particularities: 5.5 for wave 05, 5.7 for wave U5A, 5.8 for wave U5B),
    `docs/RENDERING_GUIDE.md`,
    `docs/TECHNICAL_DECISIONS.md`, then this list of adapters.

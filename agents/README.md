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
  legacy-1.8               Ornithe, Java 8: Minecraft 1.8                        (wave 01)
  fabric-26                Fabric, unobfuscated game, Java 25: 26.2, 26.3 and    (waves 01, 05, U4)
                           eleven 26.4 snapshots
  fabric-1.21.5-1.21.11    Fabric, obfuscated game, Java 21: 1.21.11             (wave 05)
  fabric-1.19.3-1.20.4     Fabric, obfuscated game, Java 17: 1.20.1              (wave 05)
  fabric-1.15-1.16         Fabric, obfuscated game, Java 8: 1.16.5               (wave 05)
  legacy-1.9-1.12          Ornithe, Java 8: Minecraft 1.12.2                     (wave 05)
```

Six builds, eighteen jars (`fabric-26` produces thirteen, one per version). Each family only
declares the versions proved by a real run, never its whole range: the state of each family is in
`docs/VERSION_COMPATIBILITY.md`, sections 3 and 7. `legacy-1.8` stays at agent 0.4.0 (D-62), the other five are at 0.5.0.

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

For `fabric-26`, once per version of `minecraft_versions`, with `-Pminecraft_version=<version>`.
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
- `build.gradle.kts` then chooses the version's source folder (`fabric-26`: `src/mc262`,
  `src/mc263`, `src/mc264s2`, `src/mc264`, each with `GpuCalls` and `GameCalls`, the rest of
  `src/main` being shared). A version no rule covers fails the build; `-Pminecraft_version=<v>`
  chooses the version and `-Pmas_variant=<folder>` forces a folder.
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
  increments `renderRevision` on every code change that alters the images.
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
  (`fabric-26`: a `coverage_<version>=…` line in `gradle.properties`; D-158); absent, the three;
  `loader.kind` is `fabric` or `ornithe`; `jar` is a path relative to the adapter's `build/` folder,
  without `..`, ending with a simple file name in `.jar`.
- `npm run agents:build` (`scripts/build-agents.mjs build`) reads and validates each adapter's
  descriptor after its `gradlew build` (same rules as `AgentEntrySchema` of `packages/contracts`),
  copies the jar into `agents/dist/`, computes its SHA-256 and size, then writes
  `agents/dist/agents.json` (`schema: 1`, `generatedAt`, agents sorted by family) by atomic write.
  `agents/dist/` is ignored by Git (invariant I-4).
- The script fails, without writing a manifest, if a descriptor is missing or invalid, if the jar is
  absent, or if two agents claim the same game version. Without any adapter, the list is empty.
  The script has no npm dependency (it runs without
  `npm ci`).
- The engine picks the agent with `loadAgentCatalog` (`packages/core/src/minecraft/agentCatalog.ts`):
  exact version match, SHA-256 and jar size verification before any use. A version without an agent
  is refused with the steps to follow (`docs/MAINTENANCE.md`, section 2).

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
   - very old versions (example: 1.12.2, `legacy-1.9-1.12`): `fabric-loom` with `ploceus`, Feather
     mappings, Ornithe loader; start from `legacy-1.8`.
4. **Java `release` = the game's Java** (`options.release`, table in `docs/VERSION_COMPATIBILITY.md`,
   section 2: 8 for 1.12.2 and 1.16.5, 17 for 1.20.1, 21 for 1.21.11, 25 for 26.x), with
   `-Xlint:all`; the Fabric adapters add `-Werror`, the two legacy adapters do not. `fabric.mod.json`
   requires `java` and `minecraft` (`${minecraft}`).
5. **Mod identifier `mas_agent…`** and a Mixin file of the same name: `mas_agent` in `fabric-26`,
   `fabric-1.21.5-1.21.11` and `fabric-1.19.3-1.20.4`; `mas_agent_fabric_1_15_1_16`,
   `mas_agent_legacy_1_8` and `mas_agent_legacy_1_9_1_12` for the other three.
6. **Inert agent**: without `mas.port` or `mas.token`, the mod's entry point writes
   `[mas] agent inactive: no session properties` and does nothing.
7. **Descriptor**: the `masDescriptor` task writes `build/mas/agent.json`; `verifyJar` checks the jar
   (adapter classes, `agents/common` classes, `catalog/assemblies.json`, `catalog/entities.json`).
   For a remapped Loom adapter (`fabric-1.19.3-1.20.4`, `fabric-1.15-1.16`), there is no refmap (Loom
   remaps the Mixin annotations in the classes themselves): `verifyJar` checks that each Mixin class
   names the game in intermediary names (`net/minecraft/class_…`) and no official name any more.
   `fabric-26` and `fabric-1.21.5-1.21.11` only check that the Mixin file is in the jar; the legacy
   adapters do not check Mixins; none checks a refmap.
8. **Entity catalog**: `src/main/resources/catalog/entities.json` (`mas-entity-catalog/1`, D-50),
   which only contains property and value names (I-4), discovered in the game of the version.
9. **Engine**: an entry in `OPTIONS_PRESETS` of `packages/core/src/minecraft/instanceManager.ts`.
   Without it, `UnknownFamilyError`. Nothing else on the engine side: installation, launch,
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
    entry in 5.5 for the particularities), `docs/RENDERING_GUIDE.md`,
    `docs/TECHNICAL_DECISIONS.md`, then this list of adapters.

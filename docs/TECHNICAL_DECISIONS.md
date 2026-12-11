# Technical decisions

This document keeps the register of risks and architecture decisions. Each decision gives the
choice, the alternatives studied, the reason, and what would make it change.

**Update rule**: a decision is never changed silently. Its status is changed, dated and explained,
and the documents that depend on it are updated in the same commit.

| Status | Meaning |
|---|---|
| **Accepted** | Applied. Only reconsidered when a new fact appears. |
| **To be confirmed (wave NN)** | Reasoned working hypothesis, to be proved by the given wave before it is fixed. |
| **Open** | Decision that belongs to the owner, to be taken by the given deadline. |
| **Superseded** | Abandoned in favour of another (link). |

Initial design: 27 November 2026. Sources checked that day: the official version manifest, the
Fabric 26.x documentation, the Ornithe and Legacy Fabric repositories, the Hemisphere launcher
repository.

---

## Part 1 — Analysis of the real difficulties

| No. | Difficulty | Why it is hard | Answer |
|---|---|---|---|
| R-01 | **Eleven generations of rendering engine** | Between 1.8 and 26.x, the rendering API was rewritten several times: fixed pipeline (1.8–1.12), LWJGL 3 (1.13), render layers (1.15), mandatory shaders (1.17), item components (1.20.5), entity render states (1.21.2), item model definitions (1.21.4), GPU abstraction (1.21.5), deferred UI (1.21.6), unobfuscated code (26.1). A single mod cannot cover everything. | One agent per version family, behind a common interface (D-01, D-04). Two reference families first, the others afterwards (wave 05). Wave 05: six families built, proved on seven exact versions only (26.2, 26.3, 1.21.11, 1.20.1, 1.16.5, 1.12.2, 1.8); 1.16.5 still drives the fixed-function OpenGL matrices (no core shaders) while 1.20.1 has moved to shaders and `setProjectionMatrix`, which separates the two adapters despite the same Loom plugin; the rest of the ranges and the "on demand" families remain to be done, and the engine refuses them by naming the family (D-58). Wave U5A: every range from 1.8 to 1.21.11 has a family, and ten families declare 65 versions (D-173 to D-181); the families before 1.8 are named (D-191), their agents are being written in wave U5B. Wave U5B: `legacy-1.3-1.5`, `legacy-1.6` and `legacy-1.7` declare 21 versions from 1.3.1 to 1.7.10 (D-192 to D-194) and `legacy-1.0-1.2` the seven from 1.0 to 1.2.5 (D-202): 93 versions in all, in fourteen families. |
| R-02 | **Vulkan by default in 26.4** | An agent that calls OpenGL directly stops working if the game runs on Vulkan. | D-16: the 26.x agent goes through the game's GPU abstraction, and the session requests OpenGL as long as the option exists. Proved in wave 01: identical images on both backends (26.3 and 26.4-pre-2). |
| R-03 | **Compiling a 1.8 mod in 2026** | Old Forge is no longer maintained (ForgeGradle 2 abandoned). | D-02: Ornithe or Legacy Fabric, both active in 2026, with modern Gradle tooling. Wave 01: Ornithe chosen, it loads the agent on exact 1.8. Wave 05: the same chain (Ornithe, Feather 2, Java 8) builds `legacy-1.9-1.12` and renders 1.12.2 in full; risk lifted for the two legacy families built. `fabric-1.15-1.16` (1.16.5, Java 8 `jre-legacy`) is built with Loom using Mojang's official names, without Ornithe. Wave U5A: the Ornithe chain also builds `legacy-1.13-1.14` (1.13 to 1.14.4, D-175). Wave U5B: and the families of 1.0 to 1.7.10 (Feather gen2 build 2, D-192 to D-194, D-202). |
| R-04 | **Inventory rendering in recent versions** | Since 1.21.6, UI items are rendered deferred into an atlas, no longer by an immediate call. | The agent uses the version's UI item rendering path, towards an off-screen target. Proved in wave 01 on 26.3 (item render states, "GUI" context). |
| R-05 | **Exact transparency** | The game's blending writes a wrong alpha into a transparent buffer (stained glass with holes, dark edges). The screenshot path forces opaque pixels. | D-08: double rendering on a black then a white background, alpha recomputed. Independent of the version. Proved in wave 01 on 26.3 and 1.8 (translucent glass, edges without fringing). |
| R-06 | **Entities without a world** | Creating an entity requires a world; recent variants come from registries loaded by the server. | D-09: an empty, frozen single-player world, the "studio world". Proved in wave 01; in 26.x the entity must be given an identifier before its rendering. |
| R-07 | **Reproducibility** | Animations, animated textures, enchantment glint, random positions, differences between graphics drivers. | Frozen time, entities not simulated, frame 0 of animated textures, comparison with a tolerance (D-11). Wave 01: identical fingerprints across launches, window modes and backends, on one machine. |
| R-08 | **The game window** | The client needs a window, may pause when it loses focus, and the user can click in it. | `pauseOnLostFocus:false`, input ignored by the agent, off-screen capture independent of the window. Hidden window: an improvement, not a prerequisite. Wave 01: possible on both poles, after a brief display at startup; a minimised window is slowed down in 26.3. |
| R-09 | **Knowing what changed** | An entity is drawn by code: no file says its model changed. A shared texture affects several images. | D-11: source fingerprint for what is described by files, pixel verification for what is driven by code, control sample. |
| R-10 | **Library integrity** | A cut during a replacement can leave a wrong index. | D-12: staging area, journal, atomic replacements, recovery. |
| R-11 | **Rights and terms of use** | The game's files cannot be redistributed; the name "Minecraft" must not dominate a product's name; new applications that connect to Microsoft accounts must be approved. | Nothing from the game in the repository or the installer (I-4); no sign-in in version 1 (D-06); name to review before publication (D-14). |
| R-12 | **Every Minecraft version can break the agent** | Since 26.1, every mod must at least be recompiled for each version; the rendering APIs move. | Explicit error "version not supported by the agent" (I-1), a procedure for adding a new Minecraft version, per-family non-regression tests. Wave 05: observed between 26.2 and 26.3 (12 classes and 10 members missing, one jar does not serve both); also observed inside a family range: 1.15.x has neither `WorldGenSettings` nor `RegistryAccess` (since 1.16.2), so the 1.16.5 adapter declares only 1.16.5; answer: source variants and one jar per version (D-57), per-version witnesses (`tests/visual/expectations/`), and 26.1.2 left undeclared for lack of a variant. |
| R-13 | **Automatic update without a certificate** | Without code signing, Windows SmartScreen warns at installation. | D-13 and D-17: Ed25519 signature of the updates, verified by the application. State in wave 11: D-17 remains provisional, the installer is not signed and SmartScreen warns; decision with the owner. |
| R-14 | **Volume** | Several thousand images per collection, buffers of several megabytes per render. | Sequential jobs in the agent, reused buffers, back-pressure on the engine side, virtualised grid in the interface. Budgets in `TEST_PLAN.md`. |
| R-15 | **CI without a graphics card** | Real renders do not run reliably on GitHub machines. | Real tests run locally and recorded in the reports; the CI covers units, contracts, compilation and the installer. State in wave 11: software rendering studied, rejected (D-113, provisional); the risk remains open. |

---

## Part 2 — Decisions

### D-01 — Rendering is done by the real client, driven by an embedded agent

**Status: Accepted (wave 01, 27 November 2026).** Proof: the twelve witnesses rendered by the real
client on 26.3, 26.4-pre-2 and exact 1.8, without failure, reproducible bit for bit (recorded in
the wave 01 report, private archive).

**Choice.** For each version, the application launches the official Minecraft client with a
lightweight mod, the **capture agent**. The agent enumerates the elements with the game's
registries, draws them with the game's rendering functions into an off-screen target, and writes
the PNGs.

**Alternatives.**

| Option | Verdict | Reason |
|---|---|---|
| In-house rendering engine that reads models and textures | Rejected | Contrary to requirement no. 1 (I-1). Cannot render what is hard-coded: entities, chests, banners, tints. Wrong for old versions. |
| Screenshot of the inventory, cropped | Rejected | Resolution limited to the interface scale, non-transparent background, no entities. |
| Reuse an existing mod (Isometric Renders, BlockExporter…) | Rejected as a base | None covers 1.8 to 26.x, Isometric Renders stops at 1.21.4 and is no longer maintained, and none can be driven programmatically. They do prove that the technique works and serve as reading references. |
| Java agent (`-javaagent`) without a mod loader | Rejected | One would have to handle the obfuscation of each version oneself. The loaders already do it. |

**What would make it change.** A failure of wave 01 on one of the two reference versions.

### D-02 — Mod loaders by era

**Status: Accepted (wave 01, 27 November 2026).** Ornithe gen2 loads the agent on **exact 1.8**;
Legacy Fabric did not need to be tried, and 1.8.9 is not needed. Official Fabric loads the agent on
26.3 and 26.4-pre-2.

**Finding of wave 01.** Tooling actually used: Loom 1.19.6 (`net.fabricmc.fabric-loom`), Gradle
9.9.3 and Fabric Loader 0.20.1 for 26.x; Ornithe gen2 with Loom and Ploceus 1.18 (`1.18-SNAPSHOT`,
resolved to 1.18.4 and 1.18.5), Feather mappings `1.8+build.2`, `calamus-intermediary-gen2:1.8`
and Fabric Loader 0.20.1 for 1.8. The Ornithe profile inherits from a `1.8-vanilla` that the
launcher replaces with Mojang's official 1.8. Fabric Loader reads pre-releases in semver form
("26.4-pre-2" becomes "26.4-pre.2"): the mod's dependency must be written in that form, otherwise
the loader refuses the mod and opens an error window that blocks the process until the maximum
timeout.

**Choice.**

- **1.14 to 26.x: official Fabric.** Supports snapshots, the owner already uses it, up-to-date Loom
  tooling (Loom 1.19, Gradle 9.9, JDK 25 for 26.x).
- **1.8 to 1.13.2: Ornithe first choice, Legacy Fabric second.** Both are active in late 2026 and
  rely on Loom. Wave 01 tries Ornithe on 1.8; if compilation or launch fails, it tries Legacy
  Fabric and records the result.
- **Forge: rejected.** ForgeGradle 2 is no longer supported, compiling a 1.8.9 or 1.12.2 mod is
  uncertain. (This choice is about the loader of the capture agents. Wave U6C adds NeoForge for
  the mods of a collection from 1.20.6 on, D-228, and keeps Forge out, D-229.)

**Point to settle in wave 01.** Support for **exactly 1.8** (and not only 1.8.9) is not confirmed
by the documentation of the two projects. If exact 1.8 cannot be loaded, the reference historical
collection is produced with 1.8.9, and the gap is written in `VERSION_COMPATIBILITY.md` (the visual
resources of 1.8 and 1.8.9 are almost identical, but that is stated, not hidden).

### D-03 — Desktop application: Electron, TypeScript, React

**Status: Accepted.**

**Choice.** Electron + electron-vite + React + Tailwind + TypeScript, same major versions as the
Hemisphere launcher. NSIS installer by electron-builder, updates by electron-updater.

**Comparison.**

| Criterion | Electron + TS | Tauri 2 + Rust | .NET (WPF, WinUI, Avalonia) |
|---|---|---|---|
| Launching and monitoring Java | Simple (`child_process`) | Simple | Simple |
| Proven Minecraft library | `@xmcl/*`, already used by the launcher | To be written, or a little-known crate | To be written |
| Languages in total | 2 (TypeScript, Java) | 3 (TypeScript, Rust, Java) | 2 or 3 (C#, Java, XAML) |
| Types shared with the launcher and Herald | Direct (same language, zod) | To be duplicated | To be duplicated |
| Update through GitHub Releases | electron-updater, built-in channels, already mastered | Signed updater plugin, channels to build oneself | Velopack, fine |
| Tools to install for development | Node (already there) | Rust + MSVC tools (absent from the machine) | .NET SDK (present) |
| Installer size | About 90 MB | About 10 MB | 30 to 70 MB |
| Memory | 200 to 300 MB | 80 to 150 MB | 100 to 200 MB |
| Achievable interface quality | Very high (web) | Very high (web) | High, more costly |
| Knowledge already acquired by the owner | Yes, on a published product | No | No |

**Reason.** Tauri wins on size and memory, but those two points weigh little next to a Minecraft
client that takes 2 GB. Electron wins on what matters here to last: a stack the owner already
masters and has published with, a single language for the engine, the interface, the SDK and the
consumers, an already proven Minecraft library, and no new tooling.

**What would make it change.** Nothing foreseeable. Since the engine is independent of the
interface (D-04), changing the shell would remain possible without rewriting the engine.

### D-04 — One repository, a headless engine, a command line

**Status: Accepted.**

**Choice.** Monorepo: npm workspaces for the TypeScript (`packages/contracts`, `packages/core`,
`packages/cli`, `packages/sdk`, `apps/desktop`), and an `agents/` folder with independent Gradle
builds. The engine (`core`) depends on neither Electron nor React; it is driven by the application
**and** by the `mas` command line.

**Reason.** Waves 01 to 06 take place before the interface: the command line is their only means
of execution and testing. It then remains the tool for automated tests and troubleshooting. npm
(and not pnpm) because it is the tool already installed and used by the launcher.

**Rejected alternatives.** Several repositories (painful synchronisation, contrary to I-9); engine
in Electron's main process without separation (interface and engine inseparable).

**Each agent is a standalone Gradle build** (its own wrapper), because Fabric Loom and the tools
for old versions require different versions of Gradle and Loom, which cannot coexist in a single
build. The common code (`agents/common`, Java 8, without Minecraft) is included as a composite
build.

### D-05 — Minecraft management: `@xmcl` behind an interface, Mojang's Java runtimes

**Status: Accepted (wave 02, 28/11/2026), `@xmcl` share reduced.** Real installation of 26.3 and
1.8 done, real launch up to the studio world confirmed on both (below, wave 02 report).

**Choice.** `@xmcl/core` reads the store's version files (inheritance, libraries, natives) and
builds the command line (`generateArguments`). It is imported only by
`packages/core/src/minecraft/minecraftRuntime.ts`, which implements the internal
`MinecraftRuntime` interface; the ESLint rule `mas/boundaries` refuses `@xmcl/*` everywhere else.
Installation (version file, client jar, libraries, assets, Fabric and Ornithe profiles) is done by
`installer.ts` and `loaderInstaller.ts`, through the engine's `Downloader` (D-30). Java comes from
the official Mojang runtimes manifest (`javaRuntimes.ts`), according to the component requested by
each version's `javaVersion` field; without that field (1.8), `jre-legacy`.

**Reason.** Reading version files and building arguments is already proven by the launcher.
Installation, on the other hand, must apply the same rules everywhere: allow-list at every
redirect, partial file resumed, checksum verified before the final name, disk space, refusal of a
file without a checksum (D-30, D-31).

**Alternatives.** Write everything, including version reading and arguments (rejected: cost, risks
on old versions); install through `@xmcl/installer` (rejected in wave 02: installation goes through
the engine's `Downloader` and its checks); drive the official launcher (rejected: contrary to I-3,
not automatable).

**Verified in wave 02, without the game** (tests in `packages/core/test/minecraft/`). LWJGL 2
natives of 1.8 extracted flat, filtered by platform, bounded (500 entries, 64 MiB per entry, 256
MiB in total); Ornithe profile whose `<mc>-vanilla` parent is brought back to Mojang's version;
`jre-legacy` for 1.8; asset index (`objects` field).

**Real installation, wave 02 (27/11/2026).** Through `createMinecraftServices` and
`prepareVersion`, data folder `.mas-data/test-mc/data`:

| Version | Profile | Java | Downloaded | State |
|---|---|---|---|---|
| 26.3 | `fabric-loader-0.20.1-26.3` | `java-runtime-epsilon` 25.0.1 (411 files, 105,080,003 bytes, counted separately) | game: 5,235 files, 621,754,497 bytes (593.0 MiB) in 18.2 s, without Java | complete: 81/81 libraries, 5,149/5,149 assets |
| 1.8 | `fabric-loader-0.20.1-1.8-ornithe-gen2` | `jre-legacy` 8u51-cacert462b08 (192 files, 150,204,599 bytes, counted separately) | game: 754 files, 144,986,982 bytes (138.3 MiB) in 5.5 s, without Java (14 kept) | complete: 41/41 libraries, 722/722 assets |

Hosts contacted, and only those: `launcher.mojang.com`, `launchermeta.mojang.com`,
`libraries.minecraft.net`, `maven.fabricmc.net`, `maven.ornithemc.net`, `meta.fabricmc.net`,
`meta.ornithemc.net`, `piston-data.mojang.com`, `piston-meta.mojang.com`,
`resources.download.minecraft.net` (D-37). The installation hypotheses for old versions are
lifted: Ornithe profile, libraries and asset index of 1.8, Mojang's Java 8.

**Not done.** Legacy Fabric profiles (no `legacy-fabric` loader type, hosts outside the allow-list,
D-37); old asset indexes (`virtual`, `map_to_resources`), which only serve versions older than 1.8.

**Confirmed by the real launch** (`mas session smoke` and `npm run test:mc -- --version 26.3,1.8`,
11 tests out of 11, 28/11/2026): LWJGL 2 natives loaded by the real 1.8, Ornithe profile accepted
by `generateArguments`, game launched up to the studio world then stopped cleanly on 26.3 and on
1.8.

**Dependency removed.** `@xmcl/installer` was imported nowhere: it is removed from
`packages/core/package.json` at the end of wave 02 (31 fewer packages in `node_modules`).
`@xmcl/unzip`, which `@xmcl/core` depends on, remains pinned to 2.1.2.

### D-06 — No account sign-in in version 1

**Status: Accepted. To be reviewed before any public distribution.**

**Choice.** Render sessions are launched offline, with a local profile without a token. The game
runs single-player in the studio world and contacts no game server. At first launch, the
application asks the user to attest that they own Minecraft: Java Edition.

**Reason.** Rendering needs no online service. Handling no credentials is the safest position
(I-7). New applications that use Microsoft sign-in must moreover be approved by Mojang, which
would make the project dependent on a third party.

**Alternative kept in reserve.** Microsoft sign-in through the official browser flow, tokens
encrypted by Windows, only to verify ownership of the game. To be considered if the application is
ever distributed to other people.

**Forbidden in all cases.** Asking for a password, reading another launcher's session files,
bypassing a check.

### D-07 — Engine ↔ agent dialogue: local socket and JSON messages

**Status: Accepted.**

**Choice.** The engine opens a TCP server on `127.0.0.1`, random port. The agent connects to it at
startup with a single-use token received as a system property. Messages are JSON, one per line,
versioned. Images are written by the agent to a session folder; the reply message carries only the
metadata. Specification: `docs/AGENT_PROTOCOL.md`.

**Alternatives.**

| Option | Verdict | Reason |
|---|---|---|
| Standard input and output | Rejected | The game's output is full of logs, and old launchers hijack it. |
| Watched files | Rejected | Slow, fragile, no liveness signal. |
| WebSocket or gRPC | Rejected | Dependencies to embed in Java 8 mods, with no benefit. |
| Windows named pipe | Rejected | Windows-specific, painful in Java 8. |

**Reason.** Works identically from Java 8 to Java 25, without dependencies, testable without
Minecraft with a fake agent.

### D-08 — Transparency by double rendering

**Status: Accepted (wave 01, 27 November 2026).** The double pass is the reference method for all
families. Reading the alpha directly was not adopted in wave 01: it remains a possible fast path,
family by family, after the proof described below.

**Finding of wave 01** (T1 diamond block, T8 red glass, T9 chest, 512 px, RGBA target cleared to
transparent then read directly, compared with the double pass):

| Pole | Alpha | Colour |
|---|---|---|
| 26.3 | identical (0 pixels of difference, maximum difference 0) | opaque ones identical; on T8 (262,144 translucent pixels), the directly read colour is **premultiplied** by the alpha: maximum raw difference 92, zero difference after dividing by the alpha |
| 1.8 | identical (0 pixels of difference, maximum difference 0) | not compared by the 1.8 prototype (limit written in the report) |

Consequence for a future fast path: it must divide the colour by the alpha on 26.x, and is only
enabled for a family after an identical comparison on the same witnesses, replayed in the tests
with that family's real game. The measured gain is small (about 1.7 s for three witnesses in
double, including framing; the double pass costs only one extra render per image).

**Choice.** Each element is rendered twice into an opaque off-screen target: on a black
background, then on a white background. For each pixel, alpha is `1 − (white − black)` and colour
is `black ÷ alpha`. The computation is done in `agents/common` (pure Java, tested without
Minecraft).

**Reason.** The result does not depend on the game's blending settings, which write a wrong alpha
for translucent elements and change between versions. The method works from 1.8 to 26.x and on
Vulkan.

**Alternative.** Target with directly read alpha. Faster (a single render), but wrong for
translucent elements in several versions. Kept as a fast path **only** if wave 01 shows results
identical to the double pass on the witness cases.

**Known limit.** An additive effect on an empty background (rare) is approximated by a
semi-transparent light pixel.

### D-09 — A studio world

**Status: Accepted (wave 01, 27 November 2026).** The studio world is enough for both poles for
items, blocks and entities (zombie and creeper included, created in peaceful mode).

**Finding of wave 01.**

- 26.3 and 26.4-pre-2: empty flat world ("void"), creative, peaceful, commands allowed, game rules
  set by the integrated server (day-night cycle, weather, mob spawning, random tick), then
  `time set noon` and `weather clear`. Opening an existing world: about 12.9 s after launch (13.7 s
  at creation). A separate world per version (`mas-studio-26.4-pre-2`), in line with I-2.
- 1.8: superflat world with **one layer of bedrock** (no empty preset without a layer in this
  version), same rules. Opening: 4.4 to 5.2 s (5.8 s at creation).
- Entities are created without adding them to the world or simulating them. In 26.x, creation must
  go through a "command" spawn request that ignores the peaceful-mode rule, and the entity must be
  given an identifier (negative, specific to the agent) before its render state is computed.
- A launch with the agent present but no capture requested (`mas.out` absent) does not touch the
  studio world and writes nothing.

**Choice.** The agent creates or opens an empty single-player world ("studio world"): no
generation, no mob spawning, time and weather frozen. All the work is done there, icons included.

**Reason.** Entities require a world; recent versions load registries into it (cat, wolf, cow
variants…) and the feature flags on which the contents of the creative tabs depend. A single path
for everything simplifies the agents.

**Alternative.** Fake client-side world, without an integrated server: faster to start, but
fragile and different in each version.

### D-10 — Storage: files, no database

**Status: Accepted; confirmed in wave 06 (28/11/2026)**: an index of 5,000 elements loads in 76 ms
(median, D-71).

**Choice.** A collection is a folder: PNG images, public `index.json`, internal JSON files
(fingerprints, dependency graph, journal). The engine loads the indexes into memory and builds its
search indexes there.

**Reason.** A few thousand elements per collection: an index of a few megabytes loads in a few
tens of milliseconds. JSON files are readable in ten years, by any tool, without a database engine
or a native module to recompile for each Electron version.

**Alternative.** SQLite: richer search, but a native module to maintain, and an opaque format for
consumers. To be reconsidered beyond 50,000 elements per collection.

### D-11 — Differential update in two stages

**Status: Accepted; built in wave 06 (28/11/2026)**, refined by D-66, D-69 and D-72.

**Choice.**

1. **Source fingerprint.** For each element, the engine computes a digest of what determines the
   image: resource files it depends on (item definition, models and their parents, textures and
   their metadata), variant data, render settings, the agent's render version. The dependency graph
   is computed by analysing the version's jar: a modified shared texture therefore invalidates all
   the images that use it.
2. **Pixel verification for code-driven renders.** Entities, chests, banners, heads, computed
   tints: nothing in the files guarantees they are unchanged. On a version change, they are
   rendered in the staging area then compared with the image in place. Identical (within the
   tolerance): classed unchanged, the image in place is not touched.
3. **Control sample.** A small share of the elements judged unchanged by fingerprint is rendered
   and compared anyway. A difference triggers an alert and a full verification.

**Result classes.** `new`, `updated`, `unchanged`, `removed`, `failed`. The `renamed?` suggestion
(one removed and one new with identical pixels, submitted for validation) is planned **after 1.0**
(requirement F-413): wave 06 does not build it.

**Reason.** Render only what is necessary without ever wrongly claiming that an image is up to
date.

**Alternative.** Render everything then compare everything: simple and safe, but it is exactly what
the owner does not want. Remains available as a "full verification" mode.

### D-12 — Transactional writes

**Status: Accepted; built in wave 06 (28/11/2026)**, model refined by D-70.

**Choice.** An update produces its images in `NEW/<version>/` and `UPDATED/<version>/`, with a plan
(`update-plan.json`). Integration follows a journal: for each element, copy of the old image into
`ARCHIVE/`, move of the new one, then atomic replacement of the index (write a temporary file,
sync, rename). At startup, an incomplete journal is replayed or cancelled. An element removed from
the game is marked, never deleted.

**Reason.** I-5. Renaming is atomic on NTFS; the journal covers everything else.

### D-13 — Distribution: private source repository, public release repository, signed updates

**Superseded by D-133 (30 November 2026)**: one public repository, `Kyoonit/cubefolio`, holds
the code and the releases. The text below is kept as history; signed updates (D-100) still apply.

**Status: Accepted and implemented (wave 10); the public repository is not yet created, it falls
to the owner (`docs/RELEASE_GUIDE.md`, section 2).**

**Wave 10 (29/11/2026): confirmed and implemented.** Signing (D-100), the safeguard (D-102) and the
`.github/workflows/release.yml` workflow are done and tried locally with a test key. On the other
hand, the public repository, the `RELEASES_REPO_TOKEN` token and the production key are not
created: the working mode forbade any publication. They remain with the owner
(`docs/RELEASE_GUIDE.md`, section 2).

**The problem.** An installed application cannot download a release from a private repository
without a token, and a token must never be in the application (I-7).

| Option | Updates without a token | Private source code | Verdict |
|---|---|---|---|
| A. Private source repository + **public release repository** that contains only installers and notes | Yes | Yes | **Accepted.** This is already the launcher's scheme (`Hemisphere-Launcher-Source` private, `Hemisphere-Launcher` public). |
| B. A single public repository | Yes | No | Possible later if the code is opened (D-14). |
| C. A single private repository | **No** | Yes | Impossible without embedding a token. Rejected. |
| D. Hosting outside GitHub | Yes | Yes | Rejected: the owner wants GitHub at the centre. |

**Choice.** `Kyoonit/minecraft-asset-studio` (private, source, CI) publishes to
`Kyoonit/minecraft-asset-studio-releases` (public, binaries only) with a limited-scope token stored
in the GitHub Actions secrets. The application reads the public repository. This repository name is
provisional: it will follow the product's public name chosen in wave 10 (D-14).

**Integrity.** electron-updater verifies the SHA-512 checksum announced by the version file. In
addition, as in the launcher, the version file is **Ed25519-signed** in CI and the application
refuses any update whose signature does not match the embedded public key.

**Channels.** `stable` (tags `vX.Y.Z`) and `beta` (`vX.Y.Z-beta.N`, published as pre-releases).

**Safeguard.** No update installation during a render session or an integration.

### D-14 — License and name

**License superseded by D-133 (30 November 2026)**: the code is under the MIT license and the
repository is public. The name Cubefolio stays.

**Status: Accepted by the owner on 29/11/2026** (provisional since wave 10). Deadline unchanged: before any public publication. Wave 10 published nothing: it kept the working name and prepared the change.

- **Owner's decision (29/11/2026).** Public name **Cubefolio** (trademark check on EUIPO or TMview to be done by the owner before the first publication); license: private repository, all rights reserved. The renaming is done in the same branch: `PRODUCT.name` "Cubefolio", `artifactName` "Cubefolio", `appUserModelId` `io.github.kyoonit.cubefolio` (fixed before the first publication), release repository `Kyoonit/cubefolio-releases`. The data folders are renamed too, at the owner's request, since nothing is published: `%APPDATA%\Cubefolio`, `%LOCALAPPDATA%\Cubefolio`, `Documents\Cubefolio Library`, `cubefolio` under XDG. What an already installed copy created under the old names stays in place, to be moved by hand. Do not change: the code repository name (`minecraft-asset-studio`), the `@mas/*` packages, the `mas` command, the `MAS_*` variables, the `mas.*` formats, the internal names of the capture agents. The descriptions of the three frozen JSON schemas of the 1.0 contract (`asset-index`, `export-manifest`, `sprite-sheets`, D-97) also keep the old name: `frozenSchemas.test.ts` freezes their fingerprint, they will change with the next major version of the formats. `generator.name` is "Cubefolio" in the files written from now on; a file written with the old name remains readable (`z.string().min(1)`).
- **TMview search of 30/11/2026** (name "cubefolio", then "cube folio", criterion "contains", all
  participating offices): three results, all in South Korea (MOIP). The word mark **CUBEFOLIO** is
  registered there since an application of 08/10/2018 by the company 주식회사 씨엠에스에듀 (CMS
  Edu), in classes 9 (downloadable software and applications, educational software), 16 and 41;
  expiry 21/05/2029. No other result, notably at the EUIPO and in the national offices of the
  Union. A trademark is only valid in its territory, and TMview is not an official register.
  Search done by Claude, not legal advice. **Owner's decision (30/11/2026): keep Cubefolio.**

- **Provisional value.** "Minecraft Asset Studio" remains the name of local builds, which are not
  distributed. It is centralised in `apps/desktop/src/shared/product.ts` (`PRODUCT.name`,
  `artifactName`, `releases`), copied into `apps/desktop/electron-builder.yml`. A test checks that
  the two agree.
- **Three compliant names proposed to the owner** (search of 29/11/2026, superficial, to be
  confirmed on EUIPO or TMview):
  1. **Blockshelf**. Recommended: short, without "Minecraft", no product of that name found (the
     closest is "buildshelf", an unrelated GitHub repository).
  2. **Cubefolio**: no product of that exact name found; neighbouring names exist (Cutefolio,
     Codefolio) without direct conflict.
  3. **Asset Studio for Minecraft**: no product of that name, but "Minecraft" remains prominent
     in it; it is the most exposed to Mojang's naming rule.
- **What the choice changes, to be done before the first publication.**
  - `PRODUCT.name`, `PRODUCT.artifactName` and `PRODUCT.releases.repo` (public repository
    `Kyoonit/<name>-releases`), then `electron-builder.yml` and the public repository's README.
  - `PRODUCT.appUserModelId` (the installer's `appId` and the signatures' `product`) must be fixed
    **before** the first publication: it identifies the installation and the updates, and changing
    it afterwards would break the update chain of installed applications.
  - ~~The settings folder (`%APPDATA%\Minecraft Asset Studio`, `FOLDER_NAMES` in `packages/core/src/platform/paths.ts`) follows the old name: it does not change with the display name; renaming it would require a written and tested migration.~~ Superseded by the owner's decision.

- **License.** Private repository, all rights reserved. If the code is opened one day: MIT is the
  simplest choice. Owner's decision.
- **Name.** Mojang's usage rules forbid "Minecraft" from being the dominant element of a third-party
  product's name. "Minecraft Asset Studio" suits a private tool, not a distributed product. The
  public release repository and the installer will carry a compliant name, to be chosen in wave 10
  (examples: "Asset Studio for Minecraft", "Blockshelf"). The display name is centralised in a
  single configuration file so that this change costs one line.
- **Mandatory notice** in the application, the README and the installer: unofficial product, not
  approved by Mojang or Microsoft.

### D-15 — Image processing

**Status: Accepted for the agent; for the engine, `sharp` is postponed to wave 09 (D-65).**

- **In the agent (Java)**: transparency computation, downscaling of the supersampled image,
  measurement of the content frame, PNG writing with `javax.imageio`. No dependencies.
- **In the engine (Node)**: `sharp` to decode, compare, resize, assemble sprite sheets and
  thumbnails. Native library with prebuilt binaries, to be declared in `asarUnpack` at packaging.

**Alternative.** All in pure JavaScript (`pngjs`): no native dependency, but ten to thirty times
slower on exports and thumbnails.

### D-16 — Graphics backend

**Status: Accepted (wave 01, 27 November 2026).** Conduct towards Vulkan: the 26.x agent goes only
through the game's GPU abstraction and works on both backends; the session keeps writing "prefer
OpenGL" as long as the setting exists; the API calls that change between versions are isolated in
one class per variant.

**Finding of wave 01** (RTX 3080, NVIDIA driver 621.01, 24 renders per launch):

| Version | Backend requested | Backend obtained | Images |
|---|---|---|---|
| 26.3 | OpenGL | OpenGL 3.3.0 | reference |
| 26.3 | Vulkan | Vulkan 1.4.357 | bit-identical to OpenGL (24/24) |
| 26.4-pre-2 | Vulkan | Vulkan 1.4.357 | bit-identical to 26.3 (24/24) |
| 26.4-pre-2 | OpenGL | OpenGL | bit-identical to 26.4 Vulkan and to 26.3 (24/24) |

API gap between 26.3 and 26.4-pre-2, measured by compiling: the render pass requires a "layout"
(`RenderPassLayouts.COLOR_DEPTH`), and the texture-to-buffer copy no longer takes a callback (a
fenced task is needed, `RenderSystem.queueFencedTask`). The rest of the agent is unchanged. Bit
identity between backends holds for this machine; other drivers may differ (the tolerance
comparison of D-11 remains necessary).

**Choice.**

- The agent for versions from 1.21.5 on draws and reads back pixels **through the game's GPU
  abstraction** (device, render targets, pipelines), never by direct OpenGL calls. It then works on
  OpenGL as on Vulkan.
- As long as the game offers the setting, the session writes "prefer OpenGL" into the instance's
  options, for reproducibility between machines.
- Agents for versions before 1.21.5 use OpenGL, the only backend of those versions.

**Fix of 29/11/2026 (issue #17, COMP-03 and COMP-04, D-124).** The backend is chosen by
`MAS_GRAPHICS_BACKEND` (`default`, `opengl`, `vulkan`), `opengl` by default. At first launch,
`options.txt` now carries the game's data version: no migration puts the setting back to
`"default"`. The launch of 26.x also passes the `--graphicsBackend` argument, which takes
precedence over the file.

- Each rendering API change between versions of the same family goes into a variant class chosen
  at compile time (prototype: `src/mc263`, `src/mc264`), not into runtime version tests.

### D-17 — Windows code signing

**Status: Accepted by the owner on 29/11/2026** (provisional since wave 10): the application remains unsigned.

Up-to-date options (research of 29/11/2026, sources in the wave 10 report, section 13):

| Option | Cost | For an individual in France | Effect on SmartScreen |
|---|---|---|---|
| Unsigned | Free | Possible | "Windows protected your PC" warning, "Run anyway" at every new version |
| Azure Artifact Signing (formerly Trusted Signing) | From $9.99 per month | **No**: "Individual" mode is reserved for the United States and Canada; a legal entity is needed (a micro-enterprise, for example) | Signature recognised, reputation to build |
| OV certificate (SSL.com for example) | $129 per year, plus a hardware token ($379) or an online HSM | Possible | Warning until reputation is built |
| EV certificate | More expensive | Possible | No longer bypasses SmartScreen since 2024 |
| Certum Open Source | €49 | Reserved for open-source projects: probably excluded while the code is private | Same as OV |

- **Provisional value: stay unsigned.** It is free, reversible and needs no account to create. The
  procedure to follow in front of SmartScreen is written for users in the public repository's
  README, and the SHA-256 checksum of each file is published (`SHA256SUMS.txt`; since D-136, the
  checksum GitHub shows next to each file of the release).
- If the application grows: Artifact Signing, through a micro-enterprise, is the only inexpensive
  option that can be automated in GitHub Actions. It changes nothing else in the chain.

Without a certificate, the installer triggers the SmartScreen warning ("unknown publisher"), like
the launcher today. Options: stay unsigned (free, warning at the first installation), Azure
Trusted Signing (monthly subscription, eligibility conditions), OV or EV certificate (annual
cost). The integrity of updates does not depend on this choice (D-13).

### D-18 — Languages

**Status: Superseded by D-134 (30 November 2026)**: repository and application in English only.
As written at the time: Documentation and prompts in French. Code, comments and commit messages in
English, like the launcher. Interface in English and French (i18next), system language by default.

### D-19 — Progress lives in the repository

**Status: Superseded by D-133 (30 November 2026)**: these files left the public repository and
are kept in the archived private repository. Text kept as history.

`docs/progress.json` was the official state of the waves. Each wave left a report in
`docs/reports/`. The guide `docs/START_HERE.html` was a single file, generated by
`scripts/build-start-here.mjs` from `prompts/catalog.json`, the prompts and `progress.json`. The
guide's checkboxes were kept by the browser; the validated state itself was in Git. The CI checked
that the guide was up to date.

### D-20 — The catalogue comes from the game

**Status: Accepted.**

The list of items, their names, creative tabs, order and stack size are read from the running game
(registries, creative tabs, language files). Community databases (`PrismarineJS/minecraft-data`,
which covers 1.8; `misode/mcmeta`, from 1.14) serve only as a **cross-check in the tests**: a
difference in the list is reported, not fixed by copying the database.

**Reason.** I-1 and I-2: the game is the authority. A third-party database may be late or wrong for
a given version.

### D-21 — Packages publish their TypeScript source, run by Node

**Status: Accepted (wave 00, 27 November 2026).**

The packages under `packages/` export their `.ts` files, which Node 24 runs directly by stripping
the types (imports with the `.ts` extension, `erasableSyntaxOnly`, `allowImportingTsExtensions` and
`verbatimModuleSyntax` options). `tsc --build` (project references) only checks the types.

**Alternatives.** Compile each package to JavaScript (`dist/`); a loader such as `tsx`.

**Reason.** No build step between a change and its test, one dependency fewer, `npm run mas` starts
directly. **What would change it**: publishing `@mas/sdk` outside the repository for the launcher or
Herald (JavaScript and `.d.ts` files would then be needed), or a need for TypeScript syntax that
cannot be erased.

### D-22 — One verdict for every protocol line, on both sides

**Status: Accepted (wave 00, 27 November 2026).**

The engine and the agent read a MAP line with the same rules and the same rejection codes, in the
same order (`docs/AGENT_PROTOCOL.md`, section 2.1). On the Java side, `StrictJson` reads the JSON
itself (RFC 8259, like `JSON.parse`) and builds Gson trees; numbers are doubles, as in JavaScript.
Lines nested more than 64 levels deep are rejected on both sides. The same example files
(`tests/fixtures/protocol/`) pass in vitest and in JUnit.

**Alternatives.** Gson's own reader, even in strict mode.

**Reason.** Gson's reader accepts what `JSON.parse` rejects (uppercase literals, `\'`, raw control
characters, byte order mark), its tolerances change from one version to the next, and its recent
versions limit nesting to 255 levels. A message accepted on one side and rejected on the other would
be a hard defect to find. The 64-level limit also protects the stack of both readers (no legitimate
message comes close).

### D-23 — Gson provided by the game, limited to the Gson 2.2.4 API

**Status: Accepted (wave 00, 27 November 2026).**

`agents/common` compiles against Gson 2.2.4 as `compileOnly` (the version in Minecraft 1.8, the
oldest targeted) and does not bundle Gson: each game version provides its own. The tests run twice:
with 2.2.4 (`test`) and with 2.15.0 (`testLatestGson`). Dependabot ignores Gson: these two versions
are chosen by hand.

**Reason.** A single `common` agent jar for all families, with no class conflict with the game's
Gson. **What would change it**: a family whose game does not provide Gson.

**Amended (wave U5B, 5 December 2026, D-194, D-202, D-209).** That case came: Minecraft 1.0 to 1.5.2
have no Gson. `agents/common` still declares it `compileOnly`; the agents of `legacy-1.0-1.2` and
`legacy-1.3-1.5` carry Gson 2.2.4 themselves (the version 1.7 and 1.8 ship, unrelocated: nothing else
in those games defines `com.google.gson`), and the installer's notices list it with its licence
(D-209). 1.6 and later still use the game's own Gson: 2.2.2 in 1.6.x (D-193), proven by the
complete generations of its three versions.

### D-24 — Java 8 bytecode produced by JDK 25, without a toolchain

**Status: Accepted (wave 00, 27 November 2026).**

`agents/common` is compiled with `--release 8` by the JDK that runs Gradle (25). JDK 25 still
accepts this target; its deprecation warning is hidden (`-Xlint:-options`), any other warning fails
the compilation (`-Werror`). No Gradle toolchain, so no JDK is downloaded.

**What would change it**: a JDK that refuses `--release 8`; we would then move to a Gradle
toolchain (a case foreseen by the wave 00 prompt).

### D-25 — Boundaries checked by a local ESLint extension

**Status: Accepted (wave 00, 27 November 2026).**

The rules `mas/boundaries` (boundaries between packages and between `core` folders, Electron and
React forbidden in the packages) and `mas/filename-case` are written in
`scripts/eslint/mas-plugin.mjs` and tested (`tests/tooling/boundaries.test.ts`). Prettier ignores
the files of the original kit (`.prettierignore`) so that their future changes stay readable in a
diff.

**Alternatives.** `eslint-plugin-boundaries`, `eslint-plugin-import` (`no-restricted-paths`).

**Reason.** No extra dependency, and the rule follows the table in `docs/ARCHITECTURE.md`, section
3.2, exactly, instead of a configuration to translate.

### D-26 — `mas doctor`: prerequisite thresholds, output in English

**Status: Accepted (wave 00, 27 November 2026).**

| Check | Blocking | Warning |
|---|---|---|
| Node.js, npm | before 24, before 11 | |
| Java (`JAVA_HOME`, otherwise `java` from `PATH`) | missing or before 17 (Gradle 9 minimum) | before 25 (required by the 26.x adapters) |
| Git | missing | |
| Configuration, data and library folders | not writable | |
| Length of the data path (Windows) | | more than 100 characters (library paths are added to it, limit of 260) |
| Free disk space | less than 1 GiB | less than 10 GiB |
| Graphics card | | (information only) |

The command line is a development and troubleshooting tool: its messages are in English, like the
code. The application interface (wave 07) was translated into English and French.

### D-27 — CI: three Linux jobs, secret scanning without a third-party action

**Status: Accepted (wave 00, 27 November 2026).**

`ci.yml` runs three jobs on Linux, with no matrix: `node` (`npm ci`, `npm run check`), `agents`
(JDK 25, Gradle cache, wrapper checksum verified, `npm run agents:test`) and `audit`
(`npm audit --audit-level=high`, then gitleaks on the tracked files, extracted with
`git archive HEAD`). gitleaks is the official binary of a pinned version, whose SHA-256 checksum is
verified before use. Dependabot proposes grouped updates every week (npm, Gradle, actions).

**Reason.** The repository was private: minutes were counted. A verified binary has no access to the
repository token, unlike a third-party action.

### D-28 — The agent is chosen by exact version, before any download

**Status: Accepted (wave 02, 27 November 2026).**

**Context.** An agent family covers a range of versions (`AGENT_FAMILY_RANGES`,
`minecraft/families.ts`), but nothing guarantees that an agent works on a version near the one it
was built for: name mappings, rendering and hook points change. Rendering with the agent of another
version would contradict I-1 and I-2.

**Choice.** `AgentCatalog.choose` (`minecraft/agentCatalog.ts`) only keeps the agent whose
`gameVersions`, in `agents/dist/agents.json`, lists exactly the requested version, and checks its
jar (SHA-256 and size). With no agent: `UnsupportedVersionError` before any download, with the
version, the expected family, the versions built and the procedure to follow (the procedure for
adding a Minecraft version). The expected family (`expectedFamily`) is deduced from the catalogue's
release dates, for the message only. A manifest where two agents list the same version is rejected.

**Consequences.** Supporting a version means building the adapter that lists it; no "just in case"
attempts. In wave 02: 26.3 (`fabric-26`) and 1.8 (`legacy-1.8`).

### D-29 — Version catalogue: 10-minute cache, dated offline fallback

**Status: Accepted (wave 02, 27 November 2026).**

**Context.** The version list, the installation and the refusal message read Mojang's manifest; the
network may be missing.

**Choice.** `version_manifest_v2.json` is read from `piston-meta.mojang.com` and copied atomically
into `<data>/catalog/`. A copy less than 10 minutes old (`DEFAULT_CATALOG_TTL_MS`) is used without
the network, unless a refresh is requested. If the network fails: the copy, whatever its age, with a
warning giving its date and age; no network and no copy: `CatalogUnavailableError`. A malformed
entry, or one of unknown type, is dropped with a warning. The lists show released versions,
snapshots on request, never `old_beta` or `old_alpha`.

**Consequences.** Offline, the list may be old, and this is stated. The manifest has no published
checksum: it is read over `https` from the official host, capped at 16 MiB and validated by schema;
it in turn provides the SHA-1 of each version file.

### D-30 — Verified downloads: allow-list at every step, partial file resumed

**Status: Accepted (wave 02, 27 November 2026).**

**Context.** The installation must survive a dropped connection, an antivirus blocking a rename and
a full disk, without ever accepting a tampered file or one from another host.

**Choice.** A single network access, the `Downloader` (`minecraft/download.ts`, Node's `fetch`):

- hosts in `OFFICIAL_HOSTS` by exact name, `https`, no credentials or port, checked on every
  request and every redirect (followed by hand, 5 at most);
- written to `<name>.part`, resumed with `Range`, size and SHA-1 verified before the rename; rename
  retried 8 times on `EBUSY`, `EPERM`, `EACCES`;
- 3 attempts per URL, then the next URL; 8 files in parallel; request cut after 30 s without data;
- space checked per volume before any request, with a 256 MiB margin;
- a file already present is kept if it has the right size and SHA-1, replaced otherwise; a
  zero-byte file is created in place.

**Consequences.** An installed file is always verified; a cut does not restart everything; an
official server cannot redirect to another host. Details: `SECURITY.md`, section "Downloads".

### D-31 — Loader library checksum: profile, then neighbouring `.sha1`, otherwise refusal

**Status: Accepted (wave 02, 27 November 2026).**

**Context.** Mojang gives the SHA-1 of each file; the Fabric and Ornithe profiles do not always give
it for their libraries.

**Choice.** For each library (`installer.ts`): SHA-1 from the version file, otherwise from the
loader profile, otherwise the `<url>.sha1` file published next to the jar on the same official Maven
repository (read by the `Downloader`, allow-list included), otherwise `MissingChecksumError`: the
file is not installed. The repository named by the profile is tried first.

**Consequences.** No file without a checksum. The `.sha1` comes from the same server as the jar: it
protects against corruption, not against a compromised official server (accepted limit). Open
point: the `.sha1` is requested again at every installation, even for a library already present; an
offline relaunch is therefore not guaranteed for these libraries.

### D-32 — Isolated, locked instances, options per family

**Status: Accepted (wave 02, 27 November 2026).**

**Context.** I-3 forbids touching the user's installation; two sessions on the same instance would
get in each other's way; a foreign mod would distort the rendering.

**Choice.** One instance per version and family pair (`minecraft/instanceManager.ts`):
`<data>/instances/<version>__<family>/`, with `game/`, `natives/` and `instance.lock`.

- Exclusive lock (pid, machine, date, token); a lock left by a dead process on the same machine is
  taken over with a warning, never one from another machine.
- `mods/` is emptied at each preparation, then receives only the agent jar, verified after the
  copy.
- `options.txt`: common options (no pause on focus loss, tutorial and accessibility onboarding
  skipped, narrator off, render distance 2, minimal particles, no fullscreen, master volume at 0)
  and a preset per family: `fabric-26` (`lang:en_us`, `preferredGraphicsBackend:"opengl"`, D-16),
  `legacy-1.8` (`lang:en_US`). The other lines are kept. A family without a preset is refused
  (`UnknownFamilyError`).

**Consequences.** Adding a family also means adding its preset to `OPTIONS_PRESETS`. The lock is
released when the game exits or if the preparation fails.

### D-33 — No orphan Java process

**Status: Accepted (wave 02, 27 November 2026).**

**Context.** A game left alive after the engine keeps its instance lock, memory and the graphics
card.

**Choice.** Three defences:

1. the engine kills the game's whole tree (`taskkill /PID <pid> /T /F` on Windows, process group
   elsewhere) on forced stop, on failure or on timeout;
2. hooks in the engine process on `exit` (tree killed synchronously), `SIGINT` and `SIGTERM`;
3. if the engine dies without being able to react, the agent sees the connection drop, asks the game
   to close, and its watchdog calls `Runtime.halt(70)` if the JVM is still alive 15 s later.

**Consequences.** The real "abrupt stop" test verifies it: no `java.exe` of the test folder is left
30 s after the command dies. The game is launched without a shell.

**Finding from the real launch (28 November 2026).** On Windows, with the command killed outright
(TerminateProcess, no engine hook runs), the game disappears 0.3 s later, in 26.3 as in 1.8: Node
places the processes it launches without `detached` in a job object that Windows closes along with
it. This is a fourth defence, free, but it only holds if the engine keeps `detached: false` on
Windows (`gameProcess.ts`). The agent's watchdog (defence 3) is therefore not reached by this test
on Windows; it is covered by the `MasAgent` JUnit tests.

### D-34 — Session: timeouts, token and negotiation

**Status: Accepted (wave 02, 27 November 2026).**

**Context.** Game startup varies a lot (first launch, slow disk); a session must fail clearly
rather than wait forever, and refuse any interlocutor other than the game it launched.

**Choice.** Engine timeouts (`DEFAULT_SESSION_TIMEOUTS`): `hello` 120 s, `ready` 120 s, silence
20 s, stop 15 s; 1.5 s (`EXIT_GRACE_MS`) left to the game's exit to explain a lost connection.
Agent timeouts: connection 5 s, `welcome` 10 s, heartbeat every 2 s, watchdog 15 s. Token of 32
random bytes compared in constant time, a single connection, listening stopped after the handshake;
version chosen: the highest common to both sides.

**Consequences.** A real session is ready well before 120 s (wave 01 prototype: 12.9 s in 26.3);
timeouts can be set per session (`SessionTimeouts`). Details: `docs/AGENT_PROTOCOL.md`, section 6.1,
and `packages/core/src/session/README.md`.

### D-35 — The announced capabilities are what the jar can do

**Status: Accepted (wave 02, 27 November 2026).**

**Context.** `hello.capabilities` will tell the engine which jobs to entrust to the agent (wave 03).

**Choice.** An adapter announces a capability only if its code implements it. In wave 02, both
adapters announce all boolean capabilities as false; `maxCanvas` is the maximum texture size read
from the graphics card.

**Consequences.** The wave that adds a rendering sets the matching capability to true in the same
commit, and increases `renderRevision` if the images change.

### D-36 — Ownership attestation recorded by the command line

**Status: Accepted (wave 02, 27 November 2026).** Attestation text to be reread by the owner before
any distribution (D-06).

**Context.** No account is requested (D-06), but the game must only be downloaded and launched for
someone who owns it.

**Choice.** `mas versions install` and `mas session smoke` refuse to act, before any request, as long
as no attestation is recorded. The `--accept-license-ownership` option records it once in
`settings.json`, shared with the application: `licenseOwnership` = `{ acceptedAt, via: "cli" }`
(`LicenseOwnershipSchema`, `packages/contracts/src/settings.ts`).

**Consequences.** The real tests pass the option and write only to their test settings
(`.mas-data/test-mc/config/`). The application will record the same attestation through its window
(`via: "desktop"`, wave 07).

### D-37 — Allow-list reduced to Mojang, Fabric and Ornithe

**Status: Accepted (wave 02, 27 November 2026).**

**Context.** The first wave 02 list also contained hosts of Legacy Fabric and Maven Central, added
as a precaution. The wave prompt (section 6.2) only allows Mojang, Fabric and the old loader chosen
in wave 01 (Ornithe, D-02). The real installations of 26.3 and 1.8 (D-05) contacted only ten hosts.

**Choice.** `OFFICIAL_HOSTS` (`minecraft/officialHosts.ts`) contains exactly these ten hosts:
`piston-meta.mojang.com`, `piston-data.mojang.com`, `launchermeta.mojang.com`,
`launcher.mojang.com`, `libraries.minecraft.net`, `resources.download.minecraft.net`,
`meta.fabricmc.net`, `maven.fabricmc.net`, `meta.ornithemc.net`, `maven.ornithemc.net`. Legacy
Fabric and Maven Central are removed from it.

**Consequences.** A loader library hosted elsewhere, or a redirect to another host, is refused
(`DisallowedHostError`): the installation fails clearly instead of contacting an unexpected host.
Trying Legacy Fabric (second choice of D-02) or a new family hosted elsewhere will require adding
its hosts through a reviewed change, with this decision updated.

**Amended in wave U6C (D-233, 5 December 2026).** An eleventh host, `maven.neoforged.net`, holds the
NeoForge installers and the libraries their profiles list; it is the only one added. Forge's hosts are
not on the list (D-229).

### D-38 — Frozen render messages: glint, reserved fields, failure codes, cancellation

**Status: Accepted (wave 03, 28 November 2026).**

**Context.** Wave 03 opens enumeration and rendering. Waves 04 (entities) and 05 (animations) will
add settings; the message format must not change before then.

**Choice.** `render` carries `glint` (`off` or `frozen`), `tick` (always 0) and `staging` (always
`null`) from now on: the last two are reserved, an agent refuses any other value. Three failure
codes are added to those of the design: `invalid_job` (job received before `ready` or leaving the
session folder), `queue_full` (more than 16 jobs without a reply) and `cancelled` (job cancelled
before it started). A `cancel` message (engine to agent) cancels jobs not yet started; a job already
started runs to completion. The inventory is sent in chunks of at most 500 entries (`chunk`,
`lastChunk`), under the maximum line size.

**Consequences.** Schemas: `packages/contracts/src/agentProtocol.ts`; shared examples:
`tests/fixtures/protocol/`; description: `docs/AGENT_PROTOCOL.md`. Adding a setting later will
require a new protocol version or an optional field.

### D-39 — Variant keys computed by the agent, deterministically

**Status: Accepted (wave 03, 28 November 2026).**

**Context.** Several creative stacks share an identifier (potions, wool in 1.8...). Their images
must have stable, readable names from one session to the next (ASSET_FORMAT A.2).

**Choice.** `agents/common` (`catalog.VariantKeys`) first merges duplicates (same kind, same
identifier, same canonical `data`), then, per identifier: a single entry means no key; otherwise a
key drawn from the variant's properties (`default`, `meta-<n>`, a cleaned value, or the values
joined by `.` in the order of the names), and, in case of a tie, an 8-character suffix of the
SHA-256 of the canonical `data`. Allowed characters: `a-z0-9_.-`, 64 at most. Any remaining
file-name collision stops the session before any rendering (`findNameCollisions`), without renaming.

**Consequences.** The same game gives the same keys whatever the order in which entries arrive.
Changing the algorithm changes file names: a new render revision will be needed.

### D-40 — Catalogue of assemblies in `agents/common`

**Status: Accepted (wave 03, 28 November 2026).**

**Context.** A door, a bed, a tall plant, a double chest, an extended piston are drawn with several
blocks; crops have stages, some blocks have a lit state.

**Choice.** `agents/common/src/main/resources/catalog/assemblies.json` (`mas-assemblies/1`) describes
each assembly: parts (offset, state), variants (key, state) or variants drawn from a property
(`stage-{value}`). The `match` predicate (`door`, `bed`, `tall_plant`, `double_chest`,
`extended_piston`, `crop`, `lit`) is implemented by each adapter with the classes of its version; a
block covered by an assembly has no other block view.

**Consequences.** The catalogue is the same for all versions; a version's differences (in 1.8, the
lit state is a different block) are handled by its adapter and written in
`docs/VERSION_COMPATIBILITY.md`.

### D-41 — Engine checks on every image received

**Status: Accepted (wave 03, 28 November 2026).**

**Context.** I-1 and I-8: a wrong image must not pass for a good one, and the engine does not
blindly trust the agent.

**Choice.** Eight checks (`QUALITY_CHECKS`): file present, readable PNG, dimensions, checksum equal
to the announced one, non-empty image, block view not cut off, missing-texture checkerboard, image
not entirely opaque (a lost transparency gives an opaque background everywhere; a translucent icon
that fills its cell, like the tinted glass of 1.8, has no pixel with zero alpha and is still
correct). Checkerboard: a pixel is "magenta" if alpha ≥ 128, green ≤ 16, |red − blue| ≤ 16 and red ≥
60, "black" if alpha ≥ 128 and red, green, blue ≤ 16; the share is 2 × min(magenta, black) /
content pixels, because the checkerboard is half magenta, half black. Beyond 5 %
(`MISSING_TEXTURE_LIMIT`), failure. A first rule, which counted only magenta, wrongly rejected seven
genuinely magenta textures in 26.3 (bubble coral, magenta bed and Shulker box, magenta candle); the
minimum rule brings them back to 0 % and keeps 98.6 % for the real missing textures of 1.8
(farmland, lit furnace), measurements on the real renders of wave 03. An image that fails is moved
to `rejected/` in the session folder, never deleted. `empty_render` is counted as "no visual", outside
the failure rate.

**Consequences.** The same checkerboard definition exists in Java (agent warning) and in TypeScript
(engine decision); `mas render check` replays the checks on a finished session.

### D-42 — Session manifest, resume and quarantine

**Status: Accepted (wave 03, 28 November 2026).**

**Context.** A full generation lasts several minutes and may be interrupted or crash the game.

**Choice.** `session.json` (`mas-session/1`) is written atomically at the start, at most every 2 s
during rendering, and at the end. Jobs are numbered in a stable order (`j-000001`...). On resume, a
successful job whose file exists and whose recomputed checksum matches the manifest is kept;
enumeration is redone and must give the same set of keys. A crash is attributed to the oldest job
without a reply; after three crashes it goes into quarantine. A job without a reply for 120 s kills
the session, treated as a crash; at most six game launches per pass: each resume (`--resume`) is
again entitled to six launches.

**Consequences.** D9 is verified by interrupting a real session and then resuming it.

### D-43 — Visual expectations as measurements, tolerances, contact sheet in English

**Status: Accepted (wave 03, 28 November 2026).**

**Context.** I-4 forbids any game image in Git; yet the controls and reproducibility must be
verified.

**Choice.** The expectations (`tests/visual/expectations/<version>.json`,
`mas-visual-expectations/1`) are ranges of measurements (coverage, aspect, mean alpha, dominant hue)
and relations ("differs from": more than 1 % of pixels off by more than 8/255; "same silhouette as":
IoU of the alpha masks ≥ 0.98). Two renders are reproducible if fewer than 0.1 % of pixels differ
by more than 3/255. Local references live in `<data folder>/references/`, outside the repository.
The contact sheet is a developer page: in English, like the command-line output (D-26).

**Consequences.** An expectation is justified by what the game shows (`why` field), never by an
agent output.

### D-44 — A frozen world during renders

**Status: Accepted (wave 03, 28 November 2026).**

**Context.** A few of the game's drawings depend on time, chance or the date: animated textures, the
needle of a compass with no target (the game spins it at every tick with an uninitialised random
source), the star field of the End portal, the Christmas chest. Two renders of the same element
would differ, and the reproducibility tolerance (D-43) would not be met.

**Choice.** While the agent drives the game, and only then:

- animated textures stay at their first frame (`SpriteAnimationMixin` in 26.x,
  `TextureAtlasMixin` in 1.8);
- the `frozen` enchantment glint is taken at instant 0 (`GpuCanvas` in 26.x, `ItemRendererMixin` in
  1.8); `off` does not draw it;
- the needle of a compass with no target stays at the resting angle the game computes for the
  object's seed, the chance part at 0 (`CompassSpinMixin`); **replaced by D-115** (wave 11): this
  angle still depended on the world, all needles are now in the state of an item that nobody holds;
- the studio's passes have their own shader settings: screen size equal to the canvas, game time 0
  (End portal and gateway at instant 0), no camera, no menu blur (`GpuCanvas`);
- chests keep their ordinary texture from 24 to 26 December, when the game would otherwise take the
  Christmas texture from the computer's date (`ChristmasChestMixin` in 26.x, `ChestRendererMixin` in
  1.8); a collection does not depend on the day it is rendered;
- the game does not slow down when nobody touches the window (`FramerateLimitTrackerMixin`), and
  the studio instance is launched without a frame cap or vertical sync (`maxFps` 260, `enableVsync`
  false in its `options.txt`, never in the user's installation, I-3).

**Consequences.** These are the real engine's drawings at a fixed instant: no image is retouched
(I-1). A clock shows the time of the studio's world. The mixins do nothing in a game launched by
hand: they apply only when the engine has activated the agent.

### D-45 — Reframe on the final image when it touches the edge

**Status: Accepted (wave 03, 28 November 2026).**

**Context.** Framing is done on a 128 px trial. At the final scale, the game draws details that the
trial does not see. In 1.8, at several hundred canvas pixels per texel, the last row of pixels at the
far edge of a quad reads the texel just outside its UV rectangle: the GPU's texture-coordinate
precision is limited, and 1.8 does not have the slight UV shrink of recent versions. The melon and
pumpkin stems at stages 0 and 2 thus had a one-pixel line that touched the edge. The first rule, the
unit multiplied by 0.95 twice, was not enough: they ended up as `clipped`.

**Choice.** When the final render touches the edge, the content box is measured on that final
render. Each side that touches is pushed out by one box extent (`REFRAME_REACH`, what lies beyond is
unknown), and the framing is recomputed, at most twice (`MAX_REFRAMES`), then `clipped`. The first
render that fits is loose: it is reframed once, tight, on its own box. If this tight render touches
the edge again, the loose framing is redrawn and kept. Every final render redone gives
`framing_retried`.

**Consequences.** No image is retouched (I-1): the line is a real engine output and counts in the
framing. A case that already fit costs no extra measurement or render. In 1.8, the four stems are
rendered; only one other image changed (`tripwire`, which bit into the margin after the old 5 %
reduction).

### D-46 — Shared entity scale: measured at 128 px, minimum kept

**Status: Accepted (wave 04, 28 November 2026).**

**Context.** A profile can request `entity.scale: "shared"`: the same scale for all portraits of a
session, instead of a framing that fills each image (a Ghast and a Silverfish would then have the
same size). The shared scale is the one that lets the largest fit.

**Choice.** The engine first measures each portrait at 128 px (`SHARED_SCALE_MEASURE_SIZE`), without
supersampling (1), with fitted framing. The measurement images are written under `measure/` in the
session folder and are never exported. The target scale per portrait is `measured pixelsPerBlock ×
(size − 2 × margin) / (128 − 2 × margin at 128 px)`. The shared scale is the minimum of these
scales, multiplied by 0.98 (`SHARED_SCALE_SAFETY`, against rounding in the measurement). It is sent
in `render.scale.pixelsPerBlock` for each portrait. The agent keeps this scale, centres the content,
and answers `clipped` if it does not fit. The session manifest records `sharedScale {
pixelsPerBlock, measured, largest }`: the scale, the number of entities measured and the key of the
one that set the scale.

**Consequences.** A measurement costs one light render per portrait. Each image keeps its
`scale.pixelsPerBlock`, equal to the requested value.

### D-47 — `spawnable`: the game has a spawn egg

**Status: Accepted (wave 04, 28 November 2026).**

`entity.spawnable` is true when the game has a spawn egg for this type in this version. It is a fact
read from the game, not a studio rule.

### D-48 — Entity identifier in 1.8: the registered name, lowercased

**Status: Accepted (wave 04, 2026-11-28).**

**Context.** Before 1.11, entities have no namespaced identifier: the game registers them under a
name (`PigZombie`).

**Decision.** In 1.8, the identifier is `minecraft:` followed by the name registered in the game's
entity list, lowercased (`PigZombie` → `minecraft:pigzombie`). It is the identifier of the rendered
version (`docs/VERSION_COMPATIBILITY.md`, section 6), lowercased only because the identifier format
(`[a-z0-9_.-]+:[a-z0-9_./-]+`) requires it. The player and the abstract entries of the list are not
created by the registry: they are outside the enumeration and are written in the report.

**Addendum (wave 05, 1.12.2).** Since 1.11, the entity registry has namespaced identifiers:
`legacy-1.9-1.12` takes the 1.12.2 registry identifier as is (`minecraft:zombie_pigman`,
`minecraft:villager_golem`, `minecraft:evocation_illager`), without lowercasing. The 1.8 rule stays
that of `legacy-1.8`. In both cases, it is the identifier of the rendered version.

### D-49 — Portrait cameras: four presets, `@<camera>` suffix

**Status: Accepted (wave 04, 2026-11-28).**

**Decision.** Four presets, orthographic projection, same angles in all families
(`studio/Camera.java`):

| Camera | Yaw | Pitch |
|---|---|---|
| `default` | 30° | 15° |
| `front` | 0° | 0° |
| `side` | 90° | 0° |
| `back` | 180° | 0° |

Direction of the angles, from the javadoc of `studio/Camera.java`: yaw turns the entity around the
vertical axis (0: it faces the viewer; positive: its face turns toward the viewer's right); pitch is
the elevation of the view (0: at the entity's height; positive: seen from above). Direction checked
on the zombie: see `docs/RENDERING_GUIDE.md`, section 8.

A camera other than `default` is accepted only for `entity`: on `inventory` or `blockstate`, the
agent answers `invalid_job`. The camera is read in the element key and in the file name through the
`@<camera>` suffix, absent for `default` (`docs/ASSET_FORMAT.md`, A.2 and B.2). The `@` character is
allowed in an `out` path, except at the start of a segment.

### D-50 — Entity catalog `mas-entity-catalog/1`, one per family

**Status: Accepted (wave 04, 2026-11-28).**

**Decision.** Each agent family carries `catalog/entities.json` (`mas-entity-catalog/1`, class
`catalog.EntityCatalog`), which contains only property and value names (I-4).

- **Entity group**: the explicit `groups` table of the catalog takes precedence over the game
  category; otherwise the game category; otherwise `other`, with a warning that names the type.
- **Variant dimensions**: each has a `name` and either a `values` list (`key` + `nbt`), or
  `discover` (a source read from the game) with an `nbt` template containing `$value` and an
  optional `exclude`. Optional `option`: `villagerLevels`, `tropicalFish:named` or
  `tropicalFish:all` (the dimension is used only if the option is active).
- **Baby**: optional `baby` fragment, present only for types that have young.
- **Keys**: a value key follows `[a-z0-9_-]+` (no dot). The variant key is the value keys joined by
  `.` in dimension order, plus `.baby` (or `baby` alone for a type without dimensions).
- **Empty source**: a discovered dimension whose source is empty is absent: no variant is invented.

An invalid catalog is an adapter defect, never ignored.

### D-51 — Identical variants: reported by the engine, not by the agent

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 04: deviation from the wave prompt, section 6.2).

**Decision.** The engine reports two variants of the same entity and the same camera that have the
same `pixelHash` **and** the same `pixelsPerBlock`. The report appears in the command-line result
and in the report. It does not go through the agent's `warnings`, because the agent sees only one
render at a time: a deliberate deviation from the wave prompt (section 6.2). Slime sizes, framed to
fill the image, differ by scale: they are not reported. Observed in wave 04: with `fit` framing,
the sizes of the slime (1, 2, 4), the magma cube (1, 2, 4) and the Phantom (1, 4) give images that
are pixel-identical at different scales; the common scale tells them apart.

### D-52 — `outside_margin` check for portraits

**Status: Accepted (wave 04, 2026-11-28).**

**Decision.** The content of a portrait must stay within the requested `padding` margin, with a
tolerance of one pixel for the softened edge (`MARGIN_TOLERANCE`). The check
(`packages/core/src/session/qualityChecks.ts`) applies only to `entity` renders, and not if the
image is already `clipped`.

### D-53 — Variant data: save, merge, reload

**Status: Accepted (wave 04, 2026-11-28).**

**Decision.** To apply a variant's data, the adapter saves the entity, deep-merges the SNBT
fragments of `data.nbt` in order, then reloads it: in 26.x through `ValueOutput` / `ValueInput`, in
1.8 through NBT writing and reading. The entity is created client-side, never simulated, and
removed after rendering.

`entityVariants` enumeration options and default values:

| Option | Values | Default |
|---|---|---|
| `includeBabies` | boolean | no |
| `tropicalFish` | `named`, `all`, `none` | `named` |
| `villagerLevels` | boolean | no |

### D-54 — Group table: the game category, then the class

**Status: Accepted (wave 04, 2026-11-28).**

**Context.** The launcher draws from `entity.group` the creatures it can offer for sale (`animal`,
`aquatic`, `monster`, `villager`, `golem`). The explicit table of each family must therefore follow
a written rule, the same in all families.

**Decision.** A creature takes the group of its spawn category in the game (`MobCategory` in 26.x:
`MONSTER` → `monster`, `CREATURE` and `AMBIENT` → `animal`, aquatic categories → `aquatic`, like
`AbstractFish` fish, tadpole included, although of category `CREATURE`), except for three families
of classes that have their own group: villager and wandering trader (`villager`), golems (`golem`,
except the Shulker, an enemy of category `MONSTER`), Ender Dragon and Wither (`boss`). In 1.8, the
spawn category is the class or interface that `MobCategory` associates with each one
(`Entities18.gameGroup`: the monsters interface → `monster`, which puts the ghast and the slime,
which do not inherit from `MonsterEntity`, there; `AnimalEntity` and ambient creatures → `animal`;
`WaterCreatureEntity` → `aquatic`); golems come from the explicit table, which covers all of 1.8.
Non-living entities follow their class: projectile subclasses → `projectile`; boats and minecarts →
`vehicle`; item frames, paintings, armor stands, leash knots, End crystals → `decoration` (wave 04
prompt, section 8); the rest → `other`. Consequences noted during review: `zombie_horse`,
`camel_husk` and `zombie_nautilus` are `monster` in 26.3 (category `MONSTER`), `skeleton_horse` is
`animal`; in 1.8, the guardian is `monster` (`GuardianEntity extends MonsterEntity`), the Eye of
Ender is `other` (class `Entity`), and `entityhorse` stays `animal` for all its variants, zombie
and skeleton horses included, since 1.8 has only one type for them.

**Proof.** Independent review of the two tables against `EntityTypes` (26.3, 161 types, 161 rows)
and the 1.8 entity list (61 names, abstract `Mob` and `Monster` excluded, plus `LightningBolt`), on
2026-11-28: two corrections in 1.8, none in 26.3.

### D-55 — Common scale: the `other` group left out of the measurement

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 04).

**Context.** D-46 sets the common scale on the largest measured entity. The first real sessions in
common scale (`render-20261128-034319-5d69` in 26.3, `render-20261128-034319-2fa5` in 1.8) set it on
the lightning bolt (`lightning_bolt`): 3.63 and 3.66 pixels per block at 512 px, about 7 pixels for
a zombie. With `fit` framing, the lightning bolt measures 3.7 pixels per block, against 36.7 for the
giant and 40.7 for the Ender Dragon, the largest creatures. A common scale set on an effect no longer
allows creatures to be compared.

**Decision.** Entities of the `other` group (D-54: effects and technical entities, including the
lightning bolt, primed TNT, falling block, experience orb) are not measured and do not receive the
common scale: each is framed alone (`fit`), and its `scale.pixelsPerBlock` says so. The other groups,
creatures, vehicles, projectiles and decorations, share the scale (`inSharedScale`,
`packages/core/src/session/renderPlan.ts`). Two consequences:

- visual expectations for entities hold for `fit` framing: a session in common scale puts them under
  "outside the session" (`render check`);
- the entity scale mode is part of the settings of a reference gallery: a session of another mode is
  a conflict (`reference bless`) or is not comparable (`reference compare`).

**Alternatives rejected.**

- Excluding the lightning bolt alone: a per-identifier rule, to be redone at every version.
- Rendering the lightning bolt at the common scale: it does not fit in the image (`clipped` failure).
- Keeping D-46 as is: the scale is correct, but unusable.

**Reversible**: one function and two tests. The owner may prefer another boundary, for example only
living creatures.

### D-56 — `renderRevision` stays at 0 in the 0.4.0 agents

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 04).

**Context.** D-35 and `docs/AGENT_PROTOCOL.md` (section 3.1) require `renderRevision` to be raised
when a change to the adapter modifies the images: it enters the sources fingerprint (D-11), which
will make the affected elements of a library be rechecked (wave 06). The reproducibility fix of
`legacy-1.8` (fixed network identifier for portraits, the cage mob's head aligned with the body, the
alpha state of the inventory screen before each portrait) changes 34 portraits of 1.8 compared with
the first sessions of the wave.

**Decision.** `renderRevision` stays at 0 in `fabric-26` and `legacy-1.8` 0.4.0. The changed images
are entity portraits, new in this 0.4.0 version, which was never merged or published. The icons and
block views of wave 03 stay identical to their references (proof: `reference compare`, wave 04
report, section 5, private archive). No library exists yet. The revision will be raised at the first
change that modifies an image already produced by a version merged into `main`.

**Reversible**: one line of `gradle.properties` per adapter.

### D-57 — `fabric-26`: source variants, one jar per version

**Status: Accepted (wave 05, 2026-11-28).** Extends D-16.

**Context.** Wave 05 adds 26.2, the second most recent stable version, to `fabric-26`. A jar
compiled against 26.3 does not load in 26.2: 12 classes and 10 members are missing (jar references
compared with the 26.2 jar); compiled as is against 26.2, the adapter gives 47 errors. The GPU API
changed package (`com.mojang.blaze3d.*` in 26.2, `com.mojang.renderpearl.api.*` in 26.3), the
drawing of "features" changed shape, and a few calls were renamed (`PoseStack.mulPose` / `rotate`,
`BedBlock` / `AbstractBedBlock`, the Mixin target in `Minecraft.renderFrame`).

**Decision.** A single shared code base (`src/main`), compiled once per version against that
version; what changes is isolated in two classes per source variant, `GpuCalls` (types and calls of
the GPU abstraction) and `GameCalls` (other renamed calls), in `src/mc262`, `src/mc263` and
`src/mc264`. The shared code no longer names any GPU type. `gradle.properties` declares
`minecraft_versions=26.2,26.3`, the proven versions, and `scripts/build-agents.mjs` builds the
adapter once per version (`gradlew <task> -Pminecraft_version=<v>`): one jar and one `agents.json`
entry per version, each descriptor having to declare exactly its version. The `agents.json` format
does not change; an adapter without `minecraft_versions` is built once, as before. No Stonecutter:
two classes per version are enough, without one more tool.

**Consequences.** To add a nearby version to `fabric-26`: a `src/mc<v>` variant if the API changes,
then the version in `minecraft_versions` after a real trial (smoke, witnesses, generation). 26.1.2
was tried (56 compilation errors) and is not declared.

**Proof.** 26.2: smoke, two full generations, 90 witnesses out of 90; the 26.3 0.5.0 jar redoes the
4,581 images of the 26.3 gallery identically (wave 05 report, private archive).
`tests/tooling/buildAgents.test.ts`: per-version build, refusal of a descriptor that declares
another version, invalid lists refused before Gradle.

### D-58 — Engine and new families: configuration only, refusal that names the proven versions

**Status: Accepted (wave 05, 2026-11-28).**

**Context.** Wave 05 adds four families (`fabric-1.21.5-1.21.11`, `fabric-1.19.3-1.20.4`,
`fabric-1.15-1.16`, `legacy-1.9-1.12`) and a second version to `fabric-26`. Criterion G9 of the
prompt allows the TypeScript engine only per-family configuration, except for a justified deviation.

**Decision.**

- Configuration: one `options.txt` preset per new family (`OPTIONS_PRESETS`, `instanceManager.ts`),
  the common settings and `lang:en_us`, without `preferredGraphicsBackend` (absent before 26.2).
  Language codes are lowercase since 1.11: the `legacy-1.9-1.12` preset holds for 1.12.2, the only
  version the family proves, not for 1.9 or 1.10. The ranges in `families.ts` already existed
  (wave 02) and do not change.
- Justified deviation: the refusal of a version (`UnsupportedVersionError`, `agentCatalog.ts`) said
  "family not built" even when the family was built for a neighboring version (26.1 with `fabric-26`
  built for 26.2 and 26.3). It now names the versions the family proves and says to add the version
  after a real trial. Only the text changes: same error class, same `expectedFamily`, same
  exact-version selection. A false message would contradict I-8.

**Proof.** `packages/core/test/minecraft/agentSelection.test.ts` (each proven version selects the
agent and loader of its family; named refusals) and `instanceManager.test.ts` (six presets).

### D-59 — What moves up into `agents/common`, and the Mojang names of the hints in 1.21.11

**Status: Accepted (wave 05, 2026-11-28).**

**Context.** The wave 05 prompt (6.2) moves into `agents/common` the same code present in two
adapters, if it uses no game class. The three modern Fabric adapters had copied `AgentInfo` (reading
`mas_agent.properties`) and two of them `VariantProps` (variant properties drawn from item
components).

**Decision.**

- Moved into `common` (Java 8, Gson 2.2.4 API): `session.AgentInfo` (same fields, explicit errors
  when a key is missing or `renderRevision` is not an integer) and
  `catalog.ComponentVariantProps` (same result as the old class: 17 tests, and 300,000 random
  patches compared under Gson 2.10.1, 2.11.0 and 2.15.0, no difference).
- Staying in the adapters, because they handle game or loader types: the NBT `VariantProps` of
  1.20.1 and 1.16.5 (`fabric120/render/VariantProps`, `fabric116/render/VariantProps`), the
  `ClientModInitializer` entry points, mixins, `ItemScene`, `GameFacts`, `Enumerator`,
  `StudioDriver`, `Assemblies`, `EntityVariants`, the `Fabric*Bridge` bridges, and the OpenGL code of
  the legacy adapters (LWJGL 2 versus LWJGL 3).
- `special` and `modelKind` hints in 1.21.11: the game runs there with *intermediary* names, so
  `getSimpleName()` gave `class_10498`. The adapter holds a class → Mojang name table
  (`GameFacts.MOJANG_NAMES`): class literals are remapped with the jar, strings are not, and the
  table covers the 9 item models, the 13 special renderers and the 25 concrete block-entity
  renderers of 1.21.11 (decompiled sources). Same derivation as in `fabric-26` (`chest`, `block`…).
  The block views of 1.21.11 go through the level's block-entity renderer, not through a special
  renderer: their values follow that renderer (`bed`, `the_end_portal`, `campfire`), where 26.3 gives
  none (bed, campfire) or another one (`end_cube`). A class absent from the table comes out as
  `unmapped_<name>`, never taken for a readable name. No engine code reads these hints: they inform
  the session.

**Proof.** `gradlew check` of `agents/common`: 424 tests per Gson pass; 1.21.11 jar: `class_NNNNN`
literals and Mojang strings in `GameFacts.class`; final 1.21.11 session without any `class_\d+` hint
(wave 05 report, private archive).

### D-60 — Wave 05 lots run in parallel

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 05: deviation from the wave prompt).

**Context.** The wave 05 prompt (6.1) asks that one family be finished before the next begins.
`CLAUDE.md`, section 12, asks to finish as quickly as possible with several sub-agents, with no
limit on their number.

**Decision.** One lot per version (26.2, 1.21.11, 1.20.1, 1.16.5, 1.12.2) plus a sharing lot in
`agents/common`, in parallel, each with its exclusive files, its data in `.mas-data/wave-05/<lot>/`
and its jars placed by `.mas-data/wave-05/stage-agent.mjs` (never `agents/dist` during trials). Each
lot follows the steps of 6.1 for its version; the coordinator commits per family. Throughput
benchmarks are not measured during the lots (the GPU is shared): they are measured alone, at the end.

**Accepted consequence.** The final sessions of several versions ran at the same time: no throughput
is drawn from them. `gradlew --stop` from one lot also stops the daemons of the other lots (same
Gradle version).

**Reversible**: it is an organizational choice, the code does not reflect it.

### D-61 — `fishing_bobber` in 1.16.5 stays an explicit failure

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 05).

**Context.** In 1.16.5, `EntityType` declares the fishing bobber with `Builder.createNothing`:
`create` returns `null`. The four bobber jobs (one entry under four cameras) therefore fail as
`unsupported` ("the game refused to create"). In 1.20.1, the same type is "no visual".

**Decision.** The failure stays explicit and counts in the success rate (99.8% excluding no-visual,
3,276 out of 3,283). The contract does not change (I-1, I-8): putting the bobber among the no-visual
types would be a contract decision, not an adapter decision.

**Alternative rejected**: classifying "the game refuses to create" as `empty_render`, which would
inflate the no-visual count and hide a real difference between 1.16.5 and 1.20.1.

**Reversible**: a session engine choice, which the owner may prefer otherwise.

### D-62 — `legacy-1.8` stays at 0.4.0

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 05).

**Context.** The sharing of wave 05 (D-59) adds classes to `agents/common`, which the `legacy-1.8`
jar embeds. The adapter code does not change, and `reference compare` gives 1,421 images identical
out of 1,421 to the references with this jar.

**Decision.** `legacy-1.8` keeps agent 0.4.0 and `renderRevision` 0 (`agents/dist/agents.json`: one
0.4.0 entry, jar of 272,184 bytes); the other families are at 0.5.0. Raising the version without a
change of code or image would suggest a revision that D-56 reserves for rendering changes.

**Reversible**: one line of `gradle.properties`.

### D-63 — 1.16.5 adapter: level light, anger data, entity lighting

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 05: adapter choice, the most cautious).

**Context.** Three behaviors of 1.16.5 are not found in 1.20.1.

**Decision.**

- `LevelLightMixin`: full level light while the studio draws. Under the empty-world platform, sky
  light is 0; paintings and the falling block (which read `LevelRenderer.getLightColor`) came out
  almost black.
- Six `*AngerMixin` mixins (bee, iron golem, polar bear, wolf, Enderman, zombified piglin):
  `readAdditionalSaveData` casts `this.level` to `ServerLevel`, which a client level refuses; they
  give it the integrated server's level, for a `ClientLevel` and an active agent only. Without them,
  the 4 neutral babies failed (314 out of 318 over the 31 entities tried with babies).
- Entity lighting: `setupFor3DItems`, which is what the 1.16.5 inventory does (no
  `setupForEntityInInventory`). Compass and clock: rest image (model resolved without level or
  entity). End portal seen up close (`EndPortalDistanceMixin`).

**Proof.** Babies 636 out of 636; two final sessions pixel-identical (3,276 images).

**Reversible**: each mixin is a file of the adapter.

### D-64 — The expectations derivation kit stays out of Git

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 05: tension between I-1 and I-9, noted by the independent audit of wave 05).

**Context.** Visual expectations (`tests/visual/expectations/<version>.json`) are derived from the
jar of each version by a small software rasterizer that imitates the game's rendering (`lib.mjs`,
`png.mjs`, per-version generators). Since wave 03, it lives outside the repository
(`.mas-data/wave-03/derive/`, then `.mas-data/wave-05/A4/derive/` for wave 05):
`tests/visual/README.md` explains that it would be a substitute engine in Git, which I-1 excludes.
Consequence: the five wave 05 expectation files cannot be regenerated from the repository alone,
which goes against I-9.

**Decision.** The kit stays out of Git, as in waves 03 and 04. What makes the expectations
verifiable lives in the repository: the method (`tests/visual/README.md`, section 1), the `why`
field of each witness and the run on the real game (`npm run test:mc`, final sessions of the wave 05
report). A new family may derive its expectations according to this method, or measure them on a
real session reviewed by eye, and say so in its `why`.

**Alternative submitted to the owner**: put the kit in `tests/visual/derive/`, with a header that
forbids any use outside the tests and a check that prevents it from being imported by `packages/` or
`apps/`.

**Reversible**: move a folder.

### D-65 — Image comparison in pure JavaScript, without `sharp`

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 06: deviation from the wave 06 prompt, sections 6.5 and 7, which name `sharp`).

**Context.** The engine has been decoding and encoding PNGs in pure JavaScript since wave 03
(`packages/core/src/imaging/png.ts`, `pixelHash`, `compareImages`). The wave 06 comparison needs only
to decode two 512 px images and count pixels.

**Decision.** `imaging/imageComparer.ts` (`compareImageBuffers`) reuses this code: no native
dependency is added. Measurement: the 2,913 512 px pairs of the calibration (D-67) are decoded and
compared in 20 s, about 7 ms per pair, which weighs nothing against rendering (16 images per second
at best). `sharp` stays under consideration for the wave 09 exports (thumbnails, sprite sheets),
where D-15 keeps its rationale.

**Consequence for packaging (wave 10).** Nothing to declare in `asarUnpack` as long as `sharp` is
not added.

**Reversible**: `compareImageBuffers` is the only entry point of the comparison.

### D-66 — Update preview: enumeration only, then targeted rendering

**Status: Accepted (wave 06, 2026-11-28).**

**Context.** The plan (D-11) needs the enumeration of the target version to classify each key, and
the enumeration comes from the game (D-20). Rendering must cover only the elements to render.

**Decision.** `RenderRequest.targets` (session keys) restricts the final jobs. An update first runs
a `targets: []` session (enumeration only, nothing is rendered), computes the plan, then a session
that renders only the targets. A first generation is done in one full session: everything in it is
new. Targeted jobs keep their number from the full session; name collisions are searched across the
whole plan; a target absent from the plan makes the session fail (`target_not_found`) before any
rendering; a resume also compares the targets, ignoring their order. In shared scale, the
measurement covers all retained entities, targeted or not, so that a portrait rendered alone has the
collection's scale (D-46), which a test proves with the fake agent (same scale, same pixel hash).

**Cost.** One more game launch per update (startup of 5 to 13 s, wave 05).

**Alternative.** A single launch, with the plan computed during the session by an engine callback:
faster, but it mixes the plan into the render loop and complicates resuming.

### D-67 — Comparison thresholds: calibrated on two real generations

**Status: Accepted (wave 06, 2026-11-28)**; the margin is **accepted by the owner on 29 November 2026** (provisional since wave 06).

**Measurement.** Two successive full generations, same settings as the default profile, same
machine: 26.3 (2,930 jobs, 2,913 images rendered in both) and 1.8 (957 jobs, 947 images): all pairs
have the same `pixelHash`, maximum difference 0/255.

**Decision.** The ASSET_FORMAT A.5 thresholds (3/255 on one channel, 0.1% of pixels) stay the
default values: on the same machine they are not used, they leave a margin for a different driver or
graphics card, which were not measured. Ceilings accepted by the profile: 32/255 and 5%
(`COMPARE_LIMITS`). Detail: `RENDERING_GUIDE.md`, section 10.

### D-68 — Internal library formats

**Status: Accepted (wave 06, 2026-11-28)**; the point on `from`/`to` is **accepted by the owner on 29 November 2026** (provisional since wave 06).

- A single `update-plan.json` per pending version, in `UPDATED/<version>/`, even without any modified
  image; difference images in `UPDATED/<version>/DIFF/<path>` (ASSET_FORMAT A.1).
- `library.lock` and `collection.lock` locks; content of `METADATA/` fixed (ASSET_FORMAT A.6).
- `codeDriven` is true exactly when a reason is given (fingerprints and graph).
- The journal has no delete step: `mkdir`, `copy`, `move`, `write`.
- A writer refuses to rewrite a file of a minor version newer than its own.
- The profile's `paddingPercent` applies to block views and portraits, not to inventory icons
  (margin 0, as since wave 03).
- `frozen` follows A.5: a `historical` collection is frozen after its first integration; a `custom`
  one may be too.
- Mapping table: keys `from` and `to` (English, like all fields), instead of `de` and `vers` of the
  prompt; a reference may carry `#variant`.

### D-69 — Resource graph and fingerprints: caution first

**Status: Accepted (wave 06, 2026-11-28).**

**Decision.**

- One analyzer per era, chosen by the version string alone: `legacy` (1.8 to 1.12.2: the model comes
  from the agent's `renderHints.model`; a variant is chosen by exact key, otherwise by a uniform
  subset of properties that designates only one model), `flattened` (1.13 to 1.21.3:
  `models/item/<id>.json`), `item-definitions` (1.21.4 and 26.x: `items/<id>.json`).
- Everything not resolved with certainty is `codeDriven`, with its reason: entry flagged by the
  agent, `builtin/*`, `special` model, `select`, `condition`, `range_dispatch`, `composite`,
  `bundle`, `overrides`, computed tint, missing model or texture, parent loop, unreadable JSON, and
  every entity portrait. On the real 26.3: 1,219 targets out of 2,930 (565 portraits, 598 icons, 56
  block views), therefore rendered and compared at every update.
- The particle texture is not a dependency (it is not visible in the image).
- The fingerprint takes only what changes the image: dependencies and their sha256, entry data that
  affects the drawing, render type settings, camera, family and the agent's `renderRevision`; not
  names, creative order or stack size, which are refreshed in the index without rendering.
- Jar reading: at most 200,000 entries (20,000 is not enough for 26.x). Measurement on the real 26.3:
  2.54 s for 2,930 targets (opening 1.86 s, graph 0.46 s, fingerprints 0.22 s); rerun three times
  afterwards: 2.7 to 10.2 s depending on the disk cache state (`.mas-data/wave-06/perf-4-jar.log`).
- Test fixtures: text sources in `tests/fixtures/synthetic/jars/`, assembler in
  `packages/core/test/resources/syntheticJars.ts` (a `core` test imports nothing outside its
  package); zips and PNGs are built at test time.

**Reversible**: one fewer `codeDriven` reason is one more analyzer.

### D-70 — Library transactions: replay, otherwise rollback

**Status: Accepted (wave 06, 2026-11-28)**; confirms and refines D-12. The freeze is **accepted by the owner on 29 November 2026** (provisional since wave 06).

- The journal (`METADATA/journal.json`) is written and synced before any step; the contents to write
  and the backups are prepared in `TEMP/` with their sha256. At the start of every command, an open
  journal is replayed from the first step (each step is idempotent, checked by sha256); if a step is
  impossible (prepared content damaged or missing), rollback in reverse order from the backups.
  Never any deletion in `LIBRARY/` or `ARCHIVE/`. An unreadable journal: `recovery-failed`, nothing
  is touched. A closed journal is filed in `METADATA/journals/`. Full model:
  `packages/core/src/library/README.md`.
- Proof: 141 injected interruptions (47 points, three variants) then recovery: state from before or
  after, never mixed; a separate test also interrupts the recovery itself.
- `TEMP/` emptied under an open journal (finding of the wave 06 audit): before undoing anything,
  rollback checks that each copy to put back exists with its sha256; otherwise `recovery-failed`
  without changing anything. Before this check, a rollback could stop halfway and leave a third
  state. Tested at the 47 points (29 before, 3 after, 15 refusals). ASSET_FORMAT A.1 now says that
  `TEMP/` is never emptied while a journal is open.
- Only `library/transaction.ts` and `library/staging.ts` write into a library, which
  `tests/tooling/libraryWrites.test.ts` checks on the code of `library`, `diff`, `workflows`,
  `resources` and `watch`. Since wave 09, `export`, which writes outside the library (D-93), has its
  own rule there: only `exporter.ts`, `destination.ts`, `zipWriter.ts` and `profiles.ts` write, and
  the destination is kept outside the library. The staging area is not journaled: each deposit there
  is atomic file by file. (Since wave U6A the ZIP writer is `platform/zipWriter.ts`, shared with the
  pack store, D-210; it still writes only where its caller sends it.)
- Frozen collection: only reading and verification remain possible; verification may write its
  report and a history line (`frozenAllowance: 'verification-report'`). The copy of a frozen
  collection stays frozen, unless it becomes `current` or `snapshot`.
- `ARCHIVE/` accepts a copy only if the file is absent or identical; a `write` enters it only during
  a duplication. Disk missing, read-only or full: error before any write.

### D-71 — Categories, paths and index

**Status: Accepted (wave 06, 2026-11-28).**

- `library` does not import `imaging` (ARCHITECTURE 3.2): the PNG decoder is passed to it as a
  parameter (`imageFacts(png, decoder)`, `verifyCollection(dir, { decoder })`).
- Redstone tab: `redstone` up to 1.16, `minecraft:redstone_blocks` from 1.19.3. Spawn egg recognized
  by identifier (`spawn_egg`, `*_spawn_egg`). An icon of an entry that is not an item falls into
  `other` (rule 9, reported).
- Sticky category and sticky path: an already indexed element keeps its category and path; only a
  correction in `category-overrides.json` changes them. The image is then **copied** to its new path:
  the transaction refuses any move that would start from `LIBRARY/` or `ARCHIVE/` (I-5), so the old
  file stays, and `mas library verify` reports it as an image without an index entry; removing it
  remains a manual action (provisional since wave 06, accepted on 2026-11-29 with the technical
  decisions confirmed as a block by the owner: this is rule I-5, no automatic deletion).
- A namespace folder that would carry a reserved Windows name is an error, without renaming.
- The verifier also translates `collection.json` problems into findings and checks I-2: a
  fixed-version collection holds only images of its version.
- Index loading budget (150 ms for 5,000 elements) measured alone (`MAS_PERF=1`, without coverage:
  76 ms); in the full suite, under coverage, the safeguard is 1 s.

### D-72 — Update plan: what is a candidate

**Status: Accepted (wave 06, 28 November 2026).**

- A scope (`keys`, `categories`) exists only for regeneration; a frozen collection is refused;
  a collection other than `current` never changes version.
- A candidate (rendered, then compared) is: a changed or unknown fingerprint, `codeDriven`, a
  changed image setting or a changed agent revision (everything the agent renders, with an alert that
  explains it), `--full`, an element that reappeared, an element in the scope of a regeneration, a
  control sample (2%, reproducible draw by sha256(seed + key)).
- A candidate with no possible comparison (dimensions, unreadable PNG) is `updated`. The thresholds
  are those of the profile, checked and not reapplied at integration.
- A rejected, pending or failed element keeps its previous fingerprint: it becomes a candidate again
  at the next update.

### D-73 — Workflows: sessions outside the library, two transactions per preview

**Status: Accepted (wave 06, 28 November 2026)**; refusing an archive conflict is **accepted by the owner on 29 November 2026** (provisional since wave 06).

- `workflows` does not prepare the game (it does not import `minecraft`): the caller passes it a
  `GameAccess` (version, read-only client jar, agent, sessions folder, session opening). Render
  sessions live outside any library, in `<data>/sessions` (emptied by `mas cache clean --sessions`),
  under a name derived from the collection and a fingerprint of its folder. The identifier of a
  generation is deterministic and the render session of an update is recorded in the plan: an
  interrupted preview resumes where it stopped.
- A preview writes two transactions: images, fingerprints and pending graph
  (`UPDATED/<version>/fingerprints.json`, `resource-graph.json`), then plan, report and history.
  Integration copies these two files into `METADATA/`.
- Archive conflict: if `ARCHIVE/<version>/<path>` already exists with different content (a second,
  genuinely different regeneration in the same version), integration is refused before any write
  (`archive-conflict`, keys given): nothing is deleted or overwritten.
  Alternative submitted to the owner: an archive name qualified by the collection revision, which
  would change ASSET_FORMAT A.1.
- A `historical` collection is frozen in the very transaction of its first integration: a power cut
  cannot leave a collection integrated but not frozen. This integration is refused (`plan-state`)
  while an element of the preview is waiting for a decision, since nothing could be decided
  afterwards; `update integrate` without `--yes` announces the freeze. `library verify` does not
  offer to regenerate a frozen collection, which would refuse it (audit findings).
- Pending elements are not integrated; they stay in the staging area. On a frozen collection,
  abandoning the staging area is refused like any other change.
- After integration, `UPDATED/<version>/` keeps the plan (state `integrated`), the fingerprints, the
  graph and the difference images, as a trace of the update. `collection list` and
  `collection show` no longer count an integrated or abandoned version as "pending", unless images
  remain there (pending or refused elements). Observed during the real-game run: the `STAGED`
  column showed `26.2, 26.3` after both integrations.

### D-74 — Search, mappings, verification, watch

**Status: Accepted (wave 06, 28 November 2026).**

- `find` writes nothing except the recovery of a journal left open, done as in the other commands
  when the library is opened; an identifier without a namespace gets `minecraft:`; no mapping is
  inferred: without a line in `id-mappings.json`, the answer is "no known mapping".
- `mappings add|remove`: one transaction (`id-mappings.json` and one history line), refused on a
  frozen collection; adding the same line twice does nothing; an existing pair with another source
  or another note is refused, with no overwrite.
- `library verify` keeps the lock, repairs nothing and **does not replay** an open journal: it
  reports it (this is one of the findings of 6.9) and writes no report while it is open. All the
  other commands, except `library init`, first replay or roll back an open journal and say so on the
  error output.
- `watch check` writes nothing apart from that same recovery; for each collection it says what is
  waiting in its staging area and the proposed action.
- Command line: the collection is named with `--collection <id>` in `update` and `regenerate`, the
  form of the actions the engine proposes, which can therefore be copied as they are.

### D-75 — Interface mockups adopted pending the owner

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 07).

The wave 07 prompt asks to submit the mockups to the owner before building the screens (milestone
J1). The owner was not available at the time: the mockups were produced, then followed as they were
for the screens of the wave. Reversible: the screens use only the tokens and components of
`apps/desktop/src/renderer/`, which a correction of the mockups changes without touching the engine
or the contract. The owner validates or corrects the mockups afterwards, through a fix wave.

Three choices made by default in the mockups, for the owner to settle:

- priority order of the main action of the Dashboard: folder not found, no library, interrupted
  operation, no collection, active collection never generated, new version released, everything up
  to date;
- no inspector on the Settings screen;
- collection type labels: Current, Historical, Snapshot, Custom.

### D-76 — Window ⇄ engine contract

**Status: Accepted (wave 07, 28 November 2026).**

- Single source: `packages/contracts/src/ipc/` (`@mas/contracts/ipc`). A command has a request
  schema, a result schema and an owner: `main` (window and system: dialogs, opening a folder,
  external links, title bar theme, answer to closing) or `engine` (everything that goes through
  `@mas/core`). Five events: `engine.status`, `operation.updated`, `library.changed`,
  `library.recovered`, `app.closeRequested`.
- Validation on both sides: the main process router validates the envelope, the command and the
  payload before relaying; its engine host validates every result and every event before passing it
  to the window; the engine revalidates what it receives. An error is `{ code, message, detail? }`;
  the core codes (`stale-preview`, `recovery-failed`, `locked`…) pass through unchanged, and the
  window translates the ones it knows.
- The results of commands and operations reuse the schemas of the CLI `--json` outputs
  (`mas collection list`, `mas update preview`…): the window and the command line read the same
  thing, defined once.
- Long operation (generation, integration, rejection, verification, cache cleaning): the command
  answers immediately with an `op-…` identifier; progress, completion and result arrive through
  `operation.updated`, which carries the full snapshot each time; cancellation through
  `operations.cancel`. Only one game session at a time in the engine.
- Commands that integrate, reject, clean the cache or change the library folder require
  `confirm: true`, sent only after a dialog that says what will be touched and what will not
  (equivalent of `--yes`). Creating, renaming or duplicating a collection, starting a generation
  (preview in the staging area only), creating the library and changing a setting do not require it,
  as in the command line.
- The window imports neither Electron, nor Node, nor `@mas/core`; the preload imports only
  `electron` and `@mas/contracts/ipc/channels` (constants without zod, for a light preload); the
  main process imports from core only `@mas/core/paths` (configuration folder, before the engine
  starts) and `@mas/core/safePath` (safe paths of the `mas-asset://` protocol).
  `@mas/core/testing` (fake agent, fake game) is imported only by the tests and the engine test
  entry point, built only for `npm run test:e2e`. ESLint rule `mas/boundaries`.
- `settings.json` gains three optional fields: `desktop` (theme, language, end of first run), `game.memoryMb`
  (1,024 to 16,384 MiB) and `renderDefaults` (render settings of a new collection). The CLI ignores
  them and keeps them (loose object).

### D-77 — Desktop application versions

**Status: Accepted (wave 07, 28 November 2026).**

Same major versions as the launcher (D-03), latest minor version published at least two weeks ago
(supply chain caution): Electron 44.11.3, electron-vite 5.0.0, Vite 7.3.8, `@vitejs/plugin-react`
5.2.0, React 19.3.1, Tailwind CSS 4.3.5, i18next 26.7.2, react-i18next 17.1.13, lucide-react 1.72.0,
Inter and JetBrains Mono through `@fontsource` 5.3.0, Playwright 1.65.1,
`eslint-plugin-react-hooks` 7.1.1. Electron 44.11.6 (24 November), Electron 45, Vite 8, i18next 27
exist; not adopted (too recent, or a different major version from the launcher).

The Electron binary is downloaded on first use from the official Electron releases on GitHub,
verified by the SHA-256 fingerprints of `checksums.json` shipped in the `electron` package
(fingerprints pinned by `package-lock.json`). npm 11 blocks unapproved install scripts: esbuild's is
not approved, and it is not needed (binary provided by its platform package).

### D-78 — Interface tests without a downloaded browser

**Status: Accepted (wave 07, 28 November 2026).**

`npm run test:ui`: Playwright drives the Chrome or Edge already installed (`channel`), on the built
renderer wired to the simulated engine (`src/renderer/testing/`); no browser is downloaded.
`npm run test:e2e`: Playwright drives the Electron application built in `e2e` mode, whose engine
comes from the test entry point (fake agent, offline catalogue, temporary library).
The fake agent exists in no other build.

### D-79 — Cache and machine outputs in core

**Status: Accepted (wave 07, 28 November 2026).**

Technical necessity: the window cannot import the CLI (nothing imports `@mas/cli`). Measuring and
cleaning the data folder move from `packages/cli/src/commands/cache.ts` to
`packages/core/src/minecraft/cache.ts` (`readCacheReport`, `cleanCache`), with the per-version, Java
runtime and instance detail requested by Settings; the CLI calls them and its output does not
change. The builders of `--json` outputs that the window reuses move likewise to
`packages/core/src/workflows/outputs.ts`.

### D-80 — Proof of ownership required to leave the first run

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 07).

The prompt (section 6.6) asks for the attestation at first run and blocks every download and every
game launch without it (D-06); it suggests that one could browse the application without having
given it. Default choice, the most prudent: the window stays on the first run as long as the
attestation is not recorded and the wizard is not finished (`desktop.firstRunCompletedAt`,
`shell/gate.ts`). Without it, the application is of no use (nothing renders without the game) and the
engine refuses in any case the commands that download or launch (`license-required`). Reversible:
making the attestation optional in the first run touches only `gate.ts` and the screen.

### D-81 — Clipboard and folders refused for the library

**Status: Accepted (wave 07, 28 November 2026), after the independent audit.**

- The window refused every permission, which always made "Copy commands" fail. Only writing to the
  clipboard (`clipboard-sanitized-write`) is granted, to the main frame of an entry page; reading the
  clipboard and every other permission remain refused. Rejected: an IPC command
  `clipboard.writeText` (contract widened for the same effect).
- The engine refuses (`folder-refused`) a network or device library folder, a drive root, the user's
  `.minecraft` folder and what it contains (I-3), and the application's configuration and data
  folders, real path included (`src/engine/folderPolicy.ts`). Not adopted for now: accepting only
  the last path returned by the folder picker (the first run also offers the default folder).

### D-82 — 128 px thumbnails in pure JavaScript, outside the library, named by fingerprint

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 08: a deviation from the wave 08 prompt, section 6.1, which names `sharp`).

**Context.** The explorer grid never loads a full-resolution image: it needs a thumbnail per image,
computed by the engine, stored outside `LIBRARY/` and invalidated when the image changes.

**Choice.** As for comparison (D-65), no native dependency: `imaging/resize.ts` downsizes by area
average in premultiplied alpha (transparent edges do not bleed) with `decodePng`/`encodePng`; an
image of 128 px or less is kept as it is and the window enlarges it without smoothing.
`workflows/thumbnails.ts` writes `<data>/thumbnails/<collection>/<sha[0..2]>/<sha256>.png`
atomically: the name is the fingerprint of the source, so a modified image has another thumbnail and
a thumbnail is never stale. The source is read again and its fingerprint verified before downsizing.
Nothing is written in the collection folder (test). Thumbnails are made on demand, when the
virtualized grid displays the cell (`thumbnails.ensure`, called by the window before the
`mas-asset://thumbnail/…` address), and in advance, in the background, after each successful
integration (`pregenerateInBackground`, a single run per collection; failures, missing sources and
changed fingerprints are counted and logged, never hidden). The `thumbnails` folder is named only
once, with the other data subfolders, in `DATA_SUBFOLDERS` (`packages/core/src/platform/paths.ts`),
which the engine and the main process read.

**Measurement** (28 November 2026, development machine): a 1,024 px image downsized to 128 px in
7 ms.

**Limit.** Thumbnails of images that are no longer in any index are not deleted automatically (I-5:
no automatic deletion); they are removed with the data folder. `sharp` remains an option in wave 09
if exports need it.

### D-83 — Explorer search in the engine, in memory, one typo tolerated

**Status: Accepted (wave 08, 28 November 2026).**

The search index (`packages/core/src/library/search.ts`) is built in the engine from
`LIBRARY/index.json` and the history; it is kept in memory per collection and rebuilt when the index
changes. The window receives only one page of elements (at most 1,000) with only the grid fields,
the facets and the total (`explorer.search`). Search by name (English) and by identifier, ignoring
case and accents; a simple typo (Damerau-Levenshtein distance 1: one letter too many, too few,
changed, or two letters swapped) is tolerated on words of 4 letters or more, and the window says
which word was corrected. Values of the same filter combine with OR, the filters among themselves
with AND. Rejected: an index in the window (it would need the whole index sent to it, contrary to
section 7 of the prompt).

**Measurement** (28 November 2026, development machine,
`packages/core/test/library/search.test.ts`): 5,000 elements, index built in 55 ms, query in 0.6 ms
at most; 20,000 elements, 226 ms and 2.1 ms at most.

### D-84 — mas-asset:// with three hosts, one shared parser

**Status: Accepted (wave 08, 28 November 2026).**

The image protocol keeps its wave 07 form for the images of a collection
(`mas-asset://collection/<collection>/<zone>/<path>.png`) and gains two hosts:
`thumbnail/<collection>/<sha256>.png` (the thumbnail, resolved by the engine then served only if its
real path is under `<data>/thumbnails/`) and `session/<session>/<path>.png` (the latest renders of a
game session, for the studio). The window builds the addresses and the main process checks them with
the same pure module (`apps/desktop/src/shared/assetUrls.ts`): segment by segment on the address as
written (before `URL` normalizes `..` or escapes), no query, no fragment, no credentials, no port.
Screens never build an address themselves: they go through `appState.images`
(`renderer/ipc/imageUrls.ts`), which the development pages replace with synthetic SVG images (never
a game texture).

The comparator reads the pixels of both images in a canvas. The protocol is therefore declared
`corsEnabled`, and a response carries `Access-Control-Allow-Origin` only for the origins of the
window pages: `null` or `file://` for pages loaded from disk, and the address of the development
server. Any other origin receives the image without this header, hence without access to its pixels.

### D-85 — The studio observed by the engine, without touching the core

**Status: Accepted (wave 08, 28 November 2026).**

The studio shows the real state of the game client. The engine wraps the opening of game sessions
(`openSession` of the game access, `apps/desktop/src/engine/backend.ts`) and hooks into the session
events already provided by core (`SessionEvents`: state, log, heartbeat, failure), the handshake
(`hello`: agent, version, graphics processor, capabilities) and the render results. It keeps a
snapshot of them (`StudioSnapshot`) emitted at most four times per second (`studio.updated`).
No change to `packages/core`; the agent protocol is unchanged.

### D-86 — Routes that carry a preset

**Status: Accepted (wave 08, 28 November 2026).**

The dashboard and the screens lead to a filtered screen (section 6.7 of the prompt): the route
carries what the screen opens (explorer filters and text, entity gallery, chosen element; Updates
collection; report filters). Two routes are equal when their fields are, whatever their order
(`routeKey`). The comparison, the history timeline of an element, the review of an update, the full
log of a session and a report each have their own page: a page scrolls with the window, whereas a
panel or a dialog box would have to scroll internally (owner's rule 2). No address or history
beyond going back.

### D-87 — Cache cleaning waits for game sessions

**Status: Accepted (wave 08, 28 November 2026).**

Cache cleaning (`cache-clean`, Versions screen) and the operations that read or write the version
store (generation, update preview, regeneration, installation) never run at the same time
(`apps/desktop/src/engine/operations.ts`, `USES_CACHE`). The one that arrives second is refused as
`busy`, with the reason, and nothing is queued: the user starts the action again when the other is
finished. Two cleanings do not run together either. This choice prevents a jar or a library from
disappearing under a game session.

### D-88 — Keyboard shortcuts fixed for the whole application

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 08: the prompt asks for shortcuts without naming them all).

- **Everywhere**: `Ctrl+K` or `/` put the cursor in the search of the screen (explorer).
  `Alt+1` to `Alt+8` open the sections in the order of the rail; on an AZERTY keyboard, the keys of
  the number row also work, without Shift. `?` opens the shortcut help and `Esc` closes it.
- **Explorer**: arrows, `Page Up`/`Page Down`, `Home`/`End` and `Enter` in the grid.
- **Update review**: `A` accepts, `R` rejects, `S` skips, `←`/`→` go to the previous or the next,
  `U` or `Ctrl+Z` undo.
- **Comparator**: `1` to `4` change mode, `+` and `-` zoom, `0` reframes; on an AZERTY keyboard,
  `&`, `é`, `"`, `'` and `à` also work, without Shift. These keys are listened to by the component
  itself (prop `shortcuts`), on the comparison page and in the review. The single list is
  `apps/desktop/src/renderer/shell/shortcutList.ts`, which the help displays.

A key typed in an input field stays with the field (`useShortcuts`). On a slider, a radio button or
a tab, the arrows of the review stay with the control (the comparator overlay slider): the shortcut
then returns `false` and nothing is prevented (`dispatchShortcut`). No focus outline is added to
show the target of a shortcut (owner's rule 1).

### D-89 — An integration that leaves rejected elements is finished

**Status: Accepted (wave 08, 28 November 2026).**

After an integration, the images of rejected elements or elements left without a decision stay in
`STAGING/` (D-72: these elements keep their fingerprint and come back at the next update), and the
`core` collection list keeps their version among those that are waiting. The end-to-end journey
(`tests/e2e/updateJourney.spec.ts`) showed that the window then took the `integrated` plan for an
interrupted preview: "Resume preview", no integration summary.

- The engine says `staged` only if a preview is waiting for a decision (`isPendingStaging` of
  `core`: plan scheduled, rendering, ready or unreadable); the leftovers of an integration leave the
  collection `ready` (`collectionFacts`). The message that refuses integration says so.
- The Updates screen of a collection shows the summary of the last integration, then a notice
  "N images left aside" with "Discard these images…" (`leftoverOf`, `LeftoverNotice`). The collection
  page, the studio and the list read the same state.
- `core` is not modified: `mas collection list` still lists these leftovers, which
  `mas update discard` deletes; a preview of another version remains possible, a new preview of the
  same version first asks to discard them (rule of `core`).

### D-90 — The explorer budget, measured and not met, stays as it is

**Status: Superseded by D-114, accepted by the owner on 29 November 2026** (provisional since wave 08).

**Finding.** Measurement alone on the development machine: Ryzen 5 5600X, 120 Hz screen, 1,280 × 800
window, 5,000 synthetic elements, `npm run perf:explorer -- --count 5000,20000`. The full figures
are in `docs/TEST_PLAN.md`, section 2.6.1.

- **Met in the standalone measurement**: frames per second, with 58.8 cold and 71 warm (floor of
  57). It is not met in the `npm run test:e2e` measurement: 55.7 cold.
- **Not met**, scrolling: frames longer than 32 ms, 7 cold (50 ms at worst, at the start of
  scrolling) and 47 warm (91.6 ms at worst).
- **Not met**, memory: 620 MB at rest, 918 MB at most. This is the sum of the working sets of all
  processes, for a budget of 600 MB. The render page goes from 153 to 406 MB during scrolling,
  because it keeps the decoded thumbnails.
- **Not met**, the first search: 183 ms for a budget of 150 ms. Later searches take 1.2 ms median.

**Provisional choice.** The budgets of the prompt stay as they are and the test stays red.
`explorerPerf.spec.ts` is part of `npm run test:e2e`, which therefore counts one known failure. No
threshold is relaxed and the failure is not marked as expected (I-8). The wave report records K2 as
not met.

**Leads, for the fix wave or wave 11**:

- set the thumbnail address only below a scrolling speed;
- empty the page's image cache when leaving the explorer (`webFrame.clearCache`);
- build the search index as soon as the collection is opened;
- review the definition of the memory budget with the owner: the whole application, or the render
  page alone (406 MB at most).

### D-91 — Export images in pure JavaScript, without `sharp`

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 09).

The wave 09 prompt (section 7) plans on `sharp`. Native image libraries were already rejected for
image comparison (D-65, wave 06) and for thumbnails (D-82, wave 08): `sharp` embeds libvips, one
binary per platform, to be packaged and signed in wave 10. Measurement before choosing, on the
development machine: 2,500 real 512 px images of the current collection read, decoded, downsized to
64 px then encoded in 12.1 s with `imaging/` (reading 1.6 s, decoding 6.0 s, downsizing 3.3 s,
encoding 1.2 s; AMD Ryzen 5 5600X, Node 24.22.1, measurement of 29 November 2026 stored in
`.mas-data/wave-09/perf/imaging-bench.json`), for a budget of 30 s for the whole `sprites-64`
export.

- The export uses `imaging/png.ts`, `imaging/resize.ts` and a streaming PNG encoder
  (`imaging/pngStream.ts`) for large sheets: no new dependency, nothing native.
- If a real measurement ever exceeds the budget, `sharp` remains the option, behind the same
  interface (`resizeToFit`), without changing the format.

### D-92 — Downsizing by area average in premultiplied alpha, never enlargement

**Status: Accepted (wave 09, 28 November 2026).**

- Every downsizing goes through `resizeToFit` (`imaging/resize.ts`): each target pixel is the
  average of the source area it covers, weighted by alpha (premultiplied). When the ratio is an
  integer (512 → 256, 128, 64), it is exactly the average of the blocks, with no dark fringe on a
  semi-transparent edge; flat items stay sharp when the target is a multiple of 16. When it is not,
  the same area average serves as high-quality resampling.
- Requested size equal to the source: the image is copied byte for byte (fingerprints unchanged).
- Requested size larger than the source, image or sheet tile: `upscale` problem, before any write,
  which gives the source size and the resolution to regenerate. No image is enlarged.

### D-93 — An export is written alongside then swapped in; the old one is moved, never deleted

**Status: Amended by the owner on 29 November 2026** (provisional since wave 09).

- **Owner's decision.** The old export goes to the Windows Recycle Bin instead of staying renamed
  alongside. Implementation: the swap does not change, the old export is first renamed to
  `<name>.replaced-<YYYYMMDD-HHMMSS>`; only then, if it is on a local fixed drive (no UNC path; real
  path resolved, `subst` or mapped drive included), it goes to the Recycle Bin
  (`packages/core/src/platform/recycleBin.ts`). The sending goes through `IFileOperation`, launched
  by Windows PowerShell with a fixed script; the path goes through an environment variable, never in
  the script. Any item that Windows would delete permanently (Recycle Bin disabled or too small, no
  `TSF_DELETE_RECYCLE_IF_POSSIBLE`) is abandoned, and success is admitted only if the item arrived in
  the Recycle Bin and then disappeared from its folder. `Microsoft.VisualBasic.FileIO.FileSystem` is
  rejected: its `OnlyErrorDialogs` option sets `FOF_NOCONFIRMATION` and would permanently delete,
  without a word, an item that is too large. In all other cases (network, removable, refusal,
  error), the `.replaced-…` stays alongside, as before, and the result says so: field
  `previousExport` (`place` `recycle-bin`, `aside` or `unconfirmed` if the item disappeared without
  Windows confirming the Recycle Bin, with `reason`: `unsupported-platform`, `not-local-drive`,
  `not-recyclable`, `recycle-failed`). The export succeeds whatever happens to the old one. The
  recycler is injected: the tests, the engine harness and the `e2e` build keep the old one alongside
  and never touch the machine's Recycle Bin; a real test, skipped by default, is enabled with
  `MAS_TEST_RECYCLE_BIN=1` (`packages/core/test/export/recycleBin.test.ts`). Limit: the refusal of a
  permanent deletion is verified only with a fake PowerShell, not on a machine whose Recycle Bin is
  disabled.

- The export is written to a temporary folder (or ZIP file) next to the destination, then swapped in
  by renaming. `export.json` is written last, just before the swap, after rereading the source index
  and the last check of the destination; a ZIP receives its central directory only at that moment.
  An interrupted export (cancellation, full disk, error) leaves only its temporary item, which the
  export removes: never a half-filled folder that looks valid. A process killed before the swap
  leaves a temporary `.<name>.mas-export-<hex>` without `export.json` (or an unreadable ZIP), never
  removed automatically: to be deleted by hand.
- The destination is refused (`destination-unwritable`) inside or around the library, according to
  the names given then according to the real paths (`realpath` of the nearest existing ancestor:
  junctions, links, 8.3 short names and `subst` drives resolved), at planning and again just before
  the swap (wave 09 audit, M1). Limit: a parent folder replaced by a junction during the export
  would still receive transient writes; the swap itself is refused.
- Absent or empty destination: written. Destination that contains a previous export (`export.json`
  of format `mas.export`, or a ZIP that contains one): replaced only on explicit request
  (`--replace`, or the window confirmation). The old export is **moved** alongside under the name
  `<name>.replaced-<YYYYMMDD-HHMMSS>`, never deleted. Any other content: refusal
  (`destination-not-empty`), never a mix.
- Details: the timestamp is in universal time (UTC); a name already taken gets a suffix `-2`,
  `-3`…; a replaced ZIP keeps its extension (`archive.replaced-20261128-212108.zip`). An empty
  destination is removed (`rmdir`, which refuses a non-empty folder) just before the rename. If the
  final rename fails, the old export is put back in place.
- The parent folder of the destination must exist: the export does not create a directory tree
  (`destination-unwritable` otherwise).
- Default choice, reversible: the owner may prefer the recycle bin or deletion of the old export.
  Moved exports remain the user's responsibility.

### D-94 — A streamed ZIP, without ZIP64

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 09).

- `--zip` (or `zip: true` in the profile) produces a single file `<destination>.zip` (".zip" added
  if missing), whose root has the content of an export folder. There is no folder in addition to the
  ZIP.
- Streaming write (`export/zipWriter.ts`, Node only): PNGs stored as they are, texts compressed
  (deflate), names in UTF-8 (bit 11), DOS dates.
- No ZIP64: a ZIP holds at most 65,534 entries and 4,294,967,294 bytes (4 GiB minus 2 bytes;
  `ZIP_LIMITS` of `export/zipWriter.ts`). The plan refuses an export that would exceed the number of
  entries or whose estimated size would exceed the limit, before any write; the exact size is still
  checked during writing. In both cases the export fails with a clear message (`write-failed`) and
  the unfinished file is removed. The current collection is far from it: 2,913 elements, 2,918
  entries (2,917 files and `export.json`) and 46.3 MB with the `archive` profile; so is a collection
  of 20,000 elements.
- Since wave U6A the writer is `platform/zipWriter.ts` (moved from `export/`, unchanged): the pack
  store zips an imported folder with it too (D-210).

### D-95 — A dependency-free SDK, copyable into another repository

**Status: Accepted (wave 09, 28 November 2026).**

- `@mas/sdk` has no runtime dependency: no zod, no `@mas/contracts`, no `@mas/core`, nothing native;
  only `node:fs/promises` and `node:path`. Validation of the index, `export.json` and `sprites.json`
  is written by hand: format and major version first (unknown major refused, with the SDK version to
  take), required fields, unknown fields ignored, unknown enumeration values tolerated, paths checked
  (nothing outside the opened folder).
- The three public schemas are embedded as copies (`packages/sdk/schemas/`). A test compares these
  copies with the published schemas, and a types test checks that the `@mas/contracts` types remain
  readable by those of the SDK. `@mas/contracts` is only a development dependency.

### D-96 — Export layouts and sheet groups

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 09).

- `category`: the library path (`<category>/<file>`, A.2).
- `type`: `blocks/` (blocks, inventory render), `blockstates/` (block views), `items/`,
  `entities/`, followed by the library file name. An icon and a block view of the same block do not
  collide.
- `flat`: the library path with every `/` turned into `.` (`blocks.diamond_block.png`).
- Two elements that would have the same path, ignoring case: `path-collision` problem before any
  write, nothing is renamed.
- Sheets: `groupBy: render` (default) gives the groups `inventory`, `blockstate` and `entity`;
  `type` gives `block`, `item` and `entity`; `none` gives `all`. The files are
  `sheets/<group>-<n>.png`, numbered from 0 in each group.

### D-97 — The 1.0 contract is frozen on 28 November 2026

**Status: Accepted (wave 09, 28 November 2026).**

`mas.asset-index` 1.0, `mas.sprite-sheets` 1.0 and `mas.export` 1.0 are frozen. The JSON schemas
`asset-index-v1`, `sprite-sheets-v1` and `export-manifest-v1` are published in
`packages/contracts/schemas/`, copied into each export (`schema/`) and into the SDK.
`packages/contracts/test/frozenSchemas.test.ts` pins their fingerprint. Any difference must be a
deliberate evolution (B.3): a new minor version, `ASSET_FORMAT.md` and `CHANGELOG.md` updated in the
same commit. A fingerprint is never updated alone.

### D-98 — The SDK major version follows that of the formats

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 09).

- `@mas/sdk` is released as version 1.0.0, while the application is at 0.9.0. Its major version is
  that of the formats it reads: SDK 1.x reads `mas.asset-index`, `mas.export` and
  `mas.sprite-sheets` 1.x, any minor version included. A 2.0 format will require an SDK 2.x, and the
  `SdkFormatError` message names the version to take (`neededSdk`).
- Reason: the launcher and Herald choose their SDK from the files they read, without knowing the
  version of the application that produced them. The SDK is not published (D-14 and publication:
  wave 10 and beyond): it is copied into the consuming repository.
- Reversible as long as nothing is published: the owner may prefer the SDK to follow the application
  version.

### D-99 — An export runs alongside other operations

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 09).

- In the application, an export only reads the last integrated revision (`LIBRARY/`): it does not
  make any collection busy and runs alongside any other operation, even a generation, an update or a
  verification of the same collection (`apps/desktop/src/engine/operations.ts`,
  `collectionCommands.ts`). Only a second export of the same collection is refused (`busy`).
- If the collection index changes during the export (an integration finishes), the engine stops the
  export with `source-changed` before putting it in place: nothing that looks like a valid export is
  left, and it is enough to start it again. The error message stays generic.
- What the IPC contract does not offer yet, noted without being added: no event signals that an
  export profile changed (the window rereads the list after each action); `settings.json` does not
  keep the last export folder (it is kept only while the window is open); the collection list does
  not give the image size (the explorer reads the collection detail to propose a profile that does
  not enlarge).
- Personal profiles of `settings.json`: a single invalid profile (reserved name, duplicate, field or
  value unknown to another version) makes the whole file refused, like any other `settings.json`
  error. The file is neither rewritten nor lost. Ignoring the faulty profile when reading would make
  it disappear at the next settings write: the choice between these two behaviours is the owner's.

### D-100 — Update file signing: format, keys, rotation

**Status: Accepted (wave 10, 29 November 2026)**: implements the integrity part of D-13.

- **What is signed.** For each channel file (`latest.yml`, `beta.yml`), a fixed text message built by
  `updateSignatureMessage()` (`packages/contracts/src/release.ts`): a format line
  `mas.update-signature/1.0`, then `product`, `version`, `channel`, `file` and `sha512`, one field
  per line. The signing script and the application call the same function: they cannot diverge. A
  test proves it: `tests/tooling/releaseSigning.test.ts` verifies a signature from `sign.mjs` with
  the application's verifier.
- **What the application verifies.** It rebuilds the message from what it expects (its own
  identifier `PRODUCT.appUserModelId` and its channel) and from the file read by electron-updater,
  never from the fields copied into the `.sig`. A signature moved to another channel, another
  version, another product or another installer is therefore refused. The signature is verified
  **before** the version is offered. The SHA-512 of the downloaded file is recomputed **before** it
  can be installed, and again just before "Install now" (wave 10 audit, finding N6); a file that does
  not match is deleted, never launched. "On exit" computes it again too since wave U2 (D-147; the
  limit stated here before is removed).
- **`.sig` file.** JSON `mas.update-signature` 1.0 (`UpdateSignatureSchema`), next to the channel
  file in the release: `latest.yml.sig`, `beta.yml.sig`. A missing signature (404) means refusal,
  not "no update".
- **Keys.** Ed25519 (`node:crypto` module, no dependency). The public key (32 bytes in base64) is
  embedded in the application by `apps/desktop/src/main/updater/releaseKeys.json`. Its identifier is
  the first 16 hexadecimal characters of its SHA-256. An empty list makes updates unavailable
  (`no-release-key`), and `verify.mjs` then refuses to publish. The private key is never in the
  repository: `npm run release:keys` refuses a path inside the repository, and the workflow reads it
  from the secret `UPDATE_SIGNING_KEY`.
- **Rotation.** The application accepts any key in the list. To change keys:
  1. publish a version N whose `releaseKeys.json` lists the old and the new key, signed by the old
     one;
  2. sign the following versions with the new one;
  3. remove the old one from the list when N is widespread enough.

  An installation older than N does not know the new key: it refuses the update and must be
  reinstalled by hand. A **compromised** key is removed immediately. Installations that still accept
  it remain exposed until they are updated; `SECURITY.md` says so.

### D-101 — One version for the application and its internal packages, except the SDK

**Status: Accepted (wave 10, 29 November 2026).**

- The root, `@mas/contracts`, `@mas/core`, `@mas/cli` and `@mas/desktop` carry the same version,
  the application's. `npm run release:prepare -- <version>` changes it everywhere, including the
  `@mas/*` references and `package-lock.json`. It checks that `CHANGELOG.md` has a section for it,
  then makes the `Release: …` commit. It creates neither a tag nor a publication.
- `@mas/sdk` keeps its own version (1.0.0, D-98): it follows the export contract, not the
  application. `release:prepare` only updates its references to the other packages.
- Publishable versions: `X.Y.Z` (channel `stable`) and `X.Y.Z-beta.N` with N ≥ 1 (channel `beta`)
  (`RELEASE_VERSION_PATTERN`). Any other form (`rc`, `alpha`, `beta.0`) is refused by the scripts
  and by the workflow.

### D-102 — Install guard, check schedule and retries

**Status: Accepted (wave 10, 29 November 2026)**: implements the guard of D-13.

- **Guard.** "Install now" is refused in two cases: an engine operation is running (generation,
  preview, integration, export…), or one of the studio's game clients is not stopped. The
  application says which ones and keeps the request (`waitingForOperations`). It offers it again
  once everything has finished (`proposeInstall`). Before launching the installer, it stops the
  engine and its game sessions: the installer never waits for the application. "On exit" installs
  when the user quits, after the engine's normal shutdown.
- **Schedule.** The automatic check is enabled by default. It runs about 10 s after startup, then
  every 6 h. Automatic download is disabled by default (`DEFAULT_UPDATE_SETTINGS`).
- **Retries.** After a network or disk error, a new check is scheduled after 5 min, 15 min, 1 h,
  3 h, then every 6 h. A signature, checksum or channel file error is not retried automatically:
  it stays displayed until the next check. Resuming an interrupted download relies on
  electron-updater's cache. **Amended by D-146** (wave U2): a download watchdog, the server's wait
  honoured on 429 and 403, and what "resume" really means.
- **Channels.** `stable` never offers a pre-release. Changing channel forgets what the old channel
  had offered or downloaded. There is no going back: a user who leaves `beta` for `stable` waits
  for a stable version higher than the one they have.
- **Amended on 4 December 2026** (after wave U2, the owner's first update from a published
  release): the default channel was `stable` for every version. An installed `1.0.0-beta.1` with no
  channel chosen therefore asked GitHub for the latest stable release; there was none
  (`ERR_UPDATER_NO_PUBLISHED_VERSIONS`), and the window showed "The list of releases could not be
  read". Now:
  - with no channel chosen, the channel is the installed version's (`defaultUpdateChannel` in
    `packages/contracts/src/settings.ts`): `beta` for a pre-release, `stable` otherwise; the main
    process and the window use the same function, and a channel the user chose always wins;
  - a channel with no release at all is "nothing newer" (`isNothingPublished`, `updateErrors.ts`):
    up to date, no error, no retry, no mirror; on `stable` with a pre-release installed the window
    says "No stable version higher than … is published yet."
  - **Rejected**: writing `beta` into `settings.json` at the first start (it would stay after the
    move to a stable version, as if the user had chosen it); publishing stable versions only.

### D-103 — Test builds for updates

**Status: Accepted (wave 10, 29 November 2026).**

- To try the whole chain without publishing anything, `MAS_UPDATE_TEST_CONFIG` names, **at build
  time**, a JSON file `{ "publicKeys": [...], "feedUrl": "http://127.0.0.1:<port>/" }`. The build
  then reads its updates from that local server (`generic` provider). It accepts only those test
  keys: the release keys are not accepted.
- The application refuses any address that is not `http` on `127.0.0.1` or `localhost`.
  `build-info.json` marks the keys as `test` and the feed as `generic`, and `verify.mjs` refuses
  to publish such a build.
- `buildInfo`, `sign` and `verify` have a `--version` option, used to build a second version with
  `extraMetadata`. It is accepted only in test mode.
- **Never published** (wave 10 audit, finding B1). `verify.mjs` switches to test mode when
  `MAS_UPDATE_TEST_CONFIG` is in the environment. `release:publish --yes` therefore refuses to
  start if the variable is set, and always runs the verification without it, so in production mode,
  which refuses `test` keys and the `generic` feed. A test proves it (`releasePublish.test.ts`).

### D-104 — A stable release also serves the beta channel

**Status: Accepted (wave 10, 29 November 2026).**

- electron-updater reads `beta.yml` from the **latest** release of the repository, pre-release or
  not. A stable release therefore publishes `latest.yml` and `beta.yml`, each with its signature.
  This way, a beta channel user is offered the next stable version. A beta release publishes only
  `beta.yml`.
- **Who writes `beta.yml`.** With the `github` provider, electron-builder writes only one file,
  `latest.yml`, even for a beta: it relies on the release's pre-release flag and ignores
  `generateUpdatesFilesForAllChannels`. **Measured** by wave 10's local trial, whose first run
  failed at signing for lack of `beta.yml`. `npm run release:build-info` therefore writes
  `beta.yml`, an identical copy of `latest.yml`, after checking its version and its installer
  (`writeChannelFiles`). For a beta, the `latest.yml` left in the folder is not part of the
  release.
- The list of a release's files is written once, in `scripts/release/lib/releaseFiles.mjs`.
  Signing, verification and publication read it, and publication uploads only those files.
- **Amended by D-144** (wave U2): `latest.yml` gains a `releaseNotes` line before `beta.yml` is
  copied from it; the two stay identical.

### D-105 — Installer contents

**Status: Accepted (wave 10, 29 November 2026).**

- **Per-user NSIS installer**, x64, no elevation, with an editable install folder. A Start menu
  shortcut is always created. The desktop shortcut is offered through a checkbox, unchecked by
  default. It is never requested in silent mode or during an update
  (`apps/desktop/build/installer.nsh`).
- **Dependencies.** electron-vite bundles all the code into `out/`. All of `@mas/desktop`'s
  dependencies are therefore `devDependencies`, and `app.asar` contains only `out/**` and
  `package.json`, with no `node_modules`. `sharp` is not used (D-91): no native module, no
  `asarUnpack`.
- **Agents.** `scripts/release/stageAgents.mjs` copies into `resources/agents/` exactly the jars
  listed by `agents/dist/agents.json`. That folder also keeps older jars, which must not be
  shipped.
- **Check.** `npm run release:inspect` refuses the package if it contains a game file, a mod
  loader, a Java runtime, `node_modules`, the `e2e` build, the test engine or the fake agent, or a
  jar that does not match `agents.json`. It also refuses any image (png, jpg, ico…), wherever it
  is and whatever its name, except the installer icons: a texture or a render outside
  `assets/minecraft` does not pass (audit, finding N4). It writes the package inventory. The
  publication workflow runs it before signing; the manual procedure has it run by hand
  (`docs/RELEASE_GUIDE.md`, section 6), because `release:publish` does not run it again.

### D-106 — Uninstalling: the data stays

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 10).

- Uninstalling removes the application and its shortcuts. It keeps the settings, the downloaded
  data and the library (`deleteAppDataOnUninstall: false`).
- An interactive uninstall asks a single question, with **No** by default: also delete the
  settings (`%APPDATA%\Cubefolio`) and the downloaded data
  (`%LOCALAPPDATA%\Cubefolio`: cache, game versions, thumbnails)? The question is never
  asked in silent mode or during an update.
- **Limit.** On Yes, these two folders are deleted entirely (`RMDir /r`,
  `apps/desktop/build/installer.nsh`). The default library (`Documents\Cubefolio Library`) is
  outside these folders and is not touched. The application refuses to create or open a library in
  either of them (`folder-refused`, `apps/desktop/src/engine/folderPolicy.ts`, application
  folders). Only a library placed there outside the window, through the command line
  (`mas library init`) or through the `MAS_LIBRARY_DIR` variable, would be deleted with them. The
  message warns that it must then be moved before answering Yes. The NSIS uninstaller does not
  read `settings.json` and cannot check this itself (wave 10 audit, finding N2; clarified at the
  wave 11 audit: the application itself refuses this folder).
- **Update cache.** electron-updater stores downloaded installers in
  `%LOCALAPPDATA%\@masdesktop-updater`, a name taken from the `@mas/desktop` package. Uninstalling
  does not delete it, even on Yes: it can keep an installer of about 117 MiB. Measured by
  `npm run test:update` (audit, finding N5); to be deleted by hand. Its name and content: D-152.
- Left to the owner: ask this question or never delete anything; delete only known subfolders
  rather than the whole folders; refuse in the application a library placed in these folders;
  also delete the update cache on Yes.

### D-107 — Electron fuses and tests of the packaged application

**Status: Accepted (wave 10, 29 November 2026).**

- **Fuses set at packaging** (`electronFuses` in `electron-builder.yml`):
  - `runAsNode`, `enableNodeOptionsEnvironmentVariable` and `enableNodeCliInspectArguments` are
    turned off;
  - `enableEmbeddedAsarIntegrityValidation`, `onlyLoadAppFromAsar` and `enableCookieEncryption`
    are on.
- **`grantFileProtocolExtraPrivileges` stays on. Measured**: turned off, the window loaded by
  `loadFile` from `app.asar` fails with `ERR_FILE_NOT_FOUND`. Turning it off requires serving the
  window through a custom protocol, which is left to a later wave.
- **Package tests.** The fuses forbid the Node inspector, so Playwright cannot launch the package
  with `_electron.launch`. `tests/packaged/packaged.spec.ts` starts the executable with
  `--remote-debugging-port` and attaches to it with `chromium.connectOverCDP`, once the window's
  page is listed by `/json/list`.
- This Chromium option therefore remains usable on the published package. It gives nothing more
  than what someone who can already launch programs with the user's rights has.

### D-108 — A single reading of `releaseKeys.json`, and no update that is not newer

**Status: Accepted (wave 11, 29 November 2026, audit: TEC-03 and SEC-03).**

- `ReleaseKeysSchema` and `readReleaseKeysFile()` (`packages/contracts/src/release.ts`) are the
  only definition of the file. The publication scripts (`scripts/release/lib/keys.mjs`) and the
  application (`apps/desktop/src/main/updater/releaseKey.ts`) both use them; the `keyId`
  computation is passed as a parameter, because `contracts` does no cryptography.
- Each entry has exactly `keyId`, `publicKey`, `addedAt` (`YYYY-MM-DD`) and `note`. A single
  defect (missing or extra field, wrong `keyId`, duplicate or malformed key) rejects the whole
  file: the scripts stop, the application trusts no key and writes this to its log (D-109). The
  same file therefore yields the same keys on both sides (`tests/tooling/releaseSigning.test.ts`).
- `UpdateManager` itself compares the offered version with the installed version
  (`compareReleaseVersions`, semver, pre-releases included). It only offers a strictly newer
  version, otherwise the state is "up to date"; electron-updater's `allowDowngrade=false` stays.
  An installed version that cannot be compared is an error, never "up to date".

### D-109 — Log of the installed application

**Status: Accepted (wave 11, 29 November 2026, audit: TEC-08).**

- The main process writes `logs\main.log` in the data folder (the "Logs" folder in the settings):
  its warnings and the engine's output, connected with `stdio: 'pipe'`, one timestamped line per
  message with its origin (`main`, `engine`), cut at 8 KiB (`apps/desktop/src/main/logFile.ts`).
- Size capped at 1 MiB, one `main.1.log` kept. Writes happen in the background; beyond 256 KiB
  pending, lines are dropped and counted. A disk error loses lines, never the application.
- Tokens (`-Dmas.token=…`, `*token` keys), passwords, secrets and `Bearer …` are masked before
  writing (I-7). Paths, which contain the user's name, stay.
- After the independent code audit (AUD-C-02), masking also covers `key = value` with spaces,
  `key%3D…` (encoded query), `--…token <value>` (command-line option), `key: value` without quotes
  and the `Authorization` header whatever its scheme (`Basic`, `Token`). Each form has its case in
  `apps/desktop/test/main/logFile.test.ts`.
- The console is unchanged in development and in test: the engine's output is copied there.

### D-110 — No export into the user's Minecraft folder

**Status: Accepted (wave 11, 29 November 2026, audit: SEC-01, I-3).**

- An export destination that is the user's Minecraft folder, lies inside it or contains it is
  refused before any write, with the code `destination-in-minecraft`: in the plan, in
  `exports.run` (immediate refusal, without starting an operation) and in `mas export run`
  (`--dry-run` included).
- The check goes by names, then by real paths (link, junction, short name), then by file identity
  (volume and file number, `stat`) of the folder and its parents: the administrative share
  `\\localhost\C$\…`, whose real path keeps that form, designates the same folder as `C:\…`
  (independent code audit, AUD-C-01; Windows test that is skipped if the share does not respond).
  It lives in `core` (`platform/minecraftFolder.ts`, usual locations defined once), shared by the
  engine, the CLI and the library folder rule (`folderPolicy.ts`). The caller supplies the path
  context (`ExportOptions.pathContext`, mandatory).
- A neighbouring folder (`.minecraft-backup`) remains allowed. Other folders (network, drive root)
  remain allowed for an export, unlike the library: an export is only a copy.

### D-111 — License notices of the shipped packages

**Status: Accepted (wave 11, 29 November 2026, audit: SEC-02 and TEC-11).**

- The MIT and ISC code of the embedded libraries requires their copyright notice to travel with
  it. `scripts/release/generateNotices.mjs` produces
  `apps/desktop/resources/licenses/THIRD_PARTY_NOTICES.txt` (name, version, license and license
  file text of each shipped package, stable order) before electron-builder, in `dist` and
  `dist:dir`. A test refuses a `@mas/desktop` dependency classified as neither shipped nor build.
- The file is produced and ignored by Git, rather than committed: a committed file goes stale at
  every dependency update.
- `release:inspect` refuses a package without this file or with an empty file, as well as an
  unreadable or invalid `build-info.json` (in the archive as in `resources/`). Electron and
  Chromium keep the licenses that electron-builder provides.
- A package declared MIT without a license file (`lazy-val`, a dependency of electron-updater)
  receives the standard MIT text with the author declared by its `package.json` (independent code
  audit, AUD-C-09). A test requires that no shipped package is left without a text.

### D-112 — Depth restored before each pass (`legacy-1.9-1.12`, render revision 1)

**Status: Accepted (wave 11, 29 November 2026, audit: COMP-07, P0).**

- **Finding** (COMP-07): in 1.12.2, `creeper#charged` came out with a large part of the body
  transparent, reported as successful. Proven cause: the game's charge layer
  (`CreeperChargeLayer.render`) ends with `depthMask(entity.isInvisible())`, false for a visible
  creeper, and `RenderTarget.clear()` clears depth only where the mask allows it. The next pass
  kept the previous pass's depth: the spiral came in front of the body, which failed the depth
  test. The white pass always follows the black one, so even the fingerprint judged correct was
  wrong (15,016 opaque pixels, against 51,790 to 53,638 in the other families). The intermittence
  came from a game frame, interleaved or not between two passes, which reset the mask.
- **Choice**: `OffscreenCanvas` of `legacy-1.9-1.12` restores `depthMask(true)` before clearing and
  at the end of each scene. `agents/common` is not touched. `legacy-1.8` (the 1.8 layer restores
  the mask) and the modern families (`fabric-1.15-1.16` already restored it) are not concerned;
  in the 1.12.2 sources, only the creeper layer leaves the mask false.
- **Amended (wave U5A, 5 December 2026, D-173).** "`legacy-1.8` not concerned" held for 1.8 only:
  1.8.9's charge layer also ends with `depthMask(isInvisible())`. The same lines are now in the
  `OffscreenCanvas` of `legacy-1.8`; 1.8's images do not change.
- **Consequence**: `render_revision` goes to 1 for `legacy-1.9-1.12` (D-56,
  `docs/MAINTENANCE.md`): the charged creeper portraits in 1.12.2 change, and an existing 1.12.2
  collection will present them at the next check. The `creeper_charged_entity` witness of
  `tests/visual/expectations/1.12.2.json` goes to a mean alpha of 0.721 to 0.797 (0.759 measured).
- **Proof**: 20 sessions, 80 renders of `creeper#charged` (4 cameras), a single fingerprint per
  camera (`default`: 52,653 opaque pixels); `creeper#normal` unchanged. Before the fix, 3 sessions
  out of 3 gave the holed body. No Java test: the cause needs an OpenGL context; the non-regression
  proof is the witness of `npm run test:mc -- --version 1.12.2`.
- **Rejected**: comparing two successive captures of each render (a general defence against a
  state left by the game): it would double the cost of each render and touch the scheduler; noted
  for after 1.0.
- **Fix after the independent documentation audit (AUD-D-01, P1)**: the legacy agents have no
  `mas_agent.properties`; their family, version and render revision are constants of
  `LegacyBridge.java`. The revision had stayed at 0 while `agents.json` announced 1: the
  application would have refused every 1.12.2 generation (`agent-mismatch`). The constant goes to
  1; `tests/tooling/legacyAgentFacts.test.ts` compares the three constants of each legacy agent to
  `gradle.properties` and `build.gradle.kts`, and the test with the real game checks that the
  `hello` announces the family and the revision of the manifest.

### D-113 — No software rendering in CI: limit R-15 stays

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 11).

- **Finding**: GitHub's Windows runners have no GPU and offer only OpenGL 1.1. Only Mesa llvmpipe
  would cover 26.3 and 1.8, and Mesa publishes no Windows binaries: a private individual's binary
  would be needed, outside the allowlist (D-30). Nothing was tried for real.
- **Retained by default**: no rendering in CI; real renders stay local and recorded in the reports
  (R-15). This is the most prudent and most reversible choice.
- **For the owner**: authorize a Mesa binary pinned by version and SHA-256 fingerprint, loaded in
  CI only, never shipped (I-4), and used only for statistical witnesses (never a bit-exact
  reference); or provide a self-hosted runner with a GPU, limited to the repository's branches.

### D-114 — Explorer at 5,000 items: speed met, revised memory budget proposed

**Status: Accepted by the owner on 29 November 2026** (provisional since wave 11, audit: SPEC-01, P1; takes over from D-90).

- **Finding** (measurement only, same machine as D-90: Ryzen 5 5600X, 120 Hz screen, 1,280 × 800
  window, `tests/e2e/explorerPerf.spec.ts` on the `e2e` build, logs `.mas-data/wave-11/perf-x/`).
  Before the fix: 63.6 frames per second cold with 4 frames over 32 ms, 110.8 warm with 2; memory
  820 MB at rest and 1,121 MB at peak; first search 200.6 ms. Cause of the long frames, proven by
  profile: each thumbnail response and each cell entry redrew the whole grid (about 78 cells, 3 to
  6 ms per render), up to six times in a single frame, with an `Intl.NumberFormat` created for
  each cell. Image decoding costs almost nothing (0.05 ms per image).
- **Fixed**: a cell is redrawn only if what it shows changes, and the number format is created
  once per language (`ItemThumbnail.tsx`, `explorerLogic.ts`); thumbnail responses arriving during
  a single frame trigger only one render (`thumbnailQueue.ts`, `batchedSubscribe`); the engine
  prepares the search index of the current collections in the background when it lists the
  collections (`collectionCommands.ts`, `warmSearchIndex`). Reading the index, about 200 ms, is
  thus moved before the first search, not removed.
- **Measured after** (3 runs): 119.4 to 119.5 frames per second cold and 119.9 to 120 warm,
  **no frame over 32 ms** (worst 17.9 ms); first search 104 to 113 ms in the engine (round trip
  from the window: 165 to 169 ms), following ones 1.2 ms median; at 20,000 items, 115 to 120
  frames per second, no frame over 32 ms. The scrolling budget of the prompt is met; the search
  budget is met in part: the index is read in under 150 ms in the engine, but the round trip from
  the window exceeds 150 ms (PERF-01).
- **Still not met, memory**: 631 to 636 MB at rest, 902 to 923 MB at peak against 600 MB. Once the
  explorer is open, before any scrolling, the Electron base (main process, GPU, network, page)
  already weighs about 440 MB and the engine with the index 193 MB: the application exceeds 600 MB
  before any scrolling. The sum of working sets also counts shared libraries several times. At
  most, per process: page 366 to 396 MB, main process 166.9 to 168.8, GPU 147.2 to 156.1, network
  49, engine 161.3 to 164.8. Clearing the page's image cache (`webFrame.clearCache`) freed nothing
  after a garbage collection; leaving the explorer frees 12 MB.
- **Provisional choice**: the 600 MB threshold stays in `explorerPerf.spec.ts`, which stays red
  (known failure of `npm run test:e2e`, I-8); no threshold is relaxed. **Revised budget proposed
  to the owner**: render page ≤ 450 MB at peak; whole application ≤ 1,000 MB at peak and ≤ 700 MB
  at rest; total private memory noted alongside (819 to 860 MB measured at peak).
- **To add to the file before deciding** (wave 11 performance audit, PERF-02, issue #38): this
  revised budget holds only for the synthetic library. In real use in the packaged application
  (real 26.3 and 1.8 collections, 512 px images, searches with item sheet and comparison), the
  application climbs to 1,471 MB at peak (working set), of which 493 to 744 MiB of private bytes
  for the render page, mostly during searches with item sheet on the 1.8 collection. It falls back
  to 592 to 752 MiB within 10 s at most when leaving the explorer: no leak, a high peak. The budget
  to set should also be measured on a real collection.
- **Rejected**: the other leads of D-90 (thumbnail address set under a scrolling speed, decoding
  sizes): useless once the frames are met; `clearCache`: no measured effect.

- **Owner's decision.** The revised budget is adopted: render page ≤ 450 MB at peak; whole application ≤ 1,000 MB at peak and ≤ 700 MB at rest; total private memory noted alongside, without a threshold. Thresholds applied in `tests/e2e/explorerPerf.spec.ts`. This budget holds only for the synthetic library; real use (1,471 MB at peak) stays tracked in issue #38. Measurement after the change (29 November 2026, same machine, one run of `npm run test:e2e`): 680.6 MB at rest, 921.2 MB at peak, of which 398 MB for the render page; scrolling at 112.2 frames per second cold and 119.9 warm, no frame over 32 ms (worst 17.9 ms). The three thresholds are met and the measurement passes; the margin at rest is small (19 MB), and this figure is higher than the three wave 11 measurements (631 to 636 MB).

### D-115 — Compass, recovery compass and clock in a single fixed state

**Status: Accepted (wave 11 fix, 29 November 2026, at the owner's request: "that verification can see a real, reliable difference from one version to another"). The chosen state is the agent's choice, reversible.** Replaces the "compass without target" line of D-44. Audit: COMP-02, issue #16.

- **Finding.** A compass whose texture had not changed came out "modified" from one version to
  another. Reproduced with the real game before the fix ("needles" test, `npm run test:mc`):
  - in 26.2, `fb77aa20` in the studio world, `ebd0788c` in a fresh world;
  - in 26.3, `ff797bfb` against `a1adceeb`;
  - 26.2 and 26.3, with the same textures, give two compasses;
  - 1.8 (`740d5e76`) and 1.12.2 (`d8b98f82`) too, although their 32 needle frames are pixel for
    pixel the same.
- **Cause.** In the modern families, the item scene resolves the model with the studio world's
  player. The compass's `angle` property therefore follows the player's position and gaze, the
  world's spawn point and an oscillation that advances every tick; `time` follows the world's
  time. In 1.8, the compass is an animated texture that the atlas loads at frame 0. That is the
  needle at angle 0, whereas 1.9 and later show frame 16 for an item that nobody holds. The clock
  and the recovery compass were already stable, but only because the studio world is frozen at
  noon and has no recorded death.
- **Choice.** As long as the agent drives the game, these items take the state that the game
  itself gives, since 1.9, to an item that nobody holds (neither entity nor frame). In 1.8, the
  game shows frame 0; frame 16 is a choice to align with the following versions:
  - **compass and recovery compass**: needle at rest (`compass_16`, `recovery_compass_16`);
  - **clock**: noon (`clock_00`);
  - **26.x and 1.21.11**: `NeedleRestMixin` makes `NeedleDirectionHelper.get` return 0, the common
    parent of `CompassAngleState` and `Time`;
  - **1.20.1**: `NeedleRestMixin` on `ItemProperties.getProperty`, for `angle` (compass and
    recovery compass) and `time` (clock) only;
  - **1.16.5 and 1.12.2**: nothing to do, the scene already resolves the model without an entity;
  - **1.8**: `CompassSpriteMixin` replaces the animated compass's tick with the frame the game
    gives at a half turn (π), frame 16. `TextureAtlasMixin` sets it once after each atlas
    assembly; the other animated textures stay at frame 0, the clock included (`clock_00`).

  `CompassSpinMixin` (D-44) is removed: the oscillation is reached only through the computation
  that `NeedleRestMixin` short-circuits. Nothing is retouched after rendering: it is the game's
  drawing in a state it produces itself (I-1).
- **Consequence.** `render_revision` goes to 1 in `fabric-26`, `fabric-1.21.5-1.21.11`,
  `fabric-1.19.3-1.20.4` and `legacy-1.8`, with the `RENDER_REVISION` constant of
  `LegacyBridge.java` for 1.8 (D-56, D-112). At the next update of a collection of these versions,
  every item is a candidate: it is rendered again and compared, and the compass may come out
  modified one last time. `fabric-1.15-1.16` and `legacy-1.9-1.12` do not change.
- **Proof** (29 November 2026, `.mas-data/fix-anim/after.log`): `npm run test:mc` limited to
  `-t "needle"`, on 26.2, 26.3, 1.21.11, 1.20.1, 1.16.5, 1.12.2 and 1.8: 9 tests out of 9. Each
  version gives the same fingerprints in its studio world and in a fresh world. 26.2 and 26.3 give
  the same fingerprints, as do 1.8 and 1.12.2:
  - compass `18a88f05` in 26.2 and 26.3;
  - compass `d8b98f82` in 1.8 and 1.12.2;
  - clock and recovery compass unchanged compared with before the fix (`2bc272bc`, `da50cb25` in
    26.x; `59c05648` in 1.8 and 1.12.2).

  The agents were then rebuilt with the 1.8 constant at 1; the full `npm run test:mc` suite on the
  seven versions gave 52 tests out of 52 (`.mas-data/fix-anim/testmc-all.log`), needles included,
  with the same fingerprints. Witnesses compared image by image with those from before the fix:
  only `compass` changes, in 26.2, 26.3, 1.21.11, 1.20.1 and 1.8; nothing changes in 1.16.5 or
  1.12.2. The 26.2 compass becomes identical to its gallery again (170 images out of 170).
- **Limit.** The method holds only for these three items. Another item whose drawing follows the
  world and that a future version would add would go through the same rule, to be checked with
  the same test. The images of 1.12.2 and 1.16.5, or of 1.21.11 and 26.x, can differ for an
  identical texture: the families do not have the same render path (lighting, framing), which
  this fix does not touch.
- **Rejected**: placing and orienting the player at a fixed point. The needle would keep the
  oscillation of each tick, as well as the spawn point and the recorded death specific to each
  world; and 1.8 would stay at frame 0.

### D-116 — Agent memory: a bounded criterion instead of zero slope

**Status: Accepted by the owner on 29 November 2026.**

- **Finding.** Criterion D8 of wave 03 ("zero slope") and PERF-03: the memory curve is sawtooth-shaped, and the slope of a regression depends on the point of the cycle where the bench stops.
- **New criterion.** On a series of 5,000 renders (`mas bench render`), the highest memory reading (`highest`) does not exceed by more than 10% that of the reference measurement for the same version and the same kind of render.
- **Wave 11 references** (PERF-03): 26.3, 1,075 MB (inventory) and 1,074 MB (portraits); 1.8, 730 and 732 MB. The differences from one measurement to another noted in wave 11 stay under 4%.
- The slope is still displayed, for information.

### D-117 — The wave 03 success rate is read on the creative inventory

**Status: Accepted by the owner on 29 November 2026.**

- **Criteria D1 and D2** of the wave 03 report (section 9, point 1): the rate is read on the items of the creative inventory (1.8: 676 out of 676).
- The rate of all jobs is given alongside (789 out of 796, 99.12%), each failure named (7, anticipated by section 8 of the wave 03 prompt).

### D-118 — Agent port: an intruding connection is closed, listening continues

**Status: Accepted (post-audit fixes, 29 November 2026, at the owner's request).** Audit:
SEC-04, issue #18. Changes the "A connection" line of `docs/AGENT_PROTOCOL.md`.

- **Finding.** The engine accepted only one connection per session and failed the session on the
  first wrong `hello`. A local program that connected to the port before the agent (wrong token,
  unreadable line, or silent connection) made the render fail (`invalid_token`) or held the slot
  until `helloMs`.
- **Choice.** A connection that is not the session's agent is closed, and the engine keeps waiting
  for the agent until `helloMs`:
  - wrong token: fatal `error` `invalid_token` sent to that connection, then closing;
  - first message other than `hello` or first line refused: fatal `error` `protocol_violation`,
    then closing;
  - nothing within 10 s (`FIRST_LINE_MS`): closing;
  - beyond 8 pending connections (`MAX_PENDING_CONNECTIONS`), the following ones are closed
    immediately;
  - each closing leaves a warning, with its reason and without the token, in `session.log` and in
    the engine's log;
  - if no `hello` comes, the `hello_timeout` error names the reason for the last closing ("a wrong
    token", "no first line within 10000 ms"…), so that the cause is not masked by the delay (I-8).

  The right token with no common version (`protocol_mismatch`) stays fatal: it is the session's
  agent, and it will not speak any better on the next attempt.
- **Consequence.** `SessionError` `invalid_token` is no longer produced. The code stays in
  `SESSION_ERROR_CODES` for compatibility. An intrusion followed by the agent's absence ends in
  `hello_timeout`. Tests: `packages/core/test/session/agentServer.test.ts`, three cases of
  `renderSession.test.ts`.
- **Rejected**: keeping the immediate failure. Any local program could then prevent every render.
- **Limit.** A local program that keeps reopening 8 silent connections can still occupy all the
  slots: the agent is then refused, and the session's error says so ("more than 8 connections
  waited for their hello"). Such a program can already kill the game; the limit only bounds the
  engine's memory. An agent with a wrong token (a launcher defect, for example) now waits
  `helloMs` instead of failing immediately; the error gives the reason.

### D-119 — An unreadable loader index is kept, never silently overwritten

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: TEC-09 (d), issue #21.

- **Finding.** `mas-loader-profiles.json` (index of the installed Fabric profiles, in the version
  cache) was read as empty if it was unreadable, then rewritten at the first installation. The
  lost entries left no trace.
- **Choice.** An unreadable index produces a warning (file, reason). Before rewriting, it is
  copied next to itself as `mas-loader-profiles.json.unreadable-<timestamp>`. If the copy fails,
  the installation fails. A missing index stays an empty index, without a warning.
- **Format.** The schema of the index and that of a Java runtime's record (`.mas-runtime.json`)
  move to `packages/contracts/src/minecraftCache.ts` (TEC-02, issue #20). The on-disk format does
  not change. These are internal cache files, with no published JSON schema.
- **Limit.** No copy is deleted automatically (I-5). A read error on the profile file itself
  stays silent in `findLoaderProfile`.

### D-120 — Session folder lock

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: TEC-13, issue #22.

- **Finding.** `mas cache clean --sessions --yes` and Settings › Cache emptied `sessions\` without
  knowing whether a render was running in it. Two passes on the same session folder could also
  cross. The folder's size and the means to empty it already existed: the audit wrongly said they
  were absent.
- **Choice.**
  - `runRender` holds `<session>\session.lock` (`SESSION_LOCK`, `core/minecraft/cache.ts`) from
    the start to the end of the pass. A second pass on the same session raises `LockHeldError`.
  - `cleanCache` with sessions also takes these locks. If a live process holds one, it refuses:
    code 1 on the command line ("refused, a session is running"), `locked` error in the
    application.
  - The lock of a dead process is taken over, with a warning.
- **Reminder.** `sessions\` grows without limit. Nothing in it is deleted automatically (I-5).
- **Limit.** `workflows/preview.ts` still reads the session's images after `runRender`, so outside
  the lock.

### D-121 — History: code and values of the summary (`mas.history` 1.1)

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: issue #29 (engine texts shown in
English in the French window).

- **Choice.** An entry of `METADATAhistory.json` may carry `summaryCode` and `summaryParams`, two
  optional fields; `summary` stays mandatory, in English. `formatVersion` goes to 1.1: this is a
  compatible addition, a reader of major version 1 accepts it (`docs/ASSET_FORMAT.md`, B.3).
- The five flows that write the history (preview, abort, integration, verification, links) fill
  them. The window translates the code (`historyText.ts`). For a code it does not know, it shows
  `summary` as an "engine detail", in a monospaced font.
- An unreadable collection and the failure reason of a plan follow the same rule: translated
  sentence, with the engine's problem as detail (`updates:failureReason.*`).
- **Limit.** Entries written before 1.1 have no code and stay in English. Per B.3, a 1.0 writer
  does not rewrite a 1.1 history: nothing was published with the 1.0 history alone.

### D-122 — Duration budgets outside `npm test`

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: REC-01, issue #30.

- **Finding.** A few tests measured the machine's load rather than the code. Under load, the
  measurement of `transaction.test.ts` took 34.07 s for a 20 s budget. Another test lost a 300 ms
  race, and rereading a zip archive slowed down. `npm run check` then failed with no defect in the
  code.
- **Choice.**
  - The engine's duration budgets run only with `MAS_PERF=1`. The command `npm run perf:core`
    (`scripts/perf/core.mjs`) launches them: one file at a time, coverage off, with a warning if
    the processors are more than 25% busy.
  - The thresholds do not change. Vitest's 30 s timeouts stay as safeguards, not measurements.
  - The measurements (`exportPerf`, explorer) write timestamped files, never overwritten
    (`packages/core/test/perfFigures.mjs`, `MAS_PERF_OUT` to change folder; PERF-08, issue #39).
- **Limit.** A few short waits (100 ms in `agentLink` and `renderSessionJobs`) and 1 s thresholds
  (`updatePlanner`, `resize`, `search`, `indexBuilder`) stay in `npm test`. They did not fail
  under load during this work.
- **Measurement under load** (29 November 2026, 12 logical processors, `.mas-data/post-audit/verify/`).
  - Full `npm run check`, with coverage, while a second vitest suite without coverage runs: both
    pass (3,303 tests each), in 58 s (`check-load.log`) and 49 s (`load-vitest.log`). Alone, two
    full `check` runs had taken 58 and 50 s (`check-all.log`, `check-par1.log`). Two suites do not
    saturate 12 processors: this proof is weak.
  - One vitest suite during the Playwright interface tests: 174 s, and 6 tests exceed the 30 s
    timeout (`preview.test.ts`, `regenerate.test.ts`, `explorerCommands.test.ts`). No assertion
    fails.
  - On a machine this loaded, `npm test` can therefore still fail. Widening `testTimeout` is left
    to the owner: it would also mask a real hang for longer.
- Two `npm run check` runs cannot happen at the same time in the same folder: vitest refuses two
  coverages in `coverage/`.

### D-123 — Coded export warnings

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: UI-02, issue #29 (same rule as D-121).

- **Choice.** The output of `mas export run --json` (`ExportRunSchema`) keeps `warnings`, in English,
  and adds an optional `warningDetails`: one code and its values per warning, in the same order
  (rejected if the two lists differ in length). The only code written is `left-out` (`count`,
  `profile`). The window translates the code; for a code it does not know, it shows the English
  text.
- **Compatibility.** Optional addition: an output from before 29 November 2026, without
  `warningDetails`, stays valid. The generated JSON schema is updated by `npm run schemas:build`.
  This is not one of the three frozen schemas of export contract 1.0 (D-97).

### D-124 — Graphics backend choice in 26.x

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: COMP-03 and COMP-04, issue #17.
Complements D-16.

- **Finding.**
  - COMP-03: `fabric-26` always wrote `preferredGraphicsBackend:"opengl"`, with no way to change
    it.
  - COMP-04: a fresh `options.txt`, with no `version:` line, is migrated by the game from data
    version 0, and `OptionsForceDefaultGraphicsApiFix` then resets the setting to `"default"`.
  - `javap` on 26.2 and 26.3: `Main` reads the `--graphicsBackend` argument into
    `GameConfig.forcedGraphicsApi`, which takes precedence over the setting. Without the argument,
    after a start that did not complete (`startedCleanly:false`, for example a game killed while
    loading), the game resets `vulkan` to `default` and `default` to `opengl` before choosing.
- **Choice.**
  - `MAS_GRAPHICS_BACKEND` (`default`, `opengl` or `vulkan`) is read each time an instance is
    prepared. When absent or empty it is `opengl`: nothing changes for renders.
  - Any other value is an explicit error (`GraphicsBackendError`), before anything is written.
    `vulkan` is also refused for a family that only renders in OpenGL (before 26.2); `default` and
    `opengl` have no effect there.
  - `options.txt` receives `preferredGraphicsBackend` with this value, and the launch passes
    `--graphicsBackend <value>` (`gameLauncher.ts`, `minecraftRuntime.ts`). The argument is added
    only for `fabric-26`: `Main` accepts unknown arguments, and a version that does not know it
    would ignore it silently.
  - When `options.txt` has no `version:` line (fresh instance, or a file written before this
    fix), the engine writes the game's data version at the top: `world_version` from the client
    jar's `version.json` (5023 for 26.3, 4903 for 26.2). A jar without `version.json` (before
    1.14) gives no line; that is an error for `fabric-26`, whose setting would be lost. A
    `version:` line already written by the game is kept.
- **Consequences.**
  - A fresh instance no longer goes through the options migrations on its first launch, like the
    later launches of any instance. Observed effect: `graphicsPreset` stays `"fancy"`, the game's
    value, instead of the `"custom"` set by a migration. No effect on the images.
  - The line applies to every family whose jar has a `version.json` (1.14 and later), not only
    `fabric-26`. Proof on the four families concerned: the `npm run test:mc` witnesses from this
    work (29 November 2026, 20:00 UTC, line written) are bit-for-bit identical to those from the
    morning run (07:45 to 07:55 UTC, before the work, without the line): 1.16.5 157 of 157, 1.20.1
    166 of 166, 1.21.11 170 of 170, 26.2 170 of 170, 26.3 170 of 170 (SHA-256 fingerprints,
    `.mas-data/post-audit/verify/witness-compare.log`). 1.8 and 1.12.2 have no `version.json`:
    nothing changes for them.
  - Proof (29 November 2026, RTX 3080, driver 621.01, `.mas-data/post-audit/lot-b/out/`), two fresh
    26.3 instances, first launch:
    - OpenGL by default: OpenGL 3.3.0, `hello` announces `opengl`;
    - `MAS_GRAPHICS_BACKEND=vulkan`: "Using graphics backend Vulkan, using drivers: 1.4.357",
      `hello` announces `vulkan`, and `options.txt` keeps `version:5023` and `"vulkan"` after the
      session;
    - in both cases, `render check` 143 of 143, expectations 64 of 64, and `reference compare`
      against the OpenGL gallery: 143 identical, 0 different (the 27 "absent" are the references
      of the `default` camera, which the witness set does not render).

    This proof went through `options.txt` alone: the `--graphicsBackend` argument was wired into
    `gameLauncher.ts` after it. Verified afterwards (29 November 2026, 20:24 then 20:39 UTC) by
    three 26.3 smokes, reading the game's command line during the session: `--graphicsBackend
    vulkan` gives a vulkan `hello`; `default` is accepted by the game, which picks OpenGL on this
    machine; `opengl` gives OpenGL. Three clean stops, code 0, on each run. Logs of the second run
    in `.mas-data/post-audit/verify/`: `backend-arg.log` (the argument alone, the command line
    carrying the session token) and `smoke-*.log`.
- **Limit, open point for the owner.** If the requested backend fails, the game falls back to the
  other one without an error (`PreferredGraphicsApi.getBackendsToTry`). The backend obtained is
  written to `session.json` (`hello.gpu.backend`), but the session does not compare it with the
  one requested. Proposal, not done: make the session fail when they differ (I-8).

### D-125 — Engine search index: three at most, only the open collection prepared

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: AUD-C-05, issue #36.

- **Finding.** `warmSearchIndex` prepared the search index of every collection on every
  `collections.list`, in an unbounded table: the engine's memory grew with the number of
  collections.
- **Choice.**
  - The engine only prepares the collection opened by default in advance.
  - It keeps at most three indexes; the least recently used goes first.
  - `explorer.across` (an element in the other versions) reads the `index.json` of the other
    collections for its answer only, without evicting the kept indexes.
  - A preparation failure is logged once, without a stack trace.
- **Measurement** (10 collections, two runs, `.mas-data/post-audit/lot-g/`): after four displays of
  the list, 223 to 225 MB before, 182 to 190 MB after; peak during `across`, 291 to 325 MB before,
  250 to 269 MB after.
- **Limit.** `across` goes from 243–267 ms to 382–401 ms at 10 collections (first cold pass
  excluded). Avoiding that would require `findElement` (`core`) to return the fingerprint, the size
  and the names.

### D-126 — Variant thumbnail frame with a defined size

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: PERF-02, issue #38.

- **Finding.** In real use, the application peaked at up to 1,471 MB during the audit (PERF-02),
  and at 1,339 MB, 800 MB of it for the page, in this work's measurement before the fix: above
  the D-114 budget. A bisection on the real page (`pw/bisect.spec.ts`) points to a single
  property: the frame of the variant thumbnails of the sheet, with
  `inline-size: min(100%, …)` and `aspect-ratio: 1`, under the nesting grid list, flex `li`, flex
  button, grid thumbnail. Chromium then keeps 300 to 450 MiB more in layout, once per window, from
  the first sheet with variants. Hiding the images, the names or the checkerboard, or turning off
  the GPU or accessibility changes nothing. A minimal page does not reproduce the rise: Chromium's
  internal mechanism is not isolated.
- **Choice.** This frame gets a defined size, `var(--mas-thumb-image)`, capped at 100%
  (`explorer.css`). Same size on screen.
- **Measurement** (`e2e` build, three rounds, 26.3 and 1.8, searches, comparison,
  `pw/realExplorer.spec.ts`):

  | Measure | Before | After | D-114 budget |
  |---|---|---|---|
  | Page peak | 800 MB | 258 MB | ≤ 450 MB |
  | Application peak | 1,339 MB | 894 MB | ≤ 1,000 MB |
  | Idle, after 15 s | 635 MB | 623 MB | ≤ 700 MB |

  A transient peak of 894 MB appears at the very start of idle (GPU memory, then the engine
  releases its own).
- **Limit.** The same shape remains in `.mas-thumb__frame` (`components.css`), which also serves
  the timeline and the studio strip: not measured, left as they are. In the side inspector,
  `--mas-explorer-cell-sm` is not defined, and the variants fit in a single column there; fixing
  that requires a new memory measurement.

### D-127 — Element sheet state in the explorer store

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: AUD-C-07, issue #37.

- **Finding.** The sheet exists in two instances (next to the grid, or as a dialog below the width
  threshold). Each kept its state locally: when crossing the threshold, at 960 px for example, a
  regeneration, verification or comparison in progress was lost.
- **Choice.** What the sheet does (regeneration, verification, variants page, comparison) lives in
  `explorerStore.sheet` and is changed through `updateSheet`. A response that arrives for another
  element is ignored. `sheetShownAfter` is a pure function. Test:
  `tests/ui/explorerSheetThreshold.spec.ts`, failing with the old sheet.
- **Limit.** `copied` (copy feedback) and `fileError` stay local to each instance.

### D-128 — Exit guard for legacy agents after `bye`

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: COMP-01, issue #15.

- **Finding.** In 1.12.2, the game sometimes hangs on shutdown, after saving the world: 2 stops out
  of 70 in this work, when stopping the sound usually takes 0.2 s. The game thread is then in
  paulscode's `SoundSystem.cleanup()`; the exact point of the hang is not proven. The engine killed
  the game after `stopMs` (15 s) and the session ended in a forced stop.
- **Choice.**
  - `ExitGuard` (`agents/common`, `session` package) is armed when the client closes without a
    crash, after `clientStopping`, and only if the agent wrote its `bye` (`MasAgent.saidBye()`).
  - A daemon thread waits for the integrated server thread to finish, 10 s at most, then 3 s. If
    the JVM is still alive, it writes the state and the first 16 stack lines of the game thread,
    then stops the JVM with status 0, that of the game's `System.exit(0)`.
  - If the save is still running at 10 s, it writes the stack of both threads and leaves the exit
    to the game, then to the engine.
  - Wired into `legacy-1.9-1.12`, and as a precaution into `legacy-1.8` (same paulscode, no hang
    observed over 96 stops).
- **Proof.** `ExitGuardTest` (7 tests), `MasAgentTest` (`saidBye`). `npm run test:mc` on 1.8,
  1.12.2 and 26.3, two runs: 23 tests passed and 1 skipped each time. Three 1.12.2 smokes on an
  idle machine: code 0, no forced stop, sound stopped in 206 to 210 ms. Witness images bit-for-bit
  identical to those from before (1.8: 153, 1.12.2: 181, 26.3: 170). Logs:
  `.mas-data/post-audit/lotC/`.
- **Limits, open point for the owner.**
  - Under heavy load (12 threads), 3 forced stops out of 12 smokes, plus 1 OpenAL crash (code 1
    for 4 of the 12). Twice, the save was still running at 10 s: the guard withdrew and the engine
    killed the game, as before. For the third (session `190030-11ee`), `game.log` keeps no trace of
    the guard and stopping the sound took 5.5 s there: cause not established. Option, not done:
    stop the JVM even with an unfinished save (the 1.12.2 game's `System.exit(0)` does not wait for
    it either).
  - The guard's lines only go to the session's `game.log`, the connection being closed:
    `session.json` does not say the guard was used.
  - A rare OpenAL crash when opening the sound (`OpenAL64.dll`, `alcCreateContext`) existed before
    this work; it is not addressed.

### D-129 — Closing errors of a render pass

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: TEC-10, issue #21.

- **Finding.** `JobScheduler` closed a pass and released the prepared target in a silent
  `catch (Throwable)`: memory exhausted during closing went unnoticed. The tint color of the
  legacy agents also swallowed its errors.
- **Choice.**
  - A `VirtualMachineError` (memory, stack) fails the job as `game_error`; the buffer pair is
    returned and the other pass closed.
  - Any other error is written to the session log at `warn`, with the job identifier; the image
    already read stays written.
  - The legacy tint writes a `debug` line with the block state; the rendered color does not
    change.
- **Proof.** `JobSchedulerTest`: 4 more tests, failing before the fix (49 tests). The 872 tests of
  `agents/common` (436 per Gson version) pass. Witness images bit-for-bit identical (see D-128).

### D-130 — Verification of the agents' Gradle dependencies

**Status: Accepted (post-audit fixes, 29 November 2026).** Audit: SEC-06, issue #19.

- **Finding.** None of the seven agent builds verified its dependencies, although their plugins
  (Loom, Ornithe) produce the shipped agent jars. The two legacy builds also declared the
  `maven.ornithemc.net/snapshots` repository.
- **Choice.**
  - Each build (`agents/common` and the six adapters) carries a
    `gradle/verification-metadata.xml` of SHA-256 fingerprints, plugins included. Gradle refuses a
    dependency whose fingerprint differs.
  - In a composite build, only the root build's file (the adapter) applies to the included
    `agents/common`. The `agents/common` file serves its standalone build.
  - Only two artifacts that Loom produces locally are in `trusted-artifacts`, each with its reason
    and a narrow expression: `net.minecraft:minecraft-merged*`, the merged and remapped game jar,
    and `loom:mappings:layered+hash.*`, the layered mappings (except `fabric-26`, which has none).
    Their fingerprint depends on the machine. The files contain only fingerprints, nothing from the
    game (I-4).
  - The `snapshots` repository is removed: no artifact comes from it.
- **Proof** (`.mas-data/post-audit/sec06/`).
  - All seven builds pass with `--refresh-dependencies --rerun-tasks`, `fabric-26` in 26.2 and in
    26.3, without the `snapshots` repository.
  - A Gson fingerprint altered by hand makes the build fail.
  - `npm run agents:build` and `npm run agents:test` pass, without "failed verification".
  - The 12 jars of `agents/dist/` have the same SHA-256 fingerprint before and after.
  - Sizes: 8 to 106 KB per file, under the 1 MB limit of `npm run hygiene:check`.
- **Updating the fingerprints.** After a change of dependency, plugin or Minecraft version, in the
  folder of the build concerned: `gradlew --write-verification-metadata sha256
  --refresh-dependencies build`. For `fabric-26`, once per version of `minecraft_versions`, with
  `-Pminecraft_version=<version>`. Then review the diff, remove the added `loom` and
  `net.minecraft` lines (already covered by `trusted-artifacts`), then rerun
  `npm run agents:build`.
- **Consequence.** A Dependabot pull request on Gradle fails until its fingerprints are
  regenerated on its branch.
- **Limit.** The fingerprints were generated and verified on Windows. The files also list the Linux
  and macOS native libraries that Loom resolves, but no build has run outside Windows: the CI's
  "Agents" job, on Linux, would show it (non-blocking, `CLAUDE.md`, section 7).

### D-131 — First release: `v1.0.0-beta.1`, no 0.10.0 circuit

**Status: Accepted by the owner on 30 November 2026.** Replaces wave 10's trial circuit
(`v0.10.0-beta.1`, `v0.10.0-beta.2`, `v0.10.0`) and clarifies criterion N10 of wave 11.

- **Finding.** Wave 10's code (`wave-10-validated`) still carries the provisional name: product
  "Minecraft Asset Studio", `appUserModelId` `io.github.kyoonit.minecraft-asset-studio`, release
  repository `minecraft-asset-studio-releases`. A 0.10.0 published from this code could never
  update to Cubefolio (D-14): different application identifier, different repository read. It
  would also lack the fixes made since (pull requests #41 to #43).
- **Choice.**
  - No 0.10.0 is published. The first public release is `v1.0.0-beta.1`, built from `main`.
  - The real update is proven by `v1.0.0-beta.2` (minimal visible change): a `v1.0.0-beta.1`
    installation switched to the beta channel must offer it, verify it, install it and restart,
    with settings and library intact. Then the stable `v1.0.0`, through the normal circuit
    (`docs/RELEASE_GUIDE.md`, section 5).
  - Criterion N10 therefore reads "`v1.0.0-beta.1` published, and a `v1.0.0-beta.1` installation
    updates to `v1.0.0-beta.2`" instead of "from `v0.10.0`".
  - The notes of a public version are written for the public, in English and in French, in its own
    section of `CHANGELOG.md` (`[1.0.0-beta.1]`): the wave sections talk about development and
    are not published as they are. The `[1.0.0]` section will be rewritten the same way before the
    stable release.
- **Consequence.** The `v0.10.0*` tags will never be created. Version `0.10.0` stays in
  `CHANGELOG.md` as a development step, without a public installer.

### D-132 — No more GitHub Actions: manual publishing from the owner's PC

**Status: Accepted by the owner on 30 November 2026** ("Stop using CI", free GitHub Actions quota
exhausted). Goes further than the "non-blocking CI" rule of `CLAUDE.md`, section 7.

- **Choice.**
  - No work relies on GitHub Actions: neither CI (`ci.yml`) nor publishing (`release.yml`). Checks
    are done locally (`npm run check`, `npm run check:all`), as before.
  - Versions are published through the manual route of `docs/RELEASE_GUIDE.md`, section 6, from
    the owner's PC: private key read from a file outside the repository
    (`MAS_UPDATE_SIGNING_KEY_FILE`), token in `GH_TOKEN` for the duration of the command.
  - The GitHub secrets `UPDATE_SIGNING_KEY` and `RELEASES_REPO_TOKEN` are no longer needed: they
    only served `release.yml`.
  - Both workflows stay in the repository, to resume the automatic route later.
- **Risk.** A pushed `v*` tag still triggers `release.yml`: without minutes, the job does not
  start; when the quota returns, it would build on a billed Windows machine before failing for lack
  of a secret. Disabling the workflows (`gh workflow disable`) avoids this, at the owner's choice.
- **Done on 30 November 2026.** The `CI` and `Release` workflows are disabled at the owner's request
  (`gh workflow disable CI` then `gh workflow disable Release`, reversible with
  `gh workflow enable`): a pushed `v*` tag no longer starts anything. The public repository's
  GitHub Releases do not depend on Actions: they remain the distribution route for the installer
  and the updates.

### D-133 — A single public repository, `Kyoonit/cubefolio`, for code and releases

**Status: Accepted by the owner on 30 November 2026.** Replaces the two-repository scheme of D-13
and the "all rights reserved" license of D-14.

- **A new public repository.** `Kyoonit/cubefolio` starts from a first commit of the cleaned code,
  signed with the owner's GitHub noreply address. The old private repository
  `Kyoonit/minecraft-asset-studio` is archived, not deleted: it keeps the complete history, the
  issues and the pull requests.
- **Code and releases in the same place.** The public repository's GitHub Releases carry the
  installer, the signed update files and the release notes; the application reads this repository
  without a token for its updates. The `cubefolio-releases` repository is no longer planned.
- **MIT license.**
- **Internal documents removed from the public repository**: wave prompts, wave reports,
  `STATE.md`, per-wave progress, the generated guide, the autonomous-mode tooling, the `spikes/`
  trials. They stay in the archived private repository. The technical documentation stays.
- **Exact README.** It presents the seven versions rendered today. Snapshots are listed by the
  catalog but not rendered (I-1): supporting them is a separate project.
- **README screenshots kept out of Git (I-4).** They show renders of the game: they are uploaded as
  files of the GitHub Release and the README displays them from there. Replaced by D-136: they are
  in `docs/images/`.
- **Actions.** The public repository has GitHub Actions disabled from its creation (D-132); the
  workflows stay in the repository. On a public repository, GitHub Actions standard machines are
  free: re-enabling them remains at the owner's choice.
- **Names that follow the repository.** The root npm package is named `cubefolio`, and the display
  name of the capture agents in their `fabric.mod.json` (shown in the game's mod list and crash
  reports) is "Cubefolio capture agent". The rest of D-14's list does not change: mod id, Java
  packages, `@mas/*`, the `mas` command, the `MAS_*` variables and the `mas.*` formats. The
  descriptions of the three frozen 1.0 schemas also keep the old name (`frozenSchemas.test.ts`).

### D-134 — Repository and application in English only

**Status: Accepted by the owner on 30 November 2026** ("the repo fully in English, text as well as
images, like the app which must be English only"). Replaces the languages rule of `CLAUDE.md`
(documentation in French, interface in English and French).

- All the public repository's documentation, the scripts' messages, the images and the release
  notes are in English.
- The application only has English: French and the language choice are removed. Strings stay in
  the translation files (no hard-coded strings), with the single language `en`.
- **Wave U1** removed the last multi-language residues: `renderer/i18n/languages.ts` is gone,
  `resources.ts` declares the one locale `APP_LANGUAGE = 'en'` and reads only
  `locales/en/<namespace>.json`, i18next runs with no fallback language, and a missing key is
  reported as `namespace:key` (and failed by the layout checks, D-138). i18next and the translation
  files stay (`CLAUDE.md` section 8; the lint rule `mas/no-literal-ui-text` refuses a hard-coded
  string). An old `settings.json` with a `language` key still loads; the key is ignored.

### D-135 — The public repository holds the code and its build, not the tests

**Status: Accepted by the owner on 2 December 2026** ("only the code and what is needed to rebuild
it if I lose these files on my PC"). Amends D-133: the public repository leaves out the tests and
the disabled workflows. **Replaced by D-137** (2 December 2026): one tree, the tests retired.

- **Two trees.** The maintainer's development copy keeps everything: code, unit tests (Vitest),
  interface and end-to-end tests (Playwright), real-game tests, Java tests of the agents,
  measurements and `docs/TEST_PLAN.md`. `Kyoonit/cubefolio` holds the code, the documentation, the
  capture agents' sources and every script needed to build the installer and publish a release.
- **One export, no hand copy.** `npm run release:export` (`scripts/release/exportPublic.mjs`) writes
  the public tree into a clone of the public repository under `.mas-data/`: every tracked file except
  the rules of `LEFT_OUT`, the `package.json` files without the scripts that run tests (`check`
  becomes lint, types, hygiene and links), and `tsconfig.json` without the Playwright project. The
  script refuses a dirty development tree, an output outside `.mas-data/` and a clone with
  uncommitted changes; `tests/tooling/exportPublic.test.ts` checks the rules on the real files,
  including that every file a kept script names is exported.
- **Released from the public source.** The installer is built, signed and published from the clone
  of the public repository, after the tests ran in the development copy: what users download is
  built from exactly what the public repository shows (`docs/RELEASE_GUIDE.md`, sections 5 and 6).
- **Kept in the public tree on purpose**: the fake agent and the simulated engine
  (`packages/core/src/session/testing/`, exported as `@mas/core/testing`, and
  `apps/desktop/src/renderer/testing/`). They live in the source folders, are type-checked with the
  code and drive the development pages (`MAS_DEV_PAGE`); they are not tests. `release:inspect` still
  refuses them in a package.
- **Consequences.** Someone who clones the public repository can build and run the application but
  cannot run the test suites; the README and `CONTRIBUTING.md` say so. If the development copy is
  lost, the tests are lost with it, except for the copy in the archived private repository: the
  owner accepted this. A pull request merged in the public repository must be ported to the
  development copy before the next export, which would otherwise overwrite it.
- **Rejected**: publishing the tests (the owner's choice), and a second private repository for them
  (one more repository to keep in step, for a single maintainer).

### D-136 — Two clean releases: the installer and the updater's files, nothing else

**Status: Accepted by the owner on 2 December 2026** ("only 2 releases must appear, the old ones
are deleted automatically ... only the exe file, and the ones useful to the updater"). Amends D-13
and the release files of D-104 and D-133.

- **What a release holds**: the installer, its blockmap, the channel files (`beta.yml`, and
  `latest.yml` for a stable version) and their Ed25519 signatures. `release:publish` uploads these
  files only (`published` in `scripts/release/lib/releaseFiles.mjs`) and removes any other file from
  the release, so a rerun cleans a release published by an earlier chain.
- **What it no longer holds**: `SHA256SUMS.txt`, `build-info.json` and the SBOM stay in the build
  folder as the maintainer's record, still checked by `release:verify`; GitHub itself shows the
  SHA-256 of every file of a release.
- **README screenshots in `docs/images/`, the one exception to I-4.** They are no longer release
  files. The owner chose to keep them in Git (2 December 2026) rather than as GitHub attachments or a
  README without pictures: seven screenshots of the application, about 1 MB, whose icons the game
  rendered. Nothing else from the game enters Git; `npm run hygiene:check` still refuses any image
  outside its allowed folders.
- **Two releases at most.** After publishing, `release:publish` deletes every published release but
  the two newest; their tags stay (the source of every version remains in Git), and a draft is
  never deleted. The installed application only reads the latest release; a user on the previous
  version keeps the differential download, an older one downloads the whole installer.
- **Clear titles**: `Cubefolio 1.0.0` for a stable version, `Cubefolio 1.0.0 Beta 2` for a beta.
  The file names stay those electron-updater expects (`Cubefolio-Setup-<version>.exe`, `beta.yml`,
  `latest.yml`, `.blockmap`): renaming them would break the updates of the installed applications.
- `tests/tooling/releasePublish.test.ts` checks the list, the removal of other files, the titles and
  the deletion of the older releases against a simulated GitHub.

### D-137 — One tree: the project folder is the public repository, the tests are retired

**Status: Accepted by the owner on 2 December 2026** ("a huge clean-up of the original project
folder, with all the tests and the textures that take a lot of space on my PC; this new repository
must be very clean and professional, to share with the public"; then "everything, tests included").
Replaces the two trees of D-135.

- **One tree.** The owner's project folder is now a clone of `Kyoonit/cubefolio`: the same files,
  the same history. There is no development copy and no export any more: `npm run release:export`
  and `scripts/release/exportPublic.mjs` are removed.
- **The automated tests are retired.** The unit tests (Vitest), the interface, end-to-end and
  packaged tests (Playwright), the real-game tests (`test:mc`), the agents' Java tests, the
  measurements and `docs/TEST_PLAN.md` are no longer in any working tree. The last tree that holds
  them is the `main` branch of the archived private repository `Kyoonit/minecraft-asset-studio`
  (commit `01b9ab9`, read-only). Vitest and Playwright leave the development dependencies;
  `tsconfig.tooling.json` goes with them.
- **What "tested" means now (I-8).** Before a commit: `npm run check` (lint, types, repository
  hygiene, Markdown links). Before a release: `npm run agents:build`, `npm run dist`,
  `release:verify` and `release:inspect` (which still refuse the fake agent and the test entry
  points in the package), then a manual trial of the installed application with the real game on
  every supported version that changed. Nothing is "done" before these were actually run; the
  report says which ones and quotes their output.
- **Kept on purpose**: the fake agent and the simulated engine (`@mas/core/testing`,
  `apps/desktop/src/renderer/testing/`, `apps/desktop/src/engine/testing/`). They drive the
  development pages (`MAS_DEV_PAGE`) and the build on the fake agent (`electron-vite build --mode
  e2e`, written to `out-e2e/`), which let the window be tried without the game.
- **Consequences.** A regression that a test used to catch is now caught by a person, or not at
  all: the owner accepted it to keep a single, light tree. Adding a Minecraft version is checked by
  rendering it in the application (`docs/MAINTENANCE.md`). Pull requests, Dependabot's included, are
  merged in the public repository directly, since nothing has to be ported any more. Should the
  tests come back, they are restored from the archive into this tree, in a decision that amends this
  one.
- **Rejected**: keeping the development copy next to the public clone (two trees to keep in step,
  tens of gigabytes of test data on the owner's PC), and a second private repository for the tests.
- **Amended by D-138** (wave U1): a light, local test suite comes back; the rest of this decision
  stands.

### D-138 — A light, local test suite (amends D-137)

**Status: Accepted by the owner on 2 December 2026** (decision T-1 of `docs/MAJOR_UPDATE_PLAN.md`:
"a light suite, local only"). Implemented in wave U1.

- **What comes back, and nothing more.** Unit tests of the pure logic and layout checks of the
  window on the simulated engine. No GitHub Actions (D-132), no game data, no Electron end-to-end
  or packaged tests, no real-game tests: rendering with the real game stays a manual trial recorded
  in the wave reports.
- **Vitest 4.1.12** (exact pin, chosen over 5.x to share Vite 7 with the application) runs
  `packages/contracts/test/`, `packages/core/test/` and `apps/desktop/test/unit/` under plain Node
  (`vitest.config.ts`). Temporary data only under the OS temporary folder.
- **Playwright 1.65.1** (exact pin; 1.65.2 was one day old, refused by D-77) drives the **installed
  Microsoft Edge** (`channel: 'msedge'`): no browser download. `playwright.config.ts` starts
  `apps/desktop/vite.layout.config.ts`, which serves only `dev/components.html` and `dev/app.html`
  with the renderer's plugins and constants. The specs of `apps/desktop/test/layout/` check the
  owner's interface rules: no internal scrolling (the page, the navigation rail and a modal
  dialog's full-window layer excepted), no word broken across lines (`code`, `kbd`, `samp`, `pre`
  excepted), no missing translation key, no focus outline after a click or Tab. Components at
  widths 280 to 900 px; every screen of the rail at 375, 768, 1024, 1280 and 1440 px; 100 and
  150 % text; scenarios `populated`, `large-library`, `long-text`. `checker.spec.ts` tests the
  checker itself.
- **Commands.** `npm test` runs `npm run test:unit` then `npm run test:layout`, locally, one run at
  a time (`MAS_LAYOUT_PORT` changes the dev-page port, 5237 by default; reports in the ignored
  `test-results/`). Tests are type-checked (`apps/desktop/tsconfig.unit.json`,
  `apps/desktop/tsconfig.layout.json`, `tsconfig.tools.json`) and linted, never built nor shipped.
- **I-8.** Before a commit: `npm run check`; when logic or layout changed: `npm test`; a build and
  a trial in the application as before. A failing layout case is a defect of a screen, never a
  flaky test to skip.
- **First run (U1).** The checks found no internal scroll but 118 words broken across lines in the
  existing screens (54 of 66 cases failed). Cause: `overflow-wrap: anywhere` on `body` and on about
  50 rules; unlike `break-word` it lets a box shrink below its longest word, so table columns, grid
  tracks and flex items narrowed until words split. Wave U1 fixed them before its report (67 cases
  pass):
  - `body` has `overflow-wrap: break-word; hyphens: manual`; `anywhere` stays on `pre` only.
  - `components/BreakableText.tsx` (`BreakableText`, `breakable()`): paths, ids, keys and file
    names break only after a separator (`\ / - . _ :`, a `<wbr>` after each), in the context bar,
    property lists, mono columns of data lists, the Settings and first-run paths and every
    `.mas-page__mono` value.
  - `DataList` switches from table to cards by measuring: cards when the table at its narrowest
    (longest word per column) is wider than its container, or under the list's breakpoint (30, 44
    or 58 em); measured before the first paint and on resize.
  - A thumbnail name too long for its cell ends with an ellipsis (full name in the tooltip); a
    notification puts its text under the icon in a narrow box.
  - Bug found on the way: the narrow-window rail width (`--mas-rail-width: 3.5rem` under 640 px)
    never applied, because `tokens.css` sets the variable on `:root` outside any cascade layer; the
    override is now on `body` (60 px more workspace at 375 px).
  - Known gap: the checker flags words split across lines and scrolling boxes, not a long word that
    sticks out of a box narrower than the page while staying visible.
- **Fixed in wave U2.** `apps/desktop/tsconfig.layout.json` (`rootDir: test/layout`) wrote its build
  information to the root of `node_modules` (`node_modules/tsconfig.layout.tsbuildinfo`), where
  `npm sbom` read it as a package and failed (`EINVALIDPURLTYPE`), so `release:build-info` could not
  run. `tsBuildInfoFile` now puts it in its cache folder.

### D-139 — A collection's folder follows its display name (`library.json` 1.1)

**Status: Accepted by the owner on 2 December 2026** (request 1.5, section 4 of the major update
plan). Implemented in wave U1 (audit item A-5).

- **The id never changes; the folder is named after the display name.** `collectionFolderName`
  (`packages/contracts/src/collectionLayout.ts`): NFC; each run of white space becomes one space;
  `< > : " / \ | ? *` and control characters become `_`; spaces at both ends and dots at the end
  are removed; a Windows device name gets `_` after its first word (`CON_`, `con_.txt`, `aux_ 2`);
  at most 64 UTF-16 code units, never cutting a surrogate pair; `Collection` when nothing is left.
  Case and accents are kept. A new collection, a copy and a renamed collection are named this way.
- **`library.json` 1.1.** `path` is `collections/<folder>`, any safe Windows name of 1 to 64 code
  units. Additive: a 1.0 library stays valid and keeps its `collections/<id>` folders until their
  next rename; `library.json` is written as 1.1 at its first change. An application older than
  this one cannot read a library whose folders are named after display names (no downgrade,
  D-108).
- **Collisions.** Folders are compared without case (NFC, lower case) with every other collection
  of `library.json` and every entry of `collections/` on the disk, undeclared folders included.
  Taken: `LibraryError('name-taken')`, naming the first free `<name> (n)`. For a rename, the
  collection's own folder never counts, and a folder that already is the target, or its
  `<target> (n)`, stays where it is. A case-only rename moves the folder. The window asks
  `collections.checkName` (core `checkCollectionName`, nothing written) to show the folder a name
  gives, say when it stays, and offer the free name in one click.
- **Journal and recovery** (`packages/core/src/library/folderRename.ts`). Under the library lock
  held throughout, the collection opened for writing (its lock held and moved with the folder):
  `library-journal.json` at the library root (`prepared`), one `rename` on the same volume
  (`moved`), `library.json` rewritten atomically (`listed`), the existing collection `rename`
  transaction for `collection.json` and the index header (`named`), then `committed` and filed at
  `<folder>/METADATA/journals/<id>.json`. `recoverLibrary` runs first at every opening of the
  library (core `openLibrary`, the engine's `openReadyLibrary`, the command line) and before every
  create, duplicate and rename. It decides from the disk: old folder present and new absent, rolled
  back; new present and old absent, finished forward; both or neither, `failed` with nothing
  written, the journal kept and a problem shown on that collection, the library still opening. A
  library or collection held by another live process is left alone.
- **Files kept open by Windows.** Windows refuses to rename a folder while a file in it is open (an
  Explorer window on the folder is enough): the move is retried 8 times over about 5.5 s on
  `EPERM`, `EACCES` and `EBUSY`, then refused with `LibraryError('folder-in-use')` ("close the
  Explorer window, antivirus scan or terminal and try again; nothing was changed").
- **Busy collection.** The engine refuses a rename (`busy`) while any operation holds the
  collection, an export included (exports otherwise keep nothing busy), or while the library is
  verified. A frozen collection still refuses a rename (A.5).
- **After the independent review of U1.**
  - Folders are compared without case during recovery too: a folder renamed by hand to another
    case (`Foo` listed, `foo` on disk) is still found; in a case-only rename only the exact new
    spelling counts as moved.
  - Every refusal is checked before the journal is written and the folder moves: a newer-minor
    `library.json`, a newer-format index, the disk. A `library.json` of a newer minor is never
    rewritten (`assertLibraryWritable`, `newer-format`).
  - A read-only opening (`openLibrary(root, { recover: false })`: verify, explorer, exports,
    reports, the name check typed in the window) never recovers; only the engine's ready and
    write paths and the command line do, with a log line and `library.changed`.
  - The engine holds the collection for the whole rename (`OperationManager.hold`, "being
    renamed"): an export, a generation, a duplicate, a library verify or a folder change is
    refused meanwhile. Limit: an export started by the command line in another process is not
    blocked.
  - Display names stay unique, case ignored: a numbered folder (`Foo (2)`) is kept only while the
    plain name is free of any other collection's name or folder.
  - While a `library-journal.json` that can be neither finished nor undone (or cannot be read)
    stays, renames of the library are refused with `journal-open`, naming the file and what the
    owner can do; the library status, the collection it names, the dashboard and the command line
    show it. Cubefolio never deletes the file (I-5).
- **Checked by** `packages/contracts/test/collectionFolders.test.ts`,
  `packages/core/test/library/rename.test.ts` and `renameRecovery.test.ts` (a cut at each of the
  five stages then recovery, never half done; a real open file gives `folder-in-use`), and by the
  U1 trial on a copy of the owner's library (Explorer window open, process killed mid-rename).
- **Rejected**: keeping the id as folder name and showing the name only (the request is that the
  folder follows the name); renaming the folder outside any journal (a cut would leave
  `library.json` pointing to a folder that no longer exists); suffixing a taken name silently (the
  person would not know which folder is which).

### D-140 — Pinned preview beside the grid, details in the page flow, one aligned explorer bar

**Status: Accepted (wave U1, items 1.1 and 1.2, audit items A-2, A-3, conflict C-2).**

- **Finding.** The element sheet was sticky only while the whole sheet fitted the window, which its
  details never do; under 64 em it moved above the grid and showed only once an element was
  opened. In the control row, the search block ended with its hint and the row aligned the bottoms,
  so the search field sat higher than the collection select and the gallery button.
- **The sheet in two parts.** `layout/Inspector.tsx` takes an optional `pinned` part, put with the
  head in a block marked `data-mas-pin`; the explorer's sheet puts its preview there (image, state
  badges, the four main actions). `Frame` sets `data-sticky="pin"` when the block fits between the
  context bar and the activity band, and the block then stays under the context bar down to the
  end of the grid. The details follow in the page flow and pass under it. No frame scrolls inside
  the page (C-2).
- **The preview always fits.** Its image takes what the window leaves (`100dvh` minus the title
  bar, context bar, activity band and notices): the block at most 70 % of that room, the image at
  most 45 % and at least 4 rem; what the block holds besides its image is measured
  (`--mas-explorer-pin-rest`), so this holds at 150 % text and with wrapped buttons.
- **Under 64 em**, `SelectionBar.tsx`: a compact bar pinned under the context bar (thumbnail, name,
  "Go to the sheet"); the sheet shows in the page above the grid once opened. A new selection shows
  at once: `selectedItemOf` reads the element from the grid's pages before `explorer.asset`
  answers (the sheet's state stays in the store, D-127).
- **One control row.** `ExplorerBar` replaces `SearchBox`: one CSS grid, labels on the first line,
  the three controls on the second with the same top and bottom, the search hint and the "did you
  mean" under the whole row; no margin on any control. Three columns from 42 em, collection and
  gallery over the search from 24 em, one column below. Document order is reading order.
- **Proof.** Measured on `dev/app.html?scenario=large-library` with `getBoundingClientRect`, at the
  top, a third of the way and the end of the grid: the three controls share top and bottom at 1280
  and 1440 px and at 1920 px with 150 % text; the preview stays at the context bar's bottom and
  fits at 1280 × 560, 1280 × 720, 1440 × 900 and 1920 × 640 at 150 %; the compact bar stays pinned
  at 280 to 1440 px; no scrolling box, no horizontal overflow.

### D-141 — One modal behaviour: scroll lock, overlay scroll, backdrop close, focus return

**Status: Accepted (wave U1, item 1.3, audit item A-4, conflict C-2).**

- `components/scrollLock.ts`: one counted lock. The first dialog sets `overflow: hidden` on
  `<html>` (and `scrollbar-gutter: stable` only when the page shows a scrollbar, so nothing jumps);
  the last one to close restores the previous values and the scroll position. Nested dialogs are
  counted; a release is idempotent.
- `useModalDialog(open, onDismiss)` is the only caller of `showModal()`: it takes the lock, puts the
  layer back at its top, routes Escape and a backdrop click to `onDismiss`, and gives the focus back
  to the element that had it at opening. `ConfirmDialog` no longer duplicates it; `ShortcutsHelp`
  uses it too. A backdrop click is a press and a release both on the layer: a drag that starts in
  the box does not close it.
- The browser may close a modal dialog by itself (Chromium's close watcher: a second Escape
  without user activation in between, with no cancellable `cancel`). `useModalDialog` listens to
  the native `close` event: `onDismiss` may return `false` to refuse (a busy `ConfirmDialog` does),
  and the dialog is then reopened with `showModal()`; otherwise it closes through the usual path, so
  the open state, the scroll lock and the focus return stay consistent. Checked by a layout case
  (Escape twice during the busy confirmation).
- The `<dialog>` is a full-window transparent layer and the box is `.mas-dialog__panel`. The layer
  scrolls only when the box is taller than the window (short window, 150 % text): the dialog then
  replaces the page, it is not a frame inside it, and the page behind is locked. The old placement
  at `scrollY + 16` (`data-tall`) is removed.
- The shortcuts flow in CSS columns (a group is never cut), so the whole list fits a 1024 × 640
  window at 100 % text. Keycap names are English. No focus indicator anywhere (owner's rule).
- **Consequence**: any new modal uses `useModalDialog` and puts its box in `.mas-dialog__panel`.

### D-142 — Snapshots reach the window, marked not supported until U4

**Status: Accepted (wave U1, item 1.6, audit item A-1).**

- The engine's `versions.list` (`apps/desktop/src/engine/catalogCommands.ts`) selects the releases
  **and** the snapshots of Mojang's manifest, plus every version an agent is built for. Before, it
  selected the releases only, so the "show snapshots" preference filtered a list that never held
  one.
- The window keeps its filters: snapshots appear in Versions and in the wizard only with "show
  snapshots", and a snapshot without an agent shows the existing "not supported" badge, which is
  true until U4 (version support model, snapshot agents).
- **Rejected**: hiding snapshots until U4 (the setting would keep showing nothing), and a status
  model now (U4 replaces the boolean `supported`).

### D-143 — `product.ts` is the only source of the releases repository, `npm run check` holds the rest to it

**Status: Accepted (wave U2, 4 December 2026, audit item A-12).**

- `PRODUCT.releases` in `apps/desktop/src/shared/product.ts` is the only place the repository is
  written. The main process reads it for the feed (`feedSource()`), and the GitHub address of a
  signature is `releaseAssetUrl(version, '<channel file>.sig')`, built with `releaseTag()` of
  `packages/contracts/src/release.ts`; `releasePageUrl()` gives the release page.
  `src/main/updater` writes no `github.com/` address any more (a unit test checks it), and the
  release scripts use `releaseTag()` too.
- electron-builder cannot import `product.ts`, so `electron-builder.yml` keeps a copy.
  `npm run product:check` (`scripts/check-product.mjs`, the last step of `npm run check`) refuses a
  copy that disagrees: `appId`, `productName`, `artifactName` (`<artifactName>-Setup-${version}.${ext}`)
  and one `publish` entry `provider: github` with `owner`/`repo` equal to `PRODUCT.releases` and no
  other key than `releaseType` (a `token`, a `host` or `vPrefixedTagName` would change where or how
  updates are read). A `publish` nested in a platform or target section (`win`, `nsis`…), which
  would win in `app-update.yml` unchecked, is refused (independent review). It also refuses a `PRODUCT.updateMirror` that is not `''` or an `https` address
  ending with `/` without credentials, query or fragment (D-149).
- **No dependency**: a small strict reader of those keys. What it does not understand (flow style,
  anchors, tags, block scalars, tabs, a key written twice…) is refused, never guessed. Tests:
  `scripts/test/checkProduct.test.ts`; the repository scripts now have unit tests
  (`vitest.config.ts` includes `scripts/test/`, type-checked by `tsconfig.tools.json`).
- **Why it mattered.** The installed `1.0.0-beta.1` of the owner, built on 30 November before D-133,
  reads `Kyoonit/cubefolio-releases` (its `app-update.yml` and its bundled `product.ts`), a
  repository that does not exist: it will never see an update and must be replaced once by hand.

### D-144 — The channel files carry the release notes of every version

**Status: Accepted (wave U2, 4 December 2026)**: amends D-104 (the channel files are no longer a
plain copy of electron-builder's `latest.yml`) and follows D-136.

- **Why.** D-136 keeps two GitHub releases. Without notes in the channel file, electron-updater's
  GitHub provider shows GitHub's text of the latest release only, so a user two versions behind
  would never read what changed in between. electron-updater keeps the channel file's
  `releaseNotes` when it holds one (GitHub and generic providers alike), and no other request is
  needed.
- **What.** `release:build-info` (`scripts/release/lib/feedNotes.mjs`, called by
  `writeChannelFiles`) writes into `latest.yml`, then copies into `beta.yml`, one top-level line
  `releaseNotes: [{"version":"…","note":"<Markdown>"}, …]`: JSON flow style, valid YAML, pure ASCII
  (`\uXXXX` beyond it). Entries are the `CHANGELOG.md` sections of release versions, newest first,
  starting with the version built and never newer, within `FEED_NOTES_LIMITS` (40 versions, 96 KiB);
  the first older version that does not fit ends the list, so there is never a gap. A version built
  without its own section stops the step, except a test build (D-103), which takes `[Unreleased]`.
  Running the step again gives the same bytes. `release:verify` checks the line of every channel
  file.
- **Proof.** `scripts/test/feedNotes.test.ts` reads the written files with electron-updater's own
  `parseUpdateInfo` and gets the entries back, and with our `parseUpdateYml` (version, path, SHA-512
  unchanged).
- **Limit.** The Ed25519 signature (D-100) covers product, version, channel, installer and SHA-512,
  not the channel file's bytes, so the notes are not authenticated: someone able to change the
  channel file of a release could change the text shown, never what is installed. D-145 bounds that
  text. Signing the notes would change the signed message format and is left for later.

### D-145 — Release notes: a safe Markdown subset parsed by the main process, links by number

**Status: Accepted (wave U2, 4 December 2026).**

- **Choice of versions.** `parseReleaseNotes(raw, installed, offered)`
  (`apps/desktop/src/main/updater/releaseNotes.ts`) keeps the entries newer than the installed version
  and not newer than the offered one, newest first, the first of a duplicate kept. `complete` is true
  when the list reaches back to the installed version; a single string (GitHub's HTML of the latest
  release) is the offered version alone and never complete. The window offers the release page when
  `complete` is false.
- **Parsed in the main process, drawn by React.** The main process turns the notes into the AST of
  `ReleaseNotesSchema` (`packages/contracts/src/ipc/updates.ts`): headings 1 to 3, paragraphs,
  one-level lists, code blocks; inline text, code, strong, emphasis, link. The window never receives
  markup or an address and never sets HTML. The parser is hand-written for this subset, linear in
  the size of the notes (100 000 `*`, `[`, `` ` ``, `<` or nested markers each parse in well under a
  second, unit tests). Raw HTML is text; images are their description, nothing is loaded; control and
  bidirectional characters are removed. GitHub's HTML (the fallback) is mapped onto the same AST;
  `script`, `style`, `svg` and the like are dropped with their content.
- **Links.** Only an absolute `https:` address with a host, no credentials and at most 2 048
  characters becomes a link: `{ text, link: <number>, host }`, the host in lower case (punycode, so a
  look-alike name shows as `xn--…`). Anything else stays text. The main process keeps the addresses of
  the version offered now and opens link N only on `appUpdate.open` (`note-link`), after checking it
  again (`safeNoteLink`).
- **Bounds** (`RELEASE_NOTES_LIMITS`): 40 versions, 300 blocks per version, 200 pieces per
  paragraph, 4 000 characters per piece, 200 links per version; `truncated` says that something was
  cut. Every result passes `ReleaseNotesSchema.parse`, hostile inputs included.
- **Rejected**: HTML in the window (`dangerouslySetInnerHTML`, even sanitised: one sanitiser mistake
  is script in a window that has the IPC bridge); a Markdown library (a dependency whose HTML output
  would still need sanitising); sending addresses to the window. The plain-text helpers of wave 10
  are removed.
- **Consequence**: `CHANGELOG.md` sections are written in this subset; anything else shows as text.

### D-146 — Download watchdog and server rate limits

**Status: Accepted (wave U2, 4 December 2026)**: amends D-102 (retries).

- **Watchdog.** A 60 s timer (`DOWNLOAD_STALL_MS`) starts with the download and again at each
  progress event. When it fires, the manager cancels electron-updater's download with the
  `CancellationToken` it gave it, waits for that download to end, then starts it again, at most
  3 times per download (`MAX_DOWNLOAD_RESUMES`, shown as `progress.resumes`). One more stall, or a
  cancelled download that has not ended 60 s later, is the error `stalled`, retried on the network
  schedule. The wait matters: `downloadUpdate()` returns the download in progress while its promise
  is set.
- **What "resume" means.** electron-updater keeps no partial bytes of a cut full download (its
  temporary file is deleted). A restart downloads the installer from zero, except that a complete
  valid file in `pending\` is reused and a differential download copies the unchanged blocks from
  the cached `installer.exe` (D-152). The window promises nothing more.
- **Rate limits** (`updater/updateErrors.ts`). 429 is `rate-limited`; 403 is `rate-limited` with
  `Retry-After` or `x-ratelimit-remaining: 0`, `feed` otherwise. The wait comes from `Retry-After`
  (seconds or HTTP date) or `x-ratelimit-reset` (epoch seconds), kept between 30 s and 24 h, a value
  beyond what a date holds counting as 24 h; a 429 without a time follows the normal schedule, one
  step per check even when the mirror fails too. electron-updater's `HttpError` holds its headers in
  its message (`\nHeaders: {json}`), read there. On the stable channel, the GitHub provider asks
  `/releases/latest` and wraps its failure twice (`ERR_UPDATER_LATEST_VERSION_NOT_FOUND`, then
  `ERR_UPDATER_INVALID_RELEASE_FEED`), with the stack and the release feed's XML after the headers:
  the status is read from `HttpError: <status>` in the text and the headers' JSON object is cut out
  (found by the independent review; before, a 429 there was a "feed" error, with no wait, no retry
  and no mirror). **No request reaches that server before `nextRetryAt`**, a manual check included:
  it answers the same state, and the window says until when.
- **Limit.** A cancelled download that never ends (60 s after the cancellation) stays electron-updater's
  download in progress: until the application restarts, a new download joins it and ends `stalled`
  again. electron-updater offers no way to drop it.
- **Rejected**: a resumable downloader of our own (HTTP ranges on a partial file), which would
  bypass electron-updater's checks and cache for a gain the differential download mostly gives; asking
  GitHub again before its time on a manual check, which prolongs the limit.

### D-147 — "On exit" checks the installer again before it starts

**Status: Accepted (wave U2, 4 December 2026)**: removes the limit stated in D-100.

- `install('on-quit')` only records the choice. `beforeQuit()`, which the `will-quit` handler awaits
  after the engine has stopped, computes the installer's SHA-512 again: a mismatch deletes the file,
  installs nothing and shows the error `hash`; a match marks the quit as verified.
- electron-updater's `autoInstallOnAppQuit` is **never** turned on (`autoUpdaterPort.ts`; a unit test
  reads the updater folder for it), so electron-updater adds no quit handler of its own. Our `quit`
  listener (`UpdateManager.quitting`, registered at startup) does, only for a verified quit with exit
  code 0: it writes the marker (D-148), then calls electron-updater's `install(true, false)`, the call
  its own handler would make (silent, the application not run after). When that call starts
  nothing, the marker is removed again.
- A quit that skips `will-quit` (`app.exit`), or that comes while a download is ending, installs
  nothing.
- **Limit.** For "Install and restart" the second check runs just before the engine stops, so the
  engine's stop (`SHUTDOWN_GRACE_MS`, 10 s of grace) passes between the check and the installer's start. Two quick
  clicks both run the check; only one installer starts (electron-updater's `quitAndInstallCalled`).
- **After the independent review.** The first version turned `autoInstallOnAppQuit` on for the whole
  download, because electron-updater adds its handler only when that flag is on as a download ends.
  The flag then stayed on while the downloaded file was hashed: a quit at that moment ran the
  installer without the user's choice, the second check or the marker. Fixed as above.
- **Rejected**: hashing in the synchronous `quit` event (it would freeze the quit); letting
  electron-updater's handler install (it cannot wait for our check or write our marker).

### D-148 — A failed installation is reported at the next start

**Status: Accepted (wave U2, 4 December 2026).**

- **Marker.** `<data>\updates\install-attempt.json` (`InstallAttemptSchema`, `mas.install-attempt`
  1.0: `from`, `to`, `startedAt`, `via`) is written just before the installer starts: for "Install
  now", after the second SHA-512 check and the engine stop, removed again if `quitAndInstall()`
  throws; for "On exit", synchronously in Electron's `quit` event, only when `beforeQuit()` verified
  the file and the exit code is 0 (our listener is registered at startup, before electron-updater's).
- **Next start** (packaged build): the version is `to`: done, the marker goes. It is `from`: the
  update did not finish; `installFailure` gives the version, the start time, the way, and up to 40
  lines of the installer's log. Any other version: a stale marker, removed. The marker stays until
  the user dismisses the notice (`appUpdate.dismissFailure`) or a new installation replaces it. An
  unreadable marker is logged and left in place.
- **Installer log.** `apps/desktop/build/installer.nsh` appends to
  `%LOCALAPPDATA%\<executable name>\logs\installer.log` (`Cubefolio` for the real build) a line
  `YYYY-MM-DD HH:MM:SS start version=<v> updated=<0|1> silent=<0|1>` in `customInit` and
  `… installed version=<v>` at the end of `customInstall`, UTF-16LE with its byte order mark,
  restarted above 256 KiB. Errors are ignored and never stop the installation. The application reads
  it from the end (1 MiB at most), by its byte order mark, from two minutes before `startedAt`. A
  `start` line without `installed` is an installation that stopped. **Limit**: an installation started
  by hand that switches to "all users" (an elevated second instance) leaves a `start` line of the
  first instance without its `installed` line, and the elevated instance writes to the profile of
  the account that elevated; updates run silently in the mode already installed and never do this.
- **Data never touched**: the notice reads and shows; the library, the collections and the settings
  are not changed, and the installer's own rollback (the old version stays when its uninstaller
  fails) is electron-builder's.

### D-149 — An optional mirror of the update feed, empty for now

**Status: Accepted (wave U2, 4 December 2026)**: decision T-3 of the major update plan.

- `PRODUCT.updateMirror` in `product.ts` is `''`: no mirror. When set (an `https` address ending
  with `/`, checked by `npm run check` and again by the application), it serves at its root the same
  files as the latest release: `latest.yml`, `beta.yml`, their `.sig`, the installers and blockmaps.
- It is tried (a generic feed) only after a primary check failed with `network` or `rate-limited`;
  a refusal (signature, feed, version) never falls back. The signature is read at
  `<mirror><channel file>.sig` and checked with the same keys, so a mirror can offer nothing the
  release key did not sign. `available.source` says `primary` or `mirror`; the next check starts from
  the primary again unless it is still rate-limited. A test build reads its own local `mirrorUrl`.

### D-150 — The window: notes drawn, a failure panel, an indicator in the title bar

**Status: Accepted (wave U2, 4 December 2026).**

- **Notes** (`screens/settings/updates/ReleaseNotesView.tsx`): React elements only. One heading per
  version when there are several, newest first; the notes' own levels fit under it. `truncated` and
  `complete: false` add a sentence, the latter with the release page. A link is an inline element with
  `role="button"` showing its host, "(github.com)", so that it flows with the sentence; it asks
  `appUpdate.open({ target: 'note-link', version, link })`. `opened: false` shows a sentence. The
  release page is asked by version, which must be a release version (`ReleaseVersionSchema`) and is
  encoded in the address, so a window cannot make it any other GitHub page (independent review).
- **Errors** that the release page gets around (`network`, `rate-limited`, `stalled`, `feed`) offer
  "Open the release page" and say the installer can be downloaded by hand. `rate-limited` and `stalled`
  have their own title; "Check for updates" stays disabled until `nextRetryAt` and comes back by
  itself. A version found on the mirror and a download restarted after a stall say so.
- **Failure panel** (`InstallFailurePanel.tsx`), above the status while `installFailure` is set: the
  version, when and how it started, that the installed version still works and nothing of the user's
  was touched, then the installer's lines in a `pre` that wraps and grows the page (no inner scroll).
  Buttons: open the installer's log (when it exists), open the release page, dismiss. One warning
  notice per failure.
- **Indicator** (`shell/UpdateIndicator.tsx`), at the end of the title bar, the one place present on
  every screen that is neither the rail nor a notice: "Update did not finish", "Update ready to
  install" or "Update available", in that order, nothing otherwise. Below a 26 rem bar it keeps its
  icon and the word "Update". A click opens Settings at the Updates section (the settings route gains
  an optional `section`).
- **Rejected**: a badge on the rail (it does not say what waits); a permanent banner (too loud for an
  available version); a native `<button>` for links (an atomic box whose brackets wrapped alone).

### D-151 — A local test feed with faults

**Status: Accepted (wave U2, 4 December 2026)**: extends D-103.

- `npm run release:test-feed -- --dir <folder> [--port 45780]` (`scripts/release/testFeed.mjs`) serves
  a folder on `127.0.0.1` only (GET, HEAD, paths confined to the folder) and prints every request with
  its range, status and bytes. Several ranges get a `multipart/byteranges` answer, as the
  differential download of a generic feed asks (a test rebuilds a file from it with
  electron-updater's own `DataSplitter`).
- One fault per run, on the first `--times N` matching requests: `stall` (silent after `--after`
  bytes), `cut`, `corrupt` (one byte inverted), `429` with `Retry-After`, `403` with
  `x-ratelimit-remaining: 0`. The procedure, with a separate trial identity so that a trial never
  touches an installed Cubefolio, is `docs/RELEASE_GUIDE.md` section 7.2.

### D-152 — The update cache keeps its name

**Status: Accepted (wave U2, 4 December 2026)**: completes D-106.

- electron-updater's cache stays `%LOCALAPPDATA%\@masdesktop-updater` (named after the `@mas/desktop`
  package). It holds `installer.exe` (a copy of the installed version's installer, written by the NSIS
  installer at each installation, the base of the differential download), `current.blockmap` after a
  differential download, and `pending\` (a complete download; a failed one is removed). About
  120 MiB; documented in `docs/RELEASE_GUIDE.md` section 7.1.
- **Why not rename it** (for example `cubefolio-updater`): every installed copy would lose its base
  for the differential download once (a full download) and leave the old folder, about 117 MiB,
  behind for good.
- The uninstaller still does not delete it. Deleting it on the uninstall question's Yes stays the
  owner's choice (D-106, "Left to the owner").

### D-153 — One list of sizes, and a collection wanted at several sizes (collection.json 1.1)

**Status: Accepted (wave U3, 4 December 2026)**: answers A-6 and A-7 of `docs/MAJOR_UPDATE_PLAN.md`.

- **One list.** `SIZE_PRESETS` (`packages/contracts/src/sizes.ts`): 16, 32, 48, 64, 128, 256, 512,
  1,024 and 2,048 px. The wizard, Settings and the exports offer it, plus a size a file already
  holds outside it (never dropped silently); the three lists of the window (`SIZE_CHOICES`,
  `RENDER_SIZES`, `EXPORT_SIZES`) are gone. Files and the command line still take any integer from
  16 to 2,048.
- **Several sizes.** `profile.sizes` (2 to 9, ascending, the largest equal to `render.size`) records
  the sizes a collection is wanted at. The game renders each element once, at the largest (C-3):
  that master image is the only one in `LIBRARY\`, whose layout does not change; the smaller sizes
  are derived by the exports (D-154). Absent: one size, as before.
- **Format.** `FILE_FORMATS.collection.version` is 1.1, but a collection.json is written 1.1 only
  when it holds `sizes` (`collectionFormatVersion`); a collection of one size is still written 1.0,
  so `1.0.0-beta.1` can still change it. Duplicate and freeze keep the source's version, raised to
  1.1 when `sizes` is present; a 1.1 file is not "newer" for this version. An older version reads a
  1.1 collection but refuses to change it (B.3).
- **Checks.** `validateProfile` reports the rules of `sizes` as errors, and warns for each derived
  size that does not divide the master (at 48 px from 512 px the pixels of flat items no longer fall
  on the grid); the wizard shows the same warning, never a block.
- **Window.** The wizard's render step picks one size or several; the largest is marked "Rendered by
  Minecraft", the others "Derived by the exports"; `profile.sizes` is sent only for two or more. One
  picker, `SizeChecks` (`screens/exports/sizeLogic.ts`), serves the wizard, the export panel and the
  profile form. `mas collection create --sizes 32,128,512` does the same.
- **Limits.** The sizes are chosen at creation: there is no command to change them later, and a
  size larger than the master needs a new collection rendered at that size (a regeneration of the
  whole collection, which needs the owner's approval under I-6, is not offered in U3).

### D-154 — An export of several sizes (export.json 1.1)

**Status: Accepted (wave U3, 4 December 2026)**: extends D-92 to D-96.

- **Request.** A profile's `sizes` (2 to 9, pixels or `source`, `size` left at `source`), the
  request's `sizes` (the window's choice, `withExportSizes`), or `mas export run --sizes 16,32,source`.
  Sprite sheets keep a profile of one size (refused: `invalid-profile`, or `invalid-request` for a
  window request). `source` is the collection's `render.size`; the sides are sorted and
  deduplicated, and a list that leaves one side (`source` and the collection's own size) is an export
  of one size.
- **Layout.** One folder `<N>px\` per size, ascending, each laid out like an export of one size (the
  images by layout and, when the formats ask, its own `index.json`, `index.csv` and
  `catalogue.html`), without an `export.json` of its own; at the root, `schema\` and `export.json`
  1.1, written last (D-93). ZIP: the same tree. `export.json` gains `sizes` (`size` is the largest)
  and `contents.sizes`; the root's `contents.index`, `csv`, `catalogue` and `sprites` are null;
  `counts.assets` counts elements once.
- **Derivation.** Each element's master is read once, checked against its SHA-256, decoded once,
  and every size is reduced from it directly by `resizeToFit` (never from another reduced size),
  encoded, and the width and height written in the PNG header are checked against `fittedSize` (a
  mismatch stops the export, `write-failed`); then written and dropped: memory is bounded by one
  element. One `upscale` problem per size larger than the master.
- **One size unchanged.** An export of one size writes the same files with the same bytes, and
  `export.json` 1.0 without `sizes` (`exportManifestFormatVersion`). Proved by a test, and in the
  wave's trial on 2,612 images rendered by Minecraft 26.3: five profiles (web, archive in a ZIP
  file, sprites-64, a personal 48 px profile with CSV and catalogue, a personal 32 px one) exported
  by the code before U3 (`086f18c`) and after: every image and sprite sheet byte-identical, every
  index, CSV and catalogue too once the export date written in it is set aside. Only the copy of `schema\export-manifest-v1.schema.json` gains the optional 1.1
  fields, and `counts.bytes` of `export.json` grows by exactly as much (1,622 bytes).
- **Contract.** `contents.sizes` lists the sizes of `sizes`, in the same order, each in its `<N>px`
  folder (checked by `ExportManifestSchema` since the review).
- **Plan.** `ExportPlan.sizes` (null for one size); files, bytes and ZIP limits count every size.
- **SDK 1.1.0.** Reads `sizes`, `contents.sizes` and `profile.sizes` (checked); `openLibrary` on
  the root of an export of several sizes throws a message that names the folders to open; each
  folder opens like an export of one size.
- **Rejected.** An `export.json` in every size folder (duplicated, and a root without an index
  still needs its own manifest); cascading reductions (128 → 64 → 32: rounding twice, no gain).
- **Limits.** No sprite sheets with several sizes. A size folder opened alone has no `export.json`.

### D-155 — An export kept in step with its collection

**Status: Accepted (wave U3, 4 December 2026)**: the "sized output kept in step" of section 4 of
`docs/MAJOR_UPDATE_PLAN.md`.

- **Where.** `settings.json`, `exports.keptOutputs` (`KeptOutputSchema`: real path of the library,
  collection, profile name, optional sizes, destination, ZIP, `since`, `lastRun`), at most 50, unique
  by library, collection and destination (case ignored). The destination is a path of one computer:
  never in the library.
- **Keeping.** The export panel's "Keep this export in step with the collection" (whole collection
  only) sends `keepInStep: true`; the line is written only once that export succeeded. Keeping the
  same destination again updates the line. `too-many-kept-outputs` past 50; `settings-not-written`
  when the export is written but the line could not be. A line keeps a field it does not know (a
  later version's) when it is rewritten.
- **One destination, one collection** (independent review, I-2). Each refresh replaces the export it
  finds, so a destination already kept for another collection or another library, or one inside or
  around another kept destination, is refused (`kept-destination-taken`), before the export and
  again when the line is written. Before each refresh, the previous export at the destination must
  be one of the same collection (its `export.json`, in the folder or the ZIP file), and the library
  open in the studio must still be the one the line names; otherwise the run fails, is recorded, and
  nothing is replaced.
- **Refresh.** After each successful `collections.integrate` in the window, the engine exports every
  kept output of that library and collection again, one after the other, each as a normal export
  operation (it shows in the operation list), with `replace: true`: core replaces only a previous
  export (moved aside then to the Recycle Bin, D-93) and writes an absent or empty folder; anything
  else is refused and recorded. `lastRun` records when, whether it succeeded and why not. Every
  settings write replaces only `exports.keptOutputs`.
- **Stopping.** The collection page lists its kept outputs ("Exports kept in step") with the last
  run; "Stop keeping in step" asks first, removes the line (`exports.forget`) and leaves the files.
- **Limits.** The command line never refreshes kept outputs. A refresh cut by the engine stopping
  is not resumed. An export of the same collection already running makes that kept output fail
  (recorded). A profile deleted later makes its kept output fail until it is forgotten. The export
  panel opened from the explorer offers "The collection's sizes" only once the collection's detail
  was read in the window. `settings.json` is read, changed and written without a lock between
  processes (as before U3): a refresh's `lastRun` written at the same moment as another change of
  the settings can lose one of the two. Each refresh sends a whole export (every size) to the
  Recycle Bin, whose own size limit Windows applies. A version older than U3 that rewrites
  `settings.json` drops `sizes` from a personal profile (it did not know the field).

### D-156 — "Reduce animations"

**Status: Accepted (wave U3, 4 December 2026)**.

- `settings.desktop.reduceMotion` (Settings, Appearance) or the system's
  `prefers-reduced-motion: reduce` turns the window's motion off. The shell writes
  `<html data-reduce-motion="true">` beside `data-theme`; `base.css` and `components.css` apply to
  that attribute exactly the rules they apply under the media query, and `prefersReducedMotion()`
  follows it. The render feed (D-157) then shows its tiles in place.

### D-157 — The studio's live render feed and its stages

**Status: Accepted (wave U3, 4 December 2026)**: answers A-8.

- **Snapshot.** `StudioSnapshot.stages` (`render`, `check`, `integrate`, `export`, each `pending`,
  `running`, `done`, `failed` or `none`); each `recent` tile gains `seq` (the agent's answer number
  in the run, failures counted), `render`, `category` (null until known) and `source` (`vanilla`;
  packs and mods in U6). Since wave U6A, `IMAGE_SOURCES` is `vanilla` and `resource-packs`: a tile
  of a run whose collection has packs (`profile.resourcePacks` not empty) says `resource-packs`,
  shown "Resource packs over the game" (D-211); mods come in U6B. At most 24 tiles.
- **Stages, from engine reports only.** `render` runs during enumeration, planning and rendering;
  `check` during comparison, staging and report. Success: both done; `integrate` pending when
  something was staged, else `none`; `export` pending when there are kept outputs too. Failure: the
  running stage fails, the later ones are `none`. A stopped (resumable) run puts the running stage
  back to `pending`. The integration and the kept outputs' refresh report `integrate` and `export`
  for the collection of the run shown (`StudioObserver.followUp`).
- **A-8.** "Always empty" was not reproduced: the audit cited a placeholder replaced at every
  snapshot. The real defects: in an update or a regeneration the plan read and the enumeration
  raced, and the totals by type and category could cover the whole collection instead of the
  elements rendered; the generation path relied on the order of core's reports; tiles had no
  category. Now an update or a regeneration counts the plan's `toRender` entries, a generation its
  waiting plan or its jobs over the enumeration, and an update's enumeration is never counted.
- **Feed.** A tile enters when a snapshot holds a larger `seq`; no timer adds or fakes one. The new
  tiles of one snapshot enter oldest first, spaced by `min(1 / ratePerSecond, 250 ms / count)`, by a
  CSS animation of opacity and scale (200 ms) delayed per tile; nothing moves unless the client is
  rendering, nor under D-156. A grid that wraps, never a strip that scrolls. The progress section
  shows planned, done, remaining, rendered, failed, rate, time left, the bars by type and by
  category, the four stages and the source.
- **Development pages.** Scenario `rendering` (`dev/app.html?scenario=rendering`): a first
  generation of every element of 26.3 for about four minutes; three browser checks (at most 24
  tiles, opacity and transform only, no animation under either reduced-motion switch).
- **Limits.** More than 24 answers in one snapshot replace the whole feed (the truth of a fast
  render). A resumed session counts per type and category only the jobs answered since the resume.
  A regeneration whose images are identical has nothing to integrate (`none`).

### D-158 — A support status per version, and a coverage declared by the agent

**Status: Accepted (wave U4, 4 December 2026).**

- **Status.** Each row of the version list carries `supported`, `partial`, `not-yet` or `error`,
  with its reason: `partial-coverage`, `no-family` (no adapter family covers the version:
  before 1.8, the 1.8 snapshots included), `no-agent` (a family does, no jar is built) or
  `agent-unusable` (the jar listed in `agents.json` is absent or modified; the engine's message is
  the row's `detail`). `supported`, kept in the list, is true for the first two statuses.
  Amended (wave U5B, 5 December 2026, D-191): `no-family` now means before 1.0 (the alphas and
  betas); 1.0 to 1.7.10 have families and agents (D-192 to D-194, D-202).
- **Cost of the check.** The list checks the size and SHA-256 of each listed jar once, then again
  only when the jar's size or date changed (`AgentCatalog.problemOf`): a list read every few
  seconds does not hash jars each time. A jar rewritten with the same size and date keeps its last
  verdict in the list; a launch always checks it in full and refuses it.
- **`partial` is declared, never guessed.** An agent entry may name its `coverage` (the render
  types proven by a real trial: inventory, block states, entities). Without it, the three are
  claimed, as every agent built so far.
- **`partial` is enforced, not only shown** (after the independent review of U4). The game launcher
  carries the entry's coverage into the session, and the render run fails every job of another type
  with `unsupported`, "the entity render is not proven for this version yet: its capture agent covers
  inventory, blockstate (D-158)", the measures of the shared scale included
  (`session/renderRun.ts`, `renderRefusal`). A collection asking for those types on such a version
  shows them failed, never rendered by an unproven path.
- **Series.** A version belongs to the series of the first two numbers of its id (26.4 for
  `26.4-snapshot-6`, `1.14` for `1.14 Pre-Release 1`); a weekly id without them (25w14a) to the
  series of the next release published after it, else of the newest release. The list is grouped
  by series and dated.
- **April Fools versions** (`20w14infinite`, `3D Shareware v1.34`, `25w14craftmine`, and any
  weekly id published on 1 April, UTC) belong to a series like the others but are never the version
  another one is compared with.
- **Limit.** A weekly snapshot published before the last hotfix of the previous line gets that
  line's series: 13w16a–13w16b (1.5), 13w36a–13w37b (1.6), 14w02a–14w19a (1.7), 15w31a–15w49a
  (1.8), 20w45a–20w51a (1.16). A hotfix of that line is then compared with a snapshot of the next
  one (1.8.9 with 15w49a). The rule follows Mojang's dates only; no table of exceptions is kept.
  A regular weekly snapshot that Mojang would publish on 1 April would be taken for a joke. The
  family a status or a refusal names follows the same dates and has the same limit (14w02a:
  `legacy-1.7`, 15w31a: `legacy-1.8`): a rule that named the first family released after a weekly
  snapshot was tried in wave U5 and reverted, as it named the wrong family for every snapshot
  leading to a release inside a family (D-191).

### D-159 — Detecting what a snapshot changed in the assets

**Status: Accepted (wave U4, 4 December 2026).**

- **What is compared.** For two versions: the SHA-256 of every `assets/` file of the client jar and
  the SHA-1 of every object of the asset index (paths `index/<name>`). Files that cannot change an
  image are counted apart: namespaces `realms` and `icons`, folders `lang`, `sounds`, `texts`,
  `font`, `icons`, `resourcepacks`, files directly under a namespace (`sounds.json`,
  `gpu_warnlist.json`), and `textures/gui/`, the interface's own textures (screens, sprites, the
  title panorama), which no icon, block view or entity portrait draws (rules revision 2, after the
  real scan of 26.4: `26.4-pre-2` changed only two spectator sprites and read `modified`). A jar
  with no file that can change an image is an error, never "unchanged". Amended (wave U5B,
  5 December 2026, D-186): a jar whose `assets/` holds no visual file (before 1.6) is read at its
  root, and index names without a namespace (before 1.7.6) are sorted by their first folder.
- **Classes**, the first that applies: `adaptation` (an item-definition type, property, special
  renderer or tint, a visual asset folder or a Java version the older one did not have; an item
  definition that cannot be read is named too), `modified` (a visual file changed or removed),
  `new` (only additions), `unchanged`. `adaptation` is a signal to look at, not a proof; code
  changes of the game are invisible to this comparison.
- **Against what.** A scan compares each version with the newest earlier release or snapshot of its
  series (never an April Fools version), else with the newest earlier release; equal dates follow
  Mojang's order. `mas versions diff <a> <b>` compares any two and keeps nothing. An id with spaces
  cannot be stored (`1.14 Pre-Release 1`): it fails, and so does the version compared with it.
- **Cache.** `<data>/catalog/asset-changes.json` (`mas.asset-changes` 1.0), one entry per version,
  written as soon as each comparison ends (a cancelled scan keeps what it finished), atomically and
  under a lock. An entry is shown only while it still holds: same rules' revision, same SHA-1 of the
  version file, compared with the version that comes before it now, whose version file has the same
  SHA-1 as then. A file that does not parse is copied aside (`asset-changes.json.invalid-<time>`)
  before it is replaced; a file that cannot be read is never replaced. The asset index is kept by its
  SHA-1 under `<data>/catalog/asset-indexes/`.
- **Cost.** A scan holds at most the inventories of the two versions being compared (about 3 MB each
  for 26.x) and reads each version once; reading one 26.x version takes about 3 s once its files are
  there.
- **Downloads** (version file, client jar, asset index) only on demand, through the `Downloader`
  (Mojang's hosts, SHA-1 checked, only what is missing), and only after the ownership attestation
  (D-06). The version file and the client jar go into the shared store, where an install finds them
  again; they alone do not make a version partly installed: the install state is `partial` only
  once an install has begun (loader profile, libraries or asset objects), one rule for the list, the
  status and the command line (`minecraft/installer.ts`, `installStateOf`; found by the independent
  review of U4: after a check every compared version read "Partly installed"). In the window a comparison is an operation counted in versions, cancellable, refused while
  another comparison runs, while the cache is cleaned, or while an operation uses one of its versions
  (the versions compared with included); while it runs, no game is prepared on those versions and
  none is installed.

### D-160 — The version list in the window, and the collection kind "Fixed version"

**Status: Accepted (wave U4, 4 December 2026).**

- **Two filters.** Kind (all, stable, snapshots) and availability (all, supported, in the cache).
  The saved switch "Show the snapshots by default" chooses the first value of the kind filter (all,
  else stable); a kind chosen on the screen is not saved.
- **Series.** The list is grouped by series, newest first, still twenty versions a page; a series cut
  by a page says so. **Check the series** compares every release and snapshot of the series (old
  alphas and betas take no part), whatever the filters show, the newest 100 at most; the
  confirmation says how many older ones are left out.
- **Confirmed before downloading.** Every check of asset changes is confirmed first: what is compared
  with what, what is downloaded (the versions involved, each version and the one it is compared with,
  not in the data folder yet: about 40 MB each, with the total) and what is not touched. The window
  reads what each version is compared with from the `previous` field of the list's rows, computed by
  the engine with D-159's rule: it never applies the rule itself, so the two cannot drift apart.
- **Refused before the click.** A check says why it cannot start: no attestation of ownership, a
  cache cleaning running, a check already running, or an operation using a version it reads. A
  version that is neither supported nor partly supported is not offered an install.
- **"Fixed version"** is the label of the collection kind `snapshot` (A-9): it means a collection that
  stays on its version, not a Minecraft snapshot. The stored value does not change.

### D-161 — Fabric's form of snapshot ids

**Status: Accepted (wave U4, 4 December 2026).**

- **Found by a launch.** The first real launch of `26.4-snapshot-6` was refused: Fabric Loader sees
  the game as `26.4-alpha.6`, so an agent requiring `26.4-snapshot-6` does not load. It already
  renames `-pre-N` to `-pre.N` and `-rc-N` to `-rc.N` (D-02).
- **Build.** `agents/adapters/fabric-26/build.gradle.kts` writes the exact dependency of
  `fabric.mod.json` in the loader's form. Everything else, `agents.json` included, keeps Mojang's id:
  the engine picks the jar by it (D-28).
- **Limit.** A jar whose dependency has the wrong shape makes the loader open its own error window,
  and the engine only reports `hello_timeout` after 120 s: the reason is in the session's
  `game.log`.

### D-162 — Trying a version before writing anything: `--try`

**Status: Accepted (wave U4, 4 December 2026).**

- **Command.** `node scripts/build-agents.mjs --try <version>` compiles `fabric-26` against the
  version with each source variant (`src/mc*`), newest first. Exit code 0: it compiles, and the
  variant is named; 1: needs adaptation (the compiler ran and refused every variant; its first
  errors are printed); 2: could not try (Gradle failed before compiling, which says nothing about
  the code). Dependency verification is lenient for this run only: an undeclared version has no
  recorded checksum and nothing built by a try is shipped (D-130 stays strict for every build).
- **Variants of 26.x.** `mc263` also compiles `26.4-snapshot-1`; the new `mc264s2` compiles snapshots
  2 to 5 (a texture copy ends with a fenced task); `mc264` compiles from snapshot 6 (render passes
  declare a layout). Found by compiling every version of the series (D-57).
- **Loom 1.19.7.** 1.19.6 cannot set up `26.4-pre-3` and `26.4-rc-1`: it fails on the LWJGL version
  `3.4.3-mojang` (`NumberFormatException`). The classes and resources of the 26.3 jar are the same,
  byte for byte, before and after; only its manifest names the new Loom.

### D-163 — Which snapshots get an agent; the guardian's eye; Vulkan by default in 26.4

**Status: Accepted (wave U4, 4 December 2026).**

- **Rule.** A snapshot, pre-release or release candidate gets its own `fabric-26` jar when its asset
  comparison with the version before it (D-159) is not `unchanged`, or when it is the newest of its
  series, and only after a complete generation with the real game (icons, block views, entity
  portraits) whose `render check` passes (`docs/MAINTENANCE.md`, section 2.5). A version whose assets
  are those of the version before it would give the same images: its row reads "Not supported yet"
  (`no-agent`), and a collection takes the version before or after it.
- **26.4.** The scan of 4 December 2026 (14 versions, rules revision 2, run from the window):
  `modified` for snapshots 1 to 9 and pre-3; `unchanged` for snapshot 10, pre-1, pre-2 and rc-1;
  no `adaptation`. Eleven jars are declared: snapshots 1 to 9, pre-3, and rc-1 as the newest.
  Snapshot 10, pre-1 and pre-2 compile (`mc264`) and are not declared. Pre-2 was rendered in full
  and read `modified` under rules revision 1 for two spectator sprites only: its images are those
  of snapshot 9 (guardians and `sheep#white` apart, below), which led to rules revision 2 (D-159).
- **Trial** (RTX 3080, OpenGL, 512 px, supersample 4, default entity settings): 26.3 and twelve
  versions (the eleven and pre-2), each rendered completely and checked, from 2,913 images out of
  2,930 jobs (26.3, snapshots 1 and 2) to 2,951 out of 2,968 (snapshot 7 onwards); each time the 14 elements without a
  visual and the 3 `unsupported` fluids of 26.3. From one version to the next, the images that change
  are those whose files changed: snapshot 1 the `desert_pyramid_map`, snapshot 2 sixteen shader files
  (blaze, ghast, ender dragon…), snapshot 3 fourteen new elements (icicle, ice crystal…) and 32
  redrawn (walls, trapdoors), and so on (`docs/VERSION_COMPATIBILITY.md`, 5.6). Two exceptions: the
  guardian and the elder guardian at almost every version, and `sheep#white` (one pixel, 4/255,
  within the tolerance of D-11, known since wave 05).
- **The guardian's eye.** Its render state looks at the camera entity, the studio world's player,
  whose place depends on the world each version generates: the same version rendered twice gives the
  same eye (18 of 18), two versions with the same files do not. By D-115's rule (a fixed state,
  independent of the world and of the player), `EntityScene` now makes it look at a point straight
  ahead at its own height, as the game draws it for a player in front of it (eye centred, low).
  `render_revision` of `fabric-26` goes to 2: at the next update of a 26.x collection every element
  is rendered again and compared, and the guardians come out modified one last time. Proof: with
  the revision 2 jars, the guardian and the elder guardian give the same image on the 14 versions
  of 26.x tried (26.2, 26.3 and the twelve), snapshot 2 included, whose transparency shaders
  changed. A whole generation of 26.3 with the revision 2 jar: 2,911 of 2,913 images identical to
  revision 1, the two guardians apart.
- **Vulkan by default (D-16).** With `MAS_GRAPHICS_BACKEND=default`, 26.4-rc-1 chooses Vulkan
  (`VulkanBackend` in `game.log`). The engine still asks for OpenGL unless told otherwise (D-124):
  renders do not change. Vulkan (`vulkan`) against OpenGL on the whole generation of 26.4-rc-1:
  2,949 of 2,951 images identical; `end_gateway` (20 pixels, at most 3/255) and `end_portal` (16
  pixels, 4/255) differ within the tolerance of D-11. The `default` run gives the same images as the
  `vulkan` one except `sheep#white` (1 pixel, 4/255), which also moves between two launches. 26.3
  and 26.4-pre-2 were bit-identical between the two backends (wave 01, 24 renders).
- **Changes no file explains.** Some images change slightly where no file of theirs changed: the
  game's shaders (snapshot 3 changes `block.fsh`, `entity.fsh`, `item.fsh`) or the layout of its
  texture atlas once a snapshot adds textures (snapshot 5: `iron_trapdoor`, 141 edge pixels, up to
  193/255, the same picture to the eye). They come from the game's own drawing, the same on every
  launch, and are kept; the comparison of an update reports those above the tolerance.
- **Cost.** Each jar weighs about 275 KB. Measured with `npm run dist` on 4 December 2026: the
  installer goes from 123,078,950 bytes (seven agents, 1,939,761 bytes staged) to 125,847,395
  (eighteen agents, 4,971,094 bytes staged), 2.8 MB or 2.2% more; `npm run release:inspect`
  passes ("every agent jar matches agents.json").
- **Later.** When the release of a series is declared, its snapshot jars stay until the owner decides
  otherwise: removing one leaves the fixed-version collections of that snapshot without a renderer.

### D-164 — Options per version; one Ornithe family for 1.13 to 1.14.4

**Status: Accepted (wave U5, 4 December 2026).**

- **Context.** Wave U5 adds neighbours to families that each declared one version. The `options.txt`
  preset was written per family, language code included, and `legacy-1.9-1.12` said `en_us`, the
  spelling of 1.11 and later: 1.9.4 and 1.10.2 spell it `en_US`, and a code the game does not know
  leaves it in its default language. The plan named two families for 1.13 to 1.14.4, `legacy-1.13`
  (Ornithe) and `fabric-1.14`; Fabric has no intermediary before 1.14 and Mojang's mappings start at
  1.14.4, while Ornithe publishes an intermediary (`calamus-intermediary-gen2`) and Feather mappings
  for every version up to 1.14.4 (checked on `meta.ornithemc.net` and `maven.ornithemc.net`).
- **Decision.** The preset of a family no longer carries `lang`; the engine writes it per version
  (`languageCodeFor`, `instanceManager.ts`): `en_US` before 1.11, `en_us` from 1.11 (weekly snapshot
  16w32a) and for the year-numbered versions; an id it cannot place is refused before the launch. The
  options of the versions declared before U5 do not change. The versions 1.13 to 1.14.4 form one
  family, `legacy-1.13-1.14` (Ornithe gen2, Feather names, Java 8), with the toolchain of
  `legacy-1.9-1.12`; the presets of the U5A families are added with it.
- **Cost if wrong.** A family that needs other option names (before 1.8) adds its own preset; a 1.14
  version that Ornithe could not run would need a Fabric family and another decision.
- **Reversible**: the preset table and one range of `families.ts`.
- **Amended (engine review of U5, 5 December 2026).** `optionsForInstance` writes the family's keys,
  then `lang`, then the graphics backend: a new `options.txt` keeps the key order of the presets
  before U5 (the 12 common keys, `lang`, then `preferredGraphicsBackend` in `fabric-26`, which had
  put `lang` last), since `applyOptions` appends the keys it does not find in that order
  (`optionsPreset.test.ts`). `languageCodeFor` refuses the April Fools ids (`2.0`, `1.RV-Pre1`,
  `25w14craftmine`) and the alphas and betas: no agent covers them, and the resource epoch already
  refused them.

### D-165 — The guardian's eye looks straight ahead in every family

**Status: Accepted (wave U5A, 5 December 2026).** Extends D-163 to the families before 26.x.

- **Context.** D-163 fixed the guardian's eye in `fabric-26` only. Elsewhere the eye still looked
  at the camera entity, the studio world's player, placed at random near the spawn of each
  version's own world: 1.16.4 and 1.16.5, 1.20 and 1.20.1, 1.21.10 and 1.21.11, whose guardian
  files are the same, each gave two guardians, while one version rendered twice gave one.
- **Decision.** While the studio draws, the eye looks at a point straight ahead at the guardian's
  own eye height (eye centred and low), the state of D-163:
  - `GuardianEyeMixin` (the camera-eye lookup of `GuardianModel`) in `legacy-1.13-1.14` (one per
    source layer, `common113` and `mc1140`: the method changes in 1.14), `fabric-1.15-1.16`,
    `fabric-1.17-1.19.2`, `fabric-1.19.3-1.20.4` and `fabric-1.20.5-1.21.1`;
  - `EntityScene` sets the render state's `lookAtPosition` to the eye plus the horizontal look
    direction in `fabric-1.21.2-1.21.4` and `fabric-1.21.5-1.21.11`, as in `fabric-26`;
    `fabric-1.21.2-1.21.4` also sets the tail phase, random in the constructor, to 0;
  - `legacy-1.8` and `legacy-1.9-1.12` change nothing: their studio puts the guardian on the
    block centre straight above the player (players stand at x.5, z.5), so the eye is already
    centred and low whatever the world (1.8 against 1.8.9, four cameras, both guardians: 8 of 8
    identical; 1.11.2 and 1.12.2 identical).
- **render_revision.** `fabric-1.15-1.16` 0 → 1, `fabric-1.19.3-1.20.4` 1 → 2 and
  `fabric-1.21.5-1.21.11` 1 → 2: at the next update of a 1.16.5, 1.20.1 or 1.21.11 collection the
  guardian and the elder guardian come out modified once. The new families had the rule from their
  first jar. Proof: 1.16.5 revision 0 against 1: identical 1,870, changed 2; 1.21.11 revision 1
  against 2: identical 2,749, changed 2, the two guardians each time; after the fix the guardians
  are identical between the versions of each family.
- **Cost if wrong**: the two guardian portraits only.
- **Reversible**: one mixin or one line of `EntityScene` per family, with a render revision.

### D-166 — Full light for what reads the level's light

**Status: Accepted (wave U5A, 5 December 2026).** Extends the 1.16.5 rule of D-63.

- **Context.** Two portraits take their light from the studio world instead of the light the
  agent gives: `FallingBlockRenderer` tesselates the block against the level
  (`LevelRenderer.getLightColor(BlockAndTintGetter, BlockState, BlockPos)`) and
  `PaintingRenderer` reads the light of each canvas block (from 1.21.2, the render state's
  `lightCoords` filled at extraction). Where the entity stands, the origin of the void world under
  its start platform, 1.20.x answers sky 15, block 0 (1.16.5 and 1.17 sky 0): the
  falling block of 1.19.3 to 1.21.1 and of 1.21.5 to 1.21.11 came out about 6% darker than that of
  1.15 to 1.19.2 and 1.21.2 to 1.21.4, and every painting differed by up to 2 levels. The
  value depends on the world each version generates, on the light engine having lit that chunk,
  and on the time of day: a world-dependent state (D-115), even where it was stable.
- **Decision.** While the studio draws, that method returns full light (`LightTexture.pack(15,
  15)`, `LevelLightMixin`) in every Fabric family from 1.15 to 1.21.11; from 1.21.2 the agent also
  fills the painting's per-block light with full light. `legacy-1.13-1.14` pins the entity's own
  light instead (`EntityLightMixin`: `getBrightness()` 1, `getLightLevel()` full bright), because
  its studio spot lies in a chunk that is not loaded, where primed TNT, the blocks of block
  minecarts, the enderman's block and the iron golem's flower came out black. Block views are not
  concerned: they are drawn with the light given.
- **render_revision.** `fabric-1.19.3-1.20.4` 2 → 3 (1.20.1: the falling block and 30 paintings
  change); `fabric-1.21.5-1.21.11` within its revision 2 (1.21.11: the falling block and 51
  paintings). The other families had the rule before any collection.
- **Proof.** The falling block has the same mean colour (166.8, 158.1, 124.4) from 1.15 to 1.21.11;
  the paintings of 1.21.1 and 1.21.2 are pixel-identical; at the 1.21.4 → 1.21.5 boundary the
  falling block differs by 0 pixels and the paintings are identical.
- **Cost if wrong**: those portraits of 1.20.1 and 1.21.11 change once more, with no file change.
- **Reversible**: one mixin per family, with a render revision.
- **Amended (wave U5B, 5 December 2026, D-200).** `fabric-26` applies the rule too, on
  `LightCoordsUtil.getLightCoords`, with no image change; the families before 1.8 get full sky
  light at their studio spot (D-198).

### D-167 — The falling block, and the legacy portraits, at a fixed spot

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** `FallingBlockRenderer` puts the vertices at the entity's block position and
  translates back in floats. The legacy studios placed the entity above the player, whom each
  world spawns at random (around (518, 7) in 1.11.2 and 1.12.2): `sand` and the renderer did not
  change between 1.11.2 and 1.12.2, yet 1,864 pixels differed along whole vertical edges. The image
  followed the world, even for one version installed twice.
- **Decision.** `legacy-1.9-1.12` draws a falling block at (0.5, 200, 0.5) (`EntityStudio112`):
  an unloaded chunk answers sky 15, block 0 and air around. `legacy-1.13-1.14` puts every portrait
  there (`EntityStudio114`), which D-166 and D-169 complete. The Fabric families already create
  the entity at the origin and never move it. `legacy-1.8` keeps its studio: 1.8 and 1.8.9 give the
  same falling block, and moving it would change the declared 1.8 images (D-62).
- **render_revision.** `legacy-1.9-1.12` 1 → 2: in 1.12.2 only the falling block changes (1,223
  identical, 1 changed against the shipped jar).
- **Cost if wrong**: an entity whose image reads the chunk at the spot would differ; none found
  (the four-camera generations of 1.9.4 to 1.12.2 are reproducible).
- **Reversible**: one constant per family, with a render revision.
- **Amended (wave U5B, 5 December 2026).** Paintings too, from 1.0 to 1.3.2: the game frames a
  painting from a box it places with `-0.00625F`, whose rounding follows the block coordinate.
  `legacy-1.0-1.2` and `legacy-1.3-1.5` (every era) draw paintings at (0.5, 200, 0.5). Found when the
  25 paintings of 1.1 differed between a superflat and a default-terrain studio world, and 16 of 1.3.1's
  between two studio worlds; at the fixed spot both give the same images in two worlds. From 1.4.2
  the box is placed with exact fractions: 1.4.x, 1.6.x, 1.7.x, 1.9.4 and 1.12.2 give the same
  images in a second studio world, and so does `legacy-1.8` (1.8: 1,421, 1.8.9: 1,427, four
  cameras), whose paintings therefore stay where they are.
- **Amended (wave U5B, 5 December 2026): `legacy-1.8`.** `EntityStudio18` draws the falling block
  at (0.5, 200, 0.5) too (independent review B), so that its image no longer follows the spawn
  point of the studio world. No pixel changed in the trial worlds: 1.8's falling block reads light
  and vertices at y 200 under open sky, where its model's coordinates are exact floats, and the
  player stood at (521.5, 200, 10.5) in the 1.8 world and (524.5, 200, 5.5) in the 1.8.9 one. The
  fixed spot removes the dependency for any other spawn. `legacy-1.8` goes to render revision 2
  with the D-197 amendment.

### D-168 — Chest icons at a fixed date (`minecraft:local_time`)

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** From 1.21.4 the item definitions `items/chest.json` and `items/trapped_chest.json`
  choose the Christmas texture with the `minecraft:local_time` property (pattern `MM-dd`, 24 to 26
  December). `ChristmasChestMixin` pins the block renderer's choice, not the item's: a library made
  on 25 December would get other chest icons. No other item definition reads `local_time` (scan of
  every `items/*.json` of 1.21.4 to 1.21.11).
- **Decision.** `LocalTimeMixin`: while the agent is active, the property formats the fixed instant
  2000-07-01T12:00:00Z. In `fabric-1.21.2-1.21.4` (source variant `mc1214`, the only version with
  item definitions there) and `fabric-1.21.5-1.21.11` (shared). `fabric-1.21.2-1.21.4` adds
  `ChestXmasMixin` for 1.21.4's static `xmasTextures()`, which its special item renderers call.
- **render_revision**: unchanged; no image changes outside 24 to 26 December. Proof: a jar with the
  constant set to 25 December drew the Christmas chest and trapped chest (135,630 pixels changed),
  copper and ender chests unchanged; with the real constant the icons equal those of the day.
- **Cost if wrong**: none for other items (only `local_time` reads it).
- **Reversible**: one mixin.
- **Amended (wave U5B, 5 December 2026, D-200).** `fabric-26` has the same `LocalTimeMixin`, for
  its 13 versions.

### D-169 — Hanging decorations placed again after loading

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** A painting portrait is framed from the entity's box, which the game sets when it
  places the decoration from its facing and motive. Some versions do not place it when loading the
  data: from 1.14.3 `readCustomNbt` sets the direction field without calling `updateShape`, and
  1.15 to 1.16.1 set no box on load. The variant's painting kept the box of the motive it had
  before its data (1×1), so 1.14.2 and 1.14.3 framed the same painting differently (skeleton 129.45
  against 133.37 pixels per block) with no file changed.
- **Decision.** The agent asks the game to place the decoration again once its data is read:
  `DecorationEntityAccessor` (`updateShape`) for paintings and item frames in `legacy-1.13-1.14`,
  `setPos` at the painting's own block in `fabric-1.15-1.16`. Where loading already placed it, the
  call repeats it with the same inputs (1.13 to 1.14.2 and 1.16.2 to 1.16.5: identical renders).
- **render_revision**: unchanged by this rule. The versions it changes were not declared before U5
  (1.14.3 and 1.14.4: 19 paintings, now identical to 1.14.2's; 1.16 and 1.16.1: 19 paintings); the
  declared 1.16.5 gives identical images.
- **Cost if wrong**: painting framing in 1.14.3 to 1.16.1.
- **Reversible**: one call per family.

### D-170 — Source variants spelled with the same number of digits

**Status: Accepted (wave U5A, 5 December 2026).** Extends D-57.

- **Context.** Every multi-version adapter of U5 holds its differences in source variants
  (`src/mc<digits>`, D-57). `build-agents --try` (D-162) tries them newest first by sorting the
  digits as numbers, which is the order of the versions only when every variant of an adapter
  spells its version with the same number of digits: `mc115` sorted below `mc1152`, but so did
  `mc116`.
- **Decision.** Within an adapter, every variant has the same number of digits: `mc180`, `mc189`;
  `mc109` to `mc112`; `mc1130`, `mc1131`, `mc1140`; `mc1150` to `mc1162`; `mc12105` to `mc12111`.
  A folder that holds code for several variants is not named `mc*`, so `--try` never tries it
  alone: era folders (`common113`, `v115`, `v116`), layers (`layer-*`) and catalogs (`catalog1170`,
  `catalog1190`); `build.gradle.kts` lists which it adds to each variant. A variant's
  `src/<variant>/resources` replaces the shared file of the same path (the pre-1.11 entity
  catalogs). `scripts/test/agentTry.test.ts` checks the rule for every adapter.
- **Cost if wrong**: a misnamed variant is tried out of order; the test fails first.
- **Reversible**: folder names; the renamed variants build byte-identical jars.

### D-171 — Entity identifiers and keys follow each version

**Status: Accepted (wave U5A, 5 December 2026).** Extends D-48.

- **Context.** 1.9.4 and 1.10.2 have no namespaced entity registry: like 1.8, they list registered
  names (`PigZombie`, `EntityHorse`, `LavaSlime`). 1.11 introduces identifiers
  (`minecraft:zombie_pigman`), renames 34 types and splits skeleton, zombie, guardian and horse
  types that an NBT field told apart. 1.13 names its tropical fish by pattern textures only.
- **Decision.** Each version keeps its own identifiers: before 1.11 `minecraft:` plus the
  registered name in lower case (D-48), from 1.11 the registry identifier. The catalogs before 1.11
  (`src/mc109` and `src/mc110`) list the old types and their NBT variants (skeleton type, zombie
  type and profession, elder guardian, horse type and variant). No key is translated from one era to
  another: the mapping table of the library (F-307) links them. 1.13's tropical fish keys come from
  their pattern textures; 1.13.1 renames them.
- **Proof.** 57 entities rendered identical under their 1.10.2 and 1.11.2 identifiers (skeleton,
  zombie, guardian, villager professions, minecarts…).
- **Cost if wrong**: a comparison across 1.10.2 → 1.11.2 shows removed and added entities that a
  mapping line can join.
- **Reversible**: the catalogs; changing a key renames elements of existing collections.

### D-172 — The item entity is refused before 1.11

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** In 1.9.4 and 1.10.2 an item entity with no stack logs "has no item?!" and draws a
  stone block, a stand-in of the game, not the entity (I-1). From 1.11 the empty stack draws
  nothing.
- **Decision.** `EntityStudio112` fails it as `unsupported` where
  `GameCalls.EMPTY_ITEM_ENTITY_DRAWS_STONE` is true (`mc109`, `mc110`), as in 1.8; 1.11.2 and
  1.12.2 keep `empty_render`.
- **Cost if wrong**: one element absent from 1.9.4 and 1.10.2 collections.
- **Reversible**: one constant per variant.

### D-173 — `legacy-1.8`: 1.8.9, and the depth mask of D-112

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** The plan names the last patch of each minor version; `legacy-1.8` declared 1.8 alone.
  1.8.9's `Minecraft.runGame` calls `GameRenderer.render(FJ)V` instead of `render(F)V` (a required
  injector would crash at load); every other mixin target is the same (javap). 1.8.9's charge layer
  of the creeper ends with `depthMask(isInvisible())`, which 1.8's does not: the charged creeper of
  1.8.9 came out holed, the defect of D-112.
- **Decision.** Source variants `mc180` and `mc189` (`GameCalls`: painting motive names, enchantment
  keys, flat creative world settings, block state calls; `MinecraftMixin`). D-112's lines are ported
  to the family's `OffscreenCanvas` (`depthMask(true)` before the clear and at the end of each
  scene); 1.8's `GlStateManager` skips the call when the mask is already true, so 1.8 does not
  change. The catalog adds `minecraft:thrownegg` (registered by 1.8.9 only) to the projectiles.
  `render_revision` stays 1 and `agent_version` 0.4.0 (D-62).
- **Proof.** The rebuilt 1.8 jar gives 1,421 of 1,421 images identical to the shipped jar at four
  cameras. 1.8 → 1.8.9: the mooshroom changes (its texture changed), the egg and the Leaping potions
  (a recipe string of 1.8.9) are added; nothing else.
- **Cost if wrong**: none for 1.8 (identical); 1.8.1 to 1.8.8 are not declared.
- **Reversible**: the declared versions and two variant folders.

### D-174 — `legacy-1.9-1.12`: 1.9.4, 1.10.2 and 1.11.2

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** The family declared 1.12.2 alone. Between 1.9.4 and 1.12.2 the banner and chest
  renderer methods gain an argument in 1.12 (`…DDDFIF)V` against `…DDDFI)V`), a few calls move, and
  the entity identifiers change in 1.11 (D-171).
- **Decision.** Source variants `mc109`, `mc110`, `mc111`, `mc112`, each with `GameCalls` and its
  banner and chest renderer mixins; the pre-1.11 entity catalogs as variant resources (D-170,
  D-171); the falling block at a fixed spot (D-167, `render_revision` 1 → 2); the item entity
  refused before 1.11 (D-172); the language code per version (D-164). 1.9.4 has the structure block
  without its item: it is drawn as a block view, as the game lists it.
- **Proof.** The rebuilt 1.12.2 jar before the falling-block change gave 1,224 of 1,224 images
  identical to the shipped jar; at revision 2 only the falling block changes. Every difference
  between neighbours beyond the D-11 tolerance is explained by a changed file or a change of the
  game's code (1.12's `DyeColor` colours, the vindicator model); the others are sub-pixel shifts of a
  re-stitched atlas.
- **Cost if wrong**: 1.9 to 1.9.3, 1.10, 1.10.1, 1.11, 1.11.1, 1.12 and 1.12.1 are not declared.
- **Reversible**: the declared versions and the variant folders.

### D-175 — `legacy-1.13-1.14`: the eight versions of 1.13 and 1.14

**Status: Accepted (wave U5A, 5 December 2026).** Applies D-164.

- **Context.** A new Ornithe family (gen2 intermediary, Feather names, Java 8) for 1.13 to 1.14.4.
  1.13 has no static registries (they came with 1.13.1) and no tropical fish names; 1.14 moves the
  GL state calls, the off-screen target, villager data and the guardian model method. 1.14 reads the
  data of a villager or a fox only on the server (a client world fails with a cast or a null goal),
  and since 1.13 `gamerule <rule> false` returns 0 when it succeeds.
- **Decision.**
  - Layout: shared code in `src/main`; `common113` (1.13 to 1.13.2: `GameCalls`, `Gl`,
    `GuardianEyeMixin`, entity catalog) with `mc1130` or `mc1131` (`GameRegistries`, `TropicalFish`);
    `mc1140` (1.14 to 1.14.4) alone. Mod id `mas_agent_legacy_1_13_1_14`, release 8.
  - The studio spot (D-167), entity light (D-166) and hanging decorations (D-169).
  - A villager or a fox of 1.14 has its data read by the integrated server into a twin that is never
    added; the portrait entity takes the twin's synced data, as a client does from the server's
    packet.
  - The leash knot is made with the constructor the client uses for the spawn packet, the only one
    that sets its box.
  - The studio's commands go through the command dispatcher, which throws when a command fails; its
    result is ignored.
  - `render_revision` 0 (new family).
- **Proof.** Every version rendered completely and checked; every version reproducible (1.13.2 and
  1.14.4 three launches); 1.13.1 = 1.13.2, 1.14.1 = 1.14.2 and 1.14.3 = 1.14.4 pixel for pixel; every
  other difference explained by a changed file or the game's code (1.14.3's ocelot and cat model).
- **Cost if wrong**: an entity whose look is not all in synced data would lose it in 1.14 (villager
  data, fox type, flags and baby age are synced).
- **Reversible**: the family is new; no collection depends on it yet.

### D-176 — `fabric-1.15-1.16`: 1.15 to 1.16.5

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** The family declared 1.16.5 alone. 1.16 and 1.16.1 have `WorldGenSettings` and
  `RegistryAccess` but not the worldgen registries of 1.16.2; 1.15 differs from 1.16 in world
  creation, languages, lightning, horse variants, block entity loading, and the GL cull state its
  render types assume (1.15 off, 1.16 on).
- **Decision.**
  - Two axes of source folders: variants `mc1162` (1.16.2 to 1.16.5), `mc1160` (1.16, 1.16.1),
    `mc1152` (1.15.2) and `mc1150` (1.15, 1.15.1), and era folders `v116` and `v115` that hold the
    1.15/1.16 split (`GameCalls`, the six anger mixins of 1.16, the mixins file).
  - `GameCalls.defaultCull`: each draw starts from the cull state the version's render types assume.
    Without it 1.15 loses parts of every model drawn without culling. As 1.15 itself draws them, its
    frosted ice and nether portal block views show their far faces.
  - 1.15 and 1.15.1 apply the game's own flat GUI light test (`ItemLight`: not `isGui3d()`, shield,
    trident), which 1.15.2 turned into `usesBlockLight`.
  - 1.15 only: `FoxGoalsMixin` skips the unguarded target-goal setup of a client fox, and
    `VillagerBrainMixin` skips the unguarded cast of the villager's level, both while the agent is
    active (1.15.1 and 1.16 guard them themselves). Lightning is built as the client builds it from
    its packet (the 1.15 registry returns none).
  - The guardian (D-165, `render_revision` 0 → 1) and paintings placed again (D-169).
- **Proof.** 1.16.5 at revision 1: only the two guardians change. 1.15 = 1.15.1 = 1.15.2, 1.16 =
  1.16.1, 1.16.2 to 1.16.5 identical; 1.16.5 rendered three times identically.
- **Cost if wrong**: the 105 villager portraits and the fox variants of 1.15; two block views of
  1.15.x.
- **Reversible**: the declared versions and the folders.

### D-177 — `fabric-1.17-1.19.2`: a new family

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** Between 1.16.5 and 1.19.3 nothing was declared. 1.17 to 1.19.2 share the
  `com.mojang.math` types, the static `Registry` and the creative tabs of 1.16.5 (no tab registry, no
  feature flag, no `glintSpeed` option); 1.17 needs Java 16.
- **Decision.** A copy of `fabric-1.19.3-1.20.4`'s pipeline, mod id `mas_agent_fabric_1_17_1_19_2`,
  `options.release` 16 for 1.17.x and 17 after. Variants `mc1170`, `mc1180`, `mc1182`, `mc1190`
  (`GameCalls`: world, commands, quads, text keys, block state parser); the entity catalog follows the
  era (`catalog1170` before 1.19, `catalog1190` with the `cat_variant` and `painting_variant`
  registries), and `verifyJar` checks the catalog of the jar. The creative listing and tab names are
  those of the 1.16.5 agent (`buildingBlocks`…), not `minecraft:*` identifiers; the `operator` trait
  comes from a fixed list (what 1.19.3's operator tab gathers). The glint is frozen by
  `Util.getMillis()` = 0 (`GlintTimeMixin`). `render_revision` 0.
- **Proof.** Eight versions rendered completely and checked; 1.17 = 1.17.1, 1.18 = 1.18.1 = 1.18.2
  apart from the ender dragon, 1.19 = 1.19.1 = 1.19.2; 1.19.2 reproduced.
- **Cost if wrong**: a 1.19.2 → 1.19.3 comparison shows a few variant labels as removed and added
  (horse `darkbrown`, parrot `grey`, rabbit `caerbannog` become `dark_brown`, `gray`, `evil`).
- **Reversible**: the family is new.

### D-178 — `fabric-1.19.3-1.20.4`: 1.19.3 to 1.20.4

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** The family declared 1.20.1 alone. 1.19.3 has no `glintSpeed` option, no tab registry
  and other language classes; 1.20.3 opens worlds differently.
- **Decision.**
  - Variants `mc1193`, `mc1194`, `mc1200` (1.20 to 1.20.2) and `mc1203` (1.20.3, 1.20.4).
  - `GlintClockMixin`: the frozen glint reads `Util.getMillis()` = 0 while drawn, instead of setting
    the user's `glintSpeed` option to 0 (the same offset 0 in 1.19.4 and later).
  - Tab identifiers of 1.19.3 and 1.19.4 from the tab's title key (`TabIds`; an unknown title fails
    the listing); the wearable trait from `getEquipmentSlotForItem`; stew effects also read from
    1.20.2's form.
  - Boat types whose planks need a feature flag the studio world lacks are not listed (bamboo in
    1.19.3 and 1.19.4, cherry in 1.19.4), like entity types behind a flag.
  - 1.19.3 only: tall grass and large fern block views tinted `GrassColor.get(0.5, 1.0)`, as 1.19.4
    gives them itself.
  - The guardian (D-165) and full level light (D-166): `render_revision` 1 → 3.
- **Proof.** 1.20.1 against its revision 1 baseline: the two guardians, the falling block and 30
  paintings change, nothing else. 1.20 = 1.20.1 and 1.20.3 = 1.20.4 pixel for pixel. Revision 3 was
  rendered completely on 1.19.3 and 1.20.1; on the five others only the 67 portraits that read the
  level's light, the rest being the revision 2 generations.
- **Cost if wrong**: 1.20.1 collections show the guardians, falling block and paintings modified.
- **Reversible**: the declared versions and the folders.

### D-179 — `fabric-1.20.5-1.21.1`: a new family

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** 1.20.5 replaces item NBT with data components; 1.21 changes the frame hook
  (`GameRenderer.render(DeltaTracker, boolean)`) and the camera's rotation for billboards.
- **Decision.** A copy of `fabric-1.19.3-1.20.4`'s pipeline with the item code of
  `fabric-1.21.5-1.21.11` (component patch, `data.components`), mod id `mas_agent`, release 21.
  Variants `mc1205` (1.20.5, 1.20.6) and `mc1210` (1.21, 1.21.1), chosen explicitly in
  `build.gradle.kts`, whose `verifyJar` requires the variant classes: javac compiles either against
  all four versions, the difference being a mixin target and a quaternion. An adapter-local
  `ItemVariantProps` reads two component forms of 1.20.5 to 1.21.4 that `ComponentVariantProps`
  does not (a painting's `entity_data`, a name given as a JSON string), so the keys are those of
  1.20.1 and 1.21.11. The experimental content of 1.20.5 and 1.20.6 (`update_1_21`) stays off in the
  studio world, as in the game's default world: those entities are warned and not listed, those
  items are listed once from the registry. Guardian and level light from the first jar;
  `render_revision` 0.
- **Proof.** 1.20.5 = 1.20.6 and 1.21 = 1.21.1 pixel for pixel; billboards identical between 1.20.6
  and 1.21.1 (a wrong camera split would show them turned).
- **Cost if wrong**: experimental 1.21 content is absent from 1.20.5 and 1.20.6 collections.
- **Reversible**: the family is new.

### D-180 — `fabric-1.21.2-1.21.4`: a new family, and the main render target

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** From 1.21.2 entities are drawn from render states, and every render type binds the
  main render target when drawn (`RenderStateShard.MAIN_TARGET`): the first 1.21.4 generation drew
  into the window and gave 2,615 empty renders. 1.21.4 resolves items through item model
  definitions; 1.21.2 and 1.21.3 through baked models.
- **Decision.** The OpenGL canvas of 1.20.1 with the render states of `fabric-1.21.5-1.21.11`
  (from which the family is copied, hence `render_revision` 1 from its first declaration), mod id
  `mas_agent`. Variants `mc1212` (1.21.2, 1.21.3) and `mc1214` (1.21.4), each with its mixins file.
  `MainTargetMixin` returns the canvas's target from `Minecraft.getMainRenderTarget()` while a pass
  draws, rather than replacing the game's render types (I-1). The render-state neutral values fix
  the guardian (D-165), the painting light (D-166) and the armor stand's wobble (at rest). The
  1.21.4 chest icons follow D-168. The `tinted` hint of `mc1212` keeps the 1.20.1 rule (every flat
  item: conservative).
- **Proof.** 1.21.2 = 1.21.3, 1.21.4 reproduced; paintings pixel-identical to 1.21.1's.
- **Cost if wrong**: a render type that binds another target would draw outside the canvas; the
  studio keeps the default "fancy" graphics, under which they fall back to the main target.
- **Reversible**: the family is new.

### D-181 — `fabric-1.21.5-1.21.11`: 1.21.5 to 1.21.11

**Status: Accepted (wave U5A, 5 December 2026).**

- **Context.** The family declared 1.21.11 alone. Four eras of the game's drawing: target and GPU
  API (1.21.5), deferred interface (1.21.6), submitted features (1.21.9), renames (1.21.11).
- **Decision.**
  - Variants `mc12105`, `mc12106` (1.21.6 to 1.21.8), `mc12109` (1.21.9, 1.21.10) and `mc12111`, with
    five layers (`layer-to12110`, `layer-gpu12106`, `layer-immediate`, `layer-submit`,
    `layer-tagvalue`) that several variants share; the mixins file is a template that each variant
    completes.
  - 1.21.5 has no output override: `MainTargetMixin` as D-180.
  - 1.21.5 to 1.21.8 read the banner's wave phase from the studio world's time while drawing:
    `BannerTimeMixin` gives phase 0, as the agent sets it from 1.21.9.
  - 1.21.5 has no animated or oversized flags: `animated` is computed as 1.21.6 does, `oversized` is
    null.
  - The guardian (D-165), full level light (D-166) and chest icons (D-168): `render_revision` 1 → 2.
- **Proof.** 1.21.11 against its revision 1 baseline: the two guardians, the falling block, 51
  paintings and `sheep#white` (one pixel within the D-11 tolerance, known since wave 05) change.
  1.21.7 = 1.21.8 pixel for pixel, 1.21.9 = 1.21.10 apart from `sheep#white`; every version rendered
  twice gave the same images apart from the change intended.
- **Cost if wrong**: a fix in a layer must be checked on every variant that uses it; the "fabulous"
  graphics mode, whose other targets 1.21.5 would bind, is not handled.
- **Reversible**: the declared versions and the folders.

### D-182 — Resources before 1.8: the `textures` epoch

**Status: Accepted (wave U5B, 5 December 2026).** Extends D-69.

- **Context.** Before 1.8 the game has no model files: `resourceEpochFor` threw, so no collection of
  1.0 to 1.7.10 could be previewed. The textures sit under `assets/minecraft/textures/` in 1.6 to
  1.7.10, at the jar root (`textures/blocks/`, `textures/items/`) in 1.5, and in two atlases
  (`terrain.png`, `gui/items.png`) in 1.0 to 1.4.
- **Decision.**
  - A fourth epoch, `textures`: releases 1.0 to 1.7.10 and weekly snapshots before 14w25a (alphas
    and betas are still refused). One analyzer, `TextureGraphBuilder`.
  - Dependencies, cautious: the sprite the agent names (`renderHints.texture`), looked up in both
    `blocks/` and `items/`, with its animation file (`.png.mcmeta`, `.txt` at the jar root); every
    sprite of both folders when the agent names none; both whole atlases before 1.5; the colour maps
    when the entry is tinted.
  - Code-driven as in every epoch (the agent's flag, every entity portrait), plus an entry the agent
    does not mark whose hints say tint, glint, special renderer, animation or overrides, or whose
    named sprite is absent. The agents of that era mark every block view and three-dimensional icon.
  - The jar of such a version is read with `TEXTURE_EPOCH_PREFIXES` (`assets/`, `textures/`,
    `terrain.png`, `gui/items.png`, `misc/`), never its classes or `META-INF/`
    (`openVersionResources`); later versions keep their prefixes.
  - `RESOURCE_EPOCHS` is defined once, in `packages/contracts`; the core re-exports it.
- **Proof.** Graphs of 1.8.9, 1.21.1 and 26.3 byte-identical before and after. A 1.7.10 collection
  generated (786 elements) and previewed again with nothing to render; updated from 1.5.2: 173 new,
  86 updated, 527 unchanged, 13 removed; 1.7.9 → 1.7.10 changed only seven animated prints, and their
  images stayed pixel-identical.
- **Cost if wrong**: a flat icon drawn from more than its named sprite, with no code-driven mark,
  could keep a stale image across versions; the control sample (D-11) is the net.
- **Reversible**: one epoch value and one analyzer.

### D-183 — The resource graph stays at version 1.0

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** `mas.resource-graph` (ASSET_FORMAT A.6) gains the epoch value `textures`. The graph is
  an internal file of a collection, read only by the integration of an update.
- **Decision.** `formatVersion` stays `1.0`; the `epoch` of the resource graph may gain a value
  without a version change. A reader that does not know the value refuses the file. Files of 1.8+
  collections do not change (same epochs, same fingerprints).
- **Cost if wrong**: a Cubefolio from before U5B refuses to integrate a collection that went
  through 1.0 to 1.7.10 (explicit error, nothing written), a collection it could not make anyway.
  A version 1.1 would fail old readers the same way; a 2.0 would change every 1.8+ file.
- **Reversible**: a version number later, with a migration.

### D-184 — Identity before 1.7.2: the 1.7.10 name of the same numeric id

**Status: Accepted (wave U5B, 5 December 2026).** Applied by `legacy-1.0-1.2`, `legacy-1.3-1.5`
and `legacy-1.6` (D-193, D-194, D-202).

- **Context.** Before 1.7.2 the game names blocks and items by numeric id only. F-307's mapping table
  (`METADATA/id-mappings.json`) links identifiers that differ between versions.
- **Decision.** An agent of that era names an element by the 1.7.10 registry name of the same
  numeric id (`ids/legacy-names.json` of the era's adapter); an id that 1.7.10 gave to something else
  is named from its translation key (block 95 of 1.5.2, the locked chest: `minecraft:lockedchest`).
  The numeric id, the meta and the translation key stay in the record's `legacy`. The keys of 1.0 to
  1.12.2 therefore agree (`minecraft:wool#meta-14` in 1.5.2, 1.7.10 and 1.8.9), `mas find` joins them
  without a mapping line, and the table keeps the identifiers that differ (1.13 flattening, renames,
  manual lines). No engine change.
- **Why not the mapping file.** The name is the element's identity at the source: its key, path,
  fingerprint and plan are made from it at enumeration. A hand-edited file deciding keys would rename
  keys and paths when a line is edited; numeric id to name is a fact of the game, the same for every
  collection, versioned with the agent.
- **Cost if wrong**: a wrong name needs an agent release with a render revision, not a line in a
  collection.
- **Reversible**: the agents' tables.

### D-185 — Windows device names refused only where a file is written

**Status: Accepted (wave U5B, 5 December 2026).** Amends the archive rules of `platform/`.

- **Context.** The client jars of 1.5.1, 1.5.2 and 1.6.4 hold `aux.class`. Every archive refused a
  Windows device name, so `versions diff` and `versions scan` failed on those versions.
- **Decision.** Reading in memory (`openArchive`) and excluded entries accept a device name; a path
  that climbs out, names a drive, or holds `:` or NUL is still refused, and an entry written to disk
  keeps every check.
- **Cost if wrong**: a crafted archive could be read in memory under a name that would be dangerous
  on disk; it is never written.
- **Reversible**: one rule of `platform/archive.ts`.

### D-186 — Asset comparison before 1.6; rules revision 2 kept

**Status: Accepted (wave U5B, 5 December 2026).** Amends D-159.

- **Context.** Before 1.6 the textures sit at the jar root, and before 1.7.6 the names of the asset
  index have no namespace (`sound/…`, `music/…`): D-159 refused such a jar and counted those sounds
  as visual.
- **Decision.**
  - A jar whose `assets/` holds no visual file is read at its root, classes, `META-INF/` and `.java`
    sources left out. Root `.png` files are visual (except `pack.png`); `lang`, `font`, `title`,
    `achievement` and `gui` are not, except `gui/items.png`; `textures`, `terrain`, `misc`, `mob`,
    `item`, `armor`, `art` and `environment` are textures; any other folder counts as visual, in
    doubt. An `index/` folder at a jar root is an explicit error.
  - Index names without a namespace in `sound`, `sounds`, `sound3`, `newsound`, `music`, `newmusic`,
    `records` or `streaming` are not visual.
  - `ASSET_DIFF_RULES` stays 2: results change only for comparisons that touch a jar or an index
    before 1.7.6; those with 1.5.x or 1.6.x had failed and were never kept, and those of 1.7.2 to
    1.7.5 could only over-report.
- **Proof.** 1.5.1 → 1.5.2, 1.5.2 → 1.6.1 and 1.6.4 → 1.7.2 now compare; 1.7.2 → 1.7.4 no longer
  counts 491 sounds as removed images. The 14 comparisons kept by U4 (26.3 to 26.4-rc-1), made again
  by the new code: identical.
- **Cost if wrong**: a kept 1.7.2 to 1.7.5 comparison over-reports sounds until it is made again.
- **Reversible**: the rules, and a revision 3 that would make every kept comparison again.

### D-187 — Legacy asset indexes laid out at every launch

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** Before 1.7.3 the game reads its sounds and some resources by name: its asset index is
  `virtual` (the files under `assets/virtual/<id>/`) or `map_to_resources` (under the game folder's
  `resources/`), not by hash from the object store.
- **Decision.** `minecraft/legacyAssets.ts` lays them out before each launch: `virtual` into the
  store's `assets/virtual/<id>/<name>`, `map_to_resources` into the instance's `resources/<name>`.
  Each copy is checked by its SHA-1, written atomically, kept when already right; nothing is
  deleted; an absent index is a warning; an index with neither flag writes nothing (every version
  from 1.7.3).
- **Cost if wrong**: about a thousand small copies (50 to 150 MB) per store or instance on the first
  launch of an old version, and at every later launch each copy is read and its SHA-1 checked again;
  a missing object fails the launch with a clear error. Both layouts are tried with the real game:
  `map_to_resources` by 1.0 to 1.5.2, `virtual` by 1.7.2, whose languages come from the index
  `legacy` (D-192).
- **Reversible**: one module and one call in `minecraftRuntime.ts`.
- **Amended (engine review of U5, 5 December 2026).** The index is read at every launch, from 1.8
  too (where it lays out nothing): an index that is not JSON now fails the launch with an error that
  names the index and its file, where it was a bare `SyntaxError` (`legacyAssets.test.ts`).

### D-188 — The checks read the job's entry and version everywhere

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** D-189 and D-190 make two checks depend on the entry's hints and on the version. The
  render run had them at hand; `render check`, `reference bless` and a resumed session built the
  checks from the render type and settings alone, so they would have judged the same image
  differently.
- **Decision.** `qualityInputForJob(job, manifest)` builds the checks of a recorded job from the
  manifest: the entry of its enumeration, the version of its request, what its result announced. The
  render run (resumed jobs), `mas render check` and `mas reference bless` use it
  (`packages/cli/test/renderCheckHints.test.ts`).
- **Cost if wrong**: none found; a manifest without the entry checks as before.
- **Reversible**: one function.
- **Amended (engine review of U5, 5 December 2026).** The review found `mas render check` and
  `mas reference bless` still building the checks from the render type and the settings alone; both
  now call `qualityInputForJob`. The test covers `render check` (a 1.5.2 session: the hinted lava is
  checked without `no_transparency`, and the version's paper missing texture is looked for);
  `reference bless` makes the same call without a test of its own.

### D-189 — The `opaqueSprite` hint

**Status: Accepted (wave U5B, 5 December 2026).** Amends D-41.

- **Context.** Before 1.8 an icon that is the flat sprite of an opaque texture filling the slot
  (lava, the signs of 1.5.2) has no transparent pixel: `no_transparency` rejected right images.
- **Decision.** An inventory entry may carry `renderHints.opaqueSprite: true`
  (`OPAQUE_SPRITE_HINT`), the agent's claim that the icon the game draws is fully opaque given its
  sprite and the GUI state of its slots. The engine then skips `no_transparency` for that icon only.
  Any other value, and any other render type, is checked as always.
- **Amended (wave U5B, 5 December 2026, D-199).** The claim was first "a texture with no pixel below
  full alpha". Each agent checks it on the sprite as its slots draw it (`drawnOpaqueInSlot`):
  `legacy-1.0-1.2`, `legacy-1.3-1.5` and `legacy-1.6`, whose slots draw with blending off and the
  alpha test at 0.1 (D-199), on every texel at alpha 26 or more (the atlas cells of 1.0 to 1.2.5 as
  the game uploaded them, frame 0 of a 1.5 sprite, the fixed frames and atlas cells of 1.3 and 1.4,
  the atlas of 1.6 read back once per enumeration, since 1.6 and 1.7 free a still sprite's pixels);
  `legacy-1.7`, whose `renderGuiItem` blends flat icons, on every texel at alpha 255. Hinted icons:
  11 in 1.0 to 1.4.7 (lava, water and their flowing forms, piston head and extension, both signs,
  both repeaters, the End portal, which draws terrain cell 0 before 1.5), 13 in 1.5.x and 1.6.x
  (also both comparators; the End portal has its own sprite), 2 in 1.7.x (lava and flowing lava).
  The accepted icons of 1.0 to 1.6 are alpha 255 everywhere, and every hinted icon renders and
  passes `render check`. (`legacy-1.0-1.2` first tested alpha 255 on the cell and hinted 9 icons;
  it has the slots' test since D-199's amendment.)
- **Cost if wrong**: an agent that hints a sprite wrongly hides a lost transparency on that icon.
- **Limit** (engine review of U5): the engine trusts the hint whatever the version. Only the agents
  of 1.0 to 1.7.10 send it today; an agent of a later version that sent it would turn
  `no_transparency` off for that icon. A gate by version would be a second defence.
- **Reversible**: one hint.

### D-190 — The missing texture before 1.6

**Status: Accepted (wave U5B, 5 December 2026).** Amends D-41.

- **Context.** Before 1.6 the game draws a missing texture as white paper with black text
  (`missingtex` in 1.0 to 1.4, lines of `missing` and `texture` in 1.5), not the magenta and black
  checkerboard that D-41 looks for: the locked chest of 1.5.2 passed.
- **Decision.** For releases 1.0 to 1.5.x and the alphas and betas (`drawsPaperMissingTexture`;
  a weekly snapshot id is checked as a later version), `missing_texture` also recognises that look,
  measured on the pixels of at least half alpha (`PAPER_MISSING_TEXTURE`): at least 99.5% without
  colour, 0.5% to 30% black text, a paper of mean brightness 140 or more whose 4 main tones cover at
  least 85%. From 1.6 nothing changes.
- **Proof.** 1.5.2: the locked chest is now `missing_texture`; no other image of 1.5.2, and none of
  the 133,135 images of 1.7.10 to 26.3 swept without the version gate, matched.
- **Cost if wrong**: a flat grey-and-black 1.0 to 1.5 image would be rejected (none found); a 1.0 to
  1.4 portrait whose visible part of the missing skin shows no text is not caught.
- **Reversible**: one gate and one measure.

### D-191 — Families before 1.8, and the classpath of old versions

**Status: Accepted (wave U5B, 5 December 2026).** The ranges and the launch. The four agents are
proven: `legacy-1.3-1.5`, `legacy-1.6` and `legacy-1.7` (D-192 to D-194), `legacy-1.0-1.2`
(D-202).

- **Context.** D-158 called every version before 1.8 `no-family`. Mojang's version files of that era
  bring ASM 4.1 as one `org.ow2.asm:asm-all` jar, next to the loader's `org.ow2.asm:asm` 9: Fabric
  Loader refused to start ("duplicate ASM classes found on classpath", 1.5.2).
- **Decision.**
  - `families.ts` names four ranges before 1.8: `legacy-1.0-1.2` (1.0 to 1.2.5), `legacy-1.3-1.5`
    (1.3.1 to 1.5.2), `legacy-1.6` (1.6.1 to 1.6.4) and `legacy-1.7` (1.7.2 to 1.7.10), with their
    options presets. `expectedFamily` returns no family only before the oldest version the catalog
    knows as a family's first. Every version is named by the dates, a weekly snapshot and a
    pre-release included: a pre-release follows its own date, so it is named by its release
    (1.7.10-pre4: `legacy-1.7`; 1.8-pre1: `legacy-1.8`), and so is a weekly snapshot in most periods
    (16w32a: `legacy-1.9-1.12`; 18w43a: `legacy-1.13-1.14`; 20w06a: `fabric-1.15-1.16`;
    `families.test.ts`). The engine review of U5 found 14w02a to 14w19a (released before 1.7.10
    in Mojang's catalog) named `legacy-1.7`; a first fix named the first family whose first version came out after a
    weekly snapshot, and the review of the fixes found that it named the wrong family for every
    snapshot leading to a release inside a family (18w43a: `fabric-1.15-1.16`). It was reverted:
    the catalog does not say which release a weekly snapshot leads to, and the dates are right
    everywhere but in the periods D-158 lists as its limit, where the family is the patched line's
    (14w02a: `legacy-1.7`; 15w31a: `legacy-1.8`), which the test pins.
  - A launch leaves `org.ow2.asm:asm-all` off the classpath when the profile also has
    `org.ow2.asm:asm` (`legacyClasspath.ts`); the install plan is unchanged, and lists without
    `asm-all` (every version from 1.8, and 1.7.10) are returned element for element.
- **Cost if wrong**: a version of those ranges reads `no-agent` instead of `no-family` until its
  jar is built.
- **Reversible**: four ranges and one filter.

### D-192 — `legacy-1.7`: 1.7.2 to 1.7.10

**Status: Accepted (wave U5B, 5 December 2026).** First family before 1.8 (D-191).

- **Context.** 1.7.x has the registry names of 1.8 but not its rendering: no `GlStateManager`, no
  block states or baked models (block and meta, `BlockRenderer.renderAsItem`), no server task queue,
  and no client task queue before 1.7.6 (`Minecraft.executeTask`).
- **Decision.** New Ornithe family ported from `legacy-1.8` (gen2 intermediary, Feather build 2,
  Fabric Loader 0.20.1, `release` 8, Java 8u51), agent 0.1.0, render revision 0, one source folder
  for the nine versions (`src/main`, no variant). The agent runs its client tasks through its own
  queue, drained at the head of each loop of the game (`Hooks.loop`), and its server tasks through a
  mixin on `MinecraftServer.tick`. Calls of 1.8 the game lacks are the agent's own: plain GL11, an
  NBT merge, the entity ids read from `Entities.KEY_TO_ID`. Declared: 1.7.2 to 1.7.10.
- **Proof.** Each version: 804 jobs, 788 rendered, `render check` 788 of 788, a second generation
  identical (table 7.2 of `docs/VERSION_COMPATIBILITY.md`). 1.7.3 to 1.7.10 give the same 788 images
  (their asset changes are `.mcmeta` and shader files). 1.7.2 → 1.7.3: 28 images differ (stairs,
  fences, walls, cactus, beacon, dragon egg, and the block-drawing entities), no texture changed:
  1.7.3's `BlockRenderer` reverses the texture range of two side faces and mirrors it back for
  fences and stairs, a change of the game kept as it is (I-2). 1.7.2 starts only with the `virtual`
  asset layout of D-187 (its languages are read from the index `legacy`).
- **Cost if wrong**: a 1.7.x element drawn wrongly needs an agent release with a render revision.
- **Reversible**: the family; nothing else depends on it.

### D-193 — `legacy-1.6`: 1.6.1, 1.6.2 and 1.6.4

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** 1.6 sits between the two: numeric identifiers only, no framebuffer class, no text
  NBT and no task queues (as 1.5), but resource packs, atlases by identifier that free a still
  sprite's pixels once stitched, the `LivingEntity` base class and a language manager (as 1.7).
  Mojang's manifest has no 1.6.3.
- **Decision.** New Ornithe family started from `legacy-1.3-1.5`, agent 0.1.0, render revision 0,
  one source folder. From `legacy-1.3-1.5`: its own OpenGL 3.0 framebuffer, item data as binary NBT
  in Base64 (`nbt64`), the 1.7.10 names of numeric ids (D-184: the 1.5.2 table plus the blocks 159,
  170 to 173 and the items 417 to 421 that 1.6 adds), its own task queues. From `legacy-1.7`: frozen
  atlases, the compass at rest and the atlas read back for `opaqueSprite`. Gson is the game's
  (2.2.2). The time of day is held by the `doDaylightCycle` rule, which 1.6.1 brings. The leash knot
  (from 1.6.1) is drawn as placed, outside D-197's turn. The entity catalog is `legacy-1.7`'s without
  the command block minecart.
- **Proof.** Each version: 724 jobs, 716 rendered, `render check` 716 of 716, a second generation
  identical. 1.6.2 = 1.6.4 (only `.mcmeta` files change); 1.6.1 → 1.6.4: only the trapped chest
  icon, which 1.6.1's item renderer draws as a plain chest (1.6.2 added its texture). The locked
  chest (block 95) has no sprite and the game draws its missing texture: `missing_texture`, a right
  refusal.
- **Cost if wrong**: as D-192.
- **Reversible**: the family.

### D-194 — `legacy-1.3-1.5`: nine releases from 1.3.1 to 1.5.2

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** 1.3 to 1.5 have no Gson, no framebuffer class, no text NBT and no task queues; their
  Mojang version files start the game through `launchwrapper` with ASM 4.1 (left off the classpath,
  D-191). Before 1.5 the sprites are cells of two fixed atlases (`terrain.png`, `gui/items.png`) and
  the animated ones are drawn by code. Mojang's manifest lists 1.3.1, 1.3.2, 1.4.2, 1.4.4, 1.4.5,
  1.4.6, 1.4.7, 1.5.1 and 1.5.2 (no 1.3, 1.4, 1.4.1, 1.4.3 or 1.5).
- **Decision.** New Ornithe family, agent 0.1.0, render revision 0, the nine versions declared.
  - Source variants `mc130` (1.3.1, 1.3.2), `mc142` (1.4.2), `mc144` (1.4.4, 1.4.5), `mc146`
    (1.4.6, 1.4.7) and `mc150` (1.5.1, 1.5.2), with shared folders `era14` (the 1.4 calls),
    `dyn14` (the dynamic textures of 1.3 and 1.4), `wither` (the boss bar from 1.4.2),
    `since146`/`before146` (enchanted books), `hitbox`/`nohitbox` (the hitbox switch from 1.4.4).
    `mc130` has its own entity catalog: the wither skeleton, the zombie villager and baby zombies
    came in 1.4.2, and their keys would have drawn the plain mob under another name.
  - The jar carries Gson 2.2.4; the canvas is the agent's own OpenGL 3.0 framebuffer, the texture
    binding the game caches restored; item data is binary NBT in Base64 (`nbt64`); elements are named
    by D-184 (157 blocks and 165 items; block 95, the locked chest, `minecraft:lockedchest`); the
    data of a decoration entity carries a position, a motion and a rotation (1.5.2 reads them with
    no default).
  - 1.3 pauses the game when the window loses the focus (no option before 1.4.2): a mixin keeps it
    running. Block 34, the piston head, has no translation key before 1.5: its key is recorded as
    `null`, the text the game's own name code writes. Before 1.5 the `texture` hint names the atlas cell
    (`/terrain.png#<index>`); the resource graph depends on both whole atlases there (D-182).
- **Proof.** Each version rendered completely, `render check` passed, a second generation identical,
  pairs with unchanged files identical (1.3.1 and 1.3.2, 1.4.4 and 1.4.5, 1.4.6 and 1.4.7, 1.5.1 and
  1.5.2). Not rendered: D-196's block views and the item entity; in 1.5.x also the locked chest,
  whose missing texture is the paper of D-190. 1.4.7 → 1.5.1 changes most icons (the stitched
  atlas samples a neighbouring texel at edges, retextures); 1.4.2 → 1.4.4 the sheep (dye colours
  changed in code).
- **Cost if wrong**: as D-192.
- **Reversible**: the family.
- **Amended (wave U5B, 5 December 2026): the three minecarts of 1.3.1 to 1.4.7** (review of the
  fixes). 1.3 and 1.4 register one entity, `Minecart` (numeric id 40), whose saved `Type` chooses
  the cart, as 1.0 to 1.2.5. Both entity catalogs (the main one and `mc130`'s) had no `type`
  dimension: only the rideable cart was drawn, as `minecraft:minecart` in the group "other". They
  now give `minecraft:minecart` the group `vehicle` and D-202's dimension `type`: `rideable`
  `{Type:0}`, `chest` `{Type:1}`, `furnace` `{Type:2}` (catalogs only, no Java).
  - 1.5 registers six minecart types, `MinecartRideable` (42) to `MinecartSpawner` (47), and its own
    loader (`Entities.create`) converts an old `Minecart` of `Type` 0, 1, 2 to `MinecartRideable`,
    `MinecartChest`, `MinecartFurnace`; there the catalog entry matches no registered type and is
    unused. The keys stay each version's own (D-184): `minecraft:minecart#chest` up to 1.4.7,
    `minecraft:minecartchest` from 1.5. A mapping line can join them, with the game's conversion as
    its reason; 1.0 to 1.4.7 share the keys, so `mas find` joins those without one.
  - **Proof.** Nine strict builds, render revision 0. 1.3.1 to 1.4.7 each rendered completely,
    `render check` passed: against the previous sessions 0 changed, 3 added
    (`entity:minecraft:minecart#rideable`, `#chest`, `#furnace`) and 1 removed
    (`entity:minecraft:minecart`); the rideable image is pixel-identical to the old plain one. A
    second run of 1.4.7 gives the same 620 images; 1.5.2 gives the same 635. The three minecarts
    are pixel-identical between 1.2.5 and 1.3.1, and between 1.3.1 and 1.4.7: 1.3's
    `MinecartRenderer` drops the turn about Y that 1.3's `renderAsItem` now makes itself (D-208).

### D-195 — What the agents before 1.8 list

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** Before 1.8 a block has no block states, many blocks get an automatic item that no
  creative tab shows, and the names of enchantments, entity types and dye colours differ from 1.8's.
- **Decision.**
  - **Blocks.** 1.7: a block view for each block without an item (meta 0). 1.0 to 1.6: a block view
    only for a block whose automatic item is not listed, because its name belongs to another item
    (bed, doors, crops, sugar cane, cake, cauldron, brewing stand, flower pot, skull, nether wart:
    the blocks 1.7 lists as item-less); every other automatic item is an inventory item (lava, water, fire, portal,
    signs, redstone wire, repeaters, comparators, stems, piston parts, lit ores), as the game gives
    them. No element is listed twice. The difference with 1.7 is the game's: 1.7 removed most of
    those items.
  - **Items** (1.3 to 1.7). The search tab's list, then the stacks only a tab holds, then one stack
    (meta 0) of every other registered item (before 1.7, unless an earlier item has its name).
    1.0 to 1.2.5 have no tabs: the creative inventory's single list takes the search tab's place
    (D-202).
  - **Assemblies** (doors, beds, double plants, crops) are not listed before 1.8: their predicates
    are 1.8's block states, which these versions spell as meta bits.
  - **Names.** Enchantments by numeric id with 1.8's names; entity types: every registered type whose
    class is not abstract, plus the lightning bolt (1.8's rule); dye colours by 1.8's names
    (`light_blue`: in 1.7 `DyeItem.COLOR_NAMES`, in 1.3 to 1.6 the translation key, in snake case,
    of the dye `15 − wool meta`).
- **Cost if wrong**: an element missing from a collection, or listed under a name later versions
  do not share; an agent release fixes it.
- **Reversible**: the enumerators.

### D-196 — Block views drawn only in a world are `unsupported` before 1.8

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** Before 1.8 the game draws a block outside a world through `renderAsItem`, which only
  knows some render types. Beds, doors, redstone wire, repeaters, comparators, tripwire, piston
  parts, the brewing stand, the cauldron and the flower pot are drawn only by the world's
  tesselator or by a block entity inside a world.
- **Decision.** Those block views fail with `unsupported` and the reason (I-1: no substitute
  drawing): 14 in 1.7 (bed, both doors, redstone wire, both repeaters, both comparators, tripwire,
  piston head and extension, brewing stand, cauldron, flower pot); in 1.0 to 1.6 the block views of
  D-195 that remain (bed, both doors, brewing stand, cauldron, and from 1.4.2 the flower pot). Their
  items, where the version has them, are rendered. A view drawn by the world's tesselator in a
  one-block world would be a new decision.
- **Cost if wrong**: those block views are missing from the collections of 1.0 to 1.7.
- **Reversible**: a new path in the agents.

### D-197 — Hanging decorations before 1.8, rescaled normals before 1.15

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** 1.0 to 1.7 turn a painting (and from 1.4.2 an item frame) by `+yaw`, 1.8 by
  `180 − yaw`: under
  1.8's pose the paintings of 1.7.10 showed their back. The item frame's renderer does not turn
  rescaled normals on, and the canvas's scale shrinks them: its white pass, after a black pass that
  turned them off, was lit darker ("black and white passes are not the same scene").
- **Decision.** Paintings and item frames get the yaw that their version turns as 1.8 turns the
  camera's (`180 + camera yaw`), so that they face the camera as in `legacy-1.8`; the leash knot keeps
  its own. `GL_RESCALE_NORMAL` is on at the start of every entity pass.
- **Cost if wrong**: a decoration drawn from behind; seen at once on a contact sheet.
- **Reversible**: one pose rule.
- **Amended (wave U5B, 5 December 2026): rescaled normals in 1.8 to 1.14.** `legacy-1.8`,
  `legacy-1.9-1.12` and `legacy-1.13-1.14` drew their entity passes without `GL_RESCALE_NORMAL`
  (independent review B). The renderers that do not turn it on themselves (primed TNT, the
  minecarts, the boat, the End crystal, the item frame, the experience orb and, from 1.11, llama
  spit) were lit with normals shrunk by the canvas's scale, darker than 1.7.10 and 1.15 draw them.
  The living, arrow, item and painting renderers rescale for themselves. The Fabric families are not
  concerned: from 1.15 the pose stack leaves normals alone under a uniform positive scale
  (`PoseStack.scale`), and they put the canvas's scale there.
  - **Decision.** `EntityStudio18`, `EntityStudio112` and `EntityStudio114` turn it on at the start
    of every entity pass, as 1.0 to 1.7 do, and keep it on through the game's render call (below).
  - **Proof.** With rescaling on at the start of the pass, exactly the entities whose renderers do
    not rescale changed: 11 in 1.8 to 1.10.2 (44 images under the four cameras of `legacy-1.8`), 12
    in 1.11.2 and 1.12.2 (llama spit), 17 in 1.13 to 1.14.4 (six boat woods). Mean RGB of the
    opaque pixels, before → after, against 1.7.10: primed TNT 42.5 → 60.2 (60.2), minecart 62.0 →
    82.7 (82.7), End crystal 58.7 → 96.0 (96.0), experience orb 34.4 → 99.0 (99.0), boat 38.1 → 51.9
    (51.9), item frame 48.2 → 53.9 (55.0), in 1.8; in 1.12.2 and 1.13.2 the TNT, the minecart, the
    crystal and the orb come within one point of 1.7.10 too (1.14.4: TNT 45.2 → 64.0, minecart 58.4
    → 79.4). Pig, armor stand, falling block and the snowball did not move (1.8 draws the snowball
    as an item model with its own normals: the game's change, not the studio's). A second
    generation of 1.8.9, 1.12.2 and 1.14.4 gives the same images; 14 strict builds.
  - **Held through the game's render call (1.8 to 1.14).** A minecart draws its block first, then
    the cart; the chest's block goes through `ChestRenderer.render`, which turns rescaling off at its
    end (1.14.4 lines 61 and 73; 1.12.2 and 1.13.2 the same), and the cart drawn after it kept the
    canvas-shrunk normals (61.4 against 76.2 in 1.7.10). In 1.8 the spawner minecart's caged mob does
    the same before its cart. `RescaleNormalMixin` cancels the game's
    `GlStateManager.disableRescaleNormal` only while `Hooks.keepRescaleNormal()` is on: the flag is
    set right before `dispatcher.render` and cleared first in the `finally`, so the state stays on
    in OpenGL and in the manager's cache alike, and every other caller gets the game's call. The jar
    check of `legacy-1.13-1.14` accepts the unobfuscated `com.mojang.blaze3d.platform.GlStateManager`
    of 1.14. Only the chest minecart changed in 1.9.4 to 1.14.4 (61.4 → 76.2 in 1.9.4 to 1.13.2,
    57.9 → 72.5 in 1.14.4; 79.2 in 1.15.2), and in 1.8 and 1.8.9 also the spawner minecart (55.6 →
    71.5, as 1.9 to 1.13.2 draw it); hopper, furnace, TNT and command block minecarts did not
    change. A second generation of 1.8.9, 1.12.2 and 1.14.4 gives the same images; 14 strict builds.
  - **Limit.** In 1.5 to 1.7.10 the spawner minecart's cart is darker than the game draws it in a
    world (58.0, against 71.5 in 1.8 and 75.4 in 1.15.2): its mob turns rescaling off with a direct
    GL call before 1.8, and there is no `GlStateManager` to intercept. The rule there stays "on at
    the start of the pass", and a comparison across 1.7.10 → 1.8 shows `spawner_minecart` modified
    by this.
  - **render_revision.** `legacy-1.8` 1 → 2, with the D-167 amendment: revision 1 shipped in
    v1.0.0-beta.1, so the next update of a 1.8 collection renders every element again and compares
    it (the agent stays 0.4.0, D-62). `legacy-1.9-1.12` stays 2 (raised by D-167 in this wave, not
    released) and `legacy-1.13-1.14` stays 0 (new in this wave).

### D-198 — Fixed states before 1.8

**Status: Accepted (wave U5B, 5 December 2026).** Applies D-115 to 1.3.1 to 1.7.10, and since its
amendment to 1.0 to 1.2.5.

- **Decision.**
  - **Falling block** drawn at (0.5, 200, 0.5), as in `legacy-1.9-1.12` (D-167): the game draws it
    at its floored world position, in an unloaded chunk (sky 15, block 0, air around).
  - **Time and weather.** Noon (6000) and clear weather: held by `doDaylightCycle false` from 1.6.1;
    before, the agent sets every server world back to 6000 on each server tick. The studio spot is at
    y 200, so what reads the level's light (falling block, painting tiles, a minecart's block) gets
    sky light 15 at noon in every session.
  - **Animated textures.** 1.5 to 1.7: the atlas does not tick during a session, every animated
    sprite stays on the frame stitched (water, lava, fire, portal, clock at noon); the compass
    needle is set at rest (angle π) after each atlas reload. 1.3 and 1.4: lava, water, their sides,
    fire, portal, compass and clock are drawn by code, the liquids and fire from `Math.random()`.
    When the studio is ready each simulation is a new instance of the game's class run 256 ticks
    with the random source `Random(0)` (the portal on its frame 0), the compass at rest and the clock
    at noon, uploaded as the game does; the texture tick is then off for the session.
  - **Christmas chest** (from 1.4.6) never drawn; **glint** off or frozen; hurt and death timers 0,
    lightning seed 0, primed TNT fuse 79, a fixed network id.
  - **Player held** (1.3 to 1.5): flying, at the floor's height, each time the studio world loads.
    1.4 never finds the surface of a one-layer world and the saved position sank at each load until
    the player fell out of the world (`ready_timeout`). The images use only the player's x and z.
  - Not concerned: the guardian's eye and the banner's wave (from 1.8).
- **Proof.** Two generations of each version identical; versions whose files did not change give the
  same images: 1.7.3 to 1.7.10, 1.6.2 and 1.6.4, and the four pairs of D-194.
- **Cost if wrong**: an image that changes with the session.
- **Reversible**: one mixin or one call each.
- **Amended (wave U5B, 5 December 2026).**
  - **1.0 to 1.2.5** (D-202) hold the same states otherwise: the client ticks the world (no
    integrated server, no game rules), so a mixin on `World.tick` holds the time at noon and spawns
    no mob, the weather is cleared in the world's data and the difficulty is the options' peaceful
    one. Paintings are drawn at the fixed spot too (D-167, amended).
  - **One rule for the textures drawn by code, 1.0 to 1.4.7** (independent review B). 1.0 to 1.2.5
    fix them as 1.3 and 1.4 do: a new instance of the game's class, anaglyph off, run 256 ticks
    with its own random source `Random(0)`, uploaded as the game does; the game's own instances no
    longer tick during a session, except the compass and the clock, which tick on, held at rest and
    at noon. The first jars of `legacy-1.0-1.2` ran 128 ticks with a source seeded by the atlas cell
    and kept the anaglyph flag: lava differed on 260,096 of 262,144 pixels between 1.2.5 and 1.3.1,
    a rule of the agent, not a change of the game. The classes of water, flowing water, lava,
    flowing lava, fire and the portal are the same bytecode from 1.2.1 to 1.4.7, and 1.2.5 and 1.3.1
    now give the same pixels for them. 1.0 and 1.1 divide the fire by `1.06F` where 1.2 divides by
    `1.0600001F`: their fixed fire is still the same pixels as 1.2.1's. A dynamic texture the agent
    does not know now fails the studio (`studio_failed`, with the class and the atlas cell), as in
    1.3 and 1.4; it used to be skipped and keep the frame it had reached (proof: a jar made not to
    know the fire, `studio_failed` 0.16 s after the studio request).
  - **Code-driven before 1.5** (independent review of U5). The atlases alone cannot tell when such a
    cell changes: from 1.0 to 1.4.7 an icon or block view that shows one (water, lava and their
    flowing forms, fire, the portal, the compass, the clock: 8 per version, all icons) carries
    `renderHints.animated: true` and `codeDriven: true`, read from the game's own list of those
    textures. Images unchanged. From 1.5 water, lava, fire and the portal are animation files the
    resource graph follows (D-182); the compass and the clock were already code-driven (`special`).

### D-199 — The item slots' state in 1.0 to 1.7

**Status: Accepted (wave U5B, 5 December 2026).** Amends D-189.

- **Context.** The icon scene did not set blending: the black pass of a frame took the state the
  game's HUD left and its white twin did not, so a translucent texel got an alpha neither the
  texture's nor the GUI's (1.5.2 water 216 to 237, 1.4.7 water opaque, 1.5.2 ice 160 to 254 for a
  texture of alpha 159). Every inventory screen and the hotbar of 1.3 to 1.5 draw items with
  blending off and the alpha test at "greater than 0.1".
- **Decision.** `legacy-1.3-1.5` sets that state for every icon: blending off, alpha test 0.1
  (`SLOT_ALPHA_TEST`). A texel of alpha 26 or more is drawn opaque, as the game's slots draw it.
- **Consequence.** Ice, the portal and tripwire are drawn opaque, and 70 enchanted books gain one
  alpha level; water, flowing water and 1.5's End portal fill their slot opaque, which the
  `opaqueSprite` hint then covers (D-189, amended).
- **render_revision**: 0, the family had no collection.
- **Cost if wrong**: icons of 1.3 to 1.5 more opaque than a slot draws them.
- **Reversible**: one scene state.
- **Amended (wave U5B, 5 December 2026): 1.6 and 1.7.** Read in the decompiled 1.6.1, 1.6.4, 1.7.2
  and 1.7.10:
  - `legacy-1.6` sets the same state: 1.6's `renderGuiItem` sets no blending, and its screens and
    hotbar draw items with blending off and the alpha test at 0.1, as 1.5.2. In each of 1.6.1,
    1.6.2 and 1.6.4, 77 icons change: water, flowing water and the End portal fill their slot
    opaque (and are now hinted, D-189), ice and the portal are opaque apart from their edges,
    tripwire is drawn opaque, and one texel of the name tag (alpha 249) and of each of the 72
    enchanted books (alpha 254) becomes opaque.
  - `legacy-1.7` sets the alpha test at 0.1; 1.7's `renderGuiItem` then turns blending on itself
    for flat icons, so only alpha 255 is opaque and the hint test stays at 255. In 1.7.3 to 1.7.10,
    79 icons change: texels of alpha 1 to 25 are now rejected (a double plant, a fish, the name tag,
    the 76 enchanted books). 1.7.2 also changes the cactus: its block icons keep the slots' alpha
    test (1.7.3 sets one per render layer).
  - No entity and no block view changed; render_revision stays 0 in both (no collection yet).
- **Amended (wave U5B, 5 December 2026): 1.0 to 1.2.5** (independent review B). Read in the
  decompiled 1.2.5 and the bytecode of 1.0 and 1.1: the inventory screens draw items after
  `fillGradient`, which ends with blending off and the alpha test on; the hotbar turns blending off
  before its slots; the alpha function is "greater than 0.1" (`Minecraft.init`, restored by
  `GameRenderer`); `renderGuiItem` sets neither, as in 1.3 to 1.5. `legacy-1.0-1.2` now sets the same
  state for every icon (`SLOT_ALPHA_TEST`). In each of the seven versions 7 icons change: water and
  flowing water fill their slot opaque (and are now hinted, D-189), ice and the portal are opaque
  apart from their edges, and lava, flowing lava and fire take the frame of D-198's one rule. No
  entity and no block view changed; render_revision stays 0 (no collection). At the 1.2.5 → 1.3.1
  boundary water, lava, their flowing forms and fire are now the same pixels, and ice and the
  portal the same alpha; what still differs in the cube icons is the game's (D-208).

### D-200 — `fabric-26`: chest icons by date and the level's light

**Status: Accepted (wave U5B, 5 December 2026).** Extends D-166 and D-168 to 26.x.

- **Context.** The chest and trapped chest item definitions of 26.x read `minecraft:local_time`
  (D-168), and the falling block and the paintings of 26.x read the studio world's light (D-166)
  through `LightCoordsUtil.getLightCoords`, which replaced `LevelRenderer.getLightColor`.
- **Decision.** `LocalTimeMixin` on `LocalTime.update()` (the same code in the 13 declared
  versions) formats 2000-07-01T12:00:00Z while the agent is active. `LevelLightMixin` makes the
  four-argument `getLightCoords` return full light while the current thread draws a studio image
  (`AgentHooks.studioDrawing()`, set around the falling block's drawing and the painting's render
  state; the game's section compiler threads never see it). One source for every variant.
- **render_revision**: stays 2. Complete generations of 26.3 and 26.4-rc-1 with both mixins give the
  images of the jars before them (2,913 and 2,951, none changed): the date matters only from 24 to
  26 December (a jar with its clock forced to 25 December drew the Christmas chest without the mixin,
  the ordinary chest with it), and 26.x draws the studio's sky light 15, block light 0 as it draws
  full light (a jar forcing sky 0 changed exactly the falling block and the 51 paintings). Revision
  2 has not been released.
- **Cost if wrong**: a revision-2 library made by a development build from 24 to 26 December 2026
  would keep Christmas chest icons.
- **Reversible**: two mixins.

### D-201 — Ornithe's id of Mojang 1.0

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** Ornithe calls Mojang's 1.0 "1.0.0". Its meta server also answers for "1.0", with a
  profile that lists no `calamus-intermediary-gen2` (the game could not load an agent); its "1.0.0"
  profile lists it and inherits from `1.0.0-vanilla`. Mojang's `1.0.json` and Ornithe's
  `1.0.0.json` name the same client jar (SHA-1 `b679fea2…`, 2,362,837 bytes, checked on 5 December
  2026).
- **Decision.** `ORNITHE_IDS` in `loaderInstaller.ts` (1.0 → 1.0.0): the Ornithe profile URL uses
  Ornithe's id, and the parent `1.0.0-vanilla` is read as Mojang's 1.0, the version the store holds.
  From 1.1 the ids are the same; Fabric is not concerned
  (`packages/core/test/minecraft/ornitheIds.test.ts`). The `legacy-1.0-1.2` agent is built against
  Ornithe's 1.0.0 and reports Mojang's 1.0 in its `hello` (D-202): 1.0 installs, launches and
  renders with it.
- **Cost if wrong**: 1.0 cannot be launched with an agent.
- **Reversible**: one table.

### D-202 — `legacy-1.0-1.2`: 1.0 to 1.2.5

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** Before 1.3 there is no integrated server (the client ticks its world), no creative
  tab and no game rule; superflat worlds, spawn eggs and the language list came with 1.1. The
  animated textures are drawn by code from `Math.random()`. Ornithe names Mojang's 1.0 `1.0.0`
  (D-201). Mojang lists 1.0, 1.1, 1.2.1, 1.2.2, 1.2.3, 1.2.4 and 1.2.5.
- **Decision.** New Ornithe family started from `legacy-1.3-1.5` (1.5.2), agent 0.1.0, render
  revision 0, the seven versions declared.
  - Source variants: the class `Era` in `mc110` (1.1 to 1.2.5: superflat studio world, languages,
    spawn eggs, a head turned apart from the body, items drawn in two passes) and `mc100` (1.0:
    default terrain, seed 0, no structures, American English only). As in 1.3 to 1.5: Gson 2.2.4 in
    the jar, the agent's own OpenGL 3.0 framebuffer, item data in `nbt64`, the names of D-184
    (item 264 is the diamond, under the key `item.emerald` until 1.2.5). The blocks the game never
    names (piston head 34, moving piston 36, silverfish stone 97, End portal 119) are recorded
    `"null"`, what each version's own `getTranslationKey()` returns (the bare field, the same bytecode
    as 1.3 and 1.4, which record the same), not 1.5's `tile.null` (I-2); their untranslated name is
    `null.name`.
  - The studio world is opened as the game's own world screens open one: a creative interaction
    manager, `startGame`, then the screen closed. A mixin on `World.tick` spawns no mob and holds
    the time; the difficulty is the options' peaceful one, a client option before 1.3 (D-198,
    amended). In a session the game no longer opens its pause menu when the window loses the focus.
  - Items: the creative inventory's list (built by the game's code and read, never shown, no
    achievement), then one stack of every other item; block views as in 1.3 to 1.6 (D-195). Entity
    ids are read from `TYPE_TO_ID` (`KEY_TO_ID` came with 1.2); the three minecarts are one entity
    type with a `type` variant, as in 1.3.1 to 1.4.7 (D-194, amended).
  - Hints: the atlas cell, `terrain.png#<index>` or `items.png#<index>` (for information, D-182);
    `opaqueSprite` when every texel of the cell, as the game uploaded it, passes the slots' alpha
    test (D-189); `animated` for the cells drawn by code (D-198, amended). Icons in the slots' state
    of 1.3 (D-199, amended). Paintings at the fixed spot (D-167, amended). The report is made before
    the studio is marked ready (D-203).
- **Proof.** Each version rendered completely twice with the same images, `render check` passed:
  1.0 386 of 392 jobs, 1.1 406 of 412, 1.2.1 to 1.2.3 422 of 428, 1.2.4 and 1.2.5 427 of 433. Not
  rendered: five block views drawn only in a world (bed, both doors, brewing stand, cauldron; D-196)
  and the item entity. 1.2.1 = 1.2.2 = 1.2.3 and 1.2.4 = 1.2.5 pixel for pixel. 1.2.3 → 1.2.4: 16
  changed, 7 added, 2 removed (wool, slabs, planks and sandstone typed by meta); 1.1 → 1.2.1: 5
  changed, 16 added (jungle, redstone lamp, ocelot, iron golem…); 1.0 → 1.1: 20 spawn eggs added
  and 51 lit models 1 to 3 levels apart, from 1.1's own renderer code (the same in two studio
  worlds).
- **Fixed after review** (independent review B, same day). The icon scene first set the GUI
  lighting but not the slots' blending and alpha test: 1.2.5's water came out at alpha 208 to 222
  and its ice translucent, where 1.3.1's are opaque. The slots of 1.0 to 1.2.5 draw in 1.3's state,
  which the agent now sets (D-199, amended); the textures drawn by code follow the rule of 1.3 and
  1.4 (D-198, amended). 7 icons changed in each version and nothing else; the counts above and the
  version-to-version comparisons are unchanged, and a second generation of 1.2.5 gives the same
  427 images.
- **Cost if wrong**: as D-192.
- **Reversible**: the family.

### D-203 — The studio's report is made before `ready`

**Status: Accepted (wave U5B, 5 December 2026).** Every adapter.

- **Context.** In the studio's last step each adapter marked its phase done, then built the `ready`
  report (registries, languages, world). The failure path ignores a phase that is done: an exception
  while the report was built reached no one, and the engine waited `readyMs` (120 s) and reported
  `ready_timeout` instead of the error. Seen on 1.1, whose report read an entity table 1.1 does not
  have.
- **Decision.** The report is built first, then the phase is marked done and `ready` sent: a failure
  while building it is a fatal `studio_failed` that carries the exception's text, at once. In the 14
  adapters (`StudioDriver` of the seven Fabric families, `LegacyBridge` of the seven Ornithe ones).
  `report()` reads only registries, languages and the world's name, so nothing else moves.
- **Proof.** A throwaway 26.3 jar whose report throws: `studio_failed` 3.1 s after the studio began,
  against `ready_timeout` after 120 s with the old order and the same throw; on 1.7.10, the session
  failed with `studio_failed` 3.6 s after it started. Smokes of the reference and the oldest version
  of each family give the registries of their last evidence; a complete generation of 26.3 gives the
  old jar's images (2,913 of 2,913 in the same environment). No render revision changes.
- **Cost if wrong**: none found.
- **Reversible**: three lines per adapter.
- **Amended (wave U5B, 5 December 2026): `MasAgent`.** The limit first written here is removed
  (independent review B). `MasAgent` (`agents/common`) only logged a `ready` it could not encode
  ("message not sent") and had already answered the studio, so the engine waited `readyMs`. Its
  `ready` path now builds the body in a `try` and gets the encoding error back from `sendRe`
  (which still logs it): a body that cannot be built or encoded (an empty language list, say) ends
  the session with a fatal `studio_failed` and the reason. Every other message keeps its
  behaviour. Proof: a throwaway 1.8.9 jar whose report has no language ended in `ready_timeout`
  after 120 s (2 min 9 s for the smoke) before, and in `studio_failed` 1.7 s after the studio began,
  with the reason, after. Smokes of 1.8.9, 1.12.2 and 1.14.4 reach `ready` as before.

### D-204 — The render revision written twice is checked

**Status: Accepted (wave U5B, 5 December 2026).** Completes D-56.

- **Context.** The Ornithe adapters write their render revision twice: `render_revision` in
  `gradle.properties` (the descriptor, `agents.json`, what a collection announces) and
  `RENDER_REVISION` in `LegacyBridge`, which the `hello` reports. `legacy-1.9-1.12` went to revision 2
  in `gradle.properties` (D-167) while its Java still said 1. A collection refuses a session whose
  agent differs from the one announced (`agent-mismatch`, `workflows/preview.ts`): every collection of
  1.9.4 to 1.12.2 would have failed in the application.
- **Decision.** `LegacyBridge.RENDER_REVISION` of `legacy-1.9-1.12` is 2.
  `scripts/test/adapterRevisions.test.ts` (in `npm test`) reads each adapter's `render_revision` and
  checks every `RENDER_REVISION = <n>;` of its Java sources against it, for the 14 adapters (the
  Fabric adapters write none).
- **Proof.** The test fails with the Java value set back to 1 and passes with 2. Images unchanged:
  1.12.2 gives 1,224 identical images, 1.9.4 1,082, against the jars before.
- **Cost if wrong**: the test finds the constant only in the form `RENDER_REVISION = <n>;`, with or
  without a long suffix (`2L`, checked by the test itself since the documentation review of U5B).
- **Reversible**: one constant and one test.

### D-205 — Primed TNT drawn plain in every Fabric family: fuse 75

**Status: Accepted (wave U5B, 5 December 2026).** Applies D-115's rule (one fixed state, the same in
every version) to primed TNT from 1.15. The value is the agent's choice, reversible.

- **Context.** A primed TNT created by its type has a fuse of 80 in every version from 1.15. The
  Fabric families left it, and every one of their renderers draws 80 under the white flash: 1.15 to
  1.21.1 flash when `fuse / 5 % 2 == 0` on the int fuse and swell when `fuse − partialTick + 1 < 10`;
  from 1.21.2 the render state takes `f = fuse − partialTick + 1` (81 at partial tick 0) and flashes
  when `(int) f / 5 % 2 == 0` (1.21.2 to 1.21.11) or `(int) (f / 5) % 2 == 0` (`isLit`, 26.x). The
  image came out washed white (mean RGB 218.7, 203.4, 202.6 against 117.4, 55.8, 52.5 for the plain
  block), unlike the legacy families' plain block (fuse 79, D-198; independent review A).
- **Decision.** `EntityScene.create` sets the fuse with the game's own public `PrimedTnt.setFuse` to
  75 in the seven Fabric families. 75 / 5 = 15, odd: no flash; for every partial tick in [0, 1], `f`
  is in [75, 76], cast to 75 or 76, / 5 = 15: no flash; ≥ 10: no swell. 79, the legacy value, is plain
  before 1.21.2 but gives `f` = 80 at partial tick 0 from 1.21.2: flashed. 75 is one value for every
  Fabric family. The TNT minecart is another class (its own fuse, −1 when not primed, drawn plain)
  and is not touched.
- **Proof.** 51 strict builds. Complete generations of 24 versions (1.15.1, 1.15.2, 1.16.1, 1.16.5,
  1.17.1, 1.18.1, 1.18.2, 1.19.2, 1.19.3, 1.19.4, 1.20.1, 1.20.4, 1.20.6, 1.21.1, 1.21.2, 1.21.4,
  1.21.5, 1.21.8, 1.21.10, 1.21.11, 26.2, 26.3, 26.4-snapshot-5, 26.4-rc-1), `render check` passed:
  against each version's previous session only `entity:tnt` changed, apart from D-207's additions
  and differences older than this change (revision 3 of `fabric-1.19.3-1.20.4`, D-163's guardians,
  D-11's sheep pixel). A second run of 1.16.5, 1.19.2, 1.20.1, 1.21.1, 1.21.4, 1.21.11 and 26.3
  gives the same images. 26.2 had no earlier complete session to compare with.
- **render_revision**: none moves. Every Fabric family's revision has already moved since
  v1.0.0-beta.1 (`fabric-1.15-1.16` 0 → 1, `fabric-1.19.3-1.20.4` 1 → 3, `fabric-1.21.5-1.21.11` and
  `fabric-26` 1 → 2) or is new in this wave.
- **Cost if wrong**: none for fidelity: the game draws this state for a TNT 75 ticks from exploding.
- **Reversible**: one constant per family.

### D-206 — The armor stand at rest in every family

**Status: Accepted (wave U5B, 5 December 2026).** Extends the neutral state of D-180.

- **Context.** From 1.9 the armor stand's renderer turns it by `sin(f / 1.5 · π) · 3°` while
  `f = game time − last hit + partialTick < 5`. A new stand's last hit is 0, so its image followed the
  studio world's clock: tilted (up to 2.6°) while the world is younger than 5 ticks. Only
  `fabric-1.21.2-1.21.4` pinned it (independent reviews A and B). 1.8 and 1.8.9 have no wobble:
  their renderer turns by the body yaw only, and the private `lastDamageTime` serves the two-hit
  break.
- **Decision.** The game's own public field, set before the renderer reads it:
  - `legacy-1.9-1.12`, `legacy-1.13-1.14`: `lastDamageTime` = world time − 5, before the draw
    (`f` = 6 with the studio's tick delta of 1);
  - `fabric-1.15-1.16`, `fabric-1.17-1.19.2`, `fabric-1.19.3-1.20.4`: `lastHit` = level time − 5,
    in `EntityScene.draw` right before the renderer (`f` = 5 at partial tick 0);
  - `fabric-1.20.5-1.21.1`: `lastHit` = −5 at creation (`f` = game time + 5 + partialTick ≥ 5 at
    every game time, also if a time packet sets the client's clock back);
  - from 1.21.2 (`fabric-1.21.2-1.21.4`, `fabric-1.21.5-1.21.11`, `fabric-26`): the render state's
    `wiggle` = 5;
  - `legacy-1.8`: nothing to pin.
- **Proof.** No image changed: the armor stand is pixel-identical to the previous sessions in every
  complete generation of D-205 and of D-197's amendment, whose studio worlds were already older than
  5 ticks at the first portrait. The pin removes the dependency on the world's clock.
- **render_revision**: none (no image changed).
- **Cost if wrong**: none found.
- **Reversible**: one line per family.
- **Amended (wave U5B, 5 December 2026): the base plate in 1.8 to 1.14** (review of the fixes).
  `ArmorStandModel` reads the entity's yaw in one place only: it turns the base plate by
  `-entity.yaw` (javap of the 14 declared jars; the renderer turns the body by `180 − bodyYaw`).
  The legacy agents gave every portrait entity the camera's yaw, so the plate turned 30° against
  the body, unlike the Fabric agents (yaw 180, the view turned by the matrix). `pose()` of
  `EntityStudio18`, `EntityStudio112` and `EntityStudio114` now sets the armor stand's `yaw` and
  `lastYaw` to `ARMOR_STAND_PLATE_YAW` = 180; body and head keep the camera's yaw.
  - **Proof.** 14 strict builds. Only the armor stand changed: in 1.8 and 1.8.9 under the default,
    front and side cameras (the back camera's yaw is already 180), once in 1.9.4, 1.10.2, 1.11.2,
    1.12.2, 1.13, 1.13.2 and 1.14.4; a second run of 1.8.9, 1.12.2 and 1.14.4 gives the same
    images. Against 1.15.2 and 1.16.5 the plate spans x 135–376, against 136–375 (166–345 before);
    the silhouettes differ by 2,054 px in 1.12.2 and 1.14.4 (5,233 before; 1.9.4 and 1.13.2 the
    same) and by 1,068 px in 1.8.9 (4,644 before).
  - **Limit.** The rest is not the armor stand's. Across 1.14.4 → 1.15 every tall mob is drawn
    about 2 px higher and 0.7 % larger by the legacy families than by the Fabric ones (the
    inventory-screen transform against the pose stack; zombie 796 px, skeleton 2,558 px), and the
    colours of every entity differ on about 45,000 px because 1.15 rewrote entity drawing and
    lighting (pig mean 105.6 → 119.1): the game's change.
  - **render_revision**: none moves (as D-197's amendment: `legacy-1.8` already went 1 → 2 in this
    wave; `legacy-1.9-1.12` and `legacy-1.13-1.14` are not released at their revisions).

### D-207 — Display entities: the render state built by the game's own tick

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** From 1.20 `DisplayRenderer` draws only from `Display.renderState` (and its text,
  block or item part), which the client branch of `Display.tick()` builds when the protected flag
  `updateRenderState` is set; only the arrival of synced data sets it. A portrait entity is created
  by its type, never ticked and never sent data: `text_display`, `block_display` and `item_display`
  answered `empty_render` from 1.20 because of the agent (I-8), while 1.19.4, whose renderer reads
  the entity's data, drew the text's grey background (independent review A).
- **Decision.** At creation the agent sets `updateRenderState` through an accessor mixin
  (`DisplayAccessor`) and runs the game's own `Display.tick()` once, before anything is drawn or
  extracted. The tick builds the state from the entity's own default data
  (`createFreshRenderState`, `updateRenderSubState`) and does nothing else for an entity without a
  vehicle, an interpolation target or a step (read per era, javap of every declared version; it never
  calls `Entity.tick`). In `fabric-1.19.3-1.20.4` the accessor is held by the variants `mc1200` and
  `mc1203` only, added at build time to the mixins list, which `verifyJar` checks against the jar's
  mixin classes; 1.19.3 has no display entity and 1.19.4 needs none. From 1.20 a state still missing
  after the tick refuses the portrait, `unsupported` with that reason, never drawn empty (1.20 to
  1.20.4 since the amendment below).
- **Consequences.** `text_display` renders from 1.20 to 1.21.1, pixel-identical to 1.19.4's: 1.20 to
  1.20.2 render 2,345 of 2,361 jobs, 1.20.3 and 1.20.4 2,434 of 2,450, 1.20.5 and 1.20.6 2,461 of
  2,477, 1.21 and 1.21.1 2,540 of 2,557. From 1.21.2 the game's own geometry gives an empty text a
  background `lines × lineHeight − 1` high (javap of the 23 declared versions from 1.21.2 to
  26.4-rc-1): zero lines, zero area, nothing drawn, so `empty_render` is the game's answer there.
  `block_display` (air) and `item_display` (empty stack) draw nothing in every version. In a vanilla
  world the server sends a display's data only when some value is not the default, so a display
  summoned with all-default data has no render state there either; the portrait shows what the
  renderer draws for the entity's default data once its state exists, as 1.19.4 does.
- **render_revision**: none moves (as D-205).
- **Cost if wrong**: a tick with a side effect on the portrait; none found in any era.
- **Reversible**: one accessor and one call per family.
- **Amended (wave U5B, 5 December 2026): the guard in 1.20 to 1.20.4** (review of the fixes). Only
  `fabric-1.20.5-1.21.1` and later refused a missing state (`EntityScene.buildDisplayState`).
  `fabric-1.19.3-1.20.4` now does the same in `GameCalls.buildRenderState(Entity, String typeId)`:
  in `mc1200` and `mc1203`, after the game's `Display.tick()`, a null `Display.renderState()` (public
  in 1.20 to 1.20.4) is `unsupported`; the text, block and item parts are built in the same tick
  branch. `mc1193` and `mc1194` take the new parameter and do nothing. Proof: 7 strict builds; a
  complete generation of 1.20.1 (`render-20261205-044142-4c7f`, 2,345 of 2,361 jobs) and of 1.20.4
  (`render-20261205-044516-8b9b`, 2,434 of 2,450) gives images identical to the sessions before the
  guard (`render-20261205-031614-4b19`, `render-20261205-031225-a628`): the guard never fires there,
  `text_display` renders and `block_display` and `item_display` stay `empty_render`.

### D-208 — The cube icons of 1.3 are turned by the game

**Status: Accepted (wave U5B, 5 December 2026).**

- **Context.** From 1.2.5 to 1.3.1 nearly every cube icon changes (stone: 81,748 of 262,144 pixels;
  the comparison gives 296 identical, 123 changed, 75 added, 8 removed), with the same textures, the
  same GUI lighting and the same slots' state on both sides (D-199, amended). 1.3's
  `BlockRenderer.renderAsItem` turns a cube (render types 0, 16, 26, 31) and the chest (type 22) by
  `glRotatef(90, 0, 1, 0)` before drawing it; 1.0 to 1.2.5 do not, and `renderGuiItem` turns it −90°
  in both. So 1.0 to 1.2.5 show a cube's south face on the left and its east face on the right, 1.3
  and later its west face on the left and its south face on the right, the top turned by 90°: the
  furnace's front moves from the left face to the right. Some greys of the left face are one level
  darker from 1.3: the west normal is the signed byte −127, which the GL converts slightly short of
  1 and `GL_RESCALE_NORMAL` does not restore.
- **Decision.** Kept: each family draws with its own game's `renderGuiItem` and `renderAsItem` (I-1,
  I-2). A comparison across 1.2.5 → 1.3.1 shows these icons as changed, which they are in the game.
- **Proof.** `Lighting.turnOnGui` and `turnOn` are the same bytecode in 1.0, 1.2.5 and 1.3.1, and
  both agents call them as the inventory screen does; the 90° turn is in the `renderAsItem` of
  1.3.1, 1.3.2, 1.4.7 and 1.5.2 and not in those of 1.0, 1.1, 1.2.1 and 1.2.5 (javap); the face
  lighting computed from the game's transforms gives 1.2.5's stone levels exactly, and the right
  face is pixel-identical in both versions.
- **Cost if wrong**: none for the images, which are the game's; a reader may take the change for an
  agent defect.
- **Reversible**: nothing to reverse.

### D-209 — The libraries the agents carry are in the installer's notices

**Status: Accepted (wave U5, 5 December 2026).**

- **Context.** Minecraft 1.0 to 1.5.2 have no Gson, so the agents of `legacy-1.0-1.2` and
  `legacy-1.3-1.5` carry Gson 2.2.4 (D-23, amended; D-194, D-202): sixteen jars of the installer hold
  its 153 classes. Gson is under Apache-2.0, which asks that a copy of the licence go with the code;
  its jar ships no licence file, and `THIRD_PARTY_NOTICES.txt` listed only the npm packages of the
  window. Found while measuring the U5 installer.
- **Decision.** `scripts/release/generateNotices.mjs` declares the libraries an agent jar carries
  (`AGENT_BUNDLED`: coordinates, licence, copyright line, licence file, the families that carry it)
  and writes each into the notices with its full licence text, kept in
  `scripts/release/licenses/Apache-2.0.txt`, and the agents that carry it ("Bundled in the capture
  agents of legacy-1.0-1.2, legacy-1.3-1.5"). `scripts/test/agentNotices.test.ts` reads every
  `bundled(...)` call of the adapters' build scripts (our own `agents/common` aside; each must name
  its coordinates, and `agents/common` must keep no run-time dependency) and fails when the list and
  the builds disagree, on a library or on the families; when the agents are built, it also reads
  every jar of `agents/dist/agents.json` and fails on any class outside `io/github/kyoonit/` and the
  packages of the libraries declared for that family (`packages`).
- **Proof.** The test failed first (2 of 3), then passed; the jar check, added after the final
  review, failed on the 153 Gson classes of the 1.0 agent until `packages` was declared. The notices
  written by the generator hold `com.google.code.gson:gson 2.2.4`, `License: Apache-2.0`, the
  copyright line and the licence text. Every class of the 93 built agent jars outside
  `io/github/kyoonit/` is under `com/google/gson/` (2,448 classes, 16 jars).
- **Cost if wrong**: a library carried without its licence text in the installer.
- **Reversible**: yes.

### D-210 — A collection's environment: resource packs kept by SHA-256 (collection.json 1.1)

**Status: Accepted (wave U6A, 5 December 2026).** The "collection environment" of section 4 of
`docs/MAJOR_UPDATE_PLAN.md`; extends D-153.

- **Context.** `profile.resourcePacks` was reserved in `collection.json` 1.0 and always empty (A.5).
  The engine rendered with the client jar alone. A pack is a file the user brings: untrusted input,
  never part of a library, never in Git (I-4).
- **Decision.**
  - **Profile.** `profile.resourcePacks` is the list of `{ sha256, name, allowIncompatible }`
    (`ResourcePackRefSchema`), top first: the first wins, as in the game's pack screen. At most 32
    (`MAX_RESOURCE_PACKS`), no pack twice. `collectionFormatVersion` writes 1.1 when the profile has
    packs or `sizes`, 1.0 otherwise: a collection without packs keeps its bytes, and one whose packs
    are all removed goes back to 1.0, byte for byte (tested). The name is the one the pack had when
    it was chosen; a pack already in the list keeps it.
  - **Store.** Each imported pack is one ZIP `<data>/environments/packs/<sha256>.zip` and its record
    `<sha256>.json` (`mas.resource-pack` 1.0: `sha256`, `name`, `origin` `zip` or `folder`,
    `importedAt`, `bytes`, `files`, the `metadata` read from `pack.mcmeta`, D-212). Its identity is the
    SHA-256 of the kept ZIP. The same pack imported again writes nothing (`alreadyPresent`) when its
    kept ZIP still has that SHA-256 (hashed again); a kept ZIP damaged since, even without a change of
    size, is replaced by the copy the new import has just checked, and its record written again: a
    repair of the pack's own bytes, which is what "import it again" asks (independent review of the
    wave). Nothing is ever deleted from the store (I-5); the store is outside every library.
  - **ZIP import** (`environments/packStore.ts`). Copied byte for byte under a temporary name in the
    store, hashed on the way; the copy is what is checked, so nothing changes between the check and
    the keeping: names, links, encryption and duplicates (`platform/archive.ts` `openArchive`), at
    most 100,000 entries, every entry decompressed once and counted on its real bytes (256 MiB per
    file, 4 GiB in all and for the ZIP), `pack.mcmeta` at the root and readable (at most 1 MiB,
    `invalid-pack-mcmeta` above, as for a folder). Then renamed `<sha256>.zip` and the record written
    atomically.
  - **Folder import.** Walked with `lstat`, nothing followed: a link, a junction or a special file
    (`link`) and a Windows device name (`device-name`) refuse it before any file is opened; at most
    65,534 files (one ZIP without ZIP64), 256 MiB per file, 4 GiB in all; each file opened once and
    checked to be the one walked (same device and file number). Zipped in path order with
    `platform/zipWriter.ts` (moved from `export/`, unchanged: D-94), dated 2000-01-01 00:00, PNG
    stored, the rest deflated: the same folder gives the same ZIP, hence the same pack.
  - **Refusals** (`PackImportError.code`, 15): `not-found`, `not-a-zip`, `not-a-folder`,
    `unreadable`, `unsafe-entry`, `encrypted`, `link`, `device-name`, `too-many-entries`,
    `too-large`, `corrupt`, `nested-folder`, `no-pack-mcmeta`, `invalid-pack-mcmeta`, `cancelled`. A
    refused or cancelled import removes its temporary file and leaves the store as it was.
- **Consequences.** A vanilla collection is unchanged. An application older than U6A refuses a
  collection that has packs (its schema allows an empty list only): an explicit error, nothing
  written, as D-182 for the `textures` epoch. The window imports from the Environment screen
  (`packs.import`, operation `pack-import`, stage `importing`); the command line has `mas packs`.
- **Limits.** A pack.mcmeta is read as strict JSON (the game's reader accepts comments). A process
  cut during an import leaves `.import-<hex>.tmp` in the store, never listed and never cleaned
  automatically (I-5). The CRC-32 of the entries is not checked (sizes are, on the real bytes). A
  folder zipped again after an update of zlib may give other bytes, hence a new pack. Two imports of
  the same pack at once: the last record wins (same content). A folder whose sub-folder cannot be
  listed (access refused, a path too long) is refused with the system's error, not with the code
  `unreadable` the window explains (independent review, not reproduced on Windows).
- **Reversible**: a collection's list can be emptied at any time (D-216); the store keeps the packs.

### D-211 — The sources of an image: index.json 1.1 and resource-graph.json 1.1

**Status: Accepted (wave U6A, 5 December 2026).** Contract minor 1.1 of the index (I-10).

- **Context.** With packs, an image is drawn from files of several sources. The plan asks for the
  winning source of each image in the index (optional `source`, format 1.1) and for a vanilla
  collection's files to stay exactly as they are.
- **Decision.**
  - **Sources** (`AssetSource`: `id`, `kind`, `name`, `sha256`): the packs of the environment, top
    first, then the game last; at most `MAX_ASSET_SOURCES` (1,024), far above one environment, since
    an index also lists older packs that kept images still name. Ids: `minecraft` for the client jar (`name` `Minecraft <version>`,
    `sha256` null), `pack-` and the first 12 hexadecimal digits of the pack's SHA-256
    (`packSourceId`). Kinds `game` and `resource-pack`, an open list (wave U6B adds `mod`).
  - **index.json 1.1.** `sources` after `render`, and in each record `source`, after `entity`: among
    the files the image depends on (the resource graph), the source whose file wins for each, and of
    those the one of highest priority; `null` when the graph names no file (entity portraits, what
    the game draws by code alone), even though a pack may change it. An element verified for the
    target version takes the source the staged graph gives; an element whose image is kept as it was
    (failed, rejected, pending, removed, outside a regeneration) keeps its `source`, and one coming
    from an index 1.0 gets `minecraft` when the previous graph names files for it, else null. The
    index's `sources` are the staged graph's, then any other source a kept record still names (in
    the order of the previous index), the game last. `assetIndexFormatVersion`: 1.1 with `sources`,
    1.0 without, so `FILE_FORMATS.assetIndex` is the latest version, not the one every index is
    written with.
  - **Removing every pack.** The graph goes back to 1.0 at once (it describes the new environment).
    The index goes back to 1.0, without any `source`, only when no record still names a pack;
    otherwise it stays 1.1 with those packs listed before the game, until their images are rendered
    again (a render that failed keeps its pack's image).
  - **resource-graph.json 1.1** (internal, A.6): `sources` and `providers`, given together: for each
    path of `resources` that a pack holds, every source holding it and not hidden from above, top
    first, the game included when its jar holds it; the first is the one whose bytes `resources`
    hashes. A path only the game holds is left out. Keys in the order `format`, `formatVersion`,
    `minecraftVersion`, `epoch`, `resources`, `entries`, `sources`, `providers`. The integration
    keeps the staged graph's providers of the paths it keeps, never those of an earlier graph.
  - **Exports.** An exported `index.json` is 1.1 with `sources` and `source` exactly when the
    library's index is; a partial export lists the sources whole (they are the environment).
- **Proof.** Tests of the preview and integration (`environmentPreview.test.ts`, `indexSources.test.ts`,
  `exportSources.test.ts`): a vanilla generation and integration write `fingerprints.json`,
  `resource-graph.json` and `index.json` with the same SHA-256 as the code before the wave on the same
  fixture (only `formatVersion` set back to 1.0, which the code before the wave wrote); with a pack
  that overrides one texture, the graph is 1.1 with the pack then `minecraft` as providers, the index
  names the pack for that element, `minecraft` for the others, null for a portrait.
- **Consequences.** SDK 1.2.0 reads both fields (`lib.sources`, `lib.sourceOf(asset)`); SDK 1.1.0 and
  1.0.0 read an index 1.1 and ignore them, as any unknown field (checked by reading a 1.1 index with
  the SDK of commit `6c52e3e`). The published schema `asset-index-v1` gains the two optional
  fields: an export of a vanilla collection keeps its `index.json` byte for byte, but its copy
  `schema/asset-index-v1.schema.json` is the new schema, and `counts.bytes` of its `export.json`
  grows by as much (the U3 rule "an export of one size is unchanged", D-154, no longer holds for that
  one file).
- **Limits.** The source is the winner among the files the graph knows; a code-driven element has
  none. A pack listed in `sources` may win no element of the export.
- **Reversible**: optional fields; a reader that ignores them sees an index 1.0.

### D-212 — pack.mcmeta, the pack format of a version and three verdicts

**Status: Accepted (wave U6A, 5 December 2026).**

- **Context.** Each era of the game reads `pack.mcmeta` by its own rule and either loads a pack,
  loads it after the player confirms, or hides it. Cubefolio must say beforehand what the version's
  own game will do (I-1, I-2), never a rule of another era.
- **Decision.**
  - **Read once at import** (`environments/packMetadata.ts`, 1 MiB at most, UTF-8 with or without
    BOM): the description as plain text (a text component's `text` and `extra` joined, 1,000
    characters), `pack_format`, `supported_formats` (an int, a pair or
    `{min_inclusive, max_inclusive}`), `min_format`/`max_format` (an int, `[major]`,
    `[major, minor]`; a maximum without minor is any minor), `overlays.entries` and `filter.block`.
    A field the record cannot hold refuses the pack (`invalid-pack-mcmeta`, with the field).
  - **Format of a version** (`packFormats.ts`): a table before 1.14 (1.6.1 to 1.8.9: 1; 1.9 to
    1.10.2: 2; 1.11 to 1.12.2: 3; 1.13 to 1.13.2: 4; a pre-release follows its release), then the
    client jar's `version.json` `pack_version`: an int (1.14 to 1.16.5), `{resource, data}` (1.17 to
    1.21.8), `{resource_major, resource_minor, …}` (1.21.9 on, written `major.minor`, from 65). Null
    while the jar is not installed: compatibility not checked, and a list of packs refused
    (`version-format-unknown`).
  - **Verdicts** (`compatibility.ts`): `compatible` (the game takes the pack as made for it; from
    1.13 exactly the game's `isCompatible()`), `partial` (the game says "made for an older / a newer
    version" but loads it once the player accepts: Cubefolio loads it only when the user accepted
    the same, `allowIncompatible`, D-214), `incompatible` (never loaded). Reasons: `same-format`,
    `declared-range`, `older-format`, `newer-format`, `unknown-format`, `no-format`,
    `texture-packs`.
  - **Per era**, proved in the game code (Loom sources with Mojang names of 1.20.1 to 26.3,
    Vineflower or Feather sources of 1.6.4 to 1.19):
    - 1.6.1 to 1.8.8: `pack_format` read, never compared (`ResourcePackMetadata.getFormat` has no
      caller); 1.6.x refuses a file without it or below 1 (`ResourcePackMetadataSerializer.deserialize`,
      "Missing pack->pack_format"). Cubefolio says `partial` for a format other than 1: the game would
      load it silently, but its files are laid out for another version.
    - 1.8.9 to 1.12.2: equality with the version's format (`ResourcePacks.<init>`: `getFormat() == N
      || incompatibleResourcePacks.contains(name)`); 1.13 to 1.20.1: older or newer
      (`PackCompatibility.forFormat`).
    - 1.20.2 to 1.21.8: `supported_formats` when it holds `pack_format`, else `[pack_format]`
      (`InclusiveRange.codec`, `Pack.getDeclaredPackVersions`, `PackCompatibility.forVersion`). An
      overlay entry without `formats` makes the game hide the pack (`OverlayMetadataSection`,
      `Pack.readPackInfo` returns null): `incompatible`.
    - 1.21.9 on: `PackFormat(major, minor)`, `min_format`/`max_format`, the old fields checked
      against 64 and 15 (`PackFormat.IntermediaryFormat.validate`, `validateHolderList`). A pack whose
      fields break those rules is of unknown compatibility and loads after a confirm
      (`PackCompatibility.forVersion` → `UNKNOWN`): `partial`, `unknown-format`. Invalid overlays hide
      the pack (`Pack.readPackMetadata`): `incompatible`.
  - **Overlays** (format 16 on) and **filter** (format 9 on, 1.19): read as the version reads them
    (D-217). Overlay folders `[-_a-zA-Z0-9.]{1,128}` (`OverlayMetadataSection.DIR_PATTERN`).
  - A format bound above any real one (`PACK_FORMAT_CEILING` = 1,000,000) stands for "every later
    format" and "any minor": shown `*` and `70.*` (`packFormatText`).
- **Limits.** 1.8.1 to 1.8.8 were not read (no jar, no agent declares them). Weekly snapshots before
  1.14 have no known format (null). The thresholds 9 and 16 were proved on releases (1.18.2 and 1.19,
  1.20.1 and 1.20.2), not on the snapshots between them. 1.6.x and 1.7.2 refuse a description that is
  not a plain string; the record keeps the text only, so this is not flagged before the launch.
- **Cost if wrong**: a pack the game loads and Cubefolio calls incompatible (refused, never a wrong
  image), or the reverse, which the game shows by dropping the pack with a warning in `game.log`.

### D-213 — 1.0 to 1.5.2: texture packs, refused with the reason shown

**Status: Accepted (wave U6A, 5 December 2026).**

- **Context.** Before 1.6.1 the game reads texture packs: no `pack.mcmeta`, the layout of the jar of
  that era (textures at the root in 1.5, two atlases before, D-182).
- **Decision.** Not supported. `packLimitFor` gives `texture-packs` for those versions, the
  compatibility of every pack is `incompatible` (`texture-packs`), `resolveEnvironment` throws
  `EnvironmentError` `texture-packs`, and the instance manager refuses to lay out such an instance
  before writing anything (`resourcePackOptionsEra`, InstanceError). The Environment screen and
  `mas environment show` say why instead of offering an import.
- **Limits.** Texture packs could be rendered later with their own reader and the `textures` epoch;
  nothing in the formats would change.
- **Reversible**: yes.

### D-214 — Selecting the packs in options.txt, in each era's own words

**Status: Accepted (wave U6A, 5 December 2026).**

- **Context.** The game selects its packs from `options.txt` of its game folder. The option names,
  the values and their order changed across eras; the agents' loader adds no pack (every adapter has
  Fabric Loader and the agent only, no Fabric API, no Ornithe libraries).
- **Decision** (`minecraft/resourcePackOptions.ts`), each era proved in the game code (Feather names
  decompiled with Vineflower for 1.6.4 to 1.14.4, Loom sources for 1.16.5 to 26.4-pre-2):
  - **1.6.1 to 1.6.4: `skin:<file name>`**, one pack at a time (`GameOptions.load` reads `skin`;
    `ResourcePacks.<init>` adds the available pack whose `getName()`, the file name, equals it). The
    version takes one pack (`one-pack`): a second is refused (`too-many-packs`).
  - **1.7.2 to 1.12.2: `resourcePacks:[file names]`**, JSON, lowest priority first (the pack screen
    saves its list reversed; `FallbackResourceManager.getResource` reads from the last), and
    `incompatibleResourcePacks:[…]`, which 1.7.x and 1.8 ignore (no branch in `GameOptions.load`) and
    1.8.9 to 1.12.2 need for a pack of another format.
  - **1.13 on: the same two options with the repository's ids**, `vanilla` and `file/<file name>`;
    `vanilla` is required and listed first, as the pack screen saves it. From 1.13
    `Options.loadSelectedResourcePacks` skips for that launch a compatible pack that
    `incompatibleResourcePacks` lists, and drops an incompatible one it does not list: the list names
    exactly the packs whose verdict for the version is `partial` (`acceptIncompatible` = verdict
    `partial`, never the acceptance alone; a `partial` pack not accepted never gets this far,
    `pack-not-accepted`), so a pack accepted once and compatible with the version is not listed.
  - A version outside the ranges read (1.7, 1.7.1, a weekly snapshot between eras) is refused rather
    than guessed (InstanceError). Versions after 26.4-pre-2 are taken to keep the 1.13 rule.
  - The copies are named `cubefolio-<16 hex>.zip` (from the SHA-256), free of what the options'
    syntax reads (`:` splits a 1.6.x line, a quote ends a JSON string).
- **Consequences.** `options.txt` is the family's preset plus these lines, written at every launch
  of an environment instance; the vanilla instance's file has the same bytes as before (tested).
- **Limits.** No check after the launch that the game selected every pack (it would only warn in
  `game.log`).

### D-215 — One instance per environment

**Status: Accepted (wave U6A, 5 December 2026).** Answers A-11 for packs.

- **Context.** Instances were shared per version and family; the game reads its packs from the
  instance's `resourcepacks/` and `options.txt`, so two environments cannot share one.
- **Decision** (`minecraft/instanceManager.ts`):
  - The game alone keeps `<data>/instances/<version>__<family>/`, unchanged. An environment gets
    `<version>__<family>__<env-id>`, `env-` and the first 12 hexadecimal digits of the SHA-256 of the
    canonical JSON list of the packs' SHA-256, top first (`environmentId`): the same packs in the same
    order share an instance. Neither a name nor an acceptance counts: an acceptance is a permission,
    not part of what the game draws, and what the game is told (`incompatibleResourcePacks`, D-214)
    follows the version's verdict, so accepting or un-accepting a pack keeps the same instance.
  - Before any folder or lock: the id checked (`^env-[0-9a-f]{12}$`), at least one pack, no copy name
    twice, the options of the era computed (refusals of D-213 and D-214).
  - `game/resourcepacks/` holds exactly the environment's copies: every other entry is removed (only
    Cubefolio writes there); a copy that is a regular file with the right SHA-256 is kept, else copied
    again from the kept ZIP, atomically, the source hashed while copying and the copy hashed again; a
    kept pack changed or missing stops the launch (InstanceError, nothing left in the folder, lock
    released). The copies are hashed again at every launch.
  - Each instance has its own lock: an environment held does not stop the vanilla instance of the
    same version. The old asset layouts of D-187 key on the game folder: an environment instance of
    1.6.x or 1.7.2 shares `<store>/assets/virtual/<id>/` like any other.
  - `mods/` keeps today's rule (emptied, then the agent alone, `layOutMods`): wave U6B synchronises
    the environment's mods there.
- **Consequences.** Disk use grows with each environment (a copy of every pack and the game's own
  files of the instance); Settings › Cache lists each instance folder with its size and its lock,
  and cleans them like the others (`cache.ts` unchanged, tested). The Environment screen shows the
  instance and its size (`instance`, null before the first launch).
- **Limits.** A long instance id (`1.21.4__fabric-1.21.2-1.21.4__env-1840da6ed444`) wraps at its
  hyphens in Settings › Cache: checked in the window at 375 px with two environment instances, no
  internal scroll. The instance carries Fabric's own remapped client jar (29 MB of the 38 MB measured
  for 1.21.4), as every instance does; the packs' copies are what an environment adds.

### D-216 — Changing a collection's environment

**Status: Accepted (wave U6A, 5 December 2026).** Applies I-6 to packs.

- **Context.** New packs change every image a collection would render. The change must be approved,
  refused when it would mix two environments in one collection, and leave a trace.
- **Decision.**
  - **Approval** (I-6): `environment.set` carries `confirm: true`, sent only from the window's
    confirmation dialog, which lists the packs added, removed and moved, those accepted or no longer
    accepted (needed, or "ahead" for a compatible pack), and says what the next render does: the
    first generation renders with these packs (revision 0); a change of packs or of their order
    renders every element again; a change of acceptances alone renders nothing again
    (`confirmationOf`; the saved banner says the same, `savedLine`). `mas environment set` writes
    only with `--yes`; without it, it prints the planned list, what changes, what the next render
    does (the same rule) and the lock or problem it would meet, and exits 1. `setEnvironment`
    without `confirm`: `not-confirmed`, nothing written.
  - **Acceptance is a standing permission on any pack the version can load.** The window offers the
    toggle "Load it even on a version that says it was made for another" on every pack that is not
    missing or incompatible, off when the pack is added (`acceptOption`): required for a `partial`
    pack, "ahead" for a compatible one. `mas environment set --packs <sha>:accept` takes it on any
    pack. Accepted ahead, a pack stays loadable when a current collection is updated to a later
    version that calls it `partial`; without it, that update stops before any launch with
    `pack-not-accepted`, the message naming the pack and the target version (the window's details
    add where to accept it; `mas update` prints the full `mas environment set … --yes` that accepts
    it, the same packs, so nothing is rendered again for it).
  - **Locks**, in this order: `frozen` (a frozen collection, read and verify only); `staged`
    (`isPendingStaging` on any staged version: a plan `planned`, `rendering` or `staged`, a plan that
    cannot be read, or images without a plan; `integrated` and `discarded` lock nothing): integrate or
    discard first (`staging-not-empty`); `busy` (an operation of the engine works on the collection:
    `LibraryError` `locked`). Frozen and staged are checked again under the collection lock.
  - Then the environment is resolved (`resolveEnvironment`, first problem top first): `texture-packs`,
    `too-many-packs` (one in 1.6.x, 32 at most), `version-format-unknown` (a non-empty list while the
    version's jar is not installed), `pack-missing`, `pack-incompatible`, `pack-not-accepted`. The
    empty list is always allowed when nothing locks the collection.
  - **Write**: one `metadata` transaction: `collection.json` (D-210) and one history line, operation
    and summary code `environment`, `summaryParams { packs, added, removed, moved }`, summary
    `resource packs: A, B (top first); 1 added, 0 removed, 0 moved` (or `none, the game alone`),
    revision unchanged. `moved` counts the kept packs outside a longest common order, as the
    window's confirmation does. The same SHA-256 list with the same acceptances writes nothing.
  - **Only this way.** A new collection starts with the game alone: `validateProfile` refuses a
    profile with packs (`resourcePacks`), so the engine's `collections.create`, which takes a whole
    profile, cannot write packs without this approval, check and history line (independent review
    of the wave; `mas collection create` builds its profile from its options, without packs). A duplicate keeps its source's packs, as it keeps the rest of its profile.
  - **Next render.** With packs the collection's `settingsFingerprint` covers the packs' SHA-256 in
    their order (D-217): any change of packs or of their order renders every element again at the
    next generation or update, then compares it, so unchanged images stay unchanged. An acceptance
    is a permission, not part of what the game draws: accepting or un-accepting a pack writes
    `collection.json` and a history line, renders nothing again and keeps the same instance (D-215).
  - **The game prepared must be the profile's**: a preview (generation, update, regeneration)
    refuses a game prepared with other packs, another order, other acceptances or for another
    version, or with packs for a collection without
    (`assertEnvironment`, `invalid-input`: "its environment changed, prepare the game again"),
    before any session or write. A first generation's session name holds the environment id, so an
    interrupted generation never resumes under other packs.
- **Consequences.** An application older than U6A cannot read a history that holds an `environment`
  line (a limit, as D-182). The window shows "changed since render" when the packs of the profile
  differ from the index's `sources` (order counts; acceptances are not in the index).
- **Limits.** A waiting update plan carries no environment: the `staged` lock is what keeps the packs
  from changing under it.

### D-217 — Layered resource sources and fingerprints

**Status: Accepted (wave U6A, 5 December 2026).** The "layered resource sources" of section 4 of
`docs/MAJOR_UPDATE_PLAN.md`; extends D-69.

- **Context.** The resource graph and the fingerprints read the client jar. With packs they must read
  what the game reads, and a vanilla collection's fingerprints must not move (no collection rendered
  again by an update of the application).
- **Decision.**
  - `resources/layeredSource.ts` `layerResources(layers)`: layers top first, the game's jar last
    (`minecraft`); for each path the highest layer holding it wins (`has`, `read`, `sha256`, `list`
    from it); `providers(path)` names every layer holding it and not hidden from above, `winner(path)`
    the first. A layer may hide the files of the layers below (`filter`). The `.mcmeta` of a resource
    comes from a layer at or above the one whose resource wins, never from below
    (`FallbackResourceManager.getResource`, 1.6.4 to 1.18.2; `createStackMetadataFinder` from 1.19):
    a pack that replaces an animated texture with a still one is not animated by the jar's `.mcmeta`.
  - `environments/packLayers.ts` `openEnvironmentLayers`: one layer per pack, top first. Overlays
    whose range holds the version's format, in the order of `overlays.entries`, the last applicable
    folder first, then the earlier ones, then the root (`OverlayMetadataSection.overlaysForVersion`,
    `CompositePackResources.<init>`). Filter (1.19 on): a path `assets/<namespace>/<path>` is hidden
    below when some pattern finds the namespace and some pattern finds the path, not necessarily the
    same one, with Java's `find()`; a pack's own files are never hidden, listing filtered too
    (`ResourceFilterSection`, `MultiPackResourceManager.<init>`, `FallbackResourceManager`). The
    patterns are Java regexes read into JavaScript with the same meaning (`javaPattern`); one that
    JavaScript cannot read the same way stops the plan (`PackLayerError`, the pack and the pattern
    named), never ignored.
  - **A kept pack damaged after its import** is named, never a bare archive error: a kept ZIP of
    the same size that cannot be opened or read when the layers are opened or a file is read gives
    `PackLayerError` (the pack's name and SHA-256, "import it again", which repairs it, D-210, the
    ArchiveError as cause); a kept ZIP whose size no longer matches its record gives `PackRecordError`
    from the store, naming the pack, before any operation. A path the pack does not hold stays
    ArchiveError `not-found`. A render reads at most `PACK_READ_BUDGET_BYTES` of one pack (8 GiB,
    twice what an import accepts: a file is read at most once to parse it and once to hash it);
    beyond, `PackLayerError` says so and does not call the pack damaged (`packReadError`).
  - **Changes of packs and partial renders.** The fingerprint of an element covers its files, not the
    list of packs; the `settingsFingerprint` covers the list. A regeneration of a few elements after a
    change of packs writes the new `settingsFingerprint`, so the next update no longer says
    `settings-changed`; what the old packs drew is still rendered again then: an element whose files
    a pack held has another fingerprint, and an element the graph names no file for is code-driven,
    rendered and compared at every update (checked on the 1.21.4 trial graph: its 537 elements
    without a file are all code-driven; `environmentPreview.test.ts`). An independent review's claim
    to the contrary was refuted by that test.
  - **Workflows.** Without packs the preview opens the jar alone (`openVersionResources`, the code
    before the wave). With packs it opens the jar the same way, the packs above it, and gives the
    layered source to `buildResourceGraph` and `fingerprintTargets`: each dependency is hashed from
    the winning layer, so an element whose files no pack holds keeps its vanilla fingerprint.
  - **settingsFingerprint**: without packs
    `sha256(canonicalJson([[render, renderSettingsDigest], …]))`, the formula of before the wave;
    with packs `sha256(canonicalJson({ renders: <same pairs>, resourcePacks: [sha256, …] }))`, the
    packs' SHA-256 top first (`previewSettingsFingerprint`). Names and acceptances are left out: an
    acceptance is a permission, not part of what the game draws (D-216).
- **Proof.** Unit tests: the layered source, overlays, filter and sidecar rule (`layeredSource.test.ts`,
  `packLayers.test.ts`); vanilla files pinned to the bytes of the code before the wave (D-211);
  with a pack, only the overridden element's fingerprint changes; any change of packs or of their
  order gives `settings-changed` for every element; names and acceptances leave the fingerprint and
  the instance id as they were (`environmentPreview.test.ts`, `environment.test.ts`).
- **Limits.** Mods (U6B) join as layers between the jar and the packs. The real collection's
  fingerprints before and after the wave (the check of section 7 of the plan) are compared in the
  wave's trial, not by these tests.
  - **Filter patterns are refused late, on purpose.** The game compiles a filter's patterns when it
    loads the pack (1.19 `ResourceFilterSection`, `ExtraCodecs.PATTERN`); on a failure
    `AbstractPackResources.getMetadataFromStream` logs "Couldn't load filter metadata" and the pack
    loads without a filter (1.21.11 the same); before 1.19 the filter is never read. So a pack whose
    pattern JavaScript cannot read is kept at import and renders before 1.19; from 1.19 Cubefolio
    refuses it when the game is prepared (`pack-unreadable`, the pack and the pattern named). The
    game would apply the pattern, or drop the whole filter if Java cannot compile it either;
    Cubefolio cannot tell the two apart, so it refuses: explicit, never silent, but a pack the game
    loads is refused. Refusing at import would block a pack that works on older versions. A check
    with Java's own pattern compiler could come later.
  - A kept ZIP rewritten with the same size and an intact archive passes the store and the layers;
    the instance copy check (D-215) refuses it (`InstanceError`, "does not match its SHA-256"),
    naming its path, not the pack's name.

### D-218 — The conflict view and the comparison with a vanilla collection

**Status: Accepted (wave U6A, 5 December 2026).** The "conflict view per asset" and "vanilla
compared with the pack" of U6A; the full comparator stays U7.2.

- **Context.** A user who renders with packs wants to know which pack drew which image, which files
  overlap, and what a pack changed against the game alone.
- **Decision.**
  - **Per source** (`environment.get`, `conflicts`, from the last integrated index and graph): `wins`,
    the active elements whose `source` is it; `files`, the graph's files it holds; `overrides`, those
    files where it is first while another source holds them too. The game never overrides. Null
    without packs.
  - **Elements** (`environment.overrides`, pages of at most 500, filtered by source): the active
    elements whose dependencies include a file a pack holds, sorted by key, with every source holding
    one of their files (top first) and the winner (`source`).
  - **One element** (`environment.asset`): the final image with its SHA-256 and weight, the sources,
    the winner (null and the reason for an element drawn by code), each file with its providers top
    first (the first wins), and the same key, with its SHA-256 and weight, in a collection of the
    same version drawn by the game alone, when there is one:
    an index without `sources` (judged by its images, not its profile), the same width and height
    first, then the kinds `current`, `snapshot`, `historical`, `custom`, then the id. Pixels that
    differ: 0 for the same SHA-256, else both PNGs decoded and compared with no tolerance (any
    channel; a pixel transparent in both never differs); null for other sizes or a missing image.
    Without such a collection the screen offers to create one.
- **Limits.**
  - OptiFine-only features (connected textures, CIT, emissive textures) are not drawn by the game
    alone: a pack that relies on them renders as the game draws it (I-1).
  - Entity portraits and other elements drawn by code have no known winner, though a pack may change
    them; the vanilla comparison still shows the difference.
  - The comparison is per element, with one vanilla collection of the same version. Any two versions,
    and columns for dimension and transparency changes, are U7.2; provenance in the element sheet is
    U7.3.
- **Reversible**: views only; nothing is written.

### D-219 — collection.json 1.2: the Fabric mods of a collection, a set by SHA-256

**Status: Accepted (wave U6B, 5 December 2026).** The "collection environment" of section 4 of
`docs/MAJOR_UPDATE_PLAN.md`, for mods; extends D-210.

- **Context.** Wave U6A gave a collection its resource packs (`collection.json` 1.1, D-210). Mods are
  the other half of an environment, and the plan keeps them a separate mechanism (section 4): packs
  are an ordered list the user chooses, the top one wins; Fabric mods have no user load order,
  Fabric Loader resolves it. A mod jar is a file the user brings: untrusted input, never in a library
  or in Git (I-4). A Cubefolio that does not know mods must never render such a collection without
  them, nor write it back and lose them.
- **Decision.**
  - **Profile.** `profile.mods`, optional, is the set of `{ sha256, name }` (`ModRefSchema`,
    `packages/contracts/src/mods.ts`): `sha256` is the identity of the jar as imported (D-220),
    `name` the name shown when it was chosen (fabric.mod.json `name`, else its `id`), which does not
    count in its identity. At most 256 (`MAX_MODS`), no jar twice (`ModListSchema`). Written in
    SHA-256 order (`sortModRefs`): the order means nothing to Fabric Loader, so the same set always
    gives the same bytes and the same environment (D-223). An empty set is never written: the field
    is absent.
  - **Format version** (`collectionFormatVersion`): `1.2` when the profile has mods; otherwise `1.1`
    (sizes or packs) or `1.0`, exactly as before the wave. A collection rendered by the game alone,
    or with packs alone, keeps its bytes; one whose mods are all removed goes back to 1.1 or 1.0.
    `FILE_FORMATS.collection` gives 1.2, the latest version, not the one every collection is written
    with.
  - **An older Cubefolio cannot drop the mods.** A version that writes 1.1 (U6A) or 1.0 reads a 1.2
    collection, without its mods, but refuses to change it: `openCollection` with `write: true` and
    the transaction both refuse a minor newer than the one they write (`isNewerMinor`, LibraryError
    `newer-format`, "update Cubefolio"). A generation, an update and a regeneration open the
    collection for writing (`workflows/context.ts`, `withCollectionChange`), so such a version never
    renders it without its mods either. Its exports, which only read `LIBRARY/`, still work.
  - **Fabric families only.** A collection takes mods when its version's agent family is a Fabric
    one (`fabric-1.15-1.16` to `fabric-26`: Minecraft 1.15 and later); the check `mods-not-supported`
    (D-222) refuses them on any other version. The Ornithe families (1.0 to 1.14.4) start Fabric
    Loader too, but on Ornithe's own intermediary names (`calamus-intermediary-gen2`, D-164), which
    a Fabric mod, built against Fabric's intermediary, does not use; mods made for those versions
    (Ornithe, Legacy Fabric) are another ecosystem, left out of this wave.
  - **Only through a change of environment.** As for packs (D-216), the mods change through
    `environment.set` after a confirmation that carries the warning of D-225; a new collection starts
    with the game alone: `validateProfile` (`library/profiles.ts`) refuses `mods` in a new
    collection, as it refuses packs. `setCollectionEnvironment` (`library/collection.ts`) writes packs
    and mods in one transaction; `setCollectionResourcePacks` is now a wrapper of it that keeps the
    mods. `mods` absent from a request leaves the collection's mods untouched, key and bytes.
- **Alternatives refused.**
  - *An ordered list, as for packs*: Fabric Loader orders the mods itself; an order chosen by the user
    would be ignored by the game, and two identical sets in two orders would be two environments.
  - *Mods in collection.json 1.1*: a U6A Cubefolio would read the file, drop the field it does not
    know and could render the collection without its mods, or write it back without them. The new
    minor makes it refuse instead.
  - *Writing every collection 1.2*: every existing collection would become unwritable for the
    versions that write 1.1, for nothing.
- **Consequences.** The JSON schemas that hold a collection (`collection`, `collectionCreate`,
  `collectionDuplicate`, `collectionRename`, `collectionShow`, `environmentShow`) gain the optional
  field. The history line `environment` (D-216) gains the parameters `mods`, `modsAdded` and
  `modsRemoved` only when the collection has or had mods, so that a line about packs alone is written
  as before (`HISTORY_SUMMARY_CODES`, `libraryMetadata.ts`).
- **Risks.** A collection.json edited by hand to name a jar that is not kept: the environment refuses
  it (`mod-missing`, D-222) and nothing is rendered.
- **Reversible**: a collection's mods can be removed at any time the locks of D-216 allow; the store
  keeps the jars (D-220).

### D-220 — The mod store and the import of a jar

**Status: Accepted (wave U6B, 5 December 2026).** The pack store of D-210, for mod jars.

- **Context.** A mod is a jar (a ZIP archive) the user brings: untrusted input, which also runs code
  once launched (D-225). Cubefolio must know what it declares before any launch (D-221, D-222), keep
  the exact bytes it checked, and recognise the NeoForge and Forge jars that wave U6C will take.
- **Decision.**
  - **Store** (`environments/modStore.ts`, `createModStore`): `<data>/environments/mods/<sha256>.jar`,
    the jar byte for byte as imported, and its record `<sha256>.json` (`mas.mod` 1.0,
    `ModRecordSchema`). The SHA-256 of the kept jar is the mod's identity. The nested jars its
    fabric.mod.json lists (`jars`, Fabric's jar-in-jar), at any depth up to 4 (`MAX_NESTED_DEPTH`)
    and 512 in all (`MAX_NESTED_JARS`), are extracted once to
    `<data>/environments/mods/nested/<sha256>.jar`, each by its own SHA-256, and described in the
    record (`nested`: the path from the imported jar down, the SHA-256, the size, their own
    fabric.mod.json or null for a plain library). Nothing in the store is ever deleted (I-5); the
    store is outside every library.
  - **Import**, as for a pack ZIP: the file is copied byte for byte under a temporary name in the
    store, hashed on the way, and the copy is what is checked (`platform/archive.ts` `openArchive`:
    names, links, encryption, duplicates; the entry count and the real sizes), so nothing changes
    between the check and the keeping; then renamed `<sha256>.jar`, and the record written
    atomically. The limits (`MOD_IMPORT_LIMITS`, `environments/modStore.ts`): a jar of at most 1 GiB,
    100,000 entries per jar (the imported one and each nested one on its own), 256 MiB per entry
    decompressed, 4 GiB for the jar and all its nested jars together, and an entry above 1 MiB may not
    inflate to more than 200 times its compressed size (a decompression bomb is refused from its
    declared sizes, before it is inflated). The same jar imported again writes nothing
    (`alreadyPresent`); a kept jar damaged since its import, even at the same size, is replaced by
    the copy just checked, and its record keeps its name, date and approval (same bytes, same mod).
  - **What the jar is.** `fabric.mod.json` at the root: a Fabric mod, read once
    (`environments/fabricModJson.ts`, `FabricModMetadataSchema`): `id` (Fabric Loader's own rule,
    `[a-z][a-z0-9-_]{1,63}`), `version` as written, `name`, `description` as plain text,
    `environment`, `depends`, `recommends`, `suggests`, `breaks` and `conflicts` (each predicate list
    kept as written, a single string as a list of one), `provides`, `jars`, the kinds of
    `entrypoints` and the number of `mixins`. The reader accepts what Fabric Loader 0.20.1 accepts
    and refuses what it refuses (`ModMetadataParser.readModMetadata`, `V1ModMetadataParser.parse`,
    `MetadataVerifier.verify`, on the loader's copy of Gson's `JsonReader` in strict mode): duplicate
    keys add up or replace as the loader does, unknown keys are skipped, a wrong type on a known key
    refuses the file, a `schemaVersion` found past the loader's 8,192-character buffer is refused as
    the loader fails there. Only `schemaVersion` 1 is read: 0 (the format before Fabric Loader 0.4,
    Minecraft 1.14) is refused `invalid-mod-metadata`, since no family that runs Fabric Loader is
    older than 1.15.
    Else `META-INF/neoforge.mods.toml` (NeoForge) or `META-INF/mods.toml` (Forge): refused
    `loader-not-supported`, with the loader and the mod id read, so that the screen says "not
    supported yet" rather than "not a mod" (wave U6C). Else `no-mod-metadata`. The record also gives
    the Java its classes need (D-221) and the namespaces under `assets/` of the jar and of its nested
    jars (`assetNamespaces`, sorted).
  - **Several jars at once** (`importJars`, at most 64, `MAX_MOD_IMPORT_FILES`): each jar is kept or
    refused on its own (`ModImport`: `imported`, `refused` with the code, an English message, the
    loader, the mod id and the detail); only a cancellation, or a store that cannot be written, stops
    the rest. The window imports
    through the system picker (`dialog.chooseMods`, `.jar` files) or by dropping files on the screen
    (the bridge's `pathForFile` gives the path of a dropped file, which the engine checks as it checks
    any path from outside), in an operation `mod-import`, stage `importing`, cancellable; the command
    line has `mas mods import <jar>…`.
  - **Refusals** (`ModImportRefusal.code`, 13): `not-found`, `not-a-jar`, `unreadable`,
    `unsafe-entry`, `encrypted`, `too-many-entries`, `too-large`, `corrupt`, `no-mod-metadata`,
    `invalid-mod-metadata` (the field named), `loader-not-supported`, `nested-jar` (a nested jar the
    metadata lists is missing or unreadable, named), `cancelled`. A refused or cancelled jar leaves the
    store as it was: an import removes every temporary file it made (the copy and the nested jars
    written out) unless it was moved into place. Temporary files a crash left behind
    (`.import-<16 hex>-<n>.tmp`, regular files untouched for more than one hour) are removed at the
    next import. A refusal names the user's jar, never the temporary file. A jar listed in `jars` but
    absent is refused (`nested-jar`), stricter than Fabric Loader, which skips it; a nested jar
    without `fabric.mod.json` is kept but, as in Fabric Loader (`ModDiscoverer`), never loaded: no
    class or layer comes from it.
- **Alternatives refused.**
  - *Keeping the user's path* rather than a copy: the file could change between the check and the
    launch, or disappear.
  - *Reading only the top-level fabric.mod.json*: Fabric Loader loads the nested mods and libraries
    too; their ids, versions, classes and assets count in the checks (D-222), the Java (D-221) and
    the layers (D-224).
  - *Downloading the missing dependencies*: new hosts would need a review (D-37); the user imports
    them, and the checks say which.
  - *Refusing a NeoForge or Forge jar as "not a mod"*: true but unhelpful; the loader and the mod id
    are read and shown.
- **Consequences.** A collection whose jar is no longer kept cannot render (`mod-missing`) until the
  same jar is imported again. Like the packs, the store is not part of the cache.
- **Risks.** A jar is never run at import, only read; a hostile archive is bounded by the same checks
  as a pack.
- **Limits.** Two imports of the same jar at the same moment rename to the same target: on Windows
  one may fail (`EPERM`), which stops its whole batch; importing again succeeds. The trial imported
  14 test jars in 1.2 s (9 kept, 5 refused as expected) and left no temporary file.
- **Reversible**: yes; a kept jar no collection uses costs only its disk space.

### D-221 — The Java a mod's classes need

**Status: Accepted (wave U6B, 5 December 2026).**

- **Context.** Each version runs on the Java runtime Mojang declares for it (8 up to 1.16.5, then 16,
  17, 21 and 25: `docs/VERSION_COMPATIBILITY.md`, section 2). A class compiled for a later Java cannot
  be loaded by that runtime: the JVM throws `UnsupportedClassVersionError` and the launch fails.
  Many mods do not declare `depends.java`.
- **Decision.** At import, every class of the jar and of its nested jars is read for its class-file
  major version (`environments/classVersion.ts`, `classFileMajor`: the magic number `CAFEBABE`, then
  the major), and the record keeps the highest (`classVersion`: `classMajor`, `java` = major − 44,
  and a `file` that needs it, after its nested jar's path when it is in one; null when there is no
  class). Two kinds of class do not count, since an older runtime never loads them: a
  `module-info.class` (on the class path, where Fabric Loader puts mods, it is never loaded as a
  class, and Java 8 ignores it) and the classes under `META-INF/versions/<n>/` of a multi-release jar
  (JEP 238: only a runtime of release `<n>` or later chooses them, an older one reads the classes at
  the root).
  The check `class-version` (D-222) is an error when that Java is later than the major of the
  version's runtime (`ModGame.javaMajor`, the `javaVersion.majorVersion` of the installed version
  file); `depends.java` is checked as Fabric Loader checks it (`java-version`). While the version is
  not installed its Java is not known: the Java checks are skipped and one note
  `version-not-checked` says so; the engine checks again once the version is prepared, before the
  launch.
- **Alternatives refused.** *`depends.java` alone*: often absent. *Launching and reading the crash*:
  slow, and the user learns it from a game window that closes.
- **Limits.** A class the mod never loads still counts: a mod that ships optional classes for a later
  Java is refused although it might run. The trial refused a test jar of class major 143 before any
  launch (`class-version`); a launch with such a class was not tried, so what Fabric Loader writes
  then is known from its code only (`fabricLog.ts` classes `UnsupportedClassVersionError` in an
  error entry as `class-version`).
- **Reversible**: yes.

### D-222 — Checks before any launch

**Status: Accepted (wave U6B, 5 December 2026).** The "checks before any launch" of U6B.

- **Context.** Fabric Loader resolves the mods when the game starts: a missing dependency, a refused
  version or a breaking mod stops the launch with its own error. Read in Fabric Loader 0.20.1
  (`ModResolver.findCompatibleSet`, `ModSolver.solve`, the `Localization` keys): an unmet `depends`
  (`resolution.depends.missing`, `.mismatch`, `.invalid`), a matched `breaks`
  (`resolution.breaks.invalid`), an id shared with a built-in mod, or two forced root mods sharing a
  provided id refuse to start ("Some of your mods are incompatible with the game or each other!");
  an unmet `recommends` and a matched `conflicts` only warn (`gatherWarnings`); `suggests` is ignored.
  Learning it once the game window has opened, from a log, is late and unclear, and some problems
  Fabric Loader accepts make the images wrong (a renderer replaced, D-223; textures the game does not
  load, D-224). The plan asks for each error with the problem, the file, the expected and found
  versions, the effect on rendering and a solution.
- **Decision.**
  - `environments/modChecks.ts` `checkMods(mods, game)` reads the records of the environment's mods
    and what the version gives them (`ModGame`: the version id, the agent family, its Fabric Loader,
    the major of its Java, the agent's own mod id, `agentModIdOf`) and returns `ModChecks`:
    `launchable` (no check is an error) and the checks, errors first. A check names its code, the
    jar and the mod id it reads (a nested mod's too), the file (`a.jar › META-INF/jars/b.jar`), its
    subject (a dependency, `minecraft`, `java`, `fabricloader`, a renderer), what the mod asks
    (`expected`) and what the environment has (`found`). The level and the effect follow the code
    (`MOD_CHECK_RULES`), so that every reader judges them alike:

    | Code | Level | Effect | When |
    |---|---|---|---|
    | `mods-not-supported` | error | no launch | The version's agent family does not run Fabric Loader, or the version has no agent |
    | `mod-missing` | error | no launch | A mod of the collection is no longer kept (D-220) |
    | `not-approved` | error | no launch | The user has not accepted that it runs on this computer (D-225) |
    | `renderer-replaced` | error | no launch | It is, or provides, a mod that replaces the renderer (D-223) |
    | `duplicate-mod` | error | no launch | Two jars, or a jar and Fabric Loader or the agent, give the same mod id |
    | `missing-dependency` | error | no launch | `depends` names an id that nothing in the environment provides |
    | `dependency-version` | error | no launch | The dependency is there, at a version the predicate refuses |
    | `minecraft-version`, `loader-version`, `java-version` | error | no launch | `depends.minecraft`, `.fabricloader` or `.java` refuses the version, the family's Fabric Loader or the version's Java |
    | `class-version` | error | no launch | Its classes need a later Java than the version's (D-221) |
    | `breaks` | error | no launch | `breaks` names a mod of the environment at a version it matches |
    | `server-only` | warning | not loaded | `environment` is `server`: the client does not load it, its elements are absent |
    | `conflicts` | warning | may differ | `conflicts` names a mod of the environment: Fabric Loader warns and loads both |
    | `missing-recommended` | warning | may differ | `recommends` names a mod that is absent or at another version |
    | `no-resource-loader` | warning | missing files | Mods hold textures or models and no mod loads mod resources (D-224) |
    | `version-not-checked` | info | none | A predicate on Minecraft cannot be checked for this version id: the game checks it at launch |
    | `missing-suggested` | info | none | `suggests` names a mod that is absent |

  - **Fabric Loader's own semantics** (`environments/modVersions.ts`): a version is read as a
    semantic version when it parses, compared as text otherwise; a predicate as Fabric Loader's
    `VersionPredicateParser` reads it (a list is any of its predicates); the Minecraft version is the
    id Fabric Loader gives the game (`McVersionLookup`; `fabricMinecraftVersion(id)`). The port was
    proved against Fabric Loader 0.20.1's own classes run on the same inputs: `normalizeVersion` on
    the 929 ids of the version manifest (the tests embed the 502 from 18w47b on), 50 predicates × 38
    versions for `VersionPredicate`, a 38 × 38 matrix for `Version.compareTo`, and 52 edge cases of
    `fabric.mod.json`. Before 18w47b, for April Fools ids and unknown forms,
    `fabricMinecraftVersion` gives null and a `minecraft` predicate becomes the note
    `version-not-checked`.
  - **What the loader brings.** `minecraft` and `java` are Fabric Loader's built-in mods;
    `fabricloader` is the mod of the loader's own jar, which nests MixinExtras 0.5.5 (`mixinextras`,
    providing `com_github_llamalad7_mixinextras`). All five ids are `BUILTIN_MOD_IDS`: they satisfy
    dependencies, their versions per loader version are in `modChecks.ts` (`LOADER_BUNDLED`, 0.20.1
    only), and a mod of the environment that gives `minecraft`, `java`, `fabricloader` or the agent's
    id is a `duplicate-mod`.
  - **`breaks` on an unknown version.** When the version of the mod a `breaks` names is not known
    (the agent, Java before the version is installed, a Minecraft id that does not normalise), a
    `breaks "*"` still refuses, since Fabric Loader's empty predicate matches every version
    (`ModDependencyImpl.matches`); any other predicate gives `version-not-checked`.
  - **Text from the jar.** Names and descriptions lose their bidirectional and invisible characters
    when the record is written, and a value kept as the jar gives it (a version, a predicate, a file)
    shows them escaped (`<U+202E>`) in the checks, the diagnostics and `mas`
    (`environments/displayText.ts`, `stripInvisible`, `showInvisible`), so that a name cannot read
    as another one in the warning of D-225.
  - **Where they run.** A generation, an update or a regeneration resolves the environment before any
    launch, and an error among the checks throws `EnvironmentError` `mod-checks` with every check
    (`resolveEnvironment`): nothing is launched or written. `environment.set` refuses only
    `mods-not-supported` and `mod-missing` (the EnvironmentError problems of those names): a list may
    be saved while a dependency is still to be imported, and the screen and the confirmation say that
    a generation is refused until it is fixed. `environment.modChecks` gives the checks of a draft
    list, writing nothing, for the window's confirmation; the views and `mas` say each check in words
    (`describeModCheck`, and the window's translations).
- **Alternatives refused.**
  - *Launching and reading Fabric Loader's error*: one game launch per attempt, and a message written
    for players. It stays the last resort for what the checks cannot see (D-227).
  - *Running Fabric Loader's resolver in the engine*: it is Java and needs the game; the rules it
    applies to the declarations are few, read from its code and reproduced.
  - *Refusing on warnings*: `conflicts` and `recommends` do not stop the game; the user decides.
- **Limits.** The checks read what the jars declare. A mod that fails at run time for another reason
  (a mixin that does not apply, an exception in its initialiser) is seen only at the launch, in the
  game's log (D-227); the trial's test mod with a missing mixin passed every check and was refused
  by Fabric Loader 7 s after the launch. Fabric Loader's dependency solver is approximated by a
  fixed point over the nested candidates (exact when each id has one candidate). Two top-level jars
  giving one id are a `duplicate-mod` error, stricter than the loader, which keeps one silently.
  `schemaVersion` 0, a dependency id listed twice in one kind and `depends: {x: []}` are refused at
  import, though the loader accepts them.
- **Reversible**: yes.

### D-223 — Instances with mods: the identity of an environment, mods/ synchronised, renderers refused

**Status: Accepted (wave U6B, 5 December 2026).** Extends D-215 to mods.

- **Context.** Fabric Loader loads every jar of the game folder's `mods/`. Until this wave the
  instance manager emptied `mods/` at every launch and put the agent alone in it (D-215,
  `layOutMods`), so two environments with other mods cannot share an instance. And a mod that
  replaces the game's renderer (Sodium and its ports) or adds shaders (Iris) changes how the game
  draws what the agent asks: the images would no longer be the game's own (I-1).
- **Decision.**
  - **Identity.** `environmentId(packs, mods)` covers the packs, in their order, and the mods, by
    SHA-256 in sorted order: `env-` and the first 12 hexadecimal digits of the SHA-256 of the
    canonical JSON `{ "mods": [their SHA-256, sorted], "resourcePacks": [the packs' SHA-256, top
    first] }`. Without mods it is the U6A formula, byte for byte (the canonical JSON of the packs'
    SHA-256, top first): an environment of packs alone keeps its instance. Names, acceptances and
    approvals do not count; an environment has at least one pack or one mod.
  - **`mods/` synchronised** (`minecraft/instanceManager.ts`, `InstanceEnvironment.mods`): it holds
    the agent's jar and one copy of each mod, `cubefolio-mod-<16 hex>.jar` (from its SHA-256), and is
    synchronised to that set, never emptied and filled again (`layOutMods`). A copy whose name is
    listed and whose SHA-256 is right is kept; a missing, changed or cut-short copy is copied again
    from the store and checked against its SHA-256. Of the other entries, only what Fabric Loader
    would load is removed: `DirectoryModCandidateFinder.isValidFile` reads `mods/` one level deep and
    loads a regular, non-hidden file whose name ends `.jar` (case-sensitive) and does not start with
    `.`; such files go, with an entry taking a copy's name in other letter cases and Cubefolio's own
    write leftovers. Everything else (`.jar.disabled`, `X.JAR`, folders, dot files) stays where it is
    and is logged as a warning. A link goes, never the file it points to.
    The nested jars are not copied: Fabric Loader reads them from inside the jar that holds them. At
    each resolution, the SHA-256 of every kept nested jar is computed again (streamed); one changed
    since its import is `mod-missing`, "import the mod again". A mod no longer kept refuses the
    launch the same way (D-222).
    Without mods, `mods/` holds the agent alone, as before: the vanilla instance and the instances of
    packs alone are unchanged.
  - **Renderers refused.** A mod whose id, or an id it `provides`, is in `RENDERER_REPLACING_MOD_IDS`
    (`sodium`, `iris`, `canvas`, `vulkanmod`, `nvidium`, `optifabric`, `embeddium`, `rubidium`,
    `magnesium`, `oculus`) gives the check `renderer-replaced` (D-222), an error: the generation is
    refused before any launch. The list is open and grows by decision.
- **Alternatives refused.**
  - *One instance per collection*: two collections of the same environment would each carry the
    instance's files (29 MB of remapped client jar in 1.21.4, D-215).
  - *Rendering with a renderer mod and calling it the game*: the agent drives the game's own
    pipeline (I-1); what Sodium or Iris draws is theirs, not the version's.
- **Consequences.** Each environment with mods takes the room of an instance plus the copies of its
  jars; Settings › Cache lists and cleans the instances as before (D-215).
- **Risks.** The renderer list is by id: a renderer published under another id is not caught. The
  images would then differ from the game's, which the comparison with a collection of the game alone
  shows (D-218).
- **Limits.** Node cannot read the Windows hidden attribute: a hidden `.jar` Fabric would skip is
  removed anyway (the safe direction). The top-level jar in the store is hashed when it is copied to
  an instance; when the instance's copy already matches, the layers read the store's jar without
  hashing it again. The trial measured each environment instance at about 38 MB, of which 29.4 MB
  is Fabric's remapped client jar (`.fabric/remappedJars/`), as for packs; the mod store held 39.6 KB
  for its test jars.
- **Reversible**: yes.

### D-224 — Mods as sources and layers of the resources

**Status: Accepted (wave U6B, 5 December 2026).** The "layered resource sources" of the plan, for
mods; extends D-211 and D-217.

- **Context.** D-217 layered the packs over the client jar. Mods hold `assets/` too (models,
  textures, languages), and a modded game draws with them. But the game itself reads only its jar and
  the packs it is told to load: a mod's `assets/` reach its resources only through a resource loader,
  Fabric API's resource loader module (`fabric-resource-loader-v0`, `-v1` in later releases), which
  adds the mods' `assets/` as packs. Fabric Loader adds the mods in the order of their ids. The
  agents carry Fabric Loader and the agent alone, no Fabric API (D-214). A trial with test mods
  built for the wave (Minecraft 1.21.4, Fabric Loader 0.20.1, no third-party mod) showed the
  premise: without a resource loader the game reloads its resources from `vanilla` and the selected
  packs only, and the mod's items have no model. With a test-only resource loader written for the
  trial (one pack per loaded mod holding `assets/`, in ascending mod id, placed just above
  `vanilla`), they are drawn from the mod's files, and a selected pack still wins over them. Fabric
  API's own code was not read (nothing is downloaded): Cubefolio assumes it orders the packs the
  same way (Limits).
- **Decision.**
  - **Source kind `mod`** (`assetSources.ts`, `ASSET_SOURCE_KINDS`): id `mod-` and the first 12
    hexadecimal digits of the imported jar's SHA-256 (`modSourceId`), `name` the mod's name, `sha256`
    the jar's; a nested jar's files are named by the jar the user imported. `assetSourcesProblems`
    refuses a mod source not named after its SHA-256. In a list of sources: the packs top first, then
    the mods, then the game.
  - **Layers only with a resource loader.** When a mod of the environment provides one of
    `MOD_RESOURCE_LOADER_IDS` (`fabric-resource-loader-v0`, `fabric-resource-loader-v1`),
    `ResolvedEnvironment.modResourcesLoaded` is true, and the mods are layers of the resource source
    (`environments/modLayers.ts`, `openModLayers`), below the packs and above the jar. The containers
    are those Fabric Loader loads on the client (`clientModContainers`): the jar and its nested jars
    that have a `fabric.mod.json`, whose `environment` is `*` or `client`, never the jars nested in a
    jar it does not load; an id given by several containers is loaded once, from the one Fabric
    prefers (`ModPrioSorter`: a top-level jar, then the higher version, then the shallower). One layer
    per container that holds `assets/` (the top-level jar and each nested jar), each at its own place:
    the greatest container mod id is the highest layer (a later pack wins). A jar nested in mod A
    whose id is greater than mod B's sits above B even when A's own jar sits below it. Every layer is
    named after its top-level mod (`mod-<12 hex>` of the jar the user imported): the index `source`,
    the providers, the conflicts and the owner of D-226 follow the mod, never a nested jar, and a mod
    with several layers is one source. Only `assets/**` is read.
    Without one, the game reads no mod's `assets/`: the mods are not layers, the graph reads the packs
    and the jar as in U6A, and a mod's elements are drawn without their models and textures; the
    check `no-resource-loader` (a warning, D-222) says so before the launch.
  - **Workflows.** The preview opens the mods' layers only when `modResourcesLoaded`, and closes them
    on every path (`openPlanResources`); each dependency is hashed from the winning layer (D-217). The
    prepared game must have exactly the profile's mods, as a set, besides its packs (`assertEnvironment`,
    a message that names both).
  - **settingsFingerprint** with mods: `sha256(canonicalJson({ renders, resourcePacks: [sha…], mods:
    [sha…] }))`, the packs top first (an empty list without packs), the mods in SHA-256 order;
    without mods, the formulas of D-217 byte for byte. Any change to the set of mods renders every
    element again at the next generation or update, then compares it, so that unchanged images stay
    unchanged.
  - **Index and graph 1.1** (D-211): with mods, `sources` lists the packs, the mods and the game, and
    each element's `source` is the source whose file wins; a collection with mods and no pack writes
    `index.json` and `resource-graph.json` 1.1 with its mods and the game; a collection of the game
    alone still writes 1.0, byte for byte. `sources` lists every mod of the environment
    (`environmentSources`: packs, mods by descending id, game), with or without a resource loader;
    without one, no image comes from a mod source (`providers` is empty, each element's `source` is
    the game or null), the graph is 1.1 and the fingerprints of the game's elements are those of the
    game alone.
  - **Mod namespaces.** The agent enumerates the game's whole registries, so the elements a mod
    registers are enumerated, rendered, named (`<category>/<namespace>/<name>.png`, ASSET_FORMAT A.2),
    categorised and checked like the game's: the category rules (`library/categories.ts`), the
    quality checks and the render filter make no assumption about the namespace, and a mod element
    drawn as the missing-texture checkerboard fails `missing_texture`. In the trial, the test mod's
    ruby and ruby block were rendered from its files with the source `mod-3b5240061578`, in
    `items/u6b_gems/` and `blocks/u6b_gems/`.
- **Alternatives refused.**
  - *Always reading the mods' assets*: without a resource loader the game does not, and the
    fingerprints and sources would describe files the game never read.
  - *Carrying Fabric API in every agent*: it would change what every collection renders and add a
    dependency to every family; the user brings it as a mod when the mods need it.
- **Consequences.** The index schema is unchanged (the `kind` of a source is open since 1.1); SDK
  1.3.0 knows the kind `mod`, and earlier 1.x SDKs read a mod source as any other source.
- **Limits.** What a mod draws from something other than a file of a layer (a texture made at run
  time, a model its own code loads, a pack it registers itself) is not a file of the graph: its
  element is code-driven, rendered and compared at every update, and classed `registered` or
  `generated` (D-226). Fabric API's real pack order (its `load_order` values,
  `ModPackResourcesSorter`) was not read: the layer order is the one Cubefolio assumes, proved only
  with the trial's own loader, whose test mods never share a file. Fabric Loader's own container
  (`fabricloader`, which holds `assets/fabricloader/icon.png`) has no layer, while a resource loader
  may add it as a pack: no element is affected. When the order differs from the game's, the
  `source`, the conflicts and the classes may name the wrong mod; the images stay the game's (I-1).
- **Reversible**: the source and its kind are additive; a collection without mods is unaffected.

### D-225 — A warning, then an approval, before the first launch of a mod

**Status: Accepted (wave U6B, 5 December 2026).** Answers C-4 of the plan.

- **Context.** A mod runs its own code in the game, with the user's rights on this computer. The
  instance is a separate folder (D-215), not a sandbox (I-3, I-7). The plan asks for a warning before
  the first launch of an imported mod, and never to claim a sandbox.
- **Decision.**
  - `ModRecord.approvedAt`: null at import; set when the user accepts (`ModStore.approve(sha256s,
    at)`: each record still null gets the date, written atomically; a mod approved before keeps its
    date).
  - The confirmation of a change of environment with mods (the window's, and `mas environment set
    --yes`) shows the warning: these mods run their own code on this computer, with your rights; the
    separate game folder is not a sandbox. The window's words, under "Before the first launch of"
    and the mods' names: "A mod runs its own code with the rights of your Windows account: it can
    read and change your files like any program you start." "Cubefolio starts the game in a separate
    folder, which keeps your own Minecraft apart, but that folder is not a sandbox: it does not stop a
    mod from reaching the rest of this computer." "Add only mods from sources you trust." Its button
    is **Accept and save**. In `mas` (`firstLaunchWarning`), the mods never launched are named with
    their id, version and source id, then: "A Fabric mod runs its own code on this computer, with your
    rights, each time the game is launched for this collection. The game runs in a separate folder,
    but that folder is not a sandbox: a mod can read and change your files. Use only mods whose
    authors you trust." `--yes` approves them; without it nothing is written or launched. Confirming
    approves the mods of the new list, then writes it. The mods' names are shown isolated (first
    strong isolate) in the window and with their invisible characters escaped in `mas` (D-222).
  - A launch refuses a mod never approved: the check `not-approved` (D-222), `EnvironmentError`
    `mod-not-approved`, before anything is launched.
  - The approval belongs to the jar (its SHA-256), for every collection, and lives in the store's
    record, outside the library.
- **Alternatives refused.**
  - *A sandbox*: not on Windows without a virtual machine or an AppContainer, in which the game and
    its graphics driver would not run as they do; claiming one would be false.
  - *An approval per collection*: the same jar would be approved again and again, which teaches users
    to click through.
  - *No warning*: a mod is a program.
- **Consequences.** A jar imported again keeps its approval (same SHA-256, same record); a data
  folder deleted loses both.
- **Limits.** The approval is a statement by the user, not a protection. It is written to the store
  (under the collection's lock, after the lock is checked again) before the collection's transaction:
  if that transaction then fails, the mods stay approved while the list is not saved. This is per
  mod and harmless, since an approval is a standing permission the user gave after the warning.
- **Reversible**: yes.

### D-226 — The class of each element of a modded game

**Status: Accepted (wave U6B, 5 December 2026).** The classes of elements of U6B.

- **Context.** In a modded game, an element can be described by its own files, registered by code
  with no model or texture, drawn entirely by code, drawn with files another mod or a pack provides,
  or not drawn at all. A user choosing mods for a collection needs to see which of their elements are
  real images of their files.
- **Decision** (`workflows/modElements.ts`, `environment.elements`, `mas environment elements`):
  - From the last integrated generation only (the index, the resource graph and the integration
    report), each element gets one class of `ELEMENT_ORIGINS`, the first that applies:
    1. `not-renderable`: its render failed (the report's failed list), with the failure code (an
       agent code or a quality check) and its message;
    2. `environment`: a file it depends on is won by a pack, or by a mod other than the element's own;
    3. `registered`: code-driven because a file it would need is missing (the game draws its
       fallback);
    4. `generated`: code-driven (entity portraits, tints, special renderers);
    5. `in-files`: described by the files of its own mod or of the game.

    "A file is missing" is read from the code-driven reason the resource graph writes
    (`resources/resourceGraph.ts`, parts joined by `; `): a part that starts with `missing model`,
    `missing item model`, `missing texture`, `no item definition`, `no block state file` or `no file
    for the sprite` (`MISSING_FILE_PART`). The textures of armour trims
    (`textures/trims/items/<base>_trim_<material>.png`) are not missing files: the game generates
    them from a paletted atlas source, so they never make an element `registered` (the trial had
    classed 25 vanilla armour icons `registered` before this rule).
  - **The owner of a namespace**: `minecraft` is the game's; another namespace belongs to the mod
    whose id, provided ids or nested mods' ids include it, else whose asset namespaces include it,
    then by SHA-256; else to no mod. The mods considered are the profile's and the mod sources of the
    index. A mod's `namespaces` in the view are its asset namespaces other than `minecraft`, plus the
    namespaces of the elements it owns once drawn.
  - **Views.** Pages of at most 500 elements sorted by key, filtered by namespace and by class; the
    counts per class cover every element the namespace filter keeps, before the class filter and the
    page (`EnvironmentElementsSchema`). The Environment view gives each mod its counts per class in the
    last integrated images (`EnvironmentView.mods[].elements`, null before they include the mod).
- **Alternatives refused.** *Asking the agent at run time how each element was drawn*: a protocol
  change in every family, for what the graph and the report already say.
- **Limits.** The class says what the files and the report say, not what the game's code did: a mod
  that changes how a vanilla element is drawn by code (a mixin) is not seen, and the element stays
  `in-files`. In the trial, the mods' textures changed the atlas and one vanilla entity image
  (`experience_bottle`) changed with it while classed `generated`: no class says "a mod changed
  this vanilla image". A model whose texture is missing and an item with no model both fail
  `missing_texture` and come out `not-renderable` alike. A missing file hidden in a reason the graph
  cut short ("and N more") is not seen; the trim rule reads names, not atlases.
- **Reversible**: a view; nothing is written.

### D-227 — Diagnostics, the game's logs and Fabric's launch errors

**Status: Accepted (wave U6B, 5 December 2026).** The "Copy diagnostics" and "access to the logs"
of U6B.

- **Context.** A modded launch can fail where the checks cannot see (D-222). The user needs the
  game's log, and a report to share on a forum or in an issue that holds no personal data.
- **Decision.**
  - **Diagnostics** (`workflows/environmentDiagnostics.ts`, `environment.diagnostics`,
    `mas environment diagnostics`): plain English text, at most 1 MiB: the versions (application,
    Minecraft), the agent family, its loader and the Java, the packs, each mod with its file,
    SHA-256, version, declared dependencies and nested jars, the checks with their sentences
    (`describeModCheck`), the instance, and the last lines of the instance's `logs/latest.log`
    filtered to Fabric Loader's lines and the errors (`minecraft/fabricLog.ts`, `fabricLogTail`: 200
    lines at most, from the last 512 KiB of the log, then at most 256 Ki characters). The
    user's home folder is written `~` and the data folder `<data>`. The window's **Copy diagnostics**
    copies it (writing to the clipboard is the one permission the window has, ARCHITECTURE 7).
  - **The logs folder.** `logFolder` is the instance's `logs/` folder, null before its first launch;
    `shell.openFolder` and `paths.folder` take the target `environment-logs` with the collection,
    refused with `environment-not-launched` when the environment's instance was never launched.
  - **Fabric's launch errors.** Fabric Loader refuses a launch (mods it cannot resolve, a mixin it
    cannot apply) without a crash report: it logs the error into the instance's `logs/latest.log` and
    exits. When the game ends that way, `minecraft/gameProcess.ts` reads the end of that log, if it
    was written during this launch (`readLogTail`, at most 512 KiB), and `readFabricLog` classes what
    Fabric Loader 0.20.1 writes there, from its own formats: the loader and game versions
    (`Knot.init`), the mod tree (`dumpModList`), and its errors (`FABRIC_LOG_ERROR_KINDS`: incompatible
    mods, a missing dependency or one at the wrong version or not loadable, `breaks`, a duplicate mod,
    a mixin that fails to apply or prepare, `mixin-config` for one Mixin config name used by two mods
    (an uncaught "Non-unique Mixin config name … used by the mods A and B", thrown by
    `FabricMixinBootstrap`), a class for a later Java (read only in ERROR and FATAL entries), a mod
    that crashed on startup, discovery, a failed start, another loader error), each with the mod it
    names. The most precise error (a missing dependency rather than "incompatible mods") becomes the
    crash evidence of the session (`CrashEvidence` of kind `fabric-loader`, its sentence at most 500
    characters). The log is read only when the game ended on its own: after a forced stop (a
    cancellation, a timeout) the evidence is never taken from it. The detail lines of a resolution
    follow the JVM's locale: only the root English ones are classed; in another language the header
    still names the failure.
  - **Saying it.** The engine turns such a failure into the error `fabric-launch-refused`, with the
    loader's sentence, the log in the detail and the cause. `mas` (`renderFailureMessage`) says that
    Fabric Loader refused to start the game, quotes its sentence, says that running it again changes
    nothing until the mods are fixed (remove or replace the mod the loader names, or import what it
    needs), and points to `mas environment diagnostics` or **Copy diagnostics**; any other failure
    keeps "run the same command again". In the trial, a mod with a missing mixin class passed the
    checks, and the game, refused by Fabric Loader, ended 7.0 s after its launch (9.7 s for the whole
    command) with the loader's own sentence.
  - **No error window: `-Dfabric.noGui=true` on every Fabric launch**, with or without mods
    (`session/gameLauncher.ts`, `loaderJvmArgs`). On a refusal, `FabricLauncherBase` logs the error
    then calls `FabricGuiEntry.displayError`, which, unless `fabric.noGui` is set (or `CI`, or a
    headless system), opens a Swing window and waits for it to be closed before `System.exit(1)`.
    The game is started with its windows hidden, so the session would wait for its 120 s timeout.
    `fabric.noGui` is read nowhere else than in `displayError`, so a launch that works is unchanged
    and the images of every collection, with or without mods, are the same (I-1); the trial found
    the vanilla and packs collections identical after the wave. `java.awt.headless` was refused: it
    changes AWT for the old versions. The Ornithe families do not get the flag: they take no mod.
- **Alternatives refused.** *Sending logs anywhere*: the engine has no network access beyond the
  allow-listed downloads; the user copies the text. *The whole log in the diagnostics*: long, and it
  may name more of the computer; the filtered tail is enough, and the folder is one click away.
- **Limits.** `~` and `<data>` replace the paths Cubefolio knows; anything else a mod writes into the
  log lines kept is quoted as written. A Fabric failure in a form `fabricLog.ts` does not know ends
  as "the game exited with code 1", its cause left in the log. A refused Ornithe launch would still
  wait for the timeout (no mods run there). A logs folder is the shared instance's for a collection
  without an environment.
- **Reversible**: a view; nothing is written.

### D-228 — NeoForge versions, families and agents

**Status: Accepted (wave U6C, 5 December 2026).** The "new agents built for NeoForge per version
family" of U6C (`docs/MAJOR_UPDATE_PLAN.md`, section 6).

- **Context.** A NeoForge mod runs only in a game started by NeoForge, so a collection with NeoForge
  mods needs a capture agent that NeoForge loads. The agents of 1.20.5 and later are written in
  Mojang's names (`loom.officialMojangMappings()`, or the unobfuscated 26.x game). NeoForge runs the
  game in Mojang's names from 1.20.5 on: its installer renames the client with Mojang's mappings up
  to 21.8, and the 26.x game ships unobfuscated; NeoForge's own compiled classes of 20.6.144 and
  21.1.268 call the game in those names (read with `javap`), and its own mixin configuration declares
  no refmap. Before 1.20.5 NeoForge runs the game in other names, which no Cubefolio agent is written
  in. NeoForge's `maven-metadata.xml` (read on 5 December 2026, last updated 2 December 2026) lists
  stable releases for 1.20.2, 1.20.4, 1.20.6, 1.21, 1.21.1, 1.21.3, 1.21.4, 1.21.5, 1.21.8, 1.21.10,
  1.21.11, 26.1.2, 26.2 and 26.3, and only beta releases for 1.20.3, 1.20.5, 1.21.2, 1.21.6, 1.21.7,
  1.21.9, 26.1 and 26.1.1.
- **Decision.**
  - **Versions.** NeoForge is offered on a version that has both a Fabric agent of a family compiled
    against Mojang's names (1.20.5 and later) and a stable NeoForge release, each pinned to the latest
    stable release published by 2 December 2026:

    | Minecraft | NeoForge | FancyModLoader | NeoForge family |
    |---|---|---|---|
    | 1.20.6 | 20.6.144 | 3.0.45 | `neoforge-1.20.5-1.21.1` |
    | 1.21 | 21.0.167 | 4.0.23 | `neoforge-1.20.5-1.21.1` |
    | 1.21.1 | 21.1.268 | 4.0.45 | `neoforge-1.20.5-1.21.1` |
    | 1.21.3 | 21.3.100 | 5.0.8 | `neoforge-1.21.2-1.21.4` |
    | 1.21.4 | 21.4.161 | 6.0.18 | `neoforge-1.21.2-1.21.4` |
    | 1.21.5 | 21.5.101 | 7.0.13 | `neoforge-1.21.5-1.21.11` |
    | 1.21.8 | 21.8.57 | 9.0.18 | `neoforge-1.21.5-1.21.11` |
    | 1.21.10 | 21.10.64 | 10.0.32 | `neoforge-1.21.5-1.21.11` |
    | 1.21.11 | 21.11.48 | 10.0.36 | `neoforge-1.21.5-1.21.11` |
    | 26.2 | 26.2.0.95 | 11.0.16 | `neoforge-26` |
    | 26.3 | 26.3.0.119 | 12.0.17 | `neoforge-26` |

    The FancyModLoader (FML) column is the loader each installer's `version.json` lists. Not offered:
    NeoForge before 1.20.5 (1.20.2, 1.20.4), the versions with only beta releases (1.20.5, 1.21.2,
    1.21.6, 1.21.7, 1.21.9), 26.1.2 (Cubefolio has no 26.1 agent: `fabric-26` starts at 26.2) and
    the 26.4 snapshots (no NeoForge release).
  - **Families.** `neoforge-1.20.5-1.21.1`, `neoforge-1.21.2-1.21.4`, `neoforge-1.21.5-1.21.11` and
    `neoforge-26` (`NEOFORGE_FAMILIES`, `minecraft/families.ts`), one standalone Gradle build each under
    `agents/adapters/`, with the version bounds of the Fabric family of the same name. Each compiles the
    Fabric family's own source folders (`src/main`, the variants, the layers): only the loader entry
    differs. The Fabric client entry, its bridge, `fabric.mod.json` and `mas_agent.properties` are
    excluded by path; the NeoForge build adds `NeoForgeClient` (`@Mod(value = "mas_agent", dist =
    Dist.CLIENT)`, inert without `mas.port` and `mas.token`, as the Fabric entry),
    `META-INF/neoforge.mods.toml` and its own properties. The bridge is **generated** from the Fabric
    family's by the `neoforgeBridge` task, three lines changed (NeoForge's mod list gives the loader
    version, `game.loader` is `neoforge <version>`); a change of those lines in the Fabric file fails
    the build instead of drifting. `render_revision` must equal the Fabric family's (checked by the
    build): same code, same images. Build: ModDevGradle 2.0.149 (`net.neoforged.moddev`, from
    `maven.neoforged.net`), the Fabric builds' Gradle 9.9.3 wrapper, JDK 25 for the compiler and
    ModDevGradle's NeoForm tasks, `options.release` the game's Java. The jar is not remapped and the
    mixins need no refmap: ModDevGradle has no reobfuscation task, and the game names the mixins
    target are the runtime names. Details: `agents/README.md`, "NeoForge agents".
  - **One NeoForge-only mixin.** NeoForge 20.6 to 21.5 patch `ChestRenderer.render` to call a new
    `getMaterial(T, ChestType)` that holds the call the Fabric `ChristmasChestMixin` modifies; the
    first 1.21.1 launch stopped at the title screen (`InvalidInjectionException … expected 1
    invocation(s) but 0 succeeded`). `neoforge-1.20.5-1.21.1` and `neoforge-1.21.2-1.21.4` carry their
    own `ChristmasChestMixin` of the same name, the same `@ModifyArg` on `getMaterial`; the Fabric file
    is excluded there, the mixins list is unchanged. The 1.21.5 and later families apply the Fabric
    mixin unchanged.
  - **Manifest.** An agent entry has `loader.kind` `neoforge` and `loader.version` the pinned release
    (`AGENT_LOADERS` gains `neoforge`). A version has at most one agent per loader: its own (Fabric or
    Ornithe) and at most one NeoForge agent; `scripts/build-agents.mjs` (`checkClaims`) and
    `loadAgentCatalog` both refuse two. `AgentCatalog.choose(v)` keeps choosing the version's own
    agent; `choose(v, 'neoforge')` chooses the NeoForge agent, only for a collection whose mods are
    NeoForge mods (`profile.modLoader`, D-231), and refuses a version without one before any download,
    naming the NeoForge family; it never falls back to the Fabric agent. `agentsOf(v)` lists both, for
    the views (`ModSupport.loaders`). The instance presets of `options.txt` give each NeoForge family
    the options of its Fabric family.
  - **Listed after a real trial**, as every agent: a version is in `agents.json` only once a real
    trial proved its NeoForge agent.
  - **Scripts started through a junction run.** A script compared `process.argv[1]` with
    `import.meta.url`, which Node resolves through links and junctions: started through a junction,
    `build-agents.mjs` did nothing and exited 0, a hidden failure
    (I-8). `scripts/isScript.mjs` compares both real paths; `build-agents.mjs`, `check-product.mjs`,
    `release/generateNotices`, `inspect`, `makeIcon`, `stageAgents` and the release scripts' shared
    `runAsScript` (`release/lib/common.mjs`) use it (`buildAgents.test.ts`, through a real junction).
- **Proof.** `npm run agents:build` (JDK 25.0.5): 105 builds successful (`common` and 104 jars),
  "Agents manifest: 104 agent(s)"; the 93 Fabric and Ornithe entries are identical to the manifest
  before the wave, SHA-256 and size included: no Fabric source changed. A development launch of each
  of the 11 versions (`runClient`, the game's Java) reached the title screen with `mas_agent` loaded,
  the agent inactive (no session properties), and no mixin error; the transformed classes were
  exported (`-Dmixin.debug.export`) to see which mixins applied. The 11 jars add 3,072,929 bytes to
  the installer (271 to 288 KB each). Real captures of the 11 versions (5 December 2026, `mas update
  preview`, a test mod of the wave's own source overriding `diamond_block` and adding an item): on
  every version the mod's texture shows and its item renders, every other image is byte-identical to
  the same collection drawn with an asset-less mod, and no version was withdrawn. 2,461 to 2,910
  elements per version at 64 px, generated in 40 to 62 s (vanilla 42 to 61 s). Images that differ
  from vanilla: D-234.
- **Alternatives refused.**
  - *One NeoForge agent per version from a separate code base*: the images of a NeoForge collection
    would come from other render code than the Fabric collection's of the same version.
  - *NeoForge before 1.20.5*: a new family per range in another naming, for an older ecosystem;
    left out, as Ornithe mods were in U6B (D-219).
  - *Beta releases*: a beta can change before its stable release, and a collection would depend on
    it.
- **Limits.** Two mixins could not be seen applying at the title screen because their target class
  loads later: `NeedleRestMixin` (1.20.6 to 1.21.3: `ItemProperties.getProperty`, present unchanged in
  the patched game jar of 20.6.144, 21.0.167, 21.1.268 and 21.3.100, read with `javap`) and
  `LevelLightMixin` (26.2, 26.3: `LightCoordsUtil.getLightCoords`, whose body NeoForge patches, its
  signature unchanged). Both are `required` with `defaultRequire 1`: a failure stops the game at the
  class's first load. The real captures show them applied: on every version the compass, clock,
  recovery compass, chests, glowstone and sea lantern images are byte-identical to vanilla, and up to
  1.21.8 FML's `debug.log` names each mixin applied (`NeedleRestMixin`, `LevelLightMixin`,
  `ChristmasChestMixin`); FML 10 and later (1.21.10 onwards) writes no `debug.log`, so there the proof
  is the required mixins on classes that were drawn and the identical pixels. The captures ran on 5
  December, outside the Christmas dates, so the chest pixels prove that the mixin applied, not its
  effect on those dates. The shared `Draw.java`
  (1.21.9 and later) calls `ItemBlockRenderTypes.getRenderType(BlockState)`, which NeoForge deprecates
  because it ignores a render type a mod declares in its block model (`render_type` in the model
  JSON): vanilla blocks are unchanged, but a NeoForge mod block whose model alone asks for
  `translucent` is drawn with the cutout sheet in a block view (read in the code, not tried: no
  translucent mod block was captured). The pinned releases are not updated by themselves:
  `docs/MAINTENANCE.md`, section 11.
- **Reversible**: yes; a family removed from `agents.json` makes its versions refuse NeoForge mods
  (`mods-not-supported`), and nothing else changes.

### D-229 — Forge is not supported

**Status: Accepted (wave U6C, 5 December 2026).** Answers "then Forge only if needed" of U6C
(`docs/MAJOR_UPDATE_PLAN.md`, section 6).

- **Context.** The plan put Forge after NeoForge and only if needed, recalling that D-02 rejected old
  Forge for the capture agents (ForgeGradle 2 abandoned, 1.8.9 and 1.12.2 mods uncertain to compile).
  Forge (MinecraftForge) and NeoForge are two loaders since NeoForge was forked from it: a Forge mod
  declares itself in `META-INF/mods.toml`, which NeoForge has not read since it moved to
  `META-INF/neoforge.mods.toml`. In every FancyModLoader read (3.0.45 to 12.0.17) a jar with only
  `mods.toml` is skipped with the warning "File … is for Minecraft Forge or an older version of
  NeoForge, and cannot be loaded" (seen in a development launch of NeoForge 21.1.268). Rendering Forge
  mods would take, for Forge itself, everything this wave built for NeoForge: an installer with its
  own processors, hosts outside the allow-list to review (D-37), one agent family per version range
  built with Forge's tooling and proved in the real game, a reader of `mods.toml` and its rules, and
  the checks of its loader.
- **Decision.**
  - **Done.** A jar whose descriptor is `META-INF/mods.toml` alone is recognised and refused at
    import: `loader-not-supported`, loader `forge`, with the mod id read from the file, so that the
    screen and `mas` say "a Forge mod, not supported" with its name rather than "not a mod" (D-220).
    Nothing of it is kept. A jar with both `mods.toml` and `neoforge.mods.toml` is a NeoForge mod (the
    file NeoForge reads). The refusal says that Cubefolio loads Fabric and NeoForge mods, not Forge
    mods (the store's message, and the window's `errors.json` `loader-not-supported`).
  - **Not done.** No Forge installer, no Forge host, no Forge agent, no reading of `mods.toml`
    dependencies, no Forge checks: no collection renders with Forge mods, on any version.
  - Forge comes back only by a new decision, when the owner needs a Forge-only mod: it would follow
    this wave's path (hosts reviewed, installer read from its sources, agents per family, real
    trials).
- **Alternatives refused.**
  - *Loading Forge mods with NeoForge*: NeoForge refuses them itself (above).
  - *Forge for 1.8 to 1.12.2*: the case D-02 rejected; Ornithe already renders those versions, and
    their mods are another ecosystem (D-219).
- **Limits.** A mod made for a NeoForge release before 1.20.5, whose mods still declared themselves
  in `mods.toml`, is named "Forge" too: from its file alone it cannot be told from a Forge mod, and the
  NeoForge releases Cubefolio runs (20.6 and later) refuse it as well.
- **Reversible**: yes, by a decision that adds the loader.

### D-230 — NeoForge mod import

**Status: Accepted (wave U6C, 5 December 2026).** Extends the store of D-220 to NeoForge jars.

- **Context.** A NeoForge mod declares itself in `META-INF/neoforge.mods.toml`, a TOML file
  FancyModLoader reads with NightConfig, and nests other jars through Jar-in-Jar
  (`META-INF/jarjar/metadata.json`), mods and plain libraries alike. As for Fabric (D-220), the jar is
  untrusted input that runs code once launched, and Cubefolio must read what it declares, as the
  loader reads it, before any launch.
- **Decision.**
  - **Same store.** `<data>/environments/mods/<sha256>.jar` and `.json`, nested jars under `nested/`
    by SHA-256, the same import (copy, hash, check, rename), the same limits (`MOD_IMPORT_LIMITS`,
    `MAX_NESTED_DEPTH` 4, `MAX_NESTED_JARS` 512) and refusals; archives only through `openArchive`,
    paths through `safeJoin`, writes atomic.
  - **Record `mas.mod` 1.1** (`NeoForgeModRecordSchema`): `loader: "neoforge"` and `neoforge` (the
    language loader and its range, the license, every `[[mods]]` entry with its dependencies, the
    number of mixin configurations and access transformers); each nested jar with its `jarJar` entry
    and its own `neoforge` metadata, or null for a plain library. A Fabric record is still written
    1.0, byte for byte as U6B wrote it (`modRecordText` keeps U6B's key order): the version 1.1 makes a
    U6B application call a NeoForge record unreadable instead of launching it with Fabric. Format:
    `docs/ASSET_FORMAT.md`, A.8.
  - **Descriptor.** `META-INF/neoforge.mods.toml` only, as every FML from 3 to 12
    (`JarModsDotTomlModFileReader`). Its reader (`environments/neoforgeModsToml.ts`) is Cubefolio's
    own strict reader of TOML 1.0 (no TOML library), with FML's rules on top (`ModFileInfo`,
    `ModInfo`, `ModInfo.ModVersion`): `modLoader`, `loaderVersion` and a non-blank `license` required,
    `[[mods]]` non-empty, the mod id pattern, a version that starts with a digit, `type`
    case-insensitive with `required` by default, the old `mandatory` key ignored (FML reads it
    nowhere), `ordering` and `side` exact, an absent range kept as FML's `" "` (any version). A TOML
    error is `invalid-mod-metadata` with the field or the line.
  - **`${file.jarVersion}`** is replaced by the manifest's main attribute `Implementation-Version`,
    or `0.0NONE` without one (`ModFile`); another `${file.<key>}` by the file's `properties`;
    `${global.*}` is refused (only the game fills it in).
  - **Jar-in-Jar.** `META-INF/jarjar/metadata.json` is read at every level, within U6B's limits; each
    entry is checked (identifier, version, a range Maven reads, a jar path that `safeJoin` accepts). A
    listed jar that is absent, unreadable or has an unsafe path, or an unreadable metadata file,
    refuses the whole jar (`nested-jar`). `FMLModType` in a manifest must be `MOD`, `LIBRARY` or
    `GAMELIBRARY`.
  - **Two loaders in one jar.** A jar with both `fabric.mod.json` and `neoforge.mods.toml` is refused
    `several-loaders`: which loader would launch it is not the user's choice to guess, and a list must
    hold mods of one loader (D-231).
  - **Java.** `classVersion` as D-221, over the jar and every nested jar, libraries included (their
    classes load).
  - **Text from the jar**: names and descriptions lose their bidirectional and invisible characters,
    as D-222.
- **Proof.** The reader was compared with FML's own classes (3.0.45, 4.0.45, 6.0.18 and 12.0.17,
    NightConfig 3.6.4 to 3.9.0) on 189 test files: 84 accepted by both, every field equal except three
    expected differences; 78 refused by both; 18 refused by Cubefolio and by at least one FML era; 9
    refused by Cubefolio although every FML accepts them (Limits); **none accepted by Cubefolio that an
    FML refuses**. NeoForge's own 11 universal jars: 10 read alike in every field, 20.6.144 refused
    by both (`${global.neoForgeVersion}`). The wave's 28 test jars (built from Cubefolio's own
    sources, `mods/README.md` of the trial) gave the expected results, including the Forge jar
    (`loader-not-supported`), the two-loader jar (`several-loaders`) and a jar whose metadata names
    `../evil.jar` (`nested-jar`): FML 4.0.45 itself loads that path, resolved inside the jar's file
    system to its root, so the refusal is Cubefolio's own protection.
- **Alternatives refused.**
  - *A TOML library*: one more dependency reading untrusted text, and its edge cases would be its
    own, not NightConfig's; the comparison above decides instead.
  - *Skipping a missing nested jar, as FML does*: the store would keep a mod that cannot be checked.
- **Limits.** Cubefolio refuses nine forms every FML accepts: a lone CR (two cases), CR CR LF, an
  integer beyond 64 bits, a dotted key extending a `[header]` table, `mods=[]` followed by `[[mods]]`,
  an `ftp:` update URL, a dependency id outside the contract, `${global.*}`. It requires `modLoader`
  and `loaderVersion` for every era, where FML 7 and later default them. A mod id with dots is
  refused at import (`neoforgeModsToml.ts`): FML 5 and later accept it, FML 3 and 4 (NeoForge 20.6 to
  21.1) refuse it at launch. The store keeps one record per jar, whatever the version, so the import
  takes the strictest reading; accepting these forms would need a check against the FML of each
  collection's version. Real mods write `modLoader` and `loaderVersion`, and NeoForge's own
  `neoforge.mods.toml` (`${global.neoForgeVersion}`) is never imported.
- **Reversible**: yes; a kept jar no collection uses costs only its disk space.

### D-231 — Checks with NeoForge's rules, one loader per collection

**Status: Accepted (wave U6C, 5 December 2026).** The checks of D-222, for NeoForge mods.

- **Context.** FancyModLoader resolves the mods when the game starts. Read in its sources (3.0.45 to
  12.0.17): `UniqueModListBuilder` keeps one file per mod id; `ModSorter.verifyDependencyVersions`
  checks every dependency whose `side` matches the client (`SERVER` is skipped): a required one absent
  or out of range is an error, an optional one present out of range is an error, an incompatible one
  present in range is an error, a discouraged one present in range is a warning; `ModSorter.sort`
  refuses an ordering cycle; `LanguageProviderLoader` refuses a `loaderVersion` the language loader
  does not meet. Any error leaves only `minecraft` and `neoforge` loaded, and the game shows an error
  screen (D-233). Versions are Maven versions and ranges (`maven-artifact` 3.8.5 up to FML 5, 3.9.x
  and 3.10.0 after).
- **Decision.**
  - **One loader per collection.** `collection.json` 1.3 adds `profile.modLoader: "neoforge"`, written
    only with mods (`collectionFormatVersion`); a collection with Fabric mods stays 1.2, byte for
    byte, and one without mods never has the key (`collectionModLoader(profile)` reads `fabric` then).
    `environment.set` takes the loader from the records of the new list: all NeoForge gives
    `neoforge` and 1.3; all Fabric, no key and 1.2; both is refused (`EnvironmentError` `mod-checks`,
    the mods of the other loader reported `wrong-loader`), nothing written or approved. A change of
    the packs alone keeps the loader. A U6B application refuses to change a 1.3 collection
    (`newer-format`), so it never launches NeoForge mods with Fabric.
  - **The agent follows the loader.** A collection with NeoForge mods is prepared with the version's
    NeoForge agent (`prepareVersion(services, v, { loader: 'neoforge' })`); the workflow refuses a
    game whose agent family is not `neoforge-*` for such a collection (`assertLoader`), and any other
    collection keeps its agent exactly as before.
  - **`checkMods(entries, game, 'neoforge')`** (`environments/neoforgeChecks.ts`) reproduces FML's
    rules: Maven versions and ranges ported from `maven-artifact` (`environments/mavenVersions.ts`, the
    3.8 and 3.9 dialects, chosen by the FML version); the version support matrix (on 1.21.1 with FML 4
    to 7, `minecraft` also counts as 1.21 and `neoforge` as 21.0.166; on 1.21.8 with FML 9 to 12, as
    1.21.7 and 21.7.26-beta); `0.0NONE` meeting every range, as in FML; the built-in mods `minecraft`
    (the version) and `neoforge` (the pinned release) (`NEOFORGE_BUILTIN_MOD_IDS`) and the agent's
    `mas_agent`; Jar-in-Jar selection (candidates from every depth and NeoForge's own nested jars,
    grouped by Maven group and artifact, ranges intersected: no common version is a
    `dependency-version` error); `loaderVersion` against the `javafml` version FML reports (the full
    FML version, `4.0.45`, up to FML 9; `<major>.0` from FML 10); class version against the version's
    Java (D-221); ordering edges between mods (not between files: two mods of one jar can be
    ordered, and only a mod's constraint on itself is skipped, as `ModSorter` builds its graph of
    `ModInfo`) and their cycles.
  - **Codes.** The checks of D-222 keep their meaning; four are new (`MOD_CHECK_RULES`):

    | Code | Level | Effect | When |
    |---|---|---|---|
    | `wrong-loader` | error | no launch | A mod is for another loader than the collection's (a Fabric mod with NeoForge mods, or the reverse) |
    | `incompatible` | error | no launch | An `incompatible` dependency names a mod of the environment at a version in its range |
    | `discouraged` | warning | may differ | A `discouraged` dependency names a mod of the environment at a version in its range: FML loads both and warns |
    | `dependency-cycle` | error | no launch | The `ordering` constraints form a cycle: FML refuses to sort the mods |

    For NeoForge, `loader-version` covers the `neoforge` dependency and `loaderVersion`;
    `minecraft-version` the `minecraft` dependency; `dependency-version` a dependency present out of
    range (an optional one included) or a Jar-in-Jar conflict; `mods-not-supported` a version without
    a NeoForge agent. The check sentences name the loader (`describeModCheck(check, loader)`).
- **Proof.** The Maven port was run against `maven-artifact` 3.8.5 and 3.9.9 (3.9.16 and 3.10.0
    give the same output as 3.9.9): 94 versions compared pairwise, 67 range specifications against
    every version, 15 range intersections, every cell equal. The checks of the wave's 28 test jars
    matched the FML 4.0.45 log of a development launch of each (`Missing or unsupported mandatory
    dependencies`, `Incompatibilities between mods`, `Conflicts between mods`, `Mod Sorting failed`,
    `Missing language javafml version [99,) … found 4.0.45`), with two deliberate differences (Limits).
    Real refusals through `mas` on 1.21.1 (5 December 2026): a Fabric mod with a NeoForge mod
    (`wrong-loader`, nothing written), a renderer replacement at the top level and nested in
    Jar-in-Jar (`renderer-replaced`) and a missing dependency (`missing-dependency`) were refused
    before any launch, no instance created. In the application (1.21.1, 5 December 2026), a Fabric mod
    imported into a NeoForge list was kept but not added, and added by hand it was a `wrong-loader`
    error with Save disabled; a refused generation was tried through `mas` only.
- **Alternatives refused.**
  - *Running FML's sorter in the engine*: Java and the game are needed; the rules are few, read from
    its code and reproduced, as U6B did for Fabric Loader.
  - *Mixing loaders in one collection*: one game runs one loader.
- **Limits.**
  - Two top-level jars with the same first mod id are a `duplicate-mod` error; FML keeps the newest
    silently (and errs only when the id is a second `[[mods]]` entry of another file).
  - Among several Jar-in-Jar candidates in range, Cubefolio takes the newest; FML the first of a
    `HashMultimap`, an order Cubefolio cannot reproduce.
  - A class for a later Java is a `class-version` error; FML 4 only logs a scan error for it and never
    constructs the mod, which then fails later in the game.
  - `[features]` (`javaVersion`, `openGLVersion`) are read but not checked against the game. The
    agent's own version is not checked (a `version-not-checked` note when a range names it).
  - What the declarations do not say is seen only at launch (D-233): a mixin whose target method is
    missing stopped the test game with exit code 1 in about 3 s; one whose target class is missing is
    only a warning in FML's log.
- **Reversible**: yes.

### D-232 — Renderer-replacing mods on NeoForge

**Status: Accepted (wave U6C, 5 December 2026).** Extends D-223.

- **Context.** NeoForge has its own mods that replace the game's renderer: Embeddium and its forks,
  and the NeoForge builds of Sodium and Iris. What they draw is not the version's own rendering (I-1).
- **Decision.** `RENDERER_REPLACING_MOD_IDS` gains `xenon` and `celeritas`; `embeddium`, `rubidium`,
  `magnesium` and `oculus` were already listed, and Sodium and Iris for NeoForge use the ids `sodium`
  and `iris`. A NeoForge mod with one of these ids, as a top-level `[[mods]]` entry or inside a nested
  jar at any depth (selected by Jar-in-Jar or not), gives `renderer-replaced`, an error before any
  launch.
- **Proof.** The test jars `embeddium-like.jar` (id `embeddium`) and `nests-embeddium.jar` (the same id
  only through Jar-in-Jar) are both refused `renderer-replaced`, the second with its nested path. In a
  development launch FML loads both: the refusal is Cubefolio's.
- **Limits.** As D-223: the list is by id, and a renderer published under another id is not caught.
- **Reversible**: yes.

### D-233 — NeoForge installation and launch

**Status: Accepted (wave U6C, 5 December 2026).** The "new loader installer" and "new hosts
reviewed" of U6C.

- **Context.** Unlike Fabric, NeoForge is not a profile to download: its installer jar
  (`net.neoforged:neoforge:<v>:installer`; `legacyinstaller` 3.0.48 in the 21.1 and 26.3 ones) carries
  an `install_profile.json` whose **processors** build the patched game at installation, and a
  `version.json`, the launcher profile. Three eras of client processors: (a) 20.6 to 21.8: MCP_DATA,
  DOWNLOAD_MOJMAPS, MERGE_MAPPING, jarsplitter, AutoRenamingTool, binarypatcher; (b) 21.10 and
  21.11: DOWNLOAD_MOJMAPS and PROCESS_MINECRAFT_JAR; (c) 26.x: PROCESS_MINECRAFT_JAR only. Of their
  code, only `DownloadMojmaps` opens a URL, and it copies Mojang's mappings without checking any
  SHA-1. No profile declares `outputs`, so the official installer verifies none of what the processors
  write. And a launch FML refuses never ends by itself: up to 21.8 the game shows NeoForge's error
  screen and waits for a click, FML 10 and 11 open an error window that waits until closed, and only
  FML 12 with the environment variable `CI` prints the error and exits (`FatalErrorReporting`).
- **Decision.**
  - **Host.** `maven.neoforged.net` joins `OFFICIAL_HOSTS` (eleven hosts, D-37 amended): the installer
    jar, verified by the SHA-1 of the `.sha1` file next to it on the same host (D-31), and the
    libraries the profiles list, each with its SHA-1 and size (every entry of the 11 profiles has
    them; the others are on `libraries.minecraft.net`). Every file goes through the `Downloader`.
  - **Installation** (`minecraft/neoforgeInstaller.ts`, `installNeoForgeProfile`, step 2 of
    `installGame`), into the store only, never a Minecraft installation (I-3): the installer jar; its
    two JSON files read through `openArchive` and validated (the profile's `inheritsFrom` the game
    version, a safe id `neoforge-<v>`); the vanilla client jar and every install-profile library;
    **DOWNLOAD_MOJMAPS replaced**: Cubefolio downloads the version's `client_mappings` from Mojang's
    version file with its SHA-1 and size and writes it where the processors expect it; the other client
    processors planned exactly as `PostProcessors.process` does (data values, tokens, sides; ported
    from its sources) and run one by one with the version's Mojang Java (`java -cp <jar;classpath>
    <Main-Class of the jar> <args>`, no shell, 20 minutes at most each, its output appended to
    `mas-neoforge-processors.log`). Only known tools and tasks run (installertools MCP_DATA,
    MERGE_MAPPING, PROCESS_MINECRAFT_JAR; jarsplitter; AutoRenamingTool; binarypatcher); anything else
    is refused (`NeoForgeInstallError`); Java's proxies point at `127.0.0.1:9` as a second guard; an
    argument outside the store, or an output outside `libraries/`, is refused. Each output is recorded
    with its size and SHA-256 in `versions/neoforge-<v>/mas-neoforge-install.json`, and
    `mas-loader-profiles.json` gains `neoforge/<mc>/<v>` **last**: an entry means a complete install.
    An install whose record matches (same processors, every output at its size and SHA-256) runs
    nothing again; the install status (no network, no hashing) requires the record and every recorded
    file at its size.
  - **Instances.** A NeoForge instance (the `neoforge-*` family in its folder name) follows
    FancyModLoader's rule for `mods/` (`ModsFolderLocator`: the names whose lower-cased form ends with
    `.jar`, hidden files included, not recursive): the agent and the environment's mods are synchronised
    as in D-223, and only what FML would load is removed. `config/fml.toml` (`earlyWindowControl =
    false`: no early loading window, whose error display waits; `versionCheck = false`: NeoForge's
    update check would contact every mod's update URL) and `config/neoforge-client.toml`
    (`showLoadWarnings = false`: warnings are logged, not shown on a screen that waits) are written
    whole before each launch, per Minecraft version (`neoforgeConfigFiles`, the 11 versions of D-228;
    any other version is an `InstanceError` before the folder is made), as the text NeoForge itself
    saves for that release, comments included (FML compares them and "corrects" a file without them,
    keeping a `.bak` copy from FML 4). They are rewritten only when their text differs (line ends
    aside), atomically. NeoForge 20.6 reads `showLoadWarnings` in a `[client]` table, where it is
    written. From FML 4.0.45 `fml.toml` holds `dependencyOverrides = {}`, as FML saves it (left out,
    FML finds its own file incorrect at every load); an override another hand wrote is replaced, so
    FML never loads another set than the one checked. `options.txt` lists `mod_resources` (D-234).
  - **Launch.** Up to 21.8 NeoForge starts with BootstrapLauncher, which makes a module of every
    classpath entry not named by `-DignoreList`: the vanilla client jar xmcl puts on the classpath is
    named there by the profile's `${version_name}.jar` (xmcl gives it the game version), and
    `checkIgnoredGameJar` refuses the launch if that agreement ever breaks. From 21.10 FML's own
    `GameLocator` sets an unmodified client jar on the classpath aside.
  - **A refusal ends the launch in seconds.** `startGame` with `loader: 'neoforge'` reads
    `logs/latest.log` and the game's output as they grow (every 500 ms); once a line FML writes only
    when it refuses appears (`minecraft/neoforgeLog.ts`, `readNeoForgeLog`, from FML's own formats:
    the sorter's lines, duplicate mods, the language loader, "Error during pre-loading phase",
    "Failed to start FML", mod construction and mixin failures, NeoForge's crash report line), FML is
    given 1 s to finish writing, then the game is stopped and the session ends with crash evidence of
    kind `neoforge-loader` and FML's own sentence (at most 500 characters). From NeoForge 26.3 (FML 12,
    checked in its code) `CI=true` is also set, so FML prints and exits by itself; it is not set for
    older releases, whose code was checked not to read it. A stop for any other reason is never read
    as a refusal. The diagnostics of a NeoForge collection name NeoForge and FancyModLoader and keep
    FML's lines of the log (`neoforgeLogTail`).
- **Proof.** Real installation with the official hosts (game caches copied, the game not launched):
  1.21.1 with 21.1.268, 42.7 s the first time, 57 requests, 55 files and 35,880,289 bytes downloaded,
  5 processors run, 102,257,971 bytes added to the store; the second time 2.1 s, no request, no
  processor. 1.21.11 with 21.11.48: 9.9 s, 33 requests, one processor, 62,799,422 bytes added.
  Only `piston-meta.mojang.com`, `maven.neoforged.net`, `libraries.minecraft.net` and
  `piston-data.mojang.com` were contacted; `maven.neoforged.net` answered without redirect. The
  installer's SHA-1 (`616fbe33…` for 21.1.268) equals the published `.sha1`. Real launches of
  1.21.1 with NeoForge 21.1.268 and the `neoforge-1.20.5-1.21.1` agent, outside the application:
  without mods the agent said hello in 13.7 s and the session was ready in 48 s; a missing
  dependency, a Minecraft range not met, an ordering cycle, two incompatible mods and a language
  loader too new were each refused with FML's sentence and the game stopped 3.7 to 4.8 s after the
  start; a mixin that fails makes the game exit by itself (8.8 s) and the refusal is read after the
  exit; two discouraged mods and a `mods.toml`-only jar started without any waiting screen
  (`showLoadWarnings = false`). Unit tests cover the 26.3 path (`CI`) and the 21.10+ sentence
  "Failed to start FML" on texts from FML, not launched. The 11 releases installed with the real
  hosts (5 December 2026, game files already present, so the figures are NeoForge's part; shared
  libraries are downloaded once, 1.20.6 first): era a (20.6 to 21.8) 11.5 to 30.2 s, 9 to 83
  requests, 5 processors, 90 to 114 MB added; era b (21.10, 21.11) 11.6 and 6.2 s, one processor,
  about 60 MB; era c (26.2, 26.3) 4.2 and 4.5 s, one processor, about 55 MB. A second install took
  0.9 to 1.3 s with no request. Only `maven.neoforged.net`, `piston-data.mojang.com` and
  `libraries.minecraft.net` were contacted. A NeoForge instance takes 8.2 MB (1.20.6 to 1.21.8) to
  34 MB (26.3, whose natives add about 17 MB), with no remapped copy of the game. Four launches of
  1.21.1 in a row: no "Correcting" in the log, no `.bak`, and the files as NeoForge saved them equal
  Cubefolio's text. One launch each of 1.20.6 and 26.3 with a mod that discourages another: the
  1.20.6 `neoforge-client.toml` holds `[client]` / `showLoadWarnings = false`, the 26.3 `fml.toml`
  `dependencyOverrides = {}`; the warning was logged and the generation went on without waiting; no
  `.bak`, and no "Correcting" for the two files Cubefolio writes (on 1.20.6, only for NeoForge's own
  `neoforge-common.toml` and `neoforge-server.toml`, created at that first launch). The application
  (1.21.1) installed NeoForge itself in about 21 s and generated 2,541 new images, 17 failed, as
  `mas` did; its instance had no `.bak` and no "Correcting". A refused launch in `mas update preview`
  (a failing mixin) ended by itself 7.5 s after the start with FML's sentence; a refused launch was
  not tried in the window.
- **Alternatives refused.**
  - *Running the official installer*: it downloads Mojang's mappings unchecked and writes a launcher
    layout of its own; Cubefolio needs every file verified and the store's layout.
  - *Waiting for the session's timeout on a refused launch*: two minutes for an error FML wrote in
    the first seconds.
  - *`CI` on every release*: no FML before 12 reads it; set where it was checked only.
- **Limits.** During the first installation trials two processors ended with exit code −1 and no Java
  error; run again alone, and in two later full installs, they ended normally. Another trial's script
  of the same day stopped `java` processes at that time, which is the likely cause; it is not proved,
  and no automatic retry was added: the install fails naming the processor and its log, records
  nothing, and the next install runs again. The install status checks the outputs' sizes, not their
  SHA-256 (an install checks the SHA-256). Removing a version from the cache removes
  `versions/neoforge-<v>/` with its record, so the next install runs the processors again.
  installertools 3.0.13 and AutoRenamingTool 2.0.11 (21.8) were allowed by name without their sources
  being read. `ModGame.fmlVersion` is never given by the engine or `mas`: the `javafml` checks use
  the pinned FML of each NeoForge release (`FML_OF_NEOFORGE`). `versions.install` installs the
  version's own agent only; NeoForge is installed at the first generation of a NeoForge collection,
  in the operation's `preparing` stage. A latest.log that the game does not roll over at the launch is
  not handled (its date must be at or after the start). A new pinned release needs its config texts
  checked again. `versions.list` warns in the engine's log when a NeoForge agent jar is missing or
  modified (`problemOf(v, 'neoforge')`), and `mas versions list` names the versions that take NeoForge
  mods in its text; `VersionsList` has no NeoForge field, so the window's list and `--json` do not
  show either. FML 10 and later write no `debug.log`.
- **Errors.** The window's engine gives `neoforge-launch-refused` ("NeoForge refused to start
  Minecraft X with the mods of the collection: " and FML's sentence; the detail says to fix the mods,
  never to run again), `neoforge-install-failed` and `neoforge-download-failed` (every attempt on
  `maven.neoforged.net`); `mas` writes "NeoForge refused to start the game:" and FML's sentence
  (`renderFailureMessage`). **Copy diagnostics** and `mas environment diagnostics` of a NeoForge
  collection read its NeoForge instance's log (`neoforgeLogTail`).
- **Reversible**: yes; the host and the files are additive, and a store without NeoForge is unchanged.

### D-234 — Mod resources on NeoForge

**Status: Accepted (wave U6C, 5 December 2026).** D-224 for NeoForge.

- **Context.** NeoForge loads every mod's `assets/` itself, no resource loader mod needed
  (`ResourcePackLoader`, 20.6 to 26.3): one pack per mod file, `mod/<ids>`, each a hidden child of the
  required pack `mod_resources`, in the order FML loads the mods; a later pack wins. Without ordering
  constraints that order is the iteration order of a Java `HashMap` keyed by mod id
  (`UniqueModListBuilder`), neither the ids' alphabetical order nor the files'. `mod_resources` is not
  fixed: absent from `options.txt`, it is inserted at the top, above the user's packs; listed, it keeps
  its place.
- **Decision.**
  - **Every NeoForge mod is a layer.** `resolveEnvironment` with the loader `neoforge` sets
    `modResourcesLoaded: true`; `openModLayers(mods, 'neoforge', context)` gives one layer per mod file
    FML loads (an imported jar, a nested mod selected by Jar-in-Jar) that holds `assets/`, named after
    the imported mod, top first in reverse load order. A plain nested library gives no layer.
  - **The load order reproduced.** `neoforgeLoadOrder` follows FML 4.0.45 step by step (discovery,
    `buildUniqueList`, Jar-in-Jar selection, `ModSorter` with its topological sort) and
    `javaHashMapOrder` emulates `HashMap.computeIfAbsent` and `merge` of the JDK 25 source
    (`String.hashCode`, the spread, a new key at the head of its bin, resizes). The agent's file and
    mod id take part (`GameAccess.modOrder`).
  - **Packs above the mods, as with Fabric.** The instance's `options.txt` lists `mod_resources` just
    above `vanilla`, below the environment's packs (`withModResources`), so a pack still wins over the
    mods. The sources of the index list NeoForge mods in layer order (D-224).
- **Proof.** The HashMap emulation matched Java 25 on 410 generated key lists (repeats and
  collisions included). Development launches of NeoForge 21.1.268 with four test mods that each
  replace `minecraft:textures/block/stone.png`: `u6c_order_b` loads before `u6c_order_a` (HashMap
  buckets 3 and 4) and `u6c_order_a` wins; the same with the files renamed (file names do not count);
  an `ordering = "AFTER"` constraint overrides the HashMap order (`u6c_order_d` over `u6c_order_c`).
  The agent's development launch listed `vanilla, mod_resources, mod/mas_agent, mod/neoforge`. A real
  launch of 1.21.1 with the agent, a pack and a mod loaded `vanilla, mod_resources, mod/…,
  file/<pack>`: the pack above the mods, and the pack kept with the agent jar as built for delivery.
  Real captures through `mas update preview` on 1.21.1: with `u6c_order_a` and `u6c_order_b` the
  game loaded `…, mod/u6c_order_b, mod/u6c_order_a, mod/neoforge` and `blocks/stone.png` is order-a's
  red; with a purple stone pack added, the pack came last and the stone is purple. The
  order was proved through `mas`, not in the window.
- **Vanilla images on NeoForge.** NeoForge's engine draws some of the game's own elements differently,
  and a NeoForge collection is drawn by it (I-1). The real captures of the 11 versions, compared with
  the vanilla collection of each (drawn by the Fabric agent), differ on 11 to 24 images per version:
  - NeoForge's `FaceBakery` patch calls `ClientHooks.fillNormal`, which gives a tilted face its true
    normal where vanilla writes the face's axis, and the agent's item and entity lighting uses those
    normals: fire, soul fire, sunflower, redstone wall torch, pitcher crop, small dripleaf, spore blossom,
    sculk sensors, lectern, mooshroom; each face uniformly lighter or darker, no alpha change; plus
    differences of 1 to 16 values on a few doors, stairs, buttons and item frames.
  - On NeoForge 21.6 to 21.11 (1.21.8, 1.21.10, 1.21.11) the blaze's rods are 1 rad apart instead of
    90°: from 21.6 NeoForge ships the game recompiled from its decompiled source, where
    `BlazeModel.setupAnim` steps the angle by 1 (`f++`). NeoForge 21.5 (binary patches only) and 26.2
    match vanilla.
  - Not traced to a patch: `entities/experience_bottle.png` (up to 1.21.10) and `sculk_shrieker`
    (1.21.11, 26.3).

  These images are stable: two separate NeoForge launches agree byte for byte on all of them. So a
  collection that changes between no mods or Fabric mods and NeoForge mods changes some vanilla
  images too.
- **Alternatives refused.** *Alphabetical or file order*: neither is FML's, as the trial showed.
- **Limits.** A tree bin (8 keys in one bin of a table of 64 or more) is not reproduced; two
  Jar-in-Jar jars in one bucket of JarSelector's set follow the record order; among several in-range
  versions of a nested jar the newest is taken; the agent is taken to have no ordering constraint;
  NeoForge's own jar has no layer (its pack `mod/neoforge` is loaded by the game, but no source of the
  graph describes it); the engine and `mas` do not give `FmlOrderContext.neoforgeJarJarIdentifications`
  (neither reads NeoForge's own jar), so the layer order leaves the jars NeoForge itself carries out of
  the Jar-in-Jar selection, and reads ranges in the 3.9 dialect (`selectJarJar`). NeoForge nests only
  libraries, with no resources, so the only possible effect is on the HashMap order of the selected
  keys; a selection that fails is refused by the checks (D-231) before any launch. When the order differs from the game's, `source`, conflicts and classes
  may name the wrong mod; the images stay the game's (I-1).
- **Reversible**: yes.

### D-235 — A render cache shared across collections

**Status: Accepted (wave U7, 5 December 2026).** Item 7.1 of the major update plan.

- **Context.** Before the wave, an image was reused only inside its own collection (`planUpdate`, D-72):
  two collections of the same version, settings and environment each had every element rendered by
  the game. The source fingerprint (`computeFingerprint`) covers the element, its camera, its image
  settings, the agent's family and render revision and the bytes of every file the image depends on,
  but it leaves the game version out on purpose (a collection keeps an image whose files did not
  change and compares it after the next render), and it does not name the packs and mods.
- **Decision** (`packages/contracts/src/renderCache.ts`, `packages/core/src/workflows/renderCache.ts`,
  `workflows/preview.ts`):
  - **Where.** `<data>/render-cache/` (`DATA_SUBFOLDERS.renderCache`), outside every library:
    `buckets/<bucketId>.json` (`mas.render-cache-bucket` 1.0, `RenderCacheBucketSchema`),
    `images/<sha256[0..2]>/<sha256>.png` and `locks/`. A library never points into it.
  - **A bucket is one exact rendering context** (`RenderCacheKeySchema`): the game version (I-2: two
    versions may draw the same files differently by code), the render type and `settingsDigest` (the
    SHA-256 of the canonical JSON of that type's render settings, as the session is asked them), the
    agent (family, `agentVersion`, `renderRevision` and the jar's SHA-256 from `agents.json`), the
    loader (kind and pinned version) and the environment (resource packs top first, mods sorted by
    SHA-256). `bucketId` is the SHA-256 of the key's canonical JSON. Inside a bucket an image is found
    by the element's source fingerprint, unchanged. Nothing is ever "close enough" (I-1).
  - **Which elements.** Served, and stored once rendered, only for an element to render because it is
    new to the collection, its files, the settings or the agent changed, or it reappears
    (`cacheableEntry`). Never for `requested` or `full` (the person asked for a fresh render: such a
    regeneration skips the cache path entirely, with no enumeration launch), never
    for a code-driven element (its fingerprint does not capture what the code draws), never for the
    control sample, never for an entity portrait (every portrait is code-driven, and in `shared` scale
    its scale depends on the whole entity set).
  - **Serving.** A served image is read back, its SHA-256 checked, then copied into the staging area
    by `stageImage` exactly like a fresh render and compared like one. The plan entry gets
    `cached: true` and the plan `cache {bucketIds, checkKeys, mismatches}` (`mas.update-plan` 1.1,
    `updatePlanFormatVersion`); `PreviewOutcome.cache` gives `{served, checked, mismatches}`. Both are
    written only when at least one image was checked (`checkKeys` not empty): when no bucket matches,
    or a bucket matches but no element can be served, a preview writes the plan of 1.0, byte for byte,
    and its result has no `cache`.
  - **Check.** A sample of the served images is also rendered by the game and compared byte for byte
    (SHA-256). The sample is drawn per bucket (`cacheCheckSample(servedByBucket, percent, seed)`): the
    profile's `controlSamplePercent` of each serving bucket's keys, rounded up, at least one per
    serving bucket, with the control sample's ranks; the union is sorted. One mismatch: nothing is
    served in this preview (every element is rendered by the game, the rest in a session named
    `<render session>-uncached`) and every bucket that served is marked `refused`: never served again,
    not deleted. A refusal that cannot be written is a warning ("could not be refused …: they may be
    served again, and checked again") and everything is still rendered. The plan is written with its
    mismatches (status `rendering`, no `cached` entry) before the `-uncached` session, so the mismatch
    survives a resume: the resumed preview finishes the targeted session it had asked and renders the
    rest uncached. A check that cannot be rendered, or a bucket gone, serves nothing without refusing
    anything.
  - **Filling.** After staging, the images the game rendered in this preview for eligible elements are
    added to their bucket, under `locks/write.lock`, the bucket file replaced atomically; images are
    content-addressed and written once. A fresh render whose bytes differ from an entry of the same
    fingerprint refuses that bucket too. Images already in a library are not added (the agent jar that
    drew them is not recorded).
  - **First generation.** With a matching bucket: an enumeration session first, then a targeted render
    of the misses and the check sample. Without one: the flow of before the wave, unchanged.
  - **Locks.** A preview holds a `use-*.lock` of its own for its whole run and leaves the cache alone
    while `write.lock` is held; a cleaning takes `write.lock` and is refused while any use lock is
    held, so it never removes an image about to be served. A use lock left by a dead process is
    evicted (`evictStaleLock`) when the cache is opened or a cleaning starts; only live ones refuse
    the cleaning.
  - **Cleaning.** Part `renders` of `CACHE_PARTS`: Settings › Cache (`CacheDetail.renders`: buckets,
    refused buckets, entries, images, bytes, `locked`) and `mas cache clean --renders`. Explicit and
    confirmed, refused while an operation uses the cache, removes the content of
    `<data>/render-cache/` except `locks/`, never a library.
  - **Wiring.** The cache is used when the caller gives `GameAccess.renderCache`
    (`renderCacheAccessOf(dataDir, agentEntry)`): the CLI (`gameAccess.ts`) and the engine
    (`backend.ts`) both do.
- **Proof.** `core/test/workflows/renderCache.test.ts`, 8 tests on the fake agent: key and id stable,
  14 parts of the key that each give another bucket; eligibility; check sample; a second collection
  served byte for byte from the first one's images, and a preview without a bucket writing the same
  1.0 plan bytes as without a cache; a mismatch serving nothing, rendering in `-uncached` and refusing
  the bucket, the next collection then writing 1.0; a check that cannot be rendered refusing nothing; a
  regeneration never served; a cleaning refused while the cache is open, removing buckets and images
  only, the library files identical. `npx vitest run packages/core/test packages/cli/test
  packages/contracts/test`: 93 files, 862 tests passed, 1 skipped. The review fixes added: every
  serving bucket checked (400 + 10 keys at 5 %, 8 seeds: 20 + 1), a refusal that cannot be written
  (bucket file read-only), the mismatch kept across a resume, dead use locks evicted, two previews at
  once on one bucket, a cached image file gone (rendered in `-uncached`), the resume of a plan with
  cached entries; `npx vitest run packages apps/desktop/test/unit/engine`: 110 files, 988 passed, 1
  skipped. The ruling that `requested` and `full` skip the cache and that a plan without a checked
  image stays 1.0 is tested on the fake agent (a requested regeneration writes plan 1.0 in one session;
  matching buckets with nothing eligible write 1.0).
  - **Byte proof** (real game, 1.21.4): three collections generated and updated with `b6d834b` and
    with the wave's code; every library image byte-identical (2,384 / 2,388 / 2,384), the update
    preview's plan 1.0 with no `cache` and no `cached` entry, equal to the plan of `b6d834b` once times
    and session stamps are normalised; none of these previews was served (the three collections differ
    in size or packs).
  - **Real trial** (CLI, real game, 1.21.4, 64 px, the proof's profile): collection A rendered
    2,384 images, its preview without `cache` (plan 1.0); the cache then held 2 buckets (inventory,
    blockstate), 1,357 entries, 1,099 images (entities and other code-driven elements are not stored;
    identical images are stored once). Collection B: `cache {served 1,357, checked 28, mismatches 0}`,
    plan 1.1 naming both buckets, 28 check keys (23 + 5, per bucket), 1,357 entries `cached`, an
    enumeration session then a render session of 1,076 elements (1,048 misses + 28 checks). After
    `mas cache clean --renders --yes`, collection C was rendered fresh (no `cache`, plan 1.0). The
    library images of A, B and C: 2,384 / 2,384 identical byte for byte, index records identical.
    Negatives: a collection with a resource pack, the same agent with another jar SHA-256 and a
    `requested` regeneration were served nothing. Cleaning left the SHA-256 of the 4,805 library files
    identical (14,398 files when cleaned from Settings › Cache in the application). A raised
    `renderRevision` could not be tried with a copied `agents.json`: the agent reports the revision it
    was compiled with and the session is refused (`agent-mismatch`); unit tests cover it.
- **Alternatives refused.** *A key without the game version*, as the fingerprint: would serve an
  image of version X to a collection of version Y (I-2). *Seeding the cache from existing libraries*:
  their agent jar is unknown. *Trusting the cache without a check render*: a jar or a driver could
  draw differently with the same key.
- **Limits.** The `-uncached` session is not named in `plan.sessions`. A failure to fill the cache is
  a warning, not a failure of the preview. A first generation with a matching bucket launches the game
  once more, to list the elements (enumeration, then the targeted render): the cache saves time only
  when renders are slow (large sizes, many elements). At 64 px on 1.21.4 it saved none: 41 to 63 s with
  the cache against 47 to 49 s rendered fresh, the extra launch (about 17 s) outweighing the renders
  saved. A regeneration of chosen elements still launches the game twice (enumeration, then the
  render), as before the wave; it no longer opens the cache. `mas export run --json` reports a refusal
  (such as `environment-changed`) on stderr with nothing on stdout, like every other command; `mas
  cache status --json` carries the render cache detail as `renders`. The platform lock records a process id and host, not the process start time: if a crashed
  preview's process id is reused by a live process before the next open or cleaning, its use lock
  still reads as held until that process ends. Existing library images are not seeded into the cache.
- **Reversible**: yes. Removing the wiring turns the cache off; cleaning removes it.

### D-236 — The comparator of any two versions

**Status: Accepted (wave U7, 5 December 2026).** Item 7.2 of the major update plan.

- **Context.** Wave U4's asset diff (`diffVersions`, rules of D-159) compares two versions' files by
  hash: it says a texture was modified, not whether it changed size or transparency, and the window
  offered it only against the previous version (Check changes).
- **Decision.**
  - **Image facts** (`packages/core/src/imaging/alphaKind.ts`): `imageFactsOf(bytes)` gives width,
    height and alpha kind (`IMAGE_ALPHA_KINDS`: `opaque`, every alpha 255; `cutout`, every alpha 0 or
    255 and some 0; `translucent`, some alpha strictly between), read from the decoded pixels. A file
    over 16 MiB or an image over 2^24 pixels is refused from its header, before it is inflated. The
    facts decode with `decodePngAnyDepth` (`imaging/png.ts`): every bit depth and colour type the PNG
    specification allows (grey 1, 2, 4, 8 and 16 bits, palette 1 to 8, RGB and RGBA 8 and 16, grey and
    alpha 8 and 16, `tRNS`) and Adam7 interlacing, to 8-bit RGBA (grey below 8 bits scaled by
    255/(2^d−1), 16 bits keeping the high byte), with the same chunk, CRC and inflate-length checks as
    `decodePng`. It is a separate function: `decodePng`, which every render and library check uses,
    still reads 8 bits only and refuses the rest with the same messages.
  - **Diff** (`workflows/versionScan.ts`): `diffVersions` is U4's comparison unchanged plus, for each
    `.png` of its file list, an `image` (`FileImageChangeSchema`): the facts of each side (null when
    absent or not decoded), `dimensions` and `transparency` `same`/`changed` when both sides are known,
    and `problem` when a present side cannot be read. Sides are decoded one file at a time: jar files
    through one resource reader per version (`assets/` and the root paths before 1.6), `index/` files
    from the store's asset objects, SHA-1 checked; an asset object missing from the store (version not
    installed) is a `problem`, never a download. `scanVersions` and `asset-changes.json` are unchanged.
  - **Window**: IPC `versions.compare` `{older, newer}`, operation kind `compare`, result
    `VersionsDiffSchema`. Refused, in this order, for a version compared with itself, without the
    licence attestation, for an unknown version, during a cache cleaning, while a version is in use or while a scan or
    another comparison runs; the two versions are held so no game starts on them. Progress: getting
    the files, then comparing versions, then images.
  - **CLI**: `mas versions diff --json` gives `image`; `--files` prints a table `FILE`, `DIMENSIONS`,
    `TRANSPARENCY` (`16×16 (same)`, `16×16 → 32×32`, `- → cutout`), then the images that could not be
    decoded.
  - Keeps nothing, as `mas versions diff`. Downloads only after the attestation, from Mojang's hosts.
- **Proof.** Tests: `core/test/imaging/alphaKind.test.ts` (6), `core/test/workflows/versionCompare.test.ts`
  (4), `apps/desktop/test/unit/engine/versionCompare.test.ts` (4), `versionScan.test.ts` and
  `cli/test/versions.test.ts` updated; 59 tests passed in these files. `diffVersions` on real jars and
  asset indexes copied into a trial folder:
  - 1.15.2 → 1.16.5: 4.4 s, 223 MiB resident, 146 PNGs, 2 dimension changes
    (`font/accented.png` 144×312 → 144×900, `font/nonlatin_european.png`), no transparency change, no
    problem; `block/ancient_debris_side.png` added, `- → 16×16 opaque`.
  - 1.7.10 → 1.8: 1.6 s, 138 PNGs, `entity/steve.png` 64×32 → 64×64, `items/beef_cooked.png`
    translucent → cutout.
  - 1.5.2 → 1.7.10: 2.2 s, 1,470 PNGs, `armor/chain_1.png` removed (64×32 cutout); with 8-bit
    decoding only, 222 problems, all "Bit depth 1 is not supported" (the unicode font pages of 1.7.10).
    With `decodePngAnyDepth`: 1.8 s, 108 MiB resident, 0 problems, `font/unicode_page_00.png` 256×256
    cutout; the two other pairs gave the same counts as before.

  `core/test/imaging/png.test.ts` (17 tests, PNGs built chunk by chunk: each depth and colour type,
  `tRNS` at 4 and 16 bits, palette index out of range, Adam7 at 8 bits and at 1 bit with empty passes,
  a bad interlaced length, the 8-bit parity with `decodePng`, and `decodePng` still refusing depth 1, 16
  and interlacing with its messages); `npx vitest run packages/core/test`: 81 files, 756 passed, 1
  skipped.

  Real trial in the application (Versions › Compare, 1.21.3 → 1.21.4, both already in the data folder
  so nothing was downloaded, about 10 s): 2,521 files differ (1,520 added, 145 modified, 856 removed),
  73 images, one dimension change (`textures/entity/slime/magmacube.png` 64×32 → 64×64, cutout on both
  sides), no transparency change; a table at 1280 px, cards at 375 px, no internal scroll and no
  horizontal overflow.
- **Limits.** `index/` PNGs need the version installed (its asset objects in the store). The command `mas versions diff --files` itself was not run against the real
  game files by the wave's agents; `diffVersions` was, and the window's comparison with the real
  game files.
- **Reversible**: yes; nothing is kept.

### D-237 — The provenance of an element in its sheet

**Status: Accepted (wave U7, 5 December 2026).** Item 7.3 of the major update plan.

- **Context.** Wave U6 records where each image comes from (index 1.1 `source`, D-211; the classes and
  namespace owners of D-226), but the element sheet showed none of it.
- **Decision** (`ExplorerAsset.provenance`, `ExplorerProvenanceSchema`, built by
  `apps/desktop/src/engine/explorerCommands.ts`):
  - `namespace` of the identifier; `sourceKind` and `source`, the winning source among the files the
    image depends on (`sourceKind` `code` when the resource graph names no file for it);
  - `mod`: the mod that owns the namespace (D-226) with its chosen name and mod id, null for
    `minecraft` and an unowned namespace;
  - `pack`: the resource pack whose file wins, when the winner is a pack;
  - `origin` and `originReason`: the class of D-226 and its reason, from the last integrated
    generation (classes read once, at the first sheet), null when that generation left no report to
    read or the element is neither active nor failed;
  - `imageDate`: the end of the integration that brought the current image (`updatedIn`, else
    `addedIn`, history.json).
  - For a vanilla index 1.0 (no `sources`): `game` when the graph names files for the element, else
    `code`; `source` null.
  - A source of a kind this version of Cubefolio does not know (a later index format) gives
    `sourceKind: null` and `source` as read; the sheet names the kind ("a kind this version of
    Cubefolio does not know"), and the kind facet leaves it out (it lists only
    `EXPLORER_SOURCE_KINDS`).
  - The engine keeps per collection the index, the manifest, the mods and their records (same LRU of
    3, D-125); its stamp now includes `METADATA/resource-graph.json` and `collection.json`.
- **Proof.** `core/test/workflows/elementClass.test.ts` (2), `apps/desktop/test/unit/engine/explorer.test.ts`
  (2), `apps/desktop/test/unit/explorerProvenance.test.ts` (12); engine first sheet on a 20,000-element
  index 28 ms, then 10 ms. The window's layout test "app U7" opens the sheet of each of the 7 Ruby
  Tools elements of the simulated engine at 375 to 1440 px, 100 % and 150 % text: 10 passed. Real
  trial in the application (1.21.4): a stone overridden by a resource pack shows the pack as source
  and overriding pack, class "Depends on the environment" and why; an oak log "The game", class "In
  the files"; a pig "Drawn by code", class "Generated at run time".
- **Limits.** An index 1.0 with no readable resource graph makes every element `game`, never `code`
  (logged). `origin` is null when the last report cannot be read, even though the classes could still
  be computed. A mod record the store no longer keeps owns no namespace.
- **Reversible**: yes; a view.

### D-238 — export.json 1.2: the environment

**Status: Accepted (wave U7, 5 December 2026).** Item 7.4 of the major update plan.

- **Context.** An export said which game version drew it, not with which packs or mods. The sizes
  item of 7.4 was already done in wave U3 (export.json 1.1, D-154).
- **Decision.**
  - The exporter reads `collection.json`; for a collection that has packs or mods,
    `exportEnvironmentOf` gives `environment {modLoader, resourcePacks, mods}`: packs top first, mods
    by SHA-256, each `{sha256, name}` with the names `collection.json` keeps; `modLoader` is `fabric` or
    `neoforge` with mods, null without. `formatVersion` is `exportManifestFormatVersion(sizes,
    environment)`: 1.2 with an environment, else 1.1 for several sizes, else 1.0.
  - **The schema copy.** `schema/export-manifest-v1.schema.json` in an export is
    `exportManifestSchemaText(false)`, byte-identical to the schema of 1.1, when there is no
    environment, and the published schema (with `environment`) otherwise. So an export of a collection
    without packs or mods keeps every byte, `counts.bytes` included.
  - **SDK 1.4.0** reads `environment` (`ExportEnvironment`, `ExportEnvironmentEntry`, `ModLoader`
    open); it refuses an empty environment, a loader without mods, mods without a loader, a SHA-256
    that is not 64 lowercase hex digits and an empty name; unknown fields are ignored, an unknown
    loader kept. Its schema copies are identical to the published ones (test).
  - **Refused after an environment change.** When an `environment` line of the history follows the
    last `integration` line (`environmentChangedSinceIntegration`), the images no longer match the
    packs and mods `collection.json` names: `prepare()` reports the problem `environment-changed`
    ("render the collection again (update or regeneration) before exporting"), `exports.plan` lists
    it, and the export (window or `mas export run`) fails with it before writing anything. With or
    without packs or mods.
- **Proof.** `core/test/export/exportEnvironment.test.ts` (5): the game alone at one size writes 1.0
  without environment, its schema copy has the SHA-256 of the copy written at `b6d834b`
  (`2dfddae8…`) and `counts.bytes` equals the real bytes; export.json pinned (`18b8d603…`); several
  sizes 1.1; packs, Fabric mods (sorted) and NeoForge 1.2. `packages/sdk/test/exportEnvironment.test.ts`
  (4). The refusal: packs added or removed after the integration → plan problem and `ExportError`, the
  output folder empty; an integration after the environment line → exported.
  - **Byte proof** (real game, the same exports made by `b6d834b` and by the wave's code, on a copy of
    the library and on a fresh one): the six exports of collections without packs have the same
    schema copy (SHA-256 `2dfddae85f8c…`) and, with `exportedAt` (and, fresh, `sourceIndexSha256`) put
    back, the same export.json bytes as before (1.0, 1.1 and 1.0); every exported image identical. The
    packs exports differ only by export.json 1.2 `environment` (`modLoader` null, both packs top
    first, no mod), the schema copy (`47b9bccd9369…`, with `environment`) and `counts.bytes`, which
    grows by 1,404: `counts.bytes` counts every written file, and the schema copy with `environment` is
    1,404 bytes longer.
  - **Real trial** (CLI): an export of a collection with a pack wrote 1.2 with its environment; a
    collection whose pack was set after its last generation was refused ("error: the export failed
    (environment-changed)"), no output folder made.
- **Limits.** An export of the game alone is compared with the code before the wave by the byte
  proof above, not by a test that runs that code: the test pins export.json and the schema copy.
- **Reversible**: no for exports already written in 1.2 (readers of 1.x ignore the field, B.3).

### D-239 — History: the environment changes since the previous generation

**Status: Accepted (wave U7, 5 December 2026).** Item 7.5 of the major update plan.

- **Context.** The history already records each change of packs and mods as an `environment` line
  (D-216), but a generation line did not say what changed before it.
- **Decision.** No history format change: a view. `CollectionShow.history.environmentChanges`
  (`historyEnvironmentChanges`, `core/src/library/history.ts`): for each rendering line of `recent`,
  the `environment` lines written since the previous rendering line of the whole history, oldest
  first; a rendering line without change is left out. A rendering line has the summary code
  `generation`, `preview` or `regeneration` (`isRenderingLine`); a history 1.0 line without a code is
  judged by its operation; an unknown code is not a rendering line. The window lists the changes under
  their line ("Environment changes since the previous generation:"); `mas collection show` prints
  `environment changed since the previous rendering (<at>): <summary>` under it.
- **Proof.** `core/test/library/historyEnvironment.test.ts` (4), `cli/test/collectionShowHistory.test.ts`
  (1, JSON checked against the schema, and the text); the "app U7" layout test reads the history of a
  simulated collection with two environment lines before its first generation.
- **Limits.** In the CLI text the changes are matched to their line by `at` and `revision`: two
  rendering lines of the same second and revision would share them.
- **Reversible**: yes.

### D-240 — Explorer filters by provenance, and their speed

**Status: Accepted (wave U7, 5 December 2026).** Item 7.6 of the major update plan.

- **Decision** (`core/src/library/search.ts`):
  - `ExplorerFilters` gains `namespaces`, `sourceKinds` (`EXPLORER_SOURCE_KINDS`: the source kinds and
    `code`), `sources` (the Pack filter), `mods` (by jar SHA-256: the namespaces the mod owns, D-226,
    or the elements whose winning source it is) and `renderedWith` (the Version filter). OR inside a
    filter, AND across, as before. Each gets a facet over every element; `ExplorerSearch.sources` and
    `.mods` name the values. `buildSearchIndex(index, history, environment)` takes an optional third
    argument (code-driven keys for an index 1.0, namespace owners); old filters give the same results
    and facets.
  - The window offers a new filter only when it can narrow (two values or more, or one value not every
    element has), so a collection of the game alone shows no Namespace, Pack or Mod filter.
- **Proof.** `core/test/library/search.test.ts` (13), `searchSpeed.test.ts` (2). Speed on this PC,
  20,000 elements: building the index 118 to 168 ms (96 to 137 ms with the code before the wave on the
  same index), a filtered text query 1.4 to 4.5 ms, a query with a typo 1.5 to 2.8 ms, everything 1 to
  1.6 ms. Budgets recorded in the test, on the median of 5 to 7 runs after a warm-up (so a busy
  machine does not fail it): build under 2,000 ms, query under 100 ms (about 13 and 40 times the
  measures). In the application, on the largest trial collection (2,384 elements), a search shows its
  count 129 to 144 ms after the keystroke, the input's debounce included. Engine end to end
  with a 20,000-element index 1.1 (22.6 MB): first search 356 ms (read, parse, build), then 5 to 10 ms;
  index 1.0 (21.9 MB, resource graph read): 273 ms, then 1.9 to 2.6 ms.
- **Limits.** The Mod facet is ordered by SHA-256 (the window shows names). When another collection
  is opened, a filter value it does not offer is not kept (the real trial found a Pack filter kept
  from a collection with a pack, showing a raw id and 0 elements; fixed after the trial). In the real
  trial the Pack filter was tried (47 elements of a resource pack); the Namespace and Version filters
  were not shown, every trial collection having one namespace and one version.
- **Reversible**: yes.

### D-241 — Library listing speed

**Status: Accepted (wave U7, 5 December 2026).**

- **Context.** In wave U6C every library command took about 17 s on a library of 45 collections with
  staged generations. Measured first on a trial library of 45 collections of 1.20.6, each with a
  staged generation copied from a real one (2,461 PNGs in 12 folders, a 4.9 MB `update-plan.json`;
  110,971 files, 787 MB in all). In the process, for one collection: reading the plan 7 ms,
  `JSON.parse` 31 ms, `readUpdatePlan` with zod 183 ms, `listStagedVersions` 1,235 ms, mostly one
  sequential `lstat` per file; `listCollections` for the library 24,539 ms. The CLI listed the
  library twice (`openLibraryFolder`), and the engine's `collectionFacts` walked the staging area again
  and parsed the whole `index.json`. The cost was ours.
- **Decision** (results byte-identical):
  - `library/staging.ts`: `walkFiles` reads each folder with `readdir({ withFileTypes })`, so no
    `lstat` per file (one only when the system gives no type), and its sub-folders concurrently; the
    order is unchanged and the error thrown is the first in name order. New `listWaitingVersions` and
    `hasPendingStaging` give the answers and errors of `waitingVersions` and of
    `listStagedVersions().some(isPendingStaging)`: a plan whose raw `status` is not `integrated` or
    `discarded` is open whether it is valid or not, so only the plans that say they are closed are
    validated in full.
  - `library/library.ts`: `listCollections` reads 8 collections at a time, in the order of
    `library.json`; the option `{ stagingArea: false }` gives a listing that only checks the library
    can be read, which the CLI's first listing (the check before recovery, `libraryShared.ts`) uses.
  - Engine (`libraryAccess.ts`): `collectionFacts` uses `hasPendingStaging`; `activeElements` counts
    the active elements once per identity of the index file (size, inode, modification and change
    times): one parse of a real index of 3,260 elements took 48 to 77 ms.
- **Proof.** Outputs compared with `cmp`, identical in every row (two runs each, machine shared with
  the other lots, so the times before are noisy):

  | Library | Command | Before | After |
  |---|---|---|---|
  | 45 staged | `collection list --json` | 34.1 / 21.7 s | 2.06 / 2.24 s |
  | 45 staged | `collection list` | 29.4 / 28.8 s | 2.01 / 1.99 s |
  | 45 staged | `collection show c07 --json` | 22.6 / 45.3 s | 3.10 / 1.98 s |
  | 45 staged | `collection show c07` | 23.7 / 21.9 s | 2.26 / 2.18 s |
  | 45 integrated plans | `collection list --json` | 5.32 / 4.97 s | 3.15 / 3.20 s |
  | 45 integrated plans | `collection show` | 4.86 s | 3.00 s |
  | empty | `collection list` | 1.15 to 1.28 s | 1.17 to 1.42 s |

  In the process after the change, `listCollections` takes 657 ms on the staged library and 1,794 ms on
  the integrated one. Budget recorded: 45 collections × 2,461 staged images, about 2.0 s for `list` and
  `show`, of which about 1.2 s is the CLI's start-up. Tests: `core/test/library/stagingListing.test.ts`
  (8 tests on 24 cases, written first and passing against the old code: links, `ENOTDIR`, invalid,
  newer and folder plans, several versions, orphans, the light option, the quick answers against the
  full reading), `apps/desktop/test/unit/engine/libraryFacts.test.ts` (2: a new, damaged, emptied,
  rewritten and removed index).
- **Limits.** Integrated plans are still validated in full (about 40 ms each), so that the answer stays
  exact when a closed plan is invalid.
- **Reversible**: yes.

### D-242 — The sheet beside the content stays still and scrolls inside itself

**Status: Accepted (6 December 2026, after wave U7, the owner's decision).** Amends D-140 and the
rule "no internal scroll" (UI_DESIGN section 3, rule 2).

- **Context.** The owner found, trying the application, that in the explorer the text of the sheet
  under the selected element moved up and down with the page: D-140 kept the preview (image, name,
  main actions) stuck beside the grid while the details followed the page and slid under it, and
  showed in the gap above it.
- **Decision.** Asked to choose between a sheet whose sections fold to fit the window, a sheet that
  scrolls with the page as one block, and a sheet with its own scrollbar, the owner chose its own
  scrollbar. Beside the content (workspace from 64 em), the inspector sticks under the context bar in
  every case; when what it holds is taller than the room between the context bar, the activity band
  and the notices, it is cut to that room and scrolls inside itself, vertically only
  (`overflow: hidden auto`, `overscroll-behavior: contain`). `layout/Frame.tsx` measures the sheet
  itself (not its cut box) and sets `data-sticky` to `true` or `scroll`; the `pin` state is gone.
  Below 64 em nothing changes: the sheet is in the page and a compact bar keeps the selection in view.
- **Second exception to "no internal scroll"**, after the navigation rail. The layout checker
  (`test/layout/checks.ts`) allows the vertical scroll of exactly that box; its horizontal overflow is
  still a fault.
- **Proof.** `test/layout/app.spec.ts` "the explorer's sheet stays still while the page scrolls" at
  1280 and 1440 px (text 100 %) and 1920 px (text 150 %): the sheet and its details do not move when
  the page scrolls 900 px, its bottom stays in the window, and it scrolls inside itself. It failed
  before the change (details moved by 1,061 px).
- **Limits.** Every inspector beside the content follows the rule, not only the explorer's.
- **Reversible**: yes (restore the `pin` state of D-140).

### D-243 — Deleting a collection: confirmed, to the Recycle Bin, never for good

**Status: Accepted (6 December 2026, the owner's request: "add the possibility to delete a
collection, with a warning to confirm the deletion").**

- **Context.** I-5 forbids automatic deletion and I-6 asks for explicit approval before any change
  to a collection. Until now a collection could only be deleted by hand, outside the application.
- **Decision.** Deleting is an explicit action of the user, confirmed, and recoverable. The
  collection's folder is sent to the Windows Recycle Bin, then its line leaves `library.json`. A
  frozen (historical) collection can be deleted too: deleting it is not modifying it, and the
  confirmation says that the record of its version goes with it. Exports already written elsewhere
  are never touched; the exports kept in step with it (D-155) are no longer kept (their lines leave
  `settings.json`, their files stay), so that a later collection given the same id does not inherit
  them.
- **Recycle Bin.** The helper of D-93 (`platform/recycleBin.ts`: `IFileOperation` run by Windows
  PowerShell with a fixed script, the path in an environment variable, a fixed local drive only,
  any item Windows would delete for good refused, success only once the item is in the Recycle Bin and
  gone from its place). `Microsoft.VisualBasic.FileIO.FileSystem.DeleteDirectory` with
  `OnlyErrorDialogs`, considered in the brief, stays rejected for the reason D-93 gives: it can delete
  for good, without a word, a folder too large for the Recycle Bin.
- **Order** (`packages/core/src/library/deletion.ts`, `deleteCollection`), under `library.lock`:
  `confirm: true` (else `not-confirmed`); `library.json` writable (`newer-format` checked before
  anything moves); no folder rename unsettled (`library-journal.json`: `journal-open`); the folder
  from `library.json`, joined by `safeJoin`, real path inside the real library (`safeJoinReal`),
  neither it nor `collections/` a link or junction (`SafePathError`); the collection lock
  (`locked` when another process holds it); no transaction journal (`METADATA/journal.json`:
  `journal-open`). Then the Recycle Bin: any refusal is `not-recycled` with Windows' reason, and
  nothing changed. Then `library.json`, replaced atomically as before; a failure there, once the folder
  is in the Recycle Bin, is `delete-incomplete`, whose message names the Recycle Bin and says what to
  do (I-8). A collection whose folder is already missing only loses its line (`folder: missing`):
  that is how a `delete-incomplete` is finished.
- **Engine and window.** `collections.delete` (`{ id, confirm: true }`, result
  `CollectionDeletedSchema`: the CLI's `CollectionDeleteSchema` plus `keptOutputsStopped` and
  `warnings`) holds the collection like a rename (D-139): refused `busy` while an operation, an
  export or a verification of the library holds it; `collections.get` gives `unavailable.delete`.
  The window's "Delete the collection" is a `danger` button that opens a `ConfirmDialog` (tone
  `danger`, Cancel first and focused, confirm "Delete"); success: a notice and back to the list.
- **Command line.** `mas collection delete <id> [--yes] [--json]`: without `--yes` it describes the
  deletion (`deleted: false`, `folder: present`), changes nothing and exits with 1.
- **Proof.** Tests written failing first: `packages/core/test/library/delete.test.ts` (12: success,
  frozen, unconfirmed, unknown, locked by another process and by this one, journal open, library
  journal open, junction leading outside, Windows' refusal, `delete-incomplete` then finished),
  `packages/cli/test/collectionDelete.test.ts` (3), `apps/desktop/test/unit/engine/deleteCollection.test.ts`
  (4), `apps/desktop/test/unit/deleteCollection.test.ts` (5) and the layout spec
  `apps/desktop/test/layout/collectionDelete.spec.ts` (10). All use a fake Recycle Bin; the real one
  is exercised by the existing guarded test of D-93 (`MAS_TEST_RECYCLE_BIN=1`).
- **Limits.** A folder restored from the Recycle Bin is not listed again: the library has no command
  to add an existing folder back (it shows as a folder the library does not list). The restored
  folder holds the `collection.lock` of the deletion, taken over as stale once the process that
  deleted has exited. The size of the folder is not shown in the dialog (it would mean walking every
  file); its number of images is. Not tried on a real library in the application yet.
- **Reversible**: yes (remove the command; nothing written in a library changes format).

### D-244 — Minecraft 26.4 is declared on its release day

**Status: Accepted (8 December 2026, the owner's request: build the agent of 26.4, which came out
that day, and publish the update).** Applies D-163 (which versions get a jar) and D-228 (NeoForge
only on a stable release).

- **Context.** Mojang published 26.4 on 8 December 2026 (`latest.release` of the manifest, Java 25,
  `java-runtime-epsilon`), after `26.4-rc-2` the day before. Fabric Loader 0.20.1, the loader of
  every Fabric family, lists 26.4 as stable. Without a jar the application refuses the version (I-1),
  so a current collection could not follow it.
- **Decision.** `fabric-26` declares `26.4` (the release, newest of its series), with the `mc264`
  sources unchanged; `minecraft_version`, the version of a plain `gradlew build`, moves from 26.3 to
  26.4. `26.4-rc-2` gets no jar: its assets are those of rc-1 and of 26.4, and it is not the newest.
  `render_revision` stays 2: no code of the agent changed. NeoForge is not offered on 26.4: on
  8 December its Maven lists only `26.4.0.0-beta`; `docs/MAINTENANCE.md`, section 11.1, applies once
  a stable release exists.
- **Proof** (`docs/VERSION_COMPATIBILITY.md`, 5.10): asset scan rc-2 against rc-1 and 26.4 against
  rc-2, both `unchanged`; `--try 26.4` compiles with `mc264`; the dependency verification
  regenerated for 26.4 adds nothing; `npm run agents:build` gives 105 agents, the 104 of
  v1.0.0-beta.2 byte-identical, so no render cache bucket (D-235) is lost; smoke `ready` in 18.2 s; a
  complete generation of 2,951 images of 2,968 jobs, `render check` passed, 2,950 identical to rc-1
  and `sheep#white` within D-11; a `current` collection of 26.3 updated to 26.4 on a test library
  (38 new, 4 updated, 2,909 unchanged, 0 removed), integrated, verified and exported with the
  `herald` and `launcher` profiles; the packaged application lists 26.4 as supported.
- **Test fixed on the way.** `releaseNotes.test.ts` read the `[Unreleased]` section of `CHANGELOG.md`
  and failed whenever a release had just emptied it (so on `main` since v1.0.0-beta.2). It now reads
  that section, or the newest version's section when it is empty, the notes the last release
  published, and accepts that they open with a paragraph.
- **Limits.** Vulkan was not tried again on 26.4 (OpenGL, as the engine asks, D-124; rc-1, with the
  same files, was tried under both). The jar adds 278,885 bytes to the installer.
- **Reversible**: yes (remove `26.4` from `minecraft_versions`; a collection of 26.4 would then be
  refused before launch, never rendered by another version's agent).

### D-245 — "Integrate…" on a collection's page accepts what is still pending

**Status: Accepted (8 December 2026, the owner's report: after **Integrate…** on the page of a
current collection updated to 26.4, nothing was integrated and the button did nothing more).**
Amends the integration of the collection page (wave 07, section 6.3); the Updates screen keeps its
behaviour (wave 07, section 6.8).

- **Context.** The page's staged panel integrates "all together" and its confirmation counts every
  new and updated image. It sent `collections.integrate`, which integrates the **accepted** elements
  only: `collections.generate` accepts everything it previews, `updates.preview` accepts nothing.
  An update previewed from Updates and integrated from the page therefore integrated 0 elements, yet
  the integration advanced the revision, set the collection's version and marked the plan
  `integrated`. The images stayed in the staging area with the reason `previewIntegrated`, and the
  button stayed disabled. On the owner's library: a first integration with 0 added and 42 pending,
  then, after a new preview decided in Updates, 38 added and 2 left out (`jukebox`,
  `desert_pyramid_map`, still 26.3 images in a 26.4 collection).
- **Decision.** `collections.integrate` takes an optional `acceptPending: true`. With it, the engine
  first accepts, in the same operation, the new and updated elements whose decision is `pending`
  (by key, never a rejected one), then integrates. The page sends it; Updates does not, so an
  integration from Updates still takes only what was decided there. The page's confirmation counts
  the images that go in (rejected ones are counted out and named as kept). A staging area whose plan
  is `integrated` is shown as **Left out of the last integration**, without **Integrate…**, with
  **Discard…** and how to bring the elements back: discard, then preview the same version again (a
  `current` collection may preview its own version, `previewTarget` mode `again`).
- **Rejected.** Making the core refuse an integration with nothing accepted: an integration of only
  removals, or of a preview that is all rejected, is legitimate. Accepting in the window with
  `updates.decide` before `collections.integrate`: two commands, with a window between them, for
  what the user confirmed as one action.
- **Proof.** `apps/desktop/test/unit/engine/integrateAll.test.ts` (the real engine over the fake
  agent): the pending elements of an update previewed in Updates are integrated (1 added,
  2 replaced, 1 removed, 0 pending), a rejected one stays out, without `acceptPending` nothing
  undecided goes in, and what an integration left out comes back with a new preview of the same
  version after a discard. Without the fix the first two tests failed with 0 added. Trial in the
  window of the build on the fake agent (`electron-vite build --mode e2e`): a `current` collection of
  26.2 previewed to 26.3 from Updates with nothing decided, then **Integrate 3 images** on its page,
  gives revision 2 in 26.3 with nothing left waiting; a second one, integrated from Updates with only
  the new element accepted, shows **Left out of the last integration** (2 updated), and **Discard…**,
  **Preview again with 26.3**, then **Integrate 2 images** on the page replace both (revision 3).
- **Reversible**: yes (the page stops sending `acceptPending`).

### D-246 — Updates integrates the undecided elements first, and a collection says which images are older

**Status: Accepted (9 December 2026, the owner's report on 1.0.0-beta.4: the jukebox of the 26.4
collection was still not up to date, the panel still said "Waiting for you", after accepting and
previewing again several times).** Completes D-245.

- **Context.** The owner's library, read without change: four integrations of 26.4 (21:47 and
  21:56 on beta.3, 22:42 on beta.3, 22:47 on beta.4, 17 seconds after its preview) recorded **0
  accepted** for `inventory/minecraft:jukebox` and `inventory/minecraft:desert_pyramid_map`; their
  `index.json` records stayed `renderedWith`/`verifiedWith` 26.3 while the 2,949 others are verified
  with 26.4. On a copy of that library, at the state of 22:46, **Accept** in the review is saved
  (`update-plan.json`) and an integration then replaces both: the engine is right. The traps are in
  the window. The integration of Updates was offered while elements were undecided, and confirmed
  an integration that put no image in while moving the version and the revision. The images left
  out were then shown as "Waiting for you". Once they were discarded, Updates said "Up to date"
  although two images were still 26.3. The review labelled the collection's image with the
  collection's version (26.4), not the version it was rendered with.
- **Decision.**
  - While elements are undecided, Updates offers **Accept the N undecided and integrate…** first.
    It calls `collections.integrate` with `acceptPending` (D-245). Its confirmation is read from
    `updates.integrationSummary` with the new `acceptPending: true`, which computes on the plan with
    the pending new and updated elements accepted, in memory, nothing written.
  - **Integrate only the decided ones…** stays, second. Its confirmation says plainly when no image
    goes in.
  - `CollectionDetail.counts.behind` gives the active elements whose `verifiedWith` is not the
    collection's version (`elementsBehind`, contracts): their count and the first 50 keys.
  - The collection page names them in a notice (**N elements still have images older than
    Minecraft X**), with the way to bring them up to date. Updates says **Up to date, except N
    elements**.
  - The staging area an integration left is badged **Left out**.
  - The review labels the collection's image with its `renderedWith` (`explorer.asset`).
- **Limits.** A new element left undecided has no record in `index.json`: once its image is
  discarded, nothing counts it as missing until the next preview lists it again. A rejected element
  counts as behind, on purpose: its image is older than the collection's version.
- **Proof.** `apps/desktop/test/unit/engine/undecidedElements.test.ts` (the real engine over the fake
  agent): the summary with `acceptPending` counts 1 added and 2 replaced where the decided one
  counts 0, writes nothing, and leaves a rejected element out; after an integration with nothing
  decided, `counts.behind` names the 2 redrawn elements. The three tests failed before the fix.
  Trial of the packaged application, built by `npm run dist:dir`, on a copy of the owner's library
  with the real game (data folder of the 26.4 trial):
  - the page shows **Left out** and names the 2 elements;
  - after **Discard…**, Updates says **Up to date, except 2 elements**;
  - **Preview again with 26.4** renders the same 2 modified elements (54.669 % and 0.391 % of
    pixels), and the review shows the collection's image as 26.3;
  - **Accept the 2 undecided and integrate…** gives revision 6: both records are `renderedWith`
    and `verifiedWith` 26.4, 0 elements are behind, no notice remains.
- **Reversible**: yes.

### D-247 — New capture agents arrive as a signed pack on the release of the installed version

**Status: Accepted (11 December 2026).** A Minecraft version released after an application version
needed a new release of the whole application to get its capture agent (D-244: 26.4 waited for
beta.4). Builds on D-100, D-143 to D-152 (update signatures) and D-37 (allowed hosts).

- **Context.** An agent is one jar per Minecraft version, listed with its SHA-256 and size in
  `agents.json` (`agents/dist`), bundled in the installer's `resources\agents`. The engine reads the
  folder it is given at `init` (`agentsDir`) and `loadAgentCatalog` checks every jar it lists. Two
  constraints shape the delivery: electron-updater reads the GitHub releases and `publish.mjs` keeps
  the two newest (D-136), so a separate release for agents would be taken for an application version
  and deleted; and a pack must not be a way around the update signatures.
- **Decision.**
  - **Where.** A pack is attached to the GitHub release `v<appVersion>` it is for: `agents.json`
    (the bytes of `agents/dist`), `agents.json.sig`, and only the jars that release's installer does
    not bundle. An application reads only the pack of its own version (404: no pack); an older
    version keeps its bundled agents. `release:publish` keeps these files (`isAgentsPackAsset`).
  - **Trust.** Ed25519, the same release key and accepted keys as the update files. The signed
    message (`mas.agents-signature/1.0`, `agentsSignatureMessage` of `packages/contracts`) is rebuilt
    by the application from its product, its own version, the kind `agents`, the SHA-256 of the exact
    bytes of `agents.json` and the `generatedAt` written in them, never from the fields of the `.sig`
    (`AgentsSignatureSchema`). Accepted only if the signature verifies, `generatedAt` is later than
    the bundled `agents.json`'s (and than the agents in use: no downgrade), every agent speaks a
    protocol this application speaks, the list is consistent (one agent per version and slot, one
    hash per jar name, `AGENTS_PACK_LIMITS`), and every jar matches its SHA-256 and size
    (`apps/desktop/src/main/agentPacks/packCheck.ts`).
  - **Downloads.** Jars identical to bundled ones (same SHA-256 and size, any name) are copied from
    `resources\agents`; the others are downloaded from the release, first address and every redirect
    hop checked against `github.com`, `release-assets.githubusercontent.com` and
    `objects.githubusercontent.com` (exact names, https, no credentials, default port) by
    `assertUrlOnHosts`, the rule of the engine's `Downloader`, now exported as `@mas/core/hosts` (the
    main process may import it: ESLint `MAIN_CORE_IMPORTS`). Redirects are followed by hand; any other
    host is refused before it is contacted. A pack is never read from the mirror. A test build reads
    the exact origin of its local feed only. Each file has an idle timeout (30 s) and an overall
    deadline (`packDeadlineMs`: 60 s plus its largest allowed size at 32 KiB/s), so a server that
    trickles bytes cannot keep an installation going.
  - **Installation.** `%LOCALAPPDATA%\Cubefolio\agent-packs\<appVersion>\<generatedAt>\` (never the
    library, never the resources), written in `.tmp-*` beside it, checked again in full, then renamed
    (`packStore.ts`). When `agent-packs` or its version folder is a link or junction, no pack is
    read, written or removed through it (the bundled agents are used, with the reason), and the
    clean-up leaves alone any entry that is one. Only on the owner's click, after a confirmation that lists the versions added,
    the agents replaced (and whether their render revision changes), the versions removed and the
    download; refused while an operation runs or a studio game client is open (F-707), saying which.
  - **Use.** At every start, before the engine starts, the main process checks the newest pack of its
    version again in full (signature, manifest, every jar) and gives its folder as `agentsDir`;
    otherwise the bundled folder, with the reason shown in Settings → Updates. With the folder, the
    engine's `init` carries `agentsSha256`, the SHA-256 of the `agents.json` bytes checked: the
    engine's catalog compares the bytes it reads with it and refuses any other manifest (or none), at
    that start and at every later one (a restart after a crash, a reload); each jar is then checked
    against that manifest before every launch, as before. After an installation, when nothing runs,
    the engine restarts on the new folder: `EngineHost.reload` sends `reload` (not while a request
    is in flight), which the engine itself refuses (`reload-refused`) while it answers a request,
    runs an operation, holds a collection or has a game client open, all of which the main process
    may not know yet; otherwise it stops as at quit, in the same turn as its check, and a request sent
    meanwhile is answered `engine-unavailable`, never cut. A new process starts with the new
    `agentsDir`, and the window sees `starting` then `ready`, never a crash; its stores are read
    again. Otherwise the pack waits (**Restart the engine
    now**) and is used at the next start anyway.
  - **Older folders.** Only the folder in use is kept: at start and after the engine moved to a new
    pack, older packs, a pack that failed its check, leftovers of an installation and the packs of
    other application versions are removed (`removeOtherPacks`). They can never be used again; a pack
    can always be installed again from its release.
  - **Window.** The check runs with every update check of the application (`alsoCheck` of
    `UpdateManager`: same setting, same button, same availability). Settings → Updates shows
    **Capture agents**: the agents in use (installed with the application, or of a date) and how many
    Minecraft versions they render, why an installed pack is not used, then the offer, the progress,
    or the refusal in plain words. A version the Versions screen calls "Not supported yet" for lack of
    an agent says new agents can arrive this way, and the latest release links to Settings → Updates.
  - **Release side.** `npm run release:agents -- <appVersion> [--yes]` (`scripts/release/agentsPack.mjs`,
    dry run without `--yes`) builds the pack from `agents/dist` against that version's build folder,
    signs it with `MAS_UPDATE_SIGNING_KEY_FILE` (a key the version's `build-info.json` trusts), and
    uploads it with `gh` (jars first, then `agents.json` and its `.sig`). `release:publish` run
    again on a version keeps its pack only while it works with the installer published (`generatedAt`
    later than that installer's agents, every jar on the release or bundled): otherwise it stops
    before any change, or removes the pack with `--drop-agents-pack`. `npm run release:test-feed`
    serves a test pack with faults: `agents-signature`, `agents-older`, `agents-protocol`,
    `agents-redirect`, and `corrupt --target .jar` (D-151).
- **Limits.**
  - The `mas` command line keeps its own agents folder (`agents/dist` or `--agents`): it never reads a
    pack.
  - While a pack is being uploaded, an application that checks between `agents.json` and its `.sig`
    sees a signature that does not match: it says so and finds the pack at the next check.
  - An agent that needs a newer protocol (or a newer engine) still needs a new application version:
    such a pack is refused (`protocol`).
  - A pack downloads only the jars whose bytes differ from the bundled ones, and an unchanged agent
    rebuilt later keeps its bytes: Gradle 9 writes archives with fixed entry dates and a fixed order
    by default, the remapping of Loom and Ornithe keeps them, and javac gives the same classes from
    the same sources (proved below). A change of JDK, of Gradle, or of the Loom, Ornithe or
    ModDevGradle version can change every jar: the next pack then downloads them all (about 33 MB
    for 105 agents). The dry run of `release:agents` lists what it would upload.
  - A pack replaces the whole agents list of its version: a pack that drops an agent removes that
    version until the next pack (the confirmation lists it).
  - A local program that can write the data folder can still swap a jar between its check and the
    game's launch (as for the bundled agents); it cannot make the engine read another manifest.
  - A refused engine restart (work started meanwhile) leaves the pack waiting: **Restart the engine
    now** tries again, and the next start uses it anyway.
- **Proof.** Unit tests: `apps/desktop/test/unit/agentPacks/` (`packCheck`, `packStore`,
  `packFetch`, `agentPackManager`), `apps/desktop/test/unit/engineReload.test.ts`, and after an
  independent security audit (five points, each with a test written failing first): the reload
  handshake (`engine/reloadHandshake.test.ts`: refused while a request is answered or an operation
  runs, a later request answered `engine-unavailable`; `engineReload.test.ts`: not sent while a
  request is in flight, an engine that refuses is kept), the manifest bound to its hash
  (`packages/core/test/minecraft/agentCatalog.test.ts`, `engine/environmentErrors.test.ts`), the
  publish check (`publishAgentsPack.test.ts`: an older pack, a jar neither on the release nor
  bundled, `--drop-agents-pack`), the deadline (`packFetch.test.ts`: a local server sending a byte
  every 20 ms is cut) and links (`packStore.test.ts`: junctions as the packs folder, the version
  folder or an entry leave their target untouched); and
  `scripts/test/agentPacksFeed.test.ts`: the manager of the main process against the real test feed
  offers, installs and uses a signed pack, uses it again at the next start, and refuses each fault
  (signature, older, protocol, corrupted jar, redirect to another host) with the bundled agents kept;
  `scripts/test/agentsPack.test.ts`, `publishAgentsPack.test.ts`, `testFeed.test.ts` for the release
  side. Layout: `apps/desktop/test/layout/agentsPack.spec.ts` (seven states, five widths, 100 % and
  150 % text, the confirmation, a refusal, the shared check button, no focus outline).
  Trial of the packaged application (11 December 2026), a test build of 1.0.0-beta.5 made by
  `dist:dir` with a test key and a local feed, whose bundled agents lacked Minecraft 26.4; the pack
  made by `release:agents --test-config --yes` from `agents/dist` with a later `generatedAt`
  (dry run: "Minecraft versions added: 26.4", one jar to upload), served by `release:test-feed`;
  data, settings and library under `.mas-data/agent-packs-trial/`:
  - `--fault agents-signature`, `agents-older`, `agents-protocol`: the automatic check, then
    **Check for updates**, show each refusal in its words; the bundled agents stay (93 versions);
  - `--fault corrupt --target .jar` and `agents-redirect`: the pack is offered ("Adds 1 Minecraft
    version: 26.4. Downloads 1 file (279 kB)"), confirmed, then refused (`jar`; `host`: "Refusing to
    contact localhost:45790", nothing asked of that host); nothing left in `agent-packs\`;
  - no fault: installed, the engine restarted on it without a crash notice, Settings shows **Newer
    agents** rendering 94 versions, and the Versions screen, which said "Not supported yet" for 26.4
    with the way to Settings → Updates, says **Supported**; at the next start the pack is checked
    again and used;
  - one installed jar altered by a byte: at the next start the bundled agents are used, Settings
    says why ("has 278886 bytes, agents.json says 278885"), the pack folder is removed, and the
    automatic check offers the pack again.
  Second trial after the audit fixes (11 December 2026, commit 4755d1f, same test build made
  again, a library of three collections copied from an earlier trial so that verifying it takes
  about 9 s):
  - `--fault agents-signature`: still refused in its words; the bundled agents stay (93 versions);
  - the pack installed while the library verification ran (both asked in the same instant): no
    restart, the pack waits with **Restart the engine now**; the verification succeeded;
  - **Restart the engine now** asked in the same instant as a new verification: the host does not
    send `reload` ("restart on other capture agents not asked: 1 request(s) in flight"), the engine
    stays ready (0 restarts), the verification succeeds (9.6 s), the pack still waits;
  - **Restart the engine now** once nothing runs: the engine restarts through `reload` without a
    crash notice (0 restarts, no error), Settings shows **Newer agents** rendering 94 versions and
    the Versions screen says **Supported** for 26.4 (the engine read the pack's `agents.json`
    with its `agentsSha256`);
  - a newer pack installed with nothing running: the engine restarts on it by itself through
    `reload`, the older pack folder is removed, and at the next start the pack is checked again
    and used (94 versions, 26.4 **Supported**, no manifest refused).
  The engine's own refusal (`reload-refused`) was not seen in the window: the main process sees
  an operation as soon as the request that starts it is answered, so it refuses first; the engine
  check is proved by `engine/reloadHandshake.test.ts`.
  Reproducible jars (12 December 2026): every jar of `agents/dist`, built on 9 December, rebuilt
  from its sources, one Gradle run per game version with `compileJava`, `processResources`, `jar`
  and, for the Loom and Ornithe builds that remap, `remapJar`, each forced with `--rerun`: the 105
  jars (Fabric, Ornithe and NeoForge builds) have the SHA-256 that `agents.json` gives them, byte
  for byte.
- **Reversible**: yes. Removing the feature leaves the bundled agents in use; installed packs are
  only in the data folder.

### D-248 — A collection acknowledges failures as expected, and its updates show the new ones first

**Status: Accepted (11 December 2026, the owner's request: every update of the 26.4 collection
listed the same 17 failures, 14 `empty_render` and 3 `unsupported`, so a new failure was hard to
see).**

- **Context.** Some elements fail in every version for the same reason: the game draws nothing for
  air, the light block or the structure void (`empty_render`), a block has no inventory render
  (`unsupported`). Rendering them again changes nothing, and no image may be made up in their place
  (I-1). Each preview, report and studio run counted them again as failures, among which a new one
  went unnoticed.
- **Decision.**
  - A collection keeps its acknowledgements in `METADATA/expected-failures.json`
    (`mas.expected-failures` 1.0, `ExpectedFailuresSchema` in `packages/contracts`, published as
    `schemas/expected-failures.schema.json`): one row per element, `key`, `code`, `minecraftVersion`
    and `at`. `workflows/expectedFailures.ts` of core writes it through `library/Transaction`
    (operation `metadata`, one write), as the identifier mappings are written.
  - Only a failure the collection shows can be acknowledged: one of its waiting preview, else one of
    the report of its last integration, with the same code. Anything else is refused (`not-found`)
    and nothing is written. The same pair again writes nothing; another code for the same element
    replaces its row.
  - Matching: same element key, same failure code. An element that fails later with another code is
    a new failure again. One that renders leaves its acknowledgement **no longer used**
    (`noLongerExpected`, contracts): it is listed, never removed automatically (I-5), until the owner
    takes it back.
  - A frozen (historical) collection refuses the change (`FrozenCollectionError`), as it refuses its
    identifier mappings and every other metadata. Its failures are acknowledged before the
    integration that freezes it.
  - **Rejected: a history line for each change.** `HISTORY_OPERATIONS` is a closed list: a new
    operation would make an older Cubefolio unable to read the history, and so to integrate. Each
    row of the file carries its date and the version it was seen in.
  - Engine commands `collections.expectFailures` (pairs key and code) and
    `collections.unexpectFailures` (keys), both with `confirm: true`, refused (`busy`) while an
    operation runs on the collection; `CollectionDetail.expectedFailures` gives the rows.
  - Reports: a failure acknowledged when the report is written carries `expected: true`, and
    `lists.noLongerExpected` names the acknowledged elements that rendered. Only such a report is
    written `mas.report` 1.1 (`reportFormatVersion`); any other stays 1.0. `counts.failed` keeps
    counting every failure (I-8). The HTML report has a tile **Expected failures** next to **Failed
    renders**, which counts the new ones, and lists the expected ones in a quieter section after them.
    The list of reports gives the result **Expected failures only** when every failure was
    acknowledged (`ReportEntry.expectedFailures`, result `expected`).
  - The window splits every list of a collection's failures, new ones first, counted as failures,
    then the expected ones, counted apart (**N expected failures, acknowledged**), never hidden (I-8).
    This covers the plan of a waiting preview, the failures of the last integration, the waiting
    images on the collection's page, the confirmations and the result of an integration, the reports
    and the Rendering Studio (error groups carry `expected`). **Mark as expected…** acknowledges one
    element, **Mark the N "code" failures as expected…** a group of one code; **No longer
    expected…** takes one back. Each change is confirmed by a dialog that says no image is produced
    or replaced and only the classification changes. The window splits a list with the rows read
    now; a report keeps the marks of its time. **Render N elements again…** (last integration,
    Rendering Studio) takes the new failures only; a box adds the expected ones.
  - Command line: `mas` has no command to acknowledge a failure. `mas update show` says
    `failed  N new, M expected (acknowledged for this collection)` and lists **Failed (N)**, then
    **Expected failures, acknowledged (M)**, then **No longer expected (K)**; `--json` marks the
    entries `expected: true` and gives `plan.noLongerExpected`. `mas update preview` prints and exits
    as before: an expected failure is still a failure.
  - The export format does not change (I-10): the file and the 1.1 report are internal files of the
    collection (`docs/ASSET_FORMAT.md`, A.6).
  - Tests: the fake agent of the engine tests lists four failing elements with
    `createTestBackend({ failures: true })` (`MAS_E2E_FAILURES=1` for the build on the fake agent);
    the scenario `expected-failures` of the development pages has one acknowledged failure.
- **Limits.** An acknowledgement holds for an element and a code, whatever the version: one made in
  26.4 also matches the same failure in 26.5. The Rendering Studio reads the acknowledgements when a
  run starts, and the simulated studio of the development pages shows every failure as new. A
  collection copied by **Duplicate** keeps its acknowledgements (its `METADATA/` is copied).
- **Proof.** `packages/contracts/test/expectedFailures.test.ts` (7 tests: matching, split, rows no
  longer used, report 1.1 written only when needed); `packages/core/test/workflows/expectedFailures.test.ts`
  (6: shown failures, transaction writing only `METADATA/`, refusals, frozen collection, the next
  report and `mas update show` marks, another code is new, a render leaves the row unused);
  `apps/desktop/test/unit/engine/expectedFailures.test.ts` (5, the real engine over the fake agent:
  groups by code, detail, next preview split, Studio groups, result `expected`, undo, frozen
  refusal); `apps/desktop/test/unit/expectedFailuresWindow.test.ts` (6, window logic and the
  simulated engine); `packages/cli/test/expectedFailures.test.ts` (`mas update show`, text and JSON);
  `apps/desktop/test/layout/expectedFailures.spec.ts` (11: the split, the confirmations and the undo
  at 375 to 1440 px, text 100 % and 150 %, no internal scroll, no broken word, no missing key, no
  focus outline). The tests of the engine failed before the code.
  Trial of the window built on the fake agent (`electron-vite build --mode e2e`, `MAS_E2E_FAILURES=1`,
  trial folders under `.mas-data/`): the first generation of a 26.2 collection failed on 4 elements;
  **Mark the 3 "empty_render" failures as expected…** then **Mark as expected…** on the bubble column
  wrote the 4 rows, nothing else in `METADATA/` changed and no history line was added; the
  integration's confirmation said **4 expected failures, acknowledged for this collection: not
  integrated, as before**, its report is 1.1 with the result **Expected failures only**. The preview
  of 26.3 showed **Failed · 1 + 2 expected**: the light block (`game_error`, another code) as the
  only new failure, air and the bubble column as expected, the structure void, which rendered, as **1
  acknowledgement no longer used**; the same split in its HTML report (`Failed renders (1)`,
  `Expected failures, acknowledged (2)`, `No longer expected (1)`), in **Reports** and in **Rendering
  Studio** (**Render 1 element again**). **No longer expected…** on air moved it back to the new
  failures (**Failed · 2 + 1 expected**). The trial showed the help of the failed list twice and a
  disabled **Render 0 elements again…** when every failure was expected: both fixed.
- **Reversible**: yes. Without the file, every failure is new again; an older Cubefolio ignores the
  file and reads a 1.1 report as 1.0 (B.3).

### D-249 — Decide by difference: modified elements ordered by their share of differing pixels

**Status: Accepted (11 December 2026, the owner's request: a preview of a large release lists
hundreds of modified elements).** Builds on the decisions of the review (wave 08, D-245, D-246).

- **Context.** A preview of a large Minecraft release can list hundreds of modified elements. The
  owner decided them by class (every modified element) or one by one. The plan already measures each
  of them: `comparison.differentPercent`, the share of its pixels that differ from the image in the
  collection, which the plan's table shows ("0.391 % of the pixels differ"). The window receives
  every entry of the plan except the unchanged ones, with that share (`collections.get` →
  `staged.plan.entries`, the output of `mas update show`): it sees every element that can be
  decided.
- **Decision.**
  - **Order.** **Plan order**, **Least different first**, **Most different first**: in the list of
    modified elements of Updates, and in the review (every filter but New). Measured elements come
    by their share, equal shares in plan order; elements without a measure (new elements, a size that
    changed) follow, in plan order. **Review N elements** from the ordered list opens the review in
    that order (route `update-review`, field `order`).
  - **Threshold.** Four presets: 0.5, 1, 2 and 5 % of the pixels; 0.5 % by default. 0.1 % is not
    offered: it is the default profile's own equivalence threshold
    (`compare.maxDifferentPixelsPercent`), within which an image counts as unchanged and is not
    listed. A card **Decide by difference** in the review says how many pending modified elements
    differ by at most the threshold, and offers **Accept these N** and **Reject these N**. Each is
    confirmed with its impact, as the grouped decisions are; the impact says that decisions already
    taken and elements without a measure stay as they are. The card also says how many modified
    elements differ by more or have no measure.
  - **The share as shown.** The share is compared rounded to three decimals, as the window writes it
    (`{{percent, number}}`): an element shown at 0.5 % is within 0.5 %.
  - **Only pending elements.** The keys are those counted when the card is shown. On confirmation,
    the store keeps only those still pending and within the threshold, so an element decided in
    between is never overwritten. They go as keys through the existing `updates.decide` (in chunks
    of 50,000), as the decisions of a filter already do. They are saved in the plan, one undo step
    takes them back (**Undo: N elements within X % accepted**), and nothing is written to the
    collection (I-6).
  - **No contract change.** The window holds every element that can be decided with its share, so
    the selection is computed there, once (`apps/desktop/src/renderer/state/byDifference.ts`, used by
    the decisions store, the review and the plan's list). Extending the selection of `updates.decide`
    would have duplicated it in the engine for nothing.
  - **Checking by eye.** The review gets a filter **Over X % · N**: the modified elements beyond the
    threshold or without a measure, whatever their decision. **Review only these N** in the card
    selects it, from its first element.
  - The test backend of the e2e build redraws 26.3's healing potion only in a corner (0.391 % of its
    pixels) and the diamond whole (25 %), so that the two modified elements differ by different
    shares.
- **Limits.**
  - The decision by threshold is offered in the review only: Updates lists and orders the modified
    elements, while the decisions and their undo live in the review.
  - The order and the threshold last as long as the open collection, in the session. They come back
    to plan order and 0.5 % on another collection or after a restart.
  - Only presets are offered, no threshold typed in.
  - The share is the plan's: the whole image, transparent pixels included.
  - The keys come from the window's view of the plan. A decision taken elsewhere in between, with
    `mas update accept` before the window reads the plan again, could be replaced, as with the
    existing decisions of a filter.
- **Proof.**
  - `apps/desktop/test/unit/reviewByDifference.test.ts` (11 tests): the rules (rounding, order,
    selection, bounds), the lines of the review, and the decisions store on the simulated engine
    (hundreds of modified elements): the review in order, a threshold decision that keeps an explicit
    decision, is saved by the engine and undone, a stale selection that decides nothing twice, the
    filter beyond the threshold.
  - `apps/desktop/test/unit/engine/decideByDifference.test.ts` (2 tests, the real engine over the fake
    agent): the window reads 25 and 0.391 %, orders them, and the potion alone is decided and undone
    in the plan, the collection's revision unchanged.
  - `apps/desktop/test/layout/reviewByDifference.spec.ts` (11 tests): the plan ordered, the review,
    the confirmation, the decision applied and the filter beyond the threshold at 375 to 1440 px, 100
    and 150 % text; the order followed by the plan and the review, the decision undone.
  - Trial of the e2e build (`electron-vite build --mode e2e`, fake agent, trial data folder): a
    collection generated in 26.2, then 26.3 previewed.
    - **Least different first** lists the potion (0.391 %), then the diamond (25 %).
    - **Most different first**, then **Review 3 elements**, opens the review on the diamond in
      that order.
    - At 0.5 %, **Accept this element** says 1 element and the kept decisions. Once applied,
      `update-plan.json` holds the potion accepted and the diamond and the copper lantern pending.
    - **Review only this element** shows the diamond, **1 of 1**.
    - **Undo: 1 element within 0.5 % accepted** brings the three back to pending. A potion rejected
      by hand leaves nothing within 0.5 or 5 %.
    - The collection stays at revision 1, Minecraft 26.2.
- **Reversible**: yes.

---

## Part 3 — Tool versions at design time

To be taken as is in wave 00, unless a newer compatible stable version exists. The "Retained"
column gives the version actually installed; it is empty for a tool not yet used. Exact npm package
versions: `package.json` and `package-lock.json` (pinned versions, no `^`).

| Tool | Design version | Retained (waves 00 to 07, 27 and 28 November 2026) | Source |
|---|---|---|---|
| Node.js | 24 (LTS) | 24 (`.nvmrc`), tested on 24.22.1 | Owner's PC |
| npm | 11 | 11, tested on 11.19.1 | Owner's PC |
| TypeScript | 5.9 | **6.0.3** (latest stable; requires `"types": ["node"]`) | Launcher |
| Electron | 44 | **44.11.3** (wave 07; 44.11.6, published 4 days earlier, set aside by the two-week rule, D-77) | Launcher |
| electron-vite / Vite | 5 / 7 | 5.0.0 / 7.3.8, `@vitejs/plugin-react` 5.2.0 — wave 07 | Launcher |
| electron-builder / electron-updater | 26 / 6.8 | 26.18.0 / 6.8.11 — wave 10 | Launcher |
| React | 19 | 19.3.1 (`react`, `react-dom`), `@types/react` 19.3.0, `eslint-plugin-react-hooks` 7.1.1 — wave 07 | Launcher |
| Tailwind CSS | 4 | 4.3.5 (`tailwindcss`, `@tailwindcss/vite`) — wave 07 | Launcher |
| vitest / `@vitest/coverage-v8` | 5 | 5.1.2 / 5.1.2; removed with the tests (D-137); back as **4.1.12** without coverage in wave U1 (D-138), chosen to share Vite 7 with the application | Launcher |
| zod | 4 | 4.6.7 | Launcher |
| ESLint / typescript-eslint / `@eslint/js` | | 10.16.0 / 8.74.0 / 10.0.1 | Wave 00 |
| Prettier | | 3.10.1 | Wave 00 |
| Playwright (`@playwright/test`) | | 1.65.1, with Chrome or Edge installed for `test:ui` (D-78) — wave 07; removed with the tests (D-137); back as **1.65.1** in wave U1 for the layout checks, driving the installed Edge (D-138; 1.65.2 set aside by D-77) | Wave 07 |
| i18next / react-i18next | 26 / 17 | 26.7.2 / 17.1.13 — wave 07 | Launcher |
| `@xmcl/core` / `@xmcl/installer` | 2.15 / 6.1 | 2.16.3 / 6.3.7, `@xmcl/unzip` forced to 2.1.2 (2.2.0 published broken) — wave 01 prototype; wave 02: only `@xmcl/core` 2.16.3 remains, `@xmcl/installer` removed from the engine (D-05) | Launcher |
| `yauzl` / `@types/yauzl` | | 3.4.0 / 3.4.0: safe archive reading (`platform/archive.ts`) — wave 02 | Wave 02 |
| JDK for Gradle | 25 | 25 (PC: 25.0.5; CI: Temurin 25) | Owner's PC, required by 26.x |
| Gradle (`agents/common`) | | 9.9.3 (wrapper, distribution fingerprint verified) | Wave 00 |
| JUnit | 5 | 5.14.5 (JUnit 6 requires Java 17 to compile the tests, here with `--release 8`) | Wave 00 |
| Gson | | API 2.2.4 (`compileOnly`); tests also with 2.15.0 (D-23) | Minecraft 1.8 |
| Fabric Loom / Gradle (26.x) | 1.15 / 9.4 | 1.19.6 (`net.fabricmc.fabric-loom`) / 9.9.3 — wave 01, **1.19.7** in wave U4 (D-162); 1.19.6 (`fabric-loom`, remapped) for 1.21.11, 1.20.1 and 1.16.5 — wave 05 | Fabric documentation |
| ModDevGradle (NeoForge agents) | | 2.0.149 (`net.neoforged.moddev`), Gradle 9.9.3, NeoForge 20.6.144 to 26.3.0.119 pinned per version (D-228) — wave U6C | `maven.neoforged.net` |
| Fabric Loader | 0.19 | 0.20.1 for the six families (26.x and 1.8 from wave 01; 1.21.11, 1.20.1, 1.16.5 and 1.12.2 in wave 05) | Owner's mods |
| Ornithe (1.8 and 1.12.2): Loom / Ploceus / Feather | | `1.18.4` / `1.18.5` (pinned in wave 05; `1.18-SNAPSHOT` before) / Feather build 2 for each version, Gradle 9.9.3 | Ornithe repository |
| Reference Minecraft | 26.x and 1.8 | 26.3 (latest stable), 26.4-pre-2 (Vulkan trial), exact 1.8 — wave 01 | Official manifest |
| Stonecutter (close variants of one family) | 0.10 | not retained: `fabric-26` picks a source folder per variant (`mc262`, `mc263`, `mc264`) without this tool (D-57) | Codeberg repository |
| GitHub Actions | | `checkout` v7, `setup-node` v7, `setup-java` v6, `gradle/actions` v6 | Wave 00 |
| gitleaks (CI) | | 8.30.1 (official binary, fingerprint verified) | Wave 00 |

Gradle 9.9.3 and JUnit 5.14.5 were published on the very day of wave 00: to be watched, going back
to the previous version at the first defect observed.

The Ornithe extensions had been declared as `1.18-SNAPSHOT` since the wave 01 prototype: the build
was not pinned. Wave 05 pins them in `legacy-1.8` and `legacy-1.9-1.12` (Loom `1.18.4`, the one the
SNAPSHOT already resolved; Ploceus `1.18.5`, the latest published version, in place of the
`1.18-20261112.145702-5` snapshot). Proof: rebuilt with `--rerun-tasks`, the two jars are
byte-for-byte identical to those of the final sessions and of `test:mc` (`46385b34…` for 1.8,
`49d64f72…` for 1.12.2).

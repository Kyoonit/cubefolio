# Minecraft version compatibility

This document says which versions are supported, by which agent, and with what reservations. It is
updated at every wave that touches an agent. The "Status" column only changes on proof (a real-game
test recorded during a wave).

**What the application renders today: 94 exact Minecraft versions, every release Mojang lists
from 1.0 to 1.7.10 and from 1.13 to 1.21.11, 1.8, 1.8.9, 1.9.4, 1.10.2, 1.11.2, 1.12.2, 26.2, 26.3,
26.4, and eleven snapshots and pre-releases of 26.4 (`26.4-snapshot-1` to `26.4-snapshot-9`,
`26.4-pre-3`, `26.4-rc-1`).** Every
other version of the catalog is listed with its support status and the reason (D-158) but is not
rendered: a version without an agent is refused before any download (invariant I-1).

Last updated: 8 December 2026 (Minecraft 26.4, released that day, 5.10). Before that, 5 December
2026 (wave U5A: every family from 1.8 to 1.21.11, 5.7; wave U5B: 1.0 to
1.7.10 and the engine before 1.8, 5.8; wave U6A: resource packs per version, 5.9, not yet tried
with the real game on every era; wave U6B: Fabric mods on the Fabric families, section 2; wave U6C:
NeoForge mods on eleven versions from 1.20.6, section 2).

## 1. General rule

- A version is **supported** when an agent can render the three types (`inventory`, `blockstate`,
  `entity`) in it and the witness tests of the family pass on that version.
- An **unsupported** version is refused before any download, with a message that names the
  version, the expected family and what to do next. We never try "the closest agent" (I-1).
- Versions earlier than 1.8 were out of scope for version 1. Since wave U5B the engine names their
  families (1.0 to 1.7.10, D-191) and reads their resources (D-182), and every release Mojang lists
  from 1.0 to 1.7.10 is rendered (5.8). The alphas and betas have no family.
- Within a family, the plan declares the last patch of each minor version from 1.8 to 1.12
  (1.8 and 1.8.9, 1.9.4, 1.10.2, 1.11.2, 1.12.2) and every release from 1.13 to 1.21.11. 1.8.1 to
  1.8.8, 1.9 to 1.9.3, 1.10, 1.10.1, 1.11, 1.11.1, 1.12 and 1.12.1 have a family but no jar
  (`no-agent`); so do 26.1 and 26.1.x (section 5.5).

## 2. What each version requires

| Versions | Java | Mojang runtime | Loader | Graphics library |
|---|---|---|---|---|
| 1.0 – 1.7.10 | 8 | `jre-legacy` | Ornithe (gen2 intermediary, Feather; D-192 to D-194, D-202; Ornithe calls 1.0 `1.0.0`, D-201) | LWJGL 2, fixed-function OpenGL; before 1.7 the agent's canvas needs OpenGL 3.0 framebuffers |
| 1.8 – 1.12.2 | 8 | `jre-legacy` | Ornithe (D-02; Legacy Fabric is not on the allowlist, D-37) | LWJGL 2, fixed-function OpenGL |
| 1.13 – 1.14.4 | 8 | `jre-legacy` | Ornithe (`legacy-1.13-1.14`, D-164: Fabric has no intermediary before 1.14) | LWJGL 3 |
| 1.15 – 1.16.5 | 8 | `jre-legacy` | Fabric | LWJGL 3 |
| 1.17 – 1.17.1 | 16 | `java-runtime-alpha` | Fabric | OpenGL 3.2, shaders |
| 1.18 – 1.20.4 | 17 | `java-runtime-beta` / `gamma` | Fabric | OpenGL 3.2 |
| 1.20.5 – 1.21.11 | 21 | `java-runtime-delta` | Fabric | OpenGL, GPU abstraction from 1.21.5 |
| 26.1 and later | 25 | `java-runtime-epsilon` | Fabric (unobfuscated game) | OpenGL or Vulkan |

The exact Java component is always read from the version file (`javaVersion.component`), never
deduced from this table.

**Mods (wave U6B, D-219 to D-227).** A collection takes Fabric mods only on a version whose agent
family is a Fabric one: the rows "Fabric" above, Minecraft 1.15 and later. The Ornithe families
(1.0 to 1.14.4) start Fabric Loader on Ornithe's own intermediary names, which Fabric mods do not
use: those versions take no mod, and the Environment screen says so. Every Fabric family runs
Fabric Loader 0.20.1, the version the checks of the mods compare with; the Java a mod's classes
need is checked against the Java of the version (this table's column). Forge mods are refused at
import (D-229).
Tried with the real game (5 December 2026): Minecraft 1.21.4 (`fabric-1.21.2-1.21.4`) only, with
test mods built for the wave (no third-party mod, no Fabric API): a generation with mods, refusals
before launch, and two launches Fabric Loader refused; 1.12.2 refused `mods-not-supported`. The other
Fabric families are covered by the same code and its tests, not by a real trial with mods.

**NeoForge mods (wave U6C, D-228 to D-234).** A collection takes NeoForge mods only on a version that
has a NeoForge agent: eleven versions, each with one pinned stable NeoForge release (the latest
published by 2 December 2026). A collection's mods are all of one loader: a version listed here takes
Fabric mods or NeoForge mods, never both in one collection.

| Minecraft | NeoForge | FancyModLoader | Java | NeoForge family (shares the code of) |
|---|---|---|---|---|
| 1.20.6 | 20.6.144 | 3.0.45 | 21 | `neoforge-1.20.5-1.21.1` (`fabric-1.20.5-1.21.1`) |
| 1.21 | 21.0.167 | 4.0.23 | 21 | `neoforge-1.20.5-1.21.1` |
| 1.21.1 | 21.1.268 | 4.0.45 | 21 | `neoforge-1.20.5-1.21.1` |
| 1.21.3 | 21.3.100 | 5.0.8 | 21 | `neoforge-1.21.2-1.21.4` (`fabric-1.21.2-1.21.4`) |
| 1.21.4 | 21.4.161 | 6.0.18 | 21 | `neoforge-1.21.2-1.21.4` |
| 1.21.5 | 21.5.101 | 7.0.13 | 21 | `neoforge-1.21.5-1.21.11` (`fabric-1.21.5-1.21.11`) |
| 1.21.8 | 21.8.57 | 9.0.18 | 21 | `neoforge-1.21.5-1.21.11` |
| 1.21.10 | 21.10.64 | 10.0.32 | 21 | `neoforge-1.21.5-1.21.11` |
| 1.21.11 | 21.11.48 | 10.0.36 | 21 | `neoforge-1.21.5-1.21.11` |
| 26.2 | 26.2.0.95 | 11.0.16 | 25 | `neoforge-26` (`fabric-26`) |
| 26.3 | 26.3.0.119 | 12.0.17 | 25 | `neoforge-26` |

No NeoForge: every version before 1.20.5 (NeoForge runs those games in other names than Mojang's,
which the agents are written in), the versions NeoForge has only beta releases for (1.20.5, 1.21.2,
1.21.6, 1.21.7, 1.21.9), 26.1.x (no Cubefolio agent) and the 26.4 snapshots (no NeoForge release).
Each NeoForge agent shares the render code and the render revision of the Fabric agent of the same
version; the NeoForge-only difference is one mixin of 1.20.6 to 1.21.4 (`ChristmasChestMixin`,
D-228). Tried: a development launch of each of the eleven agents up to the title screen with no mixin
error (5 December 2026); the real NeoForge installation of 1.21.1 and 1.21.11 (D-233); test mods on
NeoForge 21.1.268 and 26.3.0.119 in development launches (D-231, D-234); then, on 5 December 2026,
a real capture of every one of the eleven versions through `mas update preview` with a test mod of
the wave's own source (its texture and item drawn), after NeoForge was installed from the real hosts
(D-233). On NeoForge, 11 to 24 images per version differ from the vanilla collection (tilted faces,
and the blaze on 1.21.8 to 1.21.11): NeoForge's own render (D-234). In the application, 1.21.1 with a
NeoForge mod generated 2,541 new images, 17 failed, as with `mas`.

## 3. Agent families

The boundaries are design hypotheses based on the major breaks in the rendering API. The wave that
builds a family confirms or moves them, and corrects this table.

| Family | Target versions | Break that opens the family | Rank | Wave | Status |
|---|---|---|---|---|---|
| `legacy-1.0-1.2` | 1.0 – 1.2.5 | Numeric ids, two texture atlases | 3 | U5B | Agent 0.1.0 (Ornithe gen2, Feather build 2, Java 8): the seven releases Mojang lists declared, variants `mc100` and `mc110`, render revision 0 (5.8) |
| `legacy-1.3-1.5` | 1.3.1 – 1.5.2 | Integrated server (1.3), one file per texture (1.5) | 3 | U5B | Agent 0.1.0 (Ornithe gen2, Feather build 2, Java 8): the nine releases Mojang lists declared, variants `mc130` to `mc150`, render revision 0 (5.8) |
| `legacy-1.6` | 1.6.1 – 1.6.4 | Resource packs, `assets/` in the jar | 3 | U5B | Agent 0.1.0: 1.6.1, 1.6.2 and 1.6.4 declared (no 1.6.3 in the manifest), render revision 0 (5.8) |
| `legacy-1.7` | 1.7.2 – 1.7.10 | Registry names for blocks and items | 3 | U5B | Agent 0.1.0: the nine releases declared, render revision 0 (5.8) |
| `legacy-1.8` | 1.8 – 1.8.9 | JSON models for blocks and items | **1** | 01, 02, 03, 04, U5A | Prototype proved on exact 1.8 (wave 01); agent 0.2.0: real session up to `ready` on exact 1.8 (wave 02); agent 0.3.0: icons and block views, complete generation on exact 1.8 (wave 03); agent 0.4.0: entity portraits under four cameras, complete generation on exact 1.8 (wave 04, 5.4); wave U5A: 1.8 and 1.8.9 declared, variants `mc180` and `mc189`, render revision 1 (5.7); wave U5B: render revision 2 (rescaled normals, the falling block at the fixed spot; 5.7) |
| `legacy-1.9-1.12` | 1.9 – 1.12.2 | Second hand, item model overrides | 2 | 05, U5A | Agent 0.5.0 (Ornithe, Feather 2, Java 8): complete generation on exact 1.12.2 (wave 05, 5.5); wave U5A: 1.9.4, 1.10.2, 1.11.2 and 1.12.2 declared, variants `mc109` to `mc112`, render revision 2 (5.7) |
| `legacy-1.13-1.14` | 1.13 – 1.14.4 | Flattening of identifiers, LWJGL 3 | 3 | U5A | Agent 0.5.0 (Ornithe gen2, Feather names, Java 8): the eight releases declared, render revision 0 (5.7). Replaces the `legacy-1.13` and `fabric-1.14` families of the plan (D-164) |
| `fabric-1.15-1.16` | 1.15 – 1.16.5 | Render layers and vertex consumers | 2 | 05, U5A | Agent 0.5.0: complete generation on exact 1.16.5 (wave 05, 5.5); wave U5A: the nine releases declared, render revision 1 (5.7) |
| `fabric-1.17-1.19.2` | 1.17 – 1.19.2 | Mandatory shaders | 3 | U5A | Agent 0.5.0: the eight releases declared, render revision 0 (5.7) |
| `fabric-1.19.3-1.20.4` | 1.19.3 – 1.20.4 | Overhaul of creative tabs and registries | 2 | 05, U5A | Agent 0.5.0: complete generation on exact 1.20.1 (wave 05, 5.5); wave U5A: the seven releases declared, render revision 3 (5.7) |
| `fabric-1.20.5-1.21.1` | 1.20.5 – 1.21.1 | Item components instead of NBT | 3 | U5A | Agent 0.5.0: the four releases declared, render revision 0 (5.7) |
| `fabric-1.21.2-1.21.4` | 1.21.2 – 1.21.4 | Entity render states, item model definitions (1.21.4) | 3 | U5A | Agent 0.5.0: the three releases declared, render revision 1 (copied from `fabric-1.21.5-1.21.11`, D-180; 5.7) |
| `fabric-1.21.5-1.21.11` | 1.21.5 – 1.21.11 | GPU abstraction, deferred UI (1.21.6) | 2 | 05, U5A | Agent 0.5.0: complete generation on exact 1.21.11 (wave 05, 5.5); wave U5A: the seven releases declared, render revision 2 (5.7) |
| `fabric-26` | 26.1 and later | Unobfuscated game, Vulkan | **1** | 01, 02, 03, 04, 05, U4 | Prototype proved on 26.3 and 26.4-pre-2 (wave 01); agent 0.2.0: real session up to `ready` on 26.3 (wave 02); agent 0.3.0: icons and block views, complete generation on 26.3 (wave 03); agent 0.4.0: entity portraits under four cameras, complete generation on 26.3 (wave 04, 5.4); agent 0.5.0: 26.2 and 26.3 proved, one jar per version (wave 05, 5.5); 26.1.2 not supported; wave U4: eleven 26.4 snapshots proved and declared, variants `mc263`, `mc264s2` and `mc264`, render revision 2 (5.6) |
| `neoforge-1.20.5-1.21.1` | 1.20.6, 1.21, 1.21.1 | NeoForge loader entry (only for NeoForge mods, D-228) | — | U6C | Agent 0.1.0 (ModDevGradle 2.0.149), the code of `fabric-1.20.5-1.21.1`, render revision 0; development launch to the title screen, then a real capture of each version (5 December 2026, D-228) |
| `neoforge-1.21.2-1.21.4` | 1.21.3, 1.21.4 | NeoForge loader entry | — | U6C | Agent 0.1.0, the code of `fabric-1.21.2-1.21.4`, render revision 1; development launch and a real capture of each version |
| `neoforge-1.21.5-1.21.11` | 1.21.5, 1.21.8, 1.21.10, 1.21.11 | NeoForge loader entry | — | U6C | Agent 0.1.0, the code of `fabric-1.21.5-1.21.11`, render revision 2; development launch and a real capture of each version |
| `neoforge-26` | 26.2, 26.3 | NeoForge loader entry | — | U6C | Agent 0.1.0, the code of `fabric-26`, render revision 2; development launch and a real capture of each version |

**Rank 1**: the two reference families, required to validate waves 01, 03 and 04.
**Rank 2**: required to validate wave 05 (versions 1.12.2, 1.16.5, 1.20.1, 1.21.11). Wave 05 also
extends `fabric-26` to the second-to-last stable version.
**Rank 3**: built on demand with the same method as wave 05; wave U5A built those from 1.13 to
1.21.4, wave U5B builds those before 1.8.

The breaks cited for 1.17, 1.21.2, 1.21.4, 1.21.5 and 1.21.6 came from general knowledge of the
game. Wave U5A found them where this table puts them, in the decompiled sources of each version:
core shaders from 1.17, render states and the main render target from 1.21.2, item model
definitions in 1.21.4, the GPU abstraction in 1.21.5, deferred interface drawing from 1.21.6 (5.7).
Before 1.8, wave U5B found the breaks the table names: the integrated server and creative tabs from
1.3 (before, the client ticks its world), stitched atlases with one file per texture in 1.5, resource packs under `assets/` in 1.6,
registry names in 1.7.2 (5.8).

## 4. Reference versions

| Collection type | Version | Family | Note |
|---|---|---|---|
| Vanilla — Current | Latest stable (26.3 at design time) | `fabric-26` | Follows `latest.release` of the official manifest |
| Update trial | Second-to-last stable (26.2 at design time) | `fabric-26` | Added in wave 05: wave 06 needs two consecutive versions to prove a real update |
| Vanilla 1.8 | Exact 1.8 | `legacy-1.8` | Loading proved in wave 01 (5.1) |
| Vanilla 1.12.2 | 1.12.2 | `legacy-1.9-1.12` | |
| Vanilla 1.16.5 | 1.16.5 | `fabric-1.15-1.16` | |
| Vanilla 1.20.1 | 1.20.1 | `fabric-1.19.3-1.20.4` | |
| Vanilla 1.21.x | 1.21.11 | `fabric-1.21.5-1.21.11` | Last version of the 1.21 series |

## 5. Open points

### 5.1 Exact Minecraft 1.8 — settled in wave 01

**Exact 1.8 loads.** Ornithe gen2 (Fabric Loader 0.20.1, `calamus-intermediary-gen2:1.8`, Feather
mappings `1.8+build.2`) loads the agent on the official 1.8, launched with Mojang's Java 8 runtime
(`jre-legacy`, 8u51) and LWJGL 2.9.1. The twelve witnesses are rendered. The historical collection
therefore uses **1.8**, and falling back to 1.8.9 is not needed.

Launch details:

- the Ornithe profile inherits from a `1.8-vanilla`; the launcher makes it inherit from the
  official 1.8;
- Ornithe needs no particular system property (the launcher adds `-Dfabric.fixPackageAccess=true`
  only for Legacy Fabric, which was not retained);
- the studio world is a superflat with one layer of bedrock (D-09).

### 5.2 Vulkan (26.2 and later)

| Version | State |
|---|---|
| 26.2 | State known at design time: Vulkan experimental; "Default / Prefer Vulkan / Prefer OpenGL" setting; OpenGL by default. Checked in wave 05: agent 0.5.0, complete generation under OpenGL (NVIDIA GeForce RTX 3080 card), the `fabric-26` preset requesting OpenGL; no Vulkan trial is recorded for 26.2 |
| 26.3 (stable) | Checked in wave 01: `preferredGraphicsBackend` setting respected; OpenGL 3.3 and Vulkan 1.4 give bit-identical images. Re-checked on 2026-11-29 under Vulkan 1.4.357 (driver 621.01, `MAS_GRAPHICS_BACKEND=vulkan`, fresh instance, issue #17): 143 witnesses bit-identical to the OpenGL gallery (D-124) |
| 26.4-pre-2 | Checked in wave 01: launches under Vulkan and under OpenGL, images bit-identical between them and with 26.3; two GPU API calls changed (D-16) |
| 26.4-rc-1 | Checked in wave U4 (D-163): with `MAS_GRAPHICS_BACKEND=default` the game chooses Vulkan (`VulkanBackend` in `game.log`); the engine still asks for OpenGL unless told otherwise (D-124). Whole generation under Vulkan against OpenGL: 2,949 of 2,951 images identical, `end_gateway` (20 pixels, at most 3/255) and `end_portal` (16 pixels, 4/255) within the tolerance of D-11 |

Consequence: the `fabric-26` agent only uses the game's GPU abstraction, and the calls that change
from one version to the next are isolated in one class per variant (D-16; since wave 05, `GpuCalls`
and `GameCalls` for 26.2, 26.3 and 26.4, 5.5). Full measurements: wave 01 real-game runs.

### 5.3 Hidden window

Optional capability per family (`capabilities.hiddenWindow`). Measured in wave 01 by reading the
Windows state of the game window (visible, minimized) every 200 ms during a launch:

| Family | Method | Result |
|---|---|---|
| `fabric-26` (26.3) | SDL3: `SDL_HideWindow` or `SDL_MinimizeWindow` | Window really hidden or minimized. It stays visible at startup, for about 4 s, until the title screen. Minimized, the game limits its frames per second: capture takes 6.9 s instead of 2.1 s |
| `legacy-1.8` | LWJGL 2 has no API for this: a `ShowWindow` (Win32) call by reflection in LWJGL 2's internal Windows code | Window really hidden. Visible for about 1.1 s at startup. Minimized, no slowdown measured. Relies on an internal class: to be confined to this family and tested at each version |

In all modes (normal, minimized, hidden, covered by another window), the 24 images of a launch are
bit-identical to those of the reference launch, on both poles.

### 5.4 Entities and variants (agent 0.4.0, wave 04)

The 0.4.0 agents announce the `entity` type (portraits). Each family carries its catalog
`catalog/entities.json` (`mas-entity-catalog/1`, D-50), which only contains names of properties and
values (I-4). Discovered values come from the game of the rendered version.

| | `fabric-26` (26.3) | `legacy-1.8` (1.8) |
|---|---|---|
| Identifier of an entity | Registry identifier (`minecraft:zombified_piglin`) | `minecraft:` + registered name in lower case (`minecraft:pigzombie`, D-48) |
| Types in the group table | 161 | 60 |
| Types with a catalog entry (variants or baby) | 51 | 18 |
| of which with at least one variant dimension | 25 | 12 |
| of which with a baby fragment (`includeBabies`) | 42 | 12 |
| Dimensions according to the catalog | Colour (sheep, shulker), types discovered in the registries (cat, wolf, frog, cow, pig, chicken, painting, villager: type and profession), game enumerations (axolotl, parrot, rabbit, fox, llama, mooshroom, panda, horse), size (slime, magma cube, Phantom), charge (creeper), tropical fish, optional villager level | Colour (sheep), type (ocelot, rabbit, skeleton, zombie, guardian, creeper), profession (villager), coat and markings (horse), size (slime, magma cube), motive (painting) |
| Player | Outside the enumeration (not created through the registry) | Outside the enumeration (never registered) |
| Entities without a visual | `area_effect_cloud`, `block_display`, `evoker_fangs`, `interaction`, `item`, `item_display`, `marker`, `ominous_item_spawner`, `text_display`: `empty_render`, outside the success rate | `minecraft:item`: `unsupported`, with explanation |
| Cameras | `default`, `front`, `side`, `back` (same angles, `studio/Camera.java`) | Same |

Detail of the variants, special cases and framing: `docs/RENDERING_GUIDE.md`, section 8. The catalog
sizes are those of the 0.4.0 agent files, not a number of rendered images; the renders, success
rates and measurements come from the wave 04 real-game runs, which serve as proof for the table of
section 7.

### 5.5 Wave 05 families (agents 0.5.0)

Source: wave 05 notes and real-game runs (the "Proof" column of table 7). A version is only
declared after a real trial (`mas session smoke`, complete generation, witnesses).

**`fabric-26`: 26.2 added to 26.3 (D-57).** A single jar for both versions is impossible: code
compiled against 26.3 does not load in 26.2 (12 classes and 10 members are missing). The adapter
therefore has source variants (`src/mc262`, `src/mc263`, `src/mc264`, each with `GpuCalls` and
`GameCalls`) and `gradle.properties` declares `minecraft_versions=26.2,26.3`: one jar per version
(`agents/README.md`). What differs from 26.3:

| Element | 26.2 | 26.3 |
|---|---|---|
| GPU abstraction package | `com.mojang.blaze3d` (`GpuFormat`, `buffers`, `systems.GpuDevice`, `textures`) | `com.mojang.renderpearl.api` |
| Drawing "features" | `renderAllFeatures(SubmitNodeStorage)`: each draw opens its pass on `RenderSystem.outputColorTextureOverride` and `outputDepthTextureOverride` | `prepareFrame`, pass opened by the caller, then `renderAllFeatures(pass, frame)` |
| Applying a rotation | `PoseStack.mulPose` | `PoseStack.rotate` |
| Beds | `BedBlock` | `AbstractBedBlock` (new straw bed) |
| Mixin target of frame drawing | `GameRenderer.render(DeltaTracker, boolean)` | `GameRenderer.render()` |
| Enumeration | 4,488 jobs, 158 entities | 4,625 jobs: 137 more, all content added in 26.3 (poplar wood, straw bed, cushions, concrete and wool slabs and stairs, named exploration maps, `shelf_mushroom`, `red_shrub`) |

Everything else (registries, models, `ItemModelResolver`, light, entities) is identical. Results on
26.2 (jar `mas-agent-fabric-26-0.5.0+26.2.jar`, 268,964 bytes):

- `ready` in 14.3 s, capabilities `inventory`, `blockstate`, `entity`, `variants`;
- 4,488 jobs: 4,444 rendered, 41 without a visual, 3 failures, 0 quarantine, in a single launch;
- without a visual: the same 41 as in 26.3 (`air`, `cave_air`, `void_air`, `moving_piston`, and 9
  entities under four cameras); failures: the same 3 `unsupported` fluids;
- two generations in a row: 4,443 identical images, 1 within tolerance
  (`entity:minecraft:sheep#white`, one pixel, difference 4/255, the same as in 26.3), 0 different;
- `26.2.json` witnesses: 90 of 90.

Replay of 26.3 with the 0.5.0 agent: 4,625 jobs, 4,581 rendered, **4,581 identical out of 4,581**
to the existing gallery, without blessing it again; witnesses 90 of 90. The engine chooses the jar
of the requested version, and the loader refuses a jar of another version (`fabric.mod.json`
requires `minecraft` equal to the jar's version).

Other versions tried:

- **26.1.2**: abandoned. The `mc262` variant compiled against 26.1.2 gives 56 errors (no
  `GpuFormat`, clearing by `int` and not `Vector4fc`, other signature of `renderAllFeatures`,
  `EntityTypes` unknown, different registries). It would take an `mc261` variant and changes to the
  shared code. Nothing is declared.
- **26.4-pre-2**: the `mc264` variant still compiles; not declared, as before (rendered in wave
  U4 and still not declared, 5.6).

**`fabric-1.21.5-1.21.11`: 1.21.11, new family.** Obfuscated game: `fabric-loom` Loom plugin with
official Mojang mappings and `remapJar`, Java 21 (`java-runtime-delta`). What differs from 26.3:

| Subject | 26.3 (`fabric-26`) | 1.21.11 |
|---|---|---|
| Render hook | `renderFrame` | Call of `GameRenderer.render(DeltaTracker, boolean)` in `runTick` |
| Current screen | `mc.gui.screen()`, `mc.gui.overlay()` | `mc.screen`, `mc.getOverlay()` |
| Off-screen drawing | Explicit render pass | Global targets `RenderSystem.output*Override` and the game's `FeatureRenderDispatcher` |
| Depth clear | 0.0 | 1.0 |
| Block view | `BlockModelResolver` and `BlockModelRenderState` | No `BlockModelResolver`: block model and the level's block entity rendering (`BlockEntityRenderDispatcher.submit`) |
| Bed | Block models `red_bed_head` and `red_bed_foot` | `BedRenderer`, texture `entity/bed/red` |
| Base textures | `entity/banner/banner_base`, `entity/shield/shield_base_nopattern` | `entity/banner_base`, `entity/shield_base_nopattern` |
| Item tints | `IntList` | `int[]` |
| Entity types | `EntityTypes`, `EntitySpawnRequest` | `EntityType`, `EntitySpawnReason.COMMAND` |
| Spawn egg | `Optional` | Nullable |
| `scoreText` of a render state | Present | Absent |
| Entity registry | 161 types | 157 types (without `sulfur_cube`, `poplar_boat`, `poplar_chest_boat`, `cushion`) |

No refmap: Loom 1.19 remaps the Mixin annotations during `remapJar`. Results on 1.21.11 (jar
`mas-agent-fabric-1.21.5-1.21.11-0.5.0+1.21.11.jar`, 270,151 bytes):

- installation in 25.2 s; `ready` in 26.2 s; 1,505 items, 1,166 blocks, 157 entities;
- 4,451 jobs (1,904 icons, 303 block views, 2,244 portraits): 4,407 rendered, 41 without a visual
  (the same as in 26.3), 3 failures (`unsupported` fluids), 0 quarantine; 5 min 26 s;
- second generation: 4,407 identical out of 4,407 to the first (0 within tolerance);
- `1.21.11.json` witnesses: 90 of 90;
- cross-check with `minecraft-data` 3.119.0: 1,505 items on both sides, no difference in name, meta
  or identifier; only difference, the stack size of `air` (game 0, base 64).

Particulars:

- **Identical variants**: 19 groups, the 17 of 26.3 plus `rabbit#evil` = `rabbit#white` from the side
  and from the back (in 1.21.11, `caerbannog.png` only differs from `white.png` by 16 texels, eyes
  and front face, invisible from the side and the back).
- The End portal and the End gateway show the effect of the End sky, identical between two sessions.
- The `entities.json` catalog follows the groups of 26.3 (exceptions of D-54); no variant later than
  1.21.11.
- Versions 1.21.5 to 1.21.10 were not tried in wave 05; wave U5A declares them (5.7).

**`fabric-1.19.3-1.20.4`: 1.20.1, new family.** Obfuscated game: `fabric-loom` 1.19.6, official
Mojang mappings, jar remapped to intermediary names, `release` 17 (`java-runtime-gamma`). No GPU
abstraction: off-screen canvas `TextureTarget` and reading by `glReadPixels`, like `legacy-1.8`.
What differs from 26.3:

| Subject | 26.3 (`fabric-26`) | 1.20.1 |
|---|---|---|
| Identifiers | `Identifier` | `ResourceLocation` |
| Icons | Render state of the stack | `ItemRenderer.getModel` then `ItemRenderer.render` in `GUI` context, flat or 3D lighting according to `usesBlockLight` |
| Block views | `BlockModelResolver` | `BlockRenderDispatcher.renderSingleBlock`; blocks with a block entity by `BlockEntityRenderDispatcher.renderItem` |
| Variant registries | Types discovered in the registries (5.4) | Built-in registries (`CAT_VARIANT`, `FROG_VARIANT`, `PAINTING_VARIANT`…) |
| Entity variants | See 5.4 | NBT of the era (`Color`, `variant`, `Variant`, `RabbitType`, `Type`, `Size`…); phantom `Size` in upper case; no variants of cow, wolf, pig or chicken |
| Entity types | 161 | 124 (`potion`, `boat`, `chest_boat` unique; no `armadillo`, `breeze`, `bogged`, `creaking`, `wind_charge`) |
| `short_grass` | Yes | `grass` (renamed in 1.20.3) |

No refmap: `verifyJar` checks that each Mixin class names the game in intermediary names
(`net/minecraft/class_…`) and no official name any more. Results on 1.20.1 (agent 0.5.0, jar of
264,960 bytes):

- installation in 17.8 s; `ready` in 25.6 s; 1,255 items, 1,003 blocks, 124 entities; maximum canvas
  8,192 px;
- final session `render-20261128-064455-e58f`: 3,888 jobs (1,594 icons, 258 block views, 2,036
  portraits), 3,844 rendered (99.9% excluding without-visual), 41 without a visual (the same types as
  in 26.3, except that `fishing_bobber` replaces `ominous_item_spawner` and `evoker_fangs` remains),
  3 failures (`unsupported` fluids), 3,844 images identical to the gallery; babies: 826 rendered out
  of 835 jobs, 0 failures;
- two generations of the agent before the final session: 3,840 of 3,840 identical; the final session
  adds 4 (leash knot);
- `1.20.1.json` witnesses: 89 of 89;
- `minecraft-data` cross-check 3.119.0: 1,255 items on both sides, no difference in name; only
  difference, the stack of `air` (0 against 64); blocks 1,003 against 1,003.

Particulars:

- **Leash knot fixed during the batch**: in 1.20.1, `leash_knot` is a `HangingEntity` whose
  `setDirection` does nothing; it used to fail as `unsupported`, the agent now leaves it as is (leash
  cube checked by eye).
- Witnesses: the black wolf is removed (no wolf variants in 1.20.1); the cow and the wolf have no
  variant; `short_grass` becomes `grass`.
- Fidelity findings, not defects: the End portal only has its top face (`shouldRenderFace` of
  1.20.1); the compass at rest differs from that of 26.3 (`103d3dc7` against `18a88f05`, D-115); the
  bat has the old model and flies at age 0; the spawn egg is a tinted `item/template_spawn_egg`.
- Identical variants: paintings from the side and the back, panda and rabbit from the side and the
  back, `plains.cartographer@side` = `plains.none@side` (villager and zombie villager).
- Other versions of the range: no trial in wave 05; wave U5A declares 1.19.3 to 1.20.4 (5.7).

**`legacy-1.9-1.12`: 1.12.2, new family.** Ornithe gen2, Feather 2 (build 2), Fabric Loader 0.20.1,
plugins `fabric-loom` and `ploceus`, `release` 8, runtime `jre-legacy` 8u51. What differs from 1.8:

| Subject | 1.8 (`legacy-1.8`) | 1.12.2 |
|---|---|---|
| Icons | `RenderItem` | `ItemRenderer.renderGuiItem(null, stack, 0, 0)`: model overrides resolved (compass and clock at value 0 with a null entity, bow and fishing rod at rest) |
| Colours | `Block.getColor`, `Item.getColorTint` | `getBlockColors().get(state, world, pos, tint)` (inventory colour outside the world), `ItemColors` |
| Block views | Integer render type | `RenderType` enum; model by `BlockModelRenderer.render`; bed and Shulker box are blocks with a block entity |
| Bed | Without colour (`bed#null`) | Colour (`red_bed`, `bed#meta-14`) |
| Creative tabs | `getSubItems` lists | 12 tabs; `HOTBAR` throws an exception in `addItems`; search rebuilds its list from the registry |
| Stacks | Nullable `ItemStack` | `ItemStack.EMPTY` |
| Entity identifier | Registered name in lower case (D-48) | Registry identifier (complement to D-48) |
| Static `BossBar` | Saved and restored | Absent since 1.9: no more save-restore |

Results on 1.12.2 (jar `mas-agent-legacy-1.9-1.12-0.5.0+1.12.2.jar`, 275,459 bytes):

- `ready` in 23.8 s; enumeration: 908 items, 117 blocks, 211 entity entries;
- session A `render-20261128-053848-60bb`: 1,869 jobs, 1,848 rendered (99.7% excluding
  without-visual), 15 without a visual, 6 `unsupported`, 2 min 32 s;
- session B `render-20261128-054143-f137`: same figures, **1,848 identical out of 1,848** to A;
- without a visual: `air` (icon and block), `piston_extension`, `area_effect_cloud`,
  `evocation_fangs` and `item` without a stack (4 cameras each); `unsupported`: `end_portal`,
  `end_gateway`, `water`, `flowing_water`, `lava`, `flowing_lava`;
- `1.12.2.json` witnesses: 84 of 84 on A and on B;
- `minecraft-data` cross-check: 411 items in the game against 410 (`air` in addition), 0 numeric
  identifier differences (other differences: section 6).

A first version of the code gave 10 failures, including 4 game errors on `falling_block` (fixed:
reading an empty compound before placement, the block becomes sand as with `/summon`). Other
versions of the range: no trial in wave 05; wave U5A declares 1.9.4, 1.10.2 and 1.11.2 (5.7).

**`fabric-1.15-1.16`: 1.16.5, new family.** Obfuscated game, Java 8 (`jre-legacy` 8u51, LWJGL 3):
`fabric-loom` 1.19.6, official Mojang mappings, jar remapped to intermediary names, `release` 8
(`-Xlint:all -Werror`), Fabric Loader 0.20.1, no Fabric API. No core shaders: the game still drives
OpenGL's matrices in fixed-function mode (deprecated `RenderSystem` calls, alpha test), like
`legacy-1.8` and unlike 1.20.1. What differs from 1.20.1:

| Subject | 1.20.1 (`fabric-1.19.3-1.20.4`) | 1.16.5 |
|---|---|---|
| Registries | `BuiltInRegistries` | Static registries `Registry.ITEM`, `BLOCK`, `ENTITY_TYPE` |
| Studio world | `createWorldOpenFlows().createFreshLevel` with `WorldOptions` and `WorldDimensions` | `Minecraft.createLevel(name, LevelSettings, RegistryHolder, WorldGenSettings)` with `DataPackConfig.DEFAULT`; flat generator of biome `the_void` |
| Creative tabs | `displayItems` (1.19.3 and later) | `CreativeModeTab.TABS` array and `Item.fillItemCategory` per tab; the name of a tab is its `langId` |
| Projection and view | `setProjectionMatrix`, model view `PoseStack`, shaders | `RenderSystem.matrixMode`, `loadIdentity`, `ortho`, `translatef`, `scalef` |
| Icons | `ItemRenderer.getModel` then `render` in `GUI` context | Same path as `ItemRenderer.renderGuiItem`: model without a level (compass and clock at their rest image), lighting `setupForFlatItems` or `setupFor3DItems` according to `usesBlockLight` |
| Entity lighting | `setupForEntityInInventory` | Absent: `setupFor3DItems`, which is what the 1.16.5 inventory does |
| Level light | Not applicable in wave 05; the same mixin since wave U5A (D-166) | `LevelLightMixin`: full light while the studio draws (paintings and falling block read `LevelRenderer.getLightColor`, zero under the platform) |
| Neutral mobs | `readPersistentAngerSaveData(Level, …)` tests `instanceof ServerLevel` | `readAdditionalSaveData` casts to `ServerLevel`: six `*AngerMixin` mixins supply the integrated server's level (D-63) |
| Entity types | 124 | 108 |

No refmap, as in 1.20.1 (`verifyJar` checks the intermediary names). Results on 1.16.5 (agent
0.5.0, jar `mas-agent-fabric-1.15-1.16-0.5.0+1.16.5.jar`, 271,642 bytes):

- `ready` after installation: 976 items, 763 blocks, 108 entities, 125 languages, clean stop;
- final session `render-20261128-065625-fa81`: 3,300 jobs (1,245 icons, 167 block views, 1,888
  portraits under four cameras), **3,276 rendered (99.8% excluding without-visual)**, 17 without a
  visual, 7 `unsupported` failures, 0 quarantine;
- without a visual: `air` (icon), `air`, `cave_air`, `void_air` and `moving_piston` (block views),
  `area_effect_cloud`, `evoker_fangs` and `item` under four cameras; failures: the `water`, `lava`
  and `bubble_column` fluids, and `fishing_bobber` under four cameras (D-61);
- 3,276 images identical to those of session `render-20261128-065250-91a0`, with the same jar;
- babies (31 entities with their babies): 636 of 636;
- `1.16.5.json` witnesses: 86 of 86;
- `minecraft-data` 3.119.0 cross-check: 976 item identifiers in the game, 975 in the base (only `air`
  in addition); `warped_fungus_on_a_stick` has a stack of 1 (the base says 64); 12 disc names differ
  (the game says "Music Disc", the base "13 Disc"); no metadata or numeric identifier difference.

Particulars:

- **`fishing_bobber`**: `EntityType` declares it with `Builder.createNothing`, `create` returns
  `null`. The `unsupported` failure ("the game refused to create") stays explicit and counts in the
  rate; in 1.20.1 the same type is without a visual (D-61).
- **Bat**: its constructor calls `setResting(true)` unconditionally, on the client side too: it is
  hanging, wings folded (in 1.20.1 it flies).
- **End portal**: top face only (`TheEndPortalRenderer` of this version).
- Fidelity findings, not defects: clock with a 60° yellow tint; red stained glass more opaque than in
  1.20.1 (mean alpha 0.59 against 0.46); blue zombie, brown cow, green charged creeper; potion
  colours of the era (swiftness #7CAFC6, healing #F82423).
- Identical variants: paintings from the side and the back, panda from the side and the back,
  `rabbit#caerbannog` = `rabbit#white` from the side and the back, `plains.cartographer@side` =
  `plains.none@side` (villager and zombie villager).
- **Other versions of the family** were not tried in wave 05; wave U5A declares 1.15 to 1.16.5
  (5.7). Correction: 1.16 and 1.16.1 do have `WorldGenSettings` and `RegistryAccess`; what they
  lack are the worldgen registries of 1.16.2 (their studio world uses `Biomes.THE_VOID` and
  `defaultDimensions(seed)`). 1.15.x has neither and creates its world as 1.15 does.

**Final sessions of wave 05**, with the jars of the committed code (those quoted by the wave
report). Exception: the 1.20.1 session ran on the jar placed before `f77d0d0`, which removes baby
squid, glow squid and dolphin from the catalog; it does not render babies, and the final jar passed
the witnesses (real-game test of the time) and the babies session (826 of 835):

| Version | Family | Session | Rendered / jobs | Comparison with the gallery | Witnesses |
|---|---|---|---|---|---|
| 26.2 | `fabric-26` | `render-20261128-063423-b677` | 4,444 / 4,488 | 4,444 identical | 90 of 90 |
| 26.3 | `fabric-26` | `render-20261128-063938-7922` | 4,581 / 4,625 | 4,580 identical, 1 within tolerance (`sheep#white`) | 90 of 90 |
| 1.21.11 | `fabric-1.21.5-1.21.11` | `render-20261128-062706-2d3c` | 4,407 / 4,451 | 4,406 identical, 1 within tolerance; no `class_NNNNN` hint | 90 of 90 |
| 1.20.1 | `fabric-1.19.3-1.20.4` | `render-20261128-064455-e58f` | 3,844 / 3,888 | 3,844 identical | 89 of 89 |
| 1.16.5 | `fabric-1.15-1.16` | `render-20261128-065625-fa81` | 3,276 / 3,300 | 3,276 identical to `…-065250-91a0` | 86 of 86 |
| 1.12.2 | `legacy-1.9-1.12` | `render-20261128-064956-2865` | 1,848 / 1,869 | 1,848 identical | 84 of 84 |
| 1.8 | `legacy-1.8` (0.4.0, D-62) | `render-20261128-065201-c717` | 1,421 / 1,434 | 1,421 identical (same figures as in wave 04) | 79 of 79 |

Jars of `agents/dist/agents.json` (seven entries): `fabric-26` 26.2, 268,964 bytes; `fabric-26`
26.3, 269,280; `fabric-1.21.5-1.21.11`, 270,151; `fabric-1.19.3-1.20.4`, 264,960;
`fabric-1.15-1.16`, 271,642; `legacy-1.9-1.12`, 275,459; `legacy-1.8` (0.4.0), 272,184. The
throughput and memory of each version are not stated: the standalone benches were not done at this
date.

### 5.6 Snapshots of 26.4 (wave U4)

**Eleven versions declared (D-163):** `26.4-snapshot-1` to `26.4-snapshot-9`, `26.4-pre-3` and
`26.4-rc-1`, one `fabric-26` jar each (agent 0.5.0, render revision 2, Fabric Loader 0.20.1,
Loom 1.19.7). The asset scan of the series (D-159, rules revision 2) chose them: every version whose
files can change an image changed, plus the newest. `26.4-snapshot-10`, `26.4-pre-1` and `26.4-pre-2`
have the assets of the version before them (pre-2 changed two spectator sprites of the interface
only); they compile (`mc264`) and are not declared.

| Versions | Source variant | What differs |
|---|---|---|
| 26.4-snapshot-1 | `mc263` | Nothing: the rendering API of 26.3 |
| 26.4-snapshot-2 to 5 | `mc264s2` | The texture-to-buffer copy ends with a fenced task |
| 26.4-snapshot-6 onwards | `mc264` | Render passes also declare a layout |

Fabric Loader reads the weekly ids as `26.4-alpha.N` (D-161); Loom 1.19.6 cannot set up pre-3 and
rc-1 (D-162).

**Real trial** (4 December 2026, RTX 3080, OpenGL, icons, block views and entity portraits, 512 px,
supersample 4, default entity settings, trial jars of render revision 1; pre-2 rendered too, before
rules revision 2 set it aside). No witness file exists for
these versions: `render check` ran without expectations and passed every image. Every version has
the 14 elements without a visual and the 3 `unsupported` fluids of 26.3.

| Version | Session | Rendered / jobs | Against the version before it |
|---|---|---|---|
| 26.3 | `render-20261204-170320-318f` | 2,913 / 2,930 | Reference |
| 26.4-snapshot-1 | `render-20261204-170656-c8e8` | 2,913 / 2,930 | 3 changed: `desert_pyramid_map` (its texture changed), guardian, elder guardian |
| 26.4-snapshot-2 | `render-20261204-171049-3ae2` | 2,913 / 2,930 | 8 changed: blaze, ghast, happy ghast, ender dragon, silverfish (16 shader files, transparency among them), guardians, `sheep#white` |
| 26.4-snapshot-3 | `render-20261204-171452-005e` | 2,927 / 2,944 | 14 added (`icicle`, `ice_crystal`, `ice_ball`, `frostbite`, its spawn egg, freezing potions and arrows); 32 changed (block, entity and item shaders) |
| 26.4-snapshot-4 | `render-20261204-171816-5bab` | 2,928 / 2,945 | 1 added (`brittle_ice`); 34 changed (the jukebox's model and textures; the others slightly) |
| 26.4-snapshot-5 | `render-20261204-172135-1cb8` | 2,933 / 2,950 | 5 added (packed ice bricks); 18 changed slightly (no visual file of theirs changed) |
| 26.4-snapshot-6 | `render-20261204-172450-5e20` | 2,937 / 2,954 | 4 added (snow bricks); guardians |
| 26.4-snapshot-7 | `render-20261204-174213-2e7f` | 2,951 / 2,968 | 14 added (calcite and polished calcite, `music_disc_flurry`, `chiseled_soulshale`); 33 changed (`jukebox_side`…) |
| 26.4-snapshot-8 | `render-20261204-174621-8c16` | 2,951 / 2,968 | Guardians, `sheep#white` |
| 26.4-snapshot-9 | `render-20261204-175041-2214` | 2,951 / 2,968 | Guardians |
| 26.4-pre-2 (not declared) | `render-20261204-175509-a69a` | 2,951 / 2,968 | Guardians, `sheep#white` (against snapshot 9) |
| 26.4-pre-3 | `render-20261204-175929-9997` | 2,951 / 2,968 | Guardians |
| 26.4-rc-1 | `render-20261204-180351-0811` | 2,951 / 2,968 | Guardians, `sheep#white` |

Findings:

- **Guardian's eye**, fixed in render revision 2 (D-163): it looked at the studio world's player,
  whose place changes with each version's world. Rendered again with the revision 2 jars, the
  guardian and the elder guardian give one image each on the 14 versions of 26.x tried (26.2 to
  26.4-rc-1); a whole generation of 26.3 changes nothing else (2,911 of 2,913 identical).
- **`sheep#white`**: one pixel, 4/255, moves between two launches of the same version (known since
  wave 05, within the tolerance of D-11).
- **Changes no file explains** (D-163): shaders or the texture atlas laid out again when textures
  are added; small, the same on every launch (two Vulkan generations of 26.4-rc-1: 2,950 of 2,951
  identical, `sheep#white` apart), and part of the game's drawing.
- **Same version twice**: guardians, elder guardian and the 16 sheep of 26.4-rc-1 rendered again,
  18 of 18 identical.
- **Graphics backend**: see 5.2.

### 5.7 Historical versions (wave U5A)

Source: wave U5A notes and real-game runs (table 7.1). Every declared version was launched
(`mas session smoke`), rendered completely (icons, block views, entity portraits; 512 px, supersample
4, RTX 3080, OpenGL) and checked (`render check`), then compared with its neighbours: two versions
whose files did not change give the same images, and every other difference is explained by a
changed file or a change of the game's code. Portraits are at the default camera, except
`legacy-1.8` (four cameras). Rules shared by every family: the guardian's eye (D-165), full light
for what reads the level's light (D-166), fixed spots (D-167), chest icons by date (D-168), hanging
decorations placed again (D-169), variant folders (D-170), identifiers of each version (D-171).
Each family builds one jar per declared version from source variants (`agents/README.md`).

**`legacy-1.8`: 1.8 and 1.8.9 (D-173).** Agent 0.4.0, render revision 1, variants `mc180` and
`mc189` (the frame hook `render(F)V` / `render(FJ)V`, painting and enchantment names, world
settings). 1.8.9 reaches `ready` in 13.7 s (337 items, 198 blocks, 61 entities). The charged creeper
of 1.8.9 needed D-112's depth mask; 1.8 is unchanged (1,421 of 1,421 images identical to the shipped
jar). 1.8 → 1.8.9: the mooshroom (texture changed), and three additions of the game: the thrown egg
(registered by 1.8.9 only) and two Leaping potions. Wave U5B takes the family to render revision 2
(fixes after U5A, below): 51 portraits of 1.8 change (12 entities under four cameras, the armor
stand under three), so the next update of a 1.8 collection made with v1.0.0-beta.1 renders every
element again and compares it.

**`legacy-1.9-1.12`: 1.9.4, 1.10.2, 1.11.2 and 1.12.2 (D-174).** Agent 0.5.0, render revision 2
(the falling block, D-167). Variants `mc109`, `mc110`, `mc111`, `mc112`; the banner and chest
renderer mixins differ in 1.12 (one more argument). Language code `en_US` before 1.11 (D-164).

| Version | `ready` | Items / blocks / entities | Particulars |
|---|---|---|---|
| 1.9.4 | 10.7 s | 365 / 214 / 66 | Old entity names (D-171); the structure block has no item and is drawn as a block view; the item entity is refused (D-172) |
| 1.10.2 | 20.2 s | 371 / 219 / 67 | Old entity names; the item entity is refused; adds magma, bone block, polar bear, stray, husk |
| 1.11.2 | 15.3 s | 392 / 236 / 82 | Registry identifiers; split types (wither skeleton, stray, husk, zombie villager, elder guardian, horses); shulker colours |
| 1.12.2 | 23.8 s (wave 05) | See 5.5 | Reference of wave 05 (5.5) |

1.12.2 → 1.11.2: 72 elements of 1.12 removed (glazed terracotta, concrete, coloured beds, parrots…);
wool, carpets, shulkers, banners and sheep change with their files or with 1.12's dye colours.
1.10.2 → 1.11.2: 57 entities identical under their old and new identifiers.

Limits: the thrown potion of every version of the family, 1.12.2 included, is drawn as the game's
stand-in (the catalog gives the entity no item: the game logs "has no item?!" and draws a splash
potion), as declared for 1.12.2 since wave 05.

**`legacy-1.13-1.14`: 1.13 to 1.14.4 (D-175).** New Ornithe family (gen2 intermediary, Feather
build 2, Fabric Loader 0.20.1, `release` 8, Java 8u51), agent 0.5.0, render revision 0.

| Versions | Source folders | What differs |
|---|---|---|
| 1.13 | `common113`, `mc1130` | Registries held by their classes (no `Registry.*` before 1.13.1); tropical fish named from their pattern textures (1.13 names no fish type) |
| 1.13.1, 1.13.2 | `common113`, `mc1131` | `Registry.*`, the game's tropical fish names |
| 1.14 – 1.14.4 | `mc1140` | GL state calls, an off-screen target with one more argument, `VillagerData`, `EntityCategory`, guardian model method; villager and fox data read on the server (D-175) |

`ready` 21.9 s (1.13: 785 items, 593 blocks, 95 entities), 24.5 s (1.13.2: 790 / 598 / 95), 14.1 s
(1.14.4: 877 / 676 / 102). 1.13.1 = 1.13.2, 1.14.1 = 1.14.2 and 1.14.3 = 1.14.4 pixel for pixel;
1.14.2 → 1.14.3 changes only the cats and the ocelot (the game's `OcelotModel`). The Christmas chest is
pinned (`ChestRendererMixin`). Limits: 14 elements per version without an image by design (air ×4 and
`moving_piston`, three fluids, End portal and gateway, `area_effect_cloud`, `evoker_fangs`, the empty
item entity, `fishing_bobber`, D-61); edge pixels move when an atlas is laid out again (1.13 →
1.13.1, at most 16/255).

**`fabric-1.15-1.16`: 1.15 to 1.16.5 (D-176).** Agent 0.5.0, render revision 1 (the guardian).

| Versions | Variant | Era | Differs from 1.16.5 |
|---|---|---|---|
| 1.16.2 – 1.16.5 | `mc1162` | `v116` | Reference (worldgen registries, void flat preset) |
| 1.16, 1.16.1 | `mc1160` | `v116` | Studio world without the worldgen registries (`Biomes.THE_VOID`, `defaultDimensions(seed)`) |
| 1.15.2 | `mc1152` | `v115` | Studio world of 1.15 (`LevelType.FLAT` and a void preset); English names, lightning, horse variants, block entity loading of 1.15; no anger mixins; `FoxGoalsMixin`, `VillagerBrainMixin` |
| 1.15, 1.15.1 | `mc1150` | `v115` | As 1.15.2, plus the flat GUI light test of the game (`ItemLight`) |

`ready` 18.0 s (1.16.5: 976 items, 763 blocks, 108 entities), 42.0 s (1.16: 975 / 763 / 107), 19.8 s
(1.15.2: 884 / 680 / 103). 1.15 = 1.15.1 = 1.15.2, 1.16 = 1.16.1, 1.16.2 to 1.16.5 identical. 1.15.2 →
1.16: changes of 1.16's textures (hoes, pickaxes…), of its engine (shulker and skull offsets, horse
markings, lightning, the glint of the experience bottle) and the content of 1.16. Limit: the frosted
ice and nether portal block views of 1.15.x show their far faces, as 1.15 draws them (D-176).

**`fabric-1.17-1.19.2`: 1.17 to 1.19.2 (D-177).** New family, agent 0.5.0, render revision 0, Java 16
for 1.17.x (`java-runtime-alpha`) and 17 after. What differs from 1.20.1:

| Subject | 1.20.1 | 1.17 – 1.19.2 |
|---|---|---|
| Math | JOML | `com.mojang.math` (`Matrix4f`, `Quaternion`, `Vector3f.XP…`) |
| Registries | `BuiltInRegistries` | `Registry.*` statics |
| Creative listing | Tab registry, `minecraft:*` tab ids, feature flags, operator tab | `CreativeModeTab.TABS`, tab names by `langId` (`buildingBlocks`…), no flags; `operator` trait from a fixed list |
| Glint | `glintSpeed` option | `Util.getMillis()` = 0 while drawn (`GlintTimeMixin`) |
| Entity data | Variant registries | 1.19: `cat_variant`, `frog_variant`, `painting_variant`; 1.17 and 1.18: cat type 0 – 10, painting `Motive` |

| Versions | Variant | Entity catalog |
|---|---|---|
| 1.19 – 1.19.2 | `mc1190` | `catalog1190` (frog, allay, warden, chest boat, tadpole) |
| 1.18.2 | `mc1182` | `catalog1170` |
| 1.18, 1.18.1 | `mc1180` | `catalog1170` |
| 1.17, 1.17.1 | `mc1170` | `catalog1170` (axolotl, goat, glow squid, glow item frame, marker) |

`ready` 34.2 s (1.17.1: 1,100 items, 898 blocks, 113 entities), 39.4 s (1.18.2: 1,101 / 898 / 113),
47.7 s (1.19.2: 1,152 / 933 / 118). 1.17 = 1.17.1, 1.18 = 1.18.1 = 1.18.2 (the ender dragon apart),
1.19 = 1.19.1 = 1.19.2. Limit: a few variant labels are those of the game before 1.19.3 (horse
`darkbrown`, parrot `grey`, rabbit `caerbannog`; `dark_brown`, `gray`, `evil` from 1.19.3), so a
comparison across 1.19.2 → 1.19.3 shows them removed and added.

**`fabric-1.19.3-1.20.4`: 1.19.3 to 1.20.4 (D-178).** Agent 0.5.0, render revision 3.

| Variant | Versions | What differs |
|---|---|---|
| `mc1193` | 1.19.3 | Languages as `LanguageInfo`; `ItemTransforms.TransformType.GUI`; projection without `VertexSorting`; tab ids from their titles; no pitcher crop |
| `mc1194` | 1.19.4 | `ItemDisplayContext`, tab contents with registries; projection without `VertexSorting`; tab ids from their titles |
| `mc1200` | 1.20 – 1.20.2 | The calls of wave 05 (tab registry, `VertexSorting.ORTHOGRAPHIC_Z`, `PitcherCropBlock`) |
| `mc1203` | 1.20.3, 1.20.4 | World opened by `checkForBackupAndLoad`, `createFreshLevel(…, Screen)` |

Registries at `ready`: 1,255 items, 1,003 blocks, 124 entity types (1.20 to 1.20.2); 1,312 / 1,058 /
126 (1.20.3, 1.20.4). 1.20 = 1.20.1 and 1.20.3 = 1.20.4 pixel for pixel. Limits: items behind a
feature flag stay listed with `renderHints.enabled: false` and are rendered from their files (1.19.3:
30, 1.19.4: 72, 1.20.3 and 1.20.4: 57, with 32 copper bulb and door states), while entities and boat
types behind a flag are not listed; the glint of the thrown bottle o' enchanting moves when the atlas
is laid out again (1.19.4, 1.20, 1.20.3); translucent icons sort as each version's interface does.
`text_display` draws the same grey background from 1.19.4 to 1.20.4, byte for byte (D-207).

**`fabric-1.20.5-1.21.1`: 1.20.5 to 1.21.1 (D-179).** New family, agent 0.5.0, render revision 0,
`release` 21. Variants `mc1205` (1.20.5, 1.20.6: frame hook `GameRenderer.render(FJZ)V`, billboards
without the half turn) and `mc1210` (1.21, 1.21.1: `render(DeltaTracker, boolean)`, half turn). What
differs from 1.20.1: item data as a component patch (`data.components`), `scale(s, -s, s)` transforms,
JOML model view stack, worlds opened by `openWorld`, armadillo, bogged, breeze, wind charges and the
ominous item spawner, wolf variants from a registry. `ready` 30.3 s (1.21.1: 1,333 items, 1,060
blocks, 130 entities), 24.8 s (1.20.6: 1,330 / 1,060 / 130). 1.20.5 = 1.20.6, 1.21 = 1.21.1. Limits:
the experimental content of 1.20.5 and 1.20.6 (`update_1_21`: bogged, breeze, wind charges, ominous
item spawner; 1.21 potions and enchantments) is not enabled in the studio world, as in the game's
default world: those entities are not listed and those items are rendered once from the registry;
painting icons are one image for every variant (the game's item model).

**`fabric-1.21.2-1.21.4`: 1.21.2 to 1.21.4 (D-180).** New family, agent 0.5.0, render revision 1.
Variants `mc1212` (1.21.2, 1.21.3: baked models, `ItemRenderer`, compass and clock by
`ItemProperties`) and `mc1214` (1.21.4: item model definitions, `ItemStackRenderState`, the chest
icon by date). Both: render states, the OpenGL canvas of 1.20.1, `MainTargetMixin`, `BannerTimeMixin`. `ready` 24.6 s (1.21.4: 1,385 items, 1,095 blocks, 149
entities), 23.7 s (1.21.3: 1,375 / 1,084 / 150), 26.6 s (1.21.2). 1.21.2 = 1.21.3. Between 1.21.1 and 1.21.2 the
game changes keys: boats become entity types, the ominous banner becomes
`ominous_banner.uncommon` (its rarity component). Limits: the winter drop content of 1.21.2 and 1.21.3
(items listed with `enabled: false`, creaking and pale oak boats not listed); one salmon size (the
catalog has no size); the `tinted` hint marks every flat item of `mc1212`.

**`fabric-1.21.5-1.21.11`: 1.21.5 to 1.21.11 (D-181).** Agent 0.5.0, render revision 2.

| Point | 1.21.5 (`mc12105`) | 1.21.6 – 1.21.8 (`mc12106`) | 1.21.9, 1.21.10 (`mc12109`) | 1.21.11 (`mc12111`) |
|---|---|---|---|---|
| Off-screen target | `MainTargetMixin` swaps the main target | Output overrides | Same | Same |
| Drawing | Immediate, into the buffer source | Same | Submitted to the feature dispatcher | Same |
| Banner wave | `BannerTimeMixin` (phase 0) | Same | Extracted, phase set to 0 | Same |
| Entity data | `CompoundTag` | `TagValueOutput` / `TagValueInput` | Same | Same |
| Item flags | Computed as 1.21.6 does | The game's | Same | Same |
| Identifiers, game rules | `ResourceLocation`, `GameRules.RULE_*` | Same | Same (+ `RULE_SPAWN_MONSTERS`) | `Identifier`, new `gamerules.GameRules`, entity packages moved |

`ready` 22.7 s (1.21.5: 1,396 items, 1,104 blocks, 150 entities), 25.4 s (1.21.7: 1,416 / 1,105 /
151), 36.2 s (1.21.9: 1,488 / 1,166 / 153). 1.21.7 = 1.21.8 pixel for pixel, 1.21.9 = 1.21.10 apart from `sheep#white` (one pixel, D-11); at the
1.21.4 → 1.21.5 boundary the falling block and the paintings are identical. Limit: the "fabulous"
graphics mode is not handled (the studio keeps the default "fancy").

**Fixes after the U5A runs (wave U5B, independent reviews A and B).** Each was generated again on
the reference version of every family and on others (7.1, second table):

- **Primed TNT** is drawn plain in every Fabric family (fuse 75, D-205): it came out under the white
  flash from 1.15 to 26.x. Only `entity:tnt` changes.
- **Display entities** get the render state the game builds (D-207): `text_display` renders from
  1.20 to 1.21.1, pixel-identical to 1.19.4, one more image per version (1.20 to 1.20.2: 2,345 of
  2,361 jobs; 1.20.3 and 1.20.4: 2,434 of 2,450; 1.20.5 and 1.20.6: 2,461 of 2,477; 1.21 and 1.21.1:
  2,540 of 2,557). From 1.21.2 the game draws an empty text with a background zero lines high:
  `empty_render`, and the counts of 1.21.2 to 26.x do not change.
- **Armor stand** at rest in every family from 1.9 (D-206); no image changed. In 1.8 to 1.14 its
  base plate now faces as in 1.15 (D-206, amended): the plate is turned by the entity's own yaw,
  which the legacy agents set to 180. Only the armor stand changes, under the default, front and
  side cameras in 1.8 and 1.8.9; across 1.14.4 → 1.15 it still differs by the legacy framing
  (about 2 px higher, 0.7 % larger, as every tall mob) and by 1.15's new entity lighting.
- **Rescaled normals in 1.8 to 1.14** (D-197, amended): primed TNT, the minecarts, the boat, the End
  crystal, the item frame, the experience orb and llama spit are lit as 1.7.10 and 1.15 light them,
  no longer darker: 11 entities change in 1.8 to 1.10.2, 12 in 1.11.2 and 1.12.2, 17 in 1.13 to
  1.14.4. Rescaling is then held on through the game's render call, because the chest renderer
  turns it off before the chest minecart's cart (and, in 1.8, the spawner minecart's mob before its
  cart): the chest minecart changes too (61.4 → 76.2 in 1.8 to 1.13.2, as 1.7.10), and in 1.8 and
  1.8.9 the spawner minecart (55.6 → 71.5).
- **`legacy-1.8`** draws the falling block at the fixed spot too (D-167, amended; no pixel changed)
  and goes to render revision 2. `legacy-1.9-1.12` stays at 2 and `legacy-1.13-1.14` at 0.

### 5.8 Versions before 1.8 (wave U5B)

Source: wave U5B notes and real-game runs (table 7.2). Same method as 5.7: every declared version was
launched, rendered completely (icons, block views, entity portraits at the default camera; 512 px,
supersample 4, RTX 3080), checked (`render check`), generated a second time with the same images, and
compared with its neighbours. Rules shared by the four families: names of numeric identifiers
(D-184), what is listed (D-195), block views drawn only in a world (D-196), hanging decorations
(D-197), fixed states (D-198), the `opaqueSprite` hint (D-189), the slots' state (D-199)
and the report made before `ready` (D-203). The fixes made after the first generations (paintings of
1.3 at the fixed spot, the slots' state of 1.0 to 1.2.5, 1.6 and 1.7, the `animated` hint of 1.0 to
1.4.7, one rule for the textures drawn by code of 1.0 to 1.4.7) were generated again for every
declared version (7.2).

What the engine does for 1.0 to 1.7.10: the families and options presets, and ASM 4.1 left off the
classpath of a launch (D-191); legacy asset indexes laid out by name (D-187); the `textures` resource
epoch (D-182); asset comparisons of jars before 1.6, whose 1.5.x and 1.6.4 jars hold an `aux.class`
now read (D-185, D-186); the paper missing texture of 1.0 to 1.5 (D-190); Ornithe's id of Mojang 1.0
(D-201).

| Area | `legacy-1.8` | `legacy-1.7` | `legacy-1.6` | `legacy-1.3-1.5` | `legacy-1.0-1.2` |
|---|---|---|---|---|---|
| Identifiers | Registry names | Registry names | Numeric ids, named by 1.7.10 (D-184) | Same | Same |
| Off-screen target | The game's `RenderTarget` | Same | The agent's OpenGL 3.0 framebuffer | Same | Same |
| Blocks | Block states, baked models | Block and meta, `renderAsItem` | Same | Same | Same |
| Item data | Text NBT | Text NBT | Binary NBT in Base64 (`nbt64`) | Same | Same |
| Gson | The game's | The game's | The game's (2.2.2) | In the agent's jar (2.2.4) | Same |
| Task queues | The game's | Server: a mixin on its tick; client: the agent's own | The agent's own | Same | The agent's own (no server) |
| Painting and item frame yaw | `180 − yaw` | `+yaw`, turned by the agent (D-197) | Same | Same | Same (paintings; no item frame) |
| Time of day held by | `doDaylightCycle` | Same | Same | The agent, on each server tick | The agent, on each tick of the client's world |
| Slots' state (D-199) | None | Alpha test 0.1; the game blends flat icons | Blending off, alpha test 0.1 | Same | Same |
| `opaqueSprite` test | None | Atlas read back, alpha 255 | Atlas read back, the slots' alpha test 0.1 | The slots' alpha test 0.1 | Atlas cell, the slots' alpha test 0.1 |

**`legacy-1.7`: 1.7.2 to 1.7.10 (D-192).** Agent 0.1.0, render revision 0, one source folder.
1.7.10 reaches `ready` 11.0 s after launch (315 items, 171 blocks, 57 entities, 55 languages), 1.7.3
to 1.7.9 in 6.7 to 7.9 s. 804 jobs and 788 images per version. Not rendered (16): the 14 block views
of D-196, the item entity (its type alone holds no item, as in `legacy-1.8`) and air. 1.7.3 to 1.7.10
give the same 788 images; 1.7.2 differs from 1.7.3 on 28 elements drawn through `BlockRenderer`,
whose code changed (D-192). 1.7.2 needs the `virtual` asset layout (D-187). The icons are drawn with
the slots' alpha test (D-199, amended): 79 icons differ from the first jars, 80 in 1.7.2.

**`legacy-1.6`: 1.6.1, 1.6.2 and 1.6.4 (D-193).** Agent 0.1.0, render revision 0, one source folder.
`ready` in 9.4 s (1.6.4: 333 items, 163 blocks, 56 entities), 7.4 s (1.6.1), 7.3 s (1.6.2). 724 jobs
and 716 images per version. Not rendered (8): six block views of D-196, the item entity, and the
locked chest, whose missing texture the game draws (`missing_texture`). 1.6.2 = 1.6.4 pixel for
pixel; 1.6.1 differs only by the trapped chest icon, drawn as a plain chest by 1.6.1's code. There is
no 1.6.3 in Mojang's manifest. The icons are drawn in the slots' state of 1.5 (D-199, amended): 77
icons differ from the first jars, and water, flowing water and the End portal are now hinted.

**`legacy-1.3-1.5`: 1.3.1 to 1.5.2 (D-194).** Agent 0.1.0, render revision 0.

| Versions | Source folders | Jobs | Images | What differs |
|---|---|---|---|---|
| 1.3.1, 1.3.2 | `mc130`, `dyn14`, `before146`, `nohitbox` | 502 | 496 | Dynamic textures fixed (D-198), no wither or boss bar class, the game pauses without focus unless kept running, own entity catalog |
| 1.4.2 | `mc142`, `era14`, `dyn14`, `wither`, `before146`, `nohitbox` | 552 | 545 | Wither and its boss bar, bat, command block; item names and tints read from the stack |
| 1.4.4, 1.4.5 | `mc144`, `era14`, `dyn14`, `wither`, `before146`, `hitbox` | 553 | 546 | The hitbox switch |
| 1.4.6, 1.4.7 | `mc146`, `era14`, `dyn14`, `wither`, `since146`, `hitbox` | 627 | 620 | Christmas chest, enchanted books |
| 1.5.1, 1.5.2 | `mc150`, `wither`, `since146`, `hitbox` | 643 | 635 | Stitched atlases, one file per texture; mob names, spawner minecart, comparators |

`ready` 4.7 s after launch on 1.3.2 (280 items, 136 blocks, 43 entities), 9.4 s on 1.5.2 (323 / 158 /
54). Not rendered: the block views of D-196 (five in 1.3, six from 1.4.2) and the item entity; in
1.5.x also the locked chest, whose missing texture is the paper of D-190. The four pairs with
unchanged files give the same images; 1.4.2 → 1.4.4 changes the sheep (dye colours set in code);
1.4.7 → 1.5.1 changes most icons (retextures, and the stitched atlas samples a neighbouring texel at
edges). The 25 paintings of 1.3.x are drawn at the fixed spot (D-167, amended: sub-pixel edges moved,
then the same in two studio worlds), and from 1.3.1 to 1.4.7 the 8 icons that show a texture drawn by
code are hinted `animated` (D-198, amended). 1.3.1 to 1.4.7 hold the three minecarts as one entity
with a `type` variant, as 1.0 to 1.2.5: `minecraft:minecart#rideable`, `#chest` and `#furnace`,
pixel-identical to 1.2.5's (D-194, amended). 1.5 registers each cart as a type of its own.

**`legacy-1.0-1.2`: 1.0 to 1.2.5 (D-202).** Agent 0.1.0, render revision 0. No integrated server
before 1.3: the client ticks the world, and the agent holds it there. 1.0 launches with Ornithe's
`1.0.0` profile (D-201).

| Versions | Source folder | Jobs | Images | What differs |
|---|---|---|---|---|
| 1.0 | `mc100` | 392 | 386 | Default terrain studio world (no superflat), American English only (the options' `lang` line is ignored), no spawn eggs, no separate head turn |
| 1.1 | `mc110` | 412 | 406 | Superflat studio world, languages, 20 spawn eggs, head turn; 51 lit models 1 to 3 levels apart from 1.0 (1.1's renderer code) |
| 1.2.1, 1.2.2, 1.2.3 | `mc110` | 428 | 422 | Jungle, redstone lamp, ocelot, iron golem; 5 retextures |
| 1.2.4, 1.2.5 | `mc110` | 433 | 427 | New wool and sandstone slab textures; planks and sandstone typed by meta |

`ready` 2.8 s after launch on 1.1 (261 items, 122 blocks, 39 entities), 3.4 s on 1.2.5 (265 / 124 /
43), 6.0 s on 1.0 (260 / 122 / 39). Not rendered: five block views drawn only in a world (bed, both
doors, brewing stand, cauldron) and the item entity. 1.2.1 = 1.2.2 = 1.2.3 and 1.2.4 = 1.2.5 pixel for
pixel. The paintings stand at the fixed spot (D-167, amended); the 8 icons that show a texture drawn by
code are hinted `animated` (D-198, amended). The game's out-of-world path draws the locked chest
(block 95) as a chest. The icons are drawn in the slots' state of 1.3 (D-199, amended), and the
textures drawn by code are fixed by the rule of 1.3 and 1.4 (D-198, amended): 7 icons differ from the
first jars in each version (water, flowing water, lava, flowing lava, fire, ice, portal), and water
and flowing water are now hinted `opaqueSprite`. The blocks the game never names (ids 34, 36, 97,
119) keep the key their version gives, `"null"` (D-202).

At the 1.2.5 → 1.3.1 boundary the liquids and fire are the same pixels, and ice and the portal the
same alpha. Nearly every cube icon still differs (296 identical, 123 changed, 75 added, 8 removed):
from 1.3.1 the game's `renderAsItem` turns a cube by 90° about the vertical, so 1.0 to 1.2.5 show its
south face on the left and its east face on the right, 1.3 and later its west face on the left and
its south face on the right (the furnace's front changes sides). This is the game's own change, kept
(D-208).

Limits before 1.8:

- Block views drawn only in a world are `unsupported` (D-196): beds, doors, redstone parts, the
  brewing stand, the cauldron and the flower pot have no block view in 1.0 to 1.7.
- In 1.5 to 1.7.10 the spawner minecart's cart is darker than the game draws it in a world (mean
  58.0, against 71.5 in 1.8 and 75.4 in 1.15.2): the caged mob turns rescaled normals off with a
  direct GL call before 1.8, which the agent cannot intercept, so a comparison across 1.7.10 → 1.8
  shows `spawner_minecart` modified (D-197, amended).
- What the game's out-of-world path draws is kept as it is: the stems of 1.7 (a low stem enlarged by
  the framing), the skull block view of 1.4.2 to 1.5.2 (a cube), the End portal icon before 1.5
  (terrain cell 0, grey).
- 1.5.2 asks the network for things the engine does not: an old resources bucket, a title-screen
  flag, skins, the snooper. They fail harmlessly; nothing is written outside the instance (I-3,
  checked after the runs).
- No assemblies (doors, beds, double plants, crops in stages) before 1.8: their predicates are 1.8's
  block states (D-195).
- The engine accepts `opaqueSprite` from any version (D-189): only these agents send it today.
- Each launch of a version before 1.7.3 reads its laid-out asset objects again and checks their
  SHA-1 (50 to 150 MB), and `map_to_resources` copies them into every instance (D-187).

### 5.9 Resource packs per version (wave U6A)

What a collection's resource packs can be depends on its version (D-212 to D-214, read in the game
code of each era):

| Versions | Packs | Pack format of the version | Selected in `options.txt` by |
|---|---|---|---|
| 1.0 – 1.5.2 | None: texture packs, not loaded (D-213) | none | — |
| 1.6.1 – 1.6.4 | One | 1 | `skin:<file>` |
| 1.7.2 – 1.12.2 | Up to 32 | 1 (1.7, 1.8), 2 (1.9, 1.10), 3 (1.11, 1.12) | `resourcePacks` (file names, lowest first) and `incompatibleResourcePacks` |
| 1.13 – 1.13.2 | Up to 32 | 4 | the same options with the ids `vanilla` and `file/<file>` |
| 1.14 and later | Up to 32 | read from the client jar (`version.json`, `pack_version`) | the same as 1.13 |

How the game judges a pack against that format changed: never compared before 1.8.9 (Cubefolio
still asks to accept a pack of another format, laid out for another version), equality in 1.8.9 to
1.12.2, older or newer from 1.13, `supported_formats` ranges from 1.20.2, `min_format` and
`max_format` with a minor from 1.21.9. Each verdict and its reason are in D-212. The version of 1.14
and later must be installed before a list of packs is saved (its format is read from its jar). The
weekly snapshots before 1.14 have no format in the table (unknown, not guessed), and a version whose
options the engine has not read (1.7, 1.7.1) refuses packs rather than guessing (D-214).

### 5.10 Minecraft 26.4 (release, 8 December 2026)

**Declared on its release day (D-244):** `26.4`, one `fabric-26` jar (agent 0.5.0, render revision
2, Fabric Loader 0.20.1, sources `mc264`), `mas-agent-fabric-26-0.5.0+26.4.jar`, 278,885 bytes.
Mojang's version file asks for Java 25 (`java-runtime-epsilon`); the jar's `version.json` gives
resource pack format 104.0 and data pack format 129.0, the same as `26.4-rc-1`. `26.4-rc-2` is not
declared: its assets are those of rc-1 and of 26.4 (scan below), and it is not the newest of the
series (D-163). NeoForge is not offered on 26.4: on 8 December its Maven lists only
`26.4.0.0-beta` (D-228).

- **Asset scan** (D-159, rules revision 2): `26.4-rc-2` against `26.4-rc-1` and `26.4` against
  `26.4-rc-2`, both `unchanged` (0 visual and 0 other file added, modified or removed).
- **Compile**: `node scripts/build-agents.mjs --try 26.4` compiles with `mc264`. The dependency
  verification regenerated for 26.4 adds nothing (rc-1's libraries).
- **Build**: `npm run agents:build`, 105 agents in 4 min 52 s; the 104 jars of v1.0.0-beta.2 come out
  byte-identical (same SHA-256), so the render cache buckets of D-235 stay valid.
- **Smoke** (`session smoke --version 26.4`, fresh data folder): prepared in 30.1 s, `ready` in
  18.2 s, 1,686 items, 1,311 blocks, 163 entities, OpenGL on the RTX 3080, clean stop in 1.3 s.
- **Whole generation** (`render-20261208-210952-f488`, 512 px, supersample 4, the three render
  types, default camera): 2,951 images of 2,968 jobs in 3 min 28 s; the 17 others are those of
  rc-1 (14 without a visual, 3 `unsupported` fluids). `render check`: 2,951 passed. Against the
  rc-1 session of table 7.1 (`render-20261205-025451-5c9c`): 2,950 identical, `sheep#white` one
  pixel apart (4/255, D-11). New elements looked at: frostbite, icicle, the jukebox.
- **Differential update** on a test library (`current` collection generated on 26.3, 2,913
  elements, integrated, then updated to 26.4): 38 new (frostbite, ice ball, icicle, ice crystal,
  brittle ice, the calcite, packed ice brick and snow brick blocks, chiseled soulshale,
  `music_disc_flurry`, the freezing potions and arrows), 4 updated (`jukebox`, `desert_pyramid_map`,
  `pumpkin_stem` stages 2 and 3), 2,909 unchanged, 0 removed, 1,294 elements rendered, staged in
  2 min 9 s; integrated (2,951 records), `library verify` without finding, exported with the
  `herald` (512 px) and `launcher` (256 px) profiles.
- **Graphics backend**: OpenGL, as the engine asks (D-124). Vulkan was not tried again on 26.4: its
  files are those of rc-1, tried under both backends (5.6).

## 6. Identifiers and historical data

| Era | Identity of an element | What the index keeps |
|---|---|---|
| 1.0 – 1.7.1 | Numeric identifier only in the game; the agent names it by the 1.7.10 registry name of the same id (D-184) | As 1.7.2 – 1.12.2 |
| 1.7.2 – 1.12.2 | Text identifier (`minecraft:wool`) + numeric metadata (0 to 15); numeric identifier in addition | `id`, `variant` (`meta-14`), `legacy.numericId`, `legacy.meta`, `legacy.unlocalizedName` |
| 1.13 and later | Flattened identifier (`minecraft:red_wool`) | `id` |
| 1.20.5 and later | Identifier + components | `id`, `variant`, `variantProps` |

Rules:

- The identifier recorded is **that of the rendered version**. `minecraft:wool` + `meta-14` in 1.8
  does not become `minecraft:red_wool`.
- The link between an old element and a modern one lives in a separate table
  (`METADATA/id-mappings.json` of the library, model in `packages/core`), where each line carries
  its source (`flattening`, `rename`, `manual`) and can be corrected by hand. A missing mapping is
  not invented: the comparison between versions shows "no known mapping".
- Entities follow the same rule (example: `minecraft:pigzombie` in 1.8, registered name `PigZombie`
  lower-cased, D-48; `zombified_piglin` later). 1.9.4 and 1.10.2 still list registered names
  (`minecraft:entityhorse`, `minecraft:lavaslime`); 1.11.2 and later use the registry identifiers
  (`minecraft:horse`, `minecraft:magma_cube`), and split the skeleton, zombie, guardian and horse
  types that an NBT field told apart before (D-171).
- Variant keys use the labels of each version: 1.13 names its tropical fish after their pattern
  textures (`a_pattern_1`), 1.13.1 by the game's type names; before 1.19.3 the horse colour
  `darkbrown`, the parrot `grey` and the rabbit `caerbannog`, from 1.19.3 `dark_brown`, `gray` and
  `evil`. From 1.21.2 boats are entity types and the ominous banner's key is
  `ominous_banner.uncommon` (`ominous_banner` before). Comparisons across these boundaries show
  the elements removed and added; a mapping line can join them.
- Before 1.7.2 the game has numeric identifiers only. An element is named by the 1.7.10 registry
  name of the same numeric id; an id 1.7.10 gave to something else is named from its translation
  key (`minecraft:lockedchest`, block 95 of 1.5.2). The numeric id, the meta and the translation
  key stay in `legacy` of every record. The keys of 1.0 to 1.12.2 therefore agree
  (`minecraft:wool#meta-14`), `mas find` joins them without a mapping line, and the lines of
  `METADATA/id-mappings.json` stay for identifiers that differ (D-184). In 1.0 to 1.2.5 item 264,
  the diamond, has the key `item.emerald` and keeps the name `minecraft:diamond` (D-202). A block
  the game never names keeps the key its own version returns: `"null"` in 1.0 to 1.4.7 (the piston
  head, the moving piston, the End portal and, before 1.3, the silverfish stone), `tile.null` in 1.5.
- 1.5 split the minecart into registered types: `minecraft:minecart#rideable`, `#chest` and
  `#furnace` of 1.0 to 1.4.7 are `minecraft:minecartrideable`, `minecraft:minecartchest` and
  `minecraft:minecartfurnace` from 1.5, which 1.5's own loader converts them to
  (`Entities.create`). A comparison across 1.4.7 → 1.5.1 shows them removed and added; a mapping
  line can join each pair (D-194, amended).

### 1.12.2 (`legacy-1.9-1.12`)

- **Entity identifiers**: since 1.11, the entity registry has namespaced identifiers. The agent
  takes the registry one (`minecraft:zombie_pigman`, `minecraft:villager_golem`,
  `minecraft:evocation_illager`), without the lower-casing of 1.8 (complement to D-48 in
  `docs/TECHNICAL_DECISIONS.md`).
- **Entity types split since 1.11**: `wither_skeleton`, `stray`, `husk`, `zombie_villager`,
  `elder_guardian`, `donkey`, `mule`, `zombie_horse`, `skeleton_horse` (NBT variants in 1.8).
- **Metadata**: those of 1.8 (`meta-<n>`). Banners: metadata = game colour, red = 1; bed: metadata =
  wool colour, red = 14. Potions, tipped arrows, spawn eggs and enchanted books have metadata 0 and
  are told apart by their NBT.
- **`silver`**: the light grey dye is called `silver` in 1.12.2.
- **`tallgrass` metadata 0** (dead shrub) is not enumerated: the game does not give it in
  `getSubItems`. The cross-check with `minecraft-data` flags it (the game lists 1 and 2, the base 0).
- **Fragile sound (OpenAL)**: rare crash when opening sound (`OpenAL64.dll`, `alcCreateContext`),
  which stops the game at startup, and rare hang at its closing (paulscode `SoundSystem.cleanup`).
  The hang is caught by the agent's exit guard when the world is saved (D-128).
- **Game differences reported, not fixed**:
  - `zombie_horse` is in the `animal` group (D-54 follows the registry), `monster` in 26.3;
  - villager careers that share the texture of their profession give identical variants (farmer,
    fisherman, fletcher, shepherd; librarian, cartographer; armorer, tool smith, weapon smith;
    butcher, leatherworker), like paintings from the side and the back;
  - 25 identifiers have no `en_us` name; the splash potion has no item;
  - cross-check: `record_13` and `knowledge_book` have a stack of 1 (the base says 64), 49 generic
    names of the base and 35 metadata values differ.

## 7. Proof table

To be filled in by the waves. A cell is only filled with a real test. The "wave 01" rows describe
the disposable wave 01 prototype; the "(agent 0.2.0)", "(agent 0.3.0)", "(agent 0.4.0)" and
"(agent 0.5.0)" rows, the production agent. The "Proof" column names the real-game run (wave) where
the row was established; the wave reports themselves are kept in the private archive.

| Family | Version tested | Compiles | Launches | `inventory` | `blockstate` | `entity` | Variants | Hidden window | Proof |
|---|---|---|---|---|---|---|---|---|---|
| `fabric-26` | 26.3 | Yes | Yes | Yes (T1, T2, T3, T4a, T5, T8, T9) | Yes (T4b, whole door) | Yes (T6a, T6b, T7a, T7b) | Sheep colour | Yes, after a 4 s display at startup | Real-game run, wave 01 |
| `fabric-26` | 26.4-pre-2 | Yes (variant `mc264`) | Yes (Vulkan and OpenGL) | Yes | Yes | Yes | Sheep colour | Not measured | Real-game run, wave 01 |
| `legacy-1.8` | 1.8 | Yes | Yes | Yes (T1, T2, T3, T4a, T5, T8, T9) | Yes (T4b) | Yes (T6a, T6b, T7a, T7b) | Sheep colour, metadata (red glass `meta 14`) | Yes (internal LWJGL 2 API), after 1.1 s at startup | Real-game run, wave 01 |
| `fabric-26` (agent 0.2.0) | 26.3 | Yes (`npm run agents:build`, JDK 25) | Yes: `ready` in 12.8 s, clean stop (real-game test of the time, retired with D-137) | Not announced (wave 03) | Not announced (wave 03) | Not announced (wave 04) | Not announced | No: window visible | Real-game run, wave 02 |
| `legacy-1.8` (agent 0.2.0) | 1.8 | Yes (`npm run agents:build`, Ornithe) | Yes: `ready` in 4.9 s, clean stop (real-game test of the time, retired with D-137) | Not announced (wave 03) | Not announced (wave 03) | Not announced (wave 04) | Not announced | No: window visible | Real-game run, wave 02 |
| `fabric-26` (agent 0.3.0) | 26.3 | Yes (`npm run agents:build`, JDK 25) | Yes | Yes: 2,056 icons out of 2,057 (`air` without a visual), complete generation | Yes: 301 block views out of 308 (4 without a visual, 3 `unsupported` fluids), assemblies | Not announced (wave 04) | Yes: variant keys (potions, enchanted books, goat horns…) | No: window visible | Real-game run, wave 03 |
| `fabric-26` (agent 0.3.0) | 26.4-pre-2 | Yes (variant `mc264`) | Not measured in wave 03 | Not measured | Not measured | Not announced | Not measured | Not measured | Real-game run, wave 03 |
| `legacy-1.8` (agent 0.3.0) | 1.8 | Yes (`npm run agents:build`, Ornithe) | Yes | Yes: 686 icons out of 688 (`farmland`, `lit_furnace`: game checkerboard, no item model), complete generation | Yes: 103 block views out of 110 (2 without a visual, 5 `unsupported`: fluids, End portal), assemblies | Not announced (wave 04) | Yes: `meta-<n>` metadata (wool, potions…) and historical data | No: window visible | Real-game run, wave 03 |
| `fabric-26` (agent 0.4.0) | 26.3 | Yes (`npm run agents:build`, JDK 25) | Yes | Yes: 2,056 icons out of 2,057, identical to the wave 03 references | Yes: 301 block views out of 308, identical to the references | Yes: 2,224 portraits out of 2,260 (565 entries × 4 cameras; 9 types without a visual), 29 witnesses | Yes: 565 entries, of which 25 types with variants (registries, game enumerations and colours, sizes); babies, 3,072 tropical fish and villager levels optional | No: window visible | Real-game run, wave 04 |
| `legacy-1.8` (agent 0.4.0) | 1.8 | Yes (`npm run agents:build`, Ornithe) | Yes | Yes: 686 icons out of 688, identical to the wave 03 references | Yes: 103 block views out of 110, identical to the references | Yes: 632 portraits out of 636 (159 entries × 4 cameras; `item` `unsupported`), 24 witnesses | Yes: 159 entries, of which 12 types with variants (colour, type, profession, coat × markings, sizes); babies optional | No: window visible | Real-game run, wave 04 |
| `fabric-26` (agent 0.5.0) | 26.2 | Yes (variant `mc262`, `gradlew build -Pminecraft_version=26.2`, JDK 25) | Yes: `ready` in 14.3 s, clean stop | Yes: complete generation of the three types, 4,444 images out of 4,488 jobs (41 without a visual, 3 `unsupported` fluids), 4,443 identical and 1 within tolerance between two generations; witnesses 90 of 90 | Yes: block-view witnesses, bed and double chest looked at by eye | Yes: 29 witnesses; 9 types without a visual under four cameras | `variants` capability announced; 158 entities enumerated | Not announced | Real-game run, wave 05 |
| `fabric-26` (agent 0.5.0) | 26.3 | Yes (variant `mc263`, `gradlew build -Pminecraft_version=26.3`, JDK 25) | Yes | Yes: complete replay of 4,625 jobs, 4,581 images identical to the existing gallery (4,581 of 4,581), witnesses 90 of 90 | Yes: included in this replay | Yes: included in this replay | Yes: included in this replay | Not announced | Real-game run, wave 05 |
| `legacy-1.9-1.12` (agent 0.5.0) | 1.12.2 | Yes (`fabric-loom` and `ploceus`, Ornithe, Feather 2, `release` 8) | Yes: `ready` in 23.8 s | Yes: 908 items; complete generation of 1,869 jobs, 1,848 images, identical between sessions A and B; witnesses 84 of 84 | Yes: 117 blocks, including bed and large chest through their block entity; `end_portal`, `end_gateway` and 4 `unsupported` fluids | Yes: 28 witnesses; `area_effect_cloud`, `evocation_fangs` and `item` without a visual under four cameras | Yes: 211 entity entries; identical variants (villager careers with a shared texture, paintings from the side and the back) | Not measured | Real-game run, wave 05 |
| `fabric-1.15-1.16` (agent 0.5.0) | 1.16.5 | Yes (`fabric-loom`, Mojang mappings, `release` 8, remapped jar) | Yes: `ready`, 976 items, 763 blocks, 108 entities, clean stop | Yes: 1,245 icon jobs; complete generation of 3,300 jobs, 3,276 images, identical between two sessions of the same jar; witnesses 86 of 86 | Yes: 167 block-view jobs; 3 `unsupported` fluids; one-face End portal | Yes: 1,888 portrait jobs; 17 without a visual in total; `fishing_bobber` `unsupported` (D-61) | Yes: 108 entities; babies 636 of 636; identical variants (paintings, panda, rabbit, villager from the side and the back) | Not announced | Real-game run, wave 05 |
| `fabric-1.19.3-1.20.4` (agent 0.5.0) | 1.20.1 | Yes (`fabric-loom`, Mojang mappings, `release` 17, remapped jar) | Yes: `ready` in 25.6 s | Yes: 1,594 icon jobs; complete generation of 3,888 jobs, 3,844 images; 3,840 identical between two generations; witnesses 89 of 89 | Yes: 258 block-view jobs; 3 `unsupported` fluids; one-face End portal (faithful to 1.20.1) | Yes: 2,036 portrait jobs; 28 witnesses; 9 types without a visual; leash knot fixed | Yes: 124 entities; no variants of cow, wolf, pig or chicken | Not measured | Real-game run, wave 05 |
| `fabric-1.21.5-1.21.11` (agent 0.5.0) | 1.21.11 | Yes (`fabric-loom`, Mojang mappings, `release` 21, `remapJar`) | Yes: `ready` in 26.2 s, clean stop in 1.2 s | Yes: 1,904 icon jobs; complete generation of 4,451 jobs, 4,407 images, 4,407 identical between two generations; witnesses 90 of 90 | Yes: 303 block-view jobs; bed and double chest through `BedRenderer` and `ChestRenderer`; 3 `unsupported` fluids | Yes: 2,244 portrait jobs; 29 witnesses; 9 types without a visual | Yes: 157 entities; 19 groups of identical variants (17 of 26.3 plus `rabbit#evil`) | Not announced | Real-game run, wave 05 |
| `fabric-26` (agent 0.5.0, wave 11, 2026-11-29) | 26.3 | Yes (`npm run agents:build` of 2026-11-29, jar unchanged) | Yes: `ready` in 25.3 s then 48.1 s (loaded machine), clean stop, OpenGL | Yes: witnesses 90 of 90; 170 images identical to the gallery | Yes: included in the witnesses | Yes: included in the witnesses | Not measured (witnesses only) | Not measured | Wave 11 compatibility audit |
| `fabric-26` (agent 0.5.0, wave 11, 2026-11-29) | 26.2 | Yes (`npm run agents:build` of 2026-11-29, jar unchanged) | Yes: `ready` in 17.6 s then 15.3 s on replay, clean stop, OpenGL | Yes: witnesses 90 of 90 in two passes; 169 images out of 170 identical to the gallery, `compass` different (COMP-02) | Yes: included in the witnesses | Yes: included in the witnesses | Not measured (witnesses only) | Not measured | Wave 11 compatibility audit |
| `legacy-1.8` (agent 0.4.0, wave 11, 2026-11-29) | 1.8 | Yes (`npm run agents:build` of 2026-11-29, jar unchanged) | Yes: `ready` in 19.7 s then 12.2 s, clean stop | Yes: witnesses 79 of 79; 153 images identical to the gallery; `redstone` collection of 37 elements generated, integrated and verified in a path with a space and accents | Yes: included in the witnesses | Yes: included in the witnesses | Not measured (witnesses only) | Not measured | Wave 11 compatibility audit |
| `legacy-1.9-1.12` (agent 0.5.0, wave 11, 2026-11-29) | 1.12.2 | Yes (`npm run agents:build` of 2026-11-29, jar unchanged) | Yes: `ready` in 9.2 to 43.1 s depending on load; 2 forced stops out of 9 smokes (COMP-01) | Yes: witnesses 84 of 84 on the first and third passes; 83 of 84 on the second, `creeper#charged` wrong and reported as passed (COMP-07) | Yes: included in the witnesses | Partial: `creeper#charged` wrong 1 time out of 3 passes (COMP-07) | Not measured (witnesses only) | Not measured | Wave 11 compatibility audit |
| `legacy-1.9-1.12` (agent 0.5.0, render revision 1, wave 11, 2026-11-29, after D-112) | 1.12.2 | Yes (`npm run agents:build` of 2026-11-29, jar modified: depth restored before each pass) | Yes: real-game test run on 1.12.2 of the time, 7 tests out of 7 | Yes: witnesses 84 of 84, 181 images; `creeper#charged`: a single fingerprint per camera over 20 sessions (80 renders) | Yes: included in the witnesses | Yes: `creeper#charged` fixed (COMP-07, D-112) | Not measured (witnesses only) | Not measured | Wave 11 compatibility audit (D-112) |
| `fabric-1.15-1.16` (agent 0.5.0, wave 11, 2026-11-29) | 1.16.5 | Yes (`npm run agents:build` of 2026-11-29, jar unchanged) | Yes: `ready` in 22.8 s then 20.0 s (loaded machine), clean stop | Yes: witnesses 86 of 86, 157 images (no gallery in `test-mc`) | Yes: included in the witnesses | Yes: included in the witnesses | Not measured (witnesses only) | Not measured | Wave 11 compatibility audit |
| `fabric-1.19.3-1.20.4` (agent 0.5.0, wave 11, 2026-11-29) | 1.20.1 | Yes (`npm run agents:build` of 2026-11-29, jar unchanged) | Yes: `ready` in 20.1 s then 17.9 s (loaded machine), clean stop | Yes: witnesses 89 of 89, 166 images (no gallery in `test-mc`) | Yes: included in the witnesses | Yes: included in the witnesses | Not measured (witnesses only) | Not measured | Wave 11 compatibility audit |
| `fabric-1.21.5-1.21.11` (agent 0.5.0, wave 11, 2026-11-29) | 1.21.11 | Yes (`npm run agents:build` of 2026-11-29, jar unchanged) | Yes: `ready` in 18.0 s then 15.2 s (loaded machine), clean stop | Yes: witnesses 90 of 90, 170 images (no gallery in `test-mc`) | Yes: included in the witnesses | Yes: included in the witnesses | Not measured (witnesses only) | Not measured | Wave 11 compatibility audit |
| `fabric-26`, `fabric-1.21.5-1.21.11`, `fabric-1.19.3-1.20.4`, `legacy-1.8` (render revision 1, fix D-115, 2026-11-29) | 26.2, 26.3, 1.21.11, 1.20.1, 1.8 (and 1.16.5, 1.12.2 unchanged) | Yes (`npm run agents:build` of 2026-11-29, jars modified: needles at rest) | Yes: real-game test run on seven versions of the time, 52 tests out of 52, no forced stop | Yes: witnesses met; compared with the earlier witnesses, only `compass` changes; galleries 26.2, 26.3 and 1.8 identical after replacing the compass | Yes: included in the witnesses, unchanged | Yes: included in the witnesses, unchanged | Not measured (witnesses only) | Not measured | D-115 |
| `fabric-26` (agent 0.5.0, wave U4, 2026-12-04) | 26.4-snapshot-1 to 26.4-snapshot-9, 26.4-pre-3, 26.4-rc-1 (and 26.4-pre-2, not declared) | Yes (variants `mc263`, `mc264s2`, `mc264`; Loom 1.19.7; `npm run agents:build`, 18 agents) | Yes: every version launched, OpenGL; `default` chooses Vulkan on 26.4-rc-1 (2,949 of 2,951 images identical to OpenGL) | Yes: complete generation of the three types on each version, `render check` passed; 26.4-snapshot-7 also generated from the window (2,951 new, 17 failed: 14 without a visual, 3 `unsupported` fluids) | Yes: included in these generations | Yes: included; guardian eye fixed (render revision 2, identical over 14 versions) | Sheep colour: `sheep#white` moves by one pixel (4/255) between two launches | Not measured | Real-game run, wave U4 (D-163) |
| All families (fixes after the audit, `fix/post-audit`, 2026-11-29: legacy exit guard D-128, closing errors D-129, Gradle fingerprints D-130, `version:` line and `--graphicsBackend` D-124) | 26.2, 26.3, 1.21.11, 1.20.1, 1.16.5, 1.12.2, 1.8 | Yes (`npm run agents:build` and the agents' Java tests of the time with fingerprint verification; 12 jars bit-identical before and after D-130) | Yes: real-game test run of the time, 52 tests out of 52 in 962 s; 21 clean stops out of 21 (`shutdown_requested`, code 0), 1.12.2 included; 26.3 launched with `--graphicsBackend vulkan`, `default` and `opengl` (game command line read during the session): `hello` announces vulkan, opengl and opengl | Yes: witnesses 90, 90, 90, 89, 86, 84 and 79 met; images bit-identical to the morning pass, from before the work (170, 170, 170, 166, 157, 181 and 153) | Included in the witnesses | Included in the witnesses | Included in the witnesses | Not announced | D-115 |
| `legacy-1.8` (agent 0.4.0, render revision 1, wave U5A, 2026-12-04) | 1.8, 1.8.9 | Yes (variants `mc180`, `mc189`; strict builds, the trial jars' bytes) | Yes: 1.8.9 `ready` in 13.7 s | Yes: complete generations under four cameras, `render check` passed (7.1) | Yes: included | Yes: included; charged creeper of 1.8.9 fixed (D-173) | 1.8 identical to the shipped jar (1,421 of 1,421) | Not measured | Real-game run, wave U5A (7.1) |
| `legacy-1.9-1.12` (agent 0.5.0, render revision 2, wave U5A, 2026-12-04) | 1.9.4, 1.10.2, 1.11.2, 1.12.2 | Yes (variants `mc109` to `mc112`) | Yes: `ready` in 10.7 to 20.2 s | Yes: complete generation and a second identical one per version (7.1) | Yes: included | Yes: included; falling block at a fixed spot (D-167), item entity refused before 1.11 (D-172) | Entity identifiers of each version (D-171) | Not measured | Real-game run, wave U5A (7.1) |
| `legacy-1.13-1.14` (agent 0.5.0, render revision 0, wave U5A, 2026-12-05) | 1.13 to 1.14.4 (eight) | Yes (`common113`, `mc1130`, `mc1131`, `mc1140`; release 8) | Yes: `ready` in 14.1 to 24.5 s | Yes: complete generation per version, three runs, identical apart from the painting fix (7.1) | Yes: included | Yes: included | Tropical fish of 1.13 named from their textures | Not measured | Real-game run, wave U5A (7.1) |
| `fabric-1.15-1.16` (agent 0.5.0, render revision 1, wave U5A, 2026-12-05) | 1.15 to 1.16.5 (nine) | Yes (`mc1150` to `mc1162`, eras `v115`, `v116`) | Yes: `ready` in 18.0 to 42.0 s | Yes: complete generation per version (7.1); 1.16.5 three times identical | Yes: included | Yes: included; villagers of 1.15 fixed (D-176) | Babies not re-run | Not measured | Real-game run, wave U5A (7.1) |
| `fabric-1.17-1.19.2` (agent 0.5.0, render revision 0, wave U5A, 2026-12-04) | 1.17 to 1.19.2 (eight) | Yes (`mc1170` to `mc1190`; release 16 and 17) | Yes: `ready` in 34.2 to 47.7 s | Yes: complete generation per version (7.1); 1.19.2 twice identical | Yes: included | Yes: included | Variant labels of the era (5.7) | Not measured | Real-game run, wave U5A (7.1) |
| `fabric-1.19.3-1.20.4` (agent 0.5.0, render revisions 2 and 3, wave U5A, 2026-12-04) | 1.19.3 to 1.20.4 (seven) | Yes (`mc1193`, `mc1194`, `mc1200`, `mc1203`) | Yes | Yes: complete generation per version (7.1); revision 3 complete on 1.19.3 and 1.20.1, its 67 light-reading portraits on the five others | Yes: included | Yes: included | Items behind a flag listed `enabled: false` | Not measured | Real-game run, wave U5A (7.1) |
| `fabric-1.20.5-1.21.1` (agent 0.5.0, render revision 0, wave U5A, 2026-12-04) | 1.20.5 to 1.21.1 (four) | Yes (`mc1205`, `mc1210`; release 21) | Yes: `ready` in 24.8 to 30.3 s | Yes: complete generation per version (7.1); 1.21.1 twice identical | Yes: included | Yes: included; billboards identical across the variants | Experimental content of 1.20.5 and 1.20.6 off | Not measured | Real-game run, wave U5A (7.1) |
| `fabric-1.21.2-1.21.4` (agent 0.5.0, render revision 1, wave U5A, 2026-12-04) | 1.21.2, 1.21.3, 1.21.4 | Yes (`mc1212`, `mc1214`) | Yes: `ready` in 23.7 to 26.6 s | Yes: complete generation per version (7.1); 1.21.4 twice identical; main target redirected (D-180) | Yes: included | Yes: included | Winter drop content listed `enabled: false` | Not measured | Real-game run, wave U5A (7.1) |
| `fabric-1.21.5-1.21.11` (agent 0.5.0, render revision 2, wave U5A, 2026-12-05) | 1.21.5 to 1.21.11 (seven) | Yes (`mc12105` to `mc12111`, five layers) | Yes: `ready` in 22.5 to 36.2 s | Yes: complete generation per version with the declared jars (7.1); 1.21.5, 1.21.8 and 1.21.11 reproduced | Yes: included | Yes: included | `sheep#white` one pixel (D-11) | Not measured | Real-game run, wave U5A (7.1) |
| `legacy-1.3-1.5` (agent 0.1.0, render revision 0, wave U5B, 2026-12-05) | 1.3.1 to 1.5.2 (nine) | Yes (`mc130`, `mc142`, `mc144`, `mc146`, `mc150`; strict builds, the trial jars' bytes) | Yes: nine smokes, `ready` in 4.7 s (1.3.2) to 9.4 s (1.5.2) | Yes: complete generation per version and a second identical one (7.2); slots' state set (D-199) | Yes: included; world-only views `unsupported` (D-196) | Yes: included; paintings face the camera (D-197), and at the fixed spot (D-167); the three minecarts as `type` variants up to 1.4.7 (D-194) | Dye keys by 1.8's names (D-195) | Not measured | Real-game run, wave U5B (7.2) |
| `legacy-1.6` (agent 0.1.0, render revision 0, wave U5B, 2026-12-05) | 1.6.1, 1.6.2, 1.6.4 | Yes (one source; strict builds) | Yes: `ready` in 7.3 to 9.4 s | Yes: complete generation per version and a second identical one (7.2); slots' state set (D-199); locked chest `missing_texture` | Yes: included; world-only views `unsupported` | Yes: included; horses, leash knot | Dye keys by 1.8's names | Not measured | Real-game run, wave U5B (7.2) |
| `legacy-1.7` (agent 0.1.0, render revision 0, wave U5B, 2026-12-05) | 1.7.2 to 1.7.10 (nine) | Yes (one source; strict builds) | Yes: `ready` in 6.7 to 11.0 s | Yes: complete generation per version and a second identical one (7.2); slots' alpha test set (D-199) | Yes: included; 14 world-only views `unsupported` | Yes: included | Dye keys by 1.8's names | Not measured | Real-game run, wave U5B (7.2) |
| `legacy-1.0-1.2` (agent 0.1.0, render revision 0, wave U5B, 2026-12-05) | 1.0, 1.1, 1.2.1 to 1.2.5 (seven) | Yes (`mc100`, `mc110`; strict builds, the trial jars' bytes) | Yes: `ready` in 2.8 s (1.1) to 6.0 s (1.0) | Yes: complete generation per version and a second identical one (7.2); slots' state set (D-199, amended) | Yes: included; five world-only views `unsupported` | Yes: included; paintings at the fixed spot (D-167) | Minecart kinds as one type with a `type` variant | Not measured | Real-game run, wave U5B (7.2) |
| `legacy-1.8` (agent 0.4.0, render revision 2, wave U5B fixes, 2026-12-05) | 1.8, 1.8.9 | Yes (strict builds) | Yes: 1.8.9 `ready` in 6.9 s | Yes: included, unchanged | Yes: included, unchanged | Yes: four cameras; rescaled normals (D-197, 48 portraits changed), the armor stand's base plate (D-206, three cameras), falling block at the fixed spot (D-167); 1.8.9 twice identical | Unchanged | Not measured | Real-game run, wave U5B (7.1) |
| `legacy-1.9-1.12`, `legacy-1.13-1.14` (render revisions 2 and 0, wave U5B fixes, 2026-12-05) | 1.9.4, 1.10.2, 1.11.2, 1.12.2, 1.13, 1.13.2, 1.14.4 | Yes (strict builds of the twelve declared versions) | Yes: 1.12.2 and 1.14.4 smokes | Yes: included, unchanged | Yes: included, unchanged | Yes: rescaled normals (D-197), armor stand at rest and its base plate (D-206); 1.12.2 and 1.14.4 twice identical | Unchanged | Not measured | Real-game run, wave U5B (7.1) |
| The seven Fabric families (render revisions unchanged, wave U5B fixes, 2026-12-05) | 24 versions from 1.15.1 to 26.4-rc-1 (7.1) | Yes (51 strict builds) | Yes | Yes: included, unchanged | Yes: included, unchanged | Yes: primed TNT plain (D-205), `text_display` from 1.20 to 1.21.1 and a missing render state refused from 1.20 (D-207), armor stand at rest (D-206); seven versions twice identical | Unchanged | Not measured | Real-game run, wave U5B (7.1) |
| `fabric-26` (agent 0.5.0, render revision 2, 2026-12-08) | 26.4 | Yes (`mc264`, `npm run agents:build`, JDK 25) | Yes: `ready` in 18.2 s, clean stop | Yes: complete generation, 2,951 images of 2,968 jobs, `render check` passed; 2,950 identical to 26.4-rc-1, `sheep#white` within D-11 | Yes: included in the generation | Yes: included in the generation | Yes: included in the generation | Not measured | Real-game run, release of 26.4 (5.10, D-244) |

### 7.1 Wave U5A: one complete generation per declared version

The jars of each family at the end of wave U5A (the bytes of its strict builds), 512 px, supersample
4, the three render types, `render check` passed on every rendered image (checked = rendered). Default camera, except
`legacy-1.8` (four cameras). "Not rendered" are the elements without a visual and the `unsupported`
fluids and types listed in 5.7, the same for every version of a family. "Second run" names a second
generation of the same version that gave the same images.

| Version | Family | Session | Rendered / jobs | Second run |
|---|---|---|---|---|
| 1.8 | `legacy-1.8` | `render-20261204-223142-679a` | 1,421 / 1,434 | Identical to the shipped jar (`render-20261204-222929-6a12`) |
| 1.8.9 | `legacy-1.8` | `render-20261204-223655-2dc4` | 1,427 / 1,440 | Default camera: `render-20261204-220805-0093` = `render-20261204-215305-feec` (950) |
| 1.9.4 | `legacy-1.9-1.12` | `render-20261204-223650-25ce` | 1,082 / 1,092 | `render-20261204-231253-0ad1` |
| 1.10.2 | `legacy-1.9-1.12` | `render-20261204-223349-1991` | 1,091 / 1,101 | `render-20261204-230809-518f` |
| 1.11.2 | `legacy-1.9-1.12` | `render-20261204-223101-6041` | 1,153 / 1,165 | `render-20261204-225926-7dde` |
| 1.12.2 | `legacy-1.9-1.12` | `render-20261204-222850-4114` | 1,224 / 1,236 | `render-20261204-225529-e305` |
| 1.13 | `legacy-1.13-1.14` | `render-20261205-004218-1dbc` | 1,418 / 1,432 | Earlier run, same images |
| 1.13.1 | `legacy-1.13-1.14` | `render-20261205-005047-75e1` | 1,423 / 1,437 | Earlier run, same images |
| 1.13.2 | `legacy-1.13-1.14` | `render-20261205-003723-453a` | 1,423 / 1,437 | Two earlier runs, same images |
| 1.14 | `legacy-1.13-1.14` | `render-20261205-004800-891d` | 1,749 / 1,763 | Earlier run, same images |
| 1.14.1 | `legacy-1.13-1.14` | `render-20261205-004439-69b0` | 1,749 / 1,763 | Earlier run, same images |
| 1.14.2 | `legacy-1.13-1.14` | `render-20261205-003435-1706` | 1,749 / 1,763 | Earlier run, same images |
| 1.14.3 | `legacy-1.13-1.14` | `render-20261205-003149-624d` | 1,749 / 1,763 | Earlier run, same images apart from the 19 paintings fixed (D-169) |
| 1.14.4 | `legacy-1.13-1.14` | `render-20261205-003947-2907` | 1,749 / 1,763 | Two earlier runs, same images apart from the 19 paintings fixed |
| 1.15 | `fabric-1.15-1.16` | `render-20261205-001359-cb31` | 1,759 / 1,771 | Identical to 1.15.1 |
| 1.15.1 | `fabric-1.15-1.16` | `render-20261205-003402-541b` | 1,759 / 1,771 | Earlier run, same images |
| 1.15.2 | `fabric-1.15-1.16` | `render-20261205-003031-67d5` | 1,759 / 1,771 | Earlier run, same images |
| 1.16 | `fabric-1.15-1.16` | `render-20261205-000229-41b6` | 1,870 / 1,882 | Identical to 1.16.1 |
| 1.16.1 | `fabric-1.15-1.16` | `render-20261205-000557-509a` | 1,870 / 1,882 | Earlier run, same images |
| 1.16.2 | `fabric-1.15-1.16` | `render-20261205-000920-3c60` | 1,872 / 1,884 | Earlier run, same images |
| 1.16.3 | `fabric-1.15-1.16` | `render-20261205-001801-d6e5` | 1,872 / 1,884 | Earlier run, same images |
| 1.16.4 | `fabric-1.15-1.16` | `render-20261205-002142-fbbd` | 1,872 / 1,884 | Earlier run, same images |
| 1.16.5 | `fabric-1.15-1.16` | `render-20261205-002610-7110` | 1,872 / 1,884 | `render-20261204-214234-afba`, `render-20261204-224003-6e52` |
| 1.17 | `fabric-1.17-1.19.2` | `render-20261204-224830-f105` | 2,079 / 2,092 | Identical to 1.17.1 |
| 1.17.1 | `fabric-1.17-1.19.2` | `render-20261204-221936-a420` | 2,079 / 2,092 | — |
| 1.18 | `fabric-1.17-1.19.2` | `render-20261204-225247-dcad` | 2,080 / 2,093 | Identical to 1.18.1 |
| 1.18.1 | `fabric-1.17-1.19.2` | `render-20261204-225621-4019` | 2,080 / 2,093 | — |
| 1.18.2 | `fabric-1.17-1.19.2` | `render-20261204-221608-57a8` | 2,080 / 2,093 | — |
| 1.19 | `fabric-1.17-1.19.2` | `render-20261204-230029-9e0d` | 2,162 / 2,175 | Identical to 1.19.1 and 1.19.2 |
| 1.19.1 | `fabric-1.17-1.19.2` | `render-20261204-230411-7e6d` | 2,162 / 2,175 | — |
| 1.19.2 | `fabric-1.17-1.19.2` | `render-20261204-221213-7a18` | 2,162 / 2,175 | `render-20261204-230837-4568` |
| 1.19.3 | `fabric-1.19.3-1.20.4` | `render-20261204-232655-a90f` (revision 3) | 2,227 / 2,240 | Revision 2 run `render-20261204-223801-f11c`, same images apart from the 31 light-reading portraits |
| 1.19.4 | `fabric-1.19.3-1.20.4` | `render-20261204-220940-0f41` (revision 2) | 2,307 / 2,323 | Revision 3: the 67 light-reading portraits |
| 1.20 | `fabric-1.19.3-1.20.4` | `render-20261204-220523-2f6c` (revision 2) | 2,344 / 2,361 | Identical to 1.20.1 (revision 2); revision 3: 67 portraits |
| 1.20.1 | `fabric-1.19.3-1.20.4` | `render-20261204-232319-7459` (revision 3) | 2,344 / 2,361 | Revision 2 runs `render-20261204-214257-90bb` = `render-20261204-222917-a6d8` |
| 1.20.2 | `fabric-1.19.3-1.20.4` | `render-20261204-215501-d03c` (revision 2) | 2,344 / 2,361 | Revision 3: 67 portraits |
| 1.20.3 | `fabric-1.19.3-1.20.4` | `render-20261204-220000-d47f` (revision 2) | 2,433 / 2,450 | Identical to 1.20.4 (revision 2); revision 3: 67 portraits |
| 1.20.4 | `fabric-1.19.3-1.20.4` | `render-20261204-214746-2cec` (revision 2) | 2,433 / 2,450 | `render-20261204-223341-142b`; revision 3: 67 portraits |
| 1.20.5 | `fabric-1.20.5-1.21.1` | `render-20261204-232913-466b` | 2,460 / 2,477 | Identical to 1.20.6 |
| 1.20.6 | `fabric-1.20.5-1.21.1` | `render-20261204-231249-da28` | 2,460 / 2,477 | — |
| 1.21 | `fabric-1.20.5-1.21.1` | `render-20261204-231644-eeef` | 2,539 / 2,557 | Identical to 1.21.1 |
| 1.21.1 | `fabric-1.20.5-1.21.1` | `render-20261204-230351-d473` | 2,539 / 2,557 | `render-20261204-233518-789a` |
| 1.21.2 | `fabric-1.21.2-1.21.4` | `render-20261204-224136-5b52` | 2,585 / 2,602 | Identical to 1.21.3 |
| 1.21.3 | `fabric-1.21.2-1.21.4` | `render-20261204-223303-5648` | 2,585 / 2,602 | — |
| 1.21.4 | `fabric-1.21.2-1.21.4` | `render-20261204-221937-cd67` | 2,601 / 2,618 | `render-20261204-222402-94a6` |
| 1.21.5 | `fabric-1.21.5-1.21.11` | `render-20261204-234944-3412` | 2,622 / 2,639 | Earlier jar: same images apart from the falling block and the paintings (D-166) |
| 1.21.6 | `fabric-1.21.5-1.21.11` | `render-20261204-234516-a2e4` | 2,642 / 2,659 | Earlier jar: same images apart from the falling block and the paintings (D-166) |
| 1.21.7 | `fabric-1.21.5-1.21.11` | `render-20261204-234441-be4c` | 2,645 / 2,662 | Identical to 1.21.8; earlier jar: same images apart from the falling block and the paintings (D-166) |
| 1.21.8 | `fabric-1.21.5-1.21.11` | `render-20261204-234053-e4ae` | 2,645 / 2,662 | Earlier jar: same images apart from the falling block and the paintings (D-166) |
| 1.21.9 | `fabric-1.21.5-1.21.11` | `render-20261204-234015-8cb6` | 2,727 / 2,744 | Identical to 1.21.10 apart from `sheep#white` (1 pixel, D-11) |
| 1.21.10 | `fabric-1.21.5-1.21.11` | `render-20261204-233637-b880` | 2,727 / 2,744 | Earlier jar: same images apart from the falling block and the paintings (D-166) |
| 1.21.11 | `fabric-1.21.5-1.21.11` | `render-20261204-233557-98f7` | 2,751 / 2,768 | Earlier jar: same images apart from the falling block and the paintings (D-166); against the revision 1 jar, also the guardians and `sheep#white` |

**After the fixes of wave U5B** (5.7, last paragraph): the final jars, the same settings, `render
check` passed. "Against U5A" compares with the version's session above (or, for 26.x, its last
session of 5.6). The versions not run again are pairs whose files did not change (1.20 = 1.20.1,
1.20.3 = 1.20.4, 1.20.5 = 1.20.6, 1.21 = 1.21.1…); with the final jars 1.20 to 1.20.2 render 2,345
of 2,361, 1.20.3 and 1.20.4 2,434 of 2,450, 1.20.5 and 1.20.6 2,461 of 2,477, 1.21 and 1.21.1 2,540
of 2,557. The legacy sessions are those of the final jars: rescaling held through the render call
and the armor stand's base plate (D-206, amended); "changed" counts the portraits of D-197's
amendment and the armor stand. The 1.20.1 and 1.20.4 sessions are those of D-207's guard, identical
to the runs before it (named after them).

| Version | Family | Session | Rendered / jobs | Against U5A; second run |
|---|---|---|---|---|
| 1.8 | `legacy-1.8` | `render-20261205-044931-2259` | 1,421 / 1,434 | 51 portraits changed (12 entities × 4 cameras, D-197; the armor stand × 3, D-206) |
| 1.8.9 | `legacy-1.8` | `render-20261205-044557-4efc` | 1,427 / 1,440 | The same 51; `render-20261205-045130-402a` |
| 1.9.4 | `legacy-1.9-1.12` | `render-20261205-044904-13ef` | 1,082 / 1,092 | 13 portraits changed (12 and the armor stand) |
| 1.10.2 | `legacy-1.9-1.12` | `render-20261205-044246-9a8c` | 1,091 / 1,101 | 13 portraits changed |
| 1.11.2 | `legacy-1.9-1.12` | `render-20261205-044053-fd7f` | 1,153 / 1,165 | 14 portraits changed (llama spit) |
| 1.12.2 | `legacy-1.9-1.12` | `render-20261205-043241-2e9a` | 1,224 / 1,236 | 14 portraits changed; `render-20261205-045300-9f95` |
| 1.13 | `legacy-1.13-1.14` | `render-20261205-045039-f485` | 1,418 / 1,432 | 19 portraits changed (six boat woods) |
| 1.13.2 | `legacy-1.13-1.14` | `render-20261205-044800-774f` | 1,423 / 1,437 | 19 portraits changed |
| 1.14.4 | `legacy-1.13-1.14` | `render-20261205-043837-7629` | 1,749 / 1,763 | 19 portraits changed; `render-20261205-045456-81db` |
| 1.15.1 | `fabric-1.15-1.16` | `render-20261205-024613-ff90` | 1,759 / 1,771 | `entity:tnt` changed (D-205) |
| 1.15.2 | `fabric-1.15-1.16` | `render-20261205-024242-e58b` | 1,759 / 1,771 | `entity:tnt` |
| 1.16.1 | `fabric-1.15-1.16` | `render-20261205-024928-c51f` | 1,870 / 1,882 | `entity:tnt` |
| 1.16.5 | `fabric-1.15-1.16` | `render-20261205-023905-eaa5` | 1,872 / 1,884 | `entity:tnt`; `render-20261205-025251-f881` |
| 1.17.1 | `fabric-1.17-1.19.2` | `render-20261205-024707-d94a` | 2,079 / 2,092 | `entity:tnt` |
| 1.18.1 | `fabric-1.17-1.19.2` | `render-20261205-025201-bd8c` | 2,080 / 2,093 | `entity:tnt` |
| 1.18.2 | `fabric-1.17-1.19.2` | `render-20261205-032339-a8f0` | 2,080 / 2,093 | `entity:tnt` |
| 1.19.2 | `fabric-1.17-1.19.2` | `render-20261205-023905-0e9c` | 2,162 / 2,175 | `entity:tnt`; `render-20261205-032715-ffbc` |
| 1.19.3 | `fabric-1.19.3-1.20.4` | `render-20261205-025709-32f6` | 2,227 / 2,240 | `entity:tnt` (against the revision 3 run) |
| 1.19.4 | `fabric-1.19.3-1.20.4` | `render-20261205-025050-0b19` | 2,307 / 2,323 | `entity:tnt`, and revision 3's falling block and 30 paintings against the revision 2 run |
| 1.20.1 | `fabric-1.19.3-1.20.4` | `render-20261205-044142-4c7f` | 2,345 / 2,361 | `entity:tnt`, `text_display` added (D-207); `render-20261205-031614-4b19` and `render-20261205-023904-7b33` |
| 1.20.4 | `fabric-1.19.3-1.20.4` | `render-20261205-044516-8b9b` | 2,434 / 2,450 | As 1.19.4, and `text_display` added; `render-20261205-031225-a628` |
| 1.20.6 | `fabric-1.20.5-1.21.1` | `render-20261205-030057-3573` | 2,461 / 2,477 | `entity:tnt`, `text_display` added |
| 1.21.1 | `fabric-1.20.5-1.21.1` | `render-20261205-024301-8eff` | 2,540 / 2,557 | `entity:tnt`, `text_display` added; `render-20261205-030708-0190` |
| 1.21.2 | `fabric-1.21.2-1.21.4` | `render-20261205-030826-75ba` | 2,585 / 2,602 | `entity:tnt` |
| 1.21.4 | `fabric-1.21.2-1.21.4` | `render-20261205-025538-bd1e` | 2,601 / 2,618 | `entity:tnt`; `render-20261205-031506-5bd5` |
| 1.21.5 | `fabric-1.21.5-1.21.11` | `render-20261205-031106-d44d` | 2,622 / 2,639 | `entity:tnt` |
| 1.21.8 | `fabric-1.21.5-1.21.11` | `render-20261205-030418-3951` | 2,645 / 2,662 | `entity:tnt` |
| 1.21.10 | `fabric-1.21.5-1.21.11` | `render-20261205-025949-415d` | 2,727 / 2,744 | `entity:tnt`, `sheep#white` (D-11) |
| 1.21.11 | `fabric-1.21.5-1.21.11` | `render-20261205-024310-a2a8` | 2,751 / 2,768 | `entity:tnt`, `sheep#white`; `render-20261205-031857-3694` |
| 26.2 | `fabric-26` | `render-20261205-030028-744a` | 2,785 / 2,802 | No earlier complete session |
| 26.3 | `fabric-26` | `render-20261205-024732-8fa8` | 2,913 / 2,930 | `entity:tnt`; `render-20261205-030908-4bee` |
| 26.4-snapshot-5 | `fabric-26` | `render-20261205-030446-4251` | 2,933 / 2,950 | `entity:tnt`, and D-163's guardians (the U4 session predates it) |
| 26.4-rc-1 | `fabric-26` | `render-20261205-025451-5c9c` | 2,951 / 2,968 | `entity:tnt`, `sheep#white` |

### 7.2 Wave U5B: one complete generation per declared version

Final code of each family (after the fixes of 5.8), 512 px, supersample 4, the three render types,
default camera, `render check` passed on every rendered image. "Not rendered" elements are those of
5.8, the same for every version of a family. "Second run" names a generation of the same version
that gave the same images: another run of the final code, or a run of the jar before the fixes,
whose only differences are named. The sessions of 1.0 to 1.2.4 used the jars made just before the
key change of D-202 (`"null"`), which concerns no image; 1.2.5 was run with both.

| Version | Family | Session | Rendered / jobs | Second run |
|---|---|---|---|---|
| 1.0 | `legacy-1.0-1.2` | `render-20261205-032024-499f` | 386 / 392 | `render-20261205-020641-81aa` (jar before: the 7 icons of D-199 and D-198 differ) |
| 1.1 | `legacy-1.0-1.2` | `render-20261205-032111-09e3` | 406 / 412 | `render-20261205-020720-bc41` (the same 7) |
| 1.2.1 | `legacy-1.0-1.2` | `render-20261205-032155-2d02` | 422 / 428 | `render-20261205-020803-1810` (the same 7) |
| 1.2.2 | `legacy-1.0-1.2` | `render-20261205-032240-2264` | 422 / 428 | Identical to 1.2.1; `render-20261205-020843-ffd5` (the same 7) |
| 1.2.3 | `legacy-1.0-1.2` | `render-20261205-032330-31f1` | 422 / 428 | Identical to 1.2.1; `render-20261205-020928-33e3` (the same 7) |
| 1.2.4 | `legacy-1.0-1.2` | `render-20261205-032425-ae48` | 427 / 433 | `render-20261205-021013-6116` (the same 7) |
| 1.2.5 | `legacy-1.0-1.2` | `render-20261205-034137-106c` | 427 / 433 | `render-20261205-032857-f2e9` and `-025621-512d`; `render-20261205-020559-3379` (jar before: the same 7) |
| 1.3.1 | `legacy-1.3-1.5` | `render-20261205-045409-4c40` | 496 / 502 | `render-20261205-020559-74c1` (jar before: 1 minecart removed, 3 added, 0 changed; D-194, amended) |
| 1.3.2 | `legacy-1.3-1.5` | `render-20261205-045454-1480` | 496 / 502 | `render-20261205-020739-72e1` (the same) |
| 1.4.2 | `legacy-1.3-1.5` | `render-20261205-045549-3567` | 545 / 552 | `render-20261205-020824-561b` (the same) |
| 1.4.4 | `legacy-1.3-1.5` | `render-20261205-050719-4bdb` | 546 / 553 | `render-20261205-020918-be0e` (the same) |
| 1.4.5 | `legacy-1.3-1.5` | `render-20261205-050816-241b` | 546 / 553 | `render-20261205-021012-9713` (the same) |
| 1.4.6 | `legacy-1.3-1.5` | `render-20261205-050913-bea2` | 620 / 627 | `render-20261205-021106-7156` (the same) |
| 1.4.7 | `legacy-1.3-1.5` | `render-20261205-051017-a613` | 620 / 627 | `render-20261205-051232-176b`; `render-20261205-021152-4045` (the same) |
| 1.5.1 | `legacy-1.3-1.5` | `render-20261205-055346-40c2` | 635 / 643 | `render-20261205-021236-754b` and `render-20261205-011901-e3ee` (the same) |
| 1.5.2 | `legacy-1.3-1.5` | `render-20261205-051126-44ca` | 635 / 643 | `render-20261205-021408-fe6b` and `render-20261205-020643-64f1` |
| 1.6.1 | `legacy-1.6` | `render-20261205-015507-308b` | 716 / 724 | `render-20261205-005308-9d95` (jar before: the 77 icons of D-199 differ) |
| 1.6.2 | `legacy-1.6` | `render-20261205-015618-15d4` | 716 / 724 | Identical to 1.6.4 |
| 1.6.4 | `legacy-1.6` | `render-20261205-015354-b137` | 716 / 724 | `render-20261205-020911-ebb9` |
| 1.7.2 | `legacy-1.7` | `render-20261205-015457-ee8a` | 788 / 804 | `render-20261205-005928-88f6` (jar before: 80 icons of D-199 differ) |
| 1.7.3 | `legacy-1.7` | `render-20261205-015616-4e40` | 788 / 804 | Identical to 1.7.10 |
| 1.7.4 | `legacy-1.7` | `render-20261205-015737-ae24` | 788 / 804 | `render-20261205-004006-5046` (jar before: 79 icons of D-199 differ) |
| 1.7.5 | `legacy-1.7` | `render-20261205-015851-9437` | 788 / 804 | `render-20261205-003857-9c5b` (the same 79) |
| 1.7.6 | `legacy-1.7` | `render-20261205-020002-5067` | 788 / 804 | Identical to 1.7.10 |
| 1.7.7 | `legacy-1.7` | `render-20261205-020119-07fd` | 788 / 804 | Identical to 1.7.10 |
| 1.7.8 | `legacy-1.7` | `render-20261205-020245-4bb6` | 788 / 804 | Identical to 1.7.10 |
| 1.7.9 | `legacy-1.7` | `render-20261205-020401-7698` | 788 / 804 | Identical to 1.7.10 |
| 1.7.10 | `legacy-1.7` | `render-20261205-015339-ebc6` | 788 / 804 | `render-20261205-021017-901f` |

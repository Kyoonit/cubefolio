# Minecraft version compatibility

This document says which versions are supported, by which agent, and with what reservations. It is
updated at every wave that touches an agent. The "Status" column only changes on proof (a real-game
test recorded during a wave).

**What the application renders today: 18 exact Minecraft versions (1.8, 1.12.2, 1.16.5, 1.20.1,
1.21.11, 26.2, 26.3, and eleven snapshots and pre-releases of 26.4: `26.4-snapshot-1` to
`26.4-snapshot-9`, `26.4-pre-3`, `26.4-rc-1`).** Every other version of the catalog is
listed with its support status and the reason (D-158) but is not rendered: a version without an
agent is refused before any download (invariant I-1).

Last updated: 4 December 2026 (wave U4: eleven 26.4 snapshots, 5.6; `fabric-26` render revision 2).

## 1. General rule

- A version is **supported** when an agent can render the three types (`inventory`, `blockstate`,
  `entity`) in it and the witness tests of the family pass on that version.
- An **unsupported** version is refused before any download, with a message that names the
  version, the expected family and what to do next. We never try "the closest agent" (I-1).
- Versions earlier than 1.8 are out of scope for version 1.

## 2. What each version requires

| Versions | Java | Mojang runtime | Loader | Graphics library |
|---|---|---|---|---|
| 1.8 – 1.12.2 | 8 | `jre-legacy` | Ornithe (D-02; Legacy Fabric is not on the allowlist, D-37) | LWJGL 2, fixed-function OpenGL |
| 1.13 – 1.13.2 | 8 | `jre-legacy` | Ornithe (no family today) | LWJGL 3 |
| 1.14 – 1.16.5 | 8 | `jre-legacy` | Fabric | LWJGL 3 |
| 1.17 – 1.17.1 | 16 | `java-runtime-alpha` | Fabric | OpenGL 3.2, shaders |
| 1.18 – 1.20.4 | 17 | `java-runtime-beta` / `gamma` | Fabric | OpenGL 3.2 |
| 1.20.5 – 1.21.11 | 21 | `java-runtime-delta` | Fabric | OpenGL, GPU abstraction from 1.21.5 |
| 26.1 and later | 25 | `java-runtime-epsilon` | Fabric (unobfuscated game) | OpenGL or Vulkan |

The exact Java component is always read from the version file (`javaVersion.component`), never
deduced from this table.

## 3. Agent families

The boundaries are design hypotheses based on the major breaks in the rendering API. The wave that
builds a family confirms or moves them, and corrects this table.

| Family | Target versions | Break that opens the family | Rank | Wave | Status |
|---|---|---|---|---|---|
| `legacy-1.8` | 1.8 – 1.8.9 | JSON models for blocks and items | **1** | 01, 02, 03, 04 | Prototype proved on exact 1.8 (wave 01); agent 0.2.0: real session up to `ready` on exact 1.8 (wave 02); agent 0.3.0: icons and block views, complete generation on exact 1.8 (wave 03); agent 0.4.0: entity portraits under four cameras, complete generation on exact 1.8 (wave 04, 5.4) |
| `legacy-1.9-1.12` | 1.9 – 1.12.2 | Second hand, item model overrides | 2 | 05 | Agent 0.5.0 (Ornithe, Feather 2, Java 8): complete generation on exact 1.12.2 (wave 05, 5.5). The rest of the range (1.9 – 1.11.2) is not supported: the descriptor only declares 1.12.2 |
| `legacy-1.13` | 1.13 – 1.13.2 | Flattening of identifiers, LWJGL 3 | 3 | On demand | Not started |
| `fabric-1.14` | 1.14 – 1.14.4 | Start of Fabric | 3 | On demand | Not started |
| `fabric-1.15-1.16` | 1.15 – 1.16.5 | Render layers and vertex consumers | 2 | 05 | Agent 0.5.0: complete generation on exact 1.16.5 (wave 05, 5.5). The rest of the range is not supported: 1.15.x has neither `WorldGenSettings` nor `RegistryAccess` (since 1.16.2), 1.16 to 1.16.4 were not tried; the descriptor only declares 1.16.5 |
| `fabric-1.17-1.19.2` | 1.17 – 1.19.2 | Mandatory shaders | 3 | On demand | Not started |
| `fabric-1.19.3-1.20.4` | 1.19.3 – 1.20.4 | Overhaul of creative tabs and registries | 2 | 05 | Agent 0.5.0: complete generation on exact 1.20.1 (wave 05, 5.5). The rest of the range is not supported: the descriptor only declares 1.20.1 |
| `fabric-1.20.5-1.21.1` | 1.20.5 – 1.21.1 | Item components instead of NBT | 3 | On demand | Not started |
| `fabric-1.21.2-1.21.4` | 1.21.2 – 1.21.4 | Entity render states, item model definitions (1.21.4) | 3 | On demand | Not started |
| `fabric-1.21.5-1.21.11` | 1.21.5 – 1.21.11 | GPU abstraction, deferred UI (1.21.6) | 2 | 05 | Agent 0.5.0: complete generation on exact 1.21.11 (wave 05, 5.5). The rest of the range (1.21.5 – 1.21.10) is not supported: no attempt, the descriptor only declares 1.21.11 |
| `fabric-26` | 26.1 and later | Unobfuscated game, Vulkan | **1** | 01, 02, 03, 04, 05, U4 | Prototype proved on 26.3 and 26.4-pre-2 (wave 01); agent 0.2.0: real session up to `ready` on 26.3 (wave 02); agent 0.3.0: icons and block views, complete generation on 26.3 (wave 03); agent 0.4.0: entity portraits under four cameras, complete generation on 26.3 (wave 04, 5.4); agent 0.5.0: 26.2 and 26.3 proved, one jar per version (wave 05, 5.5); 26.1.2 not supported; wave U4: eleven 26.4 snapshots proved and declared, variants `mc263`, `mc264s2` and `mc264`, render revision 2 (5.6) |

**Rank 1**: the two reference families, required to validate waves 01, 03 and 04.
**Rank 2**: required to validate wave 05 (versions 1.12.2, 1.16.5, 1.20.1, 1.21.11). Wave 05 also
extends `fabric-26` to the second-to-last stable version.
**Rank 3**: built on demand with the same method as wave 05.

The breaks cited for 1.17, 1.21.2, 1.21.4, 1.21.5 and 1.21.6 come from general knowledge of the
game and were not re-checked against a source during design: to be confirmed by the wave that
builds the family.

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
- Versions 1.21.5 to 1.21.10 are not tried: the descriptor declares 1.21.11 alone.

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
- Other versions of the range: no trial recorded; the descriptor declares 1.20.1 alone.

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
versions of the range: no trial recorded; the descriptor declares 1.12.2 alone.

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
| Level light | Not applicable | `LevelLightMixin`: full light while the studio draws (paintings and falling block read `LevelRenderer.getLightColor`, zero under the platform) |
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
- **Other versions of the family: none is declared or tried.** `StudioDriver` uses `WorldGenSettings`
  and `RegistryAccess`, which only exist from 1.16.2: 1.15.x will need another way to create the
  world; 1.16 to 1.16.4 are not tried. The descriptor declares 1.16.5 alone.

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

## 6. Identifiers and historical data

| Era | Identity of an element | What the index keeps |
|---|---|---|
| 1.8 – 1.12.2 | Text identifier (`minecraft:wool`) + numeric metadata (0 to 15); numeric identifier in addition | `id`, `variant` (`meta-14`), `legacy.numericId`, `legacy.meta`, `legacy.unlocalizedName` |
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
  lower-cased, D-48; `zombified_piglin` later).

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

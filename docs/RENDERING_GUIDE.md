# Rendering guide

How an image is produced, from the request to the PNG file. This guide sets the rules shared by
all versions; the particularities of each family are in
[VERSION_COMPATIBILITY.md](VERSION_COMPATIBILITY.md). The messages exchanged are in
[AGENT_PROTOCOL.md](AGENT_PROTOCOL.md).

Status: design of November 2026, corrected with the results of the wave 01 prototype (27 November
2026: 26.3, 26.4-pre-2 and 1.8 exactly). The "Wave 01" passages give what was measured; the rest is
the rule the agents follow.

## 1. Principle

The image is drawn **by the game**, in the version of the collection, with its rendering
functions, its models, its textures and its lighting. The agent does only three things the game
does not do by itself: choose what to draw, draw into an off-screen target instead of the screen,
and turn the result into a transparent PNG.

The agent never reproduces a render by its own means. If it cannot get the game to draw an
element, it answers `failed` (I-1).

## 2. The three render types

| Type | What it is | Fidelity reference |
|---|---|---|
| `inventory` | The icon of an item stack | The creative inventory of the version |
| `blockstate` | A block state or an assembly of blocks, in 3D | The block placed in the world, seen from the inventory angle |
| `entity` | An entity in the studio | The entity as the game draws it in a user interface (like the player in their inventory) |

Everything that appears in the creative inventory has an `inventory` render, blocks included: it
is the main image of a block. The `blockstate` render is a complement.

## 3. The canvas

| Setting | Values | Default | Effect |
|---|---|---|---|
| `size` | 16 to 2048, preferably a multiple of 16 | 512 | Side of the final image, always square |
| `supersample` | 1, 2, 4 | 4 | The scene is drawn `supersample` times larger then reduced: smooth edges, sharp texels |
| `padding` | 0 to 25% | 0 for `inventory`, 4% otherwise | Margin around the content |

- A flat item (16 × 16 drawing) at a size that is a multiple of 16 has its pixels aligned on the
  grid: supersampling does not blur it.
- The render target is `size × supersample`. If it exceeds `capabilities.maxCanvas`, the engine
  reduces `supersample` and says so in the report, never silently.
- Colour computations use the values as the game writes them (no colour-space conversion), to stay
  identical to the game's screen.

## 4. Transparency (decision D-08)

The game cannot produce a correct alpha in a transparent target. We compute it.

1. Render **N**: the scene on an opaque black background.
2. Render **B**: the same scene, at the same frozen instant, on an opaque white background.
3. For each pixel, per channel: `a = 1 − (B − N)`. The pixel's alpha is the mean of the three
   channels, clamped between 0 and 1.
4. If the alpha is below 1/255, the pixel is fully transparent (0, 0, 0, 0).
5. Otherwise the colour is `N ÷ alpha`, clamped.
6. Reduction: mean of the `supersample × supersample` blocks, **weighted by alpha** (no dark
   fringe), then written as an 8-bit RGBA PNG, non-premultiplied alpha.

This computation lives in `agents/common/imaging`, in pure Java, with unit tests on synthetic
images: opaque pixel, empty pixel, 50% glass, edge pixel, additive effect.

Conditions for the method to be exact:

- the two renders are strictly identical apart from the background (time frozen, no particles, no
  animation);
- the background is cleared with an opaque colour before each render;
- the depth mask is restored before each clear and after each scene. In 1.12.2, the creeper's
  charge layer leaves depth writes switched off: the next pass kept the depth of the previous one,
  the spiral came in front of the body and the body became largely transparent, without triggering
  the inconsistent-passes check below (wave 11 audit, COMP-07, D-112).

Built-in check: if a pixel gives `B < N` beyond a tolerance of 2/255 on a channel, the two renders
were not identical; the job fails with the code `game_error` and the detail "inconsistent passes".

Wave 01: the method is proven on both poles. None of the 24 renders of one launch triggered the
inconsistent-passes check; the red glass (T8) is translucent with its colour, the diamond block
(T1) has partial alpha only on its edges. Reading the alpha directly from a target cleared to
transparent gives the same alpha on controls T1, T8 and T9, but in 26.x the colour read is
premultiplied: a fast path would have to divide it by the alpha (D-08).

## 5. The studio world (decision D-09)

A single-player world created by the agent at the first session of an instance, reused afterwards.

| Setting | Value |
|---|---|
| Type | Void (superflat with no layer) or the closest equivalent in the version. Wave 01: void in 26.x; one bedrock layer in 1.8 |
| Mode | Creative, cheats enabled, peaceful difficulty |
| Rules | Day/night cycle, weather, mob spawning, fire spread, random tick: stopped |
| Time | Noon, frozen |
| Player | Invisible in the renders. Its position and gaze are those the game gives it when the studio world is created: no adapter sets them, and no image depends on them (D-115, below) |
| Graphics | High quality, no forced mipmaps, minimum render distance, minimum particles |
| Interface | Hidden; the agent ignores keyboard and mouse |
| Language | `en_us` during enumeration (other languages are read on demand) |

Items whose drawing follows the world (compass, recovery compass, clock) are rendered in **a
single fixed state**, the same in every world, session and version (D-115): the state the game
itself gives, since 1.9, to an item nobody is holding, with the needle at rest (`compass_16`,
`recovery_compass_16`) and the clock at noon (`clock_00`). Their image therefore changes from one
version to the next only if their texture changes. Before this fix, the compass needle followed the
position and gaze of the studio world's player: two worlds, two machines or two 26.2 sessions gave
two compasses, and an update presented `compass` as "modified" for no reason (wave 11 audit,
COMP-02, issue #16). The means depends on the family:

| Family | Means (active agent only) |
|---|---|
| `fabric-26`, `fabric-1.21.5-1.21.11` | `NeedleRestMixin`: the common needle property (`NeedleDirectionHelper.get`, parent of `CompassAngleState` and `Time`) is 0 |
| `fabric-1.19.3-1.20.4` | `NeedleRestMixin`: `ItemProperties.getProperty` returns a constant function at 0 for `angle` (compass, recovery compass) and `time` (clock) |
| `fabric-1.15-1.16`, `legacy-1.9-1.12` | Nothing to do: the item scene resolves the model without an entity, and the game then gives 0 |
| `legacy-1.8` | The compass is an animated texture of 32 frames, chosen from the player. Right after each atlas assembly, it switches once to the frame the game gives at a half turn, frame 16, that of `compass_16` in 1.9 and later, then stops moving (`CompassSpriteMixin`, `TextureAtlasMixin`). The clock stays on frame 0, noon (`clock_00`) |

Proof: the "needles" real-game test (retired, D-137) rendered these items in the
studio world then in a fresh world, and compared 26.2 with 26.3, and 1.8 with 1.12.2. To check by
hand, render the compass and the clock in each version and compare the images.

Wave 01: rendering is off-screen, without the world scene; the terrain (void or bedrock) therefore
has no effect on the image. One world per Minecraft version (I-2). The game rules are set by the
integrated server on opening, then `time set noon` and `weather clear`.

## 6. Inventory render

- The agent calls the version's **interface** item render path, with the game's interface lighting
  (blocks in perspective lit from the side, flat items lit from the front). This is what
  guarantees identity with the inventory.
- Orthographic projection. The item occupies 16 interface units: the scale is
  `size × supersample ÷ 16`.
- **Only the item is drawn.** No quantity, no durability bar, no slot background, no highlight.
- The stack drawn is exactly the one given by the enumeration (`data`), hence with its components
  or its NBT: this is how potions, enchanted books, arrows, fireworks, dyed armor and spawn eggs
  get the right appearance.

### Enchantment glint

| `glint` setting | Effect |
|---|---|
| `off` (default) | The item is drawn without the animated glint. Stable, clean image. |
| `frozen` | The glint is drawn at instant 0. |

### Cases to watch (test controls)

| Case | Why |
|---|---|
| Chest, ender chest, shulker box, bed, banner, shield, trident, heads, conduit, decorated pot | Drawn by code, not by a JSON model |
| Stained glass, ice, slime block, honey block | Translucent: transparency test |
| Potion, tipped arrow, leather armor, spawn egg (before 1.21.5), map | Layers and tints |
| Grass, leaves, lily pad, vines | Tint computed by code |
| Door | The icon is a flat drawing of the whole door |
| Trapdoor, stairs, slab, fence, wall, glass pane, bars | Non-cubic 3D models |
| Compass, recovery compass, clock | Depend on the world in the game: rendered in a single fixed state (section 5, D-115) |
| Structure block, barrier, light, command block | Operator tab |
| Bundle, loaded crossbow, cast fishing rod | Item states |
| Armor trims | Combinations: only the icon of the base item is produced by default |

## 7. Block view

- Camera: the display transform of blocks in the interface (rotation 30° downward, 225° around
  the vertical), in orthographic projection. A full cube in block view therefore has the same
  silhouette as its inventory icon.
- Lighting: that of blocks in the interface.
- Framing: automatic (section 9), with the `padding` margin.
- What is rendered by default: the default state of every block that has no item, and the
  catalogue's **assemblies**.

Assembly catalogue: `agents/common/src/main/resources/catalog/assemblies.json`
(`mas-assemblies/1`, D-40). Each family says which blocks satisfy the `match` predicate and how
to place the parts in its version.

| Assembly (`match`) | Composition | Variants |
|---|---|---|
| `door` (doors, not trapdoors) | Lower half at the origin, upper half one block above | `closed`, `open` |
| `bed` | Foot at the origin, head one block toward `facing` | one |
| `tall_plant` (sunflower, lilac, rose bush, peony, tall grass, large fern…) | Bottom + top | one |
| `double_chest` (chest and trapped chest, not the ender chest) | Left at the origin, right one block clockwise from `facing` | one |
| `extended_piston` (piston, sticky piston) | Extended body + piston head of the same type | one |
| `crop` (staged crops) | One block | one per `age` value: `stage-0`, `stage-1`… |
| `lit` (redstone lamp, furnaces, redstone torch…) | One block | `unlit`, `lit` |

Before 1.13, `lit` designates pairs of blocks (`redstone_lamp` and `lit_redstone_lamp`) and two
neighbouring chests join without a `type` property: the 1.8 adapter does the matching.

A block drawn by code (chest, sign, banner) is rendered with its block entity. In wave 03, what
exists only in the block entity's drawing from the world is not rendered: sign text, the creature
of a spawner cage, a beacon's beam, a lectern's book, objects placed on a campfire.

Wave 01: the complete door (T4b) is proven on both poles. The two halves are drawn with the game's
model, the upper half one block above, after the 30° / 225° rotation and a centring on the block;
the image is taller than wide.

## 8. Entity portrait

- **Creation**: the entity is created in the studio world by the type registered in the game, then
  configured by the variant's data. It is not simulated: no AI, no gravity, no tick.
- **Standard pose**: age 0, no limb movement, head and body aligned, adult, not on fire, no
  effect, no name tag, no ground shadow, no collision box.
- **Render path**: the one the game uses to draw an entity in a user interface, with its interface
  lighting. Reproducible, independent of the world's light.
- **Projection**: orthographic.

| Camera | Entity orientation | Use |
|---|---|---|
| `default` | Turned 30° to the viewer's right, seen from 15° above | Three-quarter portrait, the default |
| `front` | Face on, at eye level | Cards |
| `side` | In profile | Comparisons |
| `back` | From behind | Complement |

**Direction of the angles** (`studio/Camera.java`, D-49), observed on the zombie controls of both
versions (`zombie_entity`, `_front`, `_side`, `_back`):

| Camera | Yaw | Pitch | What you see |
|---|---|---|---|
| `default` | 30° | 15° | The entity is turned by 30°: its face goes toward the viewer's right; seen from 15° above, the camera looks downward |
| `front` | 0° | 0° | Face on, at eye level: the entity looks at the viewer |
| `side` | 90° | 0° | In profile, at eye level: the entity looks toward the viewer's right and shows its right flank |
| `back` | 180° | 0° | From behind, at eye level |

Yaw turns the entity around its vertical axis (positive: the face goes toward the viewer's right).
Pitch is the elevation of the view (0: eye level; positive: seen from above). The angles are the
same in all families; each adapter translates them into its own transform. Neither angle changes
the entity's size (orthographic projection), only its silhouette.

Wave 01: the prototype turns the body by 30° (zombie, creeper, sheep turned toward the viewer's
right) and tilts the camera 15° downward (view from above), which gives the expected three-quarter
portrait on both poles. In 26.x, the entity is created by a "command" spawn request (ignores
peaceful mode), receives a negative identifier specific to the agent, and its render state is taken
without shadow, without outline, in full light.

A profile may request several cameras. Each camera gives a distinct element: a camera other than
`default` adds `@<camera>` to the key and to the file name (`docs/ASSET_FORMAT.md`, A.2 and B.2),
so that two views of the same entity never overlap.

- **Scale**: by default (`fit`), each entity is framed to fill the canvas (a Ghast and a Silverfish
  are the same size in the image). `scale.pixelsPerBlock` is recorded, which lets a consumer
  rebuild the relative sizes. The profile also offers `entityScale: "shared"`: one scale for all
  entities, set by the largest ("Shared scale" below).

### Framing a portrait

Same mechanism as the automatic framing of section 9 (`framing/AutoFraming.java`, `portrait`
method), with one more requirement: the content must stay within the requested `padding` margin,
to within one pixel (`MARGIN_TOLERANCE`, `outside_margin` check, D-52).

1. **Trial pass** at 128 px, without supersampling. The first trial places the entity's rotated
   bounding box on half the canvas; the model often exceeds its box (wings, tail, the dragon's
   neck), hence the measurement of pixels.
2. **Final pass**: the scale is computed on the trial's content box **widened by one trial pixel
   on each side**, so that rasterisation by pixel centre never makes it too large.
3. **Single reframing**: if the final render does not touch the edge but its content enters the
   margin, it is framed once more from its own content box. This reframing draws on the same
   budget as the edge retries (2).
4. **Fixed scale** (`entityScale: "shared"`): the requested unit is kept as is, never recomputed;
   only the offset follows the content, which is recentred. A final render that enters the margin
   is recentred once; if it stays there, the engine refuses it (`outside_margin` failure, section
   11) and sets the image aside. Content that touches two opposite edges is larger than the image
   at that scale: `clipped` failure immediately.

### Shared scale (D-46)

When the profile requests `entityScale: "shared"`, the engine first measures each portrait, except
those of the `other` group (D-55):

- measurement at 128 px, supersampling 1, `fit` framing; images written under `measure/` in the
  session folder, never exported;
- each portrait's scale is brought to the requested size, taking the margin into account;
- the shared scale is the **minimum** of these scales, multiplied by 0.98 (margin against the
  rounding of the measurement);
- it is sent in `render.scale.pixelsPerBlock` of each portrait, and recorded in the session
  manifest (`manifest.sharedScale`: the scale, the number of entities measured, the key of the one
  that set the scale).

Each image keeps its `scale.pixelsPerBlock`, equal to the requested value. Entities of the `other`
group (effects and technical entities) are neither measured nor rendered at this scale: lightning,
ten times taller than the giant, would otherwise reduce every creature to a few pixels. Each is
framed on its own, and its `scale.pixelsPerBlock` says so. The visual expectations for entities
apply to `fit` framing only. Calculation details: `packages/cli/README.md`, section "Commands
(wave 04)".

### Entity variants

Two sources, combined:

1. **Automatic discovery** when the game exposes the variants in a registry or an enumeration
   (types of cats, frogs, wolves, paintings, dye colours…).
2. **Declarative catalogue** per family (`resources/catalog/entities.json`,
   `mas-entity-catalog/1`, D-50): for each entity, variant dimensions with their data (NBT) and
   their key.

An entity's variants are the product of its dimensions, in catalogue order; the key is the values
joined by `.`, plus `.baby` for a baby (`docs/AGENT_PROTOCOL.md`, 4.1). A dimension whose source
is empty in the version is absent: no variant is invented.

Enumeration options (`entityVariants`, D-53): `includeBabies` (off by default), `tropicalFish`
(`named` by default, `all` or `none`), `villagerLevels` (off by default).

Catalogue sizes (agent 0.4.0):

| | 26.3 (`fabric-26`) | 1.8 (`legacy-1.8`) |
|---|---|---|
| Types in the group table | 161 | 60 |
| Types with a catalogue entry | 51 | 18 |
| of which with at least one dimension | 25 | 12 |
| of which with a baby fragment | 42 | 12 |

Dimensions, from the two catalogues. Numbers of values are written only when the catalogue or the
code fixes them; the others come from the version's game.

| Entity | 26.3 | 1.8 |
|---|---|---|
| Sheep | `color`: the 16 dye colours; baby | `color`: the 16 colours; baby |
| Shulker | `color`: the 16 colours, plus the undyed variant `default` | Absent from the version |
| Cat / ocelot | `variant`: registry of cat types; baby | `type`: `ocelot`, `black`, `red`, `siamese`; baby |
| Wolf | `variant`: registry of wolf types; baby | No variant; baby |
| Frog | `variant`: registry | Absent from the version |
| Axolotl, fox, llama, trader llama, mooshroom, parrot | `variant`: game enumeration; baby, except the parrot | Absent from the version, except the mooshroom (no variant; baby) |
| Rabbit | `variant`: game enumeration; baby | `type`: `brown`, `white`, `black`, `white_splotched`, `gold`, `salt`, `caerbannog`; baby |
| Panda | `gene`: enumeration of genes (main and hidden gene taken equal); baby | Absent from the version |
| Horse | A single dimension `coat`: all the game's coats × markings, keys `<colour>-<markings>` (`white-none`); baby | A single dimension `variant` of 39 values: 7 coats (`white`, `creamy`, `chestnut`, `brown`, `black`, `gray`, `darkbrown`) × 5 markings (`none`, `white`, `whitefield`, `whitedots`, `blackdots`), plus `donkey`, `mule`, `zombie`, `skeleton`; baby |
| Villager | `type` (registry of villager types) × `profession` (registry); `level` optional (`villagerLevels`: `novice`, `apprentice`, `journeyman`, `expert`, `master`); baby | `profession`: `farmer`, `librarian`, `priest`, `smith`, `butcher`; baby |
| Zombie villager | Same dimensions as the villager; baby | Zombie, dimension `type`: `normal`, `villager`; baby |
| Cow, pig, chicken | `variant`: registry (climate variant); baby | No variant; baby |
| Tropical fish | `tropicalFish: named`: the game's 22 named varieties; `all`: 12 patterns × 16 base colours × 16 pattern colours, i.e. 3,072 combinations; `none`: no dimension, a single entry | Absent from the version |
| Slime, magma cube | `size`: 1, 2, 4 | `size`: 1, 2, 4 (`lavaslime` for the magma cube) |
| Phantom | `size`: 1, 2, 4 | Absent from the version |
| Creeper | `power`: `normal`, `charged` | `powered`: `normal`, `charged` |
| Skeleton | Distinct game types, no dimension | `type`: `normal`, `wither` |
| Guardian | Distinct game types, no dimension | `type`: `normal`, `elder` |
| Painting | `variant`: registry of paintings | `motive`: the game's motives |
| Other types that have young | Baby only (camel, donkey, mule, hoglin, turtle, bee, zombie, drowned, zombified piglin…) | Baby only (`pigzombie`) |

A variant whose image is identical to the pixel to another variant of the same entity and the same
camera (same `pixelHash`, same `pixelsPerBlock`) is flagged by the engine in the command-line
output and in the report (D-51): it is the sign of a catalogue probably unsuited to this version,
not an error. Slime sizes, which differ by scale, are not flagged.

Observed in wave 04 (`fit` framing, four cameras):

- `default` camera: no identical variant, on 26.3 as on 1.8;
- `side` and `back` cameras only:
  - paintings of the same size, whose side and back are the same;
  - in 26.3, six of the seven pandas: the personality changes only the face;
  - in 26.3, villagers and zombie villagers `plains.cartographer` and `plains.none` seen from the
    side;
- with the options `--include-babies --tropical-fish all --villager-levels` (26.3, `default`
  camera, 5,642 jobs): the 3,072 tropical fish are all distinct. The 54 identical groups are all
  villagers or zombie villagers: a baby shows neither profession nor level, and the nitwit has no
  level badge. These are facts of the game, not a wrong catalogue.

### Special cases

What the code does (agents 0.4.0) or what the controls observed.

- **Entities larger than their box**: the Ender Dragon (wings, neck), the Wither, the Ghast and
  the giant are not framed on their bounding box but on the measured pixels (trial at 128 px, then
  framing), so that they fit whole in the image. Controls: dragon, Wither and Ghast on both
  versions. In 1.8, the dragon's body history (by which it turns) and the Wither's side heads are
  aligned with the body.
- **Entities without a visual** (26.3): `area_effect_cloud`, `block_display`, `evoker_fangs`,
  `interaction`, `item`, `item_display`, `marker`, `ominous_item_spawner` and `text_display` draw
  nothing on their own. They answer `empty_render`, are classed "no visual" in the manifest and the
  report (`noVisual`), and do not count in the success rate (rendered over total minus no visual).
- **`minecraft:item` in 1.8**: an item entity created by its type holds no object, and 1.8 would
  draw its missing model. The render is refused, `unsupported`, with this explanation.
- **Player**: excluded from the enumeration (D-48). In 26.x it cannot be created through the
  registry (it needs a connection and a profile); in 1.8 it is never registered in the entity
  list.
- **Primed TNT (1.8)**: created by its type, it has a fuse of 0 and is drawn swollen and all
  white. The agent sets it to 79, a block lit one tick ago, drawn solid, outside its 5-tick white
  flashes. This render, like the falling block, the End crystal, the leash knot and lightning,
  ignores the entity's yaw: the agent rotates the whole around the vertical.
- **Bat**: in 1.8 it is hanging, wings folded, as its constructor creates it. In 26.3, the control
  shows it with wings spread.
- **Equipment**: an entity is created by its type, without the equipment a spawn gives. The 1.8
  skeleton has no bow (control `skeleton_entity`). Worn equipment is outside version 1 (see below).
- **Hanging elements** (painting, item frame, leash knot): the game draws them from their
  attachment direction, not their yaw. In 26.x, the agent turns them to the north, facing the
  viewer, through the same save and reload as the variant data. In 1.8, it starts from the state
  `/summon` gives (facing south).
- **Values drawn at random by the game**: fixed so that two renders are identical (lightning
  shape, End crystal rotation, guardian tail, glint of an enchanted object held by an entity in
  26.x).
- **Values that follow the world or the player**: fixed so that two versions with the same files
  give the same image. In 26.x the guardian's eye looks straight ahead instead of at the studio
  world's player, whose place changes with each version's world (D-163).
- **Thrown Ender pearl (1.8)**: the game creates it only with a thrower; the studio's player plays
  that role.
- **Identical variants**: flagged by the engine, never by the agent (D-51), see above.

### Planned, outside version 1

Worn equipment, saddle, horse armor, held object, poses, animations, free angles. The job's
`staging` field and the camera presets are there for this; version 1 does not depend on them.

## 9. Automatic framing

For `blockstate` and `entity`:

1. Trial render at low resolution (128 px), wide field.
2. Measurement of the bounding rectangle of non-transparent pixels.
3. Computation of the scale and offset so that this rectangle fills the canvas minus the margin,
   centred, proportions kept.
4. Final render. If the content still touches an edge: recompute, at most two trials, then
   `clipped` failure.

Measuring the pixels rather than the collision box is deliberate: an entity's model often exceeds
its box (wings, tail, horns).

Wave 01: the prototype does the trial at 128 px without supersampling, deduces the scale and
offset from a linear relation (position on the canvas = offset + scale × model position), keeps a
4% margin, and retries with a scale reduced by 5% if the content touches an edge. No control
needed a new trial or failed with `clipped`.

Wave 03 (`agents/common`, `AutoFraming`, D-45): a trial that itself touches the edge is redone at
a scale reduced by half, at most four times, then `clipped`. Content under 32 px in the trial is
re-measured by one or two precision trials; the margin is at least 1 px. A final render that
touches the edge is no longer merely reduced by 5%: its box is measured on the final image, the
side that touches is pushed back, the framing recomputed (at most twice), then tightened once. Real
case: the 1.8 melon and pumpkin stems at stages 0 and 2, where a one-pixel line, invisible in the
trial, appears at the far edge of the quad at several hundred pixels per texel.

For `inventory`, no automatic framing: the frame is that of the inventory slot, as in the game. An
item that overflows its slot in the game overflows in the image; the report notes it. Wave 01:
several icons touch the image edge (glass, door, sword) because their drawing fills the slot; this
is not a cut, and the "Clipping" check does not apply to `inventory`.

## 10. Reproducibility

| Source of variation | Neutralisation |
|---|---|
| Entity animations | Tick and partial time at 0 |
| Animated textures | Frame 0 (except the 1.8 compass: frame 16, D-115) |
| Enchantment glint | `off` or frozen |
| Compass, recovery compass, clock (they follow the player, the world, the time or chance) | A single fixed state: needle at rest, clock at noon (D-115, section 5) |
| End portal and End gateway | Game time 0 in the studio passes (D-44) |
| Christmas chest (24 to 26 December) | Always the ordinary chest during a session (D-44) |
| Game randomness | No simulation in the studio |
| Graphics backend | OpenGL requested when the setting exists (D-16) |
| Driver and graphics card | Comparison tolerance (below) |

Comparison of two images of the same element (`packages/core/src/imaging/imageComparer.ts`,
called by the update plan):

- identical if the `pixelHash` is the same;
- incomparable if the dimensions differ or if one is unreadable;
- otherwise, equivalent if at most 0.1% of the pixels differ by more than 3/255 on a channel;
- otherwise, different.

These thresholds are profile settings (`compare.maxChannelDelta`,
`compare.maxDifferentPixelsPercent`).

**Wave 06 calibration** (2026-11-28, same machine as wave 01, default profile settings: 512 px,
supersampling 4, glint `off`, icons, block views and portraits): two successive full generations of
26.3 (2,930 jobs, 2,913 images rendered in both) and of 1.8 (957 jobs, 947 images rendered in
both). **All pairs have the same `pixelHash`**, maximum difference 0/255. On a single machine,
rendering is therefore exactly reproducible and comparison by pixel fingerprint is enough. The
default thresholds (3/255, 0.1%) are kept as a margin for a change of driver or graphics card,
which is not measured (provisional). Measurement: `.mas-data/wave-06/calibration-26.3.json` and
`calibration-1.8.json` (outside Git).

Wave 01, on a single machine (RTX 3080, NVIDIA driver 621.01): two successive launches, the normal,
minimised, hidden and covered window modes, and in 26.x the OpenGL and Vulkan backends give
identical `pixelHash` values on the 24 renders. 26.4-pre-2 also gives the same images as 26.3.
Nothing is yet measured on another graphics card.

## 11. Quality checks

Done by the agent, then redone by the engine on the received file:

| Check | Fails if |
|---|---|
| Dimensions | Different from the request |
| Content | Entirely transparent image |
| Clipping | Opaque pixels on an edge (except `inventory`) |
| Margin (`outside_margin`) | Entity portrait whose content enters the requested `padding` margin, to within one pixel (`MARGIN_TOLERANCE`) |
| Missing texture | The game's black and magenta checkerboard on more than 5% of the content: 2 × min(magenta pixels, black pixels) / content pixels (a truly magenta texture, without a black half, stays valid) |
| Transparency | All pixels opaque: transparency is lost (a translucent icon that fills its slot stays valid) |
| File | Unreadable PNG or `pixelHash` different from the one announced |

A failed check classes the job as `failed`; the image is kept apart in the session folder for
diagnosis, never integrated.

## 12. Performance targets

| Measure | Target at 512 px, supersampling 4 |
|---|---|
| Inventory render | 15 elements per second or more |
| Entity portrait | 5 per second or more |
| Agent memory | Stable over 5,000 renders (buffers reused) |
| Session start (version already installed) | Under 90 seconds to `ready` |

Measured in waves 03 and 04 (figures in the archived test plan, D-137); `mas bench render` measures them again.

Wave 03, agents 0.3.0, same machine (RTX 3080), `mas bench render`, 512 px, supersampling 4, 16
jobs in flight:

| Measure | 26.3 | 1.8 |
|---|---|---|
| Icon throughput | 16.8/s over 5,000; 18.3/s over 10,000, alone on the machine | 17.9/s over 5,000 |
| Agent time per icon (mean, p95) | 192 to 211 ms, 324 to 341 ms | 198 ms, 333 ms |
| Agent memory (heap used, lowest and highest) | 322 to 1,135 MB over 10,000 icons | 198 to 754 MB over 5,000 |
| Full `inventory,blockstate` generation | 2,365 jobs, render 2 min 17 s, total 2 min 33 s | 798 jobs, render 45 s, total 50 s |

What gives the throughput: 16 jobs in flight, canvas and buffers reused, PNG encoding and
fingerprinting off the render thread, asynchronous GPU readback in 26.x. The time per icon is a
latency, queue included, not a computation cost.

Wave 04, agents 0.4.0, same machine, `mas bench render --kinds entity`, 512 px, supersampling 4,
`default` camera, 16 jobs in flight, each bench alone on the machine:

| Measure | 26.3 | 1.8 |
|---|---|---|
| Portrait throughput | 15.8/s over 5,000 | 13.3/s over 5,000 |
| Agent time per portrait (mean, p95) | 225 ms, 315 ms | 269 ms, 330 ms |
| Agent memory (heap used, lowest and highest) | 339 to 1,047 MB | 179 to 750 MB |
| Full `inventory,blockstate,entity` generation, four cameras | 4,625 jobs, render 4 min 10 to 4 min 18 s, total 4 min 25 to 4 min 33 s | 1,434 jobs, render 1 min 19 to 1 min 37 s, total 1 min 25 to 1 min 43 s |
| Portraits only at shared scale, four cameras | 2,260 jobs, render 1 min 30 s, total 1 min 43 s | 636 jobs, render 30 s, total 37 s |

First orders of magnitude, wave 01 (same machine, version already installed, world already
created):

| Measure | 26.3 | 1.8 |
|---|---|---|
| Launch to title screen | 10.4 to 10.8 s | 3.0 to 3.8 s |
| Launch to studio world ready | 12.9 s (13.7 s at creation) | 4.4 to 5.2 s (5.8 s at creation) |
| 24 renders (12 controls at 512 and 64 px), normal, hidden or covered window | 1.5 s (1.9 to 2.2 s with the direct-alpha comparisons) | 1.5 to 1.6 s (1.9 s with the comparisons) |
| The same, minimised window | 6.9 s (the game slows down) | 1.6 s |
| One render at 512 px, supersampling 4 (double pass, reduction, PNG, fingerprint) | icon 87 ms, portrait 101 ms | icon 102 ms, portrait 97 ms |
| One render at 64 px | icon 13 ms, portrait 31 ms | icon 11 ms, portrait 29 ms |
| Largest canvas tried, readback included | 8,192 px: 107 ms | 8,192 px: 100 ms (16,384 px: 436 ms) |

An 8,192 px canvas covers the maximum allowed (2,048 px × supersampling 4); the card reports a
maximum texture of 32,768 px.

## 13. What the agents do

### Wave 03 (agents 0.3.0)

Agents `fabric-26` 0.3.0 and `legacy-1.8` 0.3.0, on the common loop of `agents/common` (job
scheduler, framing, pass composition, checkerboard, variant keys, assembly catalogue).

| | `fabric-26` (26.3, 26.4-pre-2) | `legacy-1.8` (1.8) |
|---|---|---|
| Enumeration | The game's creative tabs in their order, then the registry items absent from creative; block-view targets: blocks without an item and assemblies | `getSubItems` lists of the creative tabs, one entry per metadata (`legacy.numericId`, `meta`, `unlocalizedName`), then the registry; same block-view targets |
| Icons | Interface item render path (stack render state), interface lighting, glint `off` or `frozen` | Interface `RenderItem`, interface lighting |
| Block views | Block model and block entity in the studio passes, assemblies placed together | Rendering of 1.8 blocks and block entities; signs and banners drawn with their post or pole, world time at 0 (`BannerRendererMixin`) |
| Canvas and readback | The game's GPU abstraction, asynchronous copy (`GpuCanvas`), two calls specific to 26.4 isolated (`mc263`, `mc264`) | OpenGL off-screen buffer, `glReadPixels` (`OffscreenCanvas`) |
| Frozen world (D-44, D-115) | Animated textures, needles at rest (`NeedleRestMixin`), game time 0, ordinary chest, no slowdown of an inactive window | Animated textures at their first frame (`TextureAtlasMixin`), except the compass, at frame 16 (`CompassSpriteMixin`); glint `frozen` at instant 0 (`ItemRendererMixin`), ordinary chest, world time 0 for banners |

Special cases met:

| Case | 26.3 | 1.8 |
|---|---|---|
| Fluids (water, lava, bubble column) | `unsupported`: only the world's fluid engine draws them | `unsupported` (water, lava and their flowing forms) |
| End portal | Rendered, game time 0 | `unsupported`: its background depends on the camera and the world clock |
| Air, moving piston | `empty_render`, no visual | `empty_render`, no visual (`piston_extension` is drawn only by the moving piston's entity) |
| Item without a model in the version | None | `farmland` and `lit_furnace` as icons: the game itself shows the checkerboard, refused as `missing_texture` and listed |
| Lit and unlit pairs | `lit` property | Pairs of blocks (`redstone_lamp` and `lit_redstone_lamp`…), `unlit_redstone_torch` |
| What only the block entity draws from the world | Sign text, cage creature, beacon beam, lectern book, campfire objects: not rendered | Same |
| Dark cross plants in block view | Conforming to the game | Conforming to the game, which lights their north face at 0.435 |
| Sugar cane in block view | No block view: the block has its item | The `reeds` block is placed by a separate item, hence a block view, tinted with the game's default grass colour (`#7CBD6B`), as outside any biome |
| Icons that touch their slot | `touches_border` warning (normal for an icon) | Same |

### Wave 04 (agents 0.4.0): entity portraits

Same agents, extended to entities. The catalogue, the building of entries, the cameras and the
framing of portraits are common (`agents/common`: `catalog/EntityEntries`, `studio/Camera`,
`framing/AutoFraming`); each adapter creates the entity and draws it.

| | `fabric-26` (26.3) | `legacy-1.8` (1.8) |
|---|---|---|
| Enumeration | All the types of the entity registry except the player, group taken from the game's spawn category (D-54), `spawnable` if the game has a spawn egg (D-47) | Types of the game's entity list (`Entities.getKeys()`), plus lightning; identifier `minecraft:` + the registered name in lowercase (D-48) |
| Creation | `EntityType#create` with a command-type spawn request, in the studio world, fixed negative identifier | `Entities.createSilently` in the studio world; lightning and Ender pearl through their constructor |
| Variant data (D-53) | SNBT fragments of `data.nbt` deep-merged into what the entity saves (`saveWithoutId`), then reloaded (`ValueOutput` / `ValueInput`), like the `/data merge entity` command. A problem on loading, a fragment not saved back, or a baby that is not one: `unsupported` failure, never a variant silently dropped | Same chain through the game's NBT writing and reading (`writeNbtWithoutId`, `SnbtParser`, `readNbt`) |
| Render path | That of the inventory screen for an entity (interface entity render, render state without shadow, outline, label or fire, `ENTITY_IN_UI` lighting) | That of the inventory screen's player (`renderEntity`), interface entity lighting |
| Pose | Yaw 180 (facing the viewer), head and body aligned, pitch 0, entity scale brought back to 1; age 0 | Yaw = −camera yaw, no walking, no hurt, no fire, no name |
| Camera | `Camera` yaw and pitch applied to the model; the orientation given to sprites (fireballs, thrown objects, orbs) is the inverse of the view | Same, sprite camera pitch set so that they face the viewer |

For both agents:

- The entity is **created but never added to the world nor simulated**: no AI, no gravity, no tick.
  The studio world stays empty.
- It is **removed after rendering** (`discard`), including when its creation fails halfway.
- Rendering goes through the same job scheduler as icons (black and white passes, supersampling,
  checkerboard); what changes is the portrait framing and the fixed scale.
- An entity that cannot be created, or that the game draws nothing for, answers with an explained
  failure (`unknown_target`, `unsupported`, `empty_render`); no fallback image (I-1).

### Wave 05 (agents 0.5.0): 26.2 and 1.21.11

`fabric-26` now renders 26.2 and 26.3 (one jar per version); the new family
`fabric-1.21.5-1.21.11` renders 1.21.11. The three types follow the same chain as the 0.4.0
agents; only the game calls change. Differences of substance: `docs/VERSION_COMPATIBILITY.md`,
section 5.5.

| | `fabric-26` 26.3 | `fabric-26` 26.2 | `fabric-1.21.5-1.21.11` (1.21.11) |
|---|---|---|---|
| Icons | Interface item path (`ItemModelResolver`, stack render state) | Same | `ItemModelResolver.updateForTopItem` in `GUI` context, then `ItemStackRenderState.submit`; lighting `ITEMS_FLAT`, `ITEMS_3D` or `ENTITY_IN_UI` |
| Block views | `BlockModelResolver` and `BlockModelRenderState`, block entities | Same | No `BlockModelResolver`: block model (`submitBlockModel`, tint from `blockColors`) and block entity (`BlockEntityRenderDispatcher.submit`), like the level |
| Entities | Interface entity render | Same | `EntityRenderDispatcher.submit` with a `CameraRenderState`; entity created by `EntityType.create` and `EntitySpawnReason.COMMAND` |
| Off-screen drawing | Render pass opened by the caller (`prepareFrame`, `renderAllFeatures(pass, frame)`) | Targets set as `RenderSystem` replacement outputs during `renderAllFeatures(storage)`, restored in `finally` | Global targets `RenderSystem.outputColorTextureOverride` and `outputDepthTextureOverride`, then `renderAllFeatures()` and `endBatch()` |
| Depth | Cleared to 0.0 | Same clear as 26.3 (only the drawing of "features" differs) | Cleared to **1.0** |
| Pixel readback | `copyTextureToBuffer` to a buffer, read on the render thread | Same, with a `Runnable` | `copyTextureToBuffer(…, callback, 0)` then `mapBuffer`, read on the render thread |

Steps common to 26.2 and 26.3: targets (RGBA8 colour, D32 depth), clear, orthographic projection,
global uniforms (time 0), interface lighting, scene submission, drawing of "features", copy to a
buffer.

Cases specific to 1.21.11:

- **Block entities as items set aside.** `SubmitNodeCollector.submitBlock` with
  `SpecialBlockModelRenderer.renderByBlock` draws block entities as items: a single chest for the
  double chest, half a bed, a standing sign for the wall sign. The agent therefore follows what
  the level does, block by block.
- **Bed**: `BedRenderer` (head and foot), texture `entity/bed/red`. Banner and shield: textures
  `entity/banner_base` and `entity/shield_base_nopattern`.
- **Banner**: `BannerRenderState.phase` forced to 0, because the waving depends on position and
  game time. Fixed position in the void, above the platform (0, 192, 0), full lighting.
- **Frozen glint**: the game computes the glint at draw time from `Util.getMillis()` and
  `glintSpeed`. The agent sets `options.glintSpeed()` to 0.0 during drawing, then restores it.
- **Identical-variant groups.** 19 groups, including the 17 of 26.3 plus `rabbit#evil`, identical
  to `rabbit#white` from the side and the back: `entity/rabbit/caerbannog.png` differs from
  `white.png` by only 16 texels (eyes and front face of the head and ears). This is normal, not a
  rendering defect.
- **`special` and `modelKind` hints**: the game runs with *intermediary* names, a class-to-Mojang
  name table (`GameFacts.MOJANG_NAMES`) gives readable names; a missing class comes out as
  `unmapped_<name>` (D-59).
- **Entity without `scoreText`**: the 1.21.11 entity render state does not have this field, present
  in 26.3.
- Fluids (`water`, `lava`, `bubble_column`): `unsupported`, as in 26.3; `air`, `cave_air`,
  `void_air`, `moving_piston` and 9 entity types: `empty_render`.

#### Families 1.20.1 and 1.12.2

| | `fabric-1.19.3-1.20.4` (1.20.1) | `legacy-1.9-1.12` (1.12.2) |
|---|---|---|
| Icons | `ItemRenderer.getModel` then `render` in `GUI` context; flat or 3D lighting according to `usesBlockLight`; glint `off` by Mixin on `ItemStack.hasFoil()`, `frozen` by `glintSpeed` at 0 | `ItemRenderer.renderGuiItem(null, stack, 0, 0)`, which resolves model overrides; tint by `ItemColors`; glint at frozen time by `ItemRendererMixin` |
| Block views | `BlockRenderDispatcher.renderSingleBlock`; block entity by `BlockEntityRenderDispatcher.renderItem` (Christmas chest cut by Mixin) | `BlockModelRenderer.render` in the studio world; `ENTITYBLOCK_ANIMATED` blocks through their block entity (bed head and foot, large chest) |
| Entities | `EntityRenderDispatcher.render` in `runAsFancy`, lighting `setupForEntityInInventory`, shadow and boxes cut | `EntityRenderDispatcher.render(entity, 0, 0, 0, 0, 0, false)`; absence of a render is tested by `getRenderer` |
| Off-screen drawing | `TextureTarget` (colour and depth), orthographic projection, main target restored after each pass | OpenGL off-screen buffer (`OffscreenCanvas`, like 1.8) |
| Pixel readback | `glReadPixels` RGBA, `GL_PACK_ALIGNMENT` 1, rows flipped | Reading the `OffscreenCanvas` buffer (code shared with 1.8) |

Cases specific to 1.20.1:

- No GPU abstraction: like `legacy-1.8`, the canvas is an OpenGL buffer, with a ceiling of
  8,192 px (`maxSupportedTextureSize`).
- Variants through the NBT of the time; the phantom's `Size` is written with a capital; guardian:
  access by Mixin to `clientSideTailAnimation`; lightning: `seed` at 0; crystal: `time` at 0.
- `leash_knot`: `setDirection` does nothing, the agent leaves it as is.
- End portal: top face only, like the game of this version.
- Bat: old model, flying (a `Bat` created on the client side is not at rest).

Cases specific to 1.12.2:

- Compass and clock: no more animated atlas, but model overrides (`angle`, `time`); with a null
  entity, the value is 0, so the drawing is reproducible: `compass_16` and `clock_00`, the same
  state as all families (D-115).
- Bed: block with a block entity, red colour by default; shulker box: block colour.
- `falling_block`: the agent reads an empty compound before placement, the block becomes sand.
- `special: "overrides"` and `tinted` are set only if the item has real overrides or a colour.
- `end_portal`, `end_gateway` and fluids: `unsupported`.

#### Family 1.16.5

`fabric-1.15-1.16` renders 1.16.5 (Java 8, LWJGL 3, Mojang official names). It is the oldest Fabric
family: the game already has `MultiBufferSource`, `PoseStack` and `RenderType` (absent in 1.8), but
no core shaders, and it still drives OpenGL's matrices in fixed function.

| | `fabric-1.15-1.16` (1.16.5) |
|---|---|
| Icons | Path of `ItemRenderer.renderGuiItem`: model from `getModel(stack, null, null)` (the compass and clock show their rest image), `GUI` context, `ItemRenderer.render`; lighting `setupForFlatItems` or `setupFor3DItems` according to `usesBlockLight`, full light, no overlay |
| Block views | `BlockRenderDispatcher.renderSingleBlock` (the game chooses the render type); block with a block entity: `EntityBlock.newBlockEntity`, placed above the build height, `load` of its `getUpdateTag()`, then `BlockEntityRenderDispatcher.instance.renderItem` |
| Entities | `EntityType.create`, pose through `saveWithoutId`, merge of the SNBT (`TagParser`) and `load`, checked by `NbtUtils.compareNbt`; drawing by `EntityRenderDispatcher` (`overrideCameraOrientation`, shadow cut, full light), like `InventoryScreen.renderEntityInInventory` |
| Off-screen drawing | RGBA8 colour and depth target (`RenderTarget`), projection and view through `RenderSystem.matrixMode`, `ortho`, `translatef`, `scalef` |
| Pixel readback | Synchronous `glReadPixels`, rows flipped |
| Studio world | `Minecraft.createLevel` with `WorldGenSettings` (flat generator of biome `the_void`); frozen by `gamerule randomTickSpeed 0`, `time set`, `weather clear` |

Cases specific to 1.16.5:

- **Level light**: `PaintingRenderer` and `FallingBlockRenderer` read `LevelRenderer.getLightColor`,
  which is null below the empty world's platform (paintings came out almost black).
  `LevelLightMixin` returns full light while the studio draws.
- **Neutral mobs**: bee, iron golem, polar bear, wolf, Enderman and zombified piglin convert their
  level to a `ServerLevel` to read their anger data; on the client level, no data loads there (the 4
  babies failed). Six `*AngerMixin` mixins give them the integrated server's level, for a
  `ClientLevel` and an active agent only (D-63).
- **Bat**: the constructor calls `setResting(true)` unconditionally; it hangs, wings folded,
  unlike 1.20.1.
- **Entity lighting**: no `setupForEntityInInventory`; the agent keeps the inventory lighting
  (`setupFor3DItems`).
- **End portal**: top face only (the version's `TheEndPortalRenderer`), seen from close
  (`EndPortalDistanceMixin`). The glint, portal, banner and sprite-animation clocks are frozen.
- **Fishing bobber (`fishing_bobber`)**: `EntityType` declares it with `createNothing`, `create`
  returns `null`: explicit `unsupported` failure, counted in the rate (D-61).
- Fluids (`water`, `lava`, `bubble_column`): `unsupported`; `air`, `cave_air`, `void_air`,
  `moving_piston`, `area_effect_cloud`, `evoker_fangs` and `item`: `empty_render`, no visual.
- Variants through the NBT of the time, the pre-components era (like 1.20.1); the variants' SNBT is
  written sorted, for a stable key.
- **Neighbouring versions**: 1.15.x has neither `WorldGenSettings` nor `RegistryAccess` (since
  1.16.2): the studio world will be created differently there. Only 1.16.5 is proven.

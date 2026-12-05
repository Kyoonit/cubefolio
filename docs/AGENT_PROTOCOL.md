# Capture agent protocol (MAP)

Contract between the engine (`packages/core/src/session`) and the capture agent loaded in the
Minecraft client (`agents/`). Version described here: **1**. The schemas are authoritative:
`packages/contracts` (TypeScript, zod, JSON schemas generated in `packages/contracts/schemas/`) and the
package `io.github.kyoonit.mas.protocol` of `agents/common` (Java). Until D-137 the two were tested against each
other with the same example files (archived with the tests); they now follow this document by review.

Status: designed in November 2026, proved in wave 01 (minimal version). Wave 02 implements the
handshake and the life cycle on both sides (section 6.1). Wave 03 freezes the protocol:
enumeration (section 4) and rendering (section 5), `enumerate`, `inventory`, `render`, `rendered`,
`failed` and `cancel`. Wave 04 (entity portraits) adds optional fields, without changing the
version: `enumerate.entityVariants`, `render.camera` (new presets), `render.scale`,
the `@` character in `out`, and the entity entry of the inventory (sections 4.1, 4.3, 5.1 to 5.4).

## 1. Transport

| Point | Rule |
|---|---|
| Connection | The engine listens on `127.0.0.1`, on a port chosen by the system. **The agent connects to the engine**, never the other way round. |
| Start-up | The engine launches the client with `-Dmas.port=<port> -Dmas.token=<token> -Dmas.session=<id> -Dmas.out=<session folder>`. Without `mas.port` or `mas.token`, the agent stays inert: no connection, no world (the `fabric-26` adapter writes the single line `[mas] agent inactive: no session properties`). If one is missing or invalid (port outside 1 to 65,535), `AgentConfig` writes a line on the error output and the agent stays inert. |
| Authentication | First message from the agent: `hello` with the token (32 random bytes in base64url, new for each session). The engine compares in constant time (`timingSafeEqual` on the SHA-256 of the two tokens). Wrong token: fatal `error` `invalid_token`, then this connection is closed and the engine keeps waiting for the agent (D-118). |
| One connection | A single connection is kept per session. A connection that is not the agent (wrong token, first message other than `hello`, first line refused, nothing within 10 s) is closed, and the engine keeps waiting for the agent until `helloMs`; beyond 8 pending connections, the following ones are closed immediately (SEC-04, D-118). Once the `hello` is accepted, the engine stops listening. |
| Encoding | UTF-8, one JSON object per line (`\n`), 1 MiB (1,048,576 bytes) maximum per line. |
| Images | Never in messages. The agent writes the PNG in the session folder and returns its relative path. |
| Heartbeat | The agent sends `heartbeat` every 2 seconds from the `welcome`, even during a long render (`mas-heartbeat` thread, independent of the game thread). The engine watches for silence as soon as the `hello` is accepted: 20 seconds without any message, the client is considered frozen (`agent_frozen`). |
| Order | Jobs are executed in the order received, one at a time, on the game's render thread (queue of at most 16, section 5.6). |

## 2. Envelope

Each message has the form:

```json
{ "v": 1, "type": "render", "id": "m-000123", "re": null, "body": { } }
```

| Field | Meaning |
|---|---|
| `v` | Protocol version. |
| `type` | Name of the message. |
| `id` | Unique identifier of the message, chosen by the sender. |
| `re` | Identifier of the message this one answers, otherwise `null`. |
| `body` | Content, depending on `type`. |

An unknown field is ignored. An unknown `type` receives an `error` with code `unknown_type`.

### 2.1 Reading a line

The engine (`decodeMessage`, `packages/contracts`) and the agent (`MessageCodec`, `agents/common`)
read each line with the same rules and give the same verdict, as the shared examples prove. The checks
are made in this order; the first one that fails gives the refusal code:

| Order | Code | The line is refused when |
|---|---|---|
| 1 | `malformed` | it exceeds 1,048,576 UTF-8 bytes (line feed excluded); it is not strict JSON (RFC 8259, as `JSON.parse` reads it: no comment, no trailing comma, no byte order mark, no raw control character in a string, no `NaN`, no upper-case literal); it nests more than 64 levels of objects and arrays (the top-level object counts as 1); it is not a JSON object |
| 2 | `invalid_envelope` | `v` (integer ≥ 1), `type` (non-empty string), `id` (1 to 128 UTF-16 units), `re` (same rule, or `null`) or `body` (object) is missing or has the wrong type |
| 3 | `unsupported_version` | `v` is not a handled version (today: `1`) |
| 4 | `unknown_type` | `type` is not a message known on this side |
| 5 | `invalid_body` | `body` does not respect the schema of its type (section 3.4) |

Common rules:

- Numbers are read as in JavaScript (double-precision floating-point numbers): `1e0`
  equals the integer 1; an integer must stay within ±(2^53 − 1), and `1e400` is not an integer.
- A repeated key in an object: the last value wins.
- Unknown fields are ignored at every level.
- When the `id` of the refused message is readable, it accompanies the refusal: the `error` sent
  back can answer it through `re`.
- Writing checks the message before sending it: an invalid or too long message is never
  emitted (error on the sender's side).

## 3. Messages

### 3.1 From the agent to the engine

| Type | When | Main content |
|---|---|---|
| `hello` | On connection | `token`, `protocol` (handled versions), `agent` (`family`, `version`, `renderRevision`), `game` (`version`, `loader`, `javaVersion`), `gpu` (`backend`, `vendor`, `renderer`), `capabilities` |
| `ready` | When the studio world is ready | `registries` (number of items, blocks, entities), available `languages`, `studio` (world opened or created) |
| `inventory` | Answer to `enumerate`, in several chunks (`re` = the `enumerate`) | `entries[]`, `chunk`, `lastChunk` |
| `rendered` | A successful job | `job`, `file`, `width`, `height`, `contentBox`, `pixelHash`, `scale`, `durationMs`, `warnings[]` |
| `failed` | A failed job | `job`, `code`, `message`, `detail` |
| `heartbeat` | Every 2 s | `state`, current `job`, `memoryMb` |
| `log` | Message useful for diagnosis | `level`, `message` |
| `bye` | Before quitting | `reason` |

`capabilities`: `inventory`, `blockstate`, `entity`, `variants`, `hiddenWindow`,
`directAlpha`, `maxCanvas` (largest possible render target, in pixels).

`renderRevision` is an integer that the adapter increases each time a change in its code
modifies the images produced. It enters the source fingerprint (D-11): increasing it forces the
re-check of the elements concerned.

### 3.2 From the engine to the agent

| Type | Effect | Main content |
|---|---|---|
| `welcome` | Accepts the session | chosen `protocol`, `session`, `settings` (language, frozen time) |
| `enumerate` | Asks for the list of elements | `kinds[]` among `item`, `block`, `entity`; `includeVariants` (section 4.1) |
| `render` | Asks for a render | `job`, `target`, `canvas`, `camera`, `lighting`, `glint`, `tick`, `staging`, `alpha`, `out` (section 5.1) |
| `cancel` | Abandons the jobs not yet started | `all`, `jobs[]` (section 5.7) |
| `shutdown` | Asks for a clean shutdown of the client | `reason` |

### 3.3 In both directions

`error`: `code`, `message`, `fatal` (boolean). A fatal error closes the session.

### 3.4 Messages already defined in the schemas

Six messages have had their schema, in TypeScript and in Java, since wave 00; `ready` and `log`
since wave 02; `enumerate`, `inventory`, `render`, `rendered`, `failed` and `cancel` since
wave 03 (sections 4 and 5). Exact content of `body`:

| Type | `body` |
|---|---|
| `hello` | `token` (non-empty); `protocol` (non-empty list of integers ≥ 1); `agent`: `family`, `version` (non-empty), `renderRevision` (integer ≥ 0); `game`: `version`, `loader`, `javaVersion` (non-empty); `gpu`: `backend` (`opengl` or `vulkan`), `vendor`, `renderer` (strings); `capabilities`: `inventory`, `blockstate`, `entity`, `variants`, `hiddenWindow`, `directAlpha` (booleans), `maxCanvas` (integer ≥ 1) |
| `welcome` | `protocol` (integer ≥ 1); `session` (non-empty); `settings`: `language` (non-empty), `frozenTime` (integer from 0 to 23,999, in ticks) |
| `ready` | `registries`: `items`, `blocks`, `entities` (integers ≥ 0); `languages` (non-empty list of non-empty strings, codes as the game writes them: `en_us`, or `en_US` before 1.11); `studio`: `world` (name of the world folder, non-empty), `created` (boolean: true if the session has just created it) |
| `log` | `level` (`debug`, `info`, `warn` or `error`: `AGENT_LOG_LEVELS`); `message` (non-empty) |
| `heartbeat` | `state` (`loading`, `idle`, `enumerating`, `rendering` or `stopping`); `job` (non-empty, or `null`); `memoryMb` (integer ≥ 0) |
| `error` | `code` (`[a-z][a-z0-9_]*`); `message` (non-empty); `fatal` (boolean) |
| `shutdown` | `reason` (non-empty) |
| `bye` | `reason` (non-empty) |
| `enumerate` | `kinds` (non-empty list among `item`, `block`, `entity`); `includeVariants` (boolean) |
| `inventory` | `entries` (at most 500, section 4.3); `chunk` (integer ≥ 0); `lastChunk` (boolean) |
| `render` | `job`; `target` (`render`, `id`, `variant`, `data`); `canvas` (`size` 16 to 2048, `supersample` 1, 2 or 4, `padding` 0 to 512, that is `MAX_CANVAS_SIZE / 4`, unrelated to `size`); `camera` (`default`, `front`, `side`, `back`), `lighting` (`default`); `glint` (`off`, `frozen`); `tick` (0); `staging` (`null`); `scale` (optional, `{ pixelsPerBlock }`); `alpha` (`matte`, `direct`); `out` (`.png` path in the session folder) |
| `rendered` | `job`; `file`; `width`, `height` (≥ 1); `contentBox`; `pixelHash` (`sha256:` + 64 hexadecimal digits); `scale.pixelsPerBlock` (> 0); `durationMs`; `warnings` |
| `failed` | `job`; `code` (closed list, section 5.4); `message` (non-empty); `detail` (string or `null`) |
| `cancel` | `all` (boolean); `jobs` (list of job identifiers) |

## 4. Enumeration

The engine sends `enumerate` once the session is ready (after `ready`); the agent answers with one or
more `inventory` messages, whose `re` is the `id` of the `enumerate`.

### 4.1 `enumerate` (engine → agent)

```json
{ "v": 1, "type": "enumerate", "id": "m-000002", "re": null,
  "body": { "kinds": ["item", "block"], "includeVariants": true } }
```

| Field | Meaning |
|---|---|
| `kinds` | Non-empty list among `item`, `block`, `entity`. |
| `includeVariants` | True: one entry per variant (potions, metadata, assemblies). False: a single entry per identifier. |
| `entityVariants` | Optional (wave 04), read only when `kinds` contains `entity`. See below. Absent or `null`: the default values. |

**`entityVariants`**: an object whose three fields are mandatory when the object is present.

| Field | Values | Default | Meaning |
|---|---|---|---|
| `includeBabies` | boolean | `false` | True: each entity that has young (`baby` fragment of the catalogue) also has a baby entry. |
| `tropicalFish` | `named`, `all`, `none` | `named` | Tropical fish: the named varieties, all combinations, or no variant. |
| `villagerLevels` | boolean | `false` | True: the "level" dimension of villagers is added to the variants. |

Entity entries are built by `agents/common` (`catalog.EntityEntries`) from the family's
catalogue (D-50, D-53). Archived shared examples (`enumerate.json`):
(`entities only`, `entities with optional variants`, `entityVariants null: the defaults`,
`unknown tropical fish mode`, `entityVariants without includeBabies`).

### 4.2 `inventory` (agent → engine)

```json
{ "v": 1, "type": "inventory", "id": "a-000010", "re": "m-000002",
  "body": { "entries": [ { "…": "see 4.3" } ], "chunk": 0, "lastChunk": false } }
```

| Field | Meaning |
|---|---|
| `entries` | At most 500 entries (`INVENTORY_CHUNK_MAX_ENTRIES`). |
| `chunk` | Number of the chunk: 0, 1, 2… in sending order. |
| `lastChunk` | True for the last chunk. |

**Chunking.** The agent first merges duplicates, computes the variant keys, then sends
chunks of at most 500 entries **and** whose line stays under `MAX_LINE_BYTES − 64 KiB` (that is
983,040 bytes): a chunk stops before the byte limit even if it has fewer than 500 entries.
The chunks carry `chunk` 0, 1, 2… and all the same `re`; the last one has `lastChunk: true`. If there is
nothing to enumerate, the agent sends **a single** empty `inventory` (`entries: []`, `chunk: 0`,
`lastChunk: true`).

The engine follows the enumeration with the heartbeat: `heartbeat.state` is `enumerating` as long as
the agent is working.

### 4.3 An entry

```json
{
  "kind": "item",
  "id": "minecraft:potion",
  "variant": "swiftness",
  "variantProps": { "potion": "minecraft:swiftness" },
  "isBlock": false,
  "names": { "en_us": "Potion of Swiftness" },
  "creative": { "in": true, "tabs": ["minecraft:food_and_drinks"], "order": 1187 },
  "maxStackSize": 1,
  "traits": [],
  "legacy": null,
  "codeDriven": true,
  "renderHints": { "model": "minecraft:item/potion" },
  "data": { "components": "…" },
  "entity": null
}
```

| Field | Meaning |
|---|---|
| `kind` | `item`, `block` (block state or assembly, for a block view), `entity`. |
| `id` | Game identifier, `namespace:path` (`[a-z0-9_.-]+:[a-z0-9_./-]+`). |
| `variant` | Variant key (`[a-z0-9_.-]`, at most 64 characters) or `null`. Computed by the agent (`catalog.VariantKeys`), never by the engine; unique per (`kind`, `id`). |
| `variantProps` | What distinguishes this variant from the other entries of the same `id`: strings, numbers or booleans (`{}` if nothing). A single property when possible (`{ "potion": "minecraft:swiftness" }`); before 1.13: `{ "meta": 14 }`. |
| `isBlock` | For an item: true if it is a block item. |
| `names` | Name displayed by the game; `en_us` always present, other languages if requested. Explicit fallback if the game has no name: the translation key, with a warning `log`. |
| `creative` | `in`: presence in the creative inventory; `tabs`: tabs as the game names them; `order`: rank in the complete creative list, or `null` outside creative. |
| `maxStackSize` | Stack size given by the game; 0 for a block or an entity. |
| `traits` | Properties useful for classification (`docs/ASSET_FORMAT.md`, A.3), computed by the adapter: `plant`, `damageable`, `wearable`, `operator`. Empty list if none. |
| `legacy` | Before 1.13: `{ "numericId": 35, "meta": 14, "unlocalizedName": "tile.cloth.red" }`; otherwise `null`. |
| `codeDriven` | True if the appearance depends on the game's code (D-11). When in doubt: true. |
| `renderHints` | Hints for the dependency analysis on the engine side (values: string, number, boolean or `null`). Read by the engine: `model` (the model of a 1.8 to 1.12.2 entry); `texture` (before 1.8: the sprite an icon or block view draws, looked up in `textures/blocks/` and `textures/items/`, D-182; before 1.5 the atlas cell, `/terrain.png#<index>` or `/gui/items.png#<index>` in 1.3 and 1.4, `terrain.png#<index>` or `items.png#<index>` in 1.0 to 1.2.5, for information only, the graph then depending on both atlases; from 1.8 the particle texture, checked against the model found); the code-driven reasons (`special`, `modelKind`, `tinted`, `glint`, `animated`, `overrides`; before 1.5, `animated: true` marks an icon or block view that shows an atlas cell the game redraws by code at every tick, from its own list of those textures: water, lava and their flowing forms, fire, the portal, the compass, the clock; D-198); `opaqueSprite: true` (inventory entries only, strictly `true`: the icon the game draws is fully opaque given its sprite and the GUI state of its slots, so the engine does not apply `no_transparency` to it; any other value, or any other render, is checked as always, D-189). Given for information only: `enabled` (the Fabric agents from 1.19.3: `false` for an item behind a feature flag the studio world does not enable; the item is still listed and rendered from its files). |
| `data` | Opaque object, returned as is in `render.target.data`. The engine never builds it. For an entity: `{ "type": <identifier>, "nbt": [<SNBT fragments>], "baby": <boolean> }` (below). |
| `entity` | `null` for items and blocks; for an entity: `{ "group": …, "spawnable": … }`, `group` among `animal`, `aquatic`, `monster`, `villager`, `golem`, `vehicle`, `projectile`, `decoration`, `boss`, `other` (meaning of the groups: `docs/ASSET_FORMAT.md`, A.3). `spawnable`: the game has a spawn egg for this type (D-47). |

**Entity entries (wave 04).** One entry per type and per variant:

- `kind: "entity"`, `isBlock: false`, outside creative (`creative.in: false`, `order: null`),
  `maxStackSize: 0`, `traits: []`, `legacy: null`, `renderHints: {}`, `codeDriven: true`.
- `entity`: group and `spawnable`. The group comes from the catalogue table, otherwise from the game's
  category, otherwise `other` with a warning (D-50).
- `variant`: value keys joined by `.` in the order of the dimensions, plus `.baby` (or `baby`
  alone) for a baby; `null` for the adult of a type with no dimension. `variantProps`: name of the
  dimension → value key, plus `age: "baby"` for a baby.
- `data`: `{ "type": "minecraft:sheep", "nbt": ["{Color:14b}"], "baby": false }`. The engine
  returns it as is in `render.target.data`; the adapter applies the fragments (D-53).
- In 1.8, the identifier is the registered name in lower case (D-48).

Archived shared example (`inventory.json`): `entity entry`.

**What the enumeration returns.**

- `kinds: ["item"]`: each creative stack in the game's order (tabs and rank), then each
  registry item absent from creative (`creative.in: false`, `order: null`). Before 1.13, one entry
  per creative metadata value, with `legacy`.
- `kinds: ["block"]`: the default state of each block **without an item** (`variant: null`,
  `data.state`), and the **assemblies** of the catalogue (a block of several parts: door, bed,
  double plant, double chest, extended piston, crop, lightable block), one entry per variant.
  A block covered by an assembly does not also have a "default state" entry. `data` of an
  assembly: `{ "assembly": "<name>", "variant": "<key or null>", … }`.
- `creative.order`: rank in the game's complete creative list. Duplicates (same stack in
  several tabs) are merged: same `kind`, `id` and `data`, tabs combined in order of
  appearance, minimal `order`, `in` true if one of the entries is.

**Errors.** Before `ready`, an `enumerate` receives a non-fatal `error` `not_ready`. If the adapter
cannot enumerate (render bridge absent), non-fatal `error` `unsupported`. If the enumeration
fails along the way, non-fatal `error` `enumeration_failed` with `re`: no partial `inventory`
is to be kept, the engine treats the enumeration as failed.

## 5. The render job

### 5.1 `render` (engine → agent)

```json
{
  "v": 1, "type": "render", "id": "m-000123", "re": null,
  "body": {
    "job": "j-000045",
    "target": {
      "render": "inventory",
      "id": "minecraft:potion",
      "variant": "swiftness",
      "data": { "components": "{\"minecraft:potion_contents\":{\"potion\":\"minecraft:swiftness\"}}" }
    },
    "canvas": { "size": 512, "supersample": 4, "padding": 0 },
    "camera": "default",
    "lighting": "default",
    "glint": "off",
    "tick": 0,
    "staging": null,
    "alpha": "matte",
    "out": "images/inventory/potion__swiftness.png"
  }
}
```

| Field | Meaning and bounds |
|---|---|
| `job` | Job identifier: `[A-Za-z0-9_.-]`, at most 64 characters (`j-000045`). |
| `target.render` | `inventory` (inventory icon), `blockstate` (block view), `entity` (portrait). |
| `target.id` | Full game identifier. |
| `target.variant` | Variant key, or `null`. |
| `target.data` | Object returned as is from the enumeration (components, NBT, metadata, state properties, assembly). |
| `canvas.size` | Side of the final image, from 16 to 2048 pixels. |
| `canvas.supersample` | 1, 2 or 4. The render target is `size × supersample`; beyond `capabilities.maxCanvas`, see `canvas_too_large`. |
| `canvas.padding` | Margin in final pixels around the content (block views and entities), from 0 to 512 (the schema does not compare it to `size`). No effect on `inventory`. |
| `camera` | Preset: `default`, `front`, `side` or `back` (D-49, `RENDERING_GUIDE.md`, section 8). A camera other than `default` is allowed only for `target.render: "entity"`: otherwise `failed` `invalid_job`. |
| `lighting` | Named preset; only `default` exists in version 1. |
| `glint` | Enchantment glint of enchanted objects: `off` (none) or `frozen` (glint frozen at a fixed instant). |
| `tick` | Frozen instant of the animation. **Reserved: always 0** in version 1, D-38 (any other value: `invalid_body`). |
| `staging` | **Reserved: always `null`** in version 1, D-38 (equipment, saddle, held object, pose). |
| `alpha` | `matte` (double render, reference) or `direct` (if the `directAlpha` capability is validated). |
| `out` | Path of the PNG, relative to the session folder (section 5.2). |
| `scale` | Optional (wave 04), `blockstate` and `entity`: `{ "pixelsPerBlock": <number > 0> }`, fixed scale in final pixels per block (common scale of entities, D-46). Absent or `null`: the content is framed to fill the image. |

Archived shared examples (`render.json`): `entity portrait from the front at a
shared scale`, `side and back cameras`, `scale null: fitted`, `scale zero`, `unknown camera`.

### 5.2 Where the agent writes

`out` is a path of the form `images/<render>/<name>[__<variant>][@<camera>].png`: segments in
lower case (`[a-z0-9_-]` then `[a-z0-9_.@-]`), separated by `/`, none starting with a dot or
with `@` (so neither `.` nor `..`), ending in `.png`, at most 512 characters. `@<camera>` appears
only for a camera other than `default` (`zombie@front.png`). The name comes from `assetFileName`
(`packages/contracts/src/assetNaming.ts`, `docs/ASSET_FORMAT.md`, A.2).

The agent resolves `out` in the session folder (`-Dmas.out`). Any path that leaves it, after
resolution, gives `failed` `invalid_job` and **no file**. It writes the PNG to a
temporary file in the same folder, then **renames** it to its final name: never a partial PNG under the
final name, even if the game crashes in the middle of the write.

### 5.3 `rendered` (agent → engine)

```json
{
  "v": 1, "type": "rendered", "id": "a-000311", "re": "m-000123",
  "body": {
    "job": "j-000045", "file": "images/inventory/potion__swiftness.png",
    "width": 512, "height": 512,
    "contentBox": { "x": 96, "y": 32, "w": 320, "h": 448 },
    "pixelHash": "sha256:…",
    "scale": { "pixelsPerBlock": 320.0 },
    "durationMs": 41,
    "warnings": []
  }
}
```

| Field | Meaning |
|---|---|
| `job` | The finished job. |
| `file` | Path written, relative to the session folder (equal to `out`). |
| `width`, `height` | Dimensions of the final PNG (integers ≥ 1). |
| `contentBox` | Bounding box of the pixels whose alpha is > 0: `x`, `y` ≥ 0, `w`, `h` ≥ 1. |
| `pixelHash` | Hash of the decoded pixels (below). |
| `scale.pixelsPerBlock` | Final pixels per block: `size` for an `inventory` icon, the framing scale for a framed view; when `render.scale` was given, the requested value. Makes it possible to recover the relative size of two elements framed separately. |
| `durationMs` | Duration of the job, in milliseconds. |
| `warnings` | Warning codes (snake_case), possibly empty. |

`pixelHash` is the SHA-256 of the decoded pixels, not of the file: it does not depend on PNG
compression. Bytes hashed, in order: the width on 4 bytes (unsigned integer, most significant byte
first), the height on 4 bytes (same), then the 8-bit RGBA pixels, non-premultiplied alpha,
row by row starting from the top. Notation: `sha256:` followed by the 64 hexadecimal digits in
lower case. Reference implementation: `agents/common`, class `imaging.PixelHash`; the engine
recomputes it (`pixelHash`, `packages/core/src/imaging`).

**Warnings** (`RENDER_WARNINGS`). The image is produced; the engine logs them.

| Code | Meaning |
|---|---|
| `touches_border` | An `inventory` icon touches the edge of the image (not an error: an icon may fill its slot). |
| `missing_texture` | More than 5% of the content is the missing-texture checkerboard. The engine then classes the job as failed (`missing_texture` check) and sets the image aside. |
| `framing_retried` | The automatic framing had to be redone after a final render that touched the edge (section 5.5). |

The schema accepts any snake_case code: an agent from another origin may add some, the engine
keeps them without interpreting them.

### 5.4 `failed` (agent → engine)

```json
{ "v": 1, "type": "failed", "id": "a-000312", "re": "m-000124",
  "body": { "job": "j-000046", "code": "empty_render", "message": "nothing visible", "detail": null } }
```

| Field | Meaning |
|---|---|
| `job` | The failed job. |
| `code` | A code from the table below (closed list: `RENDER_FAILURE_CODES`). |
| `message` | Readable sentence, non-empty. |
| `detail` | Trace or measurement behind the failure, or `null`. |

| Code | Meaning |
|---|---|
| `unknown_target` | The identifier or the variant does not exist in this version. |
| `unsupported` | The adapter cannot render this kind of element (or has no render bridge). |
| `empty_render` | The resulting image is entirely transparent (no alpha > 0): the element has no visual (for an entity: no portrait). |
| `clipped` | The content touches the edge after the framing retries (section 5.5). |
| `canvas_too_large` | `size × supersample` exceeds `maxCanvas`. The engine reduces before sending; this code protects the agent. |
| `game_error` | Game exception during the render (`detail` contains the trace), or inconsistent double pass (difference of more than 2/255 between the black and white passes). |
| `io_error` | Writing or renaming the file is impossible. |
| `invalid_job` | Unusable job: `out` outside the session folder, `render` received before `ready`, or camera other than `default` for an `inventory` or a `blockstate`. |
| `queue_full` | More than 16 jobs pending (section 5.6). |
| `cancelled` | The job was cancelled before starting (section 5.7). |

A failure produces **no file**. The agent never replaces an impossible render with a fallback image
(I-1).

### 5.5 What the agent does with a job

- `inventory`: `SLOT` placement (the icon fills the slot), no framing; passes on a black
  then white background at `size × supersample`; `canvas.padding` ignored.
- `blockstate` and `entity`: a trial at 128 px without supersampling; if the trial touches the edge,
  the view's unit is divided by two (at most four times); automatic framing computes the
  scale and offset that fill `size − 2 × padding`, centred; final render. If it touches
  the edge, the content box is measured on this final render, each side that touches is pushed back
  by once the extent of the box, and the framing is recomputed (at most twice, otherwise `failed`
  `clipped`). The first render that then fits is reframed once, tightly, on its own box;
  if this tight render touches the edge again, the looser framing that fitted is redrawn and kept. Any
  final render redone gives the warning `framing_retried` (D-45).
  With `render.scale` (D-46), the agent does not search for a scale: it keeps `pixelsPerBlock`, centres the
  content and answers `failed` `clipped` if it touches the edge.
  If the trial's box is smaller than 32 px, the agent redoes up to two trials at the computed
  scale to measure more finely. A margin of at least 1 px remains around the content even with
  `padding` 0, so that "touches the edge" keeps a meaning. Content of less than about one pixel in the
  trial gives `empty_render`.
- Transparency comes from the two passes (D-08). An image without any pixel of alpha > 0 gives
  `failed` `empty_render`.
- `alpha: "direct"` receives `failed` `unsupported` as long as no adapter announces `directAlpha`.
  A margin that leaves no room for the content, or a job identifier already in the queue, gives
  `invalid_job`.
- Budget: the scheduler draws at most ~8 ms per game frame to keep the window alive;
  a job that lasts more than 30 s on the agent side receives `failed` `game_error`. The engine, for its part, kills the
  session after 120 s without an answer (D-42).
- The `rendered` and `failed` of execution leave in the order of the jobs (they go through the
  encoding thread); immediate refusals (`queue_full`, `invalid_job`, `cancelled`…) leave right
  away. Their `re` is the `id` of the job's `render` message.
- After each pass, the agent calls `RenderPass.close()` once, whether the read-back succeeded or
  not.

### 5.6 Back-pressure

The engine **never sends more than 16 jobs without an answer** (`MAX_OUTSTANDING_JOBS`); a job
is "without an answer" until it has received neither `rendered` nor `failed`. The agent puts them in a
FIFO queue of at most 16 and executes them one at a time, in the order received. A 17th job receives
`failed` `queue_full`: this is an engine defect, not normal operation.
`heartbeat.state` is `rendering` with the identifier of the current job in `job`.

### 5.7 `cancel` (engine → agent)

```json
{ "v": 1, "type": "cancel", "id": "m-000200", "re": null,
  "body": { "all": false, "jobs": ["j-000051", "j-000052"] } }
```

| Field | Meaning |
|---|---|
| `all` | True: all the jobs not yet started (`jobs` is then empty). |
| `jobs` | Otherwise, the listed jobs that have not started. |

For each job concerned **not yet started**, the agent answers `failed` `cancelled`. The current job
**is not interrupted**: it finishes and receives its `rendered` or its `failed`. An unknown
identifier, or one already answered, is ignored without error.

### 5.8 Render-related errors

These are non-fatal `error` messages from the agent (`re` = refused message):

| Code | When |
|---|---|
| `not_ready` | `enumerate` received before `ready`. (A `render` before `ready` receives `failed` `invalid_job`.) |
| `enumeration_failed` | The enumeration failed (message and trace in the text), or more than four `enumerate` are already waiting. |
| `unsupported` | The adapter has no render bridge: `enumerate` refused (a `render` receives `failed` `unsupported`). |

## 6. Session cycle

```text
engine                                         agent
  │  (launches the client)                       │
  │◀──────────────── hello ─────────────────────│
  │───────────────── welcome ──────────────────▶│
  │                                    (studio world)
  │◀──────────────── ready ─────────────────────│
  │───────────────── enumerate ────────────────▶│
  │◀──────────────── inventory ×N ──────────────│
  │───────────────── render ×k ────────────────▶│   at most 16 jobs pending on the agent side
  │◀───────── rendered | failed ×k ─────────────│
  │                    …                         │
  │───────────────── shutdown ─────────────────▶│
  │◀──────────────── bye ───────────────────────│
```

Back-pressure: the engine never sends more than 16 jobs without an answer (section 5.6). The delays
(start-up, studio, render) are engine settings, with default values documented in
`packages/core/src/session/README.md`.

### 6.1 What wave 02 implements

Messages really exchanged: `hello`, `welcome`, `ready`, `heartbeat`, `log`, `error`,
`shutdown`, `bye`. Engine side: `session/agentServer.ts`, `agentLink.ts`, `renderSession.ts`;
agent side: `MasAgent`, `AgentConfig`, `LineReader` of `agents/common`, plugged into the game by each
adapter through `GameBridge` (`describe`, `enterStudio`, `shutdown`).

**Handshake.**

1. The engine listens, launches the game and waits for the `hello` (120 s by default, `helloMs`).
2. The agent connects (5 s at most), sends `hello`, then waits for `welcome` (10 s at most).
3. The engine refuses with a fatal `error` and closes the connection. First message other than `hello`
   or unreadable first line (`protocol_violation`), wrong token (`invalid_token`): this is not
   the session's agent, the engine keeps listening until `helloMs` (D-118). Right token but
   no common version (`protocol_mismatch`, with what to do: update the
   application if the agent speaks a more recent version, rebuild the agents otherwise): the
   engine stops listening and the session fails.
4. Otherwise, the engine keeps **the highest version common** to both lists and answers `welcome`
   with the studio settings (by default language `en_us`, time frozen at 6,000 ticks).
5. The agent opens or creates the studio world (`GameBridge.enterStudio`), then sends `ready`. The engine
   waits for it for 120 s by default (`readyMs`); it measures `launchToHelloMs`, `helloToReadyMs` and
   `totalMs`. Every adapter builds the body of `ready` (registries, languages, world) before it marks
   the studio done: a failure while building it is sent at once as a fatal `error` `studio_failed`
   carrying the exception's text, not left to `readyMs` (D-203). A `ready` body that `MasAgent`
   cannot build or encode (an empty language list, say) ends the session the same way, with a fatal
   `studio_failed` and the reason (D-203, amended).

**During the session.** The engine logs each `log` of the agent under the scope `agent`, at its
level, token masked. The agent's levels (`AGENT_LOG_LEVELS`, `agentProtocol.ts`) are a type
of the protocol, distinct from the engine log levels (`LOG_LEVELS`, `platform/logger.ts`), even
if the values coincide today. The agent also writes each `log` on its error output
(`[mas] <level>: <text>`) and sends an unknown level as `info`. A non-fatal `error` from the
agent is logged as a warning; a fatal `error` closes the session (`agent_error`). A
message that only the engine sends, received from the agent, closes the session (`protocol_violation`).

**Refused lines.** A line that is too long is abandoned while being received, without being kept in
memory, and receives a non-fatal `error` `malformed` (without `re`). Another refused line receives a
non-fatal `error` with the code from section 2.1 and, when the `id` is readable, `re`; messages
without a schema in wave 02 (`enumerate`, `render`, `cancel`) then received `unknown_type`; since
wave 03 they have a schema (sections 4 and 5). The agent
answers `unsupported_message` to a valid message that it does not handle after the handshake (a
second `welcome`, for example); a non-fatal `error` from the engine is written on its error output.
The agent truncates to 2,000 characters the text of its `log`, `error` and `bye`.

**Shutdown.** The engine sends `shutdown` and waits for `bye` or for the game to exit (15 s, `stopMs`); beyond that,
it kills the process tree. The agent sends `bye` only once, when the client closes for
whatever reason (no `bye` if the `hello` was never sent). If the
session fails, the engine sends nothing: it closes the connection and kills the game's tree.

**Agent watchdog.** If the engine disappears (stream closed or in error, connection
impossible) or if the agent abandons the session (handshake refused, fatal `error` from the engine,
studio impossible), the agent closes the connection, asks the game to close
(`GameBridge.shutdown`), then starts the `mas-watchdog` thread: if the JVM is still alive 15 s later, it
calls `Runtime.halt(70)`. No orphan Java remains when the engine is dead. A `shutdown` from the
engine closes the game without this watchdog: the engine itself watches the shutdown.

**Exit guard of the legacy adapters** (1.8 to 1.12.2, D-128). After a `shutdown` and the `bye`, the
`mas-exit-guard` thread waits for the integrated server to finish (10 s at most), then 3 s. If the JVM is still alive,
it writes the stack of the game thread into `game.log` and stops the JVM with status 0
(`Runtime.halt(0)`), that of the game's normal exit. If the save is still running at 10 s, it
leaves the exit to the game, then to the engine (`stopMs`). Without `bye`, nothing is armed.

**Error codes emitted in wave 02.**

| Code | Sender | Fatal | When |
|---|---|---|---|
| `invalid_token` | engine | yes | Token of the `hello` different from that of the session; only this connection is closed |
| `protocol_mismatch` | engine, agent | yes | No common version (engine); version of the `welcome` not handled (agent) |
| `protocol_violation` | engine | yes | First message other than `hello`, first line refused; only this connection is closed |
| `malformed`, `invalid_envelope`, `unsupported_version`, `unknown_type`, `invalid_body` | engine, agent | no | Line refused (section 2.1), other than the first line on the engine side |
| `unsupported_message` | agent | no | Valid engine message that the agent does not handle after the handshake |
| `welcome_timeout` | agent | yes | No `welcome` 10 s after the `hello` |
| `handshake_failed` | agent | yes | Answer to the `hello` too long, invalid or other than `welcome` |
| `studio_failed` | agent | yes | Studio world impossible to open or create |
| `agent_failed` | agent | yes | Unexpected exception in the agent |

An `error` from the engine received during the handshake makes the agent give up without sending anything back.

**Error codes of wave 03**: `not_ready`, `enumeration_failed`, `unsupported` (section 5.8),
non-fatal. The job failure codes (`failed`) form a closed list in the schema
(`RENDER_FAILURE_CODES`). The `error` codes remain a shape (`ErrorCodeSchema`,
`[a-z][a-z0-9_]*`) without a closed list: the tables of this document are authoritative.

## 7. Evolution of the protocol

- Adding an optional field or a message type: no change of version.
- Changing the meaning of a field, removing one, changing a type: new version (`v: 2`). The engine
  keeps compatibility with the previous version as long as a shipped agent uses it.
- `hello.protocol` lists the versions handled by the agent; `welcome.protocol` gives the version
  retained. No common version: fatal error `protocol_mismatch`, with a message that says what to
  update.
- Any evolution updates this document, the two schemas and the example files in the same
  commit.

## 8. Testing without Minecraft

`packages/core` provides a **fake agent** (`session/testing/fakeAgent`) that speaks the protocol and
returns synthetic images. It is used for the tests of the engine, the library and the interface.
It is never used outside tests: a real session without a Minecraft client is an error
(I-1, the "no fictitious data in production" rule).

Concrete guarantees:

- the fake agent lives in the test code (`session/testing/`), excluded from the application package;
- the interface's end-to-end tests plug it in through a **test entry point** of the
  development application, absent from the packaged application;
- no environment variable, option or setting of the shipped application makes it possible to
  enable it; a test inspects the package and checks that it does not contain it (wave 10).

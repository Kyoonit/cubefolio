# Library format and integration contract

This document is **normative**: it defines what Cubefolio writes to disk and what the Hemisphere
launcher, Herald and any other software may read. The executable schemas are in
`packages/contracts`; if the two disagree, the code or this document is fixed in the same commit.

Format versions described: major **1**; each file states its minor (`library.json` and
`history.json` 1.1; `collection.json` 1.3 when it holds NeoForge mods, 1.2 when it holds Fabric
mods, 1.1 when it holds several sizes or resource packs; `export.json` 1.2 when the collection
renders with resource packs or mods, 1.1 when it holds several sizes; `index.json` and
`resource-graph.json` 1.1 when the collection renders with resource packs or mods; `update-plan.json`
1.1 when a preview used the shared render cache; the others 1.0). Built in waves 06 (library) and 09
(exports, SDK), extended in waves U1, U3, U6A, U6B, U6C and U7.

- Part A: the library on disk
- Part B: the public index
- Part C: the exports
- Part D: the integration contract for the launcher and Herald

---

## Part A — The library on disk

### A.1 Folder layout

```text
Cubefolio Library\                 Folder chosen by the user
├── library.json                         Manifest: format version, list of collections
├── library.lock                         Lock held while library.json is being modified
├── library-journal.json                 Folder rename in progress (absent otherwise, A.4)
└── collections\
    ├── Vanilla — Current\               One folder per collection, named after its display name
    │   ├── collection.json              Profile and state of the collection
    │   ├── LIBRARY\                     ← The only part consumers read
    │   │   ├── index.json               Public index (part B)
    │   │   ├── blocks\                  Block inventory icons
    │   │   ├── items\                   Item inventory icons
    │   │   ├── equipment\               Armor, tools, weapons
    │   │   ├── plants\                  Plants
    │   │   ├── redstone\                Redstone components
    │   │   ├── special\                 Operator tab, spawn eggs, items outside the creative inventory
    │   │   ├── entities\                Entity portraits
    │   │   ├── blockstates\             Block views
    │   │   └── other\                   Whatever no rule classifies (must stay empty)
    │   ├── NEW\<version>\               Staging area: new elements of an update
    │   ├── UPDATED\<version>\           Staging area: modified elements
    │   │   ├── update-plan.json         The update plan for this version (exactly one per version)
    │   │   ├── fingerprints.json        Fingerprints computed for this version (moved to METADATA\ on integration)
    │   │   ├── resource-graph.json      Dependency graph of this version (same)
    │   │   └── DIFF\                    Difference images, same layout as LIBRARY\
    │   ├── ARCHIVE\<version>\           Replaced images, filed under the version they represented
    │   ├── REPORTS\                     Reports: <id>.json and <id>.html
    │   ├── METADATA\                    Internal (A.6)
    │   │   ├── fingerprints.json        Source fingerprints of the last generation
    │   │   ├── resource-graph.json      Dependency graph of the last generation
    │   │   ├── category-overrides.json  Category corrections (A.3)
    │   │   ├── id-mappings.json         Identifier mappings
    │   │   ├── history.json             Operation history
    │   │   ├── journal.json             Transaction in progress (absent otherwise)
    │   │   ├── journals\                Closed journals: <id>.json (folder renames included)
    │   │   └── collection.lock          Lock: one process per collection
    │   └── TEMP\                        Work in progress (see the rules)
    └── vanilla-1.8\ …                   A folder of a 1.0 library, still named after the id
```

Rules:

- Consumers read only `LIBRARY\`. Everything else is internal and may change without notice.
- A collection folder is named after the collection's display name (A.4, D-139), not its id: it
  is found through `library.json` (`path`), never rebuilt from the id or the name.
- `NEW\` and `UPDATED\` keep the same per-category layout as `LIBRARY\`. A pending version has
  **one** plan, `UPDATED\<version>\update-plan.json`, which covers new, modified, unchanged,
  removed and failed elements; it is written even when no image changed.
  The difference image of a modified element is `UPDATED\<version>\DIFF\<image path>`.
- The name of a version folder is the version identifier (`26.3`, `1.8`).
- A report and its journal share the identifier `<yyyymmdd>-<hhmmss>-<operation>[-<version>]` in
  universal time (`20261201-104207-integration-26.3`), followed by `-2`, `-3`… if the name already
  exists: a report is never overwritten.
- The application never deletes anything from `LIBRARY\` or `ARCHIVE\` without an explicit user
  action (I-5).
- `TEMP\` is never emptied while `METADATA\journal.json` exists: it holds the prepared contents and
  the backup copies of the open transaction, without which it can be neither replayed nor rolled
  back. Outside that case and outside a generation, it may be emptied. If it is emptied anyway,
  recovery finishes before or after the transaction when that is still possible; otherwise it
  refuses (`recovery-failed`) without changing anything, and the collection is restored from a
  backup.

### A.2 File names

```text
<category>\<name>[__<variant>][@<camera>].png
```

| Part | Rule |
|---|---|
| `@<camera>` | Entity portraits only, and only for a camera other than `default`: `zombie@front.png`, `sheep__red@side.png`. The default camera adds nothing. |
| `<name>` | The path of the Minecraft identifier: `minecraft:diamond_block` → `diamond_block`. A `/` becomes `.`. |
| Other namespace | Subfolder: `blocks\<namespace>\<name>.png`. The `minecraft` namespace has no subfolder. |
| `__<variant>` | Two underscores then the variant key: `potion__swiftness.png`, `sheep__red.png`, `wool__meta-14.png`. |
| Variant key | Characters `a-z 0-9 _ . -`. Several dimensions are separated by a dot, in a fixed order: `horse__white.white_dots.png`. |
| Names reserved by Windows | `con`, `prn`, `aux`, `nul`, `com1`…, `lpt1`… (the part before the first `.` or `@`) get a trailing `_`. |
| Case | All lowercase. Two paths that differ only by case are a collision. |

**Collisions.** If two elements of a collection get the same path, generation fails with the list
of the keys involved. There is no silent automatic renaming.

**Paths are opaque to consumers**: they are read from the index, not rebuilt from these rules
(I-10). The rules above are for the human browsing the folder.

### A.3 Categories

A category is used for filing into folders and for filters. It is assigned the first time an
element appears in a collection, then **never changes** (otherwise paths would move). It is
corrected by hand through `METADATA\category-overrides.json`, and every correction is traced in a
report:

```json
{
  "format": "mas.category-overrides",
  "formatVersion": "1.0",
  "overrides": {
    "inventory/minecraft:lightning_rod": {
      "category": "redstone",
      "note": "Absent from the redstone tab, but wired like a redstone component",
      "at": "2026-12-02T09:15:00Z"
    }
  }
}
```

Per key (B.2): the wanted category, a note (or `null`) and the date of the correction.

Assignment rules, in order; the first one that applies wins:

| Order | Category | Rule |
|---|---|---|
| 1 | `entities` | `entity` render |
| 2 | `blockstates` | `blockstate` render |
| 3 | `special` | Operator tab item, spawn egg, or item absent from the creative inventory |
| 4 | `redstone` | Item present in the version's redstone creative tab |
| 5 | `plants` | Block item whose block is a plant (`plant` trait given by the agent) |
| 6 | `equipment` | Item that wears out (durability) or is worn in an armor slot, and is not a block |
| 7 | `blocks` | Any other block item |
| 8 | `items` | Any other item |
| 9 | `other` | None of the above. Flagged as an anomaly in the report. |

The game's real creative tabs are kept separately in the index (`creative.tabs`): a consumer can
classify differently without depending on these categories.

#### Entity groups

The group of an entity (`entity.group` in the index, B.2) is given by the agent: an explicit table
in the family's catalogue, otherwise the game's own category, otherwise `other` with a warning
(D-50). It is used for filters, not for filing into folders (every portrait goes to `entities\`).

| Group | Meaning |
|---|---|
| `animal` | Animals |
| `aquatic` | Aquatic creatures |
| `monster` | Monsters |
| `villager` | Villagers |
| `golem` | Golems |
| `vehicle` | Vehicles |
| `projectile` | Projectiles |
| `decoration` | Decoration elements |
| `boss` | Bosses |
| `other` | Everything else, and types the table does not know yet |

`animal`, `aquatic`, `monster`, `villager` and `golem` are the **creature groups the launcher may
offer for sale** (D.5). The others are not sellable creatures. Adding a group is a minor change of
the format (B.3).

### A.4 `library.json`

```json
{
  "format": "mas.library",
  "formatVersion": "1.1",
  "collections": [
    { "id": "vanilla-current", "path": "collections/Vanilla — Current", "kind": "current" },
    { "id": "vanilla-1.8", "path": "collections/vanilla-1.8", "kind": "historical" }
  ]
}
```

- `id`: lowercase letters, digits, `.`, `-`, `_`, 1 to 64 characters, starts with a letter or a
  digit, does not end with a dot, is not a name reserved by Windows (A.2). It never changes.
- `path` is `collections/<folder>`. Since format 1.1 (D-139) the folder is named after the display
  name (`name` of `collection.json`): the name in Unicode NFC, each run of white space made one
  space, each character Windows refuses in a name (`< > : " / \ | ? *` and the control characters)
  replaced by `_`, spaces at both ends and dots at the end removed, a Windows device name given a
  final `_` on its first word (`CON` → `CON_`, `con.txt` → `con_.txt`, `aux 2` → `aux_ 2`), at
  most 64 UTF-16 code units (a surrogate pair is never cut), `Collection` when nothing is left.
  Case and accents are kept. A valid `path` is one safe Windows name of 1 to 64 code units under
  `collections/`, not starting with a space; a reader must not assume any other shape.
- A collection is created, or duplicated, in the folder its name gives. That folder is refused
  (`name-taken`) when another collection of `library.json` or any other entry of `collections\`
  (an undeclared folder or file included) already has it, ignoring case; the refusal suggests the
  first free name `<name> (2)`, `<name> (3)`… (shortened if needed so that its folder ends with the
  number).
- Renaming a collection changes its `name` and moves its folder to the one the new name gives;
  its identifier never changes. The folder stays where it is when it already has that name, or is
  the numbered `<folder> (n)` of it. A case-only change (`vanilla` → `Vanilla`) moves it. The move
  is one rename on the same volume under the library lock and the collection lock, journaled in
  `library-journal.json` (A.6): journal written, folder renamed, `library.json` rewritten
  atomically, `name` written (with the index header) by a collection transaction, journal closed
  and moved to `<new folder>\METADATA\journals\<id>.json`. While Windows keeps a file of the
  folder open (an Explorer window, an antivirus, a terminal), the move is retried 8 times over
  about 5.5 s, then refused (`folder-in-use`) with nothing changed. A frozen collection cannot be
  renamed.
- When a library is opened with `library-journal.json` present, the rename is finished or undone
  from what the disk shows: the folder still at its old name → undone; at its new name → finished
  (`library.json`, then the name). Both or neither folder → nothing is written, the journal stays,
  the library still opens and the collection shows a problem until a person looks at it.
- Two collections never share an `id` or a folder, ignoring case: they share no file.
- Compatibility: a 1.0 library (folders `collections/<id>`) stays valid as is; its folders keep
  their names until their next rename, and `library.json` is written as 1.1 at its first change. An
  application that knows only `library.json` 1.0 (`1.0.0-beta.1` and earlier) cannot read a 1.1
  library whose folders are named after a display name (no downgrade, D-108).
- A writer never rewrites a `library.json` of a newer minor version (1.2 and later): it refuses
  the change (`newer-format`) and keeps the file as it is.
- `kind`: see A.5.

### A.5 `collection.json`

```json
{
  "format": "mas.collection",
  "formatVersion": "1.0",
  "id": "vanilla-current",
  "name": "Minecraft Vanilla — Current",
  "kind": "current",
  "frozen": false,
  "minecraftVersion": "26.3",
  "tracks": "latest-release",
  "revision": 12,
  "profile": {
    "render": { "size": 512, "supersample": 4, "glint": "off", "entityScale": "fit",
                "cameras": ["default"], "paddingPercent": 4 },
    "include": { "inventory": true, "blockstate": true, "entity": true,
                 "categories": "all", "includeBabies": false, "tropicalFish": "named" },
    "languages": ["en_us"],
    "compare": { "maxChannelDelta": 3, "maxDifferentPixelsPercent": 0.1, "controlSamplePercent": 2 },
    "resourcePacks": []
  },
  "createdAt": "2026-12-01T10:00:00Z",
  "lastGeneration": {
    "at": "2026-12-01T10:42:07Z",
    "session": "render-20261201-101502-ab12",
    "report": "REPORTS/20261201-104207-integration-26.3.json"
  }
}
```

| `kind` | `tracks` | `frozen` after generation |
|---|---|---|
| `current` | `latest-release` | No |
| `historical` | Fixed version | **Yes**: only a verification, or an explicit regeneration into a new collection, is possible |
| `snapshot` | Fixed version | No |
| `custom` | Fixed version | Either |

Consistency rules:

- "Fixed version": `tracks` equals `minecraftVersion`.
- `minecraftVersion` is the version of the content: that of the last integration, or the one
  chosen at creation as long as nothing has been integrated.
- `revision` is 0 at creation and increases by 1 at each integration. `lastGeneration` is `null`
  while `revision` is 0, and filled in afterwards: date of the integration, render session
  (`null` if nothing had to be rendered) and integration report.
- `frozen` is true only after the first integration (`revision` ≥ 1); it is always true for an
  integrated `historical` collection, never for `current` or `snapshot`.

Profile fields (the example values are the defaults of a new collection):

| Field | Values | Meaning |
|---|---|---|
| `render.size` | 16 to 2048 | Side of each image, in pixels |
| `render.supersample` | 1, 2, 4 | Supersampling |
| `render.glint` | `off`, `frozen` | Enchantment glint on enchanted objects |
| `render.entityScale` | `fit`, `shared` | Framed portrait, or one scale common to all entities |
| `render.cameras` | `default`, `front`, `side`, `back`, at least one, no duplicates | Cameras of the entity portraits |
| `render.paddingPercent` | 0 to 25 | Margin of block views and portraits, as a % of the side; inventory icons keep the game's framing |
| `include.inventory`, `.blockstate`, `.entity` | booleans, at least one true | Render types |
| `include.categories` | `all` or a list of categories (A.3) | Categories kept |
| `include.includeBabies`, `.tropicalFish` | boolean; `named`, `all`, `none` | Optional entity variants |
| `languages` | lowercase codes (`en_us`, `fr_fr`), at least one | Languages of the names; `en_us` is always present in the index |
| `compare.maxChannelDelta` | integer, 0 to 32 | Largest difference of a channel (0-255) still considered equal |
| `compare.maxDifferentPixelsPercent` | 0 to 5 | Largest share of differing pixels in an equivalent image, in % |
| `compare.controlSamplePercent` | 0 to 100 | Share of fingerprint-unchanged elements rendered and compared anyway |
| `resourcePacks` | always empty in 1.0; in 1.1, 0 to 32 packs `{ "sha256", "name", "allowIncompatible" }`, top first, each once | Resource packs the game loads to render the collection (D-210) |
| `sizes` | optional (1.1): 2 to 9 sizes, ascending, the largest equal to `render.size` | Sizes the collection is wanted at (D-153) |
| `mods` | optional (1.2): at most 256 mods `{ "sha256", "name" }`, in SHA-256 order, each once; absent rather than empty | Fabric mods (1.2) or NeoForge mods (1.3) the game loads to render the collection (D-219, D-231) |
| `modLoader` | optional (1.3): `neoforge`, written only with `mods`; absent for Fabric mods and without mods | The loader the mods run on: the version's NeoForge agent is launched (D-231) |

**Several sizes (format 1.1, D-153).** `profile.sizes` lists the sizes a collection is wanted at,
for example `[16, 32, 64, 128]`. The game renders each element **once**, at the largest size, which
is `render.size`: that master image is the only one in `LIBRARY\`, whose layout does not change.
The smaller sizes are derived from it by the exports (C.1, C.2), never rendered and never enlarged.
A collection.json is written with `formatVersion` `1.1` only when it holds `sizes`; a collection of
one size is still written `1.0`, so the versions that write 1.0 can still change it. An older
version reads a 1.1 collection but refuses to change it (B.3). The sizes are chosen when the
collection is created; adding a size larger than `render.size` later means rendering the whole
collection again, which this version does not offer (create a new collection at that size).

**Resource packs (format 1.1, wave U6A, D-210).** `profile.resourcePacks` lists the packs the game
loads to render the collection, **top first: the first wins**, as in the game's pack screen:

```json
"resourcePacks": [
  { "sha256": "0123456789abcdef…", "name": "Faithful 64x", "allowIncompatible": false },
  { "sha256": "fedcba9876543210…", "name": "Old leaves", "allowIncompatible": true }
]
```

- `sha256` is the identity of the pack: the SHA-256 of the ZIP the engine keeps (A.7). A pack
  appears once; 32 at most; one in 1.6.x; none before 1.6.1 (texture packs, D-213).
- `name` is the name the pack had when it was chosen (the file or folder name at import); it does not
  count in the pack's identity.
- `allowIncompatible`: the user accepted to load the pack even where the version's game says it was
  made for another version (`partial`, D-212), as the game's own confirmation does. Required for a
  `partial` pack; on a compatible one it is accepted ahead, for a later version that calls it
  `partial`. An `incompatible` pack is never loaded. It is a permission, not part of what the game
  draws: changing it alone renders nothing again (D-216).

A collection.json is written 1.1 when it holds packs (or `sizes`), 1.0 otherwise: a collection
rendered by the game alone keeps its bytes, and one whose packs are all removed goes back to 1.0.
The packs are changed only after a confirmation (I-6), never while the collection is frozen, has
staged images or is busy (D-216), and each change writes a history line `environment` (A.6). **An
application older than wave U6A refuses a collection that has packs** (its schema allows an empty
list only): an explicit error, nothing written, as for the `textures` epoch (D-182).

**Fabric mods (format 1.2, wave U6B, D-219).** `profile.mods` lists the Fabric mods the game loads
to render the collection. It is a **set**: Fabric Loader orders the mods itself, so the list has no
priority and is written in SHA-256 order:

```json
"mods": [
  { "sha256": "3f9a5c0e1b7d24a68c13e5f70b29d4a6e8c1f3b5d7092a4c6e8f1a3b5c7d9e0f", "name": "Fabric API" },
  { "sha256": "a1c2e3f405162738495a6b7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f80912", "name": "Example Blocks" }
]
```

- `sha256` is the identity of the mod: the SHA-256 of the jar the engine keeps, byte for byte as
  imported (A.8). A mod appears once; 256 at most.
- `name` is the name the mod had when it was chosen (`name` of its `fabric.mod.json`, else its
  `id`); it does not count in the mod's identity.
- The list is never written empty: a collection without mods has no `mods` field.

A collection.json is written **1.2 exactly when it holds mods**; otherwise 1.1 or 1.0 as above, so a
collection rendered by the game alone or with packs alone keeps its bytes, and one whose mods are all
removed goes back to 1.1 or 1.0. Mods are only available on the versions whose capture agent runs
Fabric Loader (1.15 and later, D-222). They change only after a confirmation that also warns that
mods run their own code (D-225), under the same locks as the packs, with the same history line
`environment` (A.6). **An application that writes 1.1 or 1.0 reads a 1.2 collection without its mods
but refuses to change it** (`newer-format`, "update Cubefolio"): it can neither generate nor update it,
so it never renders it without its mods nor writes it back without them; it can still export it.

**NeoForge mods (format 1.3, wave U6C, D-231).** `profile.mods` keeps the same form for NeoForge mods
(a set by SHA-256; `name` is the first `[[mods]]` `displayName` of the jar's
`META-INF/neoforge.mods.toml`, else its `modId`), and `profile.modLoader` says which loader they run
on:

```json
"mods": [
  { "sha256": "7b1e0c9d2f4a6385c7e9a1b3d5f7092c4e6a8b0d2f4163a5c7e9b1d3f5a7c9e0", "name": "Example Golems" }
],
"modLoader": "neoforge"
```

- `modLoader` is `neoforge` or absent. Absent means Fabric mods (as in 1.2) or no mod at all; it is
  never written without mods (the schema refuses it).
- All the mods of one collection are of one loader: a list that mixes Fabric and NeoForge mods is
  refused before anything is written (`wrong-loader`, D-231).
- NeoForge mods are only available on the versions that have a NeoForge agent (D-228: 1.20.6 to
  26.3, eleven versions, `docs/VERSION_COMPATIBILITY.md`).

A collection.json is written **1.3 exactly when it holds NeoForge mods**; with Fabric mods it is still
written 1.2, byte for byte as wave U6B wrote it. **An application that writes 1.2 (wave U6B) or older
reads a 1.3 collection but refuses to change it** (`newer-format`): it can never generate or update it
with Fabric in place of NeoForge.

### A.6 Internal files

Outside `LIBRARY\`, files are internal (A.1): they may change without notice and are described
here only for the human browsing the folder. Their exact definition is the zod schema of the cited
file, in `packages/contracts/src/`, also published as a JSON schema
(`packages/contracts/schemas/<name>.schema.json`).

| File | `format` | Schema | Content |
|---|---|---|---|
| `UPDATED\<version>\update-plan.json` | `mas.update-plan` | `updatePlan.ts` (`update-plan`) | Classification of each element (`new`, `unchanged`, `candidate`, `updated`, `removed`, `failed`), reasons, fingerprints, pixel comparison, pending image, decision, planned index record. Since 1.1 (wave U7, D-235), written only by a preview that served images from a bucket of the shared render cache (A.9) and checked at least one of them (`checkKeys` not empty; a mismatch keeps the 1.1 plan, with no `cached` entry): the plan's `cache` (`bucketIds`; `checkKeys`, the served images the game also rendered to check them; `mismatches`) and `cached: true` on each entry whose staged image came from the cache. Any other plan is still written 1.0, byte for byte |
| `METADATA\journal.json`, `METADATA\journals\<id>.json` | `mas.journal` | `journal.ts` (`journal`) | Transaction: ordered steps `mkdir`, `copy`, `move`, `write` (no deletion), paths relative to the collection |
| `library-journal.json` (library root), then `METADATA\journals\<id>.json` | `mas.library-journal` | `libraryJournal.ts` (`library-journal`) | Folder rename of a collection (A.4, D-139): `collection`, `previousName`, `name`, `fromPath`, `toPath`, `stage` (`prepared`, `moved`, `listed`, `named`), `state` (`open`, `committed`, `rolled-back`); id `<yyyymmdd>-<hhmmss>-folder-rename`. Once closed, filed in the collection's journals |
| `REPORTS\<id>.json` | `mas.report` | `libraryReport.ts` (`report`) | Report of an operation: counters per class, lists, failures and causes, control sample, alerts, verification findings. Since 1.1 (D-248), written only when there is something to tell: `expected: true` on a failure the collection had acknowledged as expected when the report was written (still counted in `counts.failed`), and `lists.noLongerExpected`, the acknowledged elements that rendered. Any other report is still written 1.0 |
| `METADATA\fingerprints.json` | `mas.fingerprints` | `libraryMetadata.ts` (`fingerprints`) | Source fingerprint of each key, `codeDriven` and its reason |
| `METADATA\resource-graph.json` | `mas.resource-graph` | `libraryMetadata.ts` (`resource-graph`) | Format epoch (`textures` for 1.0 to 1.7.10, `legacy`, `flattened`, `item-definitions`: `RESOURCE_EPOCHS`), fingerprint of each jar file used (with packs or mods: of the file that wins), dependencies of each key; since 1.1, with resource packs or mods only, `sources` and `providers` (below) |
| `METADATA\category-overrides.json` | `mas.category-overrides` | `libraryMetadata.ts` (`category-overrides`) | A.3 |
| `METADATA\id-mappings.json` | `mas.id-mappings` | `libraryMetadata.ts` (`id-mappings`) | Rows `{ "from", "to", "source": "flattening" \| "rename" \| "manual", "note" }`; `from` and `to` are an identifier, followed by `#<variant>` if needed |
| `METADATA\expected-failures.json` | `mas.expected-failures` | `expectedFailures.ts` (`expected-failures`) | Failures acknowledged as expected (D-248): one row per element, `{ "key", "code", "minecraftVersion", "at" }`. The next failures of that element with the same code are listed apart, after the new ones; no row is removed automatically. Absent: every failure is new. Changed only from the window, never in a frozen collection |
| `METADATA\history.json` | `mas.history` | `libraryMetadata.ts` (`history`) | One row per operation: date, operation, revision, version, report, summary (`summary`, in English); since 1.1, optional `summaryCode` and `summaryParams`, translated by the window; for an unknown code, `summary` is shown as an engine detail (D-121). Since wave U6A, the operation and code `environment` (the resource packs changed: `packs`, `added`, `removed`, `moved`; D-216); since wave U6B, also `mods`, `modsAdded` and `modsRemoved` when the collection has or had mods (D-219) |

All these files follow the rule of B.3: a reader accepts any `1.x` and refuses any other major. A
writer does not rewrite a file of a minor newer than its own: it would lose fields. It does
rewrite, in its own minor, a file of an older minor: at the first addition, a 1.0 history becomes
1.1, with all its rows kept (D-121).

One exception (D-183): the `epoch` of the resource graph may gain a value without a version change
(an internal file, read only by the integration of an update). A Cubefolio that does not know
`textures` (before wave U5B) refuses to integrate a collection that went through 1.0 to 1.7.10,
which it could not make; nothing is written.

**The resource graph 1.1 (wave U6A, D-211; mods since wave U6B, D-224).** A collection rendered with
resource packs or mods writes its graph 1.1, with two fields given together:

```json
"sources": [
  { "id": "pack-0123456789ab", "kind": "resource-pack", "name": "Faithful 64x", "sha256": "0123456789ab…" },
  { "id": "mod-a1c2e3f40516", "kind": "mod", "name": "Example Blocks", "sha256": "a1c2e3f40516…" },
  { "id": "minecraft", "kind": "game", "name": "Minecraft 1.21.4", "sha256": null }
],
"providers": {
  "assets/minecraft/textures/block/stone.png": ["pack-0123456789ab", "minecraft"],
  "assets/exampleblocks/textures/block/marble.png": ["mod-a1c2e3f40516"]
}
```

- `sources`: the same list as the index's (B.1), top first, the game last.
- `providers`: for each path of `resources` that a pack or a mod holds, every source that holds it
  and is not hidden from above (a pack's `filter`), top first, the game included when its jar holds
  it. The first is the one whose bytes `resources` hashes. A path that only the game holds is not
  listed.

A mod's files are layers only when a mod of the environment loads mod resources (Fabric API's
`fabric-resource-loader-v0`, D-224): the game reads no mod's `assets/` otherwise, and neither does
the graph. The mods' layers sit below the packs and above the jar.

The keys are written in the order `format`, `formatVersion`, `minecraftVersion`, `epoch`,
`resources`, `entries`, `sources`, `providers`. A graph of the game alone is still written 1.0, with
neither field and the same bytes as before the wave; a collection whose packs and mods are all
removed writes its next graph 1.0. A history that holds an `environment` line cannot be read by a
Cubefolio older than wave U6A (an internal file; the collection itself is refused first, A.5).

### A.7 Resource packs kept by the engine

The packs a collection renders with are kept **outside every library**, in the engine's data folder
(`%LOCALAPPDATA%\Cubefolio` in the installed application, `MAS_DATA_DIR` in development), never in
Git or in the installer (I-4). Unlike the rest of that folder they cannot be downloaded again: a
collection whose pack is no longer there cannot render (`pack-missing`) until the same pack is
imported again.

```text
<data>\environments\packs\
├── <sha256>.zip          The pack as Cubefolio keeps it: an imported ZIP byte for byte, or a folder zipped
├── <sha256>.json         Its record (mas.resource-pack 1.0), written after the ZIP
└── .import-<hex>.tmp     An import in progress (left only by a cut process; never listed)
```

`<sha256>` is the SHA-256 of `<sha256>.zip`: the pack's identity, the one `profile.resourcePacks`
names. A folder is zipped in path order with fixed dates, so the same folder gives the same pack.
Nothing in this folder is ever deleted by the application (I-5).

The record (`ResourcePackRecordSchema`, `packages/contracts/src/environment.ts`, schema
`resource-pack`):

```json
{
  "format": "mas.resource-pack",
  "formatVersion": "1.0",
  "sha256": "0123456789abcdef…",
  "name": "Faithful 64x",
  "origin": "zip",
  "importedAt": "2026-12-05T10:00:00Z",
  "bytes": 48213377,
  "files": 3121,
  "metadata": {
    "description": "Faithful 64x for 1.21.4",
    "packFormat": 46,
    "supportedFormats": null,
    "formatRange": null,
    "overlays": [],
    "filter": []
  }
}
```

`origin` is `zip` or `folder`; `bytes` is the size of the ZIP, `files` its file entries. `metadata` is
what `pack.mcmeta` declares, read once at import (D-212): the description as plain text, `packFormat`
(`pack_format`, or null), `supportedFormats` (`supported_formats`, 1.20.2 to 1.21.8) and
`formatRange` (`min_format` and `max_format`, 1.21.9 on), each a range `{ "min": { "major", "minor" },
"max": { … } }` or null, the overlay folders with their ranges, and the `filter.block` patterns
(`namespace`, `path`, Java regular expressions, null for "any"). The file is internal, like those of
A.6.

### A.8 Mods kept by the engine

The mods a collection renders with, Fabric (wave U6B, D-220) and NeoForge (wave U6C, D-230), are kept
beside the packs, in the engine's data folder, never in a library, in Git or in the installer (I-4),
and are never downloaded: a collection whose mod is no longer there cannot render (`mod-missing`)
until the same jar is imported again.

```text
<data>\environments\mods\
├── <sha256>.jar          The jar as imported, byte for byte
├── <sha256>.json         Its record (mas.mod 1.0 for Fabric, 1.1 for NeoForge), written after the jar
└── nested\
    └── <sha256>.jar      A jar the imported jar nests (fabric.mod.json "jars", or NeoForge's
                          META-INF/jarjar/metadata.json), extracted once
```

`<sha256>` is the SHA-256 of `<sha256>.jar`: the mod's identity, the one `profile.mods` names. A
nested jar is kept by its own SHA-256, so two mods that nest the same library share one file. Nothing
in this folder is ever deleted by the application (I-5). A Forge jar (`META-INF/mods.toml` only) is
not kept: its import is refused with its loader and its mod id (`loader-not-supported`, D-229); a jar
that holds both `fabric.mod.json` and `META-INF/neoforge.mods.toml` is refused too
(`several-loaders`, D-230).

The record (`ModRecordSchema`, `packages/contracts/src/mods.ts`, schema `mod`):

```json
{
  "format": "mas.mod",
  "formatVersion": "1.0",
  "sha256": "a1c2e3f405162738495a6b7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f80912",
  "fileName": "example-blocks-1.2.0+1.21.4.jar",
  "name": "Example Blocks",
  "importedAt": "2026-12-05T10:00:00Z",
  "bytes": 184233,
  "files": 212,
  "loader": "fabric",
  "fabric": {
    "id": "exampleblocks",
    "version": "1.2.0+1.21.4",
    "name": "Example Blocks",
    "description": "Adds marble and a few other blocks.",
    "environment": "*",
    "depends": {
      "fabric-api": ["*"],
      "fabricloader": [">=0.16.0"],
      "java": [">=21"],
      "minecraft": ["~1.21.4"]
    },
    "recommends": {},
    "suggests": {},
    "breaks": {},
    "conflicts": {},
    "provides": [],
    "jars": ["META-INF/jars/example-lib-1.0.0.jar"],
    "entrypoints": ["client", "main"],
    "mixins": 1
  },
  "nested": [
    {
      "path": ["META-INF/jars/example-lib-1.0.0.jar"],
      "sha256": "5b7d9f1a3c5e7092b4d6f8a0c2e4f6081a3c5e7f9b1d3f5a7c9e0b2d4f6a8c0e",
      "bytes": 10422,
      "fabric": null
    }
  ],
  "classVersion": { "classMajor": 65, "java": 21, "file": "com/example/blocks/ExampleBlocks.class" },
  "assetNamespaces": ["exampleblocks"],
  "approvedAt": null
}
```

| Field | Meaning |
|---|---|
| `fileName`, `name` | The file name it was imported from; the name shown (`fabric.name`, else `fabric.id`) |
| `bytes`, `files` | Size of the jar; its file entries (folders not counted) |
| `loader` | `fabric` (a 1.0 record); `neoforge` in a 1.1 record (below) |
| `fabric` | What `fabric.mod.json` (schema version 1) declares, read once at import: `id`, `version` as written, `name` (null when absent), `description` as plain text, `environment` (`*`, `client`, `server`), the dependency maps (`depends`, `recommends`, `suggests`, `breaks`, `conflicts`: mod id to the version predicates as written, any of which may match), `provides`, the nested `jars`, the kinds of `entrypoints` (sorted) and the number of mixin configurations |
| `nested` | Every nested jar, all levels, in the order the metadata lists them (depth first): the jar paths from the imported jar down to it, its SHA-256 and size, and its own `fabric` metadata, or null for a library without `fabric.mod.json` |
| `classVersion` | The highest class-file major version among the classes of the jar and of its nested jars, the Java release that reads it (major − 44) and a class that needs it (D-221); null without any class |
| `assetNamespaces` | The namespaces under `assets/` of the jar and of its nested jars, sorted |
| `approvedAt` | When the user accepted that this mod runs its own code on this computer (D-225); null until then, and a mod is never launched before |

**NeoForge records (`mas.mod` 1.1, wave U6C, D-230).** A NeoForge mod's record has the same fields,
with `loader: "neoforge"` and a `neoforge` object in place of `fabric`; a Fabric mod's record is still
written 1.0, byte for byte as wave U6B wrote it (`modRecordFormatVersion`). The version 1.1 makes an
application of wave U6B, which reads 1.0 records only, call the record unreadable rather than launch
the mod with Fabric. Abridged:

```json
{
  "format": "mas.mod",
  "formatVersion": "1.1",
  "sha256": "7b1e0c9d2f4a6385c7e9a1b3d5f7092c4e6a8b0d2f4163a5c7e9b1d3f5a7c9e0",
  "fileName": "example-golems-1.0.0.jar",
  "name": "Example Golems",
  "importedAt": "2026-12-05T19:00:00Z",
  "bytes": 11033,
  "files": 16,
  "loader": "neoforge",
  "neoforge": {
    "modLoader": "javafml",
    "loaderVersion": "[4,)",
    "license": "MIT",
    "mods": [
      {
        "modId": "examplegolems",
        "version": "1.0.0",
        "name": "Example Golems",
        "description": "Adds copper golems.",
        "dependencies": [
          { "modId": "neoforge", "type": "required", "versionRange": "[21.1.268,)", "ordering": "NONE", "side": "BOTH", "reason": null },
          { "modId": "minecraft", "type": "required", "versionRange": "[1.21.1,1.21.2)", "ordering": "NONE", "side": "BOTH", "reason": null },
          { "modId": "examplecore", "type": "required", "versionRange": "[1.0.0,)", "ordering": "AFTER", "side": "BOTH", "reason": null }
        ]
      }
    ],
    "mixins": 1,
    "accessTransformers": 0
  },
  "nested": [
    {
      "path": ["META-INF/jarjar/example-core-1.0.0.jar"],
      "sha256": "de429e010f578eb5056f7a3ea14927cb6d8ddc1dd050ac9d72662cd8c043000f",
      "bytes": 1997,
      "fabric": null,
      "neoforge": { "modLoader": "javafml", "loaderVersion": "[4,)", "license": "MIT", "mods": ["…"], "mixins": 0, "accessTransformers": 0 },
      "jarJar": { "group": "com.example", "artifact": "example-core", "version": "1.0.0", "range": "[1.0.0,)" }
    },
    {
      "path": ["META-INF/jarjar/example-lib-1.0.0.jar"],
      "sha256": "5335843e5d4e4c159eb46d0f30c23d08e80bac6595558aecffcb7fced13ef4df",
      "bytes": 1342,
      "fabric": null,
      "neoforge": null,
      "jarJar": { "group": "com.example", "artifact": "example-lib", "version": "1.0.0", "range": "[1.0.0,)" }
    }
  ],
  "classVersion": { "classMajor": 65, "java": 21, "file": "META-INF/jarjar/example-core-1.0.0.jar!/com/example/core/ExampleCore.class" },
  "assetNamespaces": ["examplegolems"],
  "approvedAt": null
}
```

| Field | Meaning |
|---|---|
| `name` | The first `[[mods]]` entry's `displayName`, else its `modId` |
| `neoforge.modLoader`, `.loaderVersion` | The language loader (`javafml`…) and the Maven range of its version, as written; Cubefolio requires both (FancyModLoader 3 to 6 do) |
| `neoforge.license` | `license`, plain text (FancyModLoader refuses a file without one) |
| `neoforge.mods` | Every `[[mods]]` entry in file order (the first names the jar): `modId`, `version` with `${file.jarVersion}` replaced by the manifest's `Implementation-Version` (`0.0NONE` without one), as FancyModLoader does; `name` (`displayName`, or null), `description` as plain text, and each `[[dependencies.<modId>]]` entry with FancyModLoader's defaults applied: `type` `required`, `optional`, `incompatible` or `discouraged` (default `required`; the old `mandatory` key is ignored, as the loader ignores it), `versionRange` as written (absent: `" "`, any version; `""` written in the file matches none), `ordering` `NONE`/`BEFORE`/`AFTER`, `side` `BOTH`/`CLIENT`/`SERVER`, `reason` or null |
| `neoforge.mixins`, `.accessTransformers` | How many `[[mixins]]` and `[[accessTransformers]]` entries it declares |
| `nested[].neoforge` | The nested jar's own `neoforge.mods.toml`, or null for a plain library (NeoForge loads its classes, not its assets); `fabric` is always null in a NeoForge record |
| `nested[].jarJar` | Its entry in the outer jar's `META-INF/jarjar/metadata.json`: Maven `group` and `artifact`, `version`, `range` |
| `classVersion` | As above, over the jar and every nested jar, libraries included (their classes load); a nested class is named `<nested path>!/<class>` |
| `assetNamespaces` | The namespaces under `assets/` of the jar and of its nested mods (a plain library's assets are not read) |

The file is internal, like those of A.6 and A.7.

### A.9 The render cache shared across collections

Since wave U7 (D-235), the engine keeps the images the game rendered in previews, to serve them to
another collection that renders the same element in exactly the same context. The cache is in the
engine's data folder, **outside every library**: no library file points into it, an image served is
copied into the collection's staging area like a fresh render (and compared like one), and cleaning
the cache (Settings › Cache, `mas cache clean --renders`) never touches a collection. It is never in
Git or in the installer (I-4).

```text
<data>\render-cache\
├── buckets\<bucketId>.json             One rendering context (mas.render-cache-bucket 1.0)
├── images\<sha256[0..2]>\<sha256>.png  An image, named by its SHA-256, written once
└── locks\                              write.lock, and one use-*.lock per preview using the cache
```

A bucket (`RenderCacheBucketSchema`, `packages/contracts/src/renderCache.ts`, schema
`render-cache-bucket`) has `format`, `formatVersion`, `bucketId`, `key`, `createdAt`, `updatedAt`,
`refused` (null, or `{ at, key, reason }` once a check render gave other bytes: the bucket is never
served again, and stays until the cache is cleaned) and `entries`: source fingerprint (A.6,
`fingerprints.json`) → `{ sha256, width, height, key, storedAt }`. The `key`
(`RenderCacheKeySchema`) is the exact context: `minecraftVersion`, `render` (one render type) and
`settingsDigest` (SHA-256 of the canonical JSON of that type's render settings), `agent` (`family`,
`agentVersion`, `renderRevision`, `jarSha256` from `agents.json`), `loader` (`kind`, `version`) and
`environment` (`resourcePacks` top first, `mods` by SHA-256). `bucketId` is the SHA-256 of the key's
canonical JSON. A bucket that does not parse, or whose id is not that of its key, is not used.

The folder is internal, like those of A.6 to A.8: it may change without notice.

---

## Part B — The public index (`LIBRARY\index.json`)

### B.1 Header

```json
{
  "format": "mas.asset-index",
  "formatVersion": "1.0",
  "generator": { "name": "Cubefolio", "version": "0.6.0" },
  "generatedAt": "2026-12-01T10:42:07Z",
  "collection": {
    "id": "vanilla-current",
    "name": "Minecraft Vanilla — Current",
    "kind": "current",
    "minecraftVersion": "26.3",
    "revision": 12
  },
  "render": { "size": 512, "supersample": 4, "background": "transparent", "glint": "off" },
  "counts": {
    "total": 2412,
    "byType": { "block": 1104, "item": 742, "entity": 566 },
    "byCategory": { "blocks": 870, "items": 512 }
  },
  "assets": [ ]
}
```

`counts` counts every element of `assets`, `removed` ones included: `total` is their number,
`byType` and `byCategory` the breakdown. Cubefolio writes all types and all categories, zeros
included, in the order of B.2 and A.3; a reader accepts a partial list, as in this abridged
example.

**Sources (format 1.1, wave U6A, D-211; mods since wave U6B, D-224).** The index of a collection
rendered with resource packs or mods (A.5) is written `"formatVersion": "1.1"` and lists,
between `render` and `counts`, the sources its images are drawn from, highest priority first: the
packs, then the mods, then the game:

```json
"sources": [
  { "id": "pack-0123456789ab", "kind": "resource-pack", "name": "Faithful 64x", "sha256": "0123456789abcdef…" },
  { "id": "mod-a1c2e3f40516", "kind": "mod", "name": "Example Blocks", "sha256": "a1c2e3f405162738…" },
  { "id": "minecraft", "kind": "game", "name": "Minecraft 26.3", "sha256": null }
]
```

| Field | Type | Meaning |
|---|---|---|
| `id` | text | `minecraft` for the game's client jar; `pack-` and the first 12 hexadecimal digits of the pack's SHA-256 for a resource pack; `mod-` and the first 12 hexadecimal digits of the jar's SHA-256 for a mod. Lowercase letters, digits, `-`, `_`, `.`; unique in the list. |
| `kind` | text | `game`, `resource-pack` or `mod` (wave U6B; a Fabric or a NeoForge mod alike); an open list: read an unknown kind as a source like the others. |
| `name` | text | The game: `Minecraft <version>`; a pack: the name it was imported under; a mod: its name (`name` of its `fabric.mod.json`, else its id; for NeoForge the first `displayName` of its `neoforge.mods.toml`, else its `modId`). |
| `sha256` | text \| null | SHA-256 of the pack file (A.7) or of the mod's jar (A.8) as Cubefolio keeps it; null for the game. |

There is exactly one `game` source, the last one. The list is the collection's packs and mods at the
last integration; a pack or a mod removed from the collection stays listed, before the game, as long
as an image of the index still comes from it (a render that failed keeps its image). A file of a jar
that a mod nests is named by the jar the user imported. **An index of a collection rendered by the
game alone is still written 1.0, without `sources`, byte for byte as before the wave**; a collection
whose packs and mods are all removed goes back to 1.0 once no image comes from them any more.

The mods come after the packs: Fabric mods by descending mod id; NeoForge mods in reverse of the
order NeoForge loads them, the mod whose files win first (D-234). **Every mod of the environment is
listed, with or without a resource loader** (D-224): without one a Fabric game reads no mod's files,
so no element's `source` names a mod, and a mod source then says only that the game ran with that
mod. NeoForge always reads its mods' files (D-234).

### B.2 One element

```json
{
  "key": "inventory/minecraft:potion#swiftness",
  "id": "minecraft:potion",
  "type": "item",
  "render": "inventory",
  "category": "items",
  "variant": "swiftness",
  "variantProps": { "potion": "minecraft:swiftness" },
  "name": "Potion of Swiftness",
  "names": { "en_us": "Potion of Swiftness" },
  "path": "items/potion__swiftness.png",
  "width": 512,
  "height": 512,
  "contentBox": { "x": 96, "y": 32, "w": 320, "h": 448 },
  "transparent": true,
  "sha256": "9f2c8112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb",
  "pixelHash": "sha256:41abe8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d",
  "creative": { "in": true, "tabs": ["minecraft:food_and_drinks"], "order": 1187 },
  "maxStackSize": 1,
  "status": "active",
  "renderedWith": "26.1",
  "verifiedWith": "26.3",
  "addedIn": "26.1",
  "updatedIn": null,
  "removedIn": null,
  "legacy": null,
  "entity": null
}
```

| Field | Type | Meaning |
|---|---|---|
| `key` | text | **Unique identifier within the collection.** `<render>/<id>[#<variant>][@<camera>]`: `entity/minecraft:sheep#red@side`. The camera appears only if it is not `default`. Stable from one revision to the next. |
| `id` | text | Full Minecraft identifier, the one of the rendered version. Entities of 1.8 to 1.10.2: `minecraft:` and the registered name in lower case (`minecraft:pigzombie`); from 1.11 the registry identifier (D-171). Before 1.7.2, where the game has numeric identifiers only, the 1.7.10 registry name of the same numeric id (D-184). |
| `type` | `block` \| `item` \| `entity` | Nature of the object. A block item is a `block`. |
| `render` | `inventory` \| `blockstate` \| `entity` | Render type. |
| `category` | text | See A.3. |
| `variant` | text \| null | Variant key. |
| `variantProps` | object \| null | Dimensions of the variant, readable by programs. `null` exactly when `variant` is. |
| `name` | text | Name displayed by the game in English (`en_us`). |
| `names` | object | Names per language requested in the profile. Always contains `en_us`. |
| `path` | text | Path relative to `LIBRARY\`, with `/` separators. |
| `width`, `height` | integers | Dimensions in pixels. |
| `contentBox` | object | Bounding rectangle of the non-transparent pixels, contained in the image. |
| `transparent` | boolean | True if the image contains at least one non-opaque pixel. |
| `sha256` | text | SHA-256 fingerprint of the PNG file, 64 lowercase hexadecimal digits. |
| `pixelHash` | text | Fingerprint of the decoded pixels, independent of compression (hashed bytes: `docs/AGENT_PROTOCOL.md`, `rendered` message): `sha256:` then 64 hexadecimal digits. |
| `creative` | object \| null | Presence, tabs and order in the creative inventory. `null` for entities and block views, filled in for inventory icons. |
| `maxStackSize` | integer \| null | Stack size given by the game. `null` outside inventory icons. |
| `status` | `active` \| `removed` | `removed`: the element no longer exists in the collection's version; its image is kept. |
| `renderedWith` | text | Minecraft version that produced this file. |
| `verifiedWith` | text | Last version for which the image was verified as up to date. |
| `addedIn`, `updatedIn`, `removedIn` | text \| null | History within the collection. `removedIn` is set exactly when `status` is `removed`; an element that reappears becomes `active` again with `removedIn: null`. |
| `legacy` | object \| null | Before 1.13: `{ "numericId": 35, "meta": 14, "unlocalizedName": "tile.cloth.red" }`. |
| `entity` | object \| null | For an entity: `{ "group": "animal", "spawnable": true, "camera": "default", "pixelsPerBlock": 212.4 }`. |
| `source` | text \| null | Format 1.1, present exactly when the index lists `sources` (B.1), after `entity`: the `id` of the source the image is drawn from. Absent in an index 1.0. |

**`source` (D-211).** For each file the image depends on (the collection's resource graph, A.6), the
source whose file wins; of those, the one listed first in `sources`. `minecraft` when no pack or mod
holds any of its files. `null` when the collection knows no file for the image: entity portraits and
what the game draws by code alone; a pack may still change such an image (compare it with a
collection of the game alone, D-218). An image kept from an earlier integration (a render that
failed, an element removed from the version) keeps its `source`.

**Elements of mods (waves U6B and U6C).** A collection rendered with mods holds their elements beside
the game's: their `id` keeps the mod's namespace (`exampleblocks:marble`), their `key` and `path`
follow the same rules (a namespace other than `minecraft` is a subfolder, A.2), and their `source`
follows the rule above: the pack, mod or game whose file wins, a Fabric mod's files counting only when
the game loads the mods' resources (D-224), a NeoForge mod's always (D-234). Nothing else in the
record changes.

The order of the `assets` array is deterministic: by `render` in the order `inventory`,
`blockstate`, `entity`; then by creative order (`creative.order`), elements without one after those
that have one; then by `key`, compared character by character (UTF-16 units, no locale rule).

Same content, same file: `index.json` is written with the fields in the order of this document,
`names` with `en_us` first then by language code, `variantProps` by dimension name, a two-space
indentation and a final line break.

### B.3 Format compatibility rules

| Change | Effect on `formatVersion` | Consumer's duty |
|---|---|---|
| Adding an optional field | Minor (`1.0` → `1.1`) | Ignore unknown fields |
| Adding a value to an extensible enumeration (`category`, `entity.group`) | Minor | Treat an unknown value as `other` |
| Removing or renaming a field, changing its meaning or type | **Major** (`2.0`) | Refuse to read an unknown major, with a clear message |

Only `category` and `entity.group` are extensible by a minor; a new value of `type`, `render` or
`status` would be a major. A `1.0` that carries an unknown value is invalid. The `kind` of a source
(B.1) is an open list from its first minor: a reader keeps an unknown kind as it is.

Minor 1.1 (wave U6A) adds the optional `sources` (B.1) and `source` (B.2); a reader of 1.0 ignores
them and reads the rest unchanged. In a 1.1 index, `sources` and `source` go together: with
`sources`, every element has a `source` (a listed id, or null); without, none has one. Wave U6B adds
the source kind `mod` without a new minor: the kind was open from 1.1.

A major never arrives without: a note in `CHANGELOG.md`, an update of this document, a new SDK
version able to read both the old and the new format, and a migration tool for existing libraries.

---

## Part C — The exports

An export produces a **self-contained** folder (or a ZIP), readable without the application. It
never modifies the library: it reads only `LIBRARY\index.json` and the images of `LIBRARY\` from
the last integrated revision, never the staging area. An export during a generation is therefore
allowed.

**Contract 1.0 frozen on 28 November 2026** (D-97): `mas.asset-index` 1.0, `mas.sprite-sheets` 1.0
and `mas.export` 1.0, schemas `asset-index-v1`, `sprite-sheets-v1` and `export-manifest-v1`. Any
change follows B.3.

### C.1 Export profiles

Schema: `ExportProfileSchema` (`packages/contracts/src/exportProfile.ts`).

| Field | Values | Default |
|---|---|---|
| `name` | Lowercase letters, digits and hyphens (48 at most) | — |
| `label` | Free text \| null | null |
| `size` | Target size in pixels (16 to 2,048), or `source` | `source` |
| `sizes` | Optional (D-154): 2 to 9 sizes, each in pixels or `source`, each once; `size` then stays `source`; refused with `sprites` | Absent: one size |
| `layout` | `category` \| `flat` \| `type` (see C.2) | `category` |
| `include` | `types`, `renders`, `categories` (null: all), `statuses` (`active`, `removed`), `variants` (boolean) | Everything `active`, variants included |
| `formats` | Among `png`, `json`, `csv`, `sprites`, `catalogue`; `json`, `csv` and `catalogue` require `png` | `png`, `json` |
| `zip` | Boolean | No |
| `sprites` | `{ "tile": 64, "columns": 32, "maxSheetSize": 4096, "groupBy": "render" }`, given exactly when `formats` contains `sprites`; `tile × columns ≤ maxSheetSize`; `groupBy` is `render`, `type` or `none` | null |
| `languages` | Languages of the names kept in `names` (`en_us` always) \| null | null: those of the collection |

Built-in profiles:

| Profile | Settings | Use |
|---|---|---|
| `launcher` | 256 px, PNG + JSON | Launcher interface |
| `herald` | 512 px, PNG + JSON | Herald |
| `archive` | Source size, PNG + JSON + CSV, ZIP | Preservation |
| `web` | 128 px, PNG + JSON + catalogue | Sites and tools |
| `sprites-64` | 64 px, PNG + JSON + 64 px tile sheets on 32 columns (`maxSheetSize` 8,192, grouped by render) | Shopping District icon chain |

Personal profiles live in `settings.json`, under `exports.profiles` (100 at most, unique names,
never the name of a built-in profile). They are managed in Settings or read with
`mas export profiles list|show`.

**Downscaling** (D-92). Alpha-weighted (premultiplied) area average: when the size ratio is an
integer, it is the exact block average (no dark fringe, as in the launcher's current chain);
otherwise, the same area average serves as resampling. Size equal to the source: file copied as is.
Never upscaling: a size (or a sheet tile) larger than the source is refused before any write
(`upscale`), with the resolution to regenerate.

**Several sizes** (D-154). A profile with `sizes` (or an export asked with `--sizes`, or the window's
choice of sizes) writes each size to its own folder (C.2). Every size is derived from the master
image of `LIBRARY\` directly, one element at a time (the image is read once, each size is computed
from it, written, then dropped: the memory used does not grow with the collection), and the
dimensions written in each reduced PNG are checked against the side the contract gives
(`fittedSize`). The usual sizes are 16, 32, 48, 64, 128, 256, 512, 1,024 and
2,048 px; from a master of 128 px, 64, 32 and 16 px are exact block averages, while 48 px is a
resampling (a warning says so when the collection is created).

### C.2 Contents of an export

```text
<export>\
├── export.json                  Manifest (mas.export 1.0; 1.2 with an environment), written last
├── index.json                   Same format as B: exported elements, export paths and sizes
├── index.csv                    If `csv`
├── schema\
│   ├── asset-index-v1.schema.json
│   ├── export-manifest-v1.schema.json
│   └── sprite-sheets-v1.schema.json      If `sprites`
├── blocks\ items\ entities\ …   PNG, according to layout
├── sheets\                      If `sprites`
│   ├── inventory-0.png
│   └── sprites.json
└── catalogue.html               If `catalogue`: self-contained thumbnail board
```

**`export.json`** (`ExportManifestSchema`, schema `export-manifest-v1`): `format` `mas.export`,
`formatVersion`, `generator`, `exportedAt`, `collection` (as in the index), `sourceIndexSha256`
(fingerprint of the `LIBRARY\index.json` that was read, hence of the exported revision), `profile`
(as used), `scope` (`collection`, `categories` with their list, or `keys` with their count), `size`
(side of the exported images), `counts` (`assets`; `files` and `bytes`: files of the export
excluding `export.json`, and their size) and `contents` (paths of `index.json`, `index.csv`,
`sheets/sprites.json`, `catalogue.html`, or null, and of the copied schemas).

**The environment** (`mas.export` 1.2, wave U7, D-238). The export of a collection that renders with
resource packs or mods (A.5) adds `environment` after `contents`:

```json
"environment": {
  "modLoader": "fabric",
  "resourcePacks": [{ "sha256": "<64 hex digits>", "name": "Faithful 32x" }],
  "mods": [{ "sha256": "<64 hex digits>", "name": "Ruby Tools" }]
}
```

`resourcePacks` are top first (the first wins), `mods` in SHA-256 order (a set: the loader orders
them), each with the name `collection.json` keeps; `modLoader` is `fabric` or `neoforge` with mods,
null without mods. An environment always has packs or mods. Such an export is written
`"formatVersion": "1.2"`, whatever its sizes. The export of a collection of the game alone writes no
`environment` and stays 1.0 (one size) or 1.1 (several sizes), byte for byte as before wave U7: its
copy of `schema\export-manifest-v1.schema.json` is the schema of 1.1 exactly
(`exportManifestSchemaText(false)`). Only an export with an environment copies the published schema,
which has the optional `environment` (`exportManifestSchemaText(true)`).

**An export of several sizes** (`mas.export` 1.1, D-154):

```text
<export>\
├── export.json                  Manifest (mas.export 1.1), written last
├── schema\                      asset-index-v1, export-manifest-v1
├── 16px\                        One folder per size, ascending
│   ├── index.json               If `json`: the elements at 16 px (format B)
│   ├── index.csv                If `csv`
│   ├── catalogue.html           If `catalogue`
│   └── blocks\ items\ …         PNG, according to layout
├── 32px\ …
└── 128px\ …
```

Each `<N>px\` folder opens like an export of one size (the SDK's `openLibrary` takes it; it has no
`export.json` of its own). `export.json` gains `sizes` (the sides, ascending; `size` is the largest)
and `contents.sizes` (one entry per size: `size`, `folder`, and the paths of its `index`, `csv` and
`catalogue`, or null); its root `contents.index`, `csv`, `catalogue` and `sprites` are null.
`counts.assets` counts the elements once; `files` and `bytes` count every file but `export.json`.
Sprite sheets keep a profile of one size. **An export of one size is unchanged**: it is still
written `mas.export` 1.0, without `sizes`, and its images, lists, catalogue and sprite sheets are
the same bytes as before. Only the copy of `schema\export-manifest-v1.schema.json` gains the optional
1.1 fields, and `counts.bytes` grows by as much.

**`index.json` of the export**: format B, valid for `asset-index-v1`. It contains only the
exported elements (profile filters and user choice), in the order of B.2, with `path`, `width`,
`height`, `contentBox`, `sha256` and `pixelHash` of the exported image; `counts` recomputed;
`names` reduced to the profile's `languages` when it gives some. The rest comes from the library,
`render` included: it describes the game's rendering (`render.size` is for example 512 in a 256 px
`launcher` export). The size of the exported images is read from `width` and `height` of each
element, and from `size` in `export.json` (`profile.size` is `source` for the `archive` profile).
The `sources` of the library's index and the `source` of each element are kept (D-211): the
exported index is 1.1 exactly when the library's is, and it lists the sources whole even when the
exported elements name only some of them. An export of a collection rendered by the game alone
writes the same `index.json` as before the wave, byte for byte; its copy of
`schema\asset-index-v1.schema.json` is the schema of 1.1 (with the two optional fields), so that one
file, and `counts.bytes` of `export.json`, differ from an export made before the wave.

**Layouts** (D-96): `category`, the library path (`blocks/diamond_block.png`); `type`, `blocks/`,
`blockstates/`, `items/` and `entities/` followed by the library file name; `flat`, the library
path with every `/` turned into `.` (`blocks.diamond_block.png`). Two equal paths, ignoring case:
refused before any write.

**Writing** (D-93): into a neighbouring temporary folder, then switched by renaming; an
interrupted export leaves no folder that looks valid. Destination absent or empty: written.
Destination that contains a previous export: replaced only on explicit request. The old one is
first moved aside (`<name>.replaced-<YYYYMMDD-HHMMSS>`), then sent to the Windows Recycle Bin if
it is on a fixed local drive; otherwise (network, removable, refusal by Windows) it stays aside.
Never a permanent deletion. Any other content: refused, never mixed. Free space is checked
beforehand. A destination inside the library or containing it is refused, whether the given names
show it or the real paths reveal it (junction, link, short name, `subst` drive). The same goes for
the user's Minecraft folder (I-3, D-110): a destination that is that folder, lies inside it or
contains it is refused before any write, with the code `destination-in-minecraft`, in the
application as with `mas export run` and `--dry-run`. A missing image, or one whose fingerprint
does not match the index, makes the export refuse, with the list and a pointer to
`mas library verify`, unless the index changed in the meantime: then it is `source-changed` (an
integration took place).

**ZIP** (D-94): a single file `<destination>.zip`, whose root has the contents above; written as a
stream, PNGs stored, texts compressed, names in UTF-8; no ZIP64 (65,534 entries and 4,294,967,294
bytes at most).

### C.3 CSV

UTF-8 with BOM, comma separator, CRLF line endings, one header row then one row per element,
columns in this order:

```text
key,id,type,render,category,variant,name,path,width,height,sha256,minecraftVersion,
creativeTabs,creativeOrder,maxStackSize,status,renderedWith,legacyNumericId,legacyMeta
```

`creativeTabs` joins the tabs with `|`. A missing value (null) is an empty field. A field that
contains a comma, a quote or a line break is enclosed in quotes, with its quotes doubled
(RFC 4180).

### C.4 Sprite sheets (`sheets\sprites.json`)

Schema: `SpriteSheetsSchema` (`packages/contracts/src/spriteSheets.ts`), published as
`sprite-sheets-v1`.

```json
{
  "format": "mas.sprite-sheets",
  "formatVersion": "1.0",
  "tile": 64,
  "columns": 32,
  "sheets": [
    { "file": "inventory-0.png", "group": "inventory", "width": 2048, "height": 2496, "count": 1234 }
  ],
  "sprites": {
    "inventory/minecraft:diamond_block": { "sheet": 0, "index": 17, "x": 1088, "y": 0, "w": 64, "h": 64 }
  }
}
```

- Square tiles, no margin, laid out left to right then top to bottom, in index order. `index` is
  the tile number within its sheet (`sheet`: rank in `sheets`);
  `x = (index mod columns) × tile`, `y = ⌊index / columns⌋ × tile`.
- A sheet is `columns × tile` wide and `⌈count / columns⌉ × tile` high, without exceeding
  `maxSheetSize`; beyond that, a following sheet of the same group is created.
- Groups (`groupBy`, D-96): `render`, by render (`inventory`, `blockstate`, `entity`, the default);
  `type`, by type (`block`, `item`, `entity`); `none`, a single series, whose group is named
  `all`. Files `<group>-<n>.png`, `n` from 0. Any other value is refused.

---

## Part D — Integration contract: Hemisphere launcher and Herald

### D.1 What the contract guarantees

1. `LIBRARY\index.json` and every export `index.json` conform to the `asset-index-v1` schema.
2. Every `path` of the index exists, is a valid RGBA PNG with the announced dimensions, and its
   fingerprint matches.
3. `key` is unique and stable: an element keeps its key as long as it exists in the game under the
   same identifier and the same variant.
4. A collection is never visible in an intermediate state: the index is replaced in one go at the
   end of an integration.
5. Consumers need neither the application, nor Minecraft, nor Java.

### D.2 What consumers must do

- Read `formatVersion` and refuse an unknown major.
- Find images by `path`, never by naming convention.
- Identify an element by `key` (or by `id` + `variant`), never by file name.
- Ignore unknown fields.
- Handle `status: "removed"` according to their needs (hide it or keep it).

### D.3 Two ways to consume

| Method | When | How |
|---|---|---|
| **Versioned export inside the consumer project** (recommended) | Launcher, Herald: they embed their icons at build time | Export with the wanted profile, copied or transformed by the consumer's build script |
| Direct reading of the library | Internal tools on the same machine | Point at `collections\<id>\LIBRARY\` |

An export is made from the application (a collection's page or the explorer selection, "Export"
button) or on the command line:

```text
mas export run --collection <id> --profile <name> --out <folder> [--library <folder>] [--zip] [--replace] [--dry-run] [--json]
mas export profiles list [--json]
mas export profiles show <name> [--json]
```

`<folder>` must be absent or empty; its parent folder must exist. `--replace` replaces a previous
export (a folder or a ZIP that carries an `export.json`): the old one is **moved** aside under the
name `<name>.replaced-<YYYYMMDD-HHMMSS>`, then sent to the Recycle Bin if it is on a fixed local
drive, otherwise left aside (D-93); it is never permanently deleted. `--dry-run` writes nothing
and says what would be exported, or why it is not possible. Exit codes: 0 success, 1 export
impossible or failed, 2 wrong usage, 130 interruption (Ctrl+C). The command line exports a whole
collection, filtered by the profile; the application also exports one or several categories, or
the explorer selection. Details: `packages/cli/README.md`.

### D.4 The SDK (`@mas/sdk`, `packages/sdk`)

A read-only TypeScript library with **no runtime dependency** (D-95): `node:fs`,
`node:fs/promises` and `node:path` only, Node.js 24 or newer. It imports neither the engine nor
`@mas/contracts` (its types are written by hand, and a test checks them against the zod schemas).
The `packages/sdk` folder can be copied as is into another repository as long as the projects
share no npm registry.

```ts
import { openLibrary } from '@mas/sdk'

// The LIBRARY folder of a collection, or an export folder.
const lib = await openLibrary('C:/…/exports/launcher-26.3')
lib.minecraftVersion                         // "26.3"
lib.formatVersion                            // "1.0"
lib.export?.profile.name                     // "launcher" (null for a LIBRARY folder)
lib.get('inventory/minecraft:oak_log')       // one element by its key, or undefined
lib.icon('minecraft:potion', 'water')        // inventory icon of an item (inventory render)
lib.blockView('minecraft:oak_log')           // block view (blockstate render)
lib.entity('minecraft:sheep', 'black')       // portrait of an entity (entity render)
lib.variantsOf('minecraft:potion', 'inventory') // all the variants of an identifier
lib.filter({ type: 'item', creativeTab: 'minecraft:combat', status: 'active' })
lib.filter({ render: 'entity', entityGroup: ['animal', 'aquatic'] })
lib.resolve(asset)                           // absolute path of the PNG, always inside the folder
const sheets = await lib.sprites()           // sheets/sprites.json, absolute PNG paths; null without sheets
```

What `openLibrary` does:

- reads `index.json` (schema `asset-index-v1`), and `export.json` if it exists (schema
  `export-manifest-v1`); `sprites()` reads `sheets/sprites.json` (schema `sprite-sheets-v1`) on
  demand;
- refuses a file of another format or of an unknown major (`SdkFormatError`, whose message and
  `neededSdk` field say which SDK to take, for example `2.x`), invalid content
  (`SdkValidationError`, which names the file and the field) and any path that would leave the
  folder (`SdkPathError`); ignores unknown fields and reads any minor of major 1 (B.3);
- if given the folder of a collection instead of its `LIBRARY`, the error message says so;
- since SDK 1.1.0 (D-154), reads `sizes` and `contents.sizes` of `export.json` 1.1 and the
  `profile.sizes` of an export profile; given the root of an export of several sizes, which has no
  `index.json`, it throws a message that names the `<N>px` folders to open, each of which opens
  like an export of one size;
- since SDK 1.2.0 (D-211), reads `sources` and each element's `source` of an index 1.1 (`lib.sources`,
  `asset.source`, `lib.sourceOf(asset)`; a `source` that names no listed source is refused); both are
  absent for an index 1.0. SDK 1.0.0 and 1.1.0 read an index 1.1 and ignore the two fields;
- since SDK 1.3.0 (D-224), lists the source kind `mod` among the known kinds (`ASSET_SOURCE_KINDS`);
  SDK 1.2.0 already reads a mod source, as any source of an unknown kind;
- since SDK 1.4.0 (D-238), reads `environment` of `export.json` 1.2 (`ExportEnvironment`: `modLoader`,
  `resourcePacks`, `mods`); it refuses an empty environment, a loader without mods or mods without a
  loader, a SHA-256 that is not 64 lowercase hex digits and an empty name, and keeps a loader it does
  not know. Older 1.x SDKs read a 1.2 export and ignore the field.

It does not verify the images' fingerprints (that is the job of `mas library verify`). It never
leaves the folder, even through a link: the real path (symbolic links and junctions followed) of
each file it reads (`index.json`, `export.json`, `sprites.json`) and of each path it returns
(`resolve`, `absolutePath` of the sheets) must stay inside the real path of the given folder,
otherwise `SdkPathError`. A link that stays inside the folder is followed, and the given folder may
itself be a link. A link changed between this check and the caller's read is not detected.
Standalone functions: `readAssetIndex`, `readSpriteSheets` and `readExportManifest` check an object
that was already read; `isSafeRelativePath` checks a path. The SDK publishes the types
(`AssetIndex`, `Asset`, `SpriteSheets`, `ExportManifest`, `ExportProfile`…), the constants
(`SDK_VERSION`, `SUPPORTED_FORMAT_MAJOR`, `FORMATS`, `FILES`) and a copy of the three public JSON
schemas in `packages/sdk/schemas/` (a test checks that it is identical to the schemas of
`packages/contracts/schemas/`).

**SDK version**: its major is that of the formats it reads (D-98). `@mas/sdk` 1.x reads formats
1.x; a 2.0 format will require `@mas/sdk` 2.x.

### D.5 Migrating the launcher's current chain

Today, `tools/sd/build-items.ts` reads the old "Minecraft Texture Library". Mapping table to make
it read a MAS library:

| Old library | MAS library |
|---|---|
| `Images\<Creative tab>\<id>[__variant].png` | `asset.path` read from the index (stop walking the folders) |
| `.mctal\inventories\<latest>.json` | `LIBRARY\index.json`, elements where `render` is `inventory` |
| `game_version` | `collection.minecraftVersion` |
| `entries[].key` | `asset.key` |
| `entries[].item` | `asset.id` |
| `entries[].variant` | `asset.variant` |
| `entries[].tabs` | `asset.creative.tabs` |
| `entries[].in_creative` | `asset.creative.in` |
| `entries[].creative_order` | `asset.creative.order` |
| `entries[].names.en_us` | `asset.name` (or `asset.names.en_us`) |
| Stack size guessed by regular expressions | `asset.maxStackSize`, given by the game |
| `.mctal\entities\inventories` + `Entities` folder | Elements where `render` is `entity` |
| Sellable creature categories (animals, aquatic, monsters, villagers, golems) | `asset.entity.group` |
| 512 → 64 downscaling weighted by opacity | `sprites-64` export profile, or `size: 64` |
| Creature identifier `entity:<name>` | Stays a launcher convention, built from `asset.id` |

The launcher's business rules (items excluded from the Shopping District, variants that share the
image of their item, compound names) stay in the launcher: MAS provides the data, not these rules.

Wave 09 delivered an executable example of this migration, without modifying the launcher's
repository:

```text
node packages/sdk/examples/hemisphere-sd.ts <folder of a sprites-64 export> <output folder>
```

It reads the export with `@mas/sdk` alone and writes `items.json` + `items.png` (inventory icons)
and `creatures.json` + `creatures.png` (portraits of the sold creature groups), each of the form
`{ game, tile, columns, items: [{ id, name, tab, stack, tile }] }`. The PNGs are copies of the
export's sheets (`sheets/inventory-0.png`, `sheets/entity-0.png`) and `tile` is the number of the
cell in that sheet, as `sheets/sprites.json` gives it. The launcher's rules (excluded identifiers,
hidden tabs, variants sharing an image, sold groups) are example parameters
(`EXAMPLE_LAUNCHER_RULES`), not MAS rules. The example expects a single sheet per list: an
inventory sheet that exceeded `maxSheetSize` would give two, and the example would refuse it with
a clear message.

### D.6 Contract version

**Contract 1.0 frozen on 28 November 2026** (D-97). It covers the three public formats: the index
(`mas.asset-index` 1.0, part B), the export manifest (`mas.export` 1.0, C.2) and the sprite sheets
(`mas.sprite-sheets` 1.0, C.4), whose schemas are published in `packages/contracts/schemas/` and
copied into every export (`schema/` folder). A regression test, since retired (D-137),
refused any change to these three schemas as
long as their version has not changed. Any change follows B.3: adding an optional field makes a
minor (1.1), which SDK 1.x reads; any incompatible change makes a major (2.0), with a new `-v2`
schema and an SDK 2.x.

**Minor 1.1 (wave U3, D-153 and D-154).** `collection.json` 1.1 adds the optional `profile.sizes`
(A.5) and `export.json` 1.1 adds the optional `sizes` and `contents.sizes` (C.2); both are written
1.1 only when they hold several sizes, and 1.0 otherwise, as before (C.2). The schema
`export-manifest-v1` gains these optional fields; the index and the sprite sheets are unchanged.

**Minor 1.1 of the index (wave U6A, D-210, D-211).** `index.json` 1.1 adds the optional `sources`
(B.1) and `source` (B.2), written only for a collection rendered with resource packs; an index of
the game alone stays 1.0, byte for byte. The schema `asset-index-v1` gains these optional fields (so
the copy every export carries changes, C.2); `@mas/sdk` 1.2.0 reads them, older 1.x SDKs ignore them.
`collection.json` 1.1 also holds `profile.resourcePacks` (A.5), and the internal files gain
`resource-graph.json` 1.1 (A.6) and the pack records `mas.resource-pack` 1.0 (A.7). The export
manifest and the sprite sheets are unchanged.

**Minor 1.2 of collection.json (wave U6B, D-219 to D-224).** `collection.json` 1.2 adds the optional
`profile.mods` (A.5), written only for a collection rendered with Fabric mods; a version that writes
1.1 reads it and refuses to change it (`newer-format`). The index and the resource graph keep their
1.1, written for packs or mods, and gain the source kind `mod` (B.1); the schema `asset-index-v1` is
unchanged. The internal files gain the mod records `mas.mod` 1.0 (A.8). The export manifest and the
sprite sheets are unchanged.

**Minor 1.3 of collection.json (wave U6C, D-230, D-231).** `collection.json` 1.3 adds the optional
`profile.modLoader` (A.5), written only for a collection rendered with NeoForge mods; a collection
with Fabric mods is still written 1.2, and a version that writes 1.2 reads a 1.3 collection and
refuses to change it (`newer-format`). The internal files gain the NeoForge mod records `mas.mod` 1.1
(A.8). The index, the resource graph (a NeoForge mod is a source of kind `mod`, as a Fabric one), the
export manifest and the sprite sheets are unchanged: the schema `asset-index-v1` and the SDK do not
change.

**Minor 1.2 of export.json (wave U7, D-238).** `export.json` 1.2 adds the optional `environment`
(C.2), written only for a collection rendered with resource packs or mods. The schema
`export-manifest-v1` gains it, and is copied with it only into such an export, so an export of the
game alone keeps every byte. `@mas/sdk` 1.4.0 reads it; older 1.x SDKs ignore it. The internal files
gain `update-plan.json` 1.1 (A.6) and the render cache buckets `mas.render-cache-bucket` 1.0 (A.9).
The index, the resource graph and the sprite sheets are unchanged.

| File | Versions written | Newer minor when |
|---|---|---|
| `collection.json` (A.5) | 1.0, 1.1, 1.2, 1.3 | 1.1: several sizes (D-153) or resource packs (D-210); 1.2: Fabric mods (D-219); 1.3: NeoForge mods (D-231) |
| `index.json` (B) | 1.0, 1.1 | 1.1: the images come from resource packs or mods (D-211, D-224) |
| `export.json` (C.2) | 1.0, 1.1, 1.2 | 1.1: several sizes (D-154); 1.2: resource packs or mods (D-238) |
| `sheets/sprites.json` (C.4) | 1.0 | — |
| `library.json` (A.4), `history.json` (A.6) | 1.1 (a 1.0 file stays 1.0 until its first change) | at every write (D-139, D-121) |
| `resource-graph.json` (A.6) | 1.0, 1.1 | 1.1: resource packs or mods (D-211, D-224) |
| `<data>\environments\packs\<sha256>.json` (A.7) | 1.0 | — |
| `<data>\environments\mods\<sha256>.json` (A.8) | 1.0, 1.1 | 1.1: a NeoForge mod (D-230) |
| `update-plan.json` (A.6) | 1.0, 1.1 | 1.1: the preview checked images served by the shared render cache (D-235) |
| `<data>\render-cache\buckets\<bucketId>.json` (A.9) | 1.0 | — |

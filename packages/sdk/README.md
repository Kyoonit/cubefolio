# @mas/sdk

Read-only access to a Cubefolio library (the `LIBRARY/` folder of a collection) or to an export
folder, for the Hemisphere launcher, Herald and any build script. The format, the guarantees and the
duties of consumers are described in [`docs/ASSET_FORMAT.md`](../../docs/ASSET_FORMAT.md) (parts B, C
and D), which is authoritative.

- **No runtime dependency** (D-95): the SDK only uses `node:fs/promises`, `node:fs` (for
  `realpathSync.native`) and `node:path`. No zod, no `@mas/contracts`, no `@mas/core`, nothing
  native. `@mas/contracts` is only a development dependency, for the tests.
- **Read-only**: the SDK never writes anything and never reads outside the folder it is given, even
  through a symbolic link or a junction (see "Checks on opening").
- **Formats read**: `mas.asset-index`, `mas.sprite-sheets` and `mas.export`, major 1 (any minor
  `1.x`). SDK version: **1.4.0** (1.1: exports of several sizes, D-154; 1.2: the sources of the
  images, index 1.1, D-211; 1.3: the source kind `mod`, Fabric mods, D-224; 1.4: the `environment` of
  `export.json` 1.2, D-238). The SDK's major follows
  the major of the formats it reads: `@mas/sdk 2.x` will read `2.x` formats.

## Installation

Node 24 or newer: it runs the TypeScript sources directly (types are erased at load time). The SDK
needs no build step.

**By copying the folder** (recommended while the projects do not share an npm registry): copy
`packages/sdk/src/` and `packages/sdk/schemas/` into the consumer repository, for example under
`vendor/mas-sdk/`, then import the entry file:

```ts
import { openLibrary } from './vendor/mas-sdk/src/index.ts'
```

**By local dependency**: in the consumer's `package.json`,

```json
{ "dependencies": { "@mas/sdk": "file:../cubefolio/packages/sdk" } }
```

then `npm install`. npm creates a symbolic link to the folder: Node loads the sources from their real
location. A tool that would copy the package into `node_modules` (Node refuses to strip types there)
needs a bundler (Vite, esbuild, tsx); the sources only use erasable TypeScript syntax.

The public JSON schemas are provided as exact copies: `@mas/sdk/schemas/asset-index-v1.schema.json`,
`sprite-sheets-v1.schema.json`, `export-manifest-v1.schema.json` (a test compares them byte for byte
with the published schemas of `packages/contracts/schemas/`).

## Usage

```ts
import { openLibrary } from '@mas/sdk'

// The LIBRARY/ folder of a collection, or an export folder
const lib = await openLibrary('C:/…/collections/vanilla-current/LIBRARY')

lib.formatVersion                             // "1.0"
lib.minecraftVersion                          // "26.3"
lib.collection                                // { id, name, kind, minecraftVersion, revision }
lib.assets                                    // all elements, in index order
lib.export                                    // export.json of an export, null for LIBRARY/

lib.get('inventory/minecraft:diamond_block')  // by key, or undefined
lib.icon('minecraft:potion', 'swiftness')     // inventory icon (inventory render)
lib.blockView('minecraft:oak_stairs')         // block view (blockstate render)
lib.entity('minecraft:sheep', 'red')          // entity portrait, default camera
lib.variantsOf('minecraft:potion')            // all variants (and cameras) of an identifier
lib.variantsOf('minecraft:sheep', 'entity')   //   … of a single render type
lib.filter({ type: 'item', creativeTab: 'minecraft:combat' })
lib.filter({ entityGroup: ['animal', 'aquatic'], status: 'active' })
lib.resolve(asset)                            // absolute path of the PNG, always inside the folder
await lib.sprites()                           // sheets/sprites.json, absolute paths of the sheets, or null
lib.sources                                   // index 1.1: the packs, the mods, then the game; null for the game alone
lib.sourceOf(asset)                           // the source its image is drawn from, or null
```

`filter` accepts `type`, `render`, `category`, `creativeTab`, `status` and `entityGroup`; each
criterion takes a value or a list (any one of them is enough); the given criteria combine; with no
criterion, everything is kept. Removed elements (`status: "removed"`) are in `assets`: each consumer
decides whether to hide them (`filter({ status: 'active' })`).

Elements, lists and returned objects are frozen (`Object.freeze`). Public types: `AssetIndex`,
`Asset`, `SpriteSheets`, `ExportManifest`, and their parts (`AssetCreative`, `AssetEntity`,
`AssetSource`, `SpriteSheet`, `Sprite`, `ExportProfile`, `ResolvedSpriteSheets`…). The functions `readAssetIndex`,
`readSpriteSheets` and `readExportManifest` validate a value that was already read.

## Reading rules (D.2, B.3)

| Format rule | What the SDK does |
|---|---|
| Read `formatVersion` and refuse an unknown major | `format` and major checked first, for `index.json`, `export.json` and `sheets/sprites.json`: `SdkFormatError`, whose message says which SDK to take (`Take @mas/sdk 2.x…`, property `neededSdk`) |
| Ignore unknown fields | Read without error and absent from the returned objects |
| Unknown value of an extensible enumeration (`category`, `entity.group`): treat it as `other` | Kept as is (open types: `'block' \| 'item' \| 'entity' \| (string & {})`); the known values are exported (`ASSET_CATEGORIES`, `ENTITY_GROUPS`…) so the consumer decides |
| Find images by `path`, never by naming convention | `resolve(asset)` |
| Identify an element by `key` (or `id` + `variant`) | `get`, `icon`, `blockView`, `entity` |

Checks on opening: required fields present and of the right type (`SdkValidationError`, which names
the file and the field, for example `index.json: assets[3].width must be an integer of at least 1`),
duplicate key refused. Paths in the index, the sheets and `export.json`: relative, separated by `/`,
with no `..`, `.` or empty segment, no absolute path, drive letter, `\`, character refused by Windows
or device name (`con`, `nul`…); otherwise `SdkPathError`. `resolve` re-checks the path and never
leaves the given folder.

Symbolic links and junctions: `openLibrary` takes the real path of the given folder (which can itself
be a link). Before reading `index.json`, `export.json` or `sheets/sprites.json`, and before returning
a path (`resolve(asset)`, `absolutePath` of the sheets), the SDK takes the real path of the target
(or of its nearest existing parent folder, if it does not exist yet): if it leaves the real path of
the folder, it is an `SdkPathError` ("leads out of the folder through a link or a junction"). A link
or junction that stays inside the folder is followed. Returned paths stay written under the folder as
it was given (`lib.dir`), not under its real path.

All errors inherit from `SdkError` (property `file`, relative to the given folder).

## Exports of several sizes (mas.export 1.1)

An export of several sizes (D-154) has `export.json` 1.1 at its root and one folder per size,
ascending (`16px/`, `32px/`...), each holding the images of that size and, when the profile asked for
them, its own `index.json`, `index.csv` and `catalogue.html`. The root has no `index.json`:
`openLibrary(root)` throws an `SdkError` whose message names the folders to open. Each folder opens
like an export of one size (its paths are relative to it; `lib.export` is null, the folder has no
`export.json` of its own):

```ts
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { openLibrary, readExportManifest } from '@mas/sdk'

const manifest = readExportManifest(JSON.parse(await readFile(path.join(root, 'export.json'), 'utf8')), 'export.json')
manifest.sizes                                // [16, 32, 64], absent for an export of one size
manifest.contents.sizes                       // [{ size: 16, folder: '16px', index: '16px/index.json', csv, catalogue }, ...]
const icons16 = await openLibrary(path.join(root, '16px'))
```

`readExportManifest` reads `sizes` (ascending, the last one being `size`), `contents.sizes` (one
entry per size, in the same order, safe paths) and `profile.sizes` when they are present; an export of
one size keeps the 1.0 layout and has none of them (the properties are absent, not null).

## Collections rendered with resource packs (mas.asset-index 1.1)

A collection rendered with resource packs (wave U6A, D-211) writes an `index.json` 1.1: `sources`
lists the sources of its images, highest priority first, the game last (`id`, `kind`, `name`,
`sha256`; kinds `resource-pack` and `game`, an open list), and each element names its `source`: the
id of the source whose file wins among the files its image depends on, or null when the collection
knows no file for it (entity portraits, what the game draws by code alone; a pack may still change
it). A collection rendered by the game alone keeps an index 1.0, with neither field.

```ts
lib.sources                                   // [{ id: 'pack-0123456789ab', kind: 'resource-pack', name, sha256 }, …, { id: 'minecraft', kind: 'game', … }]
lib.get('inventory/minecraft:stone')?.source  // 'pack-0123456789ab'
lib.sourceOf(asset)?.name                     // 'Magenta', or null
```

`readAssetIndex` reads `sources` (at least one, each id once, the kind kept as written) and, when
they are present, the `source` of every element (null or a listed id; otherwise
`SdkValidationError`). In an index without `sources`, a `source` field is unknown and ignored, and
neither property is on the returned objects (absent, not null). An older SDK (1.1.0 or 1.0.0) reads
an index 1.1 as well: it ignores both fields, as it ignores any unknown field.

## Collections rendered with Fabric mods (SDK 1.3.0)

A collection rendered with Fabric mods (wave U6B, D-224) writes the same `index.json` 1.1, with
sources of the kind `mod` between the packs and the game: `id` is `mod-` and the first 12
hexadecimal digits of the SHA-256 of the mod's jar, `name` the mod's name, `sha256` the jar's. A
collection with mods and no pack lists its mods and the game. The elements a mod adds keep its
namespace (`exampleblocks:marble`) and are read like the game's: `lib.icon('exampleblocks:marble')`,
`lib.filter(…)`, `lib.resolve(asset)` (their images sit in a subfolder named after the namespace,
read from `path` as always).

```ts
lib.sources?.filter((source) => source.kind === 'mod')   // the mods, highest priority first
lib.sourceOf(lib.icon('exampleblocks:marble') ?? {})      // { id: 'mod-a1c2e3f40516', kind: 'mod', name: 'Example Blocks', … }
```

SDK 1.3.0 adds `mod` to `ASSET_SOURCE_KINDS`, the known kinds; nothing else changes in what it reads.
SDK 1.2.0 already reads these indexes: it keeps a kind it does not know as written.

## The environment of an export (mas.export 1.2, SDK 1.4.0)

The export of a collection rendered with resource packs or mods (wave U7, D-238) writes
`export.json` 1.2, with `environment`: `modLoader` (`fabric`, `neoforge`, or null without mods; a
loader the SDK does not know is kept as written), `resourcePacks` top first (the first wins) and
`mods` in SHA-256 order, each `{ sha256, name }`. The export of a collection of the game alone has no
`environment` and stays 1.0 or 1.1.

```ts
const environment = lib.export?.environment                 // undefined for the game alone
environment?.resourcePacks.map((pack) => pack.name)         // ['Faithful 32x']
environment?.modLoader                                      // 'fabric' | 'neoforge' | null
```

`readExportManifest` refuses (`SdkValidationError`) an empty environment, a loader without mods, mods
without a loader, a SHA-256 that is not 64 lowercase hexadecimal digits and an empty name; it ignores
unknown fields and freezes the values. Types: `ExportEnvironment`, `ExportEnvironmentEntry`,
`ModLoader`. SDK 1.3.0 and older read a 1.2 export as well and ignore the field.

## Example: the launcher's icon chain

`examples/hemisphere-sd.ts` produces, from an export of the `sprites-64` profile, the Shopping
District lists in the shape the launcher reads, and their tile sheets:

```text
node packages/sdk/examples/hemisphere-sd.ts <export folder> <output folder>
```

```text
items.json + items.png          inventory icons    { game, tile, columns, items: [{ id, name, tab, stack, tile }] }
creatures.json + creatures.png  entity portraits   same shape
```

The PNGs are copies of the export's sheets (`sheets/inventory-0.png`, `sheets/entity-0.png`); `tile`
is the number of the tile in its sheet, as given by `sheets/sprites.json`. The index provides the
names, the creative tabs (`creative.tabs`), the creative inventory order (`creative.order`), the
stack size (`maxStackSize`), the entity group (`entity.group`) and the variants. The launcher's
business rules (excluded items, hidden tabs, fallback tab, variants that share their item's image,
creatures sold) are **example parameters**, gathered in `EXAMPLE_LAUNCHER_RULES`: they are not rules
of MAS, and the launcher keeps its own in its repository (D.5). The functions
`buildHemisphereSd(folder, rules?)` and `writeHemisphereSd(folder, output, rules?)` are exported.

On a library without sheets, the example stops and says what to do:
`mas export run --collection <id> --profile sprites-64 --out <folder>`.

## Tests

The older SDK tests were retired (D-137) and are archived in the private repository
`Kyoonit/minecraft-asset-studio` (commit 01b9ab9). `test/exportSizes.test.ts` (wave U3) checks the
reading of `export.json` 1.1 and the opening of an export of several sizes; `test/indexSources.test.ts`
(wave U6A) the reading of `index.json` 1.1 (`sources`, `source`), the schema copies against
`packages/contracts/schemas/` byte for byte, and that the index type of `@mas/contracts` is readable
through the SDK's (checked by the compiler); `test/modSources.test.ts` (wave U6B) the mod sources
(the known kinds equal to the contracts' list, packs then mods then the game, a mod namespace read
like the game's, an index of mods alone); `test/exportEnvironment.test.ts` (wave U7) the
`environment` of `export.json` 1.2 and its refusals. Synthetic JSON written by the `@mas/contracts` functions:
no image of the game.

## Limits

- The SDK checks neither the hashes (`sha256`, `pixelHash`) nor the content of the PNGs: this is
  guarantee D.1 of the export, which `mas library verify` checks on the library side.
- The link check happens at read time or at `resolve`: a link created or changed between that check
  and the moment the application opens the file is not seen. The SDK assumes nobody modifies the
  folder while it reads it.
- The launcher example expects a single sheet per list (up to 4,096 tiles with `sprites-64`).

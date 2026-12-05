# Environments: resource packs kept, read and layered

This folder keeps the resource packs a collection renders with (wave U6A, D-210 to D-218), reads
their `pack.mcmeta`, tells the pack format of a version and the compatibility of a pack with it, by
that version's own rule, resolves the environment of a collection and opens its packs as layers of a
layered resource source (`resources/layeredSource.ts`). It imports `platform/` and `resources/` only
(ESLint rule `mas/boundaries`); `workflows/` and the engine use it. A collection without packs has no
environment and never reaches this folder: it renders with the game's jar alone, as before.

| File | Role |
|---|---|
| `types.ts` | Interfaces fixed before the U6A lots: `PackStore`, `ResolvedEnvironment`, `ResolvedPack`, `OpenedLayers`, `ENVIRONMENT_PROBLEMS`. Changing one is a coordination decision. |
| `packMetadata.ts` | `parsePackMetadata(bytes)`: pack.mcmeta (UTF-8, BOM tolerated, 1 MiB at most) to the contract's `PackMetadata`: description as plain text (a text component's `text` and `extra` joined, 1,000 characters), `pack_format`, `supported_formats` (an int, a pair, `{min_inclusive, max_inclusive}`), `min_format`/`max_format` (an int, `[major]`, `[major, minor]`; a max without minor is any minor, `ANY_MINOR`), `overlays.entries`, `filter.block`. `PackMetadataError` with a `code` (`too-large`, `not-json`, `no-pack-section`, `invalid-field`) and the `field` |
| `packFormats.ts` | `versionPackFormat(version, clientJar)`: a table before 1.14 (1.6.1 to 1.8.9: 1; 1.9 to 1.10.2: 2; 1.11 to 1.12.2: 3; 1.13 to 1.13.2: 4; pre-releases follow their release), the client jar's `version.json` `pack_version` from 1.14 (an int; `{resource, data}`; `{resource_major, resource_minor, …}`); `packLimitFor` (`texture-packs` before 1.6.1, `one-pack` for 1.6.x); `isTexturePackEra`; `VersionPackFormatError` |
| `compatibility.ts` | `packCompatibility(metadata, version, versionFormat)`, each era by its own rule (below); `applicableOverlays(metadata, versionFormat)` |
| `packStore.ts` | `createPackStore({ dataDir })`: import of a ZIP or a folder as untrusted input, `list`, `get`, `zipPath`; `PackImportError` with a `code`; `PACK_IMPORT_LIMITS`; never deletes a pack |
| `environment.ts` | `environmentId(refs)`, `resolveEnvironment(store, refs, version, clientJar)`, `environmentSources(environment)`, `EnvironmentError` with a `problem` of `ENVIRONMENT_PROBLEMS` and the pack concerned |
| `packLayers.ts` | `openEnvironmentLayers(environment)`: one layer per pack, top first, overlays and filter applied as the version applies them; `javaPattern` reads the filter's Java patterns; `PackLayerError`, `PackPatternError` |

## Data on disk

```text
<data>/environments/packs/
  <sha256>.zip      the pack as Cubefolio keeps it: a ZIP byte for byte, or a folder zipped
  <sha256>.json     its record (mas.resource-pack 1.0), written after the ZIP
  .import-<hex>.tmp an import in progress (left only by a cut process; never listed)
```

The identity of a pack is the SHA-256 of its `<sha256>.zip`. A pack already kept is not written again
(`alreadyPresent`). Nothing is ever deleted from the store (I-5).

## Import (`PackStore.import`)

- **ZIP.** Copied byte for byte into the store under a temporary name, its SHA-256 computed on the
  way; the copy is what is checked, so nothing can change between the check and the keeping. Then:
  names, links, encryption and duplicates (`platform/archive` `openArchive`), at most 100,000 entries,
  every entry decompressed once and counted on its real bytes (256 MiB per file, 4 GiB in all, and
  4 GiB for the ZIP itself), `pack.mcmeta` at the root and readable. The temporary file is renamed
  `<sha256>.zip`, then the record is written atomically.
- **Folder.** Walked with `lstat`, never following anything: a link, a junction (a symbolic link to
  Node on Windows) or a special file (`link`) and a name that is a Windows device (`device-name`) refuse
  it before any file is opened; at most 65,534 files (one ZIP without ZIP64), 256 MiB per file, 4 GiB
  in all. Each file is opened once and checked to be the one walked (same device and file number).
  The files are zipped in path order with `platform/zipWriter.ts`, dated 2000-01-01 00:00, PNG stored
  and the rest deflated: the same folder gives the same ZIP, hence the same pack.
- **Name.** The file name without `.zip`, or the folder name, control characters replaced, 200
  characters at most (`packNameFrom`).
- **Refusals** (`PackImportError.code`): `not-found`, `not-a-zip`, `not-a-folder`, `unreadable`,
  `unsafe-entry`, `encrypted`, `link`, `device-name`, `too-many-entries`, `too-large`, `corrupt`,
  `nested-folder` (pack.mcmeta in one folder of the pack: `entry` names it), `no-pack-mcmeta`,
  `invalid-pack-mcmeta` (`metadata` holds the `PackMetadataError`), `cancelled`. A refused or cancelled
  import removes its one temporary file and leaves the store as it was.

## Compatibility, per era (D-212)

Proved in the game code of each era (classes in the U6A notes and D-212). From 1.13 the game skips a
compatible pack listed in `incompatibleResourcePacks` and drops an incompatible one that is not:
`compatible` here is exactly the game's `isCompatible()`.

| Versions | Rule | Verdicts |
|---|---|---|
| 1.0 to 1.5.2 | texture packs (D-213) | `incompatible` (`texture-packs`) |
| 1.6.1 to 1.8.8 | `pack_format` read, never compared (1.6.x refuses a file without it or below 1) | same format `compatible`; another `partial` (Cubefolio asks first: the game loads it silently, but its files are laid out for another version); none `incompatible` (`no-format`) |
| 1.8.9 to 1.20.1 | `pack_format` alone, compared (another format loads only when listed in `incompatibleResourcePacks`) | `compatible`, `partial` (`older-format`, `newer-format`), `incompatible` (`no-format`) |
| 1.20.2 to 1.21.8 (formats 16 to 64) | `supported_formats` when it holds `pack_format`, else `pack_format`; overlay entries need `formats` (else the game hides the pack) | `compatible` (`same-format`, `declared-range`), `partial`, `incompatible` (`no-format`) |
| 1.21.9 on (formats 65 on, `major.minor`) | `PackFormat.IntermediaryFormat.validate` ported, then `min_format`/`max_format` with minors | as above; a pack.mcmeta the game reads as of unknown compatibility (loadable once confirmed) is `partial` (`unknown-format`); overlays that break the rules hide the pack: `incompatible` (`no-format`) |

## Layers (`openEnvironmentLayers`)

- **Overlays** (format 16 on): the folders whose range holds the version's format, in the order of
  `overlays.entries`; `<dir>/assets/…` stands for `assets/…`; the last applicable folder wins, then the
  earlier ones, then the root (`CompositePackResources`, `OverlayedPackResources`).
- **Filter** (format 9 on, 1.19): for `assets/<namespace>/<path>`, hidden in the layers below when some
  pattern finds the namespace and some pattern finds the path, not necessarily the same one
  (`ResourceFilterSection`); Java's `find()`, not a full match; a pack's own files are never hidden.
- **Java patterns** (`javaPattern`): read into JavaScript with the same meaning on resource paths
  (leading flags, `\Q…\E`, escaped punctuation, octal, `\x{h}`, `\A`, `\z`, `]` first in a class);
  `&&` or `[` inside a class, comments mode and flags in the middle are refused, and JavaScript refuses
  what only Java knows: `PackLayerError` names the pack and the pattern, never ignored.
- **Metadata** (`resources/layeredSource.ts`): the `.mcmeta` of a resource comes from a layer at or
  above the one whose resource wins, never from below (`FallbackResourceManager`, every era).

## Limits

- A ZIP is checked as a whole: a pack.mcmeta field the record cannot hold exactly is refused at import,
  for every version, even when one version would ignore it (a malformed `supported_formats`, an
  overlay folder name outside `[-_a-zA-Z0-9.]`, at most 128 characters).
- 1.6.x and 1.7.2 refuse a description that is not a plain string (1.6.x an empty one too); the record
  keeps the text only, so such a pack is not flagged before the launch.
- pack.mcmeta is read as strict JSON; the game's reader is more lenient (comments).
- The format of a weekly snapshot before 1.14 is not known (null): the format changed in the middle
  of the 1.13 snapshots and no agent renders them. Overlays from format 16 and the filter from format 9
  are proved on releases (1.20.1 and 1.20.2, 1.18.2 and 1.19), not on the snapshots in between.
- A folder zipped again after an update of zlib may give other bytes, hence a new pack.
- CRC-32 of the entries is not checked (yauzl does not); sizes are, on the real bytes.
- A `filter.block` pattern that JavaScript cannot compile passes the import and is refused only when
  the pack is opened as a layer, from 1.19 (`PackPatternError`, naming the pack and the pattern): the
  game logs such a filter and drops it while the pack still loads, and before 1.19 it never reads the
  filter, so refusing the import would block packs that work (D-217).
- A kept ZIP damaged or changed after its import is refused by name: `PackRecordError` when its size
  no longer matches the record, `PackLayerError` ("import it again") when it cannot be opened or read.
  A ZIP rewritten at the same size and still readable is caught only by the instance copy check
  (SHA-256), which names its path, not the pack. Importing the pack again repairs it: the kept ZIP is
  hashed again and replaced by the copy just checked (D-210).
- A render reads at most `PACK_READ_BUDGET_BYTES` (8 GiB) of one pack; beyond, `packReadError` says so
  instead of calling the pack damaged (D-217).

# Mods: Fabric jars kept, checked and layered (wave U6B)

The same folder keeps the Fabric mods a collection renders with (D-219 to D-227): the same store
pattern as the packs, the same approval before a first use, the same views. Mods are a set (Fabric
Loader orders them), packs an ordered list.

| File | Role |
|---|---|
| `fabricModJson.ts` | `parseFabricModJson(bytes)`: fabric.mod.json as Fabric Loader 0.20.1 reads it; `FabricModJsonError` with a `code` and the `field` |
| `modVersions.ts` | Fabric Loader's versions and predicates: `parseFabricVersion`, `compareFabricVersions`, `matchesPredicate`, `fabricMinecraftVersion` |
| `classVersion.ts` | `classFileMajor(bytes)`, `highestClassVersion(entries)` (D-221) |
| `modStore.ts` | `createModStore({ dataDir })`: import of jars as untrusted input, `list`, `get`, `jarPath`, `nestedJarPath`, `approve`; `ModImportError` (`code`, `loader`, `modId`, `detail`), `ModRecordError`; `MOD_IMPORT_LIMITS`; `manifestMainAttribute`, `parseJarJarMetadata`, `modRecordText`; never deletes a mod |
| `modChecks.ts` | `checkMods(entries, game)`: the checks before any launch (D-222) |
| `modLayers.ts` | `openModLayers(mods)`: one layer per loaded container, by its own mod id, named by the imported mod (D-224); `clientModContainers(record)`, `modLayerOrder(mods)`; `ModLayerError` |
| `environment.ts` | with mods: `environmentId(packs, mods)`, `resolveEnvironment(…, mods)`, mods in `environmentSources` |

## Data on disk

```text
<data>/environments/mods/
  <sha256>.jar             the jar byte for byte as imported
  <sha256>.json            its record (mas.mod 1.0), written last
  nested/<sha256>.jar      a nested jar (fabric.mod.json `jars`, any level), by its own SHA-256
  .import-<hex>-<n>.tmp    an import in progress (left only by a cut process; never listed)
```

## Import (`ModStore.importJar`, `importJars`)

- **Copy.** The jar is copied into the store under a temporary name, its SHA-256 computed on the way;
  the copy is what is checked, never the source again (it may change meanwhile). A path that is not a
  `.jar` file, a link or a folder is `not-a-jar`; 1 GiB at most.
- **Checks** (`openArchive` only): unsafe names and links (`unsafe-entry`), encryption, duplicates,
  at most 100,000 entries per jar, every entry decompressed once and bounded on its real bytes (256 MiB
  each, 4 GiB over the jar and its nested jars), and an entry above 1 MiB that inflates more than 200
  times its compressed size is a bomb (`too-large`, refused from its declared sizes, which openArchive
  holds to the real ones).
- **Loader.** `fabric.mod.json` at the root (else `no-mod-metadata`; `detail` says `quilt.mod.json`
  for a Quilt mod, which Fabric Loader does not read). A NeoForge jar is imported too (wave U6C, below);
  `fabric.mod.json` and `META-INF/neoforge.mods.toml` together are `several-loaders`; a jar with only
  `META-INF/mods.toml` is Forge: `loader-not-supported` with the `modId` of its first `[[mods]]` table
  (`forgeModsTomlModId`, D-229).
- **Nested jars.** Those `jars` lists, recursively, each checked the same way and extracted by its
  SHA-256: at most 4 levels and 512 jars; one listed but absent, unreadable or hostile refuses the
  whole jar (`nested-jar`, `detail` = the path, `a.jar!/b.jar`, and the entry inside it); a jar that
  holds itself (same SHA-256 as a jar it is inside of) is refused without being followed. The same
  nested jar at two places is read once, listed at each place. A nested jar without fabric.mod.json is
  kept with `fabric: null`: Fabric Loader 0.20.1 skips it (ModDiscoverer.computeJarStream returns no
  candidate), so its classes and assets do not count.
- **Record.** `name`: fabric.mod.json `name`, else its id; `files`: file entries of the jar;
  `classVersion`: the highest class of the jar and its Fabric nested jars, `a.jar!/x/Y.class`, without
  `module-info.class` and `META-INF/versions/` (neither stops an older runtime); `assetNamespaces`: the
  valid namespaces of `assets/` of the jar and its Fabric nested jars, sorted.
- **Keeping.** Nested jars, then the jar, then the record. A jar already kept (and every nested jar
  intact) is not written again (`alreadyPresent`, record, date and approval unchanged); one damaged
  since is replaced by the copy just checked, its date and approval kept. A refused or cancelled import
  removes its own temporary files only. `importJars` imports each jar on its own (a refusal goes to
  `refused`), progress per jar; a cancellation stops all.
- **Approval** (D-225): `approve(sha256s, at)` sets `approvedAt` of the records still without one,
  atomically, after checking every mod is kept.

## Environment with mods (D-222, D-223)

- `environmentId(packs, mods)`: without mods the U6A formula, unchanged (a packs-only instance keeps
  its folder); with mods `sha256(canonicalJson({ mods: [sorted SHA-256], resourcePacks: [top first] }))`.
- `resolveEnvironment(store, packs, version, clientJar, { store, refs, game })`: the pack checks only
  when there are packs; then every record read, `checkMods`, and the first of `mods-not-supported`,
  `mod-missing` (a mod, or one of its nested jars, no longer kept), `mod-not-approved`, `mod-checks` is
  thrown with every check attached (`EnvironmentError.mod`, `.modChecks`). Else the mods sorted by
  SHA-256 with their jar, nested jars and source id, the checks, and `modResourcesLoaded`: a container
  the client loads (environment not `server`, its holders loaded too) is or provides
  `MOD_RESOURCE_LOADER_IDS`. A packs-only environment is the U6A object exactly.
- `environmentSources`: the packs, the mods in the order of their layers, the game.

## Layers (`openModLayers`, D-224)

Opened only when `modResourcesLoaded`. Fabric Loader adds the mods by id and Fabric API stacks one pack
per container with assets just above the game's, in ascending id: when two hold the same file, the
greatest id wins. So the layers are top first in descending mod id (the order Cubefolio assumes for a
resource loader; Fabric API's own `load_order` rules are not read). The containers of one imported mod
(its jar and its loaded Fabric nested jars) are merged into one layer named by `modSourceId` (a layered
source refuses two layers with one id), in the same order; a resource's `.mcmeta` comes from its
container or one above. One id gives one container, as Fabric Loader keeps one (`ModPrioSorter`: a
top-level jar first, the higher version, the shallower one). Only `assets/**` is read.

## Limits (mods)

- When the containers of two imported mods interleave by id (a mod's nested library sorts between two
  other mods), the merged layers cannot follow the game's order exactly: the game orders containers,
  Cubefolio orders the imported mods.
- Fabric Loader's own container (`fabricloader`) holds `assets/fabricloader/icon.png` and gets a pack
  in the game; it has no layer here (no element uses it).
- A mod's `pack.mcmeta` (filter, overlays) is not read in its layer.
- A `jars` entry naming an absent file is refused, where Fabric Loader skips it silently outside a
  development environment; one whose name does not end with `.jar` is dropped, as Fabric Loader does.
- The CRC-32 of the entries is not checked (yauzl does not); the sizes are, on the real bytes.

# Mods: NeoForge jars (wave U6C, D-230, D-234)

The same store keeps NeoForge mods; a collection's mods are all of one loader (D-231). A Fabric record
is still `mas.mod` 1.0, written byte for byte as U6B wrote it (`modRecordText` keeps U6B's key order;
zod would put `loader` last); a NeoForge record is 1.1 (`modRecordFormatVersion`).

## Import

- **Descriptor.** `META-INF/neoforge.mods.toml` only (lot M1's `parseNeoForgeModsToml`); a jar with
  only `META-INF/mods.toml` is Forge, refused. A TOML error is `invalid-mod-metadata`, `detail` the
  field or `line N`. `${file.jarVersion}` is the manifest's main attribute `Implementation-Version`, or
  `0.0NONE` without one (ModFile's constructor); `manifestMainAttribute` reads the main section as
  java.util.jar.Manifest does (continuation lines, names without case).
- **Jar-in-Jar.** `META-INF/jarjar/metadata.json` at every level (JarSelector.detectAndSelect has no
  depth limit; Cubefolio keeps the U6B limits: 4 levels, 512 jars). Each entry is checked
  (`parseJarJarMetadata`: identifier, version, a range Maven reads, a safe jar path); one listed but
  absent, unreadable or hostile, or an unreadable metadata.json, refuses the whole jar (`nested-jar`).
  FancyModLoader would skip those silently: Cubefolio is stricter. A jar that holds itself is refused.
- **Mods and libraries.** A nested jar with `neoforge.mods.toml` is a nested mod (`neoforge` set); one
  without is a plain library, loaded by NestedLibraryModReader for its classes but given no pack
  (`neoforge: null`). Every nested jar keeps its `jarJar` entry. `FMLModType` in a manifest must be
  `MOD`, `LIBRARY` or `GAMELIBRARY` (JarModsDotTomlModFileReader.getModType).
- **Record.** `name`: the first `[[mods]]` `displayName`, else its `modId`; `classVersion` over the
  jar and every nested jar (libraries included: their classes load); `assetNamespaces` of the jar and
  its nested mods.

## Environment

`resolveEnvironment(…, { store, refs, game, loader: 'neoforge' })` runs `checkMods(entries, game,
'neoforge')`, refuses `mods-not-supported` when `game.loader` is not NeoForge (and Fabric mods with a
NeoForge agent), sets `modLoader: 'neoforge'` (absent for Fabric, so a Fabric environment is U6B's
object) and `modResourcesLoaded: true`: NeoForge gives every mod a pack itself.

## Layers (`openModLayers(mods, 'neoforge', context)`, D-234)

Every mod file FancyModLoader loads (an imported jar, a selected Jar-in-Jar mod) with `assets/` is a
layer named by the imported mod. Each is a hidden child pack of `mod_resources` in
`ModList.getModFiles()` order, and a later pack wins (ResourcePackLoader), so the layers are top first in
reverse load order. `neoforgeLoadOrder(mods, context)` reproduces that order from FML 4.0.45 (compared
with FML 3.0.45 to 12.0.17):

1. Discovery (ModDiscoverer.discoverMods): `minecraft`, `neoforge`, then `mods/` by lower-cased file
   name (ModsFolderLocator): the instance's `cubefolio-mod-<16 hex>.jar` copies and the agent
   (`context.agentModId`, `agentFileName`).
2. UniqueModListBuilder.buildUniqueList: `groupingBy` first mod id into a java.util.HashMap, the newest
   of one id kept; its iteration order is the list's order. Libraries are grouped apart and listed
   after the mods.
3. JarSelector: one jar per group:artifact (the newest inside every range; none: a `ModLayerError`),
   keyed by JarInJarDependencyLocator.identifyMod in a `toMap` HashMap, root identifications dropped.
   `context.neoforgeJarJarIdentifications` adds the jars NeoForge's own jar nests to that map.
4. A second buildUniqueList, then ModSorter.sort: a third one, then TopologicalSort (Kahn's algorithm,
   a PriorityQueue on that index) with `ordering` `BEFORE`/`AFTER` edges; a cycle is a `ModLayerError`.

`javaHashMapOrder` emulates HashMap.computeIfAbsent and HashMap.merge (JDK 25 source): String.hashCode,
the spread `h ^ h >>> 16`, a new key at the head of its bin, a resize before a call once the size passes
0.75 of the table, `treeifyBin` doubling a table under 64. It matched Java 25 on 410 generated key lists
(repeats and collisions included).

## Limits (NeoForge)

- A tree bin (8 keys in one bin of a table of 64 or more) is not reproduced.
- The order in which JarSelector's HashSet hands over the selected jars is not known: two Jar-in-Jar
  jars in one bucket of its map follow the record order.
- Several in-range versions of one nested artifact: the newest is taken (FML takes the first of a
  HashSet, the same jar when only one is in range).
- The agent's own ordering dependencies are taken as none, and the identifications of NeoForge's own
  nested jars are only those the caller gives.
- NeoForge's own jar (`neoforge`) and the game get packs in the game; they have no mod layer here.
- The order is to be confirmed in the game by lot T's `u6c_order_a`/`u6c_order_b` trial.

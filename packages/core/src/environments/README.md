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

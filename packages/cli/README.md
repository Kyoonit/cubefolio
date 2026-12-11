# @mas/cli: the `mas` command

The Cubefolio command line. It calls `@mas/core` and contains no engine logic of its own.

In development, from the repository root:

```text
npm run mas -- --version
npm run mas -- doctor
npm run mas -- doctor --json
```

## Basic commands (wave 00)

| Command | Effect |
|---|---|
| `mas --version` (`-v`) | Prints the version (`--json`: `{"name":"mas","version":"…"}`) |
| `mas --help` (`-h`) | Prints the help |
| `mas doctor` | Checks Node.js, npm, Java, Git, the folders (settings, data, library), path length on Windows, disk space, and reports the graphics card |
| `mas doctor --json` | Same report as JSON, conforming to `DoctorReportSchema` (`packages/contracts/src/doctor.ts`, schema `packages/contracts/schemas/doctorReport.schema.json`) |

Exit codes: `0` success, `1` a blocking prerequisite is missing or the command failed, `2` wrong
usage.

The command line's output is in English (a tool for development and automation).

## `mas doctor` checks

| Identifier | Failure (`fail`) if | Warning (`warn`) if |
|---|---|---|
| `node` | Node.js < 24 | |
| `npm` | npm missing or < 11 | |
| `java` | Java missing or < 17 (`JAVA_HOME` first, otherwise `java` from the `PATH`) | Java < 25 (JDK recommended) |
| `git` | Git missing | |
| `configDir`, `dataDir`, `libraryDir` | folder impossible to create or write, or a file in its place | |
| `pathLength` | | on Windows, data folder longer than 100 characters |
| `diskSpace` | less than 1 GiB free | less than 10 GiB free, or space impossible to measure |
| `settings` | `settings.json` unreadable or invalid (never reset) | |
| `gpu` | never: information only | |

Folders follow the order `MAS_*` variable > `settings.json` > platform default
(`docs/ARCHITECTURE.md`).

## Versions, Java, session and cache (wave 02)

All these commands accept `--json` and `--help`. A `--json` output is validated by its schema from
`packages/contracts/src/cliOutput.ts` before being written (JSON schemas in
`packages/contracts/schemas/`). Only the result goes to standard output; progress, session states
and warnings go to standard error.

| Command | Effect | `--json` schema |
|---|---|---|
| `mas versions list [--snapshots]` | Versions of Mojang's catalog (released versions only, unless `--snapshots`), with the series (`26.4` for `26.4-snapshot-1`), the agent family, the support status and its reason (`supported`, `partial: inventory, blockstate`, `not-yet (no-agent)`, `not-yet (no-family)`, `error (agent-unusable)`, D-158) the version a comparison takes it with (`previous` in JSON, null when nothing is earlier) and the last comparison of its assets (`modified vs 26.4-snapshot-5`, D-159). Cached catalog: warning; an agent jar missing or modified: one warning. | `VersionsListSchema` |
| `mas versions install <v> [--accept-license-ownership]` | Prepares the version (jar, libraries, resources, Java, mod loader, agent) in the studio's store, with progress by phase | `VersionInstallSchema` |
| `mas versions status <v>` | State of the version (`complete`, `partial`, `absent`), agent, Java, instance folder. Checks the presence and size of files, not their hash. | `VersionStatusSchema` |
| `mas versions diff <a> <b> [--files] [--accept-license-ownership]` | What changed in the assets from `a` (the older) to `b`: class (`unchanged`, `new`, `modified`, `adaptation`), counts by group, the signals that the agent may need work and, with `--files`, every file that can change an image, as a table `FILE`, `DIMENSIONS`, `TRANSPARENCY` (wave U7, D-236): for a PNG, the width × height and the alpha kind (`opaque`, `cutout`, `translucent`) of each side, `16×16 (same)` or `16×16 → 32×32`, `-` for a side absent or not decoded, then the images that could not be decoded with the reason; `--json` gives them in each file's `image`. Downloads what the data folder lacks of the two version files, client jars and asset indexes (Mojang's hosts, SHA-1 checked). Keeps no result | `VersionsDiffSchema` |
| `mas versions scan (--series <s> | <v>...) [--accept-license-ownership]` | Compares each release and snapshot of a series (`26.4`), or each version named, with the one before it (the previous one of its series, else the release before), oldest first, and keeps each result in `<data>/catalog/asset-changes.json` as soon as it is made, for `versions list` and the application. A version that cannot be compared is listed under `failed` and the others go on | `VersionsScanSchema` |
| `mas java list` | Java runtimes installed in the data folder | `JavaListSchema` |
| `mas session smoke --version <v> [--accept-license-ownership]` | Prepares the version, launches the game with the agent, waits for `ready`, prints the capabilities, the registries, the studio world and the durations, then stops the game cleanly | `SessionSmokeSchema` (without the session token) |
| `mas cache status` | Bytes and files of each part of the data folder: `store`, `runtimes`, `instances`, `sessions`, `catalog`, `renders` (the render cache shared across collections, wave U7); in text, a line `Render cache: N bucket(s), N refused, N entries, N image(s)`, with `, in use by a preview` while one holds it; in JSON, the same detail as `renders` (`buckets`, `refusedBuckets`, `entries`, `images`, `bytes`, `locked`) | `CacheStatusSchema` |
| `mas cache clean [--version <v>] [--runtimes] [--instances] [--sessions] [--renders] [--yes]` | Deletes the chosen parts (see below) | `CacheCleanSchema` |

Placed after a command, `--version` is that command's option (`mas session smoke --version 26.3`);
only `mas --version` at the head prints the command line's version. The global options (`--json`,
`-v`, `-h`) are only read at the head of the line.

**Asset comparisons** (D-159). Only assets are compared: a change in the game's code is invisible
here, and only building the agent tells. A version whose jar has no asset that can change an image
(before 1.6) cannot be compared. `versions scan` exits with `0` when every version was compared, `1`
when at least one could not be (each named under `failed`, with its reason), `2` on wrong usage
(`--series` and versions together, neither), `130`/`143` when interrupted. An unknown version is
refused (code 1) before anything is downloaded; `versions diff` refuses a version compared with
itself (code 2).

**Licence.** `versions install`, `versions diff`, `versions scan` and `session smoke` refuse (code 1,
nothing is downloaded) as long as `settings.json` does not contain `licenseOwnership`. The
`--accept-license-ownership` option attests that the user owns Minecraft: Java Edition and records it
once and for all (`{"acceptedAt": "<ISO date>", "via": "cli"}`), without touching the other settings.

**Version without an agent.** A version that no agent covers is refused with the message of
`UnsupportedVersionError`, code 1, before any download and any launch.

**Interruption.** Ctrl+C during `versions install`, `versions diff`, `versions scan` or
`session smoke` stops the downloads, the comparison (results already kept stay) or the
game (process tree included) and exits with code `130`; `SIGTERM` exits with `143`. A second signal
exits immediately.

**`cache clean`.** `--version` or at least one part (`--runtimes`, `--instances`, `--sessions`,
`--renders`) is required. `--version <v>` deletes that version's folders in the store (base version and the loader
profiles that inherit from it), never the shared libraries or resources. Rules:

- without `--yes`, nothing is deleted: the command lists what it would delete and exits with code `1`
  ("rerun with --yes"); in JSON, `confirmed` is `false`, `removed` and `freedBytes` describe what
  would be deleted. If there is nothing to delete: "Nothing to remove.", code `0`;
- with `--yes`, `confirmed` is `true`, `removed` and `freedBytes` describe what was deleted;
- nothing is deleted outside the data folder (real paths checked); a link or junction is deleted as a
  link, its target is never followed or touched;
- refused (code `1`, nothing deleted) as long as a session holds an instance's lock; the cleanup
  itself takes these locks for the time of the deletion;
- with `--sessions`, refused likewise as long as a render holds the lock of its session folder
  (`session.lock`), which it keeps from start to end, game relaunches included: a running session is
  never deleted, even between two game launches. A lock left by a dead process is taken over, with a
  warning. Nothing is ever deleted automatically: the `sessions/` folder grows until this explicit
  cleanup, and `cache status` gives its size;
- with `--renders` (wave U7, D-235), empties `<data>/render-cache/` (its buckets and images, not its
  `locks/`), refused likewise while a preview reads or fills it (its own lock in `locks/`); no
  collection is ever touched, and the game renders those images again when a collection needs them.

**The render cache** (wave U7, D-235). `mas update preview` (a first generation included) uses the
render cache shared across collections: an image the game rendered for one collection is served to
another only for the same game version, render type and settings, agent jar, loader, packs and mods,
and the same source fingerprint; a sample of the served images is rendered again and compared byte for
byte (at least one per bucket that serves), and a mismatch serves nothing and refuses the bucket.
`--full`, `mas collection regenerate` and an element drawn by code are always rendered by the game;
`--full` and a regeneration of chosen elements do not consult the cache at all. The plan of a preview
that checked at least one served image is written `update-plan.json` 1.1 (`cache`, and `cached` on
its entries, which `mas update show --json` repeats); the `--json` output of the preview then gives
`cache {served, checked, mismatches}`; both are absent otherwise. A first generation that finds a
matching bucket starts the game once more, to list the elements: the cache saves time only when
renders are slow (large sizes, many elements).

Exit codes: `0` success, `1` failure or refusal, `2` wrong usage (unknown option, missing argument),
`130` interruption by Ctrl+C, `143` stop by `SIGTERM`.

In development, with throwaway folders:

```text
MAS_DATA_DIR=<folder> MAS_CONFIG_DIR=<folder> node packages/cli/src/main.ts versions list
```

## Rendering (wave 03)

Same conventions as above: `--json` validated by its schema from `cliOutput.ts`, `--help`, progress
on standard error. `<session>` is a session identifier (a folder of `<data>/sessions/`) or the path
of a session folder.

| Command | Effect | `--json` schema |
|---|---|---|
| `mas render run --version <v> [--kinds inventory,blockstate,entity] [--filter <patterns>] [--size 512] [--supersample 4] [--glint off\|frozen]` | Launches the game with the agent, enumerates the items (icons, `inventory`) and the blocks (block views, `blockstate`), renders each element with at most 16 jobs in flight, checks each file and keeps the session in `<data>/sessions/<session>/` (`session.json`, `images/`, `rejected/`) | `RenderRunSchema` |
| `mas render run --resume <session>` | Resumes an interrupted session; images already rendered and verified are kept | `RenderRunSchema` |
| `mas render check <session> [--expectations <file>\|none]` | Redoes the quality checks of each rendered image, then measures the witnesses against `tests/visual/expectations/<version>.json` (current folder) if it exists, or against the given file; `none` skips them | `RenderCheckSchema` |
| `mas contact-sheet <session> [--filter <patterns>] [--out <file>]` | Writes a standalone HTML page (no network) of all the images on a checkerboard, grouped by render, with name, identifier, variant and the reason for a missing image; by default `<session>/contact-sheet.html` | `ContactSheetSchema` |
| `mas reference bless <session> [--filter <patterns>] [--replace]` | Copies the session's images, checks passed again, into the local gallery `<data>/references/<version>/` (never into the repository) | `ReferenceBlessSchema` (index: `ReferenceGallerySchema`) |
| `mas reference compare <session> [--filter <patterns>]` | Compares each reference of the version with the session's image | `ReferenceCompareSchema` |
| `mas bench render --version <v> [--kinds inventory\|entity] [--count 500] [--size 512] [--supersample 4]` | Throughput, render time per icon and agent memory on a sample of icons, 16 jobs in flight | `BenchRenderSchema` |

**Filter.** `--filter` takes comma-separated patterns (`*` any sequence of characters, `?` one
character), compared with the identifier (`minecraft:oak_door`), its path (`oak_door`) and, for a
pattern that contains `__`, with `<path>__<variant>` (`potion__swiftness`). Same syntax for all
commands; it is compiled by the engine (`compileRenderFilter`).

**`render run`.** A crash relaunches the game; an element that makes it crash three times is
quarantined. Ctrl+C stops the game (code `130`) and prints the resume command. Code `1` if two
elements would have the same file name (nothing is rendered), if the session fails (error code, logs
and resume command on standard error) or if a job failed or is quarantined; elements without a
visual (`empty_render`, for example) do not cause a failure. The render options and `--resume`
exclude each other (code `2`).

**`render check`.** The visual expectations hold for the size and supersampling written in their
file: a session rendered with other settings, or of another version, is an explicit error. Code `1`
if an image fails a check or if a witness misses its expectations. A missing expectations file is
reported (`expectationsNote`), without failure.

**`contact-sheet`.** The page follows the two permanent interface rules: no focus outline (click,
touch, keyboard, light and dark) and no internal scrolling, from 280 to 1440 px wide and at 150 %
text. The tests check it in an already installed Chrome or Edge without a window (DevTools protocol,
nothing is downloaded; `MAS_TEST_BROWSER` designates another one); without a browser, these tests are
skipped and say so.

**Reference gallery.** A reference never changes silently: if an image differs from its reference, or
if the session has other render settings, nothing is written and the conflicts are listed (code
`1`); `--replace` replaces them and keeps each replaced file in `<gallery>/superseded/<date>/`. A
running or empty session, or one with an image that fails its checks, is refused. `compare` classifies
each reference: identical, within the reproducibility tolerance (at most 0.1 % of pixels differing by
more than 3/255), different, incomparable (other dimensions), missing (not rendered by the session)
or absent (outside the session); code `1` for the last four.

**`bench render`.** The sample's icons are taken in the game's creative order, then the others by
identifier, and reused in turn if the game has fewer than `--count`. Throughput is given over all
jobs and after warm-up (a tenth of the replies, 32 at most); memory comes from the agent's heartbeats
(first, last, lowest, highest, slope per 1000 icons). Budget: 15
icons per second at 512 px and supersampling 4 ("not applicable" for other settings), stable memory
over 5000 icons (`--count 5000`). Images go to `<data>/sessions/bench-<date>/` and are not checked.
Code `1` if the session fails, if no icon is rendered or if the game does not stop cleanly.

## Entity portraits (wave 04)

| Command | Effect | `--json` schema |
|---|---|---|
| `mas render run --version <v> --kinds entity [--cameras default,front,side,back] [--entity-scale fit\|shared] [--include-babies] [--tropical-fish named\|all\|none] [--villager-levels]` | Also renders entities (`entity`, absent from the default kinds): one job per entity entry and per camera | `RenderRunSchema` |
| `mas bench render --version <v> --kinds entity [--count 500]` | Throughput and memory on a sample of portraits (camera `default`, framing `fit`, by identifier and variant) | `BenchRenderSchema` |

**Entity options.** They go into `settings.entity` of the request and are refused (code `2`) if
`--kinds` does not contain `entity`. `--cameras` is sorted in the order `default, front, side, back`,
without duplicates; a camera other than `default` adds `@<camera>` to the key and file name
(`entity:minecraft:zombie#@side`, `images/entity/zombie@side.png`). `--entity-scale shared` first
measures each entity (128 px, supersampling 1, framing `fit`, images in `measure/images/entity/`),
then renders all entities at the scale of the largest. Entities of the `other` group (effects and
technical entities: lightning bolt, primed TNT, falling block...) are neither measured nor rendered
at this scale: each is framed alone, its `scale.pixelsPerBlock` says so (D-55). For each
measurement, `pixelsPerBlock` at 128 px is carried to the requested size taking the margin into
account: `ppb × (size − 2·margin(size)) / (128 − 2·margin(128))`, where
`margin(t) = round(t × padding.entity / 100)`; the shared scale is the minimum of these values ×
`SHARED_SCALE_SAFETY` (0.98). It is written in `session.json`
(`sharedScale: { pixelsPerBlock, measured, largest }`); a failed measurement is excluded, and a
resumption does not measure again. Without any measured entity, portraits are framed (`fit`) with a
warning. `--include-babies`, `--tropical-fish` (`named` by default) and `--villager-levels` choose
the optional variants sent to the enumeration (`entityVariants`). With `--resume`, an entity option
that contradicts the session is refused.

**`render run` output.** Fields added to the JSON: `noVisual` (keys of elements without a visual,
`empty_render`), `successRate` (rendered / (total − without visual), `null` if nothing is left),
`identicalVariants` (groups of variants of the same entity, same camera, same `pixelHash` and same
`pixelsPerBlock`: `{ id, camera, pixelHash, pixelsPerBlock, keys }`; a sign of a wrong variant
catalog, not an error) and `sharedScale`. The text adds the lines "Success rate", "Without visual"
with its keys, "Entities", "Shared scale" and "Identical variants".

**`render check`, `reference bless`.** A portrait's checks receive its margin (check
`outside_margin`); a witness's key includes its camera. Entity witnesses hold for `fit` framing: a
common-scale session lists them under "Not in this session" (D-55). The reference gallery records
each entry's camera (`camera`, `default` for the galleries of wave 03); the entity scale mode is part
of its settings, so a session of another mode is a conflict for `bless` and is not comparable for
`compare`.

**`contact-sheet`.** Portraits are grouped by entity (one title per entity, its variants and its
cameras side by side); each card shows its camera.

**`bench render --kinds entity`.** Budget: 5 portraits per second at 512 px
and supersampling 4 (`budget.perSecond`; the field was called `iconsPerSecond` in wave 03).
`--kinds` takes a single kind, `inventory` (default) or `entity`.

## Libraries, collections and differences (wave 06)

All take `--json` (output validated by its schema from `packages/contracts`, published in
`packages/contracts/schemas/`) and `--library <folder>` (relative to the current folder). Without
`--library`, the library is the one from the settings, as for `doctor`: `MAS_LIBRARY_DIR`, then
`libraryDir` of `settings.json`, then `Documents/Cubefolio Library`. A folder without a library gives
code `1` and says what to do (`mas library init` or `--library`).

| Command | Effect | `--json` schema |
|---|---|---|
| `mas library init` | Creates a library (`library.json`, `collections/`) in an absent or empty folder; refuses a folder that already contains something | `LibraryInitSchema` |
| `mas library verify [--collection <id>]` | Verifies each collection (or one): index files, readable PNGs, SHA-256 and pixels, dimensions and profile resolution, images outside the index, duplicate keys and paths, inconsistent entries, transactions left open. Repairs nothing: lists the findings, writes the report (`REPORTS/<id>.json` and `.html`) and a history line, frozen collection included, and suggests the actions | `LibraryVerifySchema` |
| `mas collection create <id> --type current\|historical\|snapshot\|custom --version <v> [profile options]` | Creates an empty collection (revision 0) with its profile, validated first, in the folder `collections/<name>` named after its display name (`--name`, the id by default); refused with `name-taken` and a free name suggested when another collection or folder has it (case ignored) | `CollectionCreateSchema` |
| `mas collection list` | The collections: kind, version, revision, frozen, staging area, name; undeclared folders | `CollectionListSchema` |
| `mas collection show <id>` | `collection.json`, the profile (its resource packs too, wave U6A), the index elements (active, removed), the staging area, the last 10 operations of the history; under a generation, preview or regeneration line, each `environment` line written since the previous rendering line (`environment changed since the previous rendering (<date>): <summary>`; `history.environmentChanges` in JSON, wave U7, D-239) | `CollectionShowSchema` |
| `mas collection rename <id> <name>` | Changes the displayed name and moves the folder to the one the new name gives (`collections/<name>`), never the identifier; refused on a frozen collection, with `name-taken` (free name suggested) or `folder-in-use` (a window or program keeps a file of the folder open; nothing changed). Journaled in `library-journal.json`: a cut rename is finished or undone when the library is next opened. The output gives `previousPath` and `path` | `CollectionRenameSchema` |
| `mas collection duplicate <source> <new-id> [--name <name>] [--type <kind>]` | Copies file by file into a folder named after the copy's display name; the copy of a frozen collection stays frozen unless it becomes `current` or `snapshot` | `CollectionDuplicateSchema` |
| `mas collection delete <id> [--yes]` | D-243: sends the collection's folder to the Windows Recycle Bin (fixed local drive only, never a permanent deletion, `platform/recycleBin.ts`), then removes the collection from `library.json`; a frozen collection too. Without `--yes`, says what would be deleted (`deleted: false`, `folder: present`), changes nothing and exits with 1. Refused with `locked` (another program holds the collection), `journal-open` (a transaction or a folder rename is not settled) or `not-recycled` (Windows did not take the folder: nothing changed); `delete-incomplete` when the folder is in the Recycle Bin but `library.json` could not be written (delete again to remove the line). Exports written elsewhere are not touched; a folder restored from the Recycle Bin is not listed again | `CollectionDeleteSchema` |
| `mas collection regenerate --collection <id> (--keys <key,…> \| --category <category,…>) [--accept-license-ownership]` | Renders the requested elements again (keys and categories add up), with the collection's version, into its staging area; the rest is that of an update (`show`, `accept`, `integrate`). Refused on a collection never integrated (revision 0) | `UpdatePreviewSchema` (`operation: regenerate`) |
| `mas update preview --collection <id> [--collection <id>…] [--version <v>] [--full] [--accept-license-ownership]` | Update plan (generation for a collection at revision 0), render of only what changed into `NEW/` and `UPDATED/`, HTML report; `LIBRARY/` untouched. Prints the counters per class and the report path. Several `--collection`: a queue, a refusal does not stop the next one. Ctrl+C stops cleanly (code `130`), the same command resumes | `UpdatePreviewSchema` |
| `mas update show --collection <id> [--version <v>]` | The pending plan: mode, counters per class, elements to decide (50 per class in text, all in JSON), alerts, report, preview stale or not (latest stable version of the manifest, read for a `current` collection only). The failures the collection acknowledged as expected in the window (D-248) are counted and listed apart, after the new ones (`expected: true` in JSON), and the acknowledgements no longer used are listed (`noLongerExpected`) | `UpdateShowSchema` |
| `mas update accept\|reject --collection <id> (<keys or patterns> \| --all-new \| --all-updated) [--version <v>]` | Decision on new and modified elements; a pattern contains `*` or `?` and applies to the key or the path (put it in quotes). An unknown key, or one outside the new and modified elements, gives code `1`. A rejected element stays in the staging area, outside the index | `UpdateDecideSchema` |
| `mas update integrate --collection <id> [--yes] [--version <v>]` | Integrates the accepted elements in a transaction, replaced images archived in `ARCHIVE/`. Without `--yes`, says what would be done, touches nothing and exits with `1` | `UpdateIntegrateSchema` (`confirmed`) |
| `mas update discard --collection <id> [--yes] [--version <v>]` | Empties the version's staging area (images, plan, difference images) without touching `LIBRARY/`; without `--yes`, says what it contains, touches nothing and exits with `1` | `UpdateDiscardSchema` (`confirmed`) |
| `mas watch check` | Latest stable version of Mojang's manifest compared with each `current` collection; downloads nothing else, modifies nothing (apart from resuming a journal left open) | `WatchCheckSchema` |
| `mas find <identifier>` | The identifier in each collection (found, absent from this version, nothing integrated yet), then the mapping lines that name it | `FindSchema` |
| `mas mappings list --collection <id>` | The mapping table (`METADATA/id-mappings.json`) of a collection | `MappingsListSchema` |
| `mas mappings add --collection <id> <old> <new> --source flattening\|rename\|manual [--note <text>]` | Adds a line, in a transaction with its history line; refused on a frozen collection | `MappingsChangeSchema` |
| `mas mappings remove --collection <id> <old> <new>` | Removes a line; the history keeps what it said | `MappingsChangeSchema` |

The syntax `--collection <id>` is that of the actions the engine suggests (`mas collection
regenerate --collection <id> --keys "<key>"`, `mas update preview --collection <id>`...), so a
suggested action can be copied as is.

**Update (`update`, `collection regenerate`).** `--version` of `show`, `accept`, `reject`,
`integrate` and `discard` designates the pending version when several are; without it, it is the
only one awaiting a decision. A frozen collection (historical after its first integration) refuses
them all, with the reason, before any game preparation. `preview` and `regenerate` prepare each
version only once (licence: `--accept-license-ownership`, as for `render run`); a refusal that does
not need the game (frozen collection, version of a non-`current` collection, regeneration at
revision 0) is given without downloading anything. An interrupted generation resumes the same render
session; a preview interrupted after its plan is resumed (`resumed: true`). Ctrl+C during
`integrate --yes` lets the transaction finish. Codes: `0` done, `1` refused, failed or not
confirmed, `2` usage, `130`/`143` interrupted.

**Resumption at startup (6.7).** Each library command, except `library init` and `library verify`,
begins by replaying or undoing the transaction an interruption left open in a collection, and writes
it to standard error: `mas: collection "<id>": the transaction <j>, left open by an interruption,
was replayed to its end` (or `could not be finished and was undone`). A collection held by another
process is left as is (warning); a journal that can be neither replayed nor undone is reported and
left for examination, the collection then refuses any modification. `library verify` resumes
nothing: an open transaction is one of the findings it reports.

**`collection create`.** `--type` and `--version` are required. The profile options, all optional,
start from the kind's default profile: `--size` (16 to 2048 px) or `--sizes 32,128,512` (several
sizes, at most 9: the game renders the largest, which becomes the render size, and the exports derive
the others from it; one value is a collection of one size; `--size` with `--sizes` must be their
largest, D-153), `--supersample 1|2|4`,
`--glint off|frozen`, `--padding <percentage>`, `--kinds inventory,blockstate,entity`,
`--categories all|<category,…>`, `--cameras default,front,side,back`, `--entity-scale fit|shared`,
`--include-babies`, `--tropical-fish named|all|none`, `--languages en_us,fr_fr`,
`--max-channel-delta`, `--max-different-pixels` (percentage), `--control-sample` (percentage). The
profile is validated before any write by `validateProfile`: a version a capture agent can render
(otherwise code `1`, nothing is created), size limits, categories whose render type is selected,
languages, comparison thresholds. Warnings (size that is not a multiple of 16, a size of `--sizes`
that does not divide the render size...) go to standard
error and into `warnings` of the JSON. A malformed option value (`--supersample 3`, `--size big`,
unknown kind, invalid identifier) is a usage error (code `2`), before any reading of the library.

**`--categories` filters after the render.** An element's category is decided after the enumeration
(category already known to the collection, library corrections), so the first generation (`update
preview` of a collection never integrated) renders all the elements of the selected types
(`--kinds`), then only keeps the chosen categories. Later previews only render the kept elements. An
image of a discarded element that fails its checks is reported on standard error, with the element's
key (`warning: the image of inventory:minecraft:farmland# failed its checks (missing_texture)`), but
does not enter the collection's tally, which only counts the kept elements (`failed 0` is then
exact).

**Frozen collection.** A `historical` collection is frozen by its first integration; `rename`,
`mappings add|remove` and any modification are refused with the engine's explanation ("the collection
"<id>" is frozen, … it can only be read and verified") and code `1`. It stays readable (`show`,
`find`, `mappings list`) and verifiable (`library verify`, which only adds its report and a history
line to it).

**Exit codes.** `0`: the command succeeded. `2`: usage error. `1`: engine error (frozen collection,
identifier already taken, library not found...), and also: `library verify` with at least one
finding, an undeclared folder, an unverified collection or an unwritten report; `watch check` when
the manifest can be read neither from the network nor from the saved copy (offline, the copy is read
with a warning, code `0`) or when a `collection.json` is unreadable; `find` when a collection or a
mapping table could not be read (incomplete answer). "Absent from this version" is not an error.

**`find` and `mappings`.** An identifier is written `<namespace>:<path>` in lower case, `#<variant>`
for a variant; without a namespace, `minecraft:` is implied (`stone`, `wool#meta-14`). An upper-case
letter or an invalid form is a usage error. `find` only reads (startup resumption aside); each
element found gives its key, its status, its versions and the absolute path of its image. No mapping
is invented: without a line, the answer is "no known mapping". `mappings add` of a line already
present writes nothing (`changed: false`); the same pair with another source or note is refused
(remove it first).

## Resource packs and environments (wave U6A)

A collection may render with resource packs: its environment (`profile.resourcePacks` of
`collection.json` 1.1, top first, the first wins; D-210). The packs are kept in the data folder,
`<data>/environments/packs/<sha256>.zip` and `.json`, never in a library, never deleted. A collection
without packs renders exactly as before, with the game alone, and keeps its files 1.0 (D-211).

| Command | Effect | `--json` schema |
|---|---|---|
| `mas packs list` | The packs kept, newest import first: name, SHA-256, source id (`pack-<12 hex>`), origin, files and size, what `pack.mcmeta` declares (formats, overlays, filter). A record that cannot be read is named on standard error, code `1` | `PacksListSchema` |
| `mas packs import <path> [--folder]` | Checks a pack as untrusted input and keeps it by its SHA-256: a ZIP file byte for byte; a folder (the path is one, or `--folder`) zipped. A pack already kept writes nothing (`alreadyPresent`). Refusals carry their code in brackets and what to do: `not-found`, `not-a-zip`, `not-a-folder`, `unreadable`, `unsafe-entry`, `encrypted`, `link`, `device-name`, `too-many-entries`, `too-large`, `corrupt`, `nested-folder`, `no-pack-mcmeta`, `invalid-pack-mcmeta`, `cancelled` (Ctrl+C, code `130`) | `PackImportSchema` |
| `mas environment show --collection <id>` | The pack format of the collection's version (`not known` until it is installed, from 1.14), how many packs it applies, its packs with their compatibility (`compatible`, `partial`: made for another version, loaded only once accepted, `incompatible`), the packs kept it does not use, whether it can change now (`frozen`, `staged`), its instance and disk use, what the integrated images were drawn with, and per source the elements it wins and the files it holds | `EnvironmentViewSchema` |
| `mas environment set --collection <id> --packs <sha256>[:accept],... [--yes]` | Sets the packs, top first. Without `--yes`: what would change (packs added, removed, moved; a refusal it would meet), nothing written, code `1` (with `--json`, that text goes to standard error). With `--yes`: one transaction (`collection.json` and a history line `environment`, D-216). New packs or a new order: the next generation or update renders every element again, then compares each image; acceptances alone: nothing is rendered again (the dry run's `then:` line and the `Next:` line say which) | `EnvironmentViewSchema` (after the change) |
| `mas environment overrides --collection <id> [--source <id>] [--offset 0] [--limit 50]` | The integrated elements whose image depends on a file a pack holds (or the source given), sorted by key, one page (limit 1 to 500) | `EnvironmentOverridesSchema` |
| `mas environment asset --collection <id> --key <key>` | One element: each file its image depends on with the sources holding it (top first), the winner, the code-driven reason, and the same element in a collection of the same version drawn by the game alone, compared pixel by pixel (D-218) | `AssetSourcesViewSchema` |

```text
npm run mas -- packs import "C:\packs\Faithful 32x.zip"
npm run mas -- packs import "C:\packs\my-pack"
npm run mas -- packs list
npm run mas -- environment show --collection current
npm run mas -- environment set --collection current --packs 0123456789ab,fedcba987654:accept
npm run mas -- environment set --collection current --packs 0123456789ab,fedcba987654:accept --yes
npm run mas -- update preview --collection current --accept-license-ownership
npm run mas -- environment overrides --collection current
npm run mas -- environment asset --collection current --key inventory/minecraft:diamond_sword
npm run mas -- environment set --collection current --packs none --yes
```

**`--packs`.** Top first, separated by commas. A pack is named by its SHA-256 or its first digits (at
least 8; `pack-<12 hex>` as `packs list` and the sources show it); digits that start two packs are
refused. `:accept` lets the game load the pack on a version that says it was made for another
(`partial`, then written to `incompatibleResourcePacks`, D-214). It is needed on a partial pack and
allowed on any pack the version can load: on a compatible one it is accepted ahead, so that an update
to a later version that calls the pack partial still renders with it (D-216). `none` (or an empty value) leaves the game alone:
Windows PowerShell 5.1 drops an empty argument, so write `none` there. Refusals, nothing written:
frozen collection; images waiting in the staging area (integrate or discard them first,
`staging-not-empty`); a pack not kept (`pack-missing`), one the version cannot use
(`pack-incompatible`), a partial one not accepted (`pack-not-accepted`); more packs than the version
applies (`too-many-packs`: one in 1.6.x, at most 32); 1.0 to 1.5.2 (`texture-packs`, D-213); the
version not installed, from 1.14 (`version-format-unknown`). The same packs with the same acceptances
write nothing (`Nothing to change`, code `0`).

**Generation, update and regeneration with packs.** `update preview` and `collection regenerate`
prepare each version once, then resolve each collection's environment for that version: every pack
kept, accepted when partial, within the limit, then opened once (filter patterns and overlays read).
A problem stops that collection before any game is launched, with its code in brackets in the text
and in `error.code` of the JSON; the queue goes on with the next collection. The codes are the ones
the window shows: the environment problems (`pack-missing`, `pack-incompatible`,
`pack-not-accepted`, `texture-packs`, `too-many-packs`, `version-format-unknown`), `pack-unreadable`
(a pack whose kept ZIP, filter or overlays cannot be read; the pack named), `pack-pattern`,
`version-format-unreadable` (a damaged client jar) and `pack-record-unreadable` (a pack record that
cannot be read, or a kept ZIP whose size changed: import the pack again). A pack partial for the
target version and not accepted (a current collection moving to a later version) gives
`pack-not-accepted`, naming the pack and the version, with the full `mas environment set
--collection <id> --packs <every pack, this one :accept> --yes` that accepts it (the same packs, so
nothing is rendered again for it). Otherwise standard error says what the game renders with (`renders with A
(pack-…), B (pack-…, accepted for another version), then Minecraft 1.21.4; instance of environment
env-…`) and the game runs in the environment's own instance, `<data>/instances/<version>__<family>__<env-id>/`,
its packs copied into `game/resourcepacks/` and checked by SHA-256, written in `options.txt` in the
version's own option names (D-215). A pack is written in `incompatibleResourcePacks` only when the
version's game itself calls it `partial`: from 1.13 the game skips a compatible pack listed there.
Without packs, the shared instance `<version>__<family>/` exactly as before.

## Fabric mods (wave U6B)

A collection may also render with Fabric mods: `profile.mods` of `collection.json` 1.2, a set written
in SHA-256 order (Fabric Loader orders the mods; D-219). The mods are kept in the data folder,
`<data>/environments/mods/<sha256>.jar` and `.json`, their nested jars in `nested/`, never in a library,
never deleted, never downloaded (D-37, D-220). Mods are taken only on versions whose capture agent runs
Fabric Loader (the `fabric-*` families, from 1.15). A collection without mods keeps its bytes, its
instance and its output: nothing below is printed for it, and `environment show` adds the mod lines
only once a mod is kept.

| Command | What it does | `--json` |
|---|---|---|
| `mas mods list` | The mods kept, newest import first: name, id and version, SHA-256, source id (`mod-<12 hex>`), file and size, `depends`/`recommends`/`breaks`/`provides`, nested jars, the Java its classes need (D-221), the namespaces of its textures and models, whether it was approved to run. A record that cannot be read is named on standard error, code `1` | `ModsListSchema` |
| `mas mods import <jar>...` | Checks each jar (64 at most) as untrusted input and keeps it by its SHA-256, each on its own. Refusals carry their code in brackets and what to do: `not-found`, `not-a-jar`, `unreadable`, `unsafe-entry`, `encrypted`, `too-many-entries`, `too-large`, `corrupt`, `no-mod-metadata`, `invalid-mod-metadata`, `loader-not-supported` (a Forge mod, recognised and refused; NeoForge mods are kept since U6C, below), `several-loaders`, `nested-jar`, `cancelled`. Code `1` when a jar is refused | `ModImportSchema` |
| `mas environment set --collection <id> [--packs ...] [--mod <mod>... \| --no-mods] [--yes]` | `--mod` (repeated) gives the whole set: a mod kept by its SHA-256 or its first digits (8 at least, `mod-<12 hex>` too), or its jar file once imported. `--no-mods` removes them; without either they stay, and without `--packs` the packs stay. Without `--yes`: the change, the checks of the new list and, for a mod never launched, the warning that it runs its own code with your rights (a separate folder is not a sandbox; D-225); code `1`. With `--yes` the warning is printed again (on standard error with `--json`) and the mods are approved to run. `set --collection <id> --yes` alone approves the collection's mods without changing them | `EnvironmentViewSchema` |
| `mas environment checks --collection <id> [--mod <mod>... \| --no-mods]` | The checks before any launch (D-222) of the collection's mods or of the ones given, each with its level, code and a sentence: the problem, the file, what is expected and found, the effect on the images, what to do. Code `1` when one is an error | `ModChecksSchema` |
| `mas environment elements --collection <id> [--namespace <ns>] [--origin <origin>] [--offset 0] [--limit 50]` | The elements of the last integrated generation with their class (D-226): `in-files`, `registered`, `generated`, `environment`, `not-renderable`; the counts by class of the namespace kept, then one page | `EnvironmentElementsSchema` |
| `mas environment diagnostics --collection <id>` | The plain-text report of "Copy diagnostics" (D-227) on standard output, the logs folder on standard error | `EnvironmentDiagnosticsSchema` |

```powershell
npm run mas -- mods import "C:\mods\fabric-api.jar" "C:\mods\gems.jar"
npm run mas -- environment set --collection modded --mod 0123456789ab --mod "C:\mods\gems.jar"
npm run mas -- environment set --collection modded --mod 0123456789ab --mod "C:\mods\gems.jar" --yes
npm run mas -- environment checks --collection modded
npm run mas -- environment diagnostics --collection modded > diagnostics.txt
```

`set` refuses, nothing written nor approved, only mods on a version whose agent does not run Fabric
Loader (`mods-not-supported`) and a mod not kept (`mod-missing`). Any other error of the checks (a
dependency still to import, a version range…) is saved and shown: a generation refuses it until it is
solved. `update preview` and `collection regenerate` resolve the mods with the packs, against the agent
prepared (its family and Fabric Loader), the Java of the version and the agent's own mod id, as the
engine does: a problem stops that collection before any game is launched, with `mods-not-supported`,
`mod-missing`, `mod-not-approved` (with the `set --yes` that approves) or `mod-checks` (the first error
and `mas environment checks`), and `mod-unreadable` for a kept jar whose textures cannot be read.
Otherwise standard error says `renders with … Minecraft 1.21.4 and 2 Fabric mods (…)`, and the game
runs in the environment's instance, its mods copied into `mods/` beside the agent and checked by
SHA-256 (D-223).

## NeoForge mods (wave U6C)

A collection may render with NeoForge mods instead (D-228 to D-234): `profile.modLoader: "neoforge"` of
`collection.json` 1.3, written only with mods; a Fabric-mods collection stays 1.2 and keeps its bytes.
NeoForge is offered only on the versions that have a NeoForge capture agent in `agents.json` (the
`neoforge-*` families, 1.20.6 to 26.3, each pinned to one NeoForge release); `mas versions list` ends
with the line `NeoForge mods can be rendered on: …` when there is one. The mods of one collection are
all Fabric mods or all NeoForge mods. Forge is not supported (D-229).

- `mas mods import` keeps a NeoForge jar (`META-INF/neoforge.mods.toml`) in the same store, record
  `mas.mod` 1.1 with its `neoforge` metadata (D-230). It refuses a jar with both `fabric.mod.json` and
  `neoforge.mods.toml` (`several-loaders`: ask the author for the jar of one loader) and a Forge mod
  (`loader-not-supported`, its mod id named). `mas mods list` and `import` print each mod's `loader`
  line (`Fabric (fabric.mod.json)` or `NeoForge (neoforge.mods.toml, javafml [1,), license …)`), its id
  and version (the first `[[mods]]` entry; the others as `also`), its dependencies with their type,
  ordering and side, its mixins and access transformers, and its Jar-in-Jar mods and libraries.
- `mas environment set --mod …` with NeoForge mods writes 1.3 (`Would set the NeoForge mods …; NeoForge
  orders them`). Fabric and NeoForge mods together are refused, nothing written nor approved: each mod of
  the other loader is said with its `wrong-loader` sentence. NeoForge mods on a version without a
  NeoForge agent: `mods-not-supported`.
- `mas environment show` names the collection's loader (`NeoForge mods: NeoForge 21.4.161, family
  neoforge-1.21.2-1.21.4, Java 21`) and, when the version offers NeoForge, every loader it takes (`Mod
  loaders of 1.21.4: Fabric Loader 0.20.1 (…), NeoForge 21.4.161 (…)`). `--json` carries
  `modSupport.modLoader` and `modSupport.loaders`.
- `mas environment checks` and the checks of `show` and `set` run FancyModLoader's rules and print
  NeoForge's sentences (`describeModCheck(check, 'neoforge')`): `incompatible`, `discouraged`,
  `dependency-cycle`, `wrong-loader` besides the codes of U6B. `mas environment diagnostics` names
  NeoForge and carries FancyModLoader's log lines (`neoforgeLogTail`, 200 lines).
- `mas collection show` says `NeoForge orders them` on its `Mods` line.
- `update preview` and `collection regenerate` prepare the version with its NeoForge agent
  (`prepareVersion(…, { loader: 'neoforge' })`: NeoForge installed in the data folder, `Preparing
  Minecraft 1.21.4 with NeoForge...`), once per version and loader, and resolve the mods with the loader
  `neoforge`; the order of their textures follows FancyModLoader's, which places the agent by its jar's
  name in `mods/`. A launch FancyModLoader refuses ends at once with its own sentence (`NeoForge refused
  to start the game: …`) and `fix the mods of the environment`: running it again changes nothing.

```powershell
npm run mas -- mods import "C:\mods\gems-neoforge.jar"
npm run mas -- environment set --collection neo --mod 0123456789ab --yes
npm run mas -- update preview --collection neo --accept-license-ownership
```

## Export (wave 09)

Exports a collection to a standalone folder or a ZIP file, according to an export profile (five
provided profiles: `launcher`, `herald`, `archive`, `web`, `sprites-64`; personal profiles are those
of `settings.json`, `exports.profiles`). The library is only read. The format written is that of
`docs/ASSET_FORMAT.md`, parts C and D.

| Command | Effect | `--json` schema |
|---|---|---|
| `mas export run --collection <id> --profile <name> --out <folder> [--sizes <size,...>] [--zip] [--replace] [--dry-run] [--library <folder>]` | Exports. Relative `--out`: resolved from the current folder. It must be absent or empty. `--sizes` replaces the profile's size (see below). `--zip` writes a single `<folder>.zip` file whatever the profile (the `archive` profile does it by itself). Readable progress on standard error (not with `--json`); Ctrl+C cancels and leaves nothing that looks like a valid export (code `130`). | `ExportRunSchema` |
| `mas export run ... --dry-run` | Writes nothing: elements, image size (or sizes and their folders), files, estimated size, state of the destination and blocking problems | `ExportPlanSchema` |
| `mas export profiles list` | The provided profiles, then the personal ones by name | `ExportProfilesListSchema` |
| `mas export profiles show <name>` | A whole profile; unknown name: error, code `1` | `ExportProfileShowSchema` |

```text
npm run mas -- export profiles list
npm run mas -- export run --collection current --profile web --out ./export/web --dry-run
npm run mas -- export run --collection current --profile launcher --out ./export/launcher
npm run mas -- export run --collection current --profile archive --out ./export/archive --json
npm run mas -- export run --collection current --profile launcher --out ./export/launcher --replace
npm run mas -- export run --collection current --profile launcher --out ./export/sizes --sizes 16,32,64,source
```

**`--sizes`.** Pixels or `source` (the collection's size), separated by commas, at most 9, in any
order. One value exports one size, exactly as a profile of that size (`export.json` 1.0). Two or more
export one folder per size, ascending (`16px/`, `32px/`...), each laid out like an export of one size
(images, and its own `index.json`, `index.csv`, `catalogue.html` when the profile asks for them),
with `export.json` 1.1 at the root listing them (`sizes`, `contents.sizes`; D-154). Every size is
derived from the collection's own images, never enlarged: a size above them is an `upscale` problem
that names the size and the render size to regenerate the collection at. A profile with sprite sheets
keeps one size (`invalid-profile`). With `--json`, the plan gives `sizes` (null for one size) and the
result's `manifest` gives `sizes` and `contents.sizes`. A size equal to the collection's, named twice
(`64,source` on a 64 px collection), counts once.

**`--replace`.** Without it, a destination that already contains a previous export (`export.json` of
format `mas.export`, in the folder or in the ZIP) is refused. With it, the old export is MOVED aside,
as `<name>.replaced-<YYYYMMDD-HHMMSS>`, then sent to the Windows Recycle Bin if it is on a fixed
local drive; otherwise it stays aside (D-93). It is never permanently deleted. The message says where
it is; with `--json`, `previous` gives the `.replaced-…` path and `previousExport` says `place`
(`recycle-bin`, `aside`, or `unconfirmed` if it disappeared without Windows confirming the Recycle
Bin) and, outside the Recycle Bin, `reason`. Any other non-empty destination stays refused
(`destination-not-empty`). Nothing is written in the library, nor in a folder that contains it, nor
in the user's Minecraft folder or a folder that contains it (`destination-in-minecraft`, I-3, D-110).

**Warnings.** With `--json`, `warnings` gives each warning in English, and `warningDetails` (absent
before 2026-11-29) the same warning, in the same order, as a code and values: `left-out` (`count`,
`profile`), chosen elements left out by the profile's filters. A reader that does not know a code
shows the text of `warnings` (D-123).

**Exit codes.** `0`: exported (or plan without problems). `1`: the export cannot or could not be
done: unknown profile or collection, problem of an `ExportError` (code in brackets, then at most 10
problems and, for each, at most 10 element keys with their total), or `--dry-run` with at least one
problem (the plan is still printed, on standard output); among them `environment-changed` (wave U7,
D-238), when the collection's packs or mods changed after its last generation: render it again first.
`2`: usage error (`--collection`,
`--profile` or `--out` missing, unknown subcommand, `--replace` with `--dry-run`, a `--sizes` value that
is neither a whole number nor `source`). `130`:
interrupted. Errors go to standard error, as text, also with `--json`, like the other commands.

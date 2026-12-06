# Functional specification

What the software must do, from the point of view of its user. Each requirement has a number, a
priority and the wave that delivers it. Context and reasons are in the project's global context
(kept in the private archive of the development kit).

| Priority | Meaning |
|---|---|
| **P0** | Essential for version 1.0. |
| **P1** | Planned for version 1.0; may slip to 1.1 if a wave overruns, with the owner's agreement. |
| **P2** | After 1.0. The architecture must not prevent it. |
| **P3** | Idea noted, not planned. |

## 1. Rendering

| No. | Requirement | Priority | Wave |
|---|---|---|---|
| F-100 | Every image is produced by the rendering engine of the collection's Minecraft version, while it runs. | P0 | 01, 03, 04 |
| F-101 | Inventory icon of every element of the creative inventory, identical to what the game shows: blocks in perspective, flat items, complete 3D models, layers and tints assembled. | P0 | 03 |
| F-102 | Elements drawn by code (chest, bed, banner, shield, trident, heads…) have their final render. | P0 | 03 |
| F-103 | Transparent background, exact alpha, including for translucent elements. | P0 | 03 |
| F-104 | Configurable resolution from 16 to 2048 px; edge smoothing by supersampling. | P0 | 03 |
| F-105 | Item variants that have their own appearance (potions, arrows, books, fireworks…) exported separately. | P0 | 03 |
| F-106 | Block view: 3D render of a block state and of assemblies (whole door, bed, tall plant, double chest). | P1 | 03 |
| F-107 | Visual stages and states of a block (crop growth, lit or unlit). | P1 | 03 |
| F-110 | Portrait of every entity of the version, with its real models and its real rendering engine. | P0 | 04 |
| F-111 | Entity studio: consistent angle, automatic framing, preserved proportions, neutral and reproducible lighting, no interface. | P0 | 04 |
| F-112 | Entity variants exported one by one (colours, types, coats, professions, sizes). | P0 | 04 |
| F-113 | Several camera angles per entity (front, side, back). | P1 | 04 |
| F-114 | Optional shared scale between entities. | P1 | 04 |
| F-115 | Worn equipment, saddle, armour, held items. | P2 | — |
| F-116 | Particular poses and animations. | P3 | — |
| F-120 | An impossible render produces an explicit error. Never a replacement image, never an approximate engine. | P0 | 01 |
| F-121 | Every image is checked: dimensions, non-empty content, object not cut off, no missing texture. | P0 | 03 |

## 2. Minecraft versions

| No. | Requirement | Priority | Wave |
|---|---|---|---|
| F-200 | List the official versions: stable ones, and snapshots as an option. | P0 | 02 |
| F-201 | Download a version from the official servers, with fingerprint checks. | P0 | 02 |
| F-202 | Install the Java required by each version, without depending on the machine's Java. | P0 | 02 |
| F-203 | Start any supported version in an isolated environment, without touching the user's Minecraft installation. | P0 | 02 |
| F-204 | Install the loader and the capture agent suited to the version. | P0 | 02 |
| F-205 | Monitor the game process: startup, heartbeat, memory, clean close, forced stop if needed. | P0 | 02 |
| F-206 | Clearly refuse an unsupported version. | P0 | 02 |
| F-207 | Two reference versions: the latest stable and 1.8. | P0 | 01 to 04 |
| F-208 | Versions 1.12.2, 1.16.5, 1.20.1, 1.21.x, and the stable version before the latest (two consecutive versions, to prove a real update). | P0 | 05 |
| F-209 | Other version families, on demand. | P1 | 05 (reusable) |
| F-210 | No account connection needed; statement of game ownership at first launch. | P0 | 02, 07 |
| F-211 | Cache management: see the space used, remove a version, a runtime or an instance. | P1 | 07 |

## 3. Collections and profiles

| No. | Requirement | Priority | Wave |
|---|---|---|---|
| F-300 | Create several collections, each with its own version and profile, without mixing data. | P0 | 06 |
| F-301 | Historical collection: frozen after generation. | P0 | 06 |
| F-302 | "Minecraft Vanilla — Current" collection: follows the latest stable version. | P0 | 06 |
| F-303 | Snapshot and custom collections. | P1 | 06 |
| F-304 | Profile: version, resolution, categories, render settings, variants, folder, transparency, sorting, comparison. | P0 | 06 |
| F-305 | Every image keeps the version that produced it. | P0 | 06 |
| F-306 | Find an element in all collections; say clearly when it does not exist in a version. | P0 | 06, 08 |
| F-307 | Mapping table between old and modern identifiers, documented and hand-correctable. | P1 | 06 |
| F-308 | Duplicate a profile, rename a collection, change its folder. | P1 | 07 |
| F-309 | Delete a collection after a warning that asks to confirm it; its folder goes to the Windows Recycle Bin, never deleted for good (D-243, owner's request of 6 December 2026; not counted in the state at 1.0 below). | P1 | after U7 |

## 4. Differential update

| No. | Requirement | Priority | Wave |
|---|---|---|---|
| F-400 | Detect that a newer stable version exists and that the current collection is no longer up to date. | P0 | 06 |
| F-401 | Compute what is new, modified, removed, taking dependencies into account (a shared texture touches several images). | P0 | 06 |
| F-402 | Render only what is necessary. Unchanged images are neither redone nor replaced. | P0 | 06 |
| F-403 | Preview mode: renders in `NEW` and `UPDATED`, report, no change to the library. | P0 | 06 |
| F-404 | Integration mode, after explicit validation: addition, controlled replacement, archiving, index update. | P0 | 06 |
| F-405 | Accept or reject element by element. | P0 | 06, 08 |
| F-406 | Elements removed from the game are flagged, never deleted automatically. | P0 | 06 |
| F-407 | Transactional writes: an interruption leaves the library intact. | P0 | 06 |
| F-408 | Resume an interrupted generation. | P0 | 06 |
| F-409 | History of operations and reports that can be consulted. | P0 | 06, 08 |
| F-410 | Regenerate a single element, a category, or only the elements touched by a change. | P1 | 06 |
| F-411 | Queue of several collections. | P1 | 06 |
| F-412 | Library verification: missing files, corrupted PNGs, identifiers without an image, duplicates, inconsistent metadata, incorrect resolutions. | P0 | 06 |
| F-413 | Rename suggestion (one removed and one new with identical images), subject to validation. | P2 | — |

## 5. Desktop application

| No. | Requirement | Priority | Wave |
|---|---|---|---|
| F-500 | Windows 10 and 11 application with a polished visual identity, dark mode and light mode. | P0 | 07 |
| F-501 | Navigation: Dashboard, Collections, Explorer, Versions, Rendering Studio, Updates, Reports, Settings. | P0 | 07, 08 |
| F-502 | Dashboard: active collection, version, element counts per type, last generation, synchronisation state, latest Minecraft version, pending updates, recent operations. | P0 | 07 |
| F-503 | Collections: create, configure, launch, verify, see the state. | P0 | 07 |
| F-504 | Explorer: thumbnail grid that stays smooth over several thousand elements; search by name and by identifier; filters by category, version, date added, new or modified. | P0 | 08 |
| F-505 | Element sheet: high-resolution preview on a checkerboard, metadata, copy of the identifier, opening of the file, history across versions. | P0 | 08 |
| F-506 | Versions: installed, available, supported or not, space used. | P0 | 08 |
| F-507 | Rendering Studio: version, client state, current category, done and remaining, progress, errors, logs, latest results; full or per-category generation. | P0 | 08 |
| F-508 | Comparison: old and new image side by side, overlay, visual difference, metadata, accept, reject, open the files. | P0 | 08 |
| F-509 | Reports: history of generations and updates. | P0 | 08 |
| F-510 | Settings: library folder, default resolution and format, render and launch settings, cache, application updates, theme, logs. | P0 | 07 |
| F-511 | The interface stays usable during a generation. | P0 | 08 |
| F-512 | Every button has a real function. Every important operation asks for confirmation. Every error is explained with what can be done. | P0 | 07, 08 |
| F-513 | Changed to **English only (D-134)**: the interface is in English, with its strings kept in translation files (single language `en`); the language choice and the French locale are removed. | P1 | 07 |
| F-514 | Historical comparator: the evolution of an element across all collections. | P1 | 08 |
| F-515 | Entity gallery with their variants. | P1 | 08 |
| F-516 | Dashboard indicator when a new Minecraft version is available, without changing anything. | P0 | 08 |

### 5.1 State after wave 08

The requirements that wave 08 was to deliver (F-211, F-306, F-405, F-409, F-504 to F-509, F-511,
F-512, F-514 to F-516) were **delivered, pending the owner's check**. The screens as built are
described in [UI_DESIGN.md](UI_DESIGN.md), section 6; the proofs in
the archived test plan (D-137), section 2.6.

| No. | State | Where and how |
|---|---|---|
| F-211 | Delivered (waves 07 and 08) | Versions screen: space used, installation, verification and removal of a cached version, with confirmation; cache cleaning never runs at the same time as an operation that reads the store (D-87) |
| F-306 | Delivered | "In the other versions" in an element's sheet; absence from a version is stated |
| F-405 | Delivered | Update review: accept, reject, skip, undo, per element or per group, by keyboard or mouse |
| F-409 | Delivered | Reports screen: history of generations, updates and verifications, report opened in the window |
| F-501 | Delivered | The eight sections are in the rail |
| F-504 | Partial: revised memory budget met on the measurement, 894 MB at most in real use after the D-126 fix (#38) | Virtualised grid, search by name and identifier (one simple typo tolerated), combinable filters. At 5,000 elements, since wave 11 (D-114), scrolling runs at 119 to 120 frames per second with no frame over 32 ms and the first search takes 104 to 113 ms: these budgets are met. Memory meets the revised budget adopted on 29 November 2026: 680.6 MB at rest, 921.2 MB at most, of which 398 MB for the render page (test plan 2.6.1, archived, D-114). In real use, with real collections, 1,471 MB at most remain above it (#38). |
| F-505 | Delivered | Sheet in the inspector; history of an element across all collections |
| F-506 | Delivered | Versions screen |
| F-507 | Delivered, with the reservations below | Rendering Studio: client state, progress, errors, journal, latest renders, launch, clean stop, resume |
| F-508 | Delivered | Comparator: side by side, overlay, blink, difference; accept, reject, open the file |
| F-509 | Delivered | Reports screen |
| F-511 | Delivered | The studio follows the game while the rest of the window stays usable |
| F-512 | Delivered | No control without an effect; confirmation before integration, regeneration, cache cleaning |
| F-514 | Delivered | Historical timeline of an element |
| F-515 | Delivered | Gallery of entities and their variants |
| F-516 | Delivered | Dashboard indicator: newer stable version, images waiting; nothing is changed |

**Other section 4 requirements touched by the interface** (engine delivered in wave 06): F-400 and
F-516 (detection, indicator), F-403 and F-404 (preview, then integration after review), F-410
(regenerate an element from its sheet) and F-412 (verification started from Reports) now have
their screen.

**Known limits, written plainly** (partial or deferred):

- **Studio in memory.** The studio observer lives in the engine, in memory (D-85). After an engine
  restart, the screen starts again from zero; it does not recover the state of a session already
  open. Deferred: read the state back from disk, if the owner asks.
- **Studio journal.** Only `session.log` is read; the game's journal (`game.log`) is not shown.
- **Session folder.** `shell.openFolder` only opens the library, the logs and the data folder; the
  studio screen opens the data folder and shows the session's path. Partial.
- **Regeneration during a pending plan.** A regeneration is refused while an update plan is waiting:
  the user integrates or rejects it first.
- **Thumbnails.** They are never deleted automatically (I-5, D-82); they are removed with the data
  folder.
- **`sharp` not used.** Thumbnails are reduced in pure JavaScript (D-82, provisional, awaiting the
  owner); `sharp` remains considered in wave 09 if exports need it.
- **Keyboard shortcuts.** Fixed by D-88, provisional, awaiting the owner.

## 6. Exports and integrations

| No. | Requirement | Priority | Wave |
|---|---|---|---|
| F-600 | Individual PNG per element, without name collisions. | P0 | 06 |
| F-601 | Versioned, documented and stable JSON index. | P0 | 06, 09 |
| F-602 | CSV export. | P0 | 09 |
| F-603 | Export by category, export of a whole collection, optional ZIP. | P0 | 09 |
| F-604 | Export profiles (launcher 256 px, Herald 512 px, archive, web). | P0 | 09 |
| F-605 | Sprite sheets with a coordinate index. | P0 | 09 |
| F-606 | Standalone thumbnail catalogue (HTML page). | P1 | 09 |
| F-607 | Integration contract for the launcher and Herald. | P0 | 09 |
| F-608 | TypeScript reading SDK. | P0 | 09 |
| F-609 | Runnable example that reproduces the launcher's current icon chain from a MAS library. | P1 | 09 |

### 6.1 State after wave 09

The requirements that wave 09 was to deliver (F-601 to F-609, and F-600 through the export) were
**delivered, pending the owner's check**, with the limits written below. The format is described in
[ASSET_FORMAT.md](ASSET_FORMAT.md), parts C and D; the decisions in
[TECHNICAL_DECISIONS.md](TECHNICAL_DECISIONS.md), D-91 to D-99; the proofs in
the archived test plan (D-137), section 2.7.

| No. | State | Where and how |
|---|---|---|
| F-600 | Delivered (waves 06 and 09) | Library: one PNG per element, without name collisions (wave 06). Export: one PNG per element, copied as is when the requested size is the source's, otherwise reduced; three folder layouts (`category`, `type`, `flat`, D-96), paths that differ only by case are refused, never renamed (`packages/core/src/export/layout.ts`) |
| F-601 | Delivered | The export's `index.json`: the part B format, limited to the exported elements, with the path, dimensions and fingerprints of the exported images (`export/exportIndex.ts`). Frozen schema (D-97) |
| F-602 | Delivered | `index.csv`: UTF-8 with byte order mark, comma separator, CRLF line endings, fields quoted per RFC 4180 (`export/csvWriter.ts`, ASSET_FORMAT C.3). In the `archive` profile, or in any personal profile that asks for it |
| F-603 | Delivered, **partial on the command line** | Export of a whole collection, as a folder or a single ZIP file: application (a collection's page) and `mas export run --collection <id> --profile <name> --out <folder> [--zip]`. Export by categories or by chosen elements: the engine does it (`ExportScope`), and the application offers it from the explorer (the chosen element, or the search and filter results); the command line only exports the whole collection |
| F-604 | Delivered | Five provided profiles: `launcher` (256 px), `herald` (512 px), `archive` (source size, CSV, ZIP), `web` (128 px, catalogue) and `sprites-64` (64 px tile sheets). Personal profiles: created, duplicated, edited and deleted in Settings, kept in `settings.json` (`exports.profiles`, `export/profiles.ts`); `mas export profiles list\|show` |
| F-605 | Delivered | `sheets/sprites.json` and `sheets/<group>-<n>.png`: square tiles without margin, grouped by render, by type or in a single group, at most `maxSheetSize` px per side (4,096 by default, 8,192 in the `sprites-64` profile) (`export/spriteSheetBuilder.ts`, `imaging/pngStream.ts`, ASSET_FORMAT C.4) |
| F-606 | Delivered | `catalogue.html` of the `web` profile: a standalone page, search by name and identifier, filter by type, checkerboard behind each image, light and dark themes, English texts, no focus outline, no internal scrolling, nothing loaded from another site (`export/catalogue.ts`) |
| F-607 | Delivered | ASSET_FORMAT parts C and D: contents of an export, duties of consumers, migration of the launcher chain. **Contract 1.0 frozen on 28 November 2026** (D-97): `mas.asset-index`, `mas.sprite-sheets` and `mas.export` 1.0, schemas published in `packages/contracts/schemas/` and copied into every export |
| F-608 | Delivered | `@mas/sdk` 1.0.0 (`packages/sdk`): `openLibrary` on `LIBRARY/` or on an export, search by key, identifier, type, category, creative tab, entity group, reading of the sprite sheets; no runtime dependency (D-95); its major version follows that of the formats (D-98) |
| F-609 | Delivered | `packages/sdk/examples/hemisphere-sd.ts`: from a `sprites-64` export, writes the Shopping District item and creature lists and copies their sheets. On the real export: 2,021 items and 441 creatures |

**Real proofs** (collection `current`, Minecraft 26.3, 512 px render, 2,913 elements, revision 2).
The five profiles were exported; the source library had the same fingerprint before and after
(6,883 files):

| Profile | Files | Bytes | Duration |
|---|---|---|---|
| `launcher` (256 px) | 2,916 | 29,533,016 | 33.6 s |
| `herald` (512 px) | 2,916 | 45,581,605 | 2.0 s |
| `archive` (source, CSV, ZIP) | one ZIP of 2,918 entries (2,917 files and `export.json`) | 46,323,665 | 0.9 s |
| `web` (128 px, catalogue) | 2,917 | 20,078,633 | 20.3 s |
| `sprites-64` | 2,921 | 17,041,372 | 19.0 s (three sheets: inventory 2,056, blockstate 301, entity 556) |

**Known limits, written plainly** (partial or deferred):

- **Command line.** `mas export run` exports a whole collection; categories and the explorer
  selection go through the application.
- **Never enlarge.** A profile whose size exceeds that of the collection's images is refused, and the
  message says which resolution to regenerate (`--dry-run` shows it).
- **Reduction in pure JavaScript** (D-91, provisional, awaiting the owner): `sharp` is not used; it
  remains the option behind `resizeToFit` if a measurement ever exceeds the budget.
- **ZIP without ZIP64** (D-94): an archive of more than 65,534 entries or 4,294,967,294 bytes is
  refused; the export must then be done as a folder.
- **An export only replaces on request.** A destination that contains anything other than a previous
  export is refused; a previous export is moved alongside (`…replaced-<date>-<time>`), never deleted
  (D-93).
- **SDK not published.** `@mas/sdk` is not on an npm registry: it is copied into the consumer's
  repository or referenced with `file:` (D-95, D-14). It needs Node 24 or newer, which runs its
  TypeScript sources. Its number 1.0.0 is provisional (D-98).
- **Launcher example.** `hemisphere-sd.ts` shows how the launcher's build script can read an export;
  it does not change the launcher's repository. It refuses an export whose inventory icons are spread
  over several sheets.
- **`sprites-64` budget.** Met only outside coverage instrumentation (archived test plan, section 6).

## 7. Distribution and application updates

| No. | Requirement | Priority | Wave |
|---|---|---|---|
| F-700 | Windows `.exe` installer, Start menu shortcut, optional desktop shortcut, clean uninstall. | P0 | 10 |
| F-701 | Data and the library survive an update and an uninstall. | P0 | 10 |
| F-702 | Automatic publication: tag, build, tests, installer, checksums, GitHub Release, release notes. | P0 | 10 |
| F-703 | The application shows its version, the latest available and what is new; downloads, installs, restarts. | P0 | 10 |
| F-704 | "Check for updates" button, notification, automatic-check setting. | P0 | 10 |
| F-705 | Stable and beta channels. | P0 | 10 |
| F-706 | Integrity checked before installation; network errors handled. | P0 | 10 |
| F-707 | No update during a generation or an integration. | P0 | 10 |
| F-708 | No token in the application. | P0 | 10 |
| F-709 | Manual fallback publication procedure. | P0 | 10 |

## 8. Project and longevity

| No. | Requirement | Priority | Wave |
|---|---|---|---|
| F-800 | Everything needed to resume the project is in GitHub. | P0 | All |
| F-801 | Each wave leaves a report, a progress state and a tag. | P0 | All |
| F-802 | No game file, generated image or secret in the repository; automatic check. | P0 | 00 |
| F-803 | Documented procedure for a new Minecraft version. | P0 | 05, 11 |
| F-804 | Documented procedure for recovery after a lost conversation or a change of computer. | P0 | Kit |

## 9. Quality requirements

| Topic | Requirement |
|---|---|
| Reliability | A generation of several thousand elements completes without crashing or leaking memory. |
| Integrity | No sequence of interruptions leaves an inconsistent library. |
| Performance | Smooth explorer (60 frames per second when scrolling) over 5,000 elements; render targets in `RENDERING_GUIDE.md`. |
| Clarity | Every failure is visible, explained and logged. |
| Security | See `SECURITY.md`. |
| Maintainability | Modules with controlled boundaries; formats defined once; tests at every level. |

## 10. Additional features studied

Ranking of the leads from the requirements brief, by value and complexity.

| Lead | Value | Complexity | Decision |
|---|---|---|---|
| Library verification | High | Low | **P0**, wave 06 (F-412) |
| Detection of new versions | High | Low | **P0**, waves 06 and 08 (F-400, F-516) |
| History of generations | High | Low | **P0**, waves 06 and 08 (F-409) |
| Sprite sheets | High (the launcher already uses one) | Medium | **P0**, wave 09 (F-605) |
| Export profiles | High | Low | **P0**, wave 09 (F-604) |
| Optimised generation (one element, one category, queue) | High | Medium | **P1**, wave 06 (F-410, F-411) |
| Historical comparator | Medium | Low once several collections are in place | **P1**, wave 08 (F-514) |
| Entity gallery | Medium | Low | **P1**, wave 08 (F-515) |
| Variant preview | Medium | Low | **P1**, wave 08 (in an element's sheet) |
| Resource packs | High in the long run | High (priorities, dependencies, fingerprints) | **P2**, after 1.0: delivered in wave U6A (D-210 to D-217), from Minecraft 1.6.1; the texture packs of 1.0 to 1.5.2 are not loaded (D-213). |
| Vanilla versus pack comparison | Medium | Low once packs are handled | **P2**: per element in wave U6A (D-218); wave U7 adds the comparator of the game files of any two versions, with the dimensions and transparency of each image (D-236), and the provenance of an element in its sheet (D-237); an element is compared across collections in its sheet (wave 08). |
| Shared render cache | Medium (time saved on collections that share versions) | Medium | **P2**, wave U7 (D-235): reuse across collections for an exact rendering context, checked by sample renders. |
| Entity equipment and poses | Medium | High, per version family | **P2** (F-115) |
| Animations | Low | High | **P3** (F-116) |
| Modded content | Low for current use | High | **P3**: Fabric mods delivered in wave U6B (D-219 to D-227), from Minecraft 1.15, validated; NeoForge mods delivered in wave U6C (D-228 to D-234) on eleven versions from 1.20.6, validated; Forge mods are not supported (D-229). |

## 11. Out of scope for version 1

Minecraft Bedrock, versions before 1.8, macOS and Linux, account connection, texture editing, online
publication of libraries (generated images stay on the machine).

## 12. State of the requirements at version 1.0 (wave 11, 29 November 2026)

Wave 11's summary, requirement by requirement. "Delivered" means: the code exists, a test exercises
it and the proof is in the report of the wave that delivered it (private archive). This table is not
a validation. The wave 11 proofs are in the private archive.

| Priority | Requirements | Delivered | Delivered, with a precision or reservation | Partial | Deferred or dropped |
|---|---|---|---|---|---|
| P0 | 75 | 56 | 15 | 3 (F-500, F-504, F-801) | 1 (F-702) |
| P1 | 16 | 14 | 2 | 0 | 0 |
| P2 | 2 | 0 | 0 | 0 | 2 (F-115, F-413) |
| P3 | 1 | 0 | 0 | 0 | 1 (F-116) |

Two of the four P0 requirements that are not fully delivered depend on the owner alone: F-702 needs a
publication, and F-801 needs the `wave-NN-validated` tags, which only the owner sets.

| No. | Priority | State at 1.0 |
|---|---|---|
| F-100 | P0 | Delivered |
| F-101 | P0 | Delivered (visual review by the owner) |
| F-102 | P0 | Delivered; limits: docs/RENDERING_GUIDE.md |
| F-103 | P0 | Delivered |
| F-104 | P0 | Delivered |
| F-105 | P0 | Delivered |
| F-106 | P1 | Delivered |
| F-107 | P1 | Delivered |
| F-110 | P0 | Delivered; player excluded, written down |
| F-111 | P0 | Delivered |
| F-112 | P0 | Delivered; baby villager reservation |
| F-113 | P1 | Delivered |
| F-114 | P1 | Delivered; D-55 to the owner |
| F-115 | P2 | Deferred (after 1.0): issue #25 |
| F-116 | P3 | Dropped for 1.x: low value, high cost (section 10) |
| F-120 | P0 | Delivered |
| F-121 | P0 | Delivered |
| F-200 | P0 | Delivered |
| F-201 | P0 | Delivered |
| F-202 | P0 | Delivered |
| F-203 | P0 | Delivered |
| F-204 | P0 | Delivered |
| F-205 | P0 | Delivered |
| F-206 | P0 | Delivered |
| F-207 | P0 | Delivered: 26.3 and 1.8 passed the real-game tests in wave 11 |
| F-208 | P0 | Delivered |
| F-209 | P1 | Delivered for the versions in the `VERSION_COMPATIBILITY.md` table |
| F-210 | P0 | Delivered |
| F-211 | P1 | Delivered |
| F-300 | P0 | Delivered |
| F-301 | P0 | Delivered |
| F-302 | P0 | Delivered |
| F-303 | P1 | Delivered |
| F-304 | P0 | Delivered |
| F-305 | P0 | Delivered |
| F-306 | P0 | Delivered |
| F-307 | P1 | Delivered |
| F-308 | P1 | Delivered |
| F-400 | P0 | Delivered |
| F-401 | P0 | Delivered |
| F-402 | P0 | Delivered; D-11 |
| F-403 | P0 | Delivered |
| F-404 | P0 | Delivered |
| F-405 | P0 | Delivered |
| F-406 | P0 | Delivered |
| F-407 | P0 | Delivered |
| F-408 | P0 | Delivered |
| F-409 | P0 | Delivered |
| F-410 | P1 | Delivered |
| F-411 | P1 | Delivered |
| F-412 | P0 | Delivered |
| F-413 | P2 | Deferred (after 1.0): issue #26 |
| F-500 | P0 | Partial: delivered on Windows 10, Windows 11 not tried (issue #27) |
| F-501 | P0 | Delivered |
| F-502 | P0 | Delivered |
| F-503 | P0 | Delivered |
| F-504 | P0 | Partial: scrolling met and search partly met in wave 11; revised memory budget adopted by the owner and met on 29 November 2026 (D-114), 894 MB at most in real use after the D-126 fix (#38) |
| F-505 | P0 | Delivered |
| F-506 | P0 | Delivered |
| F-507 | P0 | Delivered; limits in 5.1 |
| F-508 | P0 | Delivered |
| F-509 | P0 | Delivered |
| F-510 | P0 | Delivered |
| F-511 | P0 | Delivered |
| F-512 | P0 | Delivered |
| F-513 | P1 | Changed to English only (D-134) |
| F-514 | P1 | Delivered |
| F-515 | P1 | Delivered |
| F-516 | P0 | Delivered |
| F-600 | P0 | Delivered |
| F-601 | P0 | Delivered |
| F-602 | P0 | Delivered |
| F-603 | P0 | Delivered; CLI: whole collection |
| F-604 | P0 | Delivered |
| F-605 | P0 | Delivered |
| F-606 | P1 | Delivered |
| F-607 | P0 | Delivered |
| F-608 | P0 | Delivered (SDK not published, D-95) |
| F-609 | P1 | Delivered |
| F-700 | P0 | Delivered locally; guided check by the owner |
| F-701 | P0 | Delivered locally; D-106 to the owner |
| F-702 | P0 | Deferred: no public release yet (published from the owner's PC, D-132), to be proven by `v1.0.0-beta.1` |
| F-703 | P0 | Delivered locally; real flow after F-702 |
| F-704 | P0 | Delivered |
| F-705 | P0 | Delivered |
| F-706 | P0 | Delivered |
| F-707 | P0 | Delivered |
| F-708 | P0 | Delivered |
| F-709 | P0 | Delivered |
| F-800 | P0 | Delivered; D-64 to the owner |
| F-801 | P0 | Partial: tags to the owner |
| F-802 | P0 | Delivered |
| F-803 | P0 | Delivered; completed by `docs/MAINTENANCE.md` (wave 11) |
| F-804 | P0 | Delivered; procedure replayed on a fresh clone in wave 11 |

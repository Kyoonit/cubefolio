# Major update plan: audit and waves U1 to U7

Written on 2 December 2026, wave U0 (audit). This document is the state of the major update that
follows `1.0.0-beta.1`: what the audit found, the order of the work, and what each wave delivers.
It is updated at the end of every wave. The new waves are named **U1 to U7** so that they are not
confused with the development waves 00 to 11 that the decisions refer to.

## 1. Status

| Wave | Scope | Size | Status |
|---|---|---|---|
| U0 | Audit, plan, open decisions | — | Validated by the owner on 2 December 2026 |
| U1 | Interface fixes, collection folder follows its name, snapshots visible | Medium | Delivered on 4 December 2026 (branch `feature/u1-interface-rename`), validated by the owner on 4 December 2026; see section 9 |
| U2 | Updater hardening (the updater already exists) | Small | Delivered on 4 December 2026 (branch `feature/u2-updater-hardening`), validated by the owner on 4 December 2026; see section 10 |
| U3 | Size presets, several sizes in one generation, live render feed | Medium | Delivered on 4 December 2026 (branch `feature/u3-sizes-live-feed`), validated by the owner on 4 December 2026; see section 11 |
| U4 | Version support model, snapshot rendering, asset change detection | Large | Delivered on 4 December 2026 (branch `feature/u4-snapshots-versions`), validated by the owner on 4 December 2026; see section 12 |
| U5 | Missing versions after 1.8 (U5A), versions before 1.8 (U5B) | Very large | Delivered on 5 December 2026 (branch `feature/u5-historical-versions`), validated by the owner on 5 December 2026; see section 13 |
| U6 | Collection environments: resource packs (U6A), Fabric mods (U6B), NeoForge (U6C) | Very large | U6A delivered on 5 December 2026 (branch `feature/u6a-resource-packs`), validated by the owner on 5 December 2026; see section 14. U6B delivered on 5 December 2026 (branch `feature/u6b-fabric-mods`), validated by the owner on 5 December 2026; see section 15. U6C (NeoForge; Forge not supported, D-229) delivered on 5 December 2026 (branch `feature/u6c-neoforge`), validated by the owner on 5 December 2026; see section 16 |
| U7 | Shared render cache, comparator, provenance, metadata, history, search | Medium | Delivered on 6 December 2026 (branch `feature/u7-cache-comparator`), validated by the owner on 6 December 2026; see section 17 |

## 2. Audit

### 2.1 What already exists and is reused

Several items of the request are already in the application. They are extended, not rebuilt.

| Request | Existing system | State found |
|---|---|---|
| 1.4 English only | D-134: one locale `en`, installer `en_US` only (`multiLanguageInstaller: false`) | Done; only small residues remain (U1) |
| 2 Updater from GitHub | electron-updater, repository `Kyoonit/cubefolio` in `apps/desktop/src/shared/product.ts`, Ed25519-signed channel files, SHA-512 checked twice, retries with backoff, stable and beta channels, progress, release notes, manual check, install now or on exit, refused during a generation (D-100 to D-108, D-136) | About 80 % of the request; gaps listed in U2 |
| 3.1 64 px | The collection size is a free integer from 16 to 2048 (`packages/contracts/src/collection.ts`); exports already offer 16 to 2048 | Only the window's lists start at 128 (`wizardLogic.ts:38`, `settingsLogic.ts:19`) |
| 3.3 Live view of the renders | `studioObserver.ts` keeps the 24 latest rendered images, real throughput (`ratePerSecond`) and ETA, sent every 250 ms; the studio shows them as a strip | Real events exist; the visual and the stages are missing |
| 4.1 Snapshots | Mojang's manifest (cache 10 min, dated offline copy, D-29), a "show snapshots" setting | Bug: the engine drops snapshots before they reach the window (`catalogCommands.ts:27,30`) |
| 4.2 Recent versions | `fabric-26` builds one jar per version from source variants (`mc262`, `mc263`, `mc264`, D-57); 26.4-pre-2 already compiles | Weekly snapshot ids are not normalised for Fabric Loader (`build.gradle.kts:59-60`) |
| 6 Mods and packs | Namespaced ids everywhere; the agent enumerates whole registries (mod content would appear); `resourcePacks: []` reserved in the profile; namespace-aware resource graph | Engine vanilla-only by design: shared instance per version, `mods/` wiped at each launch, only the client jar read |
| 7.2 Comparator | Historical comparator (F-514), update preview, `reference compare` | Between collections only |
| 7.3 Element sheet | Element sheet in the explorer (D-127) | No provenance fields yet |
| 7.4 Metadata export | `export.json`, `index.json`, CSV and catalogue (part C of `ASSET_FORMAT.md`) | No environment or sizes fields |
| 7.5 History | `history.json` 1.1 per collection (F-409, D-121) | No environment changes |
| 7.6 Search | Engine index with one typo tolerated (D-83, D-125), namespaces accepted | No filters by source, mod or pack |

### 2.2 Problems found

| No. | Problem | Where | Wave |
|---|---|---|---|
| A-1 | Snapshots never reach the window: the "show snapshots" setting filters an already empty list | `apps/desktop/src/engine/catalogCommands.ts:27,30` | U1 |
| A-2 | The element sheet stops being sticky as soon as it is taller than the window, and is never sticky under 64em (it moves above the grid) | `renderer/layout/Frame.tsx:55-56`, `styles/layout.css:95-114`, `inspectorPlacement.ts` | U1 |
| A-3 | The search field sits higher than the collection select and the gallery button: the bar aligns the bottom of each block (`align-items: end`) and the search block ends with its hint line | `screens/explorer/explorer.css:14-47`, `ExplorerControls.tsx:44-81`, `components/Field.tsx` | U1 |
| A-4 | No scroll lock behind modal dialogs; a tall dialog is moved to `scrollY + 16` and scrolls with the page; `ConfirmDialog` duplicates `useModalDialog` | `components/useModalDialog.ts`, `ShortcutsHelp.tsx`, `ConfirmDialog.tsx:48-75` | U1 |
| A-5 | Renaming a collection changes its display name only; the folder is the id (`collections/<id>`, lowercase slug enforced by `CollectionPathSchema`); transactions work inside one collection folder and cannot rename it; `library.json` is written outside any journal | `contracts/src/library.ts:28`, `core/src/library/collection.ts:318-334`, `transaction.ts` | U1 |
| A-6 | Three separate size lists in the window | `wizardLogic.ts:38`, `settingsLogic.ts:19`, `exportLogic.ts:36` | U3 |
| A-7 | A collection stores one size; an export writes one size | `collection.ts:59`, `exportProfile.ts:38`, `exportManifest.ts:51` | U3 |
| A-8 | `byRender` and `byCategory` of the studio snapshot are always empty | `studioObserver.ts:322-326` | U3 |
| A-9 | The collection kind `snapshot` (a fixed-version collection) uses the same word as Minecraft snapshots | `contracts/src/library.ts` (`COLLECTION_KINDS`) | U4 |
| A-10 | Nothing exists before 1.8: no family, no options preset, `resourceEpochFor` throws, legacy asset indexes (`virtual`, `map_to_resources`) are not handled | `families.ts`, `instanceManager.ts:48-68`, `resourceGraph.ts:46-56`, `installer.ts:95-107` | U5B |
| A-11 | Instances are shared per version and family; `mods/` is wiped at each launch; the resource graph reads the client jar only; fingerprints carry no source identity | `instanceManager.ts:246-280`, `resourceReader.ts`, `fingerprinter.ts` | U6 |
| A-12 | Updater: no fallback host, no stall watchdog on the download, `Retry-After` ignored, the "on exit" path skips the second SHA-512 check, no diagnosis after an installer that failed midway, the repository is written in two places | `apps/desktop/src/main/updater/`, `electron-builder.yml` | U2 |
| A-13 | No automated check of any kind since D-137, including the "no internal scroll" and "no word broken across lines" checks the owner's interface rules call for | whole repository | Decision T-1 |
| A-14 | Documentation drift: D-106 named the old data folders; `ROADMAP.md` still mentioned end-to-end tests | `docs/TECHNICAL_DECISIONS.md`, `ROADMAP.md` | Fixed in U0 |

### 2.3 Conflicts between the request and the project's rules

| No. | Conflict | Resolution proposed |
|---|---|---|
| C-1 | "Each wave has its own tests" against D-137 (automated tests retired on 2 December 2026) | Owner's decision T-1 (section 3) |
| C-2 | "The shortcuts menu has its own vertical scroll" and "the preview always stays visible" against the rule "no internal scrolling, ever" | The shortcuts dialog is laid out in columns that fit common windows; in a window too short, the dialog's full-window layer scrolls while the page behind is locked (it replaces the page, it is not a frame inside it). The preview: only the preview block (image, name, main actions) is pinned, it always fits the window; the long details follow it in the page flow. No frame scrolls inside the page. |
| C-3 | "Render every size" against I-1 (real rendering only) | The game renders each element once at the largest size chosen; smaller sizes are derived by the area averaging of D-92 (exact for integer ratios such as 128 → 64 → 32 → 16), never enlarged. D-92 already applies this to exports. |
| C-4 | Importing mods (they run code) against I-3 and I-7 | One isolated environment per modded collection, an explicit warning before the first launch of an imported mod, and no claim that a separate folder is a sandbox |
| C-5 | "A fallback when GitHub is unreachable" | Impossible without a second host. Proposed: an optional mirror feed serving the same signed files (the Ed25519 check makes a mirror unable to inject anything), empty until the owner has a host (decision T-3) |
| C-6 | "Do not guess the new repository" | Not guessed: `Kyoonit/cubefolio` is recorded in `product.ts` and D-133 |
| C-7 | "Remove the translation mechanisms" against `CLAUDE.md` section 8 (strings never hard-coded) | Keep i18next and `locales/en`; remove only the multi-language residues |

## 3. Decisions taken by the owner (2 December 2026)

| No. | Question | Options that were offered | Decision |
|---|---|---|---|
| T-1 | Tests for the new waves | (a) restore the whole archived suite; (b) a light suite; (c) keep D-137 as it is | **(b), local only.** Unit tests of the new core logic and layout checks ("no internal scroll", "no word broken across lines") on the simulated engine, no game data; real-game trials stay manual and recorded in the wave reports. Everything runs on the owner's PC: no GitHub Actions (D-132). Recorded in U1 as a decision that amends D-137. |
| T-2 | Snapshot series to render first | the 26.3 series (`26.3-snapshot-1` to `26.3-rc-3`, 16 versions); the 26.4 series (`26.4-snapshot-1` to `26.4-pre-3`, 13 versions); both | **The 26.4 series first.** U4's asset change detection decides which of them get an agent. |
| T-3 | Update mirror | none for now; a host the owner provides | **No mirror.** The code accepts one later; on failure, the application points to the release page. |

## 4. Engineering decisions proposed

Each is recorded as a numbered decision (D-138 onwards) in the commit that implements it.

- **Folder named after the collection.** The id never changes. The folder becomes the display name
  made safe for Windows (forbidden characters replaced, trailing dots and spaces trimmed, device
  names suffixed, length capped). `library.json` goes to format 1.1 (additive: an old library stays
  valid and its folders keep their names until the next rename). A library-level journal makes the
  rename recoverable: lock, journal, one `rename` on the same volume, atomic rewrite of
  `library.json`, journal closed; at opening, an open journal is finished or rolled back.
- **Several sizes.** The game renders once at the largest size chosen (master image, in `LIBRARY`,
  layout unchanged). The profile records the sizes wanted (`collection.json` 1.1, optional). Each
  size is written to its own folder by the export (`<N>px/`, `export.json` 1.1, optional): a
  single-size export stays identical to today's. A collection can keep its sized output in step
  after every integration. Adding a size larger than the master means a regeneration, approved
  first (I-6).
- **Version support model.** A version row carries a status `supported`, `partial`, `not-yet` or
  `error` with its reason. `partial` comes from a coverage declared in `agents.json` after a real
  trial (inventory, block states, entities), never from a guess.
- **Collection environment.** Packs, loader and mods are fields of the collection (format 1.1,
  additive; a vanilla collection is unchanged). Imported files are kept by fingerprint under
  `<data>\environments\`, never in the library or in Git. A modded collection gets its own instance;
  vanilla collections keep the shared one.
- **Layered resource sources.** Client jar, then mods, then packs, each with its identity. A vanilla
  collection's fingerprints stay exactly the same, so no existing collection is re-rendered.
- **Mod order and pack priority stay two mechanisms.** Packs: an ordered list chosen by the user,
  the top one wins (Minecraft's rule). Fabric mods: no user load order, the loader resolves it; the
  window shows the order applied, read-only.

## 5. Order of the waves

The requested order is kept, with four adjustments:

1. **The snapshot list bug moves to U1.** It is a two-line fix, and snapshots then show the existing
   "not supported" badge, which is true. The full status model stays in U4.
2. **U2 shrinks to hardening**, since the updater exists.
3. **U5 is split.** U5A adds versions after 1.8 with the existing adapters and the "on demand"
   families; U5B opens versions before 1.8, a new era, and starts with a go or no-go trial.
4. **U6 starts with resource packs.** They need no new loader and no new agent, and they lay the
   foundations mods reuse: environment, own instance, layered sources, provenance, conflicts.
   NeoForge comes last: it needs a new installer, new hosts and new agents.

```text
U1 ──> U2
U1 ──> U3 ──────────────┐
U1 ──> U4 ──> U5A ──> U5B
            │           │
            └──> U6A ──> U6B ──> U6C ──> U7
```

U3 and U4 do not depend on each other. U4's version support model is reused by U5 and U6 (mod
compatibility statuses), and its asset change detection by U7's comparator.

## 6. The waves in detail

Every wave: a branch from `main`, decisions recorded, `npm run check`, the light test suite (T-1)
extended with the wave's new logic, a build, a trial in the application (with the real game for
anything that renders), a report that quotes the outputs, then the owner's validation before the
next wave. Everything runs locally.

### U1 — Interface fixes, folder rename, snapshots visible

| Item | Work | Files |
|---|---|---|
| 1.1 Pinned preview | Split the element sheet: a preview block always pinned beside the grid (its image capped by the window height so it always fits), details following in the page flow. Under 64em, a compact pinned bar (thumbnail and name) under the context bar. A new selection shows at once (store D-127). | `layout/Frame.tsx`, `styles/layout.css`, `screens/explorer/*` |
| 1.2 Aligned bar | One control row for the select, the search field and the gallery button: labels above, hint and suggestion below the whole row. No ad-hoc margins. | `explorer.css`, `ExplorerControls.tsx`, `components/Field.tsx` |
| 1.3 Shortcuts dialog | Shared scroll lock for every modal dialog (page locked, `scrollbar-gutter` to avoid a jump, restored on close, nested dialogs counted); shortcuts in columns; overlay scroll only when the window is too short; close on Escape (exists), on the backdrop, focus returned to the opener; `ConfirmDialog` reuses `useModalDialog`. No focus indicator (owner's rule). | `components/useModalDialog.ts`, `ShortcutsHelp.tsx`, `ConfirmDialog.tsx`, `components.css` |
| 1.4 English only | Remove the multi-language residues (`i18n/languages.ts`), check that no string outside `locales/en` is shown; keep reading an old `language` key in `settings.json` so old files still load | `renderer/i18n/`, `contracts/src/settings.ts` |
| 1.5 Folder follows the name | Decision of section 4: name made safe, collision refused with a free name suggested (comparison without case), refusal while a generation, an integration, an export or a session holds the collection, retries then a clear message when Windows keeps a file open (Explorer window, antivirus), journal and recovery, new collections named the same way | `contracts/src/library.ts`, `collectionLayout.ts`, `core/src/library/*`, `engine/collectionCommands.ts`, `collectionIds.ts`, rename dialog |
| 1.6 Snapshots listed | The engine sends snapshots; they show "not supported" until U4 | `engine/catalogCommands.ts` |
| 1.7 Light test suite | Decision T-1, recorded as an amendment of D-137: Vitest for the core and contracts, Playwright layout checks on the simulated engine (each component from 280 to 900 px, each screen at 375, 768, 1024, 1280 and 1440 px, 150 % text: no internal scroll, no word broken across lines), one local command; first tests on the U1 changes (rename journal and recovery, safe folder names, scroll lock); `CONTRIBUTING.md` and `CLAUDE.md` updated | root `package.json`, `apps/desktop/`, `packages/core/`, docs |

Trial: width sweep 280 to 900 px per component and 375, 768, 1024, 1280, 1440 px per screen, 150 %
text; renames on a copy library under `.mas-data/`, including a rename with the folder open in
Explorer and a cut during the rename.

### U2 — Updater hardening

| Item | Work |
|---|---|
| One source for the repository | `product.ts` alone; `npm run check` refuses a different `electron-builder.yml` |
| Slow or cut connections | Watchdog on the installer download (no byte for 60 s: stop, resume from the cache) |
| Rate limits | `Retry-After` honoured on 429 and 403, with its own message |
| Integrity on the "on exit" path | SHA-512 checked again before the installer starts, as for "install now" |
| Failed installation | A marker written before installing; at the next start, a version that did not change shows "the update did not finish", the installer log and the release page; data never touched |
| Changelog | Release notes rendered from Markdown (safe subset, links opened outside), all versions between the installed one and the latest |
| Discretion | A small indicator outside Settings when an update is available or ready |
| Fallback | Optional mirror feed in `product.ts` (decision T-3) |

Trial: a real update between two local test builds (D-103) and the generic test feed, with a cut
download, a corrupted file and a failed installation.

### U3 — Sizes, several sizes at once, live render feed

| Item | Work |
|---|---|
| 3.1 Presets | One list in `packages/contracts` (16, 32, 48, 64, 128, 256, 512, 1024, 2048) used by the wizard, Settings and exports |
| 3.2 Several sizes | Decision of section 4: several sizes selected in the wizard and the export; master rendered by the game at the largest; each smaller size derived one element at a time (memory bounded), its dimensions checked; folders `16px/`, `32px/`, `64px/`, `128px/`; single size unchanged |
| 3.3 Live feed | A render feed driven by the engine's real events only: tiles appear when an image arrives, their speed follows the measured throughput, they stop when the renderer stops; counters planned, rendered, failed, remaining, rate, ETA; stages rendered, checked, integrated, exported when the engine reports them; a place for the source (vanilla now, pack or mod in U6); `byRender` and `byCategory` filled; "Reduce animations" setting and `prefers-reduced-motion`; transforms and opacity only, a bounded number of tiles |

Trial: a real generation at 16, 32, 64 and 128 px on 26.3, dimensions and transparency checked on
the written files, memory watched during the run.

### U4 — Snapshots and recent versions

| Item | Work |
|---|---|
| 4.1 Support model | Status and reason per version (section 4); list grouped by series and dated, filter stable, snapshots, all; the collection kind `snapshot` shown under another label (stored value unchanged) |
| 4.2 Snapshot rendering | Fabric Loader's form of weekly ids (`26.4-snapshot-N`) found by a real launch and handled in `build.gradle.kts`; source variants per API break, found by compiling; `scripts/build-agents.mjs --try <version>` reports "compiles" or "needs adaptation"; Vulkan by default from 26.4 checked again (D-16); a snapshot is declared only after the real trial of `MAINTENANCE.md`; installer size measured as jars are added |
| 4.3 Asset changes | `core/src/resources/assetDiff.ts` and `mas versions diff <a> <b>`, `mas versions scan --series <s>`: SHA-256 of each `assets/` file of the client jar and hashes of the asset index, compared with the previous snapshot; classes: no asset change, new assets, modified assets, needs a renderer adaptation; result cached and shown as a badge; downloads only from Mojang hosts, on demand |

Order inside the wave: 4.1, then 4.3 (to know which snapshots change textures), then 4.2 on those.

### U5 — Historical versions

**U5A — after 1.8.** Versions added to the existing families where the code differs little (1.8.9;
1.9.4, 1.10.2, 1.11.2; other 1.16.x, 1.20.x and 1.21.x), then the "on demand" families: 1.13 to
1.14, 1.17 to 1.19.2, 1.20.5 to 1.21.4. One real trial per version.

**U5B — before 1.8 (1.0 to 1.7.10).** A go or no-go trial first on 1.7.10 and 1.5.2. Then families
by rendering era (expected: 1.7, 1.6, 1.3 to 1.5, 1.0 to 1.2; fixed by the trial). Engine work:
legacy asset indexes (`virtual`, `map_to_resources`); launch through `launchwrapper` as Mojang's
files describe it; option presets for the old option names; a texture-only resource epoch (before
1.5, a whole `terrain.png` atlas is one dependency, so updates are coarser); element identity before
registry names (only numeric ids before 1.7): a documented mapping to `namespace:path`, reusing the
id mappings (F-307), the original numeric id kept; Ornithe's support of each version confirmed;
LWJGL 2 on current Windows and graphics drivers. Statuses `partial` are expected (for example no
entity portraits until proved).

### U6 — Environments: resource packs, mods

**Foundations (used by U6A to U6C).** Environment fields in `collection.json` 1.1; imported files
under `<data>\environments\` by fingerprint; one instance per environment, `mods/` synchronised to
the declared set instead of wiped, `resourcePacks` written in `options.txt` in priority order;
layered resource sources; the winning source of each image recorded (optional `source` field of the
index, format 1.1); an "Environment" screen per collection with Game version, Mods, Resource packs
and Rendering, essentials first and details on demand.

**U6A — Resource packs.** Import a ZIP or a folder; read `pack.mcmeta` (`pack_format`,
`supported_formats`, `min_format` and `max_format`) against the version's pack format: compatible,
partially compatible, incompatible; priority list; conflict view per asset (base source, overriding
sources, winner, final texture); vanilla compared with the pack through the comparator. Limit
stated: OptiFine-only features (connected textures, CIT, emissive) are not drawn by the game alone.

**U6B — Fabric mods** on the versions that have a Fabric family. Import one or several jars (file
picker and drag and drop); read `fabric.mod.json` (`depends`, `recommends`, `suggests`, `breaks`,
`conflicts`, `environment`, nested jars) and the Java version of the classes; checks before any
launch; launch with the mods and the agent; mod namespaces rendered (the agent already walks the
whole registries); mods that replace the renderer (Sodium, Iris and similar) flagged as incompatible
with capture; each element classed as present in the files, registered at load, generated at run
time, dependent on the environment, or not renderable, with a failure code. Errors explained with
the problem, the file, the expected and found versions, the effect on rendering and a solution;
"Copy diagnostics" and access to the logs. A warning before the first launch of an imported mod.
No automatic download of dependencies (new hosts would need review, D-37).

**U6C — NeoForge**, then Forge only if needed (D-02 rejected old Forge). A new loader installer
(NeoForge runs processors at installation), new hosts reviewed (`maven.neoforged.net`), new agents
built for NeoForge per version family. `neoforge.mods.toml` and `mods.toml` are already read in U6B
to say "loader not supported yet" instead of failing.

### U7 — Optimisations and complements

| Item | Work on top of what exists |
|---|---|
| 7.1 Render cache | Reuse across collections, keyed by source fingerprint, render settings and agent revision (today: reuse within one collection only); cleaning in Settings › Cache |
| 7.2 Comparator | Any two versions or snapshots through U4's asset diff; columns for dimension and transparency changes |
| 7.3 Element sheet | Provenance from U6: namespace, source, mod, overriding pack, date |
| 7.4 Metadata | `export.json` gains environment and sizes |
| 7.5 History | Environment changes since the previous generation |
| 7.6 Search | Filters by namespace, source, mod, pack and version; speed checked on 20,000 elements |

## 7. Migrations and regression risks

| Change | Migration | Risk and protection |
|---|---|---|
| `library.json` 1.1 (folder names) | None: a 1.0 library stays valid | Windows keeps a file open: retries, then nothing changed; an older application cannot read a 1.1 library (no downgrade, D-108) |
| `collection.json` 1.1 (sizes, environment) | Absent fields mean today's behaviour; rewritten on the first write only (as `history` 1.1) | Older readers accept any 1.x (`checkFormatHeader`) |
| `export.json` 1.1 (sizes) | None | A single-size export must stay byte-identical: compared on a real export before and after |
| `settings.json` (profile `sizes`, `exports.keptOutputs`, `desktop.reduceMotion`, wave U3) | None: absent fields mean today's behaviour | A kept line keeps the fields a later version adds; a version older than U3 that rewrites the file drops `sizes` from a personal profile (D-155) |
| Index 1.1 (`source`) | None: written 1.1 only for a collection with packs, a vanilla index stays 1.0 (wave U6A) | The SDK ignores unknown fields (B.3); SDK 1.2.0 reads them. The exported `schema/asset-index-v1.schema.json` gains the two optional fields, so a vanilla export's copy of it changes, not its `index.json` (D-211) |
| `collection.json` 1.1 with resource packs, history operation `environment` (wave U6A) | None: a collection without packs is still written 1.0 | An application older than U6A refuses a collection that has packs, or a history with an `environment` line, with an explicit error (D-210, D-216) |
| Layered sources | Vanilla fingerprints unchanged | Checked on a trial library: a collection generated by the code before the wave, updated by both codes, gives the same images, fingerprints and graph byte for byte (section 14); a session never opens the owner's library |
| Per-environment instances | Vanilla keeps the shared instance | Disk use grows with each environment (38 MB measured for 1.21.4, mostly Fabric's remapped jar); shown in Settings › Cache |
| Shared modal scroll lock | — | Every dialog tried again (confirmation, rename, shortcuts, installation) |
| More agent jars | — | Installer size measured at each addition (wave U4: +2.8 MB for eleven snapshots, D-163) |
| `fabric-26` render revision 2 (guardian's eye, wave U4) | None | The next update of a 26.2 or 26.3 collection renders every element again and compares it; the guardians come out modified once (D-163) |
| `<data>/catalog/asset-changes.json` (wave U4) | None: written by the first check | A file that does not parse is copied aside before it is replaced; a result of another rules revision is no longer shown, and the next check of its version replaces it (D-159) |
| Render revisions raised in wave U5 (since 1.0.0-beta.1): `legacy-1.8` 1 → 2, `legacy-1.9-1.12` 1 → 2, `fabric-1.15-1.16` 0 → 1, `fabric-1.19.3-1.20.4` 1 → 3, `fabric-1.21.5-1.21.11` 1 → 2 (`fabric-26` stays at the 2 of wave U4, its new images included) | None | The next update of a collection of those versions renders every element again and compares it (D-56); what the wave fixed comes out modified once: guardians, falling block, paintings, primed TNT, the entities lit with rescaled normals in 1.8 to 1.12 (D-197), `text_display` from 1.20 (D-165 to D-169, D-197, D-205 to D-207) |
| Resource epoch `textures` (wave U5B, 1.0 to 1.7.10) | None: only new collections of those versions use it | An application older than U5 refuses such a collection with an explicit error instead of misreading it (D-182, D-183) |
| Old asset layouts (`virtual`, `map_to_resources`, wave U5B) | Written by the first launch of a version before 1.7.3 | Into the store or the instance only, never into the user's Minecraft (I-3); every copy checked against its SHA-1, nothing deleted; rehashed at each launch (D-187) |
| 93 agent jars instead of 18 (wave U5) | — | Installer size measured (section 13) |
| `export.json` 1.2 (`environment`, wave U7) | None: written 1.2 only for a collection with packs or mods | An export of the game alone keeps every byte: its schema copy is the 1.1 schema exactly (`exportManifestSchemaText(false)`, its SHA-256 pinned by a test) and export.json is pinned; SDK 1.x readers ignore the field, SDK 1.4.0 reads it (D-238). Proved with the real game: the six exports of the game alone made by `b6d834b` and by the wave have the same schema copy (`2dfddae8…`) and, times restored, the same export.json bytes; the packs exports differ only by `environment`, the schema copy (`47b9bccd…`) and `counts.bytes` (+1,404, the larger schema copy). An export is refused (`environment-changed`) when the packs or mods changed after the last generation |
| `update-plan.json` 1.1 (`cache`, `cached`, wave U7) | None: written 1.1 only by a preview that checked at least one image served from the render cache | A preview that served nothing writes the 1.0 plan byte for byte (test, and the real-game byte proof: plan equal to the one of `b6d834b` once times are normalised); a 1.1 plan follows the rule of ASSET_FORMAT A.6 (a reader accepts any 1.x); it lives only until the integration or the discard (D-235) |
| Render cache `<data>/render-cache/` (wave U7) | None: empty at first, filled by previews | Outside every library (I-5): served images are copied into the staging area and compared like renders; buckets keyed on the exact game version, settings, agent jar, loader and environment; a sample of served images rendered again and compared byte for byte, a mismatch serves nothing and refuses the bucket; cleaning explicit, refused while a preview holds the cache; disk use shown in Settings › Cache (D-235). Tried with the real game (1.21.4, 64 px): a second collection served 1,357 images, 28 checked, 0 mismatches, its 2,384 library images identical byte for byte to a fresh render; nothing served with another pack, another agent jar or a requested regeneration; cleaning left the 4,805 library files identical. A first generation with a matching bucket launches the game once more to list the elements, so the cache saves time only when renders are slow |
| CLI outputs (wave U7) | None | `mas versions diff --files` prints a table with two new columns (scripts that parsed the old `+ path` lines must read `--json`, which only gains the optional `image`); `mas cache status` gains the part `renders` and a text line; `mas collection show` prints environment changes under rendering lines, and its JSON gains `history.environmentChanges`; the preview's JSON gains an optional `cache` (D-235, D-236, D-239) |

## 8. Working method

- One wave per session, started from this document; one branch per wave from `main`.
- Inside a wave, the shared contracts are fixed first, then independent sub-agents work on disjoint
  files; an independent review runs before the report.
- Nothing is "done" without `npm run check`, a build and a trial in the application, with the real
  game for anything that renders (I-8). The wave report lists what was run and quotes the outputs,
  what is partial, and what needs the owner.
- `docs/MAINTENANCE.md` gains, wave by wave: adding a snapshot (U4), an era before 1.8 (U5B), a
  loader (U6), an asset source (U6), a rendering feature (U3).

## 9. U1 report (2 December 2026)

Branch `feature/u1-interface-rename`, from `docs/major-update-plan`. Not pushed, not merged.

**Delivered.**

| Item | Result | Decision |
|---|---|---|
| 1.1 Pinned preview | The sheet's preview (name, image, badges, four actions) stays under the context bar beside the grid; the details follow in the page flow. Under 64 em a compact bar names the selected element | D-140 |
| 1.2 Search field | Collection, Search and Entity gallery form one grid row, aligned top and bottom; the hint and "did you mean" go under the whole row | D-140 |
| 1.3 Shortcuts dialog | One counted scroll lock for every modal dialog (`components/scrollLock.ts`), shortcuts in columns, the full-window layer scrolls only when the window is too short, backdrop click closes, focus returns, no focus indicator; `ConfirmDialog` reuses `useModalDialog` | D-141 |
| 1.4 Language residues | `renderer/i18n/languages.ts` removed; one locale `en` (`APP_LANGUAGE`); an old `language` key in `settings.json` is still read without error | D-134 (amended) |
| 1.5 Folder follows the name | `library.json` 1.1; folder name derived from the display name (Windows-safe, 64 characters, reserved names, collisions numbered); library-level journal `library-journal.json` with recovery on open; retries then `folder-in-use`; refused while the collection is busy; new and duplicated collections named the same way; the window previews the folder | D-139 |
| 1.6 Snapshots in the window | `catalogCommands.ts` keeps snapshots; the Versions screen lists them as not supported until U4 | D-142 |
| 1.7 Light test suite | Vitest (contracts, core, window logic) and Playwright layout checks on the simulated engine with the installed Edge; `npm test`, local only | D-138 (amends D-137) |

On the way, the first run of the layout checks found 118 words broken across lines; they are fixed
(D-138, "First run").

**Independent review.** A read-only review of the whole diff (agent that did not write it) found no
data loss and ten points, all fixed before this report (D-139 "After the independent review", D-141):
folder names compared without case during recovery; every refusal checked before the folder moves;
a newer-minor `library.json` never rewritten; read-only openings never recover; the collection held
busy for the whole rename (exports refused meanwhile); display names kept unique; a stuck rename
journal shown (dashboard, collection, command line) and named in the refusal; the name check typed in
the window made read-only; a dialog closed by the browser on a second Escape reopened while busy; the
folder preview no longer waits forever when the check fails. Docs aligned (`SECURITY.md`,
`docs/ASSET_FORMAT.md` A.4, `docs/USER_GUIDE.md`).

**Checks run.**

Last run on 4 December 2026, after the review fixes:

- `npm run check`: lint, `tsc --build`, "Repository hygiene: 931 files inspected, no game file, no
  image outside the allow-list, no secret.", "Docs check: 28 Markdown files, 93 relative links, all
  resolve." Exit 0.
- `npm test`: Vitest "Test Files 4 passed (4) / Tests 59 passed (59)"; Playwright "69 passed
  (57.8s)". Exit 0.
- `npm run build`: three bundles "✓ built", exit 0. `npm run schemas:build`: `library`,
  `collectionList`, `collectionRename` regenerated, `library-journal` added.

**Trials.** On a copy of the owner's library under `.mas-data/u1-trial/` (the real library was not
opened):

- Command line: plain rename (folder moved, `library.json` 1.1, journal filed `committed`); folder
  open in Explorer, refused after about 6.7 s with `folder-in-use` and nothing changed; the same
  after closing Explorer, done; process killed in the middle of a rename (a file held open), the
  journal stayed at `prepared` and the next open rolled it back.
- Command line again after the review fixes (4 December): plain rename, then a case-only rename
  (`Trial Folder` → `trial folder`, folder and `library.json` follow); the folder renamed by hand
  to `TRIAL FOLDER` while `library.json` says `trial folder`, a file held open: refused after
  6.6 s, journal `rolled-back`, nothing stuck, and the same rename done once the file was released;
  a rename killed during its retries left `library-journal.json` open at `prepared`;
  `library verify` (read-only) left it open, `collection list` then rolled it back.
- Window (`npm run dev`, real engine, `MAS_CONFIG_DIR`, `MAS_DATA_DIR`, `MAS_LIBRARY_DIR` on the
  copy): `settings.json` with the old `language` key opens normally; renaming to
  `Vanilla 26.3: window/trial?` previews `collections\Vanilla 26.3_ window_trial_`; with the folder
  open in Explorer, "The change was refused … Nothing was changed" after the retries (journal
  `rolled-back`); after closing Explorer, done (journal `named`, `committed`); the Versions screen
  shows 887 versions with 26.4-pre-3 as "Latest snapshot · Not supported"; the shortcuts dialog in
  columns, closed with Escape; the explorer preview stays pinned while the grid scrolls. Again after
  the review fixes: the folder preview while typing, a rename to `Vanilla 26.3 (U1 trial)`, then
  the explorer shows the collection's images from the moved folder.
- Development pages: the confirmation dialog at 1280 × 800 (page locked without a jump, backdrop
  click closes, focus returns, no outline) and at 800 × 300 (only the dialog's full-window layer
  scrolls, last button reachable). The width sweep (components 280 to 900 px, screens 375 to
  1440 px, 100 and 150 % text) is the Playwright suite above.

**Limits and points for the owner.**

- A library whose folder followed a name (`library.json` 1.1) cannot be opened by `1.0.0-beta.1`
  (no downgrade, D-108). The owner's library becomes 1.1 at its first rename, not before.
- The layout checker flags words split across lines and scrolling boxes, not a long word that
  sticks out of a box narrower than the page while staying visible.
- An export started by the command line in another process is not blocked by a rename running in
  the window (the window's own exports are).
- `SECURITY.md`: the window's security settings are still not re-proved automatically (the light
  suite does not cover them).
- Not tried again in the real window: the installation dialog (`shell/InstallConfirm.tsx`). It is a
  `ConfirmDialog`, the component tried on the development pages above.

**Validated** by the owner on 4 December 2026. **Next.** U2 (updater hardening), in a new session.

## 10. U2 report (4 December 2026)

Branch `feature/u2-updater-hardening`, from `main` at `cc25006`. Not pushed, not merged. No release
of `Kyoonit/cubefolio` was touched; the trials used local test builds, a test key (D-103) and the
local test feed.

**Delivered.**

| Item | Result | Decision |
|---|---|---|
| One source for the repository | `product.ts` alone builds every address; `npm run check` runs `product:check`, which refuses an `electron-builder.yml` whose `appId`, `productName`, `artifactName` or `publish` disagree, a `publish` nested under a platform or target, and a mirror address that is not plain https | D-143 |
| Slow or cut connections | Watchdog: no byte for 60 s cancels the download and starts it again (3 times, then `stalled`); a cut download is a network error retried on the usual schedule | D-146 |
| Rate limits | 429, and 403 with `Retry-After` or `x-ratelimit-remaining: 0`, are `rate-limited`: the wait (30 s to 24 h) comes from `Retry-After` or `x-ratelimit-reset`; no request before then, a manual check included; the window says until when. Also read inside the errors electron-updater wraps on `/releases/latest` | D-146 |
| Integrity on the "on exit" path | The installer's SHA-512 is computed again after the engine stops; a mismatch deletes it and installs nothing. electron-updater's own install at quit is never armed: the manager starts the installer itself, after the check and the marker | D-147 |
| Failed installation | A marker before the installer starts; at the next start, a version that did not change shows "Update did not finish" with the installer's log (written by `installer.nsh`), the release page and Dismiss; data never touched | D-148 |
| Changelog | The channel files carry the notes of up to 40 versions; a safe Markdown subset parsed in the main process (headings, lists, `code`, emphasis, links by number opened outside); every version between the installed one and the latest | D-144, D-145, D-150 |
| Discretion | An indicator in the title bar when an update is available, ready, or did not finish; a click opens Settings, Updates | D-150 |
| Fallback | `PRODUCT.updateMirror`, empty for now (T-3); when set, used after the primary feed fails, with the same signature check | D-149 |
| Update cache | `%LOCALAPPDATA%\@masdesktop-updater` keeps its name (from the `@mas/desktop` package); documented in the user guide and the release guide, still not deleted by the uninstaller | D-152 |
| Trial tooling | `npm run release:test-feed`: a local generic feed with faults (cut, corrupt, stall, 429, 403) | D-151 |

On the way, `release:build-info` failed on a U1 defect: `apps/desktop/tsconfig.layout.json` wrote its
`tsbuildinfo` at the root of `node_modules`, which `npm sbom` refuses. Fixed (D-138, "Fixed in wave
U2").

**Independent review.** A read-only review of the whole diff (agent that did not write it) found one
P1, two P2 and eight P3 points. Fixed before this report:

- P1-1: GitHub's `/releases/latest` errors arrive wrapped twice by electron-updater; a 429, 403 or
  5xx there was classified `feed` (no wait, no retry, no mirror). The status and headers are now read
  from the wrapped text (D-146).
- P2-1: `autoInstallOnAppQuit` stayed on while the downloaded file was hashed, so a quit at that
  moment installed without consent, second check or marker. It is never turned on now (D-147); a
  unit test reads the updater folder for it.
- P2-2: an out-of-range `Retry-After` or `x-ratelimit-reset` threw and left the updater stuck in
  `checking`. Bounded (D-146).
- P3-1: the release page took any version from the window; it is now validated and encoded (D-150).
  P3-2: one backoff step was skipped when the primary and the mirror both failed. P3-6: a nested
  `publish` is refused. P3-8: `docs/ARCHITECTURE.md`, `CLAUDE.md`, `SECURITY.md` and the user guide
  aligned.
- Written as limits: P3-3 (a cancelled download that never ends stays joined until restart, D-146),
  P3-4 (a manual install switched to "all users", D-148), P3-5 (the "Install and restart" check runs
  before the engine stops, D-147). P3-7 is a point for the owner below.

**Checks run.**

Last run on 4 December 2026, after the review fixes:

- `npm run check`: lint, `tsc --build`, "Repository hygiene: 952 files inspected, no game file, no
  image outside the allow-list, no secret.", "Docs check: 28 Markdown files, 93 relative links, all
  resolve.", "Product check: electron-builder.yml agrees with product.ts
  (io.github.kyoonit.cubefolio, Cubefolio, Kyoonit/cubefolio, no mirror)." Exit 0.
- `npm test`: Vitest "Test Files 14 passed (14) / Tests 235 passed (235)"; Playwright "139 passed
  (1.6m)". Exit 0.
- `npm run build`: three bundles "✓ built", exit 0. The release chain on the trial builds:
  "verified 9 files of Cubefolio 1.0.2 (stable) … [test mode]".

**Trials.** Two local test builds, 1.0.1 and 1.0.2, under a separate identity (`Cubefolio U2 Trial`,
`io.github.kyoonit.cubefolio.u2trial`) so that the owner's installation was never touched, data in
`.mas-data/u2-trial/`, the test feed on `127.0.0.1`, the window driven over the remote debugging
port (D-107):

- Installer log: a manual install wrote `start version=1.0.1 updated=0 silent=1` then
  `installed version=1.0.1` (UTF-16LE with its byte order mark).
- Cut download (the feed closes at 5 MB): `net::ERR_CONTENT_LENGTH_MISMATCH`, classified network,
  retried on schedule, nothing installed.
- 429 with `Retry-After: 45`: "The update server asked to wait until Dec 4, 2026, 2:30 PM. Nothing
  is asked of it before then, a check included."; the Check button disabled; the log says "no
  request before 2026-12-04T13:30:00.019Z".
- 403 with `x-ratelimit-*` and a local mirror: the automatic retry ran at 14:30:00 exactly, the
  primary answered 403, then "Found on the mirror; the signature was checked."
- Corrupted file: "sha512 checksum mismatch", the window says the downloaded file is damaged, the
  pending folder emptied.
- Stalled download (no byte after 5 MB): "the download stalled: started again (1 of 3)" 60 s
  later, then downloaded.
- Differential download: "File has 64 changed blocks … To download: 1,244 KB (1%)", answered by a
  multi-range 206; its checksum then failed because the cached `current.blockmap` was stale after a
  manual reinstall (an artefact of the trial), and electron-updater fell back to the full download.
- "On exit" with one byte of the installer changed on disk: "update hash error: the installer
  changed on disk after its download; it was deleted, download it again"; nothing installed, no
  marker, no installer process.
- The installation dialog in the real window: "Install version 1.0.2 and restart?…", the page
  locked, focus on Cancel, no outline; Escape closes it and focus returns to "Install and restart".
- Failed installation (a file of the installed application held open): the installer log has
  `start version=1.0.2 updated=1 silent=1` and no `installed`; Windows still lists 1.0.1. At the
  next start: "the installation of 1.0.2 … did not finish: 1.0.1 still runs", the indicator "Update
  did not finish", the panel with the log lines, "Open the installer's log", "Open the release
  page", "Dismiss" and a notification; Dismiss cleared it.
- "On exit", success: the pending file reused without a request, "the installer was checked
  again…", `install(true, false)` ran `--updated /S`, the marker `via: on-quit`; the installer log
  `start version=1.0.2 updated=1` then `installed version=1.0.2`; at the next start "the update from
  1.0.1 to 1.0.2 finished", the marker removed, "Update for version 1.0.2 is not available".
- The owner's installed `Cubefolio 1.0.0-beta.1` stayed listed and untouched throughout; the trial
  application was uninstalled silently at the end.

**Limits and points for the owner.**

- The installed `1.0.0-beta.1` reads the feed of `Kyoonit/cubefolio-releases`, which does not
  exist: it never sees an update. Installing the next release by hand once fixes it (D-143).
- The release notes are not covered by the Ed25519 signature (D-144): a changed note can mislead,
  never install anything.
- P3-7: "Open the release page" for incomplete notes or a failed installation targets that
  version's tag; only two releases are kept (D-136), so it can be a 404. A link to the changelog or
  to the list of releases would be safer: the owner's choice.
- The update cache (about 120 MB per installer kept, 235 MB during the trial) is not deleted on
  uninstall; deleting it stays the owner's choice (D-152).
- `SECURITY.md` still names the `release.yml` and `ci.yml` workflows removed by D-132 (older than
  U2).
- The welcome screen shows no update indicator; the progress shows "0 byte of 0 byte" before the
  first progress event (older than U2).
- A successful differential download was not shown (it needs a third version built on the second).
- Trial leftovers outside Git, for the owner to delete (recursive deletions are refused to Claude):
  `cubefolio-u2trial-updater` (235 MB) and `Cubefolio U2 Trial`, and `.mas-data\u2-trial` (1.1 GB).
  The trial was started from the Claude desktop application, a packaged Windows application: what
  it wrote to `%LOCALAPPDATA%` went to the package's copy,
  `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\`, not to `%LOCALAPPDATA%`
  itself. The results are not affected; the paths to delete are those.

**Validated** by the owner on 4 December 2026. **Next.** U3 (sizes, several sizes at once, live
render feed), in a new session.

**After the validation.** The owner replaced the installed build with the published
`1.0.0-beta.1` (which reads `Kyoonit/cubefolio`); its first check showed "The list of releases
could not be read": with no channel chosen it followed `stable`, where GitHub has no release yet.
Fixed on `fix/prerelease-update-channel` (from this branch, built in a temporary worktree under
`.claude/worktrees/` because U3 was working in the project folder): a pre-release follows `beta`
until the user chooses, and an empty channel is up to date (D-102, amended).

## 11. U3 report (4 December 2026)

Branch `feature/u3-sizes-live-feed`, from `feature/u2-updater-hardening` at `086f18c`. Commits
`f9f2a6d` (the wave), `cc8e8cf` (`feature/u2-updater-hardening` merged again after `007034e`, a
pre-release follows the beta channel) and `e825be3` (the review fixes). Not pushed, not merged into
`main`.

**Delivered.**

| Item | Result | Decision |
|---|---|---|
| 3.1 Presets | `SIZE_PRESETS` in `packages/contracts/src/sizes.ts` (16 to 2,048 px), used by the wizard, Settings, the export panel and the profile form through one picker (`SizeChecks`); the three former lists of the window are gone; a size a file already holds outside the list is kept, shown, and stays offered once unticked | D-153 |
| 3.2 Several sizes (collection) | `profile.sizes` (2 to 9, ascending, the largest = `render.size`); the game renders the largest once; `collection.json` written 1.1 only with `sizes`; duplicate and freeze keep the version; a warning for a size that does not divide the master; `mas collection create --sizes` | D-153 |
| 3.2 Several sizes (export) | `<N>px\` folders, each with its images and lists, `export.json` 1.1 at the root with `sizes` and `contents.sizes` (tied to `sizes` and their folders by the contract); every size reduced from the master directly, one element at a time, the size written in each PNG header checked against `fittedSize`; never enlarged; sprite sheets keep one size; an export of one size gives the same files as before (1.0); `mas export run --sizes`; SDK 1.1.0 | D-154 |
| Kept outputs (section 4) | `settings.json` `exports.keptOutputs` (at most 50); refreshed after each integration in the window, recorded with its last run; listed and stopped on the collection page; one destination serves one collection, and a refresh replaces only an export of that collection | D-155 |
| 3.3 Live feed | Tiles from the engine's answers only (`seq`), paced by the measured rate, opacity and scale only, at most 24, a wrapping grid; planned, done, remaining, rendered, failed, rate, time left; the four stages; the source; `byRender` and `byCategory` | D-157 |
| 3.3 Reduce animations | Settings, Appearance; `data-reduce-motion` on `<html>` beside the system preference | D-156 |
| A-8 | "Always empty" not reproduced; the real defect was a race between the plan read and the enumeration of an update or a regeneration (totals over the whole collection): fixed | D-157 |

`docs/MAINTENANCE.md` gains "Adding a rendering feature" (section 8 of this plan).

**Independent review.** A read-only review of the whole diff (agent that did not write it) found no
critical point, two important and eleven minor ones. Fixed before this report (`e825be3`):

- I-1: the trial was not yet written anywhere. It is below; the one-size comparison is in D-154.
- I-2: two collections could be kept in step to the same folder, each refresh then sending the
  other's export to the Recycle Bin. A destination kept for another collection or library, or inside
  or around another kept destination, is now refused (`kept-destination-taken`), before the export
  and when the line is written; before each refresh, the previous export must be one of the same
  collection (D-155). Two engine tests; refused in the real window too (below).
- M-1: the size check compared the reduction with itself; it now reads the PNG header written.
  M-2: `docs/ASSET_FORMAT.md` names the two things that change in a one-size export (the schema
  copy, `counts.bytes`). M-4: the refresh checks that the open library is the line's. M-5: a kept
  line keeps unknown fields. M-6: an off-list size stays offered once unticked. M-7: the contract
  checks `contents.sizes`. M-10: lists use the locale's list format. M-11: this section.
- Written as limits: M-3, M-8, M-9 (below).

**Checks run.**

Last run on 4 December 2026, on `e825be3`:

- `npm run check`: lint, `tsc --build`, "Repository hygiene: 977 files inspected, no game file, no
  image outside the allow-list, no secret.", "Docs check: 28 Markdown files, 93 relative links, all
  resolve.", "Product check: electron-builder.yml agrees with product.ts
  (io.github.kyoonit.cubefolio, Cubefolio, Kyoonit/cubefolio, no mirror)." Exit 0.
- `npm test`: Vitest "Test Files 27 passed (27) / Tests 354 passed (354)"; Playwright "183 passed
  (2.8m)". Exit 0.
- `npm run build`: three bundles "✓ built", exit 0.

**Trials.** The built application, started with `MAS_CONFIG_DIR`, `MAS_DATA_DIR` and
`MAS_LIBRARY_DIR` on `.mas-data/u3-trial/` (a copy of the game cache, a new library; the owner's
library was not opened), driven over the remote debugging port:

- Wizard: 16, 32, 64 and 128 px ticked, 512 px unticked; the picker shows 128 px "Rendered by
  Minecraft", the others "Derived by the exports". `collection.json` written 1.1 with
  `sizes: [16, 32, 64, 128]` and `render.size: 128`.
- Generation on Minecraft 26.3 (every element): 2,622 rendered in 57 s, 2,612 new, 10 failed
  `empty_render` (entities with nothing to draw: `marker`, `interaction`, the displays, `air`…);
  integrated as revision 1.
- Export (web profile, "The collection's sizes", kept in step) in 10 s: 2,612 elements, 10,458
  files, 39 MB, `export.json` 1.1 with `sizes [16,32,64,128]`. Every written PNG decoded again: in
  each of `16px\` to `128px\`, 2,612 PNG, all RGBA, all at exactly the folder's size, none larger;
  2,596 with fully transparent pixels, the other 16 the stained glass panes, translucent over
  their whole square.
- Memory, sampled every 5 s: the engine process went from 144 MB to 194–212 MB during the export
  and back to 105 MB, without growing with the element count; the game peaked at 1,957 MB private
  (1,275 MB working set) while rendering.
- One size unchanged: five profiles (web, archive as ZIP, sprites-64, a personal 48 px profile with
  CSV and catalogue, a personal 32 px one) exported from this library by the pre-U3 command line
  (`086f18c`) and the new one, 2,616 to 2,620 files each: every image and sprite sheet
  byte-identical, every index, CSV and catalogue too once the export date written in it is set
  aside; `export.json` stays 1.0, only `counts.bytes` grows by the 1,622 bytes the schema copy
  gains.
- Update and kept output: a second collection on 26.2 (inventory icons, 32 and 64 px), live feed
  sampled every half second: 1,936 planned, 98 to 135 per second, never more than 24 tiles, the
  `mas-feed-enter` animation only, the grid never overflowing or scrolling; integrated, exported
  at 32 and 64 px kept in step. Keeping the first collection's export to the same folder was refused
  ("another export kept in step uses this folder…"), the 26.2 export untouched. Then updated to
  26.3: 751 rendered (121 new, 3 changed, 1,306 unchanged by fingerprint, 626 by comparison, 1
  failed), the totals by category equal to the 751 rendered (A-8); 124 changes integrated, then the
  Export stage went from Running to Done by itself: the kept export rewritten (revision 2, 2,056
  elements, 4,116 files, every PNG at 32 or 64 px), the previous one in the Recycle Bin.
- Reduce animations: on, `<html data-reduce-motion="true">`, transitions 0 s, no motion in the
  feed; off, the attribute gone and transitions back to 0.16 s.

**Limits and points for the owner.**

- M-8: the sizes of a collection are chosen at its creation and cannot be changed afterwards; "a size
  larger than the master means a regeneration, approved first" (section 4) is not built (D-153).
  `mas export run` has `--sizes` but no "the collection's sizes" option. The owner's choice: accept,
  or plan it in a later wave.
- M-3: `settings.json` is written without a lock between processes (as before U3): a refresh's
  `lastRun` written at the same moment as another settings change can lose one of the two (D-155).
- M-9: each refresh sends a whole export (every size) to the Recycle Bin, under Windows' own size
  limit for it (D-155).
- A version older than U3 that rewrites `settings.json` drops `sizes` from a personal profile
  (section 7).
- The command line never refreshes kept outputs; a refresh cut by the engine stopping is not
  resumed; the export panel opened from the explorer offers the collection's sizes only once the
  collection was opened in the window (D-155). More than 24 answers in one snapshot replace the
  whole feed (D-157).
- Seen during the trial, older than U3: the export result counts its files without `export.json`
  (10,458) while the plan counts it (10,459); on a new empty library, "collections.list failed: This
  folder holds no library yet" stays in the activity bar; the feed's tiles reuse the one-line
  `Thumbnail`, so a long id ends in an ellipsis (`minecraft:li…`); the rate reads "Not known yet"
  once a run is over.
- Trial leftovers outside Git, for the owner to delete (recursive deletions are refused to Claude):
  `.mas-data\u3-trial` (the game cache copy, the library, the exports, the pre-U3 code under
  `baseline\` with links to `node_modules`, and the comparison folders), and in the Recycle Bin
  `update-sizes.replaced-20261204-155016`, the kept export replaced during the trial.

**Validated** by the owner on 4 December 2026. **Next.** U4 (version support model, snapshot
rendering, asset change detection), in a new session.

## 12. U4 report (4 December 2026)

Branch `feature/u4-snapshots-versions`, from `feature/u3-sizes-live-feed` at `24f2508`. Commits
`363c191` (the wave, with the review fixes) and `0ae664b` (this report). Not pushed, not merged into
`main`.

**Delivered.**

| Item | Result | Decision |
|---|---|---|
| 4.1 Support model | Each version row carries `supported`, `partial`, `not-yet` or `error` with its reason (`partial-coverage`, `no-family`, `no-agent`, `agent-unusable`) and the version it is compared with (`previous`), computed by the engine; `partial` only from a declared `coverage` (`coverage_<version>` in `gradle.properties`), and a render type it leaves out fails with the reason; the list grouped by series, dated, filtered by kind (all, stable, snapshots) and availability; an install is offered only to a version an agent can render; the kind `snapshot` reads **Fixed version** (stored value unchanged) | D-158, D-160 |
| 4.3 Asset changes | `core/src/resources/assetDiff.ts` (SHA-256 of every `assets/` file of the client jar, SHA-1 of the asset index; visual or not, groups, the four classes, adaptation signals); `mas versions diff <a> <b>` and `mas versions scan --series <s>`; results kept in `<data>/catalog/asset-changes.json` while they still hold; downloads only on demand, after the ownership attestation, through the `Downloader` (Mojang hosts, SHA-1); in the window **Check changes** and **Check the series**, confirmed first, cancellable, with the verdict on each version; rules revision 2 sets the interface's textures apart (found by the real trial) | D-159, D-160 |
| 4.2 Snapshot rendering | Fabric's id form (`26.4-snapshot-N` read as `26.4-alpha.N`, found by a real launch); variants `mc263` (snapshot 1), new `mc264s2` (snapshots 2 to 5), `mc264` (snapshot 6 onwards), found by compiling all 14; Loom 1.19.7; `node scripts/build-agents.mjs --try <version>` (0 compiles, 1 needs adaptation, 2 could not try); eleven snapshots declared after a complete real generation each; the guardian's eye fixed (render revision 2); Vulkan by default in 26.4 checked again; installer +2.8 MB | D-161, D-162, D-163 |

`docs/MAINTENANCE.md` gains section 2.5, "Adding a snapshot" (section 8 of this plan).

Work method. The first drafts of the core, engine, command line and window parts were written by
Sonnet sub-agents; at the owner's request ("absolutely not Sonnet"), every part was reworked by Opus
sub-agents and by this session before anything was kept, and every later agent ran on Opus. The
drafts were reworked rather than deleted (nothing was committed, and the guard refuses `git
restore`).

**Independent review.** A read-only review of the whole wave by an Opus agent that wrote none of it
(contracts, core, command line, engine, window, agent build, documents) found no blocking point, two
major and four minor ones. Fixed before this report, the two major ones each with a test seen
failing first (`installState.test.ts`, `renderCoverage.test.ts`):

- Major: a check of asset changes puts the version file and the client jar in the shared store, and
  the install state read that as **Partly installed**, with **Finish the install**, on every compared
  version, though the confirmation says "Nothing is installed". One rule now, in the core, for the
  list, the status and the command line (three copies before): `partial` only once an install has
  begun (D-159). In the real window, snapshot 10, pre-1 and pre-2 read **Not installed** and are still
  listed under **In the cache**.
- Major (latent, no agent declares a coverage yet): `partial` was only shown. The launcher now carries
  the entry's coverage into the session, and every job of a type it leaves out fails `unsupported`
  with the reason, the measures of the shared scale included (D-158).
- Minor: section 7 said that results of another rules revision were set aside; the code replaces
  them at the next check of their version. The section now says so.
- Written as limits (below): the asset indexes kept for checks, the contract's cross-field checks,
  `mas versions diff` with its arguments reversed.

The review could not run the layout tests (the trial window was open), `tsc --build`, the agents'
Java build or the installer: they were run here (below).

**Checks run.**

Last run on 4 December 2026, after the review fixes:

- `npm run check`: lint, `tsc --build`, "Repository hygiene: 1010 files inspected, no game file, no
  image outside the allow-list, no secret.", "Docs check: 28 Markdown files, 93 relative links, all
  resolve.", "Product check: electron-builder.yml agrees with product.ts (io.github.kyoonit.cubefolio,
  Cubefolio, Kyoonit/cubefolio, no mirror)." Exit 0.
- `npm test`: Vitest "Test Files 38 passed (38) / Tests 452 passed (452)"; Playwright "216 passed
  (4.0m)". Exit 0.
- `npm run build`: three bundles "✓ built", exit 0.
- `npm run agents:build` (JDK 25, eighteen jars): "Agents manifest: 18 agent(s) in
  agents/dist/agents.json", "Agents: build succeeded." Exit 0.
- `npm run dist` and `npm run release:inspect`: below (Installer).

**Trials** (real game, RTX 3080, NVIDIA driver of the machine, data isolated under
`.mas-data/u4-trial/` with `MAS_CONFIG_DIR`, `MAS_DATA_DIR`, `MAS_LIBRARY_DIR`; the owner's library
and data were not opened).

- **Compiling.** All 14 versions of 26.4 compile with one of the three variants; Loom 1.19.6 cannot
  set up pre-3 and rc-1 (`NumberFormatException` on LWJGL `3.4.3-mojang`), 1.19.7 can. The 26.2
  and 26.3 jars rebuilt with it have the same classes and resources, byte for byte; only the
  manifest's `Fabric-Loom-Version` line differs.
- **First launch of a weekly snapshot.** `26.4-snapshot-6` was refused by Fabric Loader, which
  showed its own "Incompatible mods found!" window on the owner's screen: the loader reads it as
  `26.4-alpha.6`. Fixed in `build.gradle.kts` (D-161); the smoke then reached `ready` in 14.2 s.
- **Complete generations** (icons, block views, entity portraits, 512 px, supersample 4, OpenGL) of
  26.3 and twelve 26.4 versions, each followed by `render check`: from 2,913 images out of 2,930
  jobs (26.3) to 2,951 out of 2,968 (snapshot 7 onwards), every image passed, each time the 14
  elements without a visual and the 3 `unsupported` fluids of 26.3. What changed from one version
  to the next is in `docs/VERSION_COMPATIBILITY.md`, 5.6.
- **The guardian.** Its eye changed at almost every version. The same version rendered twice gave
  the same eye (18 of 18); the cause is the eye following the studio world's player, placed by each
  version's world. Fixed (D-163); with the revision 2 jars the guardian and the elder guardian give
  one image each on the 14 versions of 26.x tried, and whole generations of 26.3 and 26.4-rc-1
  change nothing else (2,911 of 2,913 and 2,948 of 2,951 identical, `sheep#white` apart).
- **Graphics backend** (D-16). With `MAS_GRAPHICS_BACKEND=default`, 26.4-rc-1 chooses Vulkan;
  Vulkan against OpenGL on its whole generation: 2,949 of 2,951 identical, `end_gateway` and
  `end_portal` within the tolerance of D-11.
- **Asset scan** of the 26.4 series, first from the command line (60 s, three asset indexes
  downloaded), then from the window after rules revision 2: "14 versions compared. Nothing had to be
  downloaded."; `modified` for snapshots 1 to 9 and pre-3, `unchanged` for snapshot 10, pre-1, pre-2
  and rc-1. Pre-2 read `modified` under revision 1 for two spectator sprites only.
- **The application** (`npm run build`, then `npx electron .` in `apps/desktop` with the trial
  folders, driven over the remote debugging port): the welcome (licence statement carried over from
  the U3 trial, library created in the trial folder); Versions on Snapshots: the 26.4 series, each
  version with its verdict and what it was compared with; **Check the series** confirmed then run;
  the wizard with **Fixed version** on `26.4-snapshot-7` (pre-1 and snapshot 10 offered but not
  selectable); **Generate**: 2,951 new, 17 failed (the same 17), in about four minutes; integrated as
  revision 1, 2,951 PNG on disk. Each of them, decoded, against the command-line generation of the
  same snapshot: 2,948 identical, the guardian, the elder guardian (fixed since) and `sheep#white`
  apart. Restarted after the last agent build (eighteen agents, pre-2 dropped): eleven 26.4 versions
  **Supported**; snapshot 10, pre-1 and pre-2 **Not supported yet** with "No capture agent is built
  for this exact version yet (family fabric-26)."; pre-2 reads "No asset change, compared with
  26.4-pre-1", its other files "3 modified". (The window started before that build still showed
  pre-2 Supported: the engine reads the agent list when it starts, which matters only in
  development.)
- **Installer.** `npm run dist` before and after: 123,078,950 bytes with seven agents, 125,847,395
  with eighteen (+2.8 MB, +2.2%); rebuilt on the final code, after the review fixes: 125,847,684
  bytes, 4,971,094 bytes of agents staged (18 jars and `agents.json`); `npm run release:inspect`
  passed ("Inspection passed: no game file, no loader, no Java runtime, no test engine, no fake agent;
  every agent jar matches agents.json."). Nothing was installed.

**Limits and points for the owner.**

- **The scan says more than the images.** Snapshots 8 and 9 changed shaders only, pre-3 one block
  model (`snow_height2`): each reads `modified` and keeps its jar, though its images are those of the
  version before it (D-163). Shaders stay visual, "when in doubt". The other way round, the game's
  code is invisible to the scan: a snapshot that changes how something is drawn without changing a
  file reads `unchanged` (D-159).
- **Small changes no file explains** (shaders, atlas layout: `iron_trapdoor` at snapshot 5, 141 edge
  pixels up to 193/255) are kept as the game draws them; an update of a collection across those
  versions shows them as modified (D-163).
- **`sheep#white`** still moves by one pixel (4/255) between two launches, as since wave 05, within
  the tolerance of D-11. **Vulkan** against OpenGL differs on `end_gateway` and `end_portal` within the
  same tolerance; the engine keeps asking for OpenGL (D-124).
- **The guardian's eye** was found on `fabric-26` only. The other modern families (1.16.5, 1.20.1,
  1.21.11) were not checked for the same dependence on the studio world's player: U5, which renders
  their neighbours, should compare two versions' guardians first. Revision 2 means that the next
  update of a 26.x collection renders every element again and marks the guardians modified once.
- **Snapshot jars stay** after 26.4's release, until the owner decides (D-163): eleven jars, about
  275 KB each, in every installer.
- **No witnesses for the snapshots.** They were proven by complete generations and `render check`,
  not by the witness list of the tested versions; `mas render run` ends with exit code 1 on every
  26.x generation because of the three `unsupported` fluids (as before U4).
- **Support model** (D-158): a weekly snapshot published before the last hotfix of the previous line
  is put in that line's series; a regular snapshot published on 1 April would be taken for a joke;
  a jar rewritten with the same size and date keeps its last verdict in the list (a launch still
  checks it in full); the 1.8 snapshots read `no-family`. An id with spaces (`1.14 Pre-Release 1`)
  cannot be compared (D-159).
- **From the review, not fixed.** The asset indexes a check keeps (`<data>\catalog\asset-indexes\`,
  1.8 MB for three) are neither measured nor cleaned by Settings → Cache, and a check downloads the
  index of an installed version again. The list's contract does not cross-check `supported` against
  the support status, nor the version compared with against `previous` (the engine fills both from
  one source). `mas versions diff <a> <b>` with a newer `a` gives the classes of the change
  backwards, without a warning.
- **Window.** The licence banner and the refusals without the ownership attestation are covered by
  unit tests only: no simulated scenario opens the window without it. Two simulated versions (26.1
  and 26.1.1) still read Supported in the simulator, which its populated collection uses.
- **Downloads made by the trial**, all from Mojang's hosts with their SHA-1: the version files and
  client jars of the 14 versions of 26.4 and three asset indexes; the trial data folder holds about
  2.8 GB.
- **Ownership attestation** of the trial was carried over from the U3 trial's settings (the owner's
  statement of 4 December 2026), not given again.
- **Trial leftovers outside Git**, for the owner to delete (recursive deletions are refused to
  Claude): `.mas-data\u4-trial` (game cache, sessions, library, screenshots, logs, scripts),
  `.mas-data\release\agents` (the eighteen staged agents), `apps\desktop\dist` (the installer built
  for the measure, never installed), `agents\dist\mas-agent-fabric-26-0.5.0+26.4-pre-2.jar` (built
  before pre-2 was dropped, not listed in `agents.json`), and in `%USERPROFILE%\.gradle` the 26.4
  artefacts and Loom 1.19.7. `.mas-data\u3-trial` was not touched.

**Validated** by the owner on 4 December 2026. **Next.** U5 (missing versions after 1.8, then before
1.8), in a new session. The app refused to start it at once (too many sessions started or working):
it waits as a card for the owner to start, with its brief (branch `feature/u5-historical-versions`
from the tip of `feature/u4-snapshots-versions`).

## 13. U5 report (5 December 2026)

Branch `feature/u5-historical-versions`, from `feature/u4-snapshots-versions` at `846d677`. Commits
`ca1d0eb` (the wave, with the fixes of its reviews), `b79b81e` (the `gradlew` scripts of the eight
new families made executable: the hygiene check reads the index, and found them once committed) and
this report. Not pushed, not merged into `main`.

**Delivered.** Ninety-three versions now have an agent, in fourteen families, against eighteen versions
in six families before the wave: every release from 1.0 to 1.21.11 that Mojang lists, except 1.8.1 to
1.8.8, 1.9 to 1.9.3, 1.10, 1.10.1, 1.11, 1.11.1, 1.12 and 1.12.1 (the plan names one release per line
for those), and 26.2 to 26.4-rc-1 as before.

| Item | Result | Decision |
|---|---|---|
| U5A, neighbours of the existing families | `legacy-1.8` adds 1.8.9; `legacy-1.9-1.12` adds 1.9.4, 1.10.2 and 1.11.2; `fabric-1.15-1.16` covers 1.15 to 1.16.5 (nine versions); `fabric-1.19.3-1.20.4` covers 1.19.3 to 1.20.4 (seven); `fabric-1.21.5-1.21.11` covers 1.21.5 to 1.21.11 (seven). Each version has its own jar, built from source variants spelled with the same number of digits | D-170, D-173, D-174, D-176, D-178, D-181 |
| U5A, the families on demand | `legacy-1.13-1.14` (Ornithe and Feather, eight versions: Fabric has no intermediary before 1.14), `fabric-1.17-1.19.2` (eight), `fabric-1.20.5-1.21.1` (four), `fabric-1.21.2-1.21.4` (three, with the main render target of 1.21.2) | D-164, D-175, D-177, D-179, D-180 |
| U5A, options per version | `options.txt` per family and per version (`lang:en_US` before 1.11, `en_us` from 1.11); identifiers and translation keys follow each version | D-164, D-171 |
| U5B, go or no-go | 1.7.10 **go** (`legacy-1.7`, 786 of 804 jobs, `render check` passed, a second run identical) and 1.5.2 **go** (`legacy-1.3-1.5`, 626 of 643); then the eras: `legacy-1.7` (1.7.2 to 1.7.10), `legacy-1.6` (1.6.1, 1.6.2, 1.6.4), `legacy-1.3-1.5` (nine releases from 1.3.1 to 1.5.2), `legacy-1.0-1.2` (1.0 to 1.2.5) | D-191 to D-194, D-202 |
| U5B, engine work (A-10) | Legacy asset indexes (`virtual`, `map_to_resources`) laid out at every launch, SHA-1 checked; the classpath of old versions (Mojang's `launchwrapper` arguments, no duplicate ASM); option presets for the old option names; Ornithe's id of Mojang 1.0; Windows device names refused only where a file is written; asset comparison before 1.6 | D-185, D-186, D-187, D-191, D-201 |
| U5B, the `textures` resource epoch | Before 1.8 there are no model files: an element depends on the sprites the agent names, else on whole texture folders (a whole `terrain.png` atlas before 1.5); the resource graph format stays 1.0 | D-182, D-183 |
| U5B, identity before registry names | Before 1.7.2, each element takes the 1.7.10 name of the same numeric id, the numeric id is kept, and the translation key is the version's own; the `minecraft:minecart#chest` key of 1.0 to 1.4.7 can be joined to 1.5's `minecraft:minecartchest` by an id mapping line | D-184, D-194 |
| U5B, quality checks | The `opaqueSprite` hint (an icon whose every texel passes the slot's alpha test is opaque by the game, not by a fault); the missing texture of the versions before 1.6 recognised; every check reads the job's entry and version | D-188, D-189, D-190 |
| U5B, `partial` statuses | None needed: every render type (icons, block views, entity portraits) was proven on every declared version. What cannot be drawn is refused element by element with `unsupported` (block views drawn only in a world before 1.8, the item entity before 1.11) | D-172, D-196 |
| Determinism found by the wave | The guardian's eye looks straight ahead in every family (the check asked for by U4); full light for what reads the level's light (falling block, paintings); falling block and legacy portraits at a fixed spot; chest icons at a fixed date; hanging decorations placed again after loading; primed TNT drawn plain (fuse 75 in Fabric, 79 before); the armor stand at rest, its base plate square to its body; display entities built by the game's own tick; rescaled normals before 1.15; one TextureFX rule and the slot state of 1.3 for 1.0 to 1.7 | D-165 to D-169, D-197 to D-200, D-205 to D-207 |
| Agents and build | `agents/common`: the studio's report is made before `ready`, and a failure to encode it ends the session at once (`studio_failed`) instead of after 120 s; build guards refuse a version outside a family; the render revision written in Java and in `gradle.properties` is checked by a test | D-203, D-204 |

`docs/MAINTENANCE.md` gains section 2.6, "Adding a version before 1.8" (section 8 of this plan, "an era
before 1.8"). `docs/VERSION_COMPATIBILITY.md` gives every version's results (section 7) and what
changed between neighbours.

Work method. Shared contracts first (families, presets, the resource epoch, revisions), written and
tested by this session; then Opus sub-agents only, each on its own family or engine area and its own
trial folder, with a ledger of every report; a documentation agent kept the decisions in step with
the code (five rounds). No Sonnet agent was used.

**Independent reviews.** Five read-only reviews by Opus agents that wrote none of the code reviewed:

- **Engine, command line, contracts, scripts** (OK with reservations). Major: the TextureFX cells of
  1.0 to 1.4 (water, lava, portal, fire, compass, clock) were not driven by code: fixed, animated by
  one rule (D-198). Fixed test-first: the key order of `options.txt` for `fabric-26`
  (`optionsPreset.test.ts`), a corrupt asset index failing without context (`legacyAssets.test.ts`).
  A rule naming weekly snapshots by the next family was later found wrong (below) and reverted.
- **Adapters A** (the seven Fabric families and `legacy-1.13-1.14`; no blocking point). Primed TNT
  flashed white in Fabric (fuse 80), the armor stand wobbled outside 1.21.2 to 1.21.4, the text
  display was empty from 1.20 (never ticked): all three fixed in every family (D-205 to D-207);
  `legacy-1.13-1.14` built any unknown version as 1.14: now refused.
- **Adapters B** (`legacy-1.0-1.2` to `legacy-1.9-1.12` and `agents/common`; failed, three major).
  1.0 to 1.2.5 lacked the slot state of 1.3 (ice and water translucent); the TextureFX frames of 1.0
  to 1.2.5 followed another rule than 1.3 to 1.4 (lava differed on 260,096 pixels at 1.2.5/1.3.1);
  1.8 to 1.14 did not rescale normals (TNT, minecarts, the end crystal darker). All three fixed and
  proven across the era boundaries (D-197 to D-199); also the 120 s wait on a report failure, the
  version guards of `legacy-1.6` and `legacy-1.7`, an unknown dynamic texture now failing at once,
  the armor stand at rest and the 1.8 falling block at the fixed spot.
- **The fixes** (failed, three major). The armor stand's base plate turned against its body in 1.8
  to 1.14 (fixed: the plate's own yaw at 180, D-206); 1.3.1 to 1.4.7 drew only the plain minecart
  (fixed: chest and furnace minecarts as in 1.0 to 1.2.5, D-194); the weekly-snapshot rule of
  `expectedFamily` named the wrong family for 18w43a, 16w32a and 20w06a (reverted to the date rule
  test-first, `families.test.ts` red 2 then green; the limit is pinned by a test, D-158, D-191). Also
  fixed: the `unsupported` guard of display entities in 1.19.3 to 1.20.4.
- **The last fixes** (OK with reservations, no blocking or major point; it replayed the image hashes
  of both sweeps, the plate's measures, the jars' bytecode and `expectedFamily` on Mojang's real
  catalog). Fixed: D-191 named 14w20a where the catalog dates 14w19a last; the changelog named only
  1.8 collections for the re-render that 1.12.2 collections get too; the notices test read only
  literal `bundled("…")` lines (it now also reads every class of the built agent jars, red first on
  Gson's 153 classes); the test's release dates; a 1.5.1 session made before the minecart change;
  and a test now pins the minecart catalog of 1.0 to 1.4.7 (`legacyCatalogs.test.ts`).
- **Found while measuring the installer** (this session): sixteen agent jars carry Gson 2.2.4,
  whose jar has no licence file, and the installer's notices did not list it. Fixed test-first
  (`agentNotices.test.ts`, red 2 then green): the notices list every library an agent carries, with
  its licence text, and the test fails when an adapter bundles one the list does not declare (D-209).

**Checks run.**

Last run on 5 December 2026, after the last review's fixes (`npm run check` again on the committed
tree, with this report):

- `npm run check`: lint, `tsc --build`, "Repository hygiene: 1431 files inspected, no game file, no
  image outside the allow-list, no secret.", "Docs check: 28 Markdown files, 94 relative links, all
  resolve.", "Product check: electron-builder.yml agrees with product.ts (io.github.kyoonit.cubefolio,
  Cubefolio, Kyoonit/cubefolio, no mirror)." Exit 0.
- `npm test`: Vitest "Test Files 56 passed (56) / Tests 584 passed (584)"; Playwright "216 passed
  (3.7m)". Exit 0.
- `npm run build`: three bundles "✓ built", exit 0 (no application code changed after it).
- `npm run agents:build` (JDK 25, 93 jars, 3 min 19 s): "Agents manifest: 93 agent(s) in
  agents/dist/agents.json", "Agents: build succeeded." Exit 0.
- `npm run dist` and `npm run release:inspect`: below (Installer).

**Trials** (real game, RTX 3080, data isolated under `.mas-data/u5-trial/` with `MAS_CONFIG_DIR`,
`MAS_DATA_DIR`, `MAS_LIBRARY_DIR`; the owner's library and data were not opened).

- **Every version.** Each of the 93 versions had complete generations (icons, block views, entity
  portraits, 512 px, supersample 4) during its family's work, with a second run identical
  (`docs/VERSION_COMPATIBILITY.md`, section 7). Then a sweep with the built jars: a complete
  generation and `render check` of all 93 versions, three games at a time ("[sweep] done, 0 family
  run(s) with a failure"); every image passed, and the only failures are those each version's row
  explains (`unsupported`, `empty_render`, the `missing_texture` of `lockedchest` in 1.5.1 to 1.6.4
  and of the `farmland` and `lit_furnace` icons in 1.8 and 1.8.9, drawn so by the game). After the
  last fixes, the five families they touched were built and swept again (30 versions, all passed):
  against the first sweep, only the armor stand changed in 1.8 to 1.14.4, 1.3.1 to 1.4.7 gained the
  three minecarts in place of the plain one, and 1.5.2, 1.19.3 and 1.20.4 were identical (635, 2,227
  and 2,434 images).
- **The application** (`npm run build`, then `npx electron .` in `apps/desktop` with the trial
  folders, driven over the remote debugging port). Library created in the trial folder; Versions
  lists 103 stable releases, 82 of them **Supported**, and 93 versions with snapshots, each
  supported one naming its family (1.0 to 1.2.5 `legacy-1.0-1.2`, 1.3.1 to 1.5.2 `legacy-1.3-1.5`,
  and so on). The wizard on 1.7.10 suggested **Historical**; **Generate** ran the real game:
  "788 new, 16 failed" in about a minute; integrated as revision 1, frozen, 788 PNG on disk (291
  blocks, 350 items, 147 entities); **Verify**: "No anomaly found."; the Explorer shows the icons
  with the game's names. Each of the 788 images, against the command-line generation of the same
  version: identical, none changed.
- **Installer.** `npm run dist` with the 93 agents: 147,784,106 bytes, against 125,847,684 with
  eighteen (+21.9 MB, +17.4 %); 29,279,990 bytes of agents staged (93 jars and `agents.json`; the
  jars of 1.0 to 1.5.2 are the largest, about 480 KB, as they carry Gson); `npm run release:inspect`
  passed ("Inspection passed: no game file, no loader, no Java runtime, no test engine, no fake
  agent; every agent jar matches agents.json."). The installer's third-party notices list Gson 2.2.4
  with its licence (D-209). Nothing was installed.

**Limits and points for the owner.**

- **Render revisions raised** (section 7): `legacy-1.8` 1 to 2, `legacy-1.9-1.12` 1 to 2,
  `fabric-1.15-1.16` 0 to 1, `fabric-1.19.3-1.20.4` 1 to 3, `fabric-1.21.5-1.21.11` 1 to 2 (`fabric-26`
  stays 2, unreleased). The next update of a collection of those versions renders every element again;
  the elements the fixes changed (guardians, falling block, paintings, TNT, the armor stand, entities
  with rescaled normals) come out modified once.
- **The spawner minecart of 1.5 to 1.7.10** is darker (58.0) than in 1.8 (71.5) and 1.15.2 (75.4): its
  mob turns rescaling off by a direct GL call before 1.8, which no state manager lets the agent
  intercept (D-197).
- **Legacy against Fabric framing.** Across 1.14.4 to 1.15 every tall mob is drawn about 2 px higher and
  0.7 % larger by the legacy families; about 45,000 pixels of colour differ per entity because 1.15
  rewrote entity lighting (the game) (D-206).
- **Variant labels before 1.19.3** keep the old names (`darkbrown`, `grey`, `caerbannog`); the game
  names them `dark_brown`, `gray`, `evil` from 1.19.3, so a comparison across 1.19.2/1.19.3 shows them
  removed and added (D-177).
- **The 1.19.3 tall grass tint** (D-178) and the **thrown potion** drawn as a stand-in by
  `legacy-1.9-1.12` (1.12.2 included) are kept as the game gives them; **experimental content** of
  1.20.5 and 1.20.6 (`update_1_21`) is off; the **fabulous** graphics mode of 1.21.5 and later is not
  handled. Flagged items are listed with `enabled: false`, as before.
- **No assemblies before 1.8**, and block views drawn only in a world are `unsupported` there (D-196).
- **1.5.2 and older games** make their own network calls at launch (skins, snooper): the game's, not
  Cubefolio's.
- **Weekly snapshots of a parallel-patch period** (14w02a, during 1.7.5 to 1.7.10; 15w31a, before
  1.8.9) are named by the older line's family in a refusal: the catalog does not say which release
  a weekly snapshot leads to (D-158, D-191).
- **Proven by real runs only:** the angle of the armor stand's plate and the `studio_failed` path of
  `MasAgent` when the report cannot be encoded (a proof jar: 1.7 s instead of 120 s) have no unit
  test; the adapters have no Java tests. `node scripts/build-agents.mjs --try` with a version outside
  `legacy-1.6` or `legacy-1.7` stops at configuration, on the family's guard, before any compile.
- **Seen in the window, not from this wave:** opened on a folder without a library, the dashboard's
  failed request ("collections.list", "This folder holds no library yet") stays in the operations
  list after the library is created, until **Clear what has ended**.
- **Downloads made by the trials**, all from Mojang's, Ornithe's and Fabric's hosts with their
  fingerprints: the version files, client jars, libraries and asset indexes of the 93 versions.
- **Ownership attestation** carried over from the earlier trials' settings, not given again.
- **Trial leftovers outside Git**, for the owner to delete (recursive deletions are refused to
  Claude): `.mas-data\u5-trial` (the trial data of every family: game caches, sessions, libraries,
  trial jars, logs, scripts, the decompiled game code of the `decomp\` folders and the 405 MB of
  `fabric-26\scan`). It holds 30 directory junctions, under `fix-report`, `fix-fabric-1` and
  `fix-fabric-2` (`<family>\data\minecraft` and `data\runtimes`, pointing at the family caches):
  remove each with `rmdir` first, which removes the link only, before deleting the folder, or a
  recursive deletion could also empty the caches they point at. `.mas-data\release\agents` (the 93
  staged agents, 29 MB) and `apps\desktop\dist` (the installer built for the measure and its
  unpacked app, 542 MB, never installed). In `agents\dist`, six jars of earlier waves that
  `agents.json` does not list (`mas-agent-fabric-26-0.2.0+26.3.jar`, `0.3.0+26.3`, `0.4.0+26.3`,
  `0.5.0+26.4-pre-2`, `mas-agent-legacy-1.8-0.2.0+1.8.jar`, `0.3.0+1.8`). The adapters' `build\` and
  `.gradle\` folders (Gradle output, ignored by Git), and in `%USERPROFILE%\.gradle` the Loom and
  Ploceus artefacts of the 93 versions. Outside the project, the session's scratch folder
  `%TEMP%\claude\s\900412316978\scratchpad` (notes and decompiled game classes of the agents'
  investigations). `.mas-data\u3-trial` and `.mas-data\u4-trial` were not touched, apart from
  copying the U4 game cache into the U5 trial.

**Validated** by the owner on 5 December 2026. **Next.** U6A (resource packs), in a new session. The
app refused to start it from the U5 session (the owner was working over Remote Control): it waits
for the owner to start it in the desktop app, with its brief (branch `feature/u6a-resource-packs`
from the tip of `feature/u5-historical-versions`).

## 14. U6A report (5 December 2026)

Branch `feature/u6a-resource-packs`, from `feature/u5-historical-versions` at `6c52e3e`. Commits: `02e3c0d`
(the code, the tests, the decisions D-210 to D-218 and the documentation), then this report.
Not pushed, not merged into `main`.

**Delivered.** A collection can render with resource packs: the user imports a pack (ZIP or
folder), sees whether the collection's version can read it, orders the packs (top wins), approves
the change, and the next generation runs the real game with those packs selected in its own
options. Each image then names the source that drew it, the Environment screen shows the conflicts
per source and per element, and an element can be compared with the same element of a collection
drawn by the game alone. Mods (U6B, U6C) are not part of this wave: the screen says they come later.

| Item | Result | Decision |
|---|---|---|
| Pack store | One ZIP per SHA-256 in `<data>\environments\packs\`, with its record; never deleted, outside every library. A ZIP is checked as untrusted input (names, links, encryption, duplicates, entry count, real sizes, `pack.mcmeta` at the root) on the copy that is kept; a folder is walked without following any link and zipped deterministically (`platform/zipWriter.ts`, moved from `export/`). Fifteen refusal codes | D-210 |
| `collection.json` 1.1 | `profile.resourcePacks`, top first, with `allowIncompatible`; at most 32. A collection without packs is still written 1.0, byte for byte | D-210 |
| Compatibility | `pack.mcmeta` read once at import (`pack_format`, `supported_formats`, `min_format`/`max_format`, overlays, filter); the version's format from a table before 1.14, then from the client jar; three verdicts (`compatible`, `partial`, `incompatible`) with seven reasons, each era's rule read in the game code | D-212 |
| Texture packs | 1.0 to 1.5.2 refused with the reason shown, before anything is written | D-213 |
| `options.txt` per era | 1.6.x `skin:` (one pack), 1.7.2 to 1.12.2 `resourcePacks:[file names]`, 1.13 on `["vanilla","file/…"]`, lowest priority first; `incompatibleResourcePacks` names exactly the packs whose verdict is `partial`; the vanilla instance's file is unchanged | D-214 |
| One instance per environment | `<version>__<family>__env-<12 hex>` from the ordered SHA-256 of the packs; the copies in `resourcepacks/` hashed at every launch; the vanilla instance unchanged; Settings › Cache lists each instance | D-215 |
| Changing the environment | `environment.set` with a confirmation listing every change (I-6); refused for a frozen collection, one with a waiting update plan, or one busy; history operation `environment`; the next generation renders every element again and its differences wait for approval | D-216 |
| Layered sources and fingerprints | Packs over the client jar, overlays and `filter` as each version reads them; dependencies hashed from the winning layer; the settings fingerprint covers the ordered packs; accepting a pack is a permission, not part of what the game draws (same instance, nothing rendered again) | D-217 |
| Sources of an image | `index.json` 1.1 (`sources`, and `source` per record) and `resource-graph.json` 1.1 (`sources`, `providers`) only when there are packs; a vanilla collection keeps its 1.0 files; SDK 1.2.0 reads them (`sources`, `sourceOf`) | D-211 |
| Window | An Environment screen per collection (Game version, Resource packs, Mods, Rendering, Conflicts), import of a ZIP or a folder, the priority list with acceptance, a confirmation dialog, the conflict view per source and per element, the comparison with a vanilla collection of the same version, the OptiFine limit stated; the Rendering Studio's image source "Resource packs over the game" | D-218 |
| Command line | `mas packs list`, `mas packs import`, `mas environment show`, `set`, `overrides`, `asset` | D-216, D-218 |

`docs/MAINTENANCE.md` gains section 9, "Adding an asset source" (section 8 of this plan).

Work method. Shared contracts first (`environment.ts`, `assetSources.ts`, `environmentViews.ts`, the
1.1 formats, the IPC commands), written and tested by this session; then Opus sub-agents only, each
on its own files: A (the `environments/` core), C (instances and options per era), D (the window),
B1 (preview, integration, index, export), B2 (environment views and change), E1 (engine), E2
(command line), F (documentation and SDK), G (the fixes found by the trials and the reports). Every
report went into a ledger kept by this session. No Sonnet agent was used.

**Independent review.** One read-only review by an Opus agent that wrote none of the code, of the
whole diff (failed: one major point, three minor, four notes). It found the import sound (hostile
names, links and junctions, encryption, duplicates, limits on the real bytes, temporary files), the
options per era and the instance identity as D-214 and D-215 say, the vanilla files pinned, the
library writes in one transaction with the locks checked again under the lock, the 66 JSON schemas
equal to their zod sources, and every window string present. Each point, test first (red, then
green):

- **Major, refuted.** "After a change of packs, a regeneration of a few elements writes the new
  settings fingerprint, so the portraits drawn by code are never rendered again with the new packs."
  The test written for it (`environmentPreview.test.ts`) shows the next update renders them again:
  an element the graph names no file for is code-driven, and a code-driven element is rendered and
  compared at every update (all 537 such elements of the trial's 1.21.4 graph are code-driven); an
  element whose files a pack held gets another fingerprint. The test stays, and D-217 says why.
- **Fixed.** Importing a pack again did not repair its kept ZIP when it was damaged without a change of
  size, although the error says "import it again": the kept ZIP is now hashed again and replaced by
  the checked copy (D-210). A render read at most 2 GiB of a pack while an import accepts 4 GiB, and
  called the pack damaged beyond: now 8 GiB, and a message that says so (D-217). The engine's
  `collections.create` accepted a profile with packs, without approval or history: refused (D-216).
  The index listed at most 64 sources, which 32 packs replaced by 32 others with failed renders
  exceed: now 1,024 (D-211). A `pack.mcmeta` above 1 MiB gave `too-large` from a folder and
  `invalid-pack-mcmeta` from a ZIP: `invalid-pack-mcmeta` for both (D-210).
- **Written as limits.** A folder whose sub-folder cannot be listed is refused with the system's error
  (D-210); the history's new operation needs no format change but an older application cannot read
  it (D-216).
- **Found by the trial** (this session), fixed the same way: the conflicts column that counts files
  was titled "Images it changes" (now **Files it overrides**, as the command line's "files
  overridden"), and the vanilla comparison showed "Unknown" for the weight and fingerprint of both
  images (now given, D-218). Both were checked again in the rebuilt window.

**Checks** (5 December 2026, on the committed tree):

- `npm run check`: exit 0. ESLint without warning, Prettier, `tsc --build`, then "Repository
  hygiene: 1496 files inspected, no game file, no image outside the allow-list, no secret.", "Docs
  check: 29 Markdown files, 95 relative links, all resolve.", "Product check: electron-builder.yml
  agrees with product.ts".
- `npm test`: exit 0. Vitest "Test Files 81 passed (81)", "Tests 799 passed (799)"; Playwright
  "247 passed (4.6m)" (with `environment.spec.ts`: the list, the confirmation, the import, the
  conflicts, one element, the limits and the locks at 375, 768, 1024, 1280 and 1440 px, text 100 %
  and 150 %, no focus outline after click and Tab, and the Environment specimen of the components
  page from 280 to 900 px: no internal scroll, no broken word, no missing key).
- `npm run build`: exit 0 (main, preload and renderer "✓ built").
- `npm run agents:build`: exit 0, 94 Gradle builds "BUILD SUCCESSFUL", none failed, "Agents
  manifest: 93 agent(s) in agents/dist/agents.json", "Agents: build succeeded." No agent file
  changed in this wave.

**Trials** (real game, data isolated under `.mas-data/u6a-trial/` with `MAS_CONFIG_DIR`,
`MAS_DATA_DIR`, `MAS_LIBRARY_DIR`; the game cache copied, not linked, from the U5 trial; the owner's
library and data were not opened). The test packs were generated by a script (plain colours, no game
texture, nothing downloaded): **U6A Orange** (format 46, a ZIP: stone, dirt), **U6A Magenta** (46, a
folder: stone, dirt, apple), **U6A Teal** (34, partially compatible with 1.21.4: stone,
cobblestone), **U6A Range** (34 with `supported_formats` 34 to 46: oak planks).

- **Vanilla fingerprints unchanged.** The code before the wave (`6c52e3e`, in a temporary worktree
  under `.claude/worktrees/`) created a trial library and generated a collection of 1.21.4 (128 px:
  2,618 rendered, 2,601 integrated); the library was copied, then the update preview and integration
  were run by the code before the wave on one copy and by U6A on the other (each: 2,601 unchanged, 0
  updated). Of the 2,609 files of the two collections, 2,605 are identical byte for byte (every image,
  `fingerprints.json` and `resource-graph.json`, in METADATA and in the staging area); the four
  others differ only by dates and by the names of sessions and reports (`index.json`
  `generatedAt`, `history.json`, `update-plan.json`, `collection.json` `lastGeneration`), all four
  `formatVersion` 1.0. The owner's library was not used (the plan's section 7 named it; a session
  never opens it).
- **Command line.** `mas packs import` of the three folder packs; `mas environment set` refused Teal
  without acceptance (`pack-not-accepted`, with the command to accept it) and wrote the list with
  `:accept`; a generation (64 px, icons and block views) rendered 2,072 images in 39 s. The instance's
  `options.txt` lists the packs lowest first after `vanilla`, and `incompatibleResourcePacks` names
  Teal alone; the integrated index is 1.1 (sources Magenta, Teal, Range, `minecraft`).
- **The application** (`npm run build`, then `npx electron .` in `apps/desktop` with the trial
  folders, driven over the remote debugging port). Orange imported as a ZIP; on the Environment
  screen of "Packs 1.21.4" (snapshot 1.21.4, 256 px): the list Orange, Magenta, Teal (**Partially
  compatible**, "Made for pack format 34, older than 46", accepted), Range; **Save the list…** showed
  each addition and the acceptance, then wrote `collection.json` 1.1 and the history line
  "Environment changed: 4 resource packs: 4 packs added". **Generate** ran the real game: "2,601
  new, 17 failed" (the same 17 as the vanilla collection: air, fluids, invisible entities);
  integrated as revision 1. `mas render check` of the session: "2601 passed, 0 failed; 17 jobs have
  no image to check", exit 0. The instance `1.21.4__fabric-1.21.2-1.21.4__env-1840da6ed444` holds the
  four copies (2,957 bytes) and `resourcePacks:["vanilla","file/cubefolio-cd1d…","file/…b2fb…",
  "file/…0cbc…","file/…3909…"]` (Range, Teal, Magenta, Orange: Orange wins). **Conflicts**: Orange wins
  48 images (stone, dirt and what the game draws with their textures: potted plants, stone slabs and
  stairs, grass block…), Magenta 1
  (apple), Teal 5 (cobblestone), Range 11 (oak planks), the game 1,999; 537 entity portraits have no
  known winner; 65 elements a pack changes, in four pages. **inventory/minecraft:stone**: base
  Minecraft 1.21.4, overridden by Orange, Magenta and Teal, winner Orange; `stone.png` held by Orange
  (wins), Magenta, Teal and the game; against "Vanilla 1.21.4", 44,688 of 65,536 pixels differ (68 %),
  side by side, overlay, blink and difference, each image with its weight and fingerprint (11 kB,
  `0e58ea24ddeb`; 1.5 kB, `df0ebd6f51cb`: the SHA-256 of the two files on disk). The OptiFine limit is stated on both pages. The
  vanilla collection of the same library stays `collection.json`, `index.json` and
  `resource-graph.json` 1.0.
- **Disk use per instance.** 42 files, 38,235,378 bytes for the environment instance, against 46
  files, 38,260,402 bytes for the vanilla instance of the same version: the packs' copies weigh 2,957
  bytes; 29,381,986 bytes are Fabric's remapped client jar, which every instance carries
  (`game/.fabric/remappedJars`), the rest the world and natives. Settings › Cache lists both
  environment instances; at 375 px their ids wrap at their hyphens, without internal scroll.
- **Installer.** Not rebuilt: no agent was added and no dependency changed (`npm run agents:build`
  of this wave built the same 93 agents); only the application's own code grows.

**Limits and points for the owner.**

- **Older applications.** A version older than U6A refuses a collection that has packs, and a
  history with an `environment` line, with an explicit error and nothing written (D-210, D-216). A
  vanilla collection is unaffected.
- **Exported schema.** The `schema/asset-index-v1.schema.json` copied into every export gains the
  two optional fields: a vanilla export keeps its `index.json` byte for byte, but that schema file and
  `counts.bytes` of its `export.json` change (D-211).
- **Not drawn, not known.** OptiFine-only features (connected textures, CIT, emissive textures) are
  not drawn by the game alone (stated on the screen); an element drawn by code (entity portraits)
  has no known winner, though a pack may change it (the vanilla comparison still shows it) (D-218).
- **Texture packs** of 1.0 to 1.5.2 are refused with the reason (D-213). **1.8.1 to 1.8.8** were not
  read (no agent declares them). The pack-format thresholds of overlays and filters were proved on
  releases, not on the snapshots between them; weekly snapshots before 1.14 have no known format, so
  their packs are refused (`version-format-unknown`) (D-212).
- **Checked late or not at all.** A `filter` pattern the engine cannot read is refused at the
  generation, not at the import (the game itself logs and ignores it; before 1.19 it never reads
  one). A description that is not a plain string, which 1.6.x and 1.7.2 refuse, is not flagged before
  the launch. Nothing checks after the launch that the game selected every pack (it only warns in
  `game.log`). A kept ZIP changed on disk without a change of size is caught by the instance's copy
  check (`instance`), which does not name the pack.
- **Import.** `pack.mcmeta` is read as strict JSON (the game accepts comments); a folder zipped again
  after an update of zlib may give a new pack; a process cut during an import leaves
  `.import-<hex>.tmp` in the store, never cleaned automatically (I-5); no drag and drop (the buttons
  and `mas packs import` only) (D-210).
- **Window.** The list **Packs kept** is refreshed by the window's own imports, not by one made at
  the same time from the command line (reopening the screen shows it). The generation's confirmation
  does not repeat the packs (the collection page and the Environment screen show them). In the
  development pages the Rendering Studio's image source is always "vanilla".
- **Seen in the window, not from this wave** (listed in section 13): opened on a folder without a
  library, the dashboard's failed request stays in the operations list until **Clear what has
  ended**.
- **Ownership attestation** carried over from the earlier trials' settings, not given again. The
  game files were copied from the U5 trial.
- **Trial leftovers outside Git**, for the owner to delete (recursive deletions are refused to
  Claude): `.mas-data\u6a-trial` (trial libraries, the data folder with its three instances of 1.21.4
  and the pack store, the generated test packs, the trial scripts, screenshots and logs), and the
  temporary worktree of the vanilla proof, removed with
  `git worktree remove --force .claude/worktrees/u6a-head` (its `node_modules` junctions were already
  removed). `.mas-data\u3-trial`, `u4-trial` and `u5-trial` were not touched, apart from copying the
  1.21.4 game cache out of `u5-trial`.

**Validated** by the owner on 5 December 2026. **Next.** U6B (Fabric mods), in a new session.

## 15. U6B report (5 December 2026)

Branch `feature/u6b-fabric-mods`, from `2a826c7` (U6A validated). Commits: `6ea11bf` (the code, the
tests, the decisions D-219 to D-227 and the documentation), then this report. Not pushed, not merged
into `main`.

**Delivered.** A collection of a version whose capture agent runs Fabric Loader (1.15 and later) can
render with Fabric mods: the user imports one or several jars (file picker or drag and drop), sees
before saving what each mod needs and what is wrong, with the effect on the images and a solution,
accepts the mods behind a warning before their first launch, and the next generation runs the real
game with the mods in its own instance. Each element is classed by where it comes from, "Copy
diagnostics" gives a plain text for a report, and the game's logs open from the screen. NeoForge and
Forge jars are recognised and refused with "not supported yet" (U6C). Nothing is ever downloaded
(D-37).

| Item | Result | Decision |
|---|---|---|
| `collection.json` 1.2 | `profile.mods`, a set of `{sha256, name}` written in SHA-256 order, at most 256, only when there are mods; an application that writes 1.1 refuses to change a 1.2 collection (`newer-format`), so it can never drop the mods. Vanilla and packs-only collections keep 1.0 and 1.1 byte for byte | D-219 |
| Mod store and import | `<data>\environments\mods\<sha256>.jar` and its record (`mas.mod` 1.0), nested jars (depth 4, 512 at most) in `nested\`; each jar checked as untrusted input on the copy kept (names, links, encryption, entries, sizes, compression ratio, a jar that nests itself); `fabric.mod.json` read with Fabric Loader 0.20.1's own rules; `neoforge.mods.toml` / `mods.toml` refused `loader-not-supported` with the mod id, a Quilt jar named; thirteen refusal codes; several jars per import, each kept or refused on its own; temporary files of a cut import cleaned after one hour; hidden bidirectional characters stripped from names | D-220 |
| Java class version | The highest class file version of the jar and its nested jars (`module-info` and multi-release classes left out), checked against the version's Java | D-221 |
| Checks before any launch | Eighteen codes, each with a level and its effect on the images: missing mod, not accepted, renderer replaced (Sodium, Iris and others, also through `provides` or nested), duplicate id, missing dependency, dependency / Minecraft / loader / Java version, class version, `breaks`, server-only, `conflicts`, recommended and suggested mods, no resource loader, version not checked. Version predicates and the Minecraft id as Fabric Loader 0.20.1 reads them (proved by running the loader's own classes on 929 version ids, 101 game jars and a 50 × 38 predicate matrix); MixinExtras and the loader's jar count as present. A generation is refused while any check is an error; the list may be saved while a dependency is still to import | D-222 |
| Instances | One instance per environment (packs and mods); `mods\` kept in step with the list (the agent and `cubefolio-mod-<16 hex>.jar` copies checked by SHA-256; only what Fabric would load is removed); nested jars checked by SHA-256 at every launch | D-223 |
| Mods as sources | Source kind `mod` (`mod-<12 hex>`), between the packs and the game; the mods' `assets\` are layers only when a mod provides `fabric-resource-loader-v0` (as the game reads them only then), one layer per jar, the greatest mod id on top; the settings fingerprint covers the mods (a change renders every element again); without mods the U6A formulas byte for byte | D-224 |
| Warning before the first launch | The confirmation (window) and `mas environment set --yes` say that a mod runs its own code with the user's rights and that the separate game folder is not a sandbox; a launch refuses a mod never accepted | D-225 |
| Class of each element | In the files, registered at load (code-driven because a file is missing), generated at run time, dependent on the environment, not renderable (with its failure code), from the last integrated generation; filtered by namespace and class, page by page | D-226 |
| Diagnostics and logs | `environment.diagnostics` (versions, family, loader, Java, packs, mods with file, SHA-256, dependencies, nested jars, the checks in sentences, the instance and the Fabric lines of the game log; the data folder as `<data>`, the home folder as `~`); the instance's `logs\` folder; a launch Fabric Loader refuses ends within seconds with the loader's own sentence (`-Dfabric.noGui=true` on every Fabric launch, read only when the loader shows an error) | D-227 |
| Window | The Environment page's Mods part: support of the version, the list with badges, mods kept, import by button and drop, the checks after each change, one confirmation for packs and mods with the warning, element classes, Copy diagnostics, Open logs; the collection page and the Generate and Update confirmations name the mods | D-218, D-225 |
| Command line | `mas mods list`, `mas mods import`, `mas environment show`, `set --mod / --no-mods / --yes`, `checks`, `elements`, `diagnostics` | D-222, D-225 |

`docs/MAINTENANCE.md` gains section 10, "Fabric mods: the id lists and a new Fabric Loader version".
The SDK goes to 1.3.0 (source kind `mod`).

Work method. Shared contracts first (`mods.ts`, `collection.ts` 1.2, the views, the IPC commands,
`environment.modChecks` added before the lots for the window's confirmation), written and tested by
this session; then Opus sub-agents only, each on its own files: A1 (metadata, versions, checks), A2
(store, layers, environment), C (instances, Fabric log, crash evidence), D (window), T (the test mods),
P (the "before" half of the proof), B1 (generation path), B2 (environment workflows), E1 (engine), E2
(command line), F (documentation and SDK), R (trials with the real game), X1 and X2 (the fixes). Every
report went into a ledger kept by this session. No Sonnet agent was used.

**Independent review.** One read-only review by an Opus agent that wrote none of the code, of the
whole diff (failed: no blocking point, one major, three minor, nine notes). It found the approval
required on every launch path of the engine and the command line, `ModGame` built the same way by
both, the vanilla collections written as before, the locks applied to mods and the downgrade refused.
Each point, test first (red, then green), or written as a limit:

- **Major, fixed.** 31 sentences of the documentation waited for facts: each one now states the
  proved fact or a limit.
- **Fixed.** D-223 said everything else in `mods\` is removed while the code keeps what Fabric never
  loads: the text follows the code. `fabric.noGui` had no decision: D-227 gives it. A nested mod was
  merged into its outer jar's layer and ordered by the outer mod's id: one layer per jar now (D-224).
  A `breaks "*"` against a mod of unknown version was ignored: refused as the loader does. Nested
  jars were checked by size only: by SHA-256. A forced stop could read as a Fabric refusal: only the
  loader's error lines count. Bidirectional characters in mod names could mislead the warning:
  stripped at import, isolated on screen. Temporary files of a cut import stayed: cleaned after one
  hour. The file dialog's strings were hard-coded: in the native strings.
- **Written as limits.** The approval is written just before the library transaction and stays if it
  fails (per mod, harmless) (D-225).

**Checks** (5 December 2026, on the committed tree):

- `npm run check`: exit 0. ESLint without warning, Prettier, `tsc --build`, then "Repository
  hygiene: 1554 files inspected, no game file, no image outside the allow-list, no secret.", "Docs
  check: 29 Markdown files, 96 relative links, all resolve.", "Product check: electron-builder.yml
  agrees with product.ts".
- `npm test`: exit 0. Vitest "Test Files 109 passed (109)", "Tests 1076 passed | 1 skipped (1077)"
  (the skipped one needs the right to create a symbolic link); Playwright "257 passed (5.2m)" (with
  the Mods part at 375, 768, 1024, 1280 and 1440 px, text 100 % and 150 %, and its specimen from 280
  to 900 px: no internal scroll, no broken word, no missing key, no focus outline).
- `npm run build`: exit 0 (main, preload and renderer "✓ built").
- `npm run agents:build`: exit 0, 94 Gradle builds "BUILD SUCCESSFUL", none failed, "Agents
  manifest: 93 agent(s) in agents/dist/agents.json", "Agents: build succeeded." No agent file
  changed in this wave.

**Trials** (real game, data isolated under `.mas-data/u6b-trial/` with `MAS_CONFIG_DIR`,
`MAS_DATA_DIR`, `MAS_LIBRARY_DIR`; the 1.21.4 game cache copied, not linked, from the U5 trial; the
owner's library and data were not opened). The test mods were built from our own source in the trial
folder (no third-party mod, no Fabric API): **U6B Gems** (`u6b_gems`: a ruby item and block with our
own generated textures, `hollow_gem` whose texture is missing, `prism` without a model, a nested
`u6b_gems_core`), **U6B Resource Loader** (`provides: fabric-resource-loader-v0`: a mixin that reads
each mod's assets as a pack above the game, in mod id order), and twelve small jars for the checks and
refusals (`sodium` by its id, a missing dependency, an old Minecraft, `breaks`, `conflicts`,
server-only, Java 99 classes, NeoForge, Forge, Quilt, no metadata, an unsafe entry). Without Fabric
API, a mod cannot register in `onInitialize` on 1.21.4 (the registries are frozen before it runs):
Gems registers from a mixin at the head of `BuiltInRegistries.freeze()`.

- **Vanilla and pack collections unchanged.** The code before the wave (`2a826c7`, in a temporary
  worktree under `.claude/worktrees/`) generated "Vanilla 1.21.4" and "Packs 1.21.4" (64 px, icons,
  block views and entities: 2,384 integrated, 21 failed each, the usual 17 and four tropical fish
  outside the margin at 64 px); the library was copied and updated by the U6B code. Of 4,808 files,
  4,800 are identical byte for byte (every image, `fingerprints.json`, `resource-graph.json`,
  `index.json`), the rest differ only by dates, sessions, reports, revision and history lines; the
  settings fingerprints, format versions (1.0 vanilla, 1.1 packs), instance names and the instances'
  `mods\`, `resourcepacks\` and `options.txt` are unchanged ("RESULT: IDENTICAL", run again after
  the fixes with the same result). A seven-fault negative test proved the comparison catches changes.
- **Command line.** `mas mods import` of the 14 jars: 9 kept, 5 refused with their codes (NeoForge and
  Forge with their mod ids). "Gems 1.21.4" (snapshot 1.21.4, 64 px) with Gems and the resource loader:
  `collection.json` 1.2; generation 44.6 s, 2,386 images integrated, `render check` "2599 passed, 0
  failed", `library verify` clean; the ruby and its block drawn from the mod's own files (source
  `mod-3b5240061578`), `hollow_gem` and `prism` not renderable (`missing_texture`). The Sodium-like,
  missing-dependency, old-Minecraft and Java 99 collections refused in under 3 s with their sentence
  and no game started; a 1.12.2 collection refused (`mods-not-supported`). A mod whose mixin names a
  missing class (only Fabric can see it) stopped the game in 7.0 s with the loader's sentence and "fix
  the mods of the environment"; without `fabric.noGui` the loader would have opened an error window
  and waited. Gems without the resource loader: the two warnings, its four elements not renderable,
  the vanilla images unchanged. After the fixes, the update of "Gems 1.21.4" found 2,386 unchanged.
- **The application** (`npm run build`, then `npx electron .` in `apps/desktop` with the trial
  folders, driven over the remote debugging port; jars dropped on the Mods part): refusals and checks
  shown, the confirmation with the first-launch warning, a generation of 2,599 images and its
  integration, the element classes, Copy diagnostics (3,874 characters, no user name), Open logs.
  Two defects it found were fixed and covered by tests (the long texture paths of the classes widened
  the page at 375 px; 25 armour trim icons were classed "registered"), and one in the command line
  (a Fabric refusal said to run the same command again).
- **Disk use per instance.** About 38 MB per environment instance, of which 29.4 MB is Fabric's
  remapped client jar (as for every instance since U6A); the mod store of the trial holds 39.6 KB.
- **Installer.** Not rebuilt: no agent was added and no dependency changed.

**Limits and points for the owner.**

- **Older applications.** A version before U6B refuses to change a collection with mods (format 1.2)
  with an explicit error and nothing written (D-219). A collection without mods is unaffected.
- **Fabric API.** Its own mods were not used (none is downloaded): the order in which it reads the
  mods' resources is assumed from our test loader (greatest mod id on top) and is written as a limit
  (D-224). Without a resource loader, a mod's elements are not renderable, which the checks warn about.
- **Checks.** Fabric Loader's solver is approximated, exact when each mod id has one jar; two top-level
  jars with one id are refused (the loader would keep one silently). `schemaVersion` 0, an empty
  dependency list and a dependency listed twice are refused though the loader accepts them; the
  Minecraft version is not checked before 18w47b nor for April Fools versions (a note) (D-222). The
  Java checked is the one the version file asks for, not the installed runtime's reading.
- **Classes.** A missing model and a missing texture both give `missing_texture`; generated textures
  (trims) are recognised by name; a vanilla image that the mods' textures change through the atlas
  (`experience_bottle` in the trial) stays `generated` (D-226).
- **Instances.** A matching copy in `mods\` is not hashed again from the store; two imports of the same
  jar at the same moment may fail with a file lock (the second is simply repeated).
- **Trial leftovers outside Git**, for the owner to delete (recursive deletions are refused to
  Claude): `.mas-data\u6b-trial` (trial libraries, the data folder with its instances and mod store,
  the test mods and their sources, scripts, screenshots and logs), and the temporary worktree of the
  proof: `node .mas-data/u6b-trial/tools/link-head-worktree.cjs --unlink`, then
  `git worktree remove --force .claude/worktrees/u6b-head`. The U6A worktree
  `.claude/worktrees/u6a-head` is still registered too. `.mas-data\u5-trial` and `u6a-trial` were only
  read (the game cache was copied out of `u5-trial`).

**Validated** by the owner on 5 December 2026. **Next.** U6C (NeoForge, Forge), in a new session.

## 16. U6C report (5 December 2026)

Branch `feature/u6c-neoforge`, from `4c56fee` (U6B validated). Commits: `0645bc8` (the code, the
tests, the decisions D-228 to D-234 and the documentation), then this report. Not pushed, not merged into `main`.

**Delivered.** A collection can now render with NeoForge mods on eleven versions: 1.20.6, 1.21,
1.21.1, 1.21.3, 1.21.4, 1.21.5, 1.21.8, 1.21.10, 1.21.11, 26.2 and 26.3, each proved by a real
capture. The user imports NeoForge jars as Fabric jars before them, sees the loader of each mod and
the checks made with FancyModLoader's own rules, and accepts the mods behind the same warning
(D-225). The first mod added decides the collection's loader. The next generation installs NeoForge
in Cubefolio's own data folder (never in the user's Minecraft, I-3) and runs the real game with
NeoForge and the version's NeoForge capture agent. Forge is not supported (D-229): its jars are
refused with a sentence. Nothing is downloaded but NeoForge itself and the game's own files (D-37).

| Item | Result | Decision |
|---|---|---|
| Versions and agents | Four NeoForge adapter builds (`neoforge-1.20.5-1.21.1`, `neoforge-1.21.2-1.21.4`, `neoforge-1.21.5-1.21.11`, `neoforge-26`, ModDevGradle 2.0.149), sharing the Fabric families' sources with a NeoForge entry point and a NeoForge-only `ChristmasChestMixin`; one NeoForge release pinned per version, read from NeoForge's own version list; `agents.json` lists at most one agent per loader for a version, `AGENT_LOADERS` gains `neoforge`; 104 agents, the 93 Fabric and Ornithe entries unchanged byte for byte | D-228 |
| Forge | Not supported: the reasons of D-02 still hold after reading; a `mods.toml` jar is refused `loader-not-supported` with its mod id | D-229 |
| Import | `META-INF/neoforge.mods.toml` read by a safe TOML reader (modId, version, displayName, dependencies with type, versionRange, side and ordering, mixins, access transformers); Jar-in-Jar `META-INF/jarjar/metadata.json` at any depth; class version; the U6B store (one file per SHA-256, never deleted, Transaction); `mas.mod` 1.1 for a NeoForge record, Fabric records still 1.0 byte for byte; a jar with both loaders' metadata refused `several-loaders` | D-230 |
| Checks and one loader | Dependencies, versions (Maven ranges as maven-artifact 3.8 and 3.9, proved on 6,000 cases), `incompatible`, `discouraged`, sides, ordering cycles per mod, mod ids, `loaderVersion` against the FML of the pinned release, Java; a Fabric mod on a NeoForge collection (or the reverse) refused with `wrong-loader`; `collection.json` 1.3 (`profile.modLoader`) only with NeoForge mods, Fabric collections keep 1.2 | D-231 |
| Renderer-replacing mods | Embeddium, Oculus, Sodium, Iris, Xenon, Celeritas and others by mod id, also nested: the generation is refused before any launch | D-232 |
| Installation and launch | The installer runs only the known processors of the three installer eras, in our store, with `maven.neoforged.net` added to the official hosts (eleventh) and every output fingerprinted; a second installation downloads nothing; the config files are written as NeoForge saves them for each version (no "Correcting", no `.bak`); a launch FML refuses ends by itself with NeoForge's sentence and evidence `neoforge-loader` | D-233 |
| Mod resources | The mods' resources are layers in FancyModLoader's load order (its HashMap order and `BEFORE`/`AFTER`), resource packs stay above the mods; the vanilla images that NeoForge's engine draws differently are its own render | D-234 |
| Window, engine, command line | The Environment page names the loaders a version offers and the one the collection starts with, badges per mod, NeoForge dependencies and Jar-in-Jar, the new check sentences; `mas mods list`, `environment show/set/checks/diagnostics` and `versions list` name the loader; diagnostics read NeoForge's log | D-228 to D-234 |

`docs/MAINTENANCE.md` gains section 11, "NeoForge: a new version, a new release, the installer eras".
The SDK is unchanged (the export format `asset-index-v1` did not change).

Work method. Shared contracts first (`mods.ts` NeoForge schemas and the record union, `collection.ts`
1.3, `agentsManifest.ts`, `environmentViews.ts`), written and tested by this session; then Opus
sub-agents only, each on its own files: N0 (NeoForge research), P (the "before" half of the proof), A
(agents), D (window), T (test mods), I1 (installer), M1 (TOML, versions, checks), M2 (store, layers),
B (workflows), I2 (launch), E1 (engine), E2 (command line), F (documentation), R (real trials), FX-core,
FX-apps and FX2 (the fixes). Every report went into a ledger kept by this session. No Sonnet agent was
used.

**Independent review.** Two read-only reviews by Opus agents that wrote none of the code: contracts and
core (0 critical, 4 important, 6 minor), and agents, scripts, window, engine and command line (0
blocking, 2 major, 7 minor). Then a scoped review of the fixes. Each point was fixed test first, or
written as a limit:

- **Fixed.** A NeoForge refusal read "Fabric Loader refuses to start". Ordering cycles were searched
  per file, while FML sorts mods: a false cycle was refused and a real one accepted. A Jar-in-Jar mod
  next to the same mod at the root was refused as a duplicate, while FML keeps the root copy. An empty
  version range (no version matches) showed as "any version". The mappings download was not checked to
  stay in `libraries\`. The version lists ignored a broken NeoForge agent jar. Two test fixtures failed
  Prettier. The window kept a sentence for a mixed list that blamed one side. `build-agents.mjs` and the
  release scripts did nothing and exited 0 when started through a junction (`scripts/isScript.mjs`).
  A test now ties every pinned NeoForge release to the FML table of the checks.
- **Found by the trials and fixed.** NeoForge rewrote the config files we wrote at every launch and
  left `.bak` files; on 1.20.6 `showLoadWarnings` was ignored outside its `[client]` table. The
  wrong-loader card said "Found: Nothing in the list".
- **Major, answered by the trials.** The eleven versions were declared before any real capture: lot R
  then captured each one; none had to be removed.
- **Written as limits** (below).

**Checks** (5 December 2026, on the tree of the commit):

- `npm run check`: exit 0. ESLint without warning, Prettier, `tsc --build`, then "Repository
  hygiene: 1626 files inspected, no game file, no image outside the allow-list, no secret.", "Docs
  check: 29 Markdown files, 97 relative links, all resolve.", "Product check: electron-builder.yml
  agrees with product.ts".
- `npm test`: exit 0. Vitest "Test Files 126 passed (126)", "Tests 1307 passed | 1 skipped (1308)";
  Playwright "267 passed (5.3m)" (the Mods part with NeoForge at 375, 768, 1024, 1280 and 1440 px,
  text 100 % and 150 %, and its specimen from 280 to 900 px: no internal scroll, no broken word, no
  missing key, no focus outline).
- `npm run build`: exit 0 (main, preload and renderer "✓ built").
- `npm run agents:build`: exit 0, 105 Gradle builds "BUILD SUCCESSFUL", none failed, "Agents manifest:
  104 agent(s) in agents/dist/agents.json", "Agents: build succeeded." The 93 Fabric and Ornithe entries
  are identical (SHA-256 included); the eleven NeoForge jars add 3,072,929 bytes to the installer.

**Trials** (real game, data isolated under `.mas-data/u6c-trial/` with `MAS_CONFIG_DIR`,
`MAS_DATA_DIR`, `MAS_LIBRARY_DIR`; game caches copied, not linked, from the U5 trial; the owner's
library and data were not opened). The test mods were built from our own source in the trial folder
(no third-party mod): a probe mod per version (its own item, the diamond block texture overridden), the
same jar without assets, two order mods, and small jars for each check and refusal (a Fabric jar, a
`mods.toml` jar, `embeddium` by its id and nested, a missing dependency, a too-new loader, Java 99
classes, a cycle, `incompatible`, `discouraged`, a mixin on a missing method, a hostile Jar-in-Jar path).

- **Vanilla, pack and Fabric collections unchanged.** The code before the wave (`4c56fee`, in a
  temporary worktree under `.claude/worktrees/`) generated "Vanilla 1.21.4", "Packs 1.21.4" and
  "Fabric 1.21.4"; the library was copied and updated by the U6C code. Of 7,214 files, 7,202 are
  identical byte for byte (every image: 2,384, 2,384 and 2,386), 51 differ only by what the run itself
  writes (dates, sessions, reports, revision and history lines); the three settings fingerprints and
  the formats (1.0, 1.1, 1.2) are unchanged: "RESULT: IDENTICAL", 0 unexpected. A 13-fault negative
  test proved the comparison catches changes.
- **Every version, real capture** (`mas update preview`, 64 px, icons, block views and entities; three
  collections per version: no mods, the probe, the probe without assets). With the probe: the overridden
  texture shows and the mod's own item renders; the rest is byte-identical to the run without assets.
  The agent's fixed states (compass and clock needles, light, chests) are byte-identical to vanilla on
  every version. Against vanilla, 11 to 24 images per version differ, all from NeoForge's engine:
  NeoForge lights tilted faces by their true normal (`FaceBakery` calls `fillNormal`: fire, sunflower,
  wall torch, lectern…), and NeoForge 21.6 to 21.11 ship a `BlazeModel` rebuilt from decompiled source
  whose rods sit 1 radian apart instead of 90°. These images are stable across launches.
- **Installation.** First installation 4.2 to 30.2 s, 9 to 83 requests, 55 to 114 MB added to the
  store (eras: five processors up to 1.21.8, one from 1.21.10); the second 0.9 to 1.3 s, no request.
  Hosts used: `maven.neoforged.net`, `piston-data.mojang.com`, `libraries.minecraft.net`.
- **Disk use per instance.** 8.2 MB (1.20.6 to 1.21.8) to 34 MB (26.3), of which the studio world is
  4 to 14 MB and the rest natives: a NeoForge environment keeps no remapped game jar (a Fabric one
  keeps about 29 MB).
- **Command line, 1.21.1.** The order mods load in FML's order (the later one wins on stone) and a
  resource pack stays above them: the game's reload line and the pixels show both. A Fabric mod with a
  NeoForge mod refused in 1.3 s, nothing written; `embeddium` (direct or nested) and a missing
  dependency refused before any launch; a mixin on a missing method stopped the game by itself 7.5 s
  after its start with NeoForge's sentence and "fix the mods of the environment". The config files
  were checked on 1.20.6, 1.21.1 and 26.3: no "Correcting" for our files, no `.bak`, the warnings
  screen does not wait.
- **The application** (`npm run build`, then `npx electron .` in `apps/desktop` with the trial
  folders, driven over the remote debugging port): a NeoForge and a Fabric jar dropped, each with its
  loader; "NeoForge mods: the game starts with NeoForge."; the D-225 warning; NeoForge installed by the
  application in about 21 s and a preview of 2,541 new images, 17 failed (as with `mas`); the Fabric
  mod added by hand is a `wrong-loader` error and Save is disabled.

**Limits and points for the owner.**

- **Older applications.** A version before U6C refuses to change a collection with NeoForge mods
  (format 1.3) with an explicit error and nothing written (D-231).
- **Vanilla images under NeoForge.** Moving a collection from no mods or Fabric mods to NeoForge mods
  changes the images NeoForge's engine draws differently (above); `experience_bottle` and
  `sculk_shrieker` differ slightly for a reason not traced (D-234).
- **Checks.** The FML version is taken from a table pinned per release, not read from the installed
  jar. Import is stricter than FML 5 and later: a dotted mod id is refused (D-230). FML 4 (1.21.1)
  itself accepts a duplicate mod id and a too-new class version: our checks are the only guard. The
  layer order leaves out NeoForge's own nested jars (D-234).
- **Agents.** The `render_type` path of `Draw.java` on 1.21.10 and 1.21.11 was not exercised by a
  translucent mod block. FML 10 and later write no `debug.log`: on those versions the agent's mixins
  are proved by the pixels and by being required, not by a log line.
- **Interface.** The version list has no NeoForge field in its contract: the window cannot show a
  broken NeoForge agent per row and `mas versions list --json` does not list NeoForge offers (the text
  output does). NeoForge is installed at the first generation of a NeoForge collection, not by
  `versions.install`. A refused launch and the mod order were tried through `mas`, not in the window.
- **Performance (not NeoForge's).** In a trial library of 45 collections with staged generations,
  every library command took about 17 s; an empty library 1.1 s.
- **Trial leftovers outside Git**, for the owner to delete (recursive deletions are refused to
  Claude): `.mas-data\u6c-trial` (about 17 GB: installations of lots I1, I2, FX2 and R, the libraries of
  the proof, the test mods and their sources, scripts, screenshots and logs), and the temporary
  worktree of the proof: `node .mas-data/u6c-trial/tools/link-head-worktree.cjs --unlink`, then
  `git worktree remove --force .claude/worktrees/u6c-head`. `.mas-data\u6a-trial`, `u6b-trial` and the
  U6A worktree `.claude/worktrees/u6a-head` are still there from earlier waves. `.mas-data\u5-trial`
  was only read.

**Validated** by the owner on 5 December 2026. **Next.** U7 (shared render cache, comparator, provenance, metadata,
history, search), in a new session.

## 17. U7 report (6 December 2026)

Branch `feature/u7-cache-comparator`, from `b6d834b` (U6C validated). Commits: the code, the tests, the
decisions D-235 to D-241 and the documentation, then this report. Not pushed, not merged into `main`.

**Delivered.** The last wave of the plan. Images rendered once can be reused by any other collection
rendered with exactly the same game version, render settings, capture agent (family, version, render
revision, jar SHA-256), loader and environment, and only then (I-1); the game renders a check sample of
every reused group again and compares it byte for byte. Any two versions or snapshots can be compared
with the dimensions and transparency of every image. The element sheet tells where each image comes
from. `export.json` names the resource packs and mods it was rendered with. A collection's history shows
what changed in its environment before each generation. The explorer filters by namespace, source, mod,
pack and the version an element was rendered with, and every library command is about ten times faster
in a large library.

| Item | Result | Decision |
|---|---|---|
| 7.1 Shared render cache | `<data>/render-cache/` (`mas.render-cache-bucket` 1.0, one bucket per exact key, images by SHA-256); serves an unchanged fingerprint only under the same key; a check sample per bucket that serves (at least one image) is rendered again, and one different byte refuses the bucket for good and serves nothing; code-driven elements, shared-scale entities, full renders and regenerations of chosen elements never use it; `update-plan.json` 1.1 (`cache`, entries `cached`) only when the cache was checked, 1.0 bytes otherwise; Settings › Cache and `mas cache status/clean --renders` show and clean it, never touching a library, refused while a preview uses it | D-235 |
| 7.2 Comparator | `versions.compare` (window "Compare versions", `mas versions diff`) over U4's asset diff, no second diff; every PNG on both sides gets width, height and alpha kind (opaque, cutout, translucent), with dimension and transparency columns and filters; PNGs of every bit depth read (`decodePngAnyDepth`); a table that turns into cards on narrow screens | D-236 |
| 7.3 Provenance | The element sheet's Provenance block: namespace, source (game, resource pack, mod, drawn by code), mod with its id, overriding pack, class (D-226) and its reason, image date; a source kind this version does not know is shown as such | D-237 |
| 7.4 `export.json` | 1.2 with `environment` (loader, packs top first, mods) only when the collection has packs or mods; a collection without them writes 1.0 or 1.1 byte for byte and copies the same schema (SHA-256 `2dfddae8…`); an export is refused (`environment-changed`) when the environment changed after the last generation; SDK 1.4.0 reads it | D-238 |
| 7.5 History | Under each generation line, the environment changes since the previous generation (a view over the existing lines, no format change), in the window and `mas collection show` | D-239 |
| 7.6 Search and speed | Filters and facets for namespace, source kind, source, mod and version rendered with; on 20,000 elements the index builds in 118–168 ms and a query takes 1.4–4.5 ms (medians tested with budgets of 2,000 and 100 ms); the ~17 s library commands were ours: the staging walk (`lstat` per file, one at a time) and repeated listings; now 2.0–3.1 s on 45 collections with 2,461 staged files each, outputs byte-identical | D-240, D-241 |

Work method. Shared contracts first (`renderCache.ts`, the plan 1.1 and export 1.2 rules, the comparator
and explorer schemas), written and tested by this session; then Opus sub-agents only, each on its own
files: X1–X3 (mapping), A (render cache), B (comparator), C (explorer search), D (library speed), E (export
and history), W1 and W2 (window), P and P2 (byte proof), F and F2 (documentation), FX-png, FX-core,
FX-apps, R (real trials) and FX-R (the trials' findings). Every report went into a ledger kept by this
session. No Sonnet agent was used.

**Independent review.** Two read-only reviews by Opus agents that wrote none of the code: contracts and
core (1 critical, 2 important, 6 minor) and window and engine (0 critical, 1 important, 6 minor, 4
notes). Each point was fixed test first, or written as a limit:

- **Fixed.** `npm run check` failed (an ESLint error and Prettier on four contract files). The check
  sample was drawn over all buckets, so a bucket could serve without any check: now per bucket.
  `export.json` could name packs added after the render: such an export is now refused. A refusal that
  cannot be written stopped the preview: now a warning, and everything is rendered for real. A stale use
  lock after a crash blocked cleaning: evicted when its process is gone. A mismatch was forgotten by a
  resumed preview. An unknown source kind failed the sheet. The update review counted cached images only
  from its own operation: it now reads the plan on disk, so the line and the badges survive a restart and
  `mas update preview`. The cache clean of other parts was blocked by a locked render cache. Comparisons
  were not counted as using their versions. Plural forms, a list key, simulator error codes.
- **Found by the trials and fixed.** A regeneration of chosen elements went through the cache and wrote
  plan 1.1 with nothing served; a first generation with `full` was served from the cache. A pack filter
  stayed set on another collection as a raw id. The clean confirmation said rendered images are
  "downloaded again". `mas cache status --json` had no render cache detail. 222 images of 1.5.2 → 1.7.10
  (1-bit PNG) could not be compared.
- **Written as limits** (below).

**Checks** (6 December 2026, on the tree of the commit):

- `npm run check`: exit 0. ESLint without warning, Prettier, `tsc --build`, then "Repository hygiene:
  1655 files inspected, no game file, no image outside the allow-list, no secret.", "Docs check: 29
  Markdown files, 98 relative links, all resolve.", "Product check: electron-builder.yml agrees with
  product.ts".
- `npm test`: exit 0. Vitest "Test Files 146 passed (146)", "Tests 1457 passed | 1 skipped (1458)";
  Playwright "311 passed (7.0m)" (the cache part of Settings, the comparator table and cards, the
  explorer filters and Provenance block, the history's environment changes and the update review's cache
  line and mismatch banner at 375, 768, 1024, 1280 and 1440 px, text 100 % and 150 %: no internal
  scroll, no broken word, no missing key, no focus outline).
- `npm run build`: exit 0 (main, preload and renderer "✓ built").
- `npm run agents:build`: exit 0, 105 Gradle builds "BUILD SUCCESSFUL", none failed, "Agents manifest:
  104 agent(s) in agents/dist/agents.json", "Agents: build succeeded." The manifest equals the one before
  the wave except `generatedAt`: no agent changed in this wave.

**Byte proof** (the code before the wave, `b6d834b`, in a temporary worktree under `.claude/worktrees/`,
generated "vanilla-one", "vanilla-sizes" and "packs-one" at 1.21.4 and five exports; the library was then
updated by the U7 code, and generated again from nothing): "RESULT: IDENTICAL". Library updated 7,211
files identical and 17 explained, from nothing 7,169 and 46, 0 unexpected; every image byte-identical
(2,384, 2,388, 2,384). The six exports without packs copy the same schema (`2dfddae8…`) and write the same
`export.json` once the export date and source index fingerprint are put back; their update plan stays 1.0
with no `cache`. The pack exports differ only by `environment`, the 1.2 schema copy (`47b9bccd…`) and
`counts.bytes` (+1,404 bytes, the larger schema copy). A 12-fault negative test proved the comparison
catches changes.

**Trials** (real game 1.21.4 at 64 px, data isolated under `.mas-data/u7-trial/` with
`MAS_CONFIG_DIR`, `MAS_DATA_DIR`, `MAS_LIBRARY_DIR`; game caches copied, not linked; the owner's library
and data were not opened; no third-party pack or mod downloaded):

- **Render cache, command line.** Collection A (empty cache): plan 1.0, then 2 buckets, 1,357 entries,
  1,099 images. Collection B, same settings: 1,357 served, 28 checked, 0 different, plan 1.1. After
  `mas cache clean --renders --yes` (3.4 MiB; nothing without `--yes`), collection C rendered fresh. A, B
  and C: 2,384 / 2,384 library images identical, index `sha256` and `pixelHash` identical. Nothing
  served with a resource pack, with another agent jar SHA-256, or for a regeneration of three elements.
  Cleaning left the SHA-256 of the 4,805 library files unchanged.
- **Export.** B: `export.json` 1.0, schema copy `2dfddae8…`; D (with a pack): 1.2 with `environment`; B
  after adding a pack without rendering: refused `environment-changed`, no folder created.
- **The application** (`npm run build`, then `npx electron .` in `apps/desktop` with the trial folders,
  driven over the remote debugging port; 19 screenshots). Settings › Cache: 6 contexts, 4,071 entries,
  4.4 MB, cleaned after the confirmation, library unchanged. Compare 1.21.3 → 1.21.4: 2,521 files, 73
  images, 1 dimension change (the magma cube, 64×32 → 64×64), 0 transparency changes; table at 1280 px,
  cards at 375 px. Explorer: Pack filter on D 47 elements; Provenance of a pack-won, a vanilla and a
  code-drawn element. D's history shows the pack added under its generation. The update review keeps the
  cache line and the badges after a restart. A search on 2,384 elements answers in about 130–140 ms,
  input pause included.

**Limits and points for the owner.**

- **Speed of the cache.** A first generation with a matching bucket launches the game once more to list
  the elements; at 64 px on 1.21.4 the cache saved no time (41–63 s against 47–49 s fresh). It pays for
  slow renders (large sizes, many elements). Removing the extra launch would need a change to the agent
  protocol (D-235).
- **Not tried for real.** A raised render revision: the game refuses a copied `agents.json` whose
  revision differs from the agent's own (`agent-mismatch`); unit tests cover it. The Namespace and
  "Version rendered with" filters in the application (every trial collection has one of each). A
  `mas versions diff` run with the real CLI: the step that writes the owner's license attestation was
  refused by the permission system and not worked around; the comparator ran on copied jars and in the
  application.
- **Older applications.** A version before U7 reads any 1.x (B.3): it integrates a waiting plan 1.1
  without its `cache` and `cached` fields (the staged images are real files), and it, like the SDK
  before 1.4.0, ignores an `export.json`'s `environment`. Nothing new needs a major version.
- **Smaller.** The platform lock has no process start time (a reused process id keeps a crashed use lock
  until that process ends). `mas export run --json` reports a refusal on stderr only, like every command.
  An index 1.0 without a resource graph shows every element as `game`. The `-uncached` session is not
  named in `plan.sessions`.
- **Trial leftovers outside Git**, for the owner to delete (recursive deletions are refused to Claude):
  `.mas-data\u7-trial` (about 3.9 GB: `proof` 2.0 GB, `R` 1.0 GB, `perf` 0.8 GB, the rest under 0.1
  GB; collection E staged in `R` was rendered with a modified jar and must not be integrated), and the
  temporary worktree of the proof: `node .mas-data/u7-trial/proof/tools/link-head-worktree.cjs --unlink`,
  then `git worktree remove --force .claude/worktrees/u7-head`. `.mas-data\u6a-trial`, `u6b-trial`,
  `u6c-trial` and the worktree `.claude/worktrees/u6a-head` are still there from earlier waves.
  `.mas-data\u5-trial` was only read.

**Validated** by the owner on 6 December 2026. **Next.** Every wave of the plan is delivered and validated. Proposed: a release preparation (version, notes, installer
build and checks, [`RELEASE_GUIDE.md`](RELEASE_GUIDE.md)), with nothing published until the owner asks.

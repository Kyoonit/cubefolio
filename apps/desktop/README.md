# Desktop application (`apps/desktop`)

The Cubefolio Electron application: a React window that talks, through a single IPC contract, to an
engine process that runs `@mas/core`. Full architecture:
[docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md) (section 3.6); interface rules:
[docs/UI_DESIGN.md](../../docs/UI_DESIGN.md); window security: section 7 of the architecture.

## Folder contents

| Folder | Role |
|---|---|
| `src/main/` | Main process: single instance, window, `mas-asset://`, IPC router, engine host, close guard |
| `src/preload/` | Window bridge: `window.mas` (CommonJS for the sandbox) |
| `src/engine/` | Engine process (`utilityProcess`); `src/engine/testing/`: test entry point (fake agent) |
| `src/renderer/` | The window: React 19, Tailwind 4; `styles/`, `components/`, `layout/`, `i18n/`, `state/`, `ipc/`, `navigation/`, `shell/` (assembled structure, first run), `screens/` (screens), `testing/` (simulated engine), `dev/` (development pages, never built) |
| `src/shared/` | Constants shared by the main process and the window |
| `resources/licenses/` | Licences of the fonts (Inter, JetBrains Mono) and icons (lucide) |

The IPC contract is in `packages/contracts/src/ipc/`: it is authoritative, not this folder.

## Running

From the repository root:

```text
npm run dev        development (electron-vite: Vite serves the window, hot reload)
npm run build      production build into apps/desktop/out/
npm run build:e2e  builds apps/desktop/out-e2e/ (test engine, fake agent), from apps/desktop
```

The workspace scripts are `dev`, `build` and `build:e2e` (`electron-vite build --mode e2e`, which
writes into `out-e2e/` and never replaces `out/`). In development, `MAS_DEV_PAGE=components` opens the
component demo page and `MAS_DEV_PAGE=app` the whole window on the simulated engine (`?scenario=…`,
see `src/renderer/dev/appMain.ts`). The folders are overridden by `MAS_CONFIG_DIR`, `MAS_DATA_DIR`
and `MAS_LIBRARY_DIR` (default: configuration `%APPDATA%/Cubefolio`, data `%LOCALAPPDATA%/Cubefolio`,
library `Documents/Cubefolio Library`).

## The screens

The eight sections of the rail are real (details: [docs/UI_DESIGN.md](../../docs/UI_DESIGN.md),
section 6).

| Folder of `src/renderer/screens/` | Content |
|---|---|
| `dashboard/` | Dashboard: main action, counters and indicators that lead to the filtered screen |
| `collections/`, `settings/`, `firstRun/`, `libraryMissing/` | Screens built in wave 07 |
| `explorer/` | Virtualized grid, search, filters, entity gallery, detail sheet, comparison of two images, history of an element |
| `updates/` | Updates overview, preview, element-by-element review, integration |
| `studio/` | Rendering Studio and the full log page |
| `versions/` | Minecraft versions, installation, verification, cache removal |
| `reports/` | Report list and the open report |
| `exports/` | Export panel (collection page, explorer), summary, result, export profiles in the settings |
| `environment/` | A collection's environment (wave U6A): resource packs in priority order, import, confirmation, conflict view, the sources of one element compared with a vanilla collection; wave U6B: Fabric mods (import by picker or drop, checks before a launch, acceptance with its warning), the classes of the elements, the diagnostics and the game's logs; wave U6C: NeoForge mods (the loaders a version takes, one loader per collection, NeoForge details and checks) |

Components specific to wave 08 in `components/`: `VirtualGrid`, `Thumbnail`, `ImageViewer`,
`ImageComparator`, `FilterChips`, `Timeline`, `SegmentedControl`, `Pagination`, `ZoomControls`,
`ShortcutsHelp`. The screens' images come from a single service (`appState.images`); the shortcut
list is `shell/shortcutList.ts`. Engine side: `src/engine/` (`explorerCommands`, `updateCommands`,
`studioCommands`, `studioObserver`, `reportCommands`, `versionCommands`, `operations`;
`environmentCommands` since wave U6A, which answers `mods.list`, `mods.import`, `environment.modChecks`,
`environment.elements` and `environment.diagnostics` since wave U6B; `backend.ts` builds the `ModGame`, and since wave U6C prepares a NeoForge collection
with its NeoForge agent, `modGameOf` of that agent).

## Export

An export is a self-contained copy of a collection for another program (format:
[docs/ASSET_FORMAT.md](../../docs/ASSET_FORMAT.md), part C). The window only requests it: the engine
writes it (`src/engine/exportCommands.ts`, then `@mas/core`, `export/` folder).

- **From where**: the "Export" button of a collection's page (the whole collection; hidden until it
  has been generated) and the one in the explorer's status bar (the selected element, or the results
  of the current search and filters).
- **The panel** (`screens/exports/ExportPanel.tsx`): the profile, the destination folder (typed or
  chosen with `dialog.chooseFolder`, purpose `export`), the export name, suggested as
  `<collection>-<profile>` and editable, the "Single ZIP file" checkbox (default value of the
  profile). The last chosen folder is only kept while the window is open. The suggested profile is
  the first one that does not enlarge the collection's images (in the explorer, the collection's
  detail is read when the panel opens to know its size).
- **The summary** (`ExportSummary.tsx`) comes from `exports.plan`, which writes nothing: elements,
  files, estimated size, image size, state of the destination and each blocking problem in words,
  with the elements concerned.
- **Replacement**: a destination that contains a previous export asks for confirmation; the previous
  export is then renamed `…replaced-<date>-<time>` next to it, never deleted. A destination that
  contains anything else is refused.
- **During the export**: progress is in the activity banner and in the panel, which allows
  cancelling (nothing that looks like a valid export is left behind). The export only reads the
  collection: it runs alongside any other operation, even a generation or an update of the same
  collection; only a second export of the same collection is refused (`busy`). If the collection
  changes during the export, the engine stops it (`source-changed`) and it can simply be restarted.
- **The result** (`ExportResult.tsx`): counts, bytes written, duration, path, previous export moved,
  notes, and "Open folder" (or "Show ZIP file") through `shell.openExport`.
- **The profiles** (Settings, "Export profiles", `ExportProfilesSection.tsx` and `ProfileForm.tsx`):
  the five provided profiles (launcher, herald, archive, web, sprites-64) are read-only and can be
  duplicated; personal profiles can be created, edited, duplicated and deleted (with confirmation),
  and are kept in `settings.json` by the engine. The form checks each field in the user's words
  (`exportLogic.ts`), then the `ExportProfileSchema` of the contract decides.

## Simulated engine and scenarios

`MAS_DEV_PAGE=app npm run dev` opens the window on the simulated engine (`src/renderer/testing/`);
the scenario is chosen with `?scenario=…` (`src/renderer/dev/appMain.ts`):

| Scenario | Content |
|---|---|
| `populated` (default) | Collections of every status, a preview to review, reports, collections with resource packs (simulated packs, `testing/simulatedEnvironments.ts`) and with Fabric or NeoForge mods (simulated mods, `testing/simulatedMods.ts`; the NeoForge one is "Golems 1.21.11") |
| `first-run`, `empty-library`, `library-missing` | First run, empty library, missing folder |
| `generating`, `engine-crash`, `recovery` | A generation being followed, a crashing engine, recovery after an interruption |
| `long-text` | Names, paths and messages as long as the contract allows |
| `large-library` | Current collection of 5,000 elements and a 26.3 preview to review |
| `huge-library` | Current collection of 20,000 elements (pages, search, sorting at large scale) |

The simulated engine's images are synthetic drawings, never a texture or a render of the game.

## The three processes

- **Main**: validates every message of the contract, runs the commands it owns (dialogs, opening a
  folder, title bar theme), relays the others to the engine.
- **Engine**: `@mas/core`; a single game session at a time; the main process restarts it if it dies.
- **Window**: no access to Node, Electron or `@mas/core`; everything goes through `window.mas`. The
  ESLint rule `mas/boundaries` enforces these boundaries.

## Adding...

- **A screen**: a folder under `src/renderer/screens/`, which only uses the components and the tokens
  (`styles/tokens.css`); no hard-coded text (rule `mas/no-literal-ui-text`); its strings in a
  namespace (see below). Its section only appears in the rail (`layout/sections.ts`) once the screen
  is delivered. No frame scrolls: only the page scrolls.
- **A translation namespace**: a file `src/renderer/i18n/locales/en/<namespace>.json`, found with no
  other change (`i18n/resources.ts`). The application is English only (a single `en` locale); strings
  still live in these files, never in the code.
- **An IPC command**: the contract first, in `packages/contracts/src/ipc/commands.ts` (request schema,
  result schema, owner `main` or `engine`), then its execution (main: `src/main/commands/`; engine:
  `src/engine/`), then its use by the window (`src/renderer/ipc/`) and the simulated engine
  (`src/renderer/testing/`). A command that integrates, rejects, cleans the cache, changes folder or
  changes a collection's resource packs or mods requires `confirm: true`, sent after a dialog; creating, renaming, duplicating or generating does
  not ask for it (like the command line).

## Tests

The large suites (Vitest, Playwright end-to-end tests on Electron) were retired (D-137) and are archived in
the private repository `Kyoonit/minecraft-asset-studio` (commit 01b9ab9). A light local suite replaces them
(D-138), run from the repository root with `npm test`:

- `test/unit/` (Vitest, `npm run test:unit`): pure logic of the window, under plain Node.
- `test/layout/` (Playwright, `npm run test:layout`): the development pages (`dev/components.html`,
  `dev/app.html`, simulated engine) served by `vite.layout.config.ts` and driven in the installed Microsoft
  Edge. They check the owner's rules at widths from 280 to 1440 px and at 150 % text: no internal scrolling, no
  word broken across lines, no missing translation, no focus outline. A violation names the screen or component,
  the width, the text size and the selector. Reports go to `test-results/` (ignored by Git); set
  `MAS_LAYOUT_PORT` if port 5237 is taken.

The window is still tried by hand on the build on the fake agent (`electron-vite build --mode e2e`, written to
`out-e2e/`) and with the real game. `npm run check` runs lint and types.

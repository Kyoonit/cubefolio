# Interface: direction and rules

Reference for the screens of the desktop application (built in waves 07 and 08). It sets the art
direction, the structure of the window and the rules that apply to every screen. The functional
mock-ups were produced at the start of wave 07 and validated by the owner before the screens were
developed.

## 1. Direction: "the workbench"

The application is a **workshop tool**, not a dashboard. The reference is media-management or
creative software: dense, calm, precise, where the content (the images) is the star and the interface
steps back.

| We want | We avoid |
|---|---|
| Large, sharp images on a neutral background | Decorative statistics cards |
| Each piece of information in its place, always in the same spot | Panels that all look alike |
| Useful figures, aligned, readable | Gauges and charts with no decision behind them |
| Work states that are always visible | Repeated modal windows |
| Personality through typography, space and motion | Gradients, heavy shadows, frosted glass everywhere |

The identity is the project's own. It reuses **neither** Minecraft's font, **nor** its logo, **nor**
its interface textures (brand usage rules, D-14).

## 2. Window structure

```text
┌──────┬──────────────────────────────────────────────────────────────┐
│      │ Context bar: active collection · version · state              │
│ Nav- ├──────────────────────────────────────────────────────────────┤
│ iga- │                                                    │          │
│ tion │  Workspace                                         │ Inspector │
│ rail │  (the page scrolls, not frames inside the page)    │ (element  │
│      │                                                    │  sheet)   │
│      │                                                    │           │
│      ├──────────────────────────────────────────────────────────────┤
│      │ Activity bar: work in progress, progress, errors              │
└──────┴──────────────────────────────────────────────────────────────┘
```

| Zone | Role | Behaviour |
|---|---|---|
| Navigation rail | The eight sections, icon and label | Full height, fixed. The only zone allowed to scroll on its own. |
| Context bar | Active collection (selector), Minecraft version, synchronisation state | Stuck to the top. Always visible. |
| Workspace | The current screen | **The page** scrolls. |
| Inspector | Detail of the selection | Stuck to the right on a large screen, still while the page scrolls; taller than the window, it scrolls inside itself (D-242); below 1024 px, a compact bar under the context bar and the sheet in the page. |
| Activity bar | Render session, integration, export, update | Stuck to the bottom. Collapsed when nothing is running. A click leads to the screen concerned. |
| Notifications | End of an operation, engine incident, resumption of a journal | Bottom right, above the activity bar; three at most. The page keeps their height free below its content (`--mas-notes-height`, measured by `Frame`): a notification never hides a control that cannot be cleared by scrolling. Successes and information disappear by themselves after 8 s; warnings and errors stay until closed. |

## 3. Sections

| Section | Question it answers | Main content |
|---|---|---|
| Dashboard | "Where does my library stand?" | Active collection, version, counts per type, last generation, synchronisation state, latest Minecraft version, pending updates, recent operations. One main action depending on the state ("Update", "Resume", "Generate"). |
| Collections | "Which libraries do I have, and how are they set up?" | List of collections, creation by a four-step wizard (version, content, render, summary), profile, verification, and each collection's environment (resource packs, conflicts, wave U6A). |
| Explorer | "Show me this image." | Virtualised grid, search, filters, sheet in the inspector, comparison between versions. |
| Versions | "Which Minecraft versions are available and supported?" | Installed and available versions, agent family, space used, cleaning; the asset changes of a version, and the comparator of any two versions (wave U7). |
| Rendering Studio | "What is the game doing right now?" | Client state, current category, done and remaining, throughput, errors, journal, latest renders, full or per-category launch. |
| Updates | "What changes with the new version?" | Update plan, new elements, modifications in side-by-side comparison, removals, accept or reject, integrate. |
| Reports | "What happened?" | History of generations, updates, verifications, exports. |
| Settings | "How is the application set up?" | Library, default rendering, launch, cache, application updates, theme, logs. |

Section names are the tool's proper names. A sentence quotes them as they are: "in Settings", "the
Updates screen", "Explorer stays usable", never "Preferences", "Options", "Reports page" for another
name, "Home" or "Browser" to name a screen.

One term per notion, the same on every page (a test used to check it, retired with D-137):

| Notion | English |
|---|---|
| Element whose image changes | Modified |
| Images waiting for a decision | staging area |
| Image set aside at review | rejected |
| Finding of a verification | anomaly |
| The game | Minecraft: Java Edition |
| `opening` step of an operation | Opening the collection |

As built: the rail (`src/renderer/layout/Rail.tsx`, sections in `sections.ts`) only shows the sections
whose screen is delivered (rule 5 of section 5); the others do not appear, they are not greyed out.

## 4. Style tokens

Defined once (CSS variables `--mas-*` in `apps/desktop/src/renderer/styles/tokens.css`), used
everywhere, by the component classes (`components.css`, `layout.css`) as well as by Tailwind. The
values below are those adopted after the mock-ups (adopted provisionally: D-75). Three default
choices from those mock-ups await the owner: the priority order of the Dashboard's main action, the
absence of an inspector on Settings, and the labels of the collection kinds (Current, Historical,
Snapshot, Custom).

| Role | Dark mode | Light mode |
|---|---|---|
| Application background | `#0f1115` | `#f6f6f4` |
| Surface | `#171a20` | `#ffffff` |
| Raised surface | `#1f232b` | `#fbfbfa` |
| Line | `#2a2f39` | `#e4e4e0` |
| Text | `#eceef2` | `#16181d` |
| Secondary text | `#9aa1ad` | `#5b616c` |
| Accent | `#34c27a` | `#15803d` |
| New | `#4c9aff` | `#1d5fd1` |
| Modified | `#f0b429` | `#a16207` |
| Removed / error | `#f2706a` | `#b42318` |

- **Typography**: an interface font (Inter, embedded) and a monospaced font for identifiers and
  journals (JetBrains Mono, embedded). No font loaded from the Internet: the `woff2` files (Latin
  subset, weights 400, 500 and 600 for Inter, 400 and 500 for JetBrains Mono) come from
  `@fontsource`, served with the window (`styles/fonts.ts`); their licences (SIL OFL 1.1) are in
  `apps/desktop/resources/licenses/`, with that of lucide (ISC). Sizes in `rem` from 0.75 to 1.5 rem,
  so that 150% text enlarges the whole layout; no text goes below 0.75 rem. Tabular figures in
  counters and tables.
- **Spacing scale**: 4, 8, 12, 16, 24, 32, 48 px. **Radii**: 4 px (controls), 8 px (surfaces).
  Optical adjustments of less than 4 px (spacing, radii) remain allowed outside these scales.
- **Thumbnails**: a new thumbnail frame takes a defined size, capped at 100%, rather than
  `min(100%, …)` with `aspect-ratio`, which cost up to 450 MiB in the sheet (D-126). The old form
  stays in `.mas-thumb__frame`, unmeasured.
- **Images**: discreet transparency checkerboard, adapted to the theme; `image-rendering: pixelated`
  below the source size, smoothed above it; never an image stretched out of proportion.
- **Icons**: a single family (lucide), 1.5 px stroke, through the `Icon` component.
- **Motion**: 120 to 200 ms, ease-out; presence and position transitions. Colour feedback on hover and
  press (background, border, text) is also allowed, 200 ms at most. All motion is turned off under
  `prefers-reduced-motion: reduce`, scrolling included, and the same way when **Reduce animations**
  is on in Settings (`<html data-reduce-motion="true">`, D-156): every rule written for the media
  query is written for that attribute too.
- **State colours**: new, modified, removed always have the same colour **and** a label or an icon
  (never colour alone).

Other tokens built: faint text (`--mas-text-faint`), hover, press and selection states, backdrop
background, checkerboard (two tints), overlay shadow, motion durations (120, 160, 200 ms), control
heights (2 rem, 1.625 rem), rail width (6 rem) and inspector width (20 rem), title bar height (36 px,
fallback value of `env(titlebar-area-height)`). The theme is chosen by the `data-theme` attribute of
`<html>` (`dark`, `light`, `system` or absent: follows Windows; dark is the base).

**Components built** (`apps/desktop/src/renderer/components/`, all shown by the development page
`dev/components.html`, opened with `MAS_DEV_PAGE=components` under `npm run dev`): `Button` (primary,
secondary, discreet, danger, icon), `TextField`, `Select`, `Checkbox`, `Switch`, `Field`,
`StatusBadge`, `ProgressBar`, `Spinner`, `Skeleton`, `Notification`, `ConfirmDialog`, `EmptyState`,
`ErrorState`, `ScreenHeader`, `PropertyList`, `DataList`, `WizardSteps`, `CheckerImage` (image on a
checkerboard), `Icon`, `VisuallyHidden`, `StartupScreen`. Window pieces (`layout/`): `TitleBar`,
`Rail`, `ContextBar`, `Inspector`, `ActivityBand`, assembled by `Frame` (container queries: the
inspector moves below the content under about 1024 px of window width).

## 5. Rules that apply to every screen

These rules come from the owner's permanent instructions. They are not up for discussion.

1. **No focus outline, ever**, neither on click nor on keyboard, in dark or in light:
   `:focus, :focus-visible { outline: none; }` and
   `html { -webkit-tap-highlight-color: transparent; }`. No other focus indicator in its place (no
   ring, shadow or border). This is a deliberate departure from accessibility guidelines, which
   recommend a "visible focus": the owner's decision, flagged here once,
   then not raised again. As built: `styles/base.css`.
2. **No internal scrolling.** No frame scrolls inside the page, neither table, nor list, nor tabs,
   nor journal, at every width and at 150% text size. In order: reduce (margins, font, field width),
   split into several lines, stack (table turned into cards, container queries). Two exceptions:
   the navigation rail, and the inspector beside the content when it is taller than the window: it
   stays still while the page scrolls and scrolls inside itself, vertically only (D-242, the owner's
   decision of 6 December 2026). Direct consequences:
   - the explorer grid is virtualised on the **window's** scrolling;
   - a journal shows its last lines and opens the full journal in a dedicated page;
   - a long table is paginated or stacked;
   - under a window height of 40 rem, the activity bar folds to its first operation and says how many
     others are running (UI-16).
3. **No word broken across lines**, on screen as in print: a word never splits over two lines,
   especially in tables. No `overflow-wrap: anywhere`, `word-break: break-all` or `hyphens: auto`
   on text made of words (only on raw URLs and code); in table cells
   `overflow-wrap: break-word; hyphens: manual`. Paths and identifiers break only at their
   separators. A table that does not fit is widened, then turned into cards.
4. **Automatic checks** (`npm run test:layout`, D-138, on the simulated engine): each component in
   containers 280 to 900 px wide, every screen at 375, 768, 1024, 1280 and 1440 px, at 100 and 150 %
   text; they fail on a scrolling box other than the page and the rail, a word broken across lines, a
   missing translation key, or a focus outline. 960 and 1920 px are not swept: 960 px is bracketed by
   768 and 1024 px, and 1920 px only widens (UI-14).
5. **No decorative button.** A visible control does something. A function not yet delivered does not
   appear.
6. **Confirmation for every important operation**: generate or regenerate a collection (Generate,
   Generate again), integrate an update, install an application update and restart, empty a cache,
   change the library folder, change a collection's resource packs or mods. The confirmation says what is going to happen and what will not be
   touched; the first launch of a mod also says that it runs its own code with the user's rights.
7. **Useful errors**: what happened, what was not changed, what can be done, and access to the
   technical detail. Never "An error occurred".
8. **Complete states**: every screen has its empty, loading, error and work-in-progress states,
   designed and tested.
9. **No hard-coded string**: everything goes through the translation files (a single language, `en`,
   D-134); a check verifies it.

## 6. Key screens: particular requirements

These screens are delivered (waves 07 and 08). Every screen of a long operation shows its empty,
loading, error and work-in-progress states (rule 8 of section 5). Routes carry a preset (D-86): a
Dashboard counter opens the screen already filtered.

### Explorer

As delivered (`renderer/screens/explorer/`):

- Grid virtualised on the **window's** scrolling (`VirtualGrid`): only the visible cells exist. Each
  cell asks the engine for its 128 px thumbnail (`thumbnails.ensure`, D-82) then loads it through
  `mas-asset://thumbnail/…`; never the full-resolution image. A queue (`thumbnailQueue.ts`) limits the
  number of simultaneous requests. Three thumbnail sizes (`SegmentedControl`).
- Instant search (120 ms after the last keystroke), done by the engine on an in-memory index (D-83):
  name in English, identifier, case- and accent-insensitive, one simple typo tolerated. When a word is
  corrected, the screen says so.
- Combinable filters, with the number of elements for each value: type, category, render, creative
  tab, version added, new or modified at the latest update, status, entity group, with or without
  variants, date added. Values of the same filter are ORed, filters between them are ANDed. Each
  filter in force is a removable chip (`FilterChips`); a button removes them all. Sort: game order,
  name, identifier.
- Wave U7 (D-240) adds, after these, Namespace, Source (the game, resource pack, mod, drawn by code),
  Pack, Mod and Rendered with (`PROVENANCE_FILTERS`, `explorerLogic.ts`). Each is offered only when it
  can narrow: two values or more, or one value not every element has, or a value already chosen
  (`provenanceFilterOffered`), so a collection of the game alone shows no Namespace, Pack or Mod
  filter. Pack and Mod values and their chips show names (`ExplorerSearch.sources` and `.mods`), never
  a SHA-256 alone; a mod the answer does not name shows "Mod" and the start of its SHA-256.
- An element's variants are folded under it; a switch unfolds them.
- The **entity gallery** (F-515) is the same grid, opened on entities and their variants.
- Sheet in the inspector (`AssetSheet`, F-505): image on a checkerboard at real size, what the index
  knows about the element (identifiers, variant, category, tabs, stack size, dimensions, versions,
  historical data, fingerprints), earlier images, variants. Real actions: copy the identifier or the
  key, open the file, open the folder, regenerate (confirmed, refused with the reason on a frozen
  collection), compare with a variant, "see in the other versions" (F-306: the screen says when the
  element does not exist in a version).
- The sheet has two parts (D-140). Its **preview** (name, image, badges, copy the identifier or the
  key, open the file or its folder) comes first; its image takes what the window leaves. Its
  **details** follow under the preview. Beside the grid the whole sheet stays still under the context
  bar while the page scrolls; when it is taller than the window it scrolls inside itself (D-242,
  replacing the pinned preview with the details in the page flow, which slid under the preview). A
  new selection shows at once (name and thumbnail from the grid).
- The control row above the grid: Collection, Search and Entity gallery on one line, labels above,
  controls aligned top and bottom, the search hint and the "did you mean" under the whole row. On a
  narrow page the row wraps (collection and gallery, then the search), then stacks.
- When the inspector moves below the content (workspace under 64 em: narrow window or enlarged text),
  a compact bar pinned under the context bar shows the selected element (thumbnail, name, "Go to the
  sheet"). The sheet does not go after the whole grid: it is shown in the page, just above the grid,
  as soon as an element is opened (double click, `Enter`, "Go to the sheet"); a simple click selects
  without moving the page. "Back to the element in the grid" and closing the sheet bring the opened element
  back on screen, with the keyboard on it. The jump to the sheet is immediate under reduced motion
  (`prefers-reduced-motion` or **Reduce animations**).
- The details' **Provenance** section (wave U7, D-237), after Versions (`provenanceRows`): namespace,
  source (name and kind, or "Drawn by code"), mod (name and id, the game's namespace, or no owner),
  overriding pack when there is one, class (the label and description of D-226, as on the Environment
  screen), reason when known (`BreakableProse`: a path breaks only at its separators) and date of the
  image. The pinned preview is unchanged. The 64-digit hashes of the Fingerprints section are shown as
  code (`mas-explorer-hash`), so they never break a word in a cell (the sweep of the wave found them
  broken at 1024 and 1440 px).
- By keyboard: arrows, `Page Up`/`Page Down`, `Home`/`End` and `Enter` in the grid (section 8).

### Comparison (Updates and Explorer)

A single component, `ImageComparator`, serves the explorer's comparison page, the review of an update
and the historical timeline:

- Four modes: side by side, overlay with a slider, blink (250, 500 or 1,000 ms), colourised
  difference (computed in the window, `imageDiff`). Zoom and pan shared between the two images
  (`useZoomPan`, `ZoomControls`).
- Metadata of both images and the reason for the change when it is known.
- Keys `1` to `4`, `+`, `-` and `0` are listened to by the component itself, only when the screen that
  carries it asks for it (`shortcuts` prop).
- The comparator reads the pixels in a canvas: the image protocol is declared `corsEnabled` for the
  window's pages only (D-84).

### Environment of a collection (wave U6A)

Two routes of the Collections section (`renderer/screens/environment/`, D-210 to D-218):
`environment`, opened by the **Environment** button of a collection's page, and `environment-asset`,
the sources of one element.

- **Layout.** A page in sections, in this order: Game version (pack format and the version's
  limit), Resource packs, Mods (wave U6B, below), Rendering (render, sizes, game instance and its
  size), Conflicts, then Classes of the elements and Diagnostics (wave U6B). Lock banners come
  first: frozen (open the collection, duplicate it), staged (open Updates), busy; then "changed since
  render" when the integrated images were drawn with another list of packs or mods.
- **Priority list** (`PackList`): an ordered list, top first, the first wins. Each pack is a card:
  position, name, move up, move down and remove as icon buttons with a label naming the pack, the
  verdict badge and its reason (`PackVerdict`), the toggle "Load it even on a version that says it
  was made for another" on every pack the version can load (`acceptOption`: unticked when added,
  required for a `partial` pack, "ahead" for a compatible one, with a hint for each case and an
  accessible name that names the pack), and `<details>`
  (description, formats declared, overlays, filter, origin, date, size, files, SHA-256). Moves are
  buttons, the same for keyboard and pointer, no drag and drop; after a move the focus stays on the
  moved pack's button (the other one when it reached an end), and an `aria-live` region announces
  the new position. The list is a draft until **Save the list…**; **Undo the changes** drops it.
- **Packs kept** (`KeptPacks`): each kept pack with **Add to the list** (added at the top) or the
  reason it cannot be added (locked, texture packs, one pack in 1.6.x, list full, incompatible).
- **Import** (`PackImport`): **Import a ZIP** and **Import a folder** open the system picker
  (`dialog.choosePack`, purposes `pack-zip` and `pack-folder`), then a tracked operation
  `pack-import` (stage `importing`, progress in bytes, also in the activity bar); the result is a
  banner, kept or kept already, with **Add it to the list**; a refusal shows the engine's code
  translated (`errors.json`), else its message, and what was not touched.
- **Confirmation** (rule 6, I-6): `ConfirmDialog` lists the packs added (with their position),
  removed (still kept), moved, accepted and no longer accepted (needed, or ahead), the files written
  (`collection.json` and a history line), what the next render does (the first generation renders
  with these packs; new packs or a new order render every element again; acceptances alone render
  nothing again), and what is not touched (the images, the packs kept, the user's own Minecraft).
  The saved banner follows the same rule (`savedLine`). `environment.set` is sent only from it, with
  `confirm: true`; a refusal is shown with the engine's error.
- **Conflict view** (`ConflictsSection`): the sources of the integrated images in a `DataList` (wins,
  files, images changed), then the elements a pack changes in another (element, winner, held by),
  twenty per page
  (`Pagination`), filtered by source (`Select`), each opening `environment-asset`. A limits banner
  states what the view cannot show (OptiFine-only features; no known winner for elements drawn by
  code).
- **Sources of an element** (`AssetSourcesScreen`): the final image, base, overridden by and winner
  ("Not known" with the reason), the files with the sources holding each, top first ("(wins)" on the
  first), and the vanilla image beside the packed one in `ImageComparator` with the count of pixels
  that differ, or the offer to create a collection of the same version without packs.
- **Text rules.** Rows wrap, then stack (`environment.css`); names use `overflow-wrap: break-word;
  hyphens: manual`; paths and keys break at their separators (`BreakableText`); only the SHA-256,
  shown as code, may wrap anywhere.
- **Checks.** `apps/desktop/test/layout/environment.spec.ts` sweeps every state (environment, details
  open, list changed, confirmation, saved, a pack accepted ahead with its confirmation and saved
  banner, pack imported, import refused, conflicts and their second
  page, one element with its vanilla image, 1.6.4, 1.5.2, frozen, staged, version format unknown) at
  the five screen widths and 100 and 150 % text, plus the focus test; the components page sweeps the
  `EnvironmentSpecimen` from 280 to 900 px. The simulated engine serves the screen
  (`testing/simulatedEnvironments.ts`; its pack formats of the 26.x versions are invented).

### Mods of a collection (waves U6B and U6C)

The Mods section of the `environment` route (D-219 to D-227), with the same rules as the packs; what
differs:

- **Support first.** The section opens with the loader (the Fabric Loader of the capture agent), the
  Java of the version and the agent family. A version that takes no mod (an Ornithe family, or no
  agent) shows why and offers nothing else: no list, no import, no disabled button (rule 5).
- **A set, not a priority list.** Fabric Loader orders the mods: the list is sorted by mod id, with
  no move buttons and no position. Each mod is a card: name, version, mod id, file, nested jars
  (mods and libraries counted apart), Java needed, namespaces, elements of the last generation, a
  badge (Accepted, Never launched, No longer kept) with its reason, a remove button whose label names
  the mod, and `<details>` (description, side, the five kinds of dependencies, provides, entry
  points, mixin configurations, imported, size, files, SHA-256, accepted). **Mods kept** offers
  **Add to the list** or the reason it cannot (locked, version takes no mod, list full).
- **Import.** **Import mods (.jar)** opens the system picker (`dialog.chooseMods`, several files),
  and the section takes `.jar` files dropped on it (`pathForFile`; a file that is not a `.jar` or has
  no path on this computer is named in a banner, beyond 64 the rest is left out and counted). One
  tracked operation `mod-import` (stage `importing`, progress per file, in the activity bar); the
  result lists each mod kept and each jar refused with its translated code. The note under the
  button says that nothing is downloaded and nothing runs before it is accepted. Drag and drop is an
  extra path only: the picker does the same with the keyboard.
- **Checks before a launch.** A table of the checks of the list as it stands (the saved one, or the
  draft once changed, `environment.modChecks`): level, mod, file, expected, found, effect on the
  images, solution; counts of errors, warnings and notes above it, and one sentence when nothing is
  found. Levels are told by their word, never by colour alone.
- **Save and accept.** **Save the mods…** (or **Review and accept…** when only acceptance is
  missing) opens one `ConfirmDialog` for the environment, packs and mods together: mods added,
  removed (still kept), accepted from the next launch, the count of errors the checks find, the files
  written and what is not touched (the images, the packs and mods kept, the user's own Minecraft).
  When a mod was never launched, the dialog shows the warning before the first launch (its own code,
  the user's rights, not a sandbox, sources you trust) and its button reads **Accept and save**
  (D-225). `environment.set` is sent only from it, with `confirm: true`.
- **Classes of the elements** (`ElementClasses`, `environment.elements`): a count per class, then
  the elements (`ElementItems`) filtered by namespace and class, twenty at a time with **Show more**,
  each with its class, mod, reason and the file's winner. The namespace filter offers only the
  namespaces that have elements (each candidate is probed with `limit: 1`, again on
  `library.changed`). Reasons hold long texture paths: `BreakableProse` keeps prose words whole and
  lets a token holding `/`, `\` or an id separator break after its separators (`<wbr>`), never inside a
  word, without `overflow-wrap: anywhere` or hyphenation (the real trial had found the page
  overflowing at 375 px, R-3).
- **Diagnostics** (`DiagnosticsSection`, `environment.diagnostics`): **Copy diagnostics** writes the
  text to the clipboard and says so; **Open logs** opens the instance's `logs/` (`environment-logs`),
  and is disabled, with the reason, before the first launch.
- **Mod names are untrusted text.** Each name is isolated (first strong isolate … pop directional
  isolate, the text form of `<bdi>`) in the confirmation lines, the warning's title, the checks, the
  import result, the winner and the profile lines, and in `<bdi>` in the cards, so that a
  right-to-left override in a name cannot reorder the sentence around it.
- **Elsewhere.** The collection's page shows a "Fabric mods" profile line, and the confirmations of
  Generate (collection page, Dashboard, Studio) and of an update preview name the packs and the mods,
  saying that the mods run their own code (`collections/profileText.ts`,
  `launchEnvironmentLines`). A save that changes mods says "The first generation starts the game with these
  packs and mods", not "with these packs".
- **Checks.** `environment.spec.ts`, test "mods", sweeps at the five widths and 100 and 150 % text:
  no support, empty, list, checks at the three levels, the first-launch warning, save, an import with
  refusals, a drop of a jar and a `.txt`, the elements with **Show more**, the filters and a
  `registered` reason with long paths, and the diagnostics. The components page sweeps
  `dev/ModsSpecimen.tsx` (specimen `mods`, with the long paths) from 280 to 900 px. The components:
  `ModsSection`, `ModList` (and `KeptMods`), `ModImport`, `ModChecks` (and `FirstLaunchWarning`),
  `ElementClasses`, `DiagnosticsSection`; pure logic in `modsLogic.ts` and `environmentLogic.ts`.
  The simulated engine's mods are synthetic (`testing/simulatedMods.ts`): its checks are a subset of
  Fabric Loader's predicates, and it reads no real jar.

**NeoForge mods (wave U6C, D-228 to D-234).** The same section serves both loaders, one per
collection; what it adds:

- **Loaders, then the collection's.** The support block lists every loader the version takes
  (`ModSupport.loaders`: Fabric Loader or NeoForge, each with its version and capture agent family,
  `ModSupportList`), then the loader of the collection's mods (`modLoader`), or, for an empty list,
  that the first mod added decides. A version that takes no mod keeps the U6B text (rule 5). The Game
  version part gains a **Starts with** row (`launchLine`): the game alone, Fabric Loader, or NeoForge,
  with its version; a list whose loader the version does not take says that the next generation is
  refused.
- **A badge per mod** (`data-mod-loader`: Fabric, NeoForge); the mod id and version come from
  `modIdOf` and `modVersionOf`. The `<details>` of a NeoForge mod give its language loader and range,
  license, the `[[mods]]` entries, each dependency (type, range, side, ordering, in words), the
  Jar-in-Jar mods and libraries, mixins and access transformers.
- **One loader per list.** A kept mod of the other loader carries a note (`data-kept-mod-note`) and
  is not added by an import; added from **Mods kept**, it is the error `wrong-loader` and the list
  cannot be saved (`severalLoaders`, `modsLogic.ts`), nor a list whose loader the version does not
  take (`loaderNotOffered`). Import refusals have their sentences: Forge (`loader-not-supported`),
  `several-loaders`.
- **Checks.** Sentences for `wrong-loader`, `incompatible`, `discouraged`, `dependency-cycle`,
  `loader-version` (NeoForge, or the language loader) and `duplicate-mod` for NeoForge
  (`mods.check.<code>.<variant>`). The confirmation adds a line naming the loader the game starts
  with when it starts or changes; the D-225 warning is the same for both loaders; the collection's
  profile lines and Generate confirmations say Fabric or NeoForge (`profileText.ts`).
- **Checks of the layout.** `environment.spec.ts`, test "environment: NeoForge mods", at the five
  widths and 100 and 150 % text: the NeoForge collection "Golems 1.21.11" of the simulated engine
  (both loaders offered), its details and dependencies, a Fabric mod added (`wrong-loader`), and the
  NeoForge checks at each level; the "mods" test adds a NeoForge jar kept but not added to a Fabric
  list and the Forge and two-loader refusals. `dev/ModsSpecimen.tsx` shows the NeoForge support,
  list, checks and notes in the 280 to 900 px sweep. The simulated engine offers NeoForge per D-228
  and checks Maven ranges itself (`testing/simulatedMods.ts`); it has no 1.21.1, so the demonstration
  is on 1.21.11.

### History of an element

A page of its own (`ElementHistoryScreen`, F-514): the element's image in each collection of the
library, in version order, with its absences (a collection where it does not exist is stated, not
hidden). An element with several renders (icon, block view, angles) has a timeline per render, chosen
above. Choosing two points opens their comparison.

### Updates and update review

- The overview lists each collection with its gap to the latest stable version and the state of its
  plan: no plan, preview running, plan waiting, last integration.
- Launching a preview, integrating, rejecting the plan: tracked operations, with confirmation before
  the integration (rule 5). `LIBRARY/` is never changed by the review.
- **The review** (`UpdateReviewScreen`, F-405, F-508) is a page: new and modified elements one by one.
  A modified element opens in the comparator (collection image against new image, with the reason), a
  new element in the viewer (`ImageViewer`). Accept, reject, skip, go back, by keyboard or mouse.
  Grouped actions are confirmed.
- Decisions go through the engine (`updates.decide`). The window shows them immediately and sends
  them in order, one request at a time; a refused decision is removed and its message shown. Every
  action, single or grouped, can be undone (`decisionsStore`).
- The end of the review leads to the integration. A regeneration is refused while a plan waits.
- Decide by difference (D-249): the modified elements are ordered by their share of differing pixels
  (`SegmentedControl` **Plan order / Least different first / Most different first**, in the plan's
  list of Updates and in the review bar, `orderByDifference`; without a measure, last). The review's
  card **Decide by difference** takes a threshold among presets, says how many pending modified
  elements are within it and offers to accept or reject them, confirmed like the grouped decisions
  (`differenceSummary`, `differenceActions`); the filter **Over X %** walks the others. Only pending
  elements with a measure are decided (`decideWithin`), as keys through `updates.decide`.
- The shared render cache (wave U7, D-235): an entry whose staged image came from the cache carries
  the badge "From the render cache" (`isCachedEntry`); one line says how many images were taken from
  the cache and how many the game rendered again to check them (`cacheUseLine`), and a warning banner
  "The shared render cache was not used" replaces it when a check found other bytes (nothing taken,
  every image rendered, the context never used again). Both read the plan on disk
  (`planCacheUse`: `UpdateShow.plan.cache` of update-plan.json 1.1 and the entries' `cached`), so they
  show whoever ran the preview (this window, the window before a restart, `mas update preview`), the
  badges included: images checked = the `checkKeys`, images that came out different = the
  `mismatches`. Images taken: exact when this window's own operation staged this very plan (its start
  ≤ the plan's `createdAt` ≤ its end); otherwise the entries marked `cached`, said "At least N images
  …" when the plan has unchanged elements (a served image identical to the library is unchanged and
  not listed), exact otherwise. The window's operation alone is used only in the moment after a
  preview ends and before its plan is read again. A plan without `cache` shows no line.

### Rendering Studio

- The client state in plain words: stopped, starting, studio ready, rendering, stopping, error; its
  version, its agent, the graphics processor and the capabilities announced at the handshake.
- Progress per render type and per category, planned, done and remaining, throughput, estimated
  remaining time, the four stages of the run (render, check, integrate, export) and the source;
  errors grouped by cause, with a retry.
- The live render feed (D-157): at most 24 tiles in a grid that wraps, never a strip that scrolls.
  A tile enters only when the engine reports a new answer (`seq`); the tiles of one snapshot enter
  oldest first, spaced by the measured rate, with a 200 ms fade and scale (opacity and transform
  only). Nothing moves while the client is not rendering, nor under reduced motion (system or
  setting). Each tile names its source: "Vanilla", or "Resource packs over the game" for a
  collection with packs (`resource-packs`, wave U6A; the simulated studio only shows `vanilla`).
- Start a render, stop the session cleanly, resume an interrupted session.
- The last lines of the journal are on the screen; the full journal has its own page
  (`StudioLogScreen`), because a journal that scrolls in a frame is forbidden (rule 2). Only
  `session.log` is read.
- The rest of the window stays usable during the render (F-511). The state comes from the engine's
  observer (D-85): it lives in memory, so after an engine restart the screen starts again from zero.

### Versions

- Versions grouped by series (`SeriesSection`: name, versions listed, newest date, how many are
  compared, "continued" or "continues" across pages) and dated, filtered by kind (all, stable,
  snapshots) and by availability (all, supported, in the cache). The saved switch "Show the snapshots
  by default" chooses the first kind (all, else stable); a kind chosen on the screen is not saved.
- Each version (`VersionCard`) carries its support status and reason (`SupportStatus`, D-158: partial
  names the renders proven, an agent error shows the engine's message whole), its presence in the data
  folder, the space it takes and the collections that use it. Install is offered only to a supported
  or partial version that is not complete in the cache. The latest stable is set apart, with the gap
  of each current collection.
- The last comparison of its assets (`VersionChanges`, D-159): the verdict badge, what it was compared
  with and when, the files that can change an image and their groups, the other files, and the
  signals of adaptation, said to be signals only. A version never compared offers **Check changes**;
  a version the last check could not compare says why.
- A check (one version, or **Check the series**: its releases and snapshots, 100 at most) is confirmed
  first. The confirmation names what is compared with what (the version, or the series and its oldest
  version with what it is compared with), what is downloaded from Mojang (the versions involved not in
  the data folder yet, about 40 MB each, with the total) and what is not touched (collections and
  images, nothing installed, started or rendered, the user's own Minecraft).
- The check panel (`ScanPanel`): what was asked, then a progress bar with **Cancel the check** (the
  results already made are kept), then what was compared and downloaded, the results by verdict, the
  versions that could not be compared with the engine's reason, and **Put away**.
- A check or an install that cannot start says why before the click: no attestation of ownership (a
  banner leads to Settings), a cache cleaning running, a check already running, or an operation using
  the version or the one it is compared with.
- Verify, remove from the cache. The catalogue holds several hundred versions: they are shown twenty
  per page (`Pagination`), never in a scrolling frame.
- Cache cleaning and operations that read the version store (a check included) never run at the same
  time; the second is refused with the reason (D-87).

### Compare two versions (wave U7)

A page of its own (`CompareVersionsScreen`, route `versions-compare`, D-236), opened by **Compare two
versions** in the Versions header:

- Two selects, Older version and Newer version (by default the latest release and the one before),
  **Swap**, a note when the older one came out after the newer one, and what would be downloaded
  (about 40 MB per version not in the data folder) or that nothing is.
- What blocks the start is said before the click (rule as for a check): the same version twice, no
  attestation of ownership (a banner leads to Settings), a cache cleaning, a check or a comparison
  running, an operation using one of the versions.
- A confirmation names what is compared, what is downloaded, that nothing is kept and what is not
  touched. The operation `versions.compare` is followed like a check: progress, **Cancel the
  comparison**, cancelled and failed states with the engine's reason.
- The result: the summary of the asset change (`ChangeSummary`, shared with `VersionChanges`), tiles
  (files that differ, images among them, dimensions changed, transparency changed), the count of
  images unreadable on one side, filters (change kind as a segmented control, "Only dimension
  changes", "Only transparency changes", reset), then the files in a `DataList` (table, cards when
  narrow): path with its problem line, change badge, dimensions before → after and transparency before
  → after, each with a "Changed" badge. Fifty files a page (`Pagination`), never a scrolling frame.
  **Put away** clears it; nothing of it is kept.
- Its blocks are swept from 280 to 900 px in the application (`versions.spec.ts`, "comparator
  blocks"); the components page has no specimen of it.

### Settings › Cache

- One row per part of the data folder with its size and a checkbox; **Clean the selection** asks for
  a confirmation that lists what goes.
- The part **Shared render cache** (wave U7, D-235) says in one line that it is shared across
  collections and that cleaning it never touches a library, and lists its facts: rendering contexts,
  contexts refused after a check, entries, images (its size is on the part's line). A note explains a
  refused context when there is one. While an operation renders with it (`renders.locked`) its
  checkbox is disabled with the reason (a box already ticked stays enabled so it can be unticked,
  and a read that finds it locked drops it from the selection), and a selection that holds it cannot
  be cleaned. Its confirmation says its images are rendered by the game again when a collection needs
  them; "downloaded again" is said only of the downloadable parts.

### A collection's history

Under a generation, preview or regeneration line, the history lists "Environment changes since the
previous generation:", each environment line with its date and its usual summary
(`historyText.environmentChangesFor`, `.mas-history-changes`; wave U7, D-239).

### Deleting a collection (D-243)

- **The action.** "Delete the collection" is the last button of the header of a collection's page, a
  `danger` button with the `Trash2` icon (`screens/collections/DeleteCollection.tsx`), shown for every
  collection, a frozen one included, and on the page of a collection that cannot be read. Disabled,
  with its reason in the list under the header, while an operation or an export holds the
  collection, a cut transaction is not settled, or a folder rename of the library is not settled.
- **The dialog.** The shared `ConfirmDialog`, tone `danger`: the title names the collection; "Will
  change" gives the folder (its full path) sent to the Windows Recycle Bin, its number of images,
  that a historical collection's record goes with it (or that a frozen one may be deleted), that it
  leaves the list and that its kept outputs are no longer refreshed; "Will not change" says that the
  exports already written stay, the other collections, versions and render cache, and that a folder
  restored from the Recycle Bin is not listed again (`deleteLogic.deletionLines`). **Cancel** comes
  first and has the focus; the confirm button says **Delete**. While the engine works, neither
  button, Escape nor the backdrop closes it.
- **After.** Success: a `success` notice ("<name> deleted", the Recycle Bin named, **Open** the
  collections) and back to the list. Refusal: an inline `ErrorState` under the header, "The
  collection was not deleted" with "Nothing was changed"; `delete-incomplete` says instead that the
  collection is partly deleted and what to do.
- **Proof.** `test/layout/collectionDelete.spec.ts`: the dialog, the list after deletion and the
  refusal at 375 to 1440 px, text 100 % and 150 %, without internal scroll, broken word or missing key.

### Reports and report

- The list of reports (generation, update, verification), newest to oldest, filtered by collection,
  type, date and result, fifty per page.
- A report opens in the window (`ReportScreen`): summary, counts, alerts, element lists, failures,
  control sample, anomalies of a verification with their suggestion, categories changed by hand. Its
  standalone HTML page opens in the browser.
- The verification of a library is started from the screen (`LibraryVerifyPanel`).

### Dashboard

- One main action, chosen according to the state.
- No figure without a link: every counter and every indicator leads to the screen it counts, already
  filtered (`dashboardLinks.ts`); a counter at zero leads nowhere.
- Pending updates (F-516): a newer stable version, images in a staging area. Detection changes
  nothing.
- The latest Minecraft versions, with whether they can be rendered or not.

## 7. Window and system

- Minimum size 960 × 600; position and size are remembered.
- Title bar integrated with the theme.
- A single instance of the application; a second launch brings the window back.
- Closing the window during a generation asks for confirmation and offers to let it finish.
- `shell.openFolder` only opens the library, the logs and the data folder: it does not open a game
  session's folder. The studio journal opens the data folder and shows the session's path.

## 8. Keyboard shortcuts

Decision D-88 (provisional, awaiting the owner). The single list is
`renderer/shell/shortcutList.ts`; the help it feeds (`?` key, or the shell's button,
`ShortcutsDialog`) therefore never says anything other than what the keys do. Global keys are
listened to once by the shell (`globalShortcuts.ts`); those of a screen are listened to by the
screen, and a test checks that the shell never takes a screen key.

| Group | Key | Effect |
|---|---|---|
| Everywhere | `Ctrl+K` or `/` | Puts the cursor in the screen's search; with no search, opens Explorer and places it there |
| Everywhere | `Alt+1` to `Alt+8` | Opens the sections in the rail's order (on an AZERTY keyboard, the digit-row keys also work, without Shift) |
| Everywhere | `?` | Opens the shortcuts help |
| Everywhere | `Esc` | Closes the help |
| Explorer | Arrows | Move the selection in the grid |
| Explorer | `Page Up`, `Page Down` | Go up and down one page |
| Explorer | `Home`, `End` | First and last element |
| Explorer | `Enter` | Opens the sheet |
| Review | `A`, `R`, `S` | Accept, reject, skip the element |
| Review | `←`, `→` | Previous, next element |
| Review | `U`, `Ctrl+Z` | Undo the last action |
| Comparator | `1` to `4` | Side by side, overlay, blink, difference (on an AZERTY keyboard, `&`, `é`, `"`, `'` also work, without Shift) |
| Comparator | `+`, `-`, `0` | Zoom in, zoom out, refit (`à` also works as `0` on an AZERTY keyboard) |

The help lays the shortcuts out in columns, so the whole list fits a 1024 × 640 window at 100 % text.

**Dialogs** (D-141). Every modal dialog goes through `useModalDialog`: the page behind is locked
(`components/scrollLock.ts`, nested dialogs counted, no jump of the scrollbar), `Esc` and a click
on the backdrop close it (a drag that starts inside the box does not), and the focus goes back to
what opened it. The box is `.mas-dialog__panel` in a full-window layer that scrolls only when the
box is taller than the window: the dialog then replaces the page, it is not a frame inside it.

A key typed in an input field stays with the field (`useShortcuts`), and global keys do nothing while
a screen's dialog box is open. On a slider, a radio button or a tab, the review's arrows stay with the
control (the comparator's overlay slider). No focus outline is added to show the target of a shortcut
(rule 1 of section 5).

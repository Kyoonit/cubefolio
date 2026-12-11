# Changelog

All notable changes to Cubefolio are recorded in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The section of a version is used as the
release notes of its GitHub release.

Versions before 1.0.0-beta.1 were internal development milestones; their history is kept in the
project's archived private repository.

## [Unreleased]

## [1.0.0-beta.6] — Agents between versions, expected failures, decide by difference

Sixth public beta, three new features. Updating from 1.0.0-beta.5: the application offers this
update by itself on the beta channel (**Settings → Updates**); your settings, data and library are
kept. From this version on, the capture agents of a Minecraft version released later can arrive
without a new version of the application.

### Added

- New capture agents can arrive without a new version of the application. The check for updates
  also looks for agents published for your version; **Settings → Updates** shows the agents in use
  and how many Minecraft versions they render, and offers newer ones with the versions they add.
  They are installed only after you confirm, checked (signature of the publisher, fingerprint of
  every file), and the engine restarts on them when nothing runs.
- The Versions screen says that a version not supported yet for lack of an agent can be supported
  this way, and links to **Settings → Updates**.
- For maintainers: `npm run release:agents -- <version>` publishes such a pack on the release of
  that version, and `npm run release:test-feed` serves a test pack with faults.
- Decide by difference: in **Updates** and in the review, the modified elements of a preview can be
  ordered by the share of their pixels that differ (**Least different first**, **Most different
  first**), and the review opens in the order of the list.
- The review offers **Decide by difference**: pick a threshold (0.5, 1, 2 or 5 % of the pixels), see
  how many pending modified elements differ by at most that share, and accept or reject them at once.
  Decisions already taken and elements whose size changed are left alone; the decision is confirmed
  first and can be undone.
- The review's filter **Over X %**, and **Review only these N**, walk only the modified elements
  that differ by more than the threshold, or whose size changed, to check them by eye.
- **Expected failures** (D-248): a collection can acknowledge a failure that comes back in every
  update, such as the 14 `empty_render` and 3 `unsupported` failures of a 26.4 collection, as
  expected, one element or every failure of one code at a time (**Mark as expected…**). No image is
  produced or replaced: only how the failure is counted changes. Everywhere the collection's failures
  are shown, the new failures come first and are counted as failures, then the expected ones, in a
  quieter list, counted apart (**14 expected failures, acknowledged**). An element that fails later
  with another code is a new failure again; one that renders keeps its acknowledgement, listed as no
  longer used, until **No longer expected…** takes it back. **Render N elements again…** leaves the
  expected failures out unless you tick them. Reports mark them, and `mas update show` lists them
  apart.

## [1.0.0-beta.5] — Undecided elements and older images

Fifth public beta, a fix. Updating from 1.0.0-beta.4: the application offers this update by itself
on the beta channel (**Settings → Updates**); your settings, data and library are kept.

### Fixed

- In **Updates**, **Integrate…** could integrate a preview while its elements were still undecided:
  no image went in, yet the collection moved on, and modified elements such as the jukebox of 26.4
  kept their old images. While elements are undecided, Updates now offers **Accept the N undecided
  and integrate…** first, and **Integrate only the decided ones…** second, whose confirmation says
  when no image goes in.
- A collection now says which elements still have images older than its version: a notice on its
  page names them, and **Updates** shows **Up to date, except N elements** instead of **Up to date**.
- Images left out of an integration are badged **Left out**, no longer **Waiting for you**.
- The review of an update shows the version the collection's image was rendered with, no longer the
  collection's own version.

## [1.0.0-beta.4] — Integrating from a collection's page

Fourth public beta, a fix. Updating from 1.0.0-beta.3: the application offers this update by itself
on the beta channel (**Settings → Updates**); your settings, data and library are kept.

### Fixed

- **Integrate…** on a collection's page integrated nothing when the update had been previewed from
  **Updates** without deciding on its elements: the collection moved to the new version and its
  revision went up, but every image stayed in the staging area and the button stayed disabled. It
  now integrates every waiting image, except those you rejected in **Updates**, as its confirmation
  says. Images that an integration from **Updates** left out are now shown as **Left out of the last
  integration**, with how to bring them back: **Discard…**, then **Preview again with** the
  collection's version in **Updates**, then **Integrate…**.

## [1.0.0-beta.3] — Minecraft 26.4

Third public beta. Minecraft 26.4, released by Mojang on 8 December 2026, renders. Updating from
1.0.0-beta.2: the application offers this update by itself on the beta channel (**Settings →
Updates**); your settings, data and library are kept.

### Added

- **Minecraft 26.4 renders**: icons, block views and entity portraits, drawn by the game itself
  through the `fabric-26` capture agent (Fabric Loader 0.20.1). Tried with a complete generation by
  the real game: 2,951 images, all checked. A current collection on 26.3 can now be updated to 26.4
  from **Updates**: the preview lists 38 new elements (the frostbite and its spawn egg, the icicle,
  ice crystal, ice ball and brittle ice, the calcite, packed ice brick and snow brick blocks,
  chiseled soulshale, `music_disc_flurry`, the freezing potions and arrows) and 4 modified ones (the
  jukebox, the desert pyramid map and two stages of the pumpkin stem). 94 Minecraft versions render
  in all.

### Not supported

- **26.4-rc-2**: its files are those of 26.4-rc-1 and of 26.4, so it would give the same images;
  use 26.4.
- **NeoForge mods on 26.4**: NeoForge has only a test (beta) release for 26.4 so far; NeoForge stays
  offered on the eleven versions from 1.20.6 to 26.3.

### Development

- The test of the release notes no longer fails once a release has emptied the `[Unreleased]`
  section of `CHANGELOG.md`.

## [1.0.0-beta.2] — Every version, environments, shared render cache

Second public beta. Collections now cover every release of Minecraft: Java Edition from 1.0 to 26.3
and the snapshots, can render with resource packs and Fabric or NeoForge mods, reuse identical
renders across collections, and compare any two versions. Updating from 1.0.0-beta.1: if your
installed beta.1 does not offer this update, download `Cubefolio-Setup-1.0.0-beta.2.exe` below and
run it once; your settings, data and library are kept, and later versions arrive by themselves.

### Added

- **Several sizes.** A new collection can be wanted at several sizes (16 to 2,048 px): Minecraft
  renders each element once, at the largest, and the exports derive the others, never enlarged.
  The wizard, the exports and Settings offer one list of sizes.
- **Exports of several sizes**: one folder per size (such as `64px` and `128px`), each with its
  images and lists, and one `export.json` (format 1.1) at the top. An export of one size writes
  exactly the same files as before. `mas export run --sizes` and `mas collection create --sizes` do
  the same from the command line, and the SDK (1.1.0) reads them.
- **Exports kept in step**: an export of a whole collection can be made again by itself after each
  integration of that collection; the collection's page lists them and stops them.
- **Live render feed** in Rendering Studio: the images appear as the game captures them, with the
  stages of the run (render, check, integrate, export), the elements planned, done and remaining,
  and progress by render type and by category.
- **Reduce animations** in Settings → Appearance, as when Windows asks for fewer animations.
- **A support status for every version.** Versions are grouped by series and dated, filtered by
  stable, snapshots or all, and each one says supported, partly supported, not supported yet or
  agent error, with the reason.
- **What a snapshot changed.** **Check changes**, on a version or a series (`mas versions diff` and
  `mas versions scan` from the command line), compares the game's assets with the version before:
  no asset change, new assets, modified assets, or signals that the renderer needs work. The game
  files are downloaded from Mojang only when asked, after the ownership confirmation.
- **Eleven Minecraft 26.4 snapshots render**: 26.4-snapshot-1 to 26.4-snapshot-9, 26.4-pre-3 and
  26.4-rc-1, each tried with the real game. The snapshots whose files change no image
  (26.4-snapshot-10, 26.4-pre-1, 26.4-pre-2) are not supported: the one before them gives the same
  images.
- **47 historical Minecraft versions render**: every release from 1.13 to 1.21.11, and 1.8.9,
  1.9.4, 1.10.2 and 1.11.2, each tried with a complete generation by the real game; 65 versions in
  all. Four new capture agent families serve 1.13 to 1.14.4, 1.17 to 1.19.2, 1.20.5 to 1.21.1 and
  1.21.2 to 1.21.4. The other patches of 1.8 to 1.12 are not supported yet.
- **Minecraft 1.0 to 1.7.10 render**: the 28 releases Mojang lists from 1.0 to 1.7.10, each tried
  with complete generations by the real game; 93 versions in all. Four new capture agent families
  serve 1.0 to 1.2.5, 1.3.1 to 1.5.2, 1.6.1 to 1.6.4 and 1.7.2 to 1.7.10. Blocks that these versions
  draw only inside a world (beds, doors, redstone wire, repeaters, the cauldron…) have no block view.
  The agents of 1.0 to 1.5.2 carry Gson 2.2.4 (those games have none); the third-party notices list
  it with its licence.
- **Render with resource packs.** Each collection has an **Environment** page: import a resource
  pack (a ZIP or a folder), order the packs (the top one wins), and the game itself draws the
  collection with them, in its own instance. Each pack is checked against the version's pack format
  (compatible, made for another version, or unusable) and one made for another version is used only
  once you accept it; a compatible pack can be accepted ahead, so that an update to a later version
  that calls it made for another still renders with it. A conflict view shows, for each element a
  pack changes, which pack's files won and how the image differs from a collection of the same
  version drawn without packs. Changing the packs asks for your approval; new packs or a new order
  render every element again at the next generation or update, an acceptance alone renders nothing
  again. A collection without packs keeps its files as they were (only the copy of the index schema
  written into exports changes). 1.0 to 1.5.2 (texture packs) take no pack, 1.6.x one at a time;
  features only OptiFine draws (connected textures, CIT, emissive textures) do not appear, and from
  1.19 a pack whose filter Cubefolio cannot read as the game does is refused, naming it.
  Rendering Studio marks those renders "Resource packs over the game".
  `mas packs` and `mas environment` do the same from the command line, and the SDK (1.2.0) reads the
  source of each image.
- **Render with Fabric mods.** From Minecraft 1.15, the **Environment** page takes Fabric mods too:
  import one or several `.jar` files (or drop them on the page); each is checked as untrusted input
  before Cubefolio keeps its own copy, and nothing is ever downloaded for you. Before any launch,
  the list is checked with Fabric Loader's own rules (dependencies, Minecraft, loader and Java
  versions, the Java the classes need, mods that replace the game's renderer), each problem with
  its effect on the images and a solution. A mod runs only after you accept it, behind a warning
  that it runs its own code with your rights and that the separate game folder is not a sandbox.
  The page also gives the class of each element (in the files, registered, generated, depending on
  the environment, not renderable), a **Copy diagnostics** text and the game's logs. Forge mods are
  recognised and refused. A collection with mods is written in format 1.2,
  which earlier versions of Cubefolio refuse to change; one without mods keeps its files as they
  were. The SDK (1.3.0) knows the source kind `mod`.
  `mas mods list|import` and `mas environment set --mod`, `checks`, `elements` and `diagnostics` do
  the same from the command line. A launch Fabric Loader refuses ends within seconds with the
  loader's own sentence; every Fabric launch now sets `fabric.noGui`, which changes nothing for a
  launch that works.
- **Render with NeoForge mods.** On eleven versions (1.20.6, 1.21, 1.21.1, 1.21.3, 1.21.4, 1.21.5,
  1.21.8, 1.21.10, 1.21.11, 26.2, 26.3), the **Environment** page takes NeoForge mods: one loader
  per collection, chosen by the mods it holds. Cubefolio installs the pinned NeoForge release itself
  from NeoForge's official Maven (with the game already installed, from about 5 s and 55 MB on 26.x to
  45 s and 115 MB on the oldest),
  running only the installer tools it knows, and four new capture agent families draw the game with
  it. Each jar is read as untrusted input (`neoforge.mods.toml`, Jar-in-Jar) and the list is checked
  with NeoForge's own rules before any launch (dependencies and their Maven ranges, Minecraft,
  NeoForge, language loader and Java versions, incompatible and discouraged mods, ordering cycles).
  Every mod's files take part in the images in FancyModLoader's load order, without any resource
  loader mod; the packs stay above the mods. A Forge jar is refused, and so is a jar made for two
  loaders. A collection with NeoForge mods is written in format 1.3 (`profile.modLoader`); the others
  keep their files as they were. Renderer replacements Xenon and Celeritas join the refused list.
  A launch NeoForge refuses ends within seconds with FancyModLoader's own sentence. `mas mods`,
  `mas environment set|show|checks|diagnostics` and `mas update preview` do the same from the command line;
  `mas versions list` names the versions that take NeoForge mods (in its text only, not in `--json`).
  On NeoForge some of the game's own images differ from vanilla (11 to 24 per version: tilted
  faces lit by their true normal, and the blaze on 1.21.8 to 1.21.11), as NeoForge itself draws them,
  so moving a collection to or from NeoForge mods changes them. Each of the eleven versions was
  captured with the real game, and 1.21.1 in the application. A vanilla collection, one with resource
  packs and one with Fabric mods, updated again after the wave, kept their images and fingerprints byte for byte; the other
  differing files are those the run itself writes.
- **A render cache shared across collections.** An image the game rendered for one collection is
  reused by another that renders the same element with exactly the same version, settings, capture
  agent, packs and mods, instead of being rendered again; a sample of the reused images is rendered
  again by the game and compared byte for byte, and if one differs nothing is reused. The review
  marks those images **From the render cache**. **Settings → Cache** shows the cache and cleans it,
  never touching a library (`mas cache status`, `mas cache clean --renders`). A preview that does
  not use the cache writes its plan exactly as before. Tried with the real game: a second collection
  took 1,357 images from the cache and came out byte for byte identical to a fresh render. The cache
  saves time when renders are slow (large sizes, many elements): the first generation that uses it
  starts the game once more, to list the elements.
- **Compare two versions.** From **Versions**, compare any two versions or snapshots file by file:
  what was added, modified or removed and, for each image, its dimensions and its transparency
  (opaque, cutout, translucent) on both sides. Nothing is kept. `mas versions diff --files` prints
  the same columns.
- **Provenance in an element's sheet**: its namespace, the source its image comes from (the game, a
  resource pack, a mod, or drawn by code), the mod that owns it, the pack that overrides it, its class
  and the date of the image.
- **Explorer filters** by namespace, source, pack, mod and the version that rendered the image,
  offered only when they narrow the list; checked at 20,000 elements (a filtered search in a few
  milliseconds).
- **Exports say what they were rendered with**: the export of a collection with resource packs or
  mods writes `export.json` 1.2 with its packs, mods and their loader, which the SDK (1.4.0) reads. An
  export of a collection of the game alone keeps exactly the same files as before. An export is
  refused when the collection's packs or mods changed after its last generation.
- **History**: under each generation, preview or regeneration, a collection's history lists the
  changes of packs and mods since the previous one (also in `mas collection show`).
- **Faster library listing.** With many collections waiting for review, listing and showing them is
  about ten times faster (about 2 s instead of 22 to 34 s for 45 collections of 2,461 waiting images
  each, from the command line), with the same results.
- **Delete a collection.** **Delete the collection**, on a collection's page, asks to confirm in a
  dialog that names the collection, its folder and its images, then sends the folder to the Windows
  Recycle Bin and removes the collection from the library; a frozen historical collection can be
  deleted too. Nothing is deleted for good, and exports already written are not touched; a folder
  restored from the Recycle Bin is not listed again by the library. From the command line:
  `mas collection delete <id>` says what it would delete, `--yes` deletes it.

### Changed

- A collection of a fixed version is now called **Fixed version** in the window, so that it is no
  longer confused with a Minecraft snapshot.
- The guardian and the elder guardian are drawn with the eye looking straight ahead in every
  version: it used to follow the position of the game's player, and moved from one version to the
  next. In the same way, the falling block and the paintings are drawn in full light, the falling
  block at a fixed spot, and the chest icons no longer change from 24 to 26 December. The next
  update of a 1.12.2, 1.16.5, 1.20.1, 1.21.11, 26.2 or 26.3 collection renders every element again
  and compares it; the guardians, the falling block or the paintings come out modified once.

- A collection's folder now follows its name: renaming a collection moves its folder, and a new
  collection or a copy gets a folder named after its name. The rename shows the folder it will
  give, refuses a folder already used (with a free name offered in one click), says so when
  Windows keeps the folder open, and is finished or undone at the next opening if it is cut. The
  library file moves to format 1.1; an older library keeps its folders until each rename.
- The explorer keeps the preview of the selected element always in view and fully visible; its
  details follow in the page. The collection, search and gallery controls sit on one aligned row.
- Dialogs lock the page behind them, close on a click outside, and give the focus back to what
  opened them. The keyboard shortcuts are shown in columns.
- Snapshots are listed again in Versions and in the new-collection wizard.
- No word is broken across two lines any more, at any window width or text size.
- **Updates.** The release notes are shown formatted (headings, lists, `code`, links that open in
  your browser) for every version since the one you have, not only the latest. A small indicator
  in the title bar says when an update is available, ready to install, or did not finish.
- A download that receives nothing for a minute is stopped and started again by itself. When
  GitHub asks the application to wait, it waits for the time given and says until when.
- **Install when I close the application** now checks the installer's fingerprint again right
  before it runs, as **Install and restart** already did.
- An update that did not finish is reported at the next start, with what the installer wrote and
  a link to the release page. Your library, collections and settings are never touched.
- Until you choose a channel, a pre-release (such as 1.0.0-beta.1) follows the **Beta** channel, so
  that the next pre-releases are offered. A channel with no release yet now says so calmly instead
  of "The list of releases could not be read".
- In Rendering Studio, an update or a regeneration counts by render type and by category only the
  elements it renders, no longer the whole collection.

### Removed

- The last traces of the former language choice. The window stays English only.

### Fixed

- A capture agent that failed in the last step of preparing its studio world was reported only
  after two minutes, as a timeout; the error now arrives at once, in every family.
- Primed TNT was drawn flashing white from Minecraft 1.15 on; it is now the plain block, as in
  earlier versions.
- From 1.8 to 1.14, primed TNT, the minecarts, boats, the End crystal, the item frame and the
  experience orb were drawn darker than the game lights them; they now have the game's lighting.
  The next update of a 1.8 or 1.12.2 collection renders every element again and shows these as
  modified once.
- From 1.8 to 1.14, the armor stand's base plate was turned against its body; it now faces the
  same way as in later versions. A 1.8 or 1.12.2 collection shows the armor stand modified once
  too, in the same update.
- The text display entity now has an image from 1.20 to 1.21.1 (its empty background, as in
  1.19.4).
- In an element's sheet, the fingerprints (SHA-256, pixel hash, source fingerprint) no longer break
  across lines at some window widths: they are shown as code.

### Development

- A light local test suite (`npm test`): unit tests and layout checks of the window on the
  simulated engine (D-138).

## [1.0.0-beta.1] — First public beta

First public beta of Cubefolio. Cubefolio launches real versions of Minecraft: Java Edition with a
capture agent, has the game's own engine render every block, item and entity, and keeps the
transparent PNG images in versioned collections that are updated differentially.

### What this beta does

- Collections for seven exact versions of Minecraft: Java Edition: 1.8, 1.12.2, 1.16.5, 1.20.1,
  1.21.11, 26.2 and 26.3. Every image comes from the game version it belongs to, never from a
  substitute renderer. Other versions, snapshots included, are listed but not rendered: they are
  refused with the reason, before anything is downloaded.
- Libraries and collections: a library folder holds your collections. Every change is written
  safely and resumes or rolls back after an interruption; an image that an update replaces is
  archived, never erased; a historical collection is frozen after its first integration. The
  library can be verified at any time (**Reports → Verify the library**).
- Differential updates between two supported versions: only what changed is rendered again, and
  every change is shown for review before it joins the collection.
- An explorer with search and filters, a sheet for each element, and side-by-side comparison
  between versions.
- Exports to a folder or a ZIP file (Launcher, Herald, Archive, Web and sprite sheet profiles),
  with a JSON index, CSV, an HTML catalogue or sprite sheets depending on the profile. Your
  collections are never modified by an export. Replacing an earlier export moves it to the Windows
  Recycle Bin when it is on a local fixed drive; otherwise it is kept next to the new one, and you
  are told why.
- Update checks: the application checks for its own updates automatically, on a stable or a beta
  channel; updates are signed, verified, and installed only with your agreement.
- A Windows installer that installs for your account only, without administrator rights.
- Open source under the MIT licence: the source code and the releases live in the same public
  repository, `Kyoonit/cubefolio`, where the application looks for its updates.

### Requirements

- Windows 10 or 11, 64-bit, with a graphics card: the game draws the images itself. Tested on
  Windows 10 only so far.
- A Minecraft: Java Edition licence, declared once in the application. No account, no password,
  no sign-in: the application never connects to a Microsoft or Mojang account, and never reads or
  changes your own Minecraft installation.
- An Internet connection the first time a game version is used (the game and Mojang's Java runtime
  are downloaded from Mojang's official servers, its mod loader from Fabric or Ornithe, the files
  checked against their SHA-1) and to check for updates.

### Installing

- Download `Cubefolio-Setup-1.0.0-beta.1.exe` and, if you like, compare its fingerprint with the
  SHA-256 shown next to it on this page (`certutil -hashfile Cubefolio-Setup-1.0.0-beta.1.exe SHA256`).
- The installer is not code-signed. Windows SmartScreen may show "Windows protected your PC":
  click "More info", then "Run anyway".
- It installs for your Windows account only, without administrator rights.
- A new installation follows the stable channel. To receive the next betas, choose
  **Settings → Updates → Channel: Beta**.

### Known limitations

- This is a beta: keep a backup of your library folder.
- The installer is not code-signed, so Windows SmartScreen warns at installation (see above).
- Windows 10 and 11, 64-bit only. Not yet tried on Windows 11, on other graphics cards or on
  high-density screens.
- Only the seven versions above are rendered. Snapshots and other versions are listed but not
  rendered.
- A Minecraft: Java Edition licence is required.
- With 1.12.2, the game may occasionally crash in its sound system, and on a heavily loaded
  computer it may have to be stopped forcibly at the end of a session.
- With 26.2 and 26.3, if the requested graphics backend fails, the game falls back to the other one
  without an error; the backend actually used is recorded in the session's `session.json`, but the
  session does not compare it with the one requested.
- The explorer's view across collections takes 382 to 401 ms with 10 collections (first cold run
  excluded), because the engine keeps at most three search indexes in memory.

Cubefolio is an unofficial tool. It is not an official Minecraft product and is not approved by or
associated with Mojang or Microsoft.

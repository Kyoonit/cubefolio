<div align="center">

<img src="assets/branding/cubefolio-256.png" alt="Cubefolio" width="96" height="96">

# Cubefolio

**Every block, item and entity of Minecraft: Java Edition, rendered by the game itself.**<br>
Transparent PNGs, version by version, kept up to date in a local library.

<a href="https://github.com/Kyoonit/cubefolio/releases"><img alt="Download for Windows 10 / 11" src="https://img.shields.io/badge/Download-Windows%2010%20%2F%2011-22c55e?style=for-the-badge&logo=windows&logoColor=white"></a>
<a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/License-MIT-0ea5e9?style=for-the-badge"></a>

<img src="docs/images/explorer.png" alt="The Explorer: every rendered element of a collection" width="900">

</div>

## What it does

Cubefolio downloads the Minecraft version you choose, starts the real game client with a small
capture mod, and lets the game draw every block and item the way the creative inventory shows them,
and every entity in a dedicated studio. The result is a folder of transparent PNG images with a
versioned JSON index, ready for a launcher, a website, a wiki or any other tool.

When a new Minecraft version comes out, Cubefolio renders only what is new or changed, shows you the
differences, and updates your collection once you approve them.

## Features

- **Real rendering.** Every image comes from the rendering engine of the Minecraft version it
  belongs to. There is no imitation renderer and no fallback image: if an element cannot be
  rendered, Cubefolio says so.
- **Collections.** Historical collections are frozen on one version; the **Current** collection
  follows the latest stable release; **Snapshot** and **Custom** collections keep the version you
  pick.
- **Resource packs.** Render a collection with your resource packs, in the order you choose (from
  Minecraft 1.6.1), see which pack each image takes its files from, and compare an element with
  the same version drawn without packs.
- **Fabric mods.** Render a collection with the Fabric mods you import (from Minecraft 1.15): each jar
  is checked before it is kept, the list is checked with Fabric Loader's own rules before any launch,
  and a mod runs only once you accept it. Nothing is ever downloaded for you.
- **Differential updates.** Preview what a new version changes (new, modified and removed
  elements), compare images side by side, then accept or reject before anything is written. An
  image the game already rendered for another collection in exactly the same context is reused, and
  a sample of those is rendered again to check them.
- **Compare versions.** Compare the game files of any two versions or snapshots, with the dimensions
  and transparency of each image, and see in an element's sheet where its image comes from.
- **Safe library.** Every write is transactional; nothing is ever deleted automatically; an
  interrupted change is finished or rolled back on the next start.
- **Exports.** Built-in profiles for a launcher (256 px), Herald (512 px), the web (128 px with a
  catalogue page), an archive (source size, PNG, JSON and CSV in one ZIP) and sprite sheets, plus
  your own profiles. A TypeScript SDK (`packages/sdk`) reads a library from another program.
- **Command line.** Everything the window does is also available from `mas`, the command-line tool
  (`packages/cli`).
- **Isolated.** Cubefolio never reads or changes your own Minecraft installation, never asks for
  your Microsoft account, and downloads only from Mojang's and the mod loaders' official servers,
  checking every file's fingerprint.
- **Signed updates.** The installed application checks this repository's releases. Every update is
  signed and verified before it is offered.

## Minecraft versions

The Versions screen lists every Minecraft: Java Edition version from Mojang's official manifest,
grouped by series: releases, snapshots, pre-releases and release candidates, filtered by kind and
availability.

A version can be rendered only when a capture agent has been built and tested for it. Today that
is **93 exact versions**: every release Mojang lists from 1.0 to 1.7.10 and from 1.13 to 1.21.11,
26.2 and 26.3, 1.8 and the last patch of 1.8 to 1.12, and eleven 26.4 snapshots.

| Minecraft | Capture agent family | Loader |
|---|---|---|
| 26.4-snapshot-1 to 26.4-snapshot-9, 26.4-pre-3, 26.4-rc-1, 26.3, 26.2 | `fabric-26` | Fabric |
| 1.21.5 to 1.21.11 | `fabric-1.21.5-1.21.11` | Fabric |
| 1.21.2, 1.21.3, 1.21.4 | `fabric-1.21.2-1.21.4` | Fabric |
| 1.20.5, 1.20.6, 1.21, 1.21.1 | `fabric-1.20.5-1.21.1` | Fabric |
| 1.19.3 to 1.20.4 | `fabric-1.19.3-1.20.4` | Fabric |
| 1.17 to 1.19.2 | `fabric-1.17-1.19.2` | Fabric |
| 1.15 to 1.16.5 | `fabric-1.15-1.16` | Fabric |
| 1.13 to 1.14.4 | `legacy-1.13-1.14` | Ornithe (Fabric Loader) |
| 1.9.4, 1.10.2, 1.11.2, 1.12.2 | `legacy-1.9-1.12` | Ornithe (Fabric Loader) |
| 1.8, 1.8.9 | `legacy-1.8` | Ornithe (Fabric Loader) |
| 1.7.2 to 1.7.10 | `legacy-1.7` | Ornithe (Fabric Loader) |
| 1.6.1, 1.6.2, 1.6.4 | `legacy-1.6` | Ornithe (Fabric Loader) |
| 1.3.1, 1.3.2, 1.4.2, 1.4.4 to 1.4.7, 1.5.1, 1.5.2 | `legacy-1.3-1.5` | Ornithe (Fabric Loader) |
| 1.0, 1.1, 1.2.1 to 1.2.5 | `legacy-1.0-1.2` | Ornithe (Fabric Loader) |

A family is named after the range of versions its code targets; only the exact versions above are
declared and tested.

**Every other version is listed with its status and the reason.** A version without an agent is
marked **Not supported yet** and refused before anything is downloaded. **Check changes** compares a
version's game files with the version before it, to see whether a snapshot changes any image.
Details and the procedure to add a version: [`docs/VERSION_COMPATIBILITY.md`](docs/VERSION_COMPATIBILITY.md) and
[`docs/MAINTENANCE.md`](docs/MAINTENANCE.md).

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/dashboard.png" alt="Dashboard"><br><b>Dashboard</b>: your collections, what is running and what needs attention.</td>
    <td width="50%"><img src="docs/images/versions.png" alt="Versions"><br><b>Versions</b>: every Minecraft version, installed in Cubefolio's own folder.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/collection.png" alt="New collection"><br><b>New collection</b>: pick a version and what to render.</td>
    <td width="50%"><img src="docs/images/element.png" alt="Element details"><br><b>Element details</b>: the image, its identifiers and its history.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/exports.png" alt="Exports"><br><b>Exports</b>: ready-made profiles or your own.</td>
    <td width="50%"><img src="docs/images/settings.png" alt="Settings"><br><b>Settings</b>: library, game, updates and storage.</td>
  </tr>
</table>

The icons in these screenshots were rendered by Minecraft itself. Apart from these screenshots, no
game file, texture or render is kept in this repository.

## Download and install

1. Open the [releases page](https://github.com/Kyoonit/cubefolio/releases) and download
   `Cubefolio-Setup-<version>.exe` from the newest release. Betas are marked **Pre-release**.
2. Run it. The installer works for your Windows account only and asks for no administrator rights.
   You can choose the folder and add a desktop shortcut.
3. **Windows SmartScreen**: the installer is not code-signed yet, so Windows may show "Windows
   protected your PC". Click **More info**, then **Run anyway**. You can first compare the file's
   fingerprint with the SHA-256 shown next to it on the release page:
   `certutil -hashfile Cubefolio-Setup-<version>.exe SHA256`.
4. On first start, confirm that you own Minecraft: Java Edition and choose where your library
   lives (by default `Documents\Cubefolio Library`). Then create your first collection.

Nothing else is needed: Cubefolio downloads the game, Mojang's Java runtime and the mod loader
itself, from the official servers, the first time a version is used.

### Requirements

- Windows 10 or 11, 64-bit, with a graphics card that runs Minecraft: Java Edition.
- A Minecraft: Java Edition licence. Cubefolio asks you to confirm it; it never connects to a
  Microsoft or Mojang account.
- An internet connection the first time each version is used, and disk space for the game
  versions and your library.

### Updates

Cubefolio checks for updates about 10 seconds after start and then every 6 hours (Settings →
Updates). Downloading and installing always wait for your approval, and an update never touches
your settings, data or library. The **Stable** channel receives stable releases, **Beta** receives
pre-releases too; until you choose, a pre-release follows Beta and a stable version follows Stable.

### Uninstall

Uninstalling removes the application and its shortcuts. Your settings, downloaded data and library
are kept; the uninstaller offers, with **No** as the default, to delete the settings and downloaded
data (which hold the resource packs and mods you imported). Your library is never deleted.

## Build from source

You need Git, Node.js 24 (npm 11), and a JDK 25 for the capture agents.

```powershell
git clone https://github.com/Kyoonit/cubefolio.git
cd cubefolio
npm ci
npm run agents:build
npm run dist
```

The installer is written to `apps/desktop/dist/Cubefolio-Setup-<version>.exe`. For development,
`npm run dev` starts the application and `npm run check` runs the checks (lint, types, repository
hygiene, documentation links). The full guide is in [`CONTRIBUTING.md`](CONTRIBUTING.md).

This repository holds the code and everything that builds it; its test suite is light and local (`npm test`: Vitest and Playwright layout checks on the simulated engine). Each
release is checked by building it and trying the installed application with the real game on the
supported versions
([decision D-137](docs/TECHNICAL_DECISIONS.md#d-137--one-tree-the-project-folder-is-the-public-repository-the-tests-are-retired)).

### Repository layout

| Folder | Technology | Role |
|---|---|---|
| `apps/desktop` | Electron, React, TypeScript | The application |
| `packages/core` | TypeScript (Node.js) | The engine, without any interface: versions, render sessions, libraries, differences, exports |
| `packages/contracts` | zod | Every data format, defined once |
| `packages/cli` | TypeScript | The `mas` command line |
| `packages/sdk` | TypeScript | Reads an exported library from another program |
| `agents/` | Java, Gradle, Fabric, Ornithe | The capture agents loaded into the game, one build per version family |
| `scripts/` | Node.js | Builds the capture agents, checks the repository, release chain |
| `docs/` | Markdown | Documentation |

## Documentation

| Document | Content |
|---|---|
| [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) | Using the application |
| [`docs/VERSION_COMPATIBILITY.md`](docs/VERSION_COMPATIBILITY.md) | Supported Minecraft versions |
| [`docs/ASSET_FORMAT.md`](docs/ASSET_FORMAT.md) | Library and export format, for integrators |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Architecture |
| [`docs/RENDERING_GUIDE.md`](docs/RENDERING_GUIDE.md) | How rendering works |
| [`docs/AGENT_PROTOCOL.md`](docs/AGENT_PROTOCOL.md) | Engine ⇄ capture agent protocol |
| [`docs/TECHNICAL_DECISIONS.md`](docs/TECHNICAL_DECISIONS.md) | Risks, decisions and alternatives |
| [`docs/PRODUCT_SPEC.md`](docs/PRODUCT_SPEC.md) | Product specification |
| [`docs/UI_DESIGN.md`](docs/UI_DESIGN.md) | Interface design rules |
| [`docs/MAINTENANCE.md`](docs/MAINTENANCE.md) | Maintenance, adding a Minecraft version |
| [`docs/RELEASE_GUIDE.md`](docs/RELEASE_GUIDE.md) | Publishing a release |
| [`CHANGELOG.md`](CHANGELOG.md) | Release notes |

## Limitations

- Windows only, and tried on Windows 10 so far; Windows 11 is targeted but not yet tried.
- 93 Minecraft versions render today, from 1.0 to the 26.4 snapshots; the other versions are
  listed but refused.
- The installer is not code-signed, hence the SmartScreen warning.
- Resource packs from Minecraft 1.6.1 only (the texture packs of 1.0 to 1.5.2 are not loaded), and
  what only OptiFine draws is not drawn.
- Mods: Fabric from Minecraft 1.15 and NeoForge on eleven versions from 1.20.6, one loader per
  collection; mods that replace the game's renderer (Sodium, Iris…) are refused, and Forge mods are
  not supported.
- More known limitations are listed in the [changelog](CHANGELOG.md).

## Contributing and security

Issues and pull requests are welcome: see [`CONTRIBUTING.md`](CONTRIBUTING.md). Please report
security problems privately, as explained in [`SECURITY.md`](SECURITY.md).

## License

Cubefolio is released under the [MIT License](LICENSE). The game files are downloaded from Mojang's
servers onto your computer and are never redistributed. Minecraft is a trademark of Mojang
Synergies AB.

<sub>Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.</sub>

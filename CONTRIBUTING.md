# Contributing to Cubefolio

Cubefolio is a Windows desktop application (Electron, TypeScript, React). It launches real versions
of Minecraft: Java Edition with a capture agent (a mod), has the game render every block, item and
entity, and stores the transparent PNG images in versioned collections. This guide takes you from a
clean Windows PC to an installer you built yourself, then explains how to work in the repository and
what a pull request must show.

For the structure of the code, read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); for the reasons
behind it, [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md).

**What this repository holds (D-137).** The code and everything that builds it: the application,
the packages, the capture agents, the build and release scripts, the documentation. Its test suite is light and local (D-138, amending D-137): Vitest for pure logic, Playwright for the layout of the development pages; no GitHub Actions, no game data. A change is checked with `npm run check`, `npm test`, a build and a trial in the
application. The fake agent and the simulated engine inside the code (`src/engine/testing`,
`src/renderer/testing`, `session/testing`) are not tests: they drive the development pages and
the build on the fake agent, so that the window can be tried without the game.

## 1. Build Cubefolio from source

### 1.1 What you need

- Windows 10 or 11, 64-bit, with an internet connection for the first build, and room on the disk:
  `node_modules` alone takes about 1.2 GiB, and `mas doctor` warns below 10 GiB free.
- Three tools. Install them with `winget` from a terminal, or from their official sites
  ([git-scm.com](https://git-scm.com), [nodejs.org](https://nodejs.org),
  [adoptium.net](https://adoptium.net)), then open a **new** terminal so that the `PATH` is updated.

| Tool | Version | Install with winget | Check |
|---|---|---|---|
| Git | Recent | `winget install --id Git.Git -e` | `git --version` |
| Node.js, with npm | Node.js 24 (`.nvmrc`), npm 11 (shipped with Node.js 24) | `winget install --id OpenJS.NodeJS.24 -e` | `node --version` (v24), `npm --version` (11) |
| JDK | 25, for example Eclipse Temurin 25 | `winget install --id EclipseAdoptium.Temurin.25.JDK -e` | `java -version` (25) |

- **Node.js**: `package.json` requires Node.js 24 or later and npm 11 or later (`engines`), and
  `.npmrc` sets `engine-strict=true`: npm refuses to install with older versions. Use Node.js 24, the
  version `.nvmrc` names, rather than a newer major. npm is the only package manager of the
  repository (no pnpm, no yarn).
- **JDK 25** is required to build every agent: the agent for Minecraft 26.x is compiled for Java 25;
  the others target Java 8, 17 or 21 and build with the same JDK. Gradle finds Java through
  `JAVA_HOME` first, then `java` on the `PATH`: if `JAVA_HOME` is set, it must point to the JDK 25.
  Gradle itself is not installed: each agent build has its own wrapper (`gradlew`).
- No Minecraft installation is needed to build. Using the application to render the game requires a
  Minecraft: Java Edition licence.

### 1.2 Get the code

```powershell
git clone https://github.com/Kyoonit/cubefolio.git
```

```powershell
cd cubefolio
```

```powershell
npm ci
```

`npm ci` installs the exact dependencies of `package-lock.json`. It may print warnings about moderate
vulnerabilities in build tools ([SECURITY.md](SECURITY.md)); they do not stop the build. Recent npm
versions also warn that the install scripts of `esbuild` and `electron-winstaller` are not approved
(`npm warn install-scripts`): nothing in the build needs them, leave them unapproved. It does not
download the Electron binary: Electron fetches it from GitHub on first use (over 100 MB), so the first
`npm run dev` needs a connection. The folder path may contain spaces.

Then check the PC:

```powershell
npm run mas -- doctor
```

It checks Node.js, npm, Java, Git, the data folders and the free disk space, and exits with code 1
when a prerequisite blocks (`--json` for a machine-readable result).

### 1.3 Build the capture agents

```powershell
npm run agents:build
```

It builds `agents/common`, then each adapter of `agents/adapters/*` with its own Gradle wrapper,
copies the jars into `agents/dist/` and writes `agents/dist/agents.json`. On the first run, the
wrapper downloads Gradle, then Gradle downloads the build plugins and dependencies (Gradle Plugin
Portal, Maven Central, Fabric Maven, Ornithe Maven), each checked against the SHA-256 fingerprints
of the build's `gradle/verification-metadata.xml` (D-130). Fabric Loom also downloads, from Mojang's
servers into the Gradle cache of your user folder, the Minecraft versions the adapters compile
against: nothing of it enters the repository (invariant I-4). Details: [agents/README.md](agents/README.md).

### 1.4 Build the installer

```powershell
npm run dist
```

It builds the application (`apps/desktop/out/`), stages the agents listed by `agents/dist/agents.json`,
writes the licence notices of the shipped packages, then has `electron-builder` produce
**`apps/desktop/dist/Cubefolio-Setup-<version>.exe`** (the version of `apps/desktop/package.json`).
It fails if the agents are not built. On its first run, `electron-builder` downloads Electron and its
NSIS tools into its own cache. `npm run dist:dir` builds only the unpacked application,
`apps/desktop/dist/win-unpacked/`, which is quicker to try.

To confirm that nothing from the game ended up in the package:

```powershell
npm run release:inspect -- apps/desktop/dist/win-unpacked --installer apps/desktop/dist/Cubefolio-Setup-<version>.exe
```

The installer you build is not code-signed: Windows SmartScreen shows "Windows protected your PC";
click "More info", then "Run anyway". It installs for your Windows account only. A build from source
reads the updates of `Kyoonit/cubefolio` and trusts only the keys listed in
`apps/desktop/src/main/updater/releaseKeys.json`: while that list is empty, the application shows
updates as unavailable.

Orders of magnitude, measured on 29 November 2026 on a PC with 12 logical processors, Gradle and
Electron caches already filled, while other work was running (measurements, not guarantees):
`npm ci` 297 s; `npm run agents:build` 184 s, much longer on a clean PC; `npm run check` 260 to
1,160 s depending on the load (section 3.2).

### 1.5 Run in development

```powershell
npm run dev
```

electron-vite serves the window with hot reload. Two development pages need neither the game nor the
agents: set `$env:MAS_DEV_PAGE = "components"` for the component demo page, or
`$env:MAS_DEV_PAGE = "app"` for the whole window on a simulated engine, before `npm run dev`
(`Remove-Item Env:MAS_DEV_PAGE` goes back to the normal window). To keep your tries away from the
real folders, set `MAS_CONFIG_DIR`, `MAS_DATA_DIR` and `MAS_LIBRARY_DIR` the same way. Details:
[apps/desktop/README.md](apps/desktop/README.md).

The command line `mas` drives the same engine without the window: `npm run mas -- <command>`, for
example a first collection (`library init`, `versions install`, `collection create`, then
`update preview`, `update accept` and `update integrate`). Details:
[packages/cli/README.md](packages/cli/README.md).

## 2. Commands

| Command | Effect |
|---|---|
| `npm run check` | Lint (ESLint, no warning allowed, then Prettier), types, repository hygiene, relative links of the Markdown files. **Before every commit.** |
| `npm test` | Vitest (`test:unit`) then the Playwright layout checks on the simulated engine (`test:layout`, installed Microsoft Edge, nothing to download). Reports in `test-results/`, ignored by Git |
| `npm run typecheck` | Type check (`tsc --build`) |
| `npm run lint` / `npm run format` | ESLint and Prettier check / Prettier rewrite |
| `npm run hygiene:check` | Refuses jars, images outside the allow-list, large files and secret patterns in the tracked files |
| `npm run docs:check` | Checks that every relative link of the Markdown files resolves |
| `npm run schemas:build` | Regenerates the JSON schemas of `packages/contracts` after a format change |
| `npm run agents:build` | `gradlew build` of each agent build (needs the JDK 25), then `agents/dist/agents.json` |
| `npm run mas -- <command>` | The `mas` command line ([packages/cli/README.md](packages/cli/README.md)) |
| `npm run dev` / `npm run build` | Application in development / build of the application (`apps/desktop/out/`) |
| `npm run dist` / `npm run dist:dir` | NSIS installer / unpacked package (`apps/desktop/dist/`) |
| `npm run release:<step>` | Release chain, for the maintainer ([docs/RELEASE_GUIDE.md](docs/RELEASE_GUIDE.md)) |

## 3. Before opening a pull request

### 3.1 Checks

1. Work on a branch from `main`, never on `main` itself.
2. Run `npm run check` and `npm test`: both must pass. `npm run format` fixes the formatting that Prettier refuses.
3. Agents or anything Java: `npm run agents:build` (it needs the JDK 25), then render the versions
   concerned in the application.
4. Interface changes: try them on the development pages (`npm run dev` with
   `MAS_DEV_PAGE=components` or `MAS_DEV_PAGE=app`) at the widths of section 4.5, then in the
   application when a workflow changes.
5. A changed format in `packages/contracts`: `npm run schemas:build`, and commit the regenerated
   schemas with the change.
6. Fill in the pull request template with the commands you actually ran, their result, and what you
   tried by hand. No CI runs on GitHub (D-132): this evidence is the check.

A change is done when, and only when:

- `npm run check` passes (command output to show for it);
- what it changes was built and tried in the application, with the real game when rendering is
  concerned;
- the documentation it touches is up to date (never a document that describes code that no longer
  exists);
- its known limits are written down in the pull request.

### 3.2 Run the checks on a machine at rest

`npm run check` takes a few minutes; under heavy load, the type check and ESLint's type-aware rules
take much longer. Run it on a machine at rest before concluding that something is wrong.

## 4. Conventions

### 4.1 Language

Everything is in English: code, identifiers, comments, commit messages, documentation and the
interface (D-134). Interface strings live in `apps/desktop/src/renderer/i18n/locales/en/`, never in
the code: the ESLint rule `mas/no-literal-ui-text` refuses text written in the interface code.

### 4.2 Branches, commits, tags

| Item | Convention | Example |
|---|---|---|
| Main branch | `main`, always in a state that passes `npm run check` | |
| Working branch | `fix/short-topic` | `fix/matte-alpha-rounding` |
| Commit message | In English, `Zone: sentence that describes the behaviour obtained` | `Agent: stained glass keeps its real alpha through the two-pass matte` |
| Zones | `Core`, `Agent`, `Desktop`, `CLI`, `SDK`, `Contracts`, `Docs`, `CI`, `Release`, `Deps` (Dependabot) | |
| Version tag | `vX.Y.Z` or `vX.Y.Z-beta.N`, set by the maintainer only ([docs/RELEASE_GUIDE.md](docs/RELEASE_GUIDE.md)) | `v1.0.0` |

Forbidden: `git push --force` on `main`, rewriting published history, `--no-verify`, and committing
game files, generated images or secrets.

### 4.3 Invariants

These rules never change; a change that breaks one is refused.

| No. | Rule |
|---|---|
| I-1 | **Real rendering.** Every image comes from the rendering engine of the Minecraft version concerned. No substitute renderer, no fallback image. A render that cannot be made is an explicit error. |
| I-2 | **Historical fidelity.** A collection of version X uses only the game in version X. |
| I-3 | **Isolation.** The user's Minecraft installation is never written to or modified. |
| I-4 | **Nothing from the game in Git or in the installer**: no jar, texture, render or screenshot, except the screenshots of the application in `docs/images/` (D-136). |
| I-5 | **Library integrity**: transactional writes, no automatic deletion, historical collections frozen. |
| I-6 | **Explicit validation** before any change to a collection. |
| I-7 | **No secrets**: no password asked, no reading of another launcher's sessions. |
| I-8 | **No hidden failure.** Nothing is "done" without a check that really ran: `npm run check`, `npm test`, a build, a trial in the application (D-137, D-138). |
| I-9 | **The repository is the project's memory.** Nothing essential lives only in a conversation. |
| I-10 | **Stable, versioned export contract** ([docs/ASSET_FORMAT.md](docs/ASSET_FORMAT.md)). |

### 4.4 Code rules

- Inspect before changing: read the code concerned first, and prefer a targeted fix to rewriting a
  module.
- A format is defined once, in `packages/contracts` (zod schemas).
- `packages/core` imports neither Electron, nor React, nor `apps/*`, nor `packages/cli`. The
  boundaries between the folders of `core` are those of [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md),
  section 3.2.
- Every write into a library goes through `library/Transaction`.
- Every archive read and every path coming from outside go through the safe functions of
  `platform/`.
- Downloads: official hosts on an allow-list, fingerprint checked.
- No fake data in production: the fake agent and the synthetic images serve the development pages
  and the build on the fake agent only; `npm run release:inspect` refuses them in a package.
- A decision is written in [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md), in the same
  commit as the code.

### 4.5 Interface rules

Two rules hold on every screen ([docs/UI_DESIGN.md](docs/UI_DESIGN.md), section 5):

1. **No focus outline, ever**: after a click, a touch or the keyboard, in the dark and light themes.
   `:focus, :focus-visible { outline: none; }` and `html { -webkit-tap-highlight-color: transparent; }`
   (`apps/desktop/src/renderer/styles/base.css`), and no replacement indicator: no ring, shadow or
   coloured border on focus. This departs on purpose from accessibility guidelines that recommend a
   visible focus.
2. **No internal scrolling, ever**: only the page scrolls (two exceptions: the navigation rail, and the inspector beside the content
   when it is taller than the window, D-242). No
   frame scrolls inside the page, horizontally or vertically (tables, tabs, step bars, lists), at any
   width and at 150 % text size. In this order: shrink (margins, font, field width), wrap onto several
   lines, then stack (table into cards, container queries). Check it on the development pages: each
   component in containers 280 to 900 px wide, each screen at 375, 768, 1024, 1280 and 1440 px.

## 5. Adding a Minecraft version

Follow [docs/MAINTENANCE.md](docs/MAINTENANCE.md), section 2, and update
[docs/VERSION_COMPATIBILITY.md](docs/VERSION_COMPATIBILITY.md). A new family of versions gets its own
adapter under `agents/adapters/` ([agents/README.md](agents/README.md), adapter convention).

## 6. Security and license

Report a vulnerability privately, as [SECURITY.md](SECURITY.md) explains, never in a public issue.
The project is released under the MIT license ([LICENSE](LICENSE)).

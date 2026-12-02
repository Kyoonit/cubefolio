# Cubefolio — instructions for Claude Code

This file is read by Claude Code at the start of every session in this repository. It also works as
a short guide for any contributor.

## 1. The project

Cubefolio is a Windows application (Electron, TypeScript, React) that starts real versions of
Minecraft: Java Edition with a **capture agent** (a small mod), has the game's own engine render
every block, item and entity, and stores the transparent PNGs in versioned **collections** that are
updated differentially. Overview: [`README.md`](README.md); product details:
[`docs/PRODUCT_SPEC.md`](docs/PRODUCT_SPEC.md).

Before changing anything: read the code involved, `git status`, `git log -5 --oneline`, and the
documents section 11 points to for the area.

## 2. Invariants (they override any request)

| No. | Rule |
|---|---|
| I-1 | **Real rendering.** Every image comes from the rendering engine of the Minecraft version concerned. No substitute renderer, no fallback image. Rendering impossible = explicit error. |
| I-2 | **Historical fidelity.** A collection of version X only uses the game at version X. |
| I-3 | **Isolation.** Never write to or modify the user's own Minecraft installation. |
| I-4 | **Nothing from the game in Git or in the installer**: no jar, texture, render or capture. Only exception: the screenshots of the application in `docs/images/` (D-136). |
| I-5 | **Library integrity**: transactional writes, no automatic deletion, historical collections frozen. |
| I-6 | **Explicit approval** before any change to a collection. |
| I-7 | **No secrets**, no password asked for, never read another launcher's sessions. |
| I-8 | **No hidden failure.** Nothing is "done" without a test actually run. |
| I-9 | **The repository is the project's memory.** Nothing essential lives only in a conversation. |
| I-10 | **Stable, versioned export contract** ([`docs/ASSET_FORMAT.md`](docs/ASSET_FORMAT.md)). |

A request that contradicts an invariant is wrong: stop and say so.

## 3. Architecture in brief

```text
apps/desktop        Electron: React window, main process, engine process
packages/contracts  zod schemas of every format (single source)
packages/core       The engine, without Electron or React: minecraft, session, resources, imaging,
                    library, diff, export, watch, workflows, platform
packages/cli        The `mas` command line
packages/sdk        Reads an exported library (launchers, Herald)
agents/common       Java 8 without Minecraft: protocol, transparency, framing, PNG
agents/adapters/*   One standalone Gradle build per Minecraft version family
docs/  scripts/  tests/
```

Three contracts, and only three: window ⇄ engine IPC (`packages/contracts`), engine ⇄ agent
protocol ([`docs/AGENT_PROTOCOL.md`](docs/AGENT_PROTOCOL.md)), export format
([`docs/ASSET_FORMAT.md`](docs/ASSET_FORMAT.md)). Details:
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Reasons:
[`docs/TECHNICAL_DECISIONS.md`](docs/TECHNICAL_DECISIONS.md).

## 4. Development rules

1. **Inspect before changing.** Read the code involved and the Git state first.
2. **No needless rewrites.** Targeted fixes rather than rebuilding a module.
3. **No fake data in production.** The fake agent and synthetic images are for tests only.
4. **Test for real.** Test first for engine logic. Quote the output of the commands you ran.
5. **Record decisions** in [`docs/TECHNICAL_DECISIONS.md`](docs/TECHNICAL_DECISIONS.md), in the same
   commit as the code.
6. **Protect the project.** No data deletion, no secrets, no destructive action.
7. **Never hide a limit.** What is partial or impossible is written down plainly.

Firm rules:

- A format is defined once, in `packages/contracts`.
- `packages/core` imports neither Electron, React, `apps/*` nor `packages/cli`.
- The boundaries between `core` folders are those of `docs/ARCHITECTURE.md`, section 3.2 (enforced
  by ESLint).
- Every write to a library goes through `library/Transaction`.
- Every archive read and every path coming from outside goes through the safe functions of
  `platform/`.
- Downloads: official hosts on an allow-list, fingerprint checked.
- Documentation that describes something other than the code is a defect to fix right away.

## 5. Commands

The public repository leaves the tests out (D-135): the test and measurement commands below exist only
in the development copy, whose `npm run release:export` writes the tree of the public repository.

| Command | Effect |
|---|---|
| `npm run check` | Lint, types, tests, repository hygiene and Markdown links. **Run before every commit.** |
| `npm run check:all` | `check` plus the Java tests of the agents (needs JDK 25) |
| `npm test` | Vitest tests of every workspace and of `tests/tooling`, with coverage |
| `npm run typecheck` | `tsc --build` on every package |
| `npm run lint`, `npm run format` | ESLint (no warning tolerated) then `prettier --check`; `format` rewrites with Prettier |
| `npm run hygiene:check` | Refuses jars, images outside the allow-list, large files, secret patterns |
| `npm run docs:check` | Every relative link of the tracked Markdown files resolves |
| `npm run schemas:build` | Regenerates the JSON schemas of `packages/contracts/schemas/` (a test refuses a stale schema) |
| `npm run agents:build`, `npm run agents:test` | `gradlew build` / `gradlew check` of each agent build |
| `npm run mas -- <command>` | The command line in development; see [`packages/cli/README.md`](packages/cli/README.md) |
| `npm run test:mc -- --version <v>` | Tests with the real game (local only, `MAS_REAL_MC=1`, data in `.mas-data/test-mc/`); several versions: `--version 26.3,1.8` |
| `npm run dev` | The application in development (electron-vite). `MAS_DEV_PAGE=components` opens the components page, `MAS_DEV_PAGE=app` the whole window on the simulated engine |
| `npm run build` | Builds the application (`apps/desktop/out/`) |
| `npm run test:ui` | Playwright interface tests on the development pages (needs Chrome or Edge) |
| `npm run test:e2e` | Playwright end-to-end tests of the Electron application with the fake agent; `MAS_PERF_COUNTS=none` skips the 5,000-element explorer measurement |
| `npm run perf:explorer`, `npm run perf:core` | Performance measurements of the explorer and of the engine (machine at rest) |
| `npm run dist`, `npm run dist:dir` | Builds the NSIS installer (`apps/desktop/dist/`), or only the unpacked app |
| `npm run test:packaged` | Builds `win-unpacked` and runs the Playwright tests of the real package |
| `npm run test:update` | Local beta.1 → beta.2 update trial on `127.0.0.1` with a test key |
| `npm run release:<step>` | Release chain run from the maintainer's PC: `prepare`, `keys`, `build-info`, `sign`, `verify`, `inspect`, `notes`, `export`, `publish`; see [`docs/RELEASE_GUIDE.md`](docs/RELEASE_GUIDE.md) |

A fresh clone has no capture agent jar: run `npm run agents:build` before `npm run dist`.

## 6. Git

- Work on a branch from `main` (`feature/…`, `fix/…`); never commit directly to `main`.
- Commit messages in English: `Zone: sentence that describes the behaviour obtained`. Zones:
  `Core`, `Agent`, `Desktop`, `CLI`, `SDK`, `Contracts`, `Docs`, `CI`, `Release`, `Deps` (Dependabot).
- Before each commit: `npm run check`, `git status`, `git diff --staged`.
- Never `push --force` to `main`, never rewrite pushed history, never `--no-verify`.
- **GitHub Actions is not used** (D-132): the workflows in `.github/workflows/` are kept but
  disabled. Checks run locally (`npm run check`, `npm run check:all`); releases are published from
  the maintainer's PC ([`docs/RELEASE_GUIDE.md`](docs/RELEASE_GUIDE.md)).
- Work inside the repository folder only; local trial data goes to `.mas-data/` (ignored by Git).

## 7. Interface: two permanent rules

1. **No focus outline, ever** (click, touch, keyboard, dark and light):
   `:focus, :focus-visible { outline: none; }`, `html { -webkit-tap-highlight-color: transparent; }`,
   and no replacement indicator.
2. **No internal scrolling, ever**: only the page scrolls (exception: the navigation rail). Shrink,
   wrap onto lines, then stack. An automatic test checks it from 280 to 900 px per component and at
   375, 768, 1024, 1280 and 1440 px per screen.

Details and other rules: [`docs/UI_DESIGN.md`](docs/UI_DESIGN.md).

## 8. Language

Everything is in English (D-134): documentation, code, comments, commits, script output and the
interface. The interface has a single locale, `en`; every string still lives in the translation
files of `apps/desktop/src/renderer/i18n/locales/en/`, never hard-coded.

## 9. Where to find what

| Need | Document |
|---|---|
| Features and priorities | [`docs/PRODUCT_SPEC.md`](docs/PRODUCT_SPEC.md) |
| Using the application | [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) |
| Architecture | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) |
| Decisions and risks | [`docs/TECHNICAL_DECISIONS.md`](docs/TECHNICAL_DECISIONS.md) |
| Rendering | [`docs/RENDERING_GUIDE.md`](docs/RENDERING_GUIDE.md) |
| Agent protocol | [`docs/AGENT_PROTOCOL.md`](docs/AGENT_PROTOCOL.md) |
| Minecraft versions | [`docs/VERSION_COMPATIBILITY.md`](docs/VERSION_COMPATIBILITY.md) |
| Adding a Minecraft version, maintenance | [`docs/MAINTENANCE.md`](docs/MAINTENANCE.md) |
| Export format and integration | [`docs/ASSET_FORMAT.md`](docs/ASSET_FORMAT.md) |
| Interface | [`docs/UI_DESIGN.md`](docs/UI_DESIGN.md) |
| Tests (development copy only, D-135) | `docs/TEST_PLAN.md` |
| Publishing | [`docs/RELEASE_GUIDE.md`](docs/RELEASE_GUIDE.md) |
| Building from source, contributing | [`CONTRIBUTING.md`](CONTRIBUTING.md) |
| What is planned | [`ROADMAP.md`](ROADMAP.md) |

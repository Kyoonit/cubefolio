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
| I-8 | **No hidden failure.** Nothing is "done" without a check actually run: `npm run check`, `npm test`, a build, a trial in the application (D-137, D-138). |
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
docs/  scripts/
```

Three contracts, and only three: window ⇄ engine IPC (`packages/contracts`), engine ⇄ agent
protocol ([`docs/AGENT_PROTOCOL.md`](docs/AGENT_PROTOCOL.md)), export format
([`docs/ASSET_FORMAT.md`](docs/ASSET_FORMAT.md)). Details:
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Reasons:
[`docs/TECHNICAL_DECISIONS.md`](docs/TECHNICAL_DECISIONS.md).

## 4. Development rules

1. **Inspect before changing.** Read the code involved and the Git state first.
2. **No needless rewrites.** Targeted fixes rather than rebuilding a module.
3. **No fake data in production.** The fake agent and synthetic images are for the development
   pages and the build on the fake agent only.
4. **Check for real.** Run `npm run check`, build what you changed and try it in the application
   (with the real game for rendering). Quote the output of the commands you ran.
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

The test suite is light and local (D-138, amending D-137): Vitest for the pure logic of the contracts, the
core and the window, Playwright on the development pages (simulated engine, installed Microsoft Edge, no game
data) for the layout rules. The old suites remain only in the archived private repository
`Kyoonit/minecraft-asset-studio`. Rendering with the real game stays a manual trial. A change is checked with
`npm run check`, `npm test`, a build, and a trial in the application.

| Command | Effect |
|---|---|
| `npm run check` | Lint, types, repository hygiene, Markdown links, and `electron-builder.yml` against `apps/desktop/src/shared/product.ts` (`product:check`, D-143). **Run before every commit** (and `npm test` when logic or layout changed). |
| `npm test` | `npm run test:unit` (Vitest: `packages/*/test`, `apps/desktop/test/unit`, `scripts/test`) then `npm run test:layout` (Playwright, Edge, `apps/desktop/test/layout`: no internal scroll, no broken word, no missing key, no focus outline). Local only; reports in `test-results/` (ignored by Git) |
| `npm run test:unit`, `npm run test:layout` | One half of `npm test` each |
| `npm run typecheck` | `tsc --build` on every package |
| `npm run lint`, `npm run format` | ESLint (no warning tolerated) then `prettier --check`; `format` rewrites with Prettier |
| `npm run hygiene:check` | Refuses jars, images outside the allow-list, large files, secret patterns |
| `npm run docs:check` | Every relative link of the tracked Markdown files resolves |
| `npm run schemas:build` | Regenerates the JSON schemas of `packages/contracts/schemas/`; run it after changing a schema |
| `npm run agents:build` | `gradlew build` of each capture agent build (needs JDK 25), then `agents/dist/agents.json` |
| `npm run mas -- <command>` | The command line in development; see [`packages/cli/README.md`](packages/cli/README.md) |
| `npm run dev` | The application in development (electron-vite). `MAS_DEV_PAGE=components` opens the components page, `MAS_DEV_PAGE=app` the whole window on the simulated engine |
| `npm run build` | Builds the application (`apps/desktop/out/`) |
| `npm run dist`, `npm run dist:dir` | Builds the NSIS installer (`apps/desktop/dist/`), or only the unpacked app |
| `npm run release:<step>` | Release chain run from the maintainer's PC: `prepare`, `keys`, `build-info`, `sign`, `verify`, `inspect`, `notes`, `publish`; `test-feed` serves a local update feed with faults for update trials (D-151); see [`docs/RELEASE_GUIDE.md`](docs/RELEASE_GUIDE.md) |
| `npm run release:agents -- <appVersion> [--yes]` | Publishes an agents pack (new capture agents) on the release of an application version already out (D-247); a dry run without `--yes`. See [`docs/RELEASE_GUIDE.md`](docs/RELEASE_GUIDE.md), section 6.2 |

A fresh clone has no capture agent jar: run `npm run agents:build` before `npm run dist`.

## 6. Git

- Work on a branch from `main` (`feature/…`, `fix/…`); never commit directly to `main`.
- Commit messages in English: `Zone: sentence that describes the behaviour obtained`. Zones:
  `Core`, `Agent`, `Desktop`, `CLI`, `SDK`, `Contracts`, `Docs`, `CI`, `Release`, `Deps` (Dependabot).
- Before each commit: `npm run check`, `git status`, `git diff --staged`.
- Never `push --force` to `main`, never rewrite pushed history, never `--no-verify`.
- **GitHub Actions is not used** (D-132): the repository has no workflow. Checks run locally
  (`npm run check`); releases are published from the maintainer's PC ([`docs/RELEASE_GUIDE.md`](docs/RELEASE_GUIDE.md)).
- Work inside the repository folder only; local trial data goes to `.mas-data/` (ignored by Git).

## 7. Interface: two permanent rules

1. **No focus outline, ever** (click, touch, keyboard, dark and light):
   `:focus, :focus-visible { outline: none; }`, `html { -webkit-tap-highlight-color: transparent; }`,
   and no replacement indicator.
2. **No internal scrolling, ever**: only the page scrolls (exception: the navigation rail). Shrink,
   wrap onto lines, then stack. Check it on the development pages (`npm run dev`) from 280 to 900 px
   per component and at 375, 768, 1024, 1280 and 1440 px per screen.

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
| Publishing | [`docs/RELEASE_GUIDE.md`](docs/RELEASE_GUIDE.md) |
| Building from source, contributing | [`CONTRIBUTING.md`](CONTRIBUTING.md) |
| What is planned | [`ROADMAP.md`](ROADMAP.md) |

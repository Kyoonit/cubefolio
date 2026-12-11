# Security

## Reporting a vulnerability

Please report security problems **privately**, through GitHub's private vulnerability reporting:
open the repository's **Security** tab, then click **Report a vulnerability**. Only the maintainer
sees the report. Never report a vulnerability in a public issue, a pull request or a discussion,
and never paste a secret, a token or a log containing a token anywhere.

## Non-negotiable rules

| Topic | Rule |
|---|---|
| Secrets | No token, password, private key or certificate in Git, in the code or in the distributed application. The update signing key lives outside the repository, on the maintainer's machine, in a file named by `MAS_UPDATE_SIGNING_KEY_FILE`; no GitHub secret holds it (D-132). |
| Microsoft accounts | The application never asks for a password and never reads another launcher's session files (`launcher_accounts.json`, etc.). In version 1, no sign-in is needed (decision D-06): the game is launched with an offline profile (player `MAS`, dummy access token `0`). |
| Game licence | No game is downloaded or launched before the user has declared owning Minecraft: Java Edition (D-36, section "Ownership declaration"). |
| Game files | Never in the repository or in the installer. Downloaded only from the official servers of the whitelist, with the SHA-1 checksum verified before the file gets its final name (section "Downloads"). |
| User's Minecraft installation | Never opened for writing, never modified. Everything happens in the application's data folder: store, Mojang's Java runtimes (never the system Java) and isolated instances. |
| Minecraft process | Launched without a shell, with a single-use session token, local connection on `127.0.0.1` only, no port open on the network. The process tree is killed at the end or on failure; no orphaned Java (D-33). |
| Electron interface | `contextIsolation` on, `nodeIntegration` off, `sandbox` on, typed IPC channel validated by schema, no remote URL loaded in the window (details and proofs: section "Application window"). Electron fuses set at packaging (section "Updates, releases and packaging"). |
| Updates | Downloaded only from the GitHub Releases of this repository (`Kyoonit/cubefolio`). Ed25519 signature verified before the version is offered, SHA-512 verified before installing, never installed during an engine operation (section "Updates, releases and packaging" and `docs/RELEASE_GUIDE.md`). Capture agents published for an installed version (D-247): same key, same release, every jar's SHA-256 and size checked before use and at every start (section "Capture agents packs"). |
| File paths | Every write goes through a function that refuses to leave the allowed folder (library, application data). Names coming from the game or from a resource pack are sanitized. A collection's display name becomes its folder name only through `collectionFolderName` (forbidden and control characters replaced, Windows device names, leading spaces and trailing dots or spaces, 64 characters at most), and the folder is then joined by `safeJoin` (D-139). |
| Archives | Every `.jar` or `.zip` read refuses entries whose path leaves the target folder (zip slip) and caps the uncompressed size (section "Archives"). |

## Downloads

A single network access point in the engine: the `Downloader`
(`packages/core/src/minecraft/download.ts`).

**Allowed hosts** (`OFFICIAL_HOSTS`, `minecraft/officialHosts.ts`), compared by exact name, never by
suffix:

| Source | Hosts |
|---|---|
| Mojang | `piston-meta.mojang.com`, `piston-data.mojang.com`, `launchermeta.mojang.com`, `launcher.mojang.com`, `libraries.minecraft.net`, `resources.download.minecraft.net` |
| Fabric | `meta.fabricmc.net`, `maven.fabricmc.net` |
| Ornithe (loader for 1.8, chosen in wave 01) | `meta.ornithemc.net`, `maven.ornithemc.net` |
| NeoForge (loader for NeoForge mods, wave U6C, D-233) | `maven.neoforged.net` |

These eleven hosts and no others (D-37): the first ten are exactly the ones that real installations
of 26.3 and 1.8 contact, and `maven.neoforged.net` is the one host a real NeoForge installation adds. A new host (another loader, another repository) is added only through a reviewed change
to `officialHosts.ts`, never at run time.

**Rules applied to every request** (`assertOfficialUrl`):

- `https` only; a URL carrying a user name, a password or an explicit port is refused
  (`DisallowedHostError`);
- redirects are followed by hand, 5 at most; each step goes through the check again: an official
  server cannot redirect to another host;
- a file is first written to `<name>.part`; an interruption keeps it, and the next attempt resumes
  where it stopped (`Range`), or starts over if the server ignores resuming or answers with an
  inconsistent range;
- size then SHA-1 verified **before** renaming to the final name; a wrong checksum deletes the
  `.part` and moves on to the next attempt. A file without a known SHA-1 is never installed
  (`MissingChecksumError`, D-31);
- at most 3 attempts per URL, then the next URL; a 404 error moves straight to the next one;
- a file already present is kept only with the right size and the right SHA-1; otherwise it is
  deleted and downloaded again;
- free disk space checked per volume before any request (256 MiB margin).

**Documents without a published checksum.** The version manifest, the list of Java runtimes and the
loader profiles come with no checksum from their publishers. They are read over `https` from the
official hosts, capped at 16 MiB, and validated by schema before use. The files they point to
(version files, jars, libraries, runtimes) are, for their part, verified by SHA-1.

**Capture agents.** The jar copied into the instance is verified against the SHA-256 and size
recorded in `agents/dist/agents.json`; the copy is verified again.

## Archives

`packages/core/src/platform/archive.ts` (`yauzl` library):

- every entry name goes through `safeJoin`, even an entry excluded from extraction; the final target
  through `safeJoinReal` (a link already on disk cannot lead out of the folder);
- symbolic links, special files and encrypted entries are refused;
- limits are counted on the bytes actually uncompressed, not on the announced sizes: by default
  20,000 entries, 256 MiB per entry, 1 GiB in total (Minecraft natives: 500 entries, 64 MiB,
  256 MiB);
- the first dangerous entry stops the whole extraction; every file written is written atomically.

## Session and agent

- Server bound to `127.0.0.1`, port chosen by the system. A connection that is not the session's
  agent (wrong token, a first line that is not a `hello`, silence beyond 10 s, disconnection before
  the `hello`) is closed without ever receiving the token, and the server keeps listening until a
  valid `hello`, within `helloMs`; at most 8 connections wait for their `hello` at once. It stops
  listening at the first valid `hello`; only an agent that presents the right token but no common
  protocol version makes the session fail. A wrong token is still reported to the agent (fatal
  error `invalid_token`) and to the log; on the session side it leads to `hello_timeout`, not to a
  more precise error.
- A 32-byte random token per session, compared in constant time. The session log (`session.log`)
  replaces every occurrence of the token with `[redacted]`, including in the agent's `log` and
  `error` messages; no engine log writes the game's command line.
- Without `mas.port` or `mas.token`, the mod does nothing: copied by mistake into another
  installation, it connects to nothing.
- Game process launched without a shell: no argument is interpreted.
- A single session at a time per instance (`instance.lock`); the instance's `mods/` folder is
  emptied and then receives only the verified agent jar.

## Ownership declaration

Before the first installation or the first launch, the command line refuses to act until the user
has declared owning Minecraft: Java Edition. The `--accept-license-ownership` option
(`mas versions install`, `mas session smoke`, `mas render run`, `mas bench render`,
`mas update preview` and `mas collection regenerate`) records the declaration once, in the
`settings.json` shared with the application: `licenseOwnership` = `{ acceptedAt, via: "cli" }`. The
application records it through its window (`via: "desktop"`). No online check: it is a declaration
by the user (D-06, D-36).

## Application window

Settings in place in `apps/desktop/src/main/` and `src/preload/`. The "Proof" column names the
tests that checked each rule until they were retired (D-137): "unit test" is a Vitest test of
`apps/desktop/test/`, "e2e test" a Playwright test of the real Electron application on the `e2e`
build with the fake agent. These tests no longer exist in this repository; they are kept in the
archived private repository `Kyoonit/minecraft-asset-studio` (commit 01b9ab9). Today the rules are
enforced by the code listed in "Where" and by `npm run check` (lint and types); none is re-proved
automatically: the light local suite of D-138 (`npm test`) checks pure logic and the window's
layout on the simulated engine, not these settings.

| Setting | Where | Proof (until D-137) |
|---|---|---|
| `contextIsolation: true`, `sandbox: true` (and `app.enableSandbox()` before `ready`), `nodeIntegration`, `nodeIntegrationInWorker` and `nodeIntegrationInSubFrames` off, `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`, `navigateOnDragDrop`, `experimentalFeatures` and `enableWebSQL` off, `safeDialogs`, `devTools` in development only | `security.ts` (`windowWebPreferences`), `index.ts` | Unit test `security.test.ts` ("isolate, sandbox and strip the renderer"). E2e test "the window is isolated and sandboxed, without Node": reads back the `webPreferences` of the launched window, checks that the developer tools do not open, that the renderer process is sandboxed by the system (Windows, macOS) and that no Node global (`require`, `process`, `Buffer`, `ipcRenderer`…) exists in the page |
| Navigation refused (`will-navigate`, `will-redirect`) outside the window's entry pages | `security.ts` (`hardenWindowContents`, `isAllowedNavigation`) | `security.test.ts` ("allow a navigation only to an entry page of the window", "refuse navigation, redirects, new windows and webviews"); e2e test "navigation and new windows are refused": the page address does not change |
| `window.open` refused (`setWindowOpenHandler` → `deny`) and `<webview>` refused, for every window created (`web-contents-created`) | `security.ts` (`hardenAnyContents`), `index.ts` | `security.test.ts` (same test); e2e test "navigation and new windows are refused": `window.open` returns `null`, a single window stays open |
| A single permission granted: writing to the clipboard (`clipboard-sanitized-write`, used by the copy buttons), only for the main frame of an entry page; every other permission refused (request, check, devices); no download; no request outside the application: only the files of `out/renderer`, `data:`, `blob:`, `mas-asset:` and, in development only, `devtools:` and the local Vite server (http and ws, same host and same port) get through | `security.ts` (`hardenSession`, `isAllowedRequest`, `RequestPolicy.devTools`) | `security.test.ts` ("let through only the application files and the image protocol", "let the developer tools load in a development build only", "let through the development server in development only, on its port", "grant only clipboard writing, and only to the main frame of an entry page", "refuse every other permission, every download and every remote request"); the content policy e2e test tries remote requests (reserved `.invalid` names, nothing leaves the computer) |
| Production content policy: `default-src 'none'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data: mas-asset:`, `font-src 'self'`, `connect-src 'self'`, `base-uri`, `form-action` and `object-src` set to `'none'`; no `eval` and no inline script | `contentSecurityPolicy.ts` (`PRODUCTION_CSP`), `meta` element of `src/renderer/index.html` | `security.test.ts` ("is the strict production policy in index.html" compares the page with the code); e2e test "the content security policy is the production one…": directives of the launched page identical, `eval`, inline code and remote requests blocked |
| Development policy (`npm run dev` only): adds `'unsafe-inline'` to scripts and styles (Vite preamble), `blob:` to images, `data:` to fonts, and the WebSockets `ws://localhost:*` and `ws://127.0.0.1:*`; no remote host | `contentSecurityPolicy.ts` (`DEVELOPMENT_CSP`, `replaceCsp`) | `security.test.ts` ("is loosened in development for Vite only, never towards a remote host"); the policy of `index.html` stays the production one |
| Protocol `mas-asset://collection/<collectionId>/<zone>/<path>.png`: only PNG images from the `LIBRARY`, `NEW`, `UPDATED` and `ARCHIVE` folders of a collection; segments `[A-Za-z0-9._-]` without `..`, without a Windows device name, without user name, port, query or fragment; path resolved by `realpath` (`safeJoinReal`) and kept inside the collection's folder; GET method only; empty 403, 404 or 503 (engine unavailable) responses, `nosniff` | `assetProtocol.ts`, registered by `index.ts` | `assetProtocol.test.ts` on real folders (addresses, outgoing link → 403, link to something other than an image → 403, unknown collection → 404, engine missing → 503, headers); e2e test "mas-asset:// refuses every way out of a collection": traversals and POST refused, image not loaded in the window |
| IPC commands validated on both sides: the main process router accepts only the main window, checks the envelope, the command then the payload before any processing, and the result of a `main` command; the engine (utility process) validates every message it receives again, refuses unknown commands or those reserved for the main process, and checks its results; the window validates the response too | `ipcRouter.ts`, `engineHost.ts`, `src/engine/`, the window's IPC client | `ipcRouter.test.ts` (other sender, unknown command, invalid payload refused before the engine); `test/engine/protocol.test.ts` (envelope, unknown command, invalid payload, invalid result); `engineHost.test.ts` (result outside the schema → `invalid-result`); `test/renderer/ipc/ipcClient.test.ts`; e2e test "window.mas is the only bridge…" (unknown command and invalid payload refused on the launched application) |
| Preload surface: `window.mas` = `invoke`, `on`, `protocolVersion`, frozen object; `ipcRenderer` never reaches the page; the bridge does not import zod | `src/preload/index.ts`, `bridge.ts` | `test/preload/bridge.test.ts` ("exposes the protocol version, invoke and on, and nothing else", "stays free of zod"); e2e test "window.mas is the only bridge, frozen…": keys, freezing, no added global that looks like Node or Electron |
| Single instance (`requestSingleInstanceLock`, lock in the configuration folder): a second launch exits and brings the first window back | `index.ts` | E2e test "a second launch exits and brings the first window back" (no unit test) |
| Library folder coming from the window (`library.init`, `library.setFolder`) refused (`folder-refused`) if it is a network or device path (UNC, `\?`), a drive root, the user's `.minecraft` folder (or its Linux and macOS equivalents) or a folder inside it, or the application's configuration and data folders; the real path is checked too (a junction to `.minecraft` is refused) | `src/engine/folderPolicy.ts`, `libraryCommands.ts` | `test/engine/folderPolicy.test.ts` (Windows and POSIX paths) |
| Window page crashed or frozen: reloaded once, then a native dialog; failure to load the entry page: native error dialog; closing requested while the page is dead and an operation is running: the question is asked by a native dialog | `src/main/pageHealth.ts`, `nativeDialogs.ts`, `index.ts`, `closeGuard.ts` | `test/main/pageHealth.test.ts`, `closeGuard.test.ts` |
| Engine in its own utility process, separate from the main process; the production engine refuses `testMode` (the fake agent exists only in the test build) | `engineHost.ts`, `src/engine/engine.ts` | E2e test "the engine runs in its own utility process"; `test/engine/protocol.test.ts` ("refuses a testMode it was not built for") |

## Updates, releases and packaging

### What the application checks before installing an update

1. **Ed25519 signature, before offering the version.** Each version file (`latest.yml`,
   `beta.yml`) has a `<file>.sig` signature in the release. The application rebuilds the signed
   message from what it expects (its product identifier and its channel) and from what
   `electron-updater` read (version, installer name, SHA-512), never from the fields copied into the
   `.sig`. A signature moved to another channel, another version, another product or another
   installer is refused. A missing signature means refusal.
2. **SHA-512 of the installer, before it can be installed.** The downloaded file is hashed again,
   and once more just before the installer starts, for "Install and restart" as for "Install when I
   close the application" (D-147: installing at exit is armed only after that second check); if it
   does not match, it is deleted and never run.
3. **Safeguard.** No installation during an engine operation or while a studio game client is
   still open.
4. **No token in the application.** It reads the public releases of this repository without
   credentials. The repository is written in one place, `apps/desktop/src/shared/product.ts`, and
   `npm run check` refuses an `electron-builder.yml` that disagrees (D-143).
5. **A mirror cannot add anything.** An optional mirror of the feed (`PRODUCT.updateMirror`, empty
   today) is tried only when GitHub cannot be reached or asks to wait; its files go through the same
   signature and SHA-512 checks (D-149).

**Release notes.** The notes shown in the window come from the channel file, which the signature
does not cover (D-144): someone able to change that file could change the text shown, never what is
installed. The main process parses them into a small tree (headings, paragraphs, lists, code, bold,
italic, links); the window draws it with React elements, never as HTML, and never receives an
address. A link is kept only if it is an absolute `https:` address without credentials; the window
shows its host and asks the main process to open link number N, which opens it in the system browser
(D-145, D-150).

Format details and reasons: `docs/TECHNICAL_DECISIONS.md`, D-100, D-102 and D-143 to D-152.

### Capture agents packs

New capture agents for an installed version (D-247) are read from the GitHub release of that very
version: `agents.json`, `agents.json.sig` and jars. Before anything is offered, the main process
checks the Ed25519 signature on a message it rebuilds itself (product, its own version, kind
`agents`, SHA-256 of the exact bytes of `agents.json`, its `generatedAt`), with the keys of the
updates; refuses agents not newer than those bundled and those in use, agents of a protocol it does
not speak, and an inconsistent or oversized list. Jars are copied from the installed agents when
identical, otherwise downloaded from `github.com` and GitHub's release-asset hosts only (exact names,
every redirect hop checked before it is contacted, never the mirror, each file within an idle timeout
and an overall deadline), and each is checked against its SHA-256 and size before it is written. A
pack is installed only on the user's click, under the application's data folder (never through a
link or junction; the clean-up never follows one). The engine restarts on it only when it works on
nothing: the engine itself refuses the restart while it answers a request, runs an operation or has
a game client open. The pack is checked again in full at every start of the application, and the
bundled agents are used when it fails; the engine is given the SHA-256 of the `agents.json` checked
and refuses any other manifest at each of its own starts, and each jar is checked against that
manifest before every launch.

### Signing keys

- Ed25519 key pair. The **public key** is in the code
  (`apps/desktop/src/main/updater/releaseKeys.json`); the application accepts **any key in the
  list**. Empty list: updates unavailable.
- The **private key** never enters the repository. `npm run release:keys` writes it to a file
  outside the repository (it refuses a path inside the repository) and does not display it. The
  maintainer keeps offline copies of it.
- **Planned rotation**: publish a version whose list contains both the old and the new key, signed
  with the old one; sign the following versions with the new one; remove the old one when the
  transition version is widespread enough.
- **Compromised key**: remove it from the list at once. An installation that has not yet received
  that version still accepts the old key: it stays exposed until it updates. An installation older
  than the rotation version does not know the new key and must be reinstalled by hand. Procedures:
  `docs/MAINTENANCE.md`, section 5.

### Release secrets

Releases are published from the maintainer's machine (D-132, `docs/RELEASE_GUIDE.md`): the private
key is read from a file outside the repository (`MAS_UPDATE_SIGNING_KEY_FILE`), and the GitHub
authentication of the signed-in `gh` CLI is used for the publish command only. No GitHub secret is
needed. The `release.yml` workflow stays in the repository but is disabled; if it were enabled
again, it would read the private key from the `UPDATE_SIGNING_KEY` secret in its signing step only,
publish with the automatic `GITHUB_TOKEN` (write access to this repository's contents, D-133), pin
its third-party actions by commit hash, and run only on `vX.Y.Z` and `vX.Y.Z-beta.N` tags.

### Electron fuses

Set at packaging by `apps/desktop/electron-builder.yml` (`electronFuses` section):

| Fuse | Value | Effect |
|---|---|---|
| `runAsNode` | off | The executable cannot be run as plain Node |
| `enableNodeOptionsEnvironmentVariable` | off | `NODE_OPTIONS` is ignored |
| `enableNodeCliInspectArguments` | off | Inspection options (`--inspect`) are ignored |
| `enableEmbeddedAsarIntegrityValidation` | on | `app.asar` is compared with its embedded checksum |
| `onlyLoadAppFromAsar` | on | The code is loaded from the archive only |
| `enableCookieEncryption` | on | Cookies are encrypted on disk |
| `grantFileProtocolExtraPrivileges` | **on, deliberately** | See below |

`grantFileProtocolExtraPrivileges` stays on because the window is loaded from a file
(`resources/app.asar/out/renderer/index.html`): measured, with this fuse off the load fails
(`ERR_FILE_NOT_FOUND`), because a `file://` page can read inside an `asar` archive only with this
privilege. Turning it off first requires serving the window through a dedicated protocol: this is
not done. Protection relies on the `webPreferences` and the guards of the previous section (no remote
page, strict content policy, navigation and requests refused). Until D-137, `npm run test:packaged` read back
the fuses of the real package; today they are set by the packaging configuration only.

### Package contents

`npm run release:inspect` (run by the release procedure, and in the `release.yml` workflow and the
`installer` job of `ci.yml`) refuses a package or an installer that contains a game file, a mod
loader, a Java runtime, the fake agent, the test entry point, or a `.jar` that is not an agent listed
with its checksum (invariant I-4).

### Update test builds

To try the chain without publishing anything, a build can be made with `MAS_UPDATE_TEST_CONFIG`
(test keys and a local feed). It accepts only those keys and an `http` address on `127.0.0.1` or
`localhost`, never the release keys. `build-info.json` marks it, and `release:verify` and
`release:inspect` refuse to publish it (D-103).

### Windows code signing

The installer is **not signed** (D-17): Windows SmartScreen warns at installation. The integrity of
updates does not depend on this choice (Ed25519 signature above). The release page shows the
SHA-256 of every file, which lets you check the downloaded file.

## Known limitations

- The token is passed on the game's command line (`-Dmas.token=…`): another program of the same
  user can read it during the session. It is valid for that session only and gives access only to
  that session's local server.
- `game.log` is the raw output of the game, unfiltered: open point, check during real-game tests
  that the game does not write its launch arguments there.

## Accepted risks (wave 11 security audit)

- **`GrantFileProtocolExtraPrivileges` fuse on.** Measured: with the fuse off, the window
  (`loadFile` of `resources/app.asar/out/renderer/index.html`) fails with `ERR_FILE_NOT_FOUND`,
  because a `file://` page reads inside an asar archive only with this privilege
  (`apps/desktop/electron-builder.yml`). It opens nothing more here: no remote URL is loaded,
  navigation and window opening are refused, the other fuses are compliant. To be reviewed if the
  window is one day served through a dedicated protocol.
- **Non-strict IPC schemas.** Unknown keys are accepted and a very deep object passes the window's
  validation. No observed effect: the engine commands are validated again by their schema on the
  engine side (D-75), the channel accepts only requests from the application's frame, and content
  coming from the window is never interpreted as code. Switching to `z.strictObject` would break
  compatibility between a window and an engine of neighbouring versions, for no gain as long as the
  engine validates again.
- **6 moderate `npm audit` vulnerabilities**, all in the build tools (minimatch,
  GHSA-g3hv-75wg-m249, through electron-builder); 0 in production, 0 high or critical. The proposed
  fix is an older major version of electron-builder. The inputs of these tools are under control
  (our own configuration files). Check: `npm audit --omit=dev` must return "found 0
  vulnerabilities"; `npm audit --audit-level=high` must show no high or critical severity. To be
  revisited at the next electron-builder update.

## Automated checks

- `scripts/check-repo-hygiene.mjs` (`npm run check`): refuses `.jar` files, images outside the
  allow-list, files larger than 1 MiB and secret patterns in tracked files.
- The CI workflow (`.github/workflows/ci.yml`, disabled since D-132; checks run locally) defines:
  `npm audit --audit-level=high`; a secret search by gitleaks in tracked files (binary verified by
  SHA-256); verification of the checksum of each `gradle-wrapper.jar` (`validate-wrappers`).
- Downloads, archives, locks and the session were tested without a real network or game until the
  tests were retired (D-137); today the safe functions of `platform/` enforce them.
- The light local suite (`npm test`, D-138) covers the pure logic of the contracts, the core and
  the window (including safe folder names and the rename journal) and the window's layout on the
  simulated engine; it does not re-prove the window's security settings.
- A full security audit was carried out in wave 11, before version 1.0.

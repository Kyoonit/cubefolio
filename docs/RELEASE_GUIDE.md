# Release guide

How a version of Cubefolio is built, signed and published to the GitHub Releases of
`Kyoonit/cubefolio`, and how the installed application updates itself. Every command in this guide
exists: the release chain lives in `scripts/release/` and runs through `npm run release:<step>`, with
the steps `prepare`, `keys`, `build-info`, `sign`, `verify`, `inspect`, `notes` and `publish`, and
`agents` for an agents pack (section 6.2).

**Status on 2 December 2026.** The production signing key is listed
(`apps/desktop/src/main/updater/releaseKeys.json`, key `57779a9999140090`), and the first release is
the pre-release `v1.0.0-beta.1` (D-131), built, signed and published from the maintainer's PC
(section 6): GitHub Actions is not used (D-132). The maintainer works in a clone of the public
repository itself; there is no other copy; the tests are a light local suite (`npm test`, D-138).

## 1. Overview (decisions D-133 and D-132)

```text
Kyoonit/cubefolio   (public: source code, issues, pull requests, GitHub Releases)
        │  main, tag vX.Y.Z or vX.Y.Z-beta.N
        ▼
Maintainer's Windows PC, in the project folder (a clone of Kyoonit/cubefolio)
  1. npm ci, npm run check, release:prepare
  2. builds the capture agents (Gradle)
  3. builds the application and the NSIS installer (npm run dist)
  4. inspects the package (nothing from the game, no fake agent)
  5. writes beta.yml, build-info.json and the dependency inventory (SBOM)
  6. signs the update files (Ed25519, key file outside the repository), writes SHA256SUMS.txt
  7. verifies everything above
  8. creates the release, uploads the installer and the update files, deletes the releases older
     than the two newest (GitHub CLI, GH_TOKEN for this one command)
        │
        ▼
GitHub Releases of Kyoonit/cubefolio   (two releases: installer, signed update files, notes)
        ▲
        │  HTTPS, no token
Installed application (electron-updater): checks, downloads, verifies, installs
```

The repository is written in one place in the code, `apps/desktop/src/shared/product.ts`
(`PRODUCT.releases`), and copied into the `publish` entry of `apps/desktop/electron-builder.yml`.
`npm run check` refuses an `electron-builder.yml` whose `appId`, `productName`, `artifactName` or
`publish` entry disagrees with `product.ts` (`npm run product:check`, `scripts/check-product.mjs`), and
a `PRODUCT.updateMirror` that is neither empty nor a plain `https` address ending with `/`.

Why the releases sit in a public repository: an installed application cannot read the releases of a
private repository without a token, and a token must never be shipped in the application (I-7). The
same public repository holds the code and the releases (D-133, which replaced the two-repository plan
of D-13).

The repository has no GitHub workflow (D-132, D-137): pushing a tag starts nothing. The disabled
workflows that described the same chain on a Windows runner remain in the archived private repository
`Kyoonit/minecraft-asset-studio`, should GitHub Actions be turned back on one day. No GitHub secret
exists today, and none is needed.

## 2. Maintainer's first steps

**Steps 1 to 5 were done by 2 December 2026, and step 6.1 is the first publication.** Do them in
this order; each one depends on the previous one.

1. **Public name (D-14): done.** The product is called Cubefolio; the name is written in
   `apps/desktop/src/shared/product.ts` (`PRODUCT.name`, `artifactName`, `releases.repo`,
   `appUserModelId`) and `apps/desktop/electron-builder.yml`. `appUserModelId`
   (`io.github.kyoonit.cubefolio`) and `appId` never change after the first release: they identify
   the installation and the updates of the applications already installed.
2. **Generate the signing key: done** (key `57779a9999140090`). Choose a path **outside the repository** (the script refuses a path
   inside the repository and a file that already exists):

   ```powershell
   npm run release:keys -- --out C:\path\outside\repo\update-signing-key.pem
   ```

   The script writes the private key to that file without printing it. It prints the public key, its
   id and the entry to copy.

3. **Paste the printed entry: done.** It goes into the `keys` array of
   `apps/desktop/src/main/updater/releaseKeys.json`, committed on a branch merged into `main`
   (section 5). This file holds public keys only. Each entry has exactly four fields: `keyId`,
   `publicKey`, `addedAt` (date `YYYY-MM-DD`) and `note` (`ReleaseKeysSchema` in
   `packages/contracts/src/release.ts`). The release scripts and the application read this file
   through the same function: a missing or extra field, a `keyId` that does not match its key or a
   duplicate key stops the scripts, and the application would then trust no key at all (D-108).
4. **Keep two offline copies** of the private key file, on two separate media (encrypted USB drive,
   password manager), and make no other copy: no GitHub secret holds one (D-132). The file written by
   the script stays where it is: publishing reads it through `MAS_UPDATE_SIGNING_KEY_FILE`
   (section 6). Rotation, compromise and loss: section 4.
5. **Check the GitHub CLI.** `gh auth status` must show an account allowed to write the releases of
   `Kyoonit/cubefolio`. Publishing borrows its token for one command (section 6); no other token is
   created.
6. **First public round** (D-131). Every publication is public: publish only when the maintainer
   decides to.
   1. `v1.0.0-beta.1`: version 1.0.0-beta.1 is already set everywhere, and its public notes are the
      `[1.0.0-beta.1]` section of `CHANGELOG.md`. Once the public key of step 3 is on `main`, tag
      (section 5) and publish by section 6.

      The pre-release is then online. Download it from the Releases page, install it, then choose
      **Settings → Updates → Channel: Beta** in the installed application. A fresh installation is on
      the `stable` channel, which never offers a pre-release: without this choice, beta.2 would never
      be offered.

   2. `v1.0.0-beta.2`: on a branch from `main`, a minimal visible change and its public section
      `[1.0.0-beta.2]` in `CHANGELOG.md`, committed; then `npm run release:prepare -- 1.0.0-beta.2`
      (version commit), merge and tag `v1.0.0-beta.2` (section 5), and section 6. The
      application installed in beta.1 must offer the update, download it, verify it, install it and
      restart.
   3. `v1.0.0` stable: the `[1.0.0]` section rewritten for the public, then sections 5 and 6.

To try the chain without publishing anything, run every step of section 6 except `release:publish`,
or `release:publish` without `--yes`, which only prints what it would do.

## 3. Files of a release

The list is written once, in `scripts/release/lib/releaseFiles.mjs`. Signing, verification and
publication all read it. **A release holds only the installer and the files the updater reads**
(D-136): publication uploads these files, never the whole build folder (which also holds the
unpacked application), and removes any other file from the release (a screenshot, a build record).
The one exception is an agents pack, attached to the release afterwards (section 6.2, D-247):
publication keeps `agents.json`, `agents.json.sig` and the jars, as long as the pack still works
with the installer published.

| File | Published | Role |
|---|---|---|
| `<Product>-Setup-X.Y.Z.exe` | yes | NSIS installer (today `Cubefolio-Setup-X.Y.Z.exe`) |
| `<Product>-Setup-X.Y.Z.exe.blockmap` | yes | Differential download |
| `latest.yml` | yes (stable) | Update file of the `stable` channel: version, file, SHA-512, release notes of every version |
| `latest.yml.sig` | yes (stable) | Ed25519 signature of `latest.yml` |
| `beta.yml` | yes | Update file of the `beta` channel |
| `beta.yml.sig` | yes | Ed25519 signature of `beta.yml` |
| `build-info.json` | no | What was built: commit, date, tool versions, agent fingerprints, update keys and feed accepted |
| `sbom.cdx.json` | no | Dependency inventory (CycloneDX format) |
| `SHA256SUMS.txt` | no | SHA-256 checksums of all the other files |

The last three stay in the build folder as the maintainer's record of the build: `release:verify`
checks them. For users, the release page shows the SHA-256 of each published file next to its name.

**Two releases at most** (D-136). After publishing, `release:publish` deletes every published
release but the two newest; their tags stay, so the source of every version remains in Git. The
installed application only ever reads the latest release. A user still on the previous version gets
a differential download (its blockmap is in the release kept); an older one downloads the whole
installer, which electron-updater does by itself when the old blockmap is missing.

- A **stable** release carries `latest.yml` **and** `beta.yml` (with their signatures): a user of the
  beta channel is thus offered the next stable version (D-104).
- A **beta** release carries only `beta.yml`.
- `electron-builder` (`github` provider) writes only `latest.yml`, even for a beta.
  `npm run release:build-info` writes `beta.yml`, a byte-for-byte copy of `latest.yml`. For a beta,
  the `latest.yml` left in the folder is not part of the release: it is neither signed nor
  published.
- The release notes are the matching section of `CHANGELOG.md` (`npm run release:notes`). A beta
  without its own section uses the section of `X.Y.Z`. They are the body of the GitHub release.
- **The update files also carry the notes of every version** (wave U2). Since only two releases
  stay on GitHub, the installed application cannot read there the notes of the versions between its
  own and the latest. `release:build-info` therefore writes into `latest.yml`, then copies into
  `beta.yml`, one top-level line

  ```yaml
  releaseNotes: [{"version":"1.0.1","note":"<Markdown of the section>"}, {"version":"1.0.0","note":"…"}]
  ```

  in JSON form, which is valid YAML and pure ASCII (other characters are written `\uXXXX`):
  electron-updater reads it with the rest of the file, and its GitHub provider then no longer asks
  GitHub for notes. It holds the `CHANGELOG.md` section of each release version (`## [X.Y.Z…]`;
  `[Unreleased]` and other headings are left out), newest first, the version built first (its own
  section, or `X.Y.Z` for a beta without one), never a version newer than it. It stops at 40
  versions or 96 KiB of notes (`FEED_NOTES_LIMITS`, `packages/contracts/src/release.ts`): older
  versions are left out, never one in the middle. A version without its section stops the step;
  only a test build (section 7.2) of such a version takes the `[Unreleased]` section. Running the
  step again replaces the line. The signature covers the version, the installer and its SHA-512
  only (D-100), not the notes; `release:verify` checks that the line is readable, newest first and
  starts with the version built.

The installer contains the application and the capture agents (our own code). It contains **no
Minecraft file**, no mod loader and no Java runtime: all of that is downloaded from the official
sources on first use. `npm run release:inspect` checks it (section 9).

## 4. The signing key

Decision D-100. Every update file of a release is signed with an Ed25519 key.

- **Public key**: in the application's code, `apps/desktop/src/main/updater/releaseKeys.json`. An
  installed application accepts the keys listed in the `releaseKeys.json` **of its own version**: an
  update is accepted only when it is signed by a key the installed version already knows. An empty
  list makes updates unavailable (`no-release-key`).
- **Private key**: one PEM file outside the repository, written by `npm run release:keys`, plus two
  offline copies on separate media (section 2, step 4). Never in the repository, a log, an issue, a
  conversation or a GitHub secret. `npm run release:sign` reads it from the file named by
  `MAS_UPDATE_SIGNING_KEY_FILE` and never prints it. (`sign.mjs` also accepts the PEM text itself in
  `UPDATE_SIGNING_KEY`, the form the disabled workflow would use; set only one of the two, or it
  stops.)
- **GitHub token**: none is stored. `release:publish --yes` reads `GH_TOKEN`, set for that one command
  from the GitHub CLI already signed in on the PC (`gh auth token`). The installed application holds
  no token: it reads the public repository without credentials.

Losing the private key, seeing it compromised, or changing it as a precaution: sections 4.1 to 4.3,
and the rotation rule in `docs/TECHNICAL_DECISIONS.md` (D-100).

### 4.1 Planned rotation (the key is sound, you want to change it)

1. Generate the new pair outside the repository:
   `npm run release:keys -- --out C:\path\outside\repo\new-key.pem`.
2. Add the printed entry to `releaseKeys.json` **without removing the old one**. Publish a version N
   with this list of two keys, **signed by the old key** (`MAS_UPDATE_SIGNING_KEY_FILE` still names
   the old key).
3. Point `MAS_UPDATE_SIGNING_KEY_FILE` to the new key and sign the following versions with it.
4. When N is widespread enough, remove the old key from the list, in a version signed by the new
   one. An installation older than N does not know the new key: it refuses the update and must be
   reinstalled by hand.
5. Keep two offline copies of the new key, then destroy the old one when nothing depends on it any
   more.

### 4.2 Compromised key (someone else may have read it), still in the maintainer's hands

1. Generate a new pair at once (4.1, step 1) and sign with it from now on
   (`MAS_UPDATE_SIGNING_KEY_FILE`).
2. Publish a version whose `releaseKeys.json` lists **only the new key**, signed by the new key.
   Installations that still trust the old key refuse this update, since they do not know the new
   one: they must be reinstalled by hand from the Releases page.
3. Other choice, if the compromise is judged limited (the key was read, but the repository was not
   reached): follow the planned rotation so that healthy installations move to the new key by
   themselves, then remove the old key **as soon as possible**. Until an installation has received
   that version, it accepts a file signed with the stolen key: the real risk also requires access to
   the repository's releases or to the user's network.
4. If the GitHub account may have been reached too, sign out its sessions and revoke its tokens on
   GitHub, then check that the releases of `Kyoonit/cubefolio` are exactly the ones that were
   published.

### 4.3 Lost key (no copy left)

Rotation is impossible: no version can be signed any more in a way that installed applications
accept. You must:

1. generate a new pair and list it in `releaseKeys.json`;
2. publish a new version signed by the new key;
3. reinstall it **by hand** on every PC (older installations refuse it).

The two offline copies exist to avoid this case.

## 5. Preparing a version

A version is prepared in the project folder, a clone of `Kyoonit/cubefolio` (D-137). The signing key
of section 2 must exist. Never work directly on `main`: the version commit goes through a branch.
The first time only, make the commits carry the maintainer's GitHub noreply address, so that no
personal address is published:

```powershell
git config user.email "<id>+<login>@users.noreply.github.com"
```

Then, for each version:

```powershell
git switch main
```

```powershell
git pull
```

```powershell
git switch -c release/v1.0.0
```

```powershell
npm run check
```

**Try it before the version commit.** Run `npm run check` and `npm test` (D-138), then build the agents and
the unpacked application, then try it with the real game.

```powershell
npm run agents:build
```

```powershell
npm run dist:dir
```

Start the application of `apps/desktop/dist/win-unpacked/`, then, on each supported version that the
changes touch: create a collection, look at the images, preview and integrate an update, export.
Write down what was tried and what failed; nothing is "done" without it (I-8).

```powershell
npm run release:prepare -- 1.0.0
```

`release:prepare` (`scripts/release/prepare.mjs`) requires a clean working tree. It sets the same
version in the `package.json` files of the root, `packages/contracts`, `packages/core`,
`packages/cli` and `apps/desktop` (the SDK keeps its own version, D-101), with the internal references
and `package-lock.json`. It checks that `CHANGELOG.md` has a section for this version, then creates
the commit `Release: version 1.0.0`. It creates neither a tag nor a release. `--dry-run` shows what
it would do without writing anything. Then merge the branch into `main`, tag it and push both:

```powershell
git switch main
```

```powershell
git merge --no-ff release/v1.0.0
```

```powershell
git tag v1.0.0
```

```powershell
git push origin main v1.0.0
```

The tag marks the commit that is built and published. Push it before publishing: the release that
`release:publish` creates is then attached to this tag, instead of a tag that GitHub would create
from the latest commit of `main` when the draft is published. Pushing a tag starts nothing (GitHub
Actions is disabled, D-132). Then build and publish this commit by section 6: the installer is built
from exactly the source the public repository shows.

## 6. Manual publication from the maintainer's PC

**The publication route since 30 November 2026** (D-132: GitHub Actions is not used). It runs on the
maintainer's Windows PC, with the tools of `CONTRIBUTING.md` (Git, Node.js 24, JDK 25) and the GitHub
CLI signed in. The private key is read from a file **outside the repository**, named by
`MAS_UPDATE_SIGNING_KEY_FILE`. The version is the one already prepared by `release:prepare` and
present in the `package.json` files. Every command below runs in the project folder, on the
tagged commit of `main` (section 5), with a clean working tree (`git status` shows nothing to
commit): `release:verify` refuses a build made from a tree with uncommitted changes. The manual trial
of section 5 is done.

```powershell
npm ci
```

```powershell
npm run check
```

```powershell
npm run agents:build
```

```powershell
npm run dist
```

`dist` and `dist:dir` first write `apps/desktop/resources/licenses/THIRD_PARTY_NOTICES.txt` (licence
notices of the packages actually shipped, `scripts/release/generateNotices.mjs`, ignored by Git);
`release:inspect` refuses a package without it. The file also lists the third-party libraries the
capture agents carry (Gson 2.2.4 in the agents of 1.0 to 1.5.2, with the Apache-2.0 text kept in
`scripts/release/licenses/`); `scripts/test/agentNotices.test.ts` fails when an adapter bundles a
library the list does not declare (D-209).

The package inspection (nothing from the game, no image, no Java runtime, no test engine or fake
agent, the jars of `agents.json` and only those):

```powershell
npm run release:inspect -- apps/desktop/dist/win-unpacked --installer apps/desktop/dist/Cubefolio-Setup-1.0.0.exe
```

It must end with "Inspection passed". `release:publish` does not run it again: do not skip this
step.

```powershell
npm run release:build-info
```

```powershell
$env:MAS_UPDATE_SIGNING_KEY_FILE = "C:\path\outside\repo\update-signing-key.pem"
```

```powershell
npm run release:sign
```

```powershell
npm run release:verify -- --tag v1.0.0
```

The notes that will be published can be read first: `npm run release:notes -- 1.0.0` prints the
`CHANGELOG.md` section of the version.

Then the publication, in two stages. Without `--yes`, `release:publish` only **prints its plan**
(a dry run: nothing is verified, created or uploaded):

```powershell
npm run release:publish -- 1.0.0
```

After reading the plan, put the token of the GitHub CLI signed in on this PC in `GH_TOKEN` (nothing
is printed), then publish for real:

```powershell
$env:GH_TOKEN = gh auth token
```

```powershell
npm run release:publish -- 1.0.0 --yes
```

- `release:publish --yes` refuses to start if `MAS_UPDATE_TEST_CONFIG` is set: a test build (D-103)
  is never published. Its verification is always the production one, whatever the environment.
- `release:publish --yes` runs the verification again, extracts the notes from `CHANGELOG.md`,
  creates the release in `Kyoonit/cubefolio` as a draft if it does not exist (a pre-release for a
  beta), titled `Cubefolio X.Y.Z` or `Cubefolio X.Y.Z Beta N`, uploads **only** the published files
  of section 3 that it lacks, removes any other file from the release but those of an agents pack
  that still works with this installer (section 6.2), checks that they are all there, then publishes the draft. Last, it deletes every published release but the two newest,
  keeping their tags (section 3, D-136); a draft is never deleted. It can be run again after any
  failure: what is already uploaded with the right size is not uploaded again.
- The key file and the token stay outside the repository. Close the PowerShell session afterwards, or
  clear both variables:

  ```powershell
  Remove-Item Env:GH_TOKEN, Env:MAS_UPDATE_SIGNING_KEY_FILE
  ```

Check afterwards:

1. the Releases page of `Kyoonit/cubefolio` shows two releases at most, and the new one holds the
   published files of section 3 and nothing else;
2. an application installed in the previous version offers the update, installs it and restarts,
   with its settings, data and library intact.

### 6.1 README screenshots

The README shows the screenshots of `docs/images/` (`explorer.png`, `dashboard.png`,
`versions.png`, `collection.png`, `element.png`, `exports.png`, `settings.png`). They are the one
exception to I-4 (D-136): the icons they show were rendered by the game, but they are screenshots of
the application, a few hundred kilobytes in all. They are never release files (D-136).

To take them again, by hand since D-137: start the application, fill a library with the real game,
and photograph its window (English, a window of 1440 × 900, dark theme), one image per screen with
the names above. Use a library in a neutral folder: no personal path or user name may appear on
screen. Save them as PNG in `docs/images/`, keep them to a few hundred kilobytes in all
(`npm run hygiene:check` refuses large files) and commit them. The script that took them
automatically until D-137 remains in the archived private repository.

### 6.2 Agents packs

Decision D-247. An agents pack brings new capture agents to the users of a version that is already
released, without a new application release: the agent of a new Minecraft version, or a fixed
agent. Use it when only agents changed. When the application's own code changed too, make a normal
release (sections 5 and 6): its installer bundles the new agents. The users of that version get the
pack from **Settings > Updates**.

**What a pack is.** Three kinds of files, attached to the GitHub release `v<version>` beside its
installer:

- `agents.json`: the one of `agents/dist`, byte for byte, as `npm run agents:build` wrote it;
- `agents.json.sig`: its Ed25519 signature (format `mas.agents-signature`), made with the key of the
  update files (section 4). It covers the product, the application version, the SHA-256 of
  `agents.json` and its `generatedAt`;
- the jars that the installer of that version does not bundle. A jar with the same bytes as a
  bundled one, whatever its name, is never uploaded: the application copies it from its own
  installation.

**The bundle of the version.** `release:agents` reads what the installer of that version ships from
its build folder: `build-info.json`, whose `appVersion` must be the version given, and
`win-unpacked\resources\agents\agents.json`, which must list exactly the jars of `build-info.json`.
The default folder is `apps\desktop\dist`, which holds the last version built; give another folder
with `--dir`. A production pack refuses a test build (test keys or a generic feed).

**What is refused**, in the dry run too:

- a pack whose `generatedAt` is not later than the bundled one: run `npm run agents:build`;
- an agent that speaks no protocol version of the application. The check uses
  `SUPPORTED_PROTOCOL_VERSIONS` of the working tree: make the pack from a commit whose agent
  protocol is the one of the version;
- two agents for one Minecraft version in the same slot (the NeoForge slot, or the main one);
- one jar name listed with two SHA-256, a jar whose bytes are not the ones `agents.json` gives;
- a file over the limits the application reads (`AGENTS_PACK_LIMITS`,
  `packages/contracts/src/release.ts`).

**The commands.** Build the agents and try them for real first (`docs/MAINTENANCE.md`,
section 2.7). Without `--yes`, `release:agents` is a dry run: it reads no key, writes and uploads
nothing, and prints the tag and the repository, the `generatedAt` of the bundle and of the pack, the
Minecraft versions added and removed against the bundle, the agents changed (same version and slot,
another jar), the files to upload with their sizes, then the steps of `--yes`.

```powershell
npm run release:agents -- 1.0.0
```

After reading it, the key file and the token, then the pack for real:

```powershell
$env:MAS_UPDATE_SIGNING_KEY_FILE = "C:\path\outside\repo\update-signing-key.pem"
```

```powershell
$env:GH_TOKEN = gh auth token
```

```powershell
npm run release:agents -- 1.0.0 --yes
```

With `--yes`:

1. the signing key must be in `releaseKeys.json` **and** trusted by the application of that version
   (the `updateKeys` of its `build-info.json`): after a key rotation, an older version still trusts
   only the old key, and would refuse a pack signed with the new one;
2. it writes `.mas-data\release\agents-pack\<version>\` (`--out` for another folder), holding
   exactly the files to upload, then checks the signature again;
3. on the release, which must exist (publish the application first): it uploads the jars
   (`--clobber`), then `agents.json` and `agents.json.sig` together, so that a signed manifest never
   names a jar that is not there yet;
4. it removes the `.jar` files of the release that the pack does not upload (those of an earlier
   pack). Nothing else is ever removed;
5. it checks that every file is on the release with its size.

It can be run again after any failure. Clear both variables afterwards:

```powershell
Remove-Item Env:GH_TOKEN, Env:MAS_UPDATE_SIGNING_KEY_FILE
```

**What publication keeps.** `release:publish` run again on a version keeps `agents.json`,
`agents.json.sig` and every jar of its release, once it has checked that the pack still works with
the installer it publishes (the one of `--dir`, whose `win-unpacked` it reads): its `generatedAt`
later than the agents that installer bundles, and every jar it names either on the release with its
size or bundled by that installer. A pack that fails (a rebuilt installer with newer agents, or
without a jar the pack copies from it) stops the command before any change, with the reason. Then
either publish the installer the pack was made for, or add `--drop-agents-pack`: the pack's files
leave the release with the other stray files, and `release:agents` can make a new pack for this
installer. When the release itself is deleted (two releases at most, D-136), its pack goes with it.

**While the upload runs.** `--clobber` replaces one file after the other. A check made by an
installed application during the upload may see the new `agents.json` with the old signature, or
the reverse, or an old manifest whose jar was just removed: it refuses the pack and keeps its
agents. Its next check works.

## 7. Behaviour of the installed application

Decision D-102. The signature is always verified by the application, never by the repository.

| Situation | Behaviour |
|---|---|
| Start | If automatic checking is on (default: yes), first check about 10 seconds after start, then every 6 hours |
| "Check for updates" button | Immediate check, result shown even when there is nothing new |
| Update available | Discreet notification: installed version, available version, and the release notes of **every version since the installed one**, read from the update file (section 3), rendered from Markdown (a safe subset: headings, paragraphs, lists, `code`, emphasis; a link opens in the system browser, never in the window). A small indicator in the title bar, outside Settings, says when an update is available, ready to install, or did not finish. |
| Download | On the user's action, or automatic if the setting is on (default: no); progress visible in the activity bar |
| Stalled download | A watchdog stops a download that has received nothing for 60 s and starts it again at once, up to 3 times per download; then the error "stalled", retried on the network schedule below. What electron-updater's cache (section 7.1) really keeps across a restart: a **complete** download in `pending\` (reused without downloading again), and in a differential download the blocks that did not change, copied again from the cached installer of the installed version. It **never** keeps the partial bytes of a cut full download: that one starts again from its first byte. |
| Rate limits | 429, or 403 with `Retry-After` or `x-ratelimit-remaining: 0`: the error "rate-limited" with its own message, and no request at all (a manual check included) before the time the server gave (`Retry-After` in seconds or as a date, or `x-ratelimit-reset`), kept between 30 s and 24 h. A 429 without a time follows the network schedule. Another 403 is an update-file error. |
| Verification | Ed25519 signature of the update file, verified **before** the version is offered; SHA-512 of the installer recomputed **before** it can be installed, and again just before the installer starts, for "Install and restart" **and** "Install when I close the application"; a file that does not match is deleted, never launched. A missing signature means refusal. |
| Installation | "Install and restart": refused while an engine operation is running (generation, preview, integration, export…) or while a game client of the studio is not stopped. The application says which ones, keeps the request and offers it again at the end. Before launching the installer, it stops the engine and its game sessions. "Install when I close the application" installs when the user quits. Just before the installer runs, the application writes `updates\install-attempt.json` in its data folder (from, to, time, how). |
| Failed installation | At the next start, a version that did not change while `install-attempt.json` says an installation started means "the update did not finish": the application says so, shows the lines the installer wrote since then (`%LOCALAPPDATA%\<executable name>\logs\installer.log`, section 7.2) and a link to the release page. Settings, data and library are never touched. |
| Network or disk failure | Clear message, new check after 5 min, 15 min, 1 h, 3 h, then every 6 h. No blocking error. |
| Mirror | Optional second feed, `PRODUCT.updateMirror` in `product.ts`: **empty today** (decision T-3 of the major update plan). When set, it is tried only after a check of GitHub failed with a network error or a rate limit, and its files are verified with the same keys (`<mirror><channel file>.sig`): a mirror cannot offer anything the release key did not sign. |
| Signature, fingerprint or update-file error | No automatic retry: the error stays on screen until the next check |
| Channel | By default the installed version's: `beta` for a pre-release, `stable` otherwise; the other as a choice in Settings. A channel with no release yet is "nothing newer", not an error. `stable` never offers a pre-release. Changing channel forgets what the old one had offered. No downgrade: leaving `beta` for `stable` waits for a stable version higher than the installed one. The application compares versions itself (semver, pre-releases included) and offers only a strictly newer version, on top of electron-updater's `allowDowngrade=false` (D-108). |
| Data | Settings, data and library are never touched by an update |
| No release key | Empty key list (`releaseKeys.json`): updates are unavailable (`no-release-key`) |

### 7.1 The update cache

electron-updater keeps its files in `%LOCALAPPDATA%\@masdesktop-updater`: electron-builder names the
folder after the package of the application, `@mas/desktop`, made safe for a file name and followed
by `-updater`. It holds:

- `installer.exe`: a copy of the installer of the installed version, which the NSIS installer itself
  writes there at every installation. A differential download starts from it: the blocks that did
  not change are copied from this file, only the others are downloaded.
- `current.blockmap`: the blockmap of that installer, kept after an update downloaded differentially.
  Without it, electron-updater downloads the blockmap of the installed version from the release,
  which exists only while that release is one of the two kept (D-136); otherwise it downloads the
  whole installer.
- `pending\`: a downloaded update (the installer and `update-info.json`), and a `temp-…` file while
  a download runs. A download that fails is removed: only a complete download is ever reused.

The uninstaller does not delete this folder, even when the user asks to delete the settings and data
(D-106): it can keep an installer of about 120 MiB. It is deleted by hand.

### 7.2 Trying an update locally

A real update between two builds made on this PC, with nothing published (D-103). Everything below
runs in the project folder; nothing of it may ever be published (`release:verify` without a test
configuration and `release:publish --yes` refuse such a build).

**A separate identity.** The trial builds take another product name, application id and package
name, so that they install beside a real Cubefolio and never touch it: the same `appId` would make
the trial installer run the real installation's uninstaller, the same `productName` would replace
its install folder and its Start menu shortcut, and the same package name would share its update
cache, `%LOCALAPPDATA%\@masdesktop-updater`. These are electron-builder options on the command line
(`-c.…`); `electron-builder.yml` itself is not changed. The installer's file name stays
`Cubefolio-Setup-<version>.exe` (its `artifactName`), which the release scripts expect.

1. **A test key, outside the repository** (never in `releaseKeys.json`):

   ```powershell
   npm run release:keys -- --out C:\path\outside\repo\update-test-key.pem
   ```

2. **The test configuration**, `.mas-data\u2-trial\update-test.json` (ignored by Git; public keys and
   addresses only). `mirrorUrl` is optional: it makes the build try a second local feed after the
   first one failed with a network error or a rate limit. The application accepts only `http` on
   `127.0.0.1` or `localhost`.

   ```json
   {
     "publicKeys": ["<the public key printed by release:keys>"],
     "feedUrl": "http://127.0.0.1:45780/",
     "mirrorUrl": "http://127.0.0.1:45781/"
   }
   ```

3. **Two builds of two versions**, the one installed first (here 1.0.1) and the one offered (1.0.2).
   `MAS_UPDATE_TEST_CONFIG` must be set **before** `npm run build`: the keys and the feed are built
   into the application. The version comes from electron-builder's `extraMetadata`, so no
   `package.json` changes. The capture agents must have been built once (`npm run agents:build`).

   ```powershell
   $env:MAS_UPDATE_TEST_CONFIG = "$PWD\.mas-data\u2-trial\update-test.json"
   ```

   ```powershell
   npm run build
   ```

   ```powershell
   npm run dist --workspace @mas/desktop -- "-c.productName=Cubefolio U2 Trial" "-c.appId=io.github.kyoonit.cubefolio.u2trial" "-c.extraMetadata.name=cubefolio-u2trial" "-c.extraMetadata.version=1.0.1" "-c.directories.output=../../.mas-data/u2-trial/dist-1.0.1"
   ```

   Every `-c.…` option stays in double quotes: PowerShell would otherwise split `-c.appId=…` in two.
   Then the same `dist` command for 1.0.2, both `1.0.1` replaced by `1.0.2`. The update cache of these
   builds is `%LOCALAPPDATA%\cubefolio-u2trial-updater`.

4. **Update files, notes and signatures in test mode**, for each build folder (here 1.0.2; the same
   for 1.0.1). A version without its `CHANGELOG.md` section takes the `[Unreleased]` section in the
   release notes (section 3).

   ```powershell
   npm run release:build-info -- --dir .mas-data/u2-trial/dist-1.0.2 --version 1.0.2
   ```

   ```powershell
   $env:MAS_UPDATE_SIGNING_KEY_FILE = "C:\path\outside\repo\update-test-key.pem"
   ```

   ```powershell
   npm run release:sign -- --dir .mas-data/u2-trial/dist-1.0.2 --version 1.0.2
   ```

   ```powershell
   npm run release:verify -- --dir .mas-data/u2-trial/dist-1.0.2 --version 1.0.2
   ```

5. **The feed folder**, `.mas-data\u2-trial\feed`: the published files of 1.0.2
   (`Cubefolio-Setup-1.0.2.exe`, its `.blockmap`, `latest.yml`, `beta.yml` and their `.sig`), plus
   `Cubefolio-Setup-1.0.1.exe.blockmap`: right after an installation the cache has no blockmap of the
   installed version, and the differential download reads it from the feed. Leave that file out to
   try the full download instead.

6. **Serve it** with the test feed (`scripts/release/testFeed.mjs`), on `127.0.0.1` only; every
   request is printed with its range, status and bytes. Ctrl+C stops it. A second one on port 45781
   serves the mirror.

   ```powershell
   npm run release:test-feed -- --dir .mas-data/u2-trial/feed --port 45780
   ```

   One fault per run, applied to the first `--times N` matching requests only (default 1), so that
   the next attempt works:

   | Option | Effect | Tries |
   |---|---|---|
   | `--fault stall --after <bytes>` | the installer stops after that many bytes, socket open and silent | the 60 s watchdog and its restarts |
   | `--fault cut --after <bytes>` | the connection is cut after that many bytes | a cut download |
   | `--fault corrupt [--at <offset>]` | one byte of the installer is inverted (default: the middle) | the SHA-512 check: the download is refused and removed (a differential download falls back to a full one) |
   | `--fault 429 --retry-after <s> [--http-date]` | the update file answers 429 with `Retry-After` | "rate-limited", and the mirror |
   | `--fault 403 --retry-after <s>` | the update file answers 403, `x-ratelimit-remaining: 0`, `x-ratelimit-reset` | "rate-limited", and the mirror |
   | `--fault agents-signature` | `agents.json.sig` keeps its form, but the bytes of its signature are altered | the signature check of a pack: refused |
   | `--fault agents-older` | `agents.json` gets `generatedAt` 2000-01-01, and its `.sig` is signed again for those bytes with the test key | the age check: a pack with a good signature, older than the bundled agents, is refused |
   | `--fault agents-protocol` | the same, every agent's `protocol` replaced by `[99]` | the protocol check of a pack |
   | `--fault agents-redirect` | a jar answers `302` to the same server under its other loopback name (`localhost` when asked as `127.0.0.1`, and the reverse), same port and path | the host check: the redirect is refused, though following it would work |
   | `--fault corrupt --target .jar` | one byte of a jar is inverted | the SHA-256 check of a jar |

   `--target <end of the file name>` changes the files a fault applies to (default: `.exe` for
   stall, cut and corrupt, `.yml` for 429 and 403, `agents.json.sig` for agents-signature,
   `agents.json` for agents-older and agents-protocol, whose signature is the same name followed by
   `.sig`, and `.jar` for agents-redirect). agents-older and agents-protocol count the manifest and
   its signature apart, and serve the whole altered file (a `Range` is ignored). They sign with the
   key of `MAS_UPDATE_SIGNING_KEY_FILE`, the test key of step 1: the feed refuses a key of
   `releaseKeys.json`. Several ranges in one request are answered as `multipart/byteranges`, as the
   differential download of a generic feed asks; with stall and cut, only a response longer than
   `--after` counts.

   **A test agents pack** (section 6.2). With the test build of step 3 (its `build-info.json` trusts
   the test key) and agents built after it, `release:agents` with a test configuration writes a TEST
   pack and never uploads it:

   ```powershell
   npm run agents:build
   ```

   ```powershell
   $env:MAS_UPDATE_SIGNING_KEY_FILE = "C:\path\outside\repo\update-test-key.pem"
   ```

   ```powershell
   npm run release:agents -- 1.0.1 --dir .mas-data/u2-trial/dist-1.0.1 --test-config .mas-data/u2-trial/update-test.json --yes
   ```

   It writes `.mas-data\release\agents-pack\1.0.1\` and prints the command that serves it, on the
   address of `feedUrl` in the test configuration:

   ```powershell
   npm run release:test-feed -- --dir .mas-data/release/agents-pack/1.0.1 --port 45780
   ```

7. **Install 1.0.1** from `.mas-data\u2-trial\dist-1.0.1`, then start it with its settings, data and
   library kept under `.mas-data\`, so that the trial never reads or writes the real ones:

   ```powershell
   $env:MAS_CONFIG_DIR = "$PWD\.mas-data\u2-trial\config"; $env:MAS_DATA_DIR = "$PWD\.mas-data\u2-trial\data"; $env:MAS_LIBRARY_DIR = "$PWD\.mas-data\u2-trial\library"
   ```

   and start `Cubefolio U2 Trial.exe` from that PowerShell window (its install folder is the one the
   installer showed). It offers 1.0.2. An empty configuration folder starts on the welcome screen,
   where the title bar has no indicator yet; a copy of an existing `settings.json` in it goes
   straight to the dashboard. `--remote-debugging-port=<port>` on the command line lets a script
   drive the window (D-107).

**What to read afterwards.** The application writes `updates\install-attempt.json` in its data folder
(`MAS_DATA_DIR`) just before the installer runs. The installer appends its lines to
`%LOCALAPPDATA%\Cubefolio U2 Trial\logs\installer.log` (`%LOCALAPPDATA%\Cubefolio\logs\installer.log`
for the real application): the folder is named after the executable, whatever `MAS_DATA_DIR` says.
That file is UTF-16 text with one line per event, `YYYY-MM-DD HH:MM:SS start version=… updated=0|1
silent=0|1` when the installer starts and `… installed version=…` once its files are in place; it
starts again above 256 KiB (`apps/desktop/build/installer.nsh`). A `start` line without its
`installed` line, and a version that did not change, is an installation that did not finish.

Afterwards, uninstall Cubefolio U2 Trial from the Windows settings, then delete by hand
`%LOCALAPPDATA%\cubefolio-u2trial-updater`, `%LOCALAPPDATA%\Cubefolio U2 Trial`,
`.mas-data\u2-trial` and, after a test pack, `.mas-data\release\agents-pack`.

## 8. Windows code signing (decision D-17)

**Chosen by the owner on 29 November 2026: the installer is not signed.** It is free, reversible and
needs no account. Consequence: at installation, Windows SmartScreen shows "Windows protected your
PC". The user clicks "More info", then "Run anyway". `README.md` and `docs/USER_GUIDE.md` (section 2)
explain these steps, with the command to compare the fingerprint
(`certutil -hashfile <file> SHA256`) with the SHA-256 that the release page shows next to the file.

Updates stay protected by the Ed25519 signature, which does not depend on this choice. If the product
grows, the cheapest option that can be automated in GitHub Actions is Azure Artifact Signing,
through a legal entity (a micro-enterprise): it changes nothing else in the chain. Details of the
options: `docs/TECHNICAL_DECISIONS.md`, D-17.

## 9. Reproducibility and inspection of builds

- Pinned versions: `package-lock.json`, `npm ci`, declared Node version (`.nvmrc` and `engines`),
  the Gradle wrapper and SHA-256 dependency verification of each agent build
  (`gradle/verification-metadata.xml`, D-130). The third-party GitHub actions of the disabled
  `release.yml` are pinned by commit hash.
- The same command builds locally and in the disabled workflow (`npm run dist`).
- The capture agent jars are reproducible byte for byte (Gradle 9's archive defaults, D-247): an
  agent rebuilt later from the same sources has the fingerprint of the bundled one, so an agents
  pack uploads only the jars that changed. A new JDK, Gradle or Loom, Ornithe or ModDevGradle
  version can change them all.
- Each release records what was built in `build-info.json` (`npm run release:build-info`): commit,
  whether the working tree had uncommitted changes, date, tool versions, SHA-256 of the capture
  agents, and the update keys and feed accepted by this build. The verification (`release:verify`)
  refuses a build made from a modified tree, with a test key or with a local feed.
- `npm run release:inspect -- <win-unpacked folder> [--installer <Setup.exe>] [--out
  inventory.json]` lists every file of the package and of the installer, and fails if the package
  contains: a `.jar` that is not an agent listed by `agents.json` (or whose fingerprint differs), a
  Minecraft file, a mod loader, a Java runtime, a `node_modules` folder, the fake agent or the test
  entry point, or a build made for an update test. For the installer, it reads its archive with
  7-Zip (the one `electron-builder` keeps in its cache, or `--7za` / `MAS_7ZA` / `7z`).

## 10. Numbering

| Tag | Meaning | Publication |
|---|---|---|
| `vX.Y.Z` | Stable version of the application | Public release, `stable` channel |
| `vX.Y.Z-beta.N` (N ≥ 1) | Beta version | Public pre-release, `beta` channel |

Any other form (`rc`, `alpha`, `beta.0`) is refused by the scripts and by the workflow.

Before 1.0, versions followed the development waves (`0.<wave number>.0`) and existed only in the
`package.json` files and `CHANGELOG.md`; none was published. No 0.10.0 is published (D-131): the
first public release is the pre-release `v1.0.0-beta.1`, then `v1.0.0-beta.2`, `v1.0.0-beta.3`
(Minecraft 26.4, D-244), `v1.0.0-beta.4` (integrating from a collection's page, D-245),
`v1.0.0-beta.5` (undecided elements and older images, D-246), `v1.0.0-beta.6` (agents packs,
expected failures and decide by difference, D-247 to D-249), then the stable `v1.0.0`.

A beta may be tagged on a commit of a working branch. A stable version is always tagged on `main`.

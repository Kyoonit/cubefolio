# Release guide

How a version of Cubefolio is built, signed and published to the GitHub Releases of
`Kyoonit/cubefolio`, and how the installed application updates itself. Every command in this guide
exists: the release chain lives in `scripts/release/` and runs through `npm run release:<step>`, with
the steps `prepare`, `keys`, `export`, `build-info`, `sign`, `verify`, `inspect`, `notes` and
`publish`.

**Status on 2 December 2026.** The production signing key is listed
(`apps/desktop/src/main/updater/releaseKeys.json`, key `57779a9999140090`), and the first release is
the pre-release `v1.0.0-beta.1` (D-131), built, signed and published from the maintainer's PC
(section 6): GitHub Actions is not used (D-132). The public repository holds the code and its build,
without the tests: it is exported from the maintainer's development copy, which keeps and runs the
tests (D-135, section 5).

## 1. Overview (decisions D-133 and D-132)

```text
Development copy on the maintainer's PC   (code and tests: check:all, release:prepare)
        │  npm run release:export: the code without the tests (D-135)
        ▼
Kyoonit/cubefolio   (public: source code, issues, pull requests, GitHub Releases)
        │  main, one commit per exported version, tag vX.Y.Z or vX.Y.Z-beta.N
        ▼
Maintainer's Windows PC, in the clone of Kyoonit/cubefolio (.mas-data/public-repo/)
  1. npm ci, npm run check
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
(`PRODUCT.releases`), and copied into the `publish` entry of `apps/desktop/electron-builder.yml`;
`tests/tooling/packagingConfig.test.ts` (development copy) checks that the two agree.

Why the releases sit in a public repository: an installed application cannot read the releases of a
private repository without a token, and a token must never be shipped in the application (I-7). The
same public repository holds the code and the releases (D-133, which replaced the two-repository plan
of D-13).

`.github/workflows/release.yml` stays in the development copy but is disabled, like every workflow
(D-132), and the public repository leaves the workflows out (D-135): pushing a tag starts nothing.
It describes the same chain on a Windows runner, should the maintainer turn GitHub Actions back on
one day. No GitHub secret exists today, and none is needed.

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
   `apps/desktop/src/main/updater/releaseKeys.json`, committed on a branch merged into `main` of the
   development copy, then exported (section 5). This file holds public keys only. Each entry has exactly four fields: `keyId`,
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
      `[1.0.0-beta.1]` section of `CHANGELOG.md`. Once the public key of step 3 is on `main`, export
      and tag (section 5) and publish by section 6.

      The pre-release is then online. Download it from the Releases page, install it, then choose
      **Settings → Updates → Channel: Beta** in the installed application. A fresh installation is on
      the `stable` channel, which never offers a pre-release: without this choice, beta.2 would never
      be offered (the local test `npm run test:update` makes the same choice).

   2. `v1.0.0-beta.2`: on a branch from `main`, a minimal visible change and its public section
      `[1.0.0-beta.2]` in `CHANGELOG.md`, committed; then `npm run release:prepare -- 1.0.0-beta.2`
      (version commit), merge, export and tag `v1.0.0-beta.2` (section 5), and section 6. The
      application installed in beta.1 must offer the update, download it, verify it, install it and
      restart.
   3. `v1.0.0` stable: the `[1.0.0]` section rewritten for the public, then sections 5 and 6.

To try the chain without publishing anything, see `npm run test:update` in the development copy
(`docs/TEST_PLAN.md`, section 2.8).

## 3. Files of a release

The list is written once, in `scripts/release/lib/releaseFiles.mjs`. Signing, verification and
publication all read it. **A release holds only the installer and the files the updater reads**
(D-136): publication uploads these files, never the whole build folder (which also holds the
unpacked application), and removes any other file from the release (a screenshot, a build record).

| File | Published | Role |
|---|---|---|
| `<Product>-Setup-X.Y.Z.exe` | yes | NSIS installer (today `Cubefolio-Setup-X.Y.Z.exe`) |
| `<Product>-Setup-X.Y.Z.exe.blockmap` | yes | Differential download |
| `latest.yml` | yes (stable) | Update file of the `stable` channel: version, file, SHA-512 |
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
  without its own section uses the section of `X.Y.Z`.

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

A version is prepared in the maintainer's development copy, which holds the tests, then exported to
the public repository, where it is tagged (D-135). The signing key of section 2 must exist.

In the development copy, never work directly on `main`: the version commit goes through a branch.

```powershell
git switch main
```

```powershell
git switch -c release/v1.0.0
```

```powershell
npm run check:all
```

```powershell
npm run release:prepare -- 1.0.0
```

`release:prepare` (`scripts/release/prepare.mjs`) requires a clean working tree. It sets the same
version in the `package.json` files of the root, `packages/contracts`, `packages/core`,
`packages/cli` and `apps/desktop` (the SDK keeps its own version, D-101), with the internal references
and `package-lock.json`. It checks that `CHANGELOG.md` has a section for this version, then creates
the commit `Release: version 1.0.0`. It creates neither a tag nor a release. `--dry-run` shows what
it would do without writing anything. Then merge the branch into `main` of the development copy:

```powershell
git switch main
```

```powershell
git merge --no-ff release/v1.0.0
```

**Export.** The public tree is written into a clone of `Kyoonit/cubefolio` kept under
`.mas-data/public-repo/` (ignored by Git). The first time only:

```powershell
git clone https://github.com/Kyoonit/cubefolio.git .mas-data/public-repo
```

```powershell
git -C .mas-data/public-repo config user.email "<id>+<login>@users.noreply.github.com"
```

The second command makes the public commits carry the maintainer's GitHub noreply address, so that
no personal address is published. Then, for each version:

```powershell
git -C .mas-data/public-repo pull
```

```powershell
npm run release:export -- --out .mas-data/public-repo
```

`release:export` (`scripts/release/exportPublic.mjs`) requires a clean working tree in the
development copy, and a clone under `.mas-data/` without uncommitted changes. It removes the clone's
tracked files, then writes every tracked file of the
development copy except the tests and the tools that only run them (`LEFT_OUT` in the script):
`tests/`, the `test/` folders of the packages and of the application, the Java tests of the agents,
the performance measurements, the real-game test runner, the local update trial,
the Playwright configuration and its page build (`apps/desktop/vite.ui.config.ts`),
`vitest.config.ts`, `docs/TEST_PLAN.md` and the disabled workflows. The
`package.json` files lose the scripts that run tests, `check` becomes lint, types, hygiene and
links, and `tsconfig.json` loses the Playwright project. The result is staged in the clone, with the
executable mode of the `gradlew` scripts that a copy on Windows loses (`npm run hygiene:check`
refuses a `gradlew` without it). A change made only in the public repository
(a merged pull request) would be overwritten: port it to the development copy first
(`CONTRIBUTING.md`, section 3.1).

**Commit and tag in the clone.** Read the staged change, then commit it, tag it and push both:

```powershell
cd .mas-data/public-repo
```

```powershell
git status
```

```powershell
git commit -m "Release: version 1.0.0"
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
Actions is disabled, D-132). Then build and publish this commit by section 6, **in the clone**: the
installer is then built from exactly the source the public repository shows.

## 6. Manual publication from the maintainer's PC

**The publication route since 30 November 2026** (D-132: GitHub Actions is not used). It runs on the
maintainer's Windows PC, with the tools of `CONTRIBUTING.md` (Git, Node.js 24, JDK 25) and the GitHub
CLI signed in. The private key is read from a file **outside the repository**, named by
`MAS_UPDATE_SIGNING_KEY_FILE`. The version is the one already prepared by `release:prepare` and
present in the `package.json` files. Every command below runs **in the clone of the public
repository** (`.mas-data/public-repo/`, section 5), on its tagged commit of `main`, with a clean
working tree (`git status` shows nothing to commit): `release:verify` refuses a build made from a
tree with uncommitted changes. The tests already ran in the development copy (`check:all`, section 5).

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
`release:inspect` refuses a package without it.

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
  of section 3 that it lacks, removes any other file from the release, checks that they are all
  there, then publishes the draft. Last, it deletes every published release but the two newest,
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

To take them again, fill a library with the real game in the package, then photograph its window
(`tests/packaged/screenshots.spec.ts`: English, a real window of 1440 × 900, dark theme; the images
land in `.mas-data/screenshots/`). The script writes the place of the window and the library into
the settings folder of the run, and shows the folders of a `Demo` account instead of yours: it fails
if your user folder is still on the screen.

```powershell
$env:MAS_REAL_MC = "1"; $env:MAS_DATA_DIR = ".mas-datashotsdata"; $env:MAS_REAL_RUN_DIR = ".mas-datashotsun"
```

```powershell
npx playwright test --project=packaged tests/packaged/packagedReal.spec.ts
```

```powershell
$env:MAS_SCREENSHOTS = "1"; npx playwright test --project=packaged tests/packaged/screenshots.spec.ts
```

Then copy `.mas-data/screenshots/screenshot-<name>.png` to `docs/images/<name>.png` and commit them.
`MAS_REAL_VERSION` picks the version rendered, and `MAS_PACKAGED_DIR` runs another package instead
of `apps/desktop/dist/win-unpacked` (`docs/TEST_PLAN.md`).

## 7. Behaviour of the installed application

Decision D-102. The signature is always verified by the application, never by the repository.

| Situation | Behaviour |
|---|---|
| Start | If automatic checking is on (default: yes), first check about 10 seconds after start, then every 6 hours |
| "Check for updates" button | Immediate check, result shown even when there is nothing new |
| Update available | Discreet notification: installed version, available version, release notes as plain text |
| Download | On the user's action, or automatic if the setting is on (default: no); progress visible in the activity bar; resuming an interrupted download relies on the electron-updater cache |
| Verification | Ed25519 signature of the update file, verified **before** the version is offered; SHA-512 of the installer recomputed **before** it can be installed, and a file that does not match is deleted. A missing signature means refusal. |
| Installation | "Install and restart": refused while an engine operation is running (generation, preview, integration, export…) or while a game client of the studio is not stopped. The application says which ones, keeps the request and offers it again at the end. Before launching the installer, it stops the engine and its game sessions. "Install when I close the application" installs when the user quits. |
| Network or disk failure | Clear message, new check after 5 min, 15 min, 1 h, 3 h, then every 6 h. No blocking error. |
| Signature, fingerprint or update-file error | No automatic retry: the error stays on screen until the next check |
| Channel | `stable` by default, `beta` as a choice in Settings. `stable` never offers a pre-release. Changing channel forgets what the old one had offered. No downgrade: leaving `beta` for `stable` waits for a stable version higher than the installed one. The application compares versions itself (semver, pre-releases included) and offers only a strictly newer version, on top of electron-updater's `allowDowngrade=false` (D-108). |
| Data | Settings, data and library are never touched by an update |
| No release key | Empty key list (`releaseKeys.json`): updates are unavailable (`no-release-key`) |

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
first public release is the pre-release `v1.0.0-beta.1`, then `v1.0.0-beta.2`, then the stable
`v1.0.0`.

A beta may be tagged on a commit of a working branch. A stable version is always tagged on `main`.

# GitHub guide for maintainers

How the public repository `Kyoonit/cubefolio` is set up and kept. Contributors only need
[CONTRIBUTING.md](../CONTRIBUTING.md).

## 1. The repository

`Kyoonit/cubefolio` is public and released under the MIT license ([LICENSE](../LICENSE)). It holds
the source code, the issues and pull requests, and the GitHub Releases: the installer and the
updater's signed files (D-133, D-136). The installed application reads these releases without a token to
find its updates.

## 2. Settings

| Setting | Value | Why |
|---|---|---|
| Default branch | `main` | Every change reaches it through a pull request |
| GitHub Actions | Disabled (Settings → Actions → General) | D-132: checks run locally (`npm run check`) and versions are published from the maintainer's PC. The workflows stay in `.github/workflows/` (`ci.yml`, `release.yml`) for a possible return; on a public repository the standard runners are free, so turning Actions back on is the maintainer's choice (D-133). |
| Private vulnerability reporting | On (Settings → Security) | [SECURITY.md](../SECURITY.md) sends security reports there, never to a public issue |

With Actions off, nothing checks a pull request on GitHub. Before merging, run `npm run check` (and
`npm run agents:build` when the agents change) on the pull request's branch, and read the evidence its
author pasted in the pull request template. The `audit` job of `ci.yml` no longer runs either:
`npm audit --audit-level=high` can be run locally before a release.

## 3. Issues, labels and pull requests

Everything lives in `.github/`:

| File | Use | Label |
|---|---|---|
| `ISSUE_TEMPLATE/bug_report.yml` | Bug | `bug` |
| `ISSUE_TEMPLATE/render_defect.yml` | A generated image does not match what the game shows | `rendering` |
| `ISSUE_TEMPLATE/feature_request.yml` | Feature request | `enhancement` |
| `ISSUE_TEMPLATE/config.yml` | Blank issues stay allowed | |
| `PULL_REQUEST_TEMPLATE.md` | What changes, commands actually run and their result, checklist | |
| `dependabot.yml` | Weekly grouped updates of npm and of each agent's Gradle build (commit prefix `Deps:`) | |

`bug` and `enhancement` are default GitHub labels. `rendering` must exist for its template to apply
it; create it once:

```powershell
gh label create rendering --repo Kyoonit/cubefolio --description "A generated image does not match the game"
```

- No game image and no generated render in a public issue or pull request: the templates say so, and
  nothing from the game goes into Git (I-4).
- A decision belongs in `docs/TECHNICAL_DECISIONS.md`, not only in an issue.
- When a new agent family is added under `agents/adapters/`, add its folder to the Gradle
  `directories` list of `.github/dependabot.yml` ([agents/README.md](../agents/README.md)).

## 4. Releases

The Releases page holds what `npm run release:publish` uploads for each version tag `vX.Y.Z` or
`vX.Y.Z-beta.N` (D-136): the installer `Cubefolio-Setup-<version>.exe`, its `.blockmap`, the channel
files `beta.yml` (and `latest.yml` for a stable version) and their `.sig` signatures, nothing else.
`SHA256SUMS.txt`, `build-info.json` and the SBOM stay in the maintainer's build folder. Only the two
newest releases are kept: after publishing, `release:publish` deletes the older ones, whose tags
stay. Release files are never uploaded or edited by hand. The README screenshots are not release
files: they live in `docs/images/`, the one exception to I-4 (D-136). The whole procedure, signing
key included, is in [RELEASE_GUIDE.md](RELEASE_GUIDE.md).

## 5. Git rules

- Never `git push --force` on `main`, never rewrite history that is already pushed, never
  `--no-verify`.
- A mistake on `main` is fixed by a new commit or a `git revert`.
- Before every commit, read `git status` and `git diff --staged`; no blind `git add -A` in a folder
  that holds generated files.
- A push is proved by its output: `git status` ("Your branch is up to date with 'origin/…'") and
  `git ls-remote --tags origin` for a tag.

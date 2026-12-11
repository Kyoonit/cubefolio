# Maintenance guide

This guide is for the developer who maintains Cubefolio after version 1.0. It says **when** to run
each check and **how** to handle the five events in the life of the project: a new Minecraft
version, an Electron or Node.js upgrade, a broken agent family, the update signing key, and library
verification. Sections 9 to 11 cover the environments of the collections: asset sources, Fabric mods
and NeoForge. It is written from the code of commit `c55c6cd`.

Before any change: read `CONTRIBUTING.md` (invariants I-1 to I-10, Git rules). Every fix is made on
its own branch, never on `main`, with `npm run check` before each commit.

The `npm run mas -- …` commands run the `mas` command line from the repository (it is not shipped
with the installer). Without the `--library` option, it uses the library from `MAS_LIBRARY_DIR`,
otherwise the one from the application's settings. The commands that launch the real game
(`session smoke`, `render run`, `bench render`) and the manual trial of the installed application
run locally only, one run at a time. The automated tests are a light local suite (`npm test`, D-138): the old suites are retired
([D-137](TECHNICAL_DECISIONS.md#d-137--one-tree-the-project-folder-is-the-public-repository-the-tests-are-retired)).
What replaces them is `npm run check`, the agent build, the package checks and a look at the
rendered images.

## 1. Schedule

| When | What | Where |
|---|---|---|
| **Each stable Minecraft version** | Support the version, then publish an application version that brings it | Section 2 |
| Each useful snapshot or pre-release | Trial on a separate branch, no stable release | Section 2, special cases |
| **Every Monday** | Review the Dependabot pull requests (npm, Gradle, GitHub Actions) | Section 3.1 |
| **Every month** | `npm ci` then `npm run check` on `main`; `npm run mas -- doctor`; `npm run mas -- versions list` (new version? agent present?); read Electron's security fixes; verify a real library (section 6) | Sections 3, 6 |
| **Every quarter** | Real-game regression trial on the reference version of each family, and 26.2 (section 7); `npm run dist` then `npm run release:inspect` on the package; review of tool versions (JDK, Gradle, Loom, Fabric Loader, Ornithe, ModDevGradle and the pinned NeoForge releases, gitleaks); review of the official hosts; end-of-support schedule of Node.js and Electron; restore test of a library backup | Sections 3, 4, 6, 7 |
| **Every year** | Check the offline copies of the signing key; decide on a key rotation; review decision D-17 (code signing); reread the Minecraft EULA and Mojang's usage guidelines; build the project from a fresh clone on a new machine (`README.md`) | Section 5 |

Every check that finds a defect opens a fix branch. A decision that changes goes into
`docs/TECHNICAL_DECISIONS.md`, in the same commit as the code.

## 2. Adding a Minecraft version

This is the most frequent and most important event: as long as no capture agent can render a
version, the application **refuses** it (I-1). It never goes through the agent of another version
(I-2), not even "just to see". The application's error message for an unsupported version points
here.

Points to keep in mind:

- Since 26.1, every mod must at least be recompiled for each version. A new version can also change
  the rendering API, the registries, the entity variants or the graphics backend.
- A change to an agent that alters the images it produces increments its `renderRevision`
  (`agents/README.md`): `render_revision` in its `gradle.properties` and, in the Ornithe adapters,
  `RENDER_REVISION` in `LegacyBridge`, which the `hello` reports. The two must agree, or every
  collection of the family fails with `agent-mismatch`; `scripts/test/adapterRevisions.test.ts`
  (`npm test`) checks them for every adapter (D-204).
- The render cache shared across collections (wave U7, D-235) keys its buckets on the agent's
  `agentVersion`, `renderRevision` and jar SHA-256 from `agents/dist/agents.json`, and on the loader
  version: any rebuilt jar, a raised revision or a new pinned loader opens new, empty buckets, and the
  old ones are never served again (they stay in `<data>/render-cache/` until the user cleans it). A
  jar that draws differently without any of these changing is caught by the cache's check render,
  which refuses the bucket; raising `renderRevision` stays the rule.
- Updating the **collections** themselves remains a user action in the application: this procedure
  modifies no library.

### 2.1 Spot the version

```powershell
npm run mas -- versions list
```

It lists Mojang's catalog with, for each version, its agent family and whether a built agent is
present. `npm run mas -- watch check` also compares the latest stable version with each `current`
collection of a library: it only reads Mojang's manifest and changes nothing. In the application,
the **Dashboard** and the **Updates** section announce it too.

### 2.2 Procedure

1. **Start clean.** Read `docs/VERSION_COMPATIBILITY.md`, `docs/RENDERING_GUIDE.md` and
   `agents/README.md`. `git status` clean, `git pull`, `npm run check` passing. Create the
   branch `fix/minecraft-<version>` from `main`.
2. **Take stock**, and write it down in the pull request:
   - target version, release date, type (official manifest);
   - required Java (`javaVersion` in the version file) and the matching Mojang runtime;
   - availability of Fabric Loader and Loom for this version;
   - Mojang's release notes: new blocks, items, entities, variants; technical changes (rendering,
     resources, registries, graphics backend, D-16).
3. **Try the current family as is.** Does the current family (`fabric-26` today, or the one that
   succeeded it) build against the new version? Does `npm run mas -- session smoke --version
   <version>` pass?
4. **Adapt**, depending on the case:

   | Situation | Action |
   |---|---|
   | It compiles and works | Extend the family's version range |
   | A few calls have changed | Source variant within the same family (D-57), named with as many digits as the family's other variants (`mc1150`, `mc1152`, `mc1160`: D-170, checked by `scripts/test/agentTry.test.ts`); code shared by several variants goes into a folder not named `mc*` (`common113`, `v116`, `layer-*`) that `build.gradle.kts` adds to them |
   | The rendering API changed deeply | New family: its range in `docs/VERSION_COMPATIBILITY.md`, section 3, and `packages/core/src/minecraft/families.ts`, and the procedure for adding a family in `agents/README.md` |
   | The default graphics backend changed | Check rendering on the default backend; update decisions D-16 and D-124 |

   Any new version, new Loader or new family changes the Gradle dependencies: regenerate the
   `gradle/verification-metadata.xml` of the build concerned (`agents/README.md`, dependency
   verification section, D-130).
5. **Catalogs**: new entities and variants in `entities.json`; new block assemblies; the group of
   each new entity.
6. **Visual expectations** (optional): a `<version>.json` file, a copy of the previous version's
   file plus the notable new elements as reference samples, for `render check --expectations`
   (`packages/cli/README.md`). The automated tests that used to read it are retired.
7. **Proofs with the real game**, by rendering the version with the `mas` command line (or in the
   application) and looking at the images; nothing is checked automatically any more:
   - `npm run mas -- session smoke --version <version>`;
   - icon, block-view and entity reference samples, looked at in a contact sheet;
   - a full generation of the three kinds into a session folder (`npm run mas -- render run`,
     `render check`, `contact-sheet`); success rate, and every failure explained;
   - reproducibility, throughput, memory;
   - **regression check**: reference samples of the previous stable version and of the
     `legacy-1.8` family, rendered again with `npm run mas -- render run` and compared with
     `mas reference compare`.
8. **Resource analyzer** (`packages/core/src/resources`): check that it reads the jar of the new
   version (format of item definitions and models). A new format it does not understand must give
   `codeDriven`, never an ignored dependency; add the missing analysis and check it by hand on the
   new version's jar. **Resource packs** (section 9, step 4): `npm run mas -- environment show --collection <id>`
   on a collection of the version gives its pack format, read from the jar's `version.json`; check that
   the game's rules for `pack.mcmeta` and for the pack options of `options.txt` did not change
   (`PackCompatibility`, `PackFormat`, `Options.loadSelectedResourcePacks`), and render the version
   once with a test pack.
9. **Differential update trial**, on a **test copy** of a collection, never on a real library:
   preview from the old version to the new one; the new elements listed must match Mojang's
   release notes.
10. **Documentation**: `docs/VERSION_COMPATIBILITY.md` (families, proof table, open points),
    `docs/RENDERING_GUIDE.md` if rendering changed, `docs/TECHNICAL_DECISIONS.md` if a decision
    changes, `CHANGELOG.md`.
11. **Pull request**: commits, push, pull request; `npm run check` passes locally, with its
    output in the pull request (GitHub Actions is not used, D-132).

### 2.3 Special cases

| Case | What to do |
|---|---|
| Fabric Loader does not exist yet for the version | Stop: nothing can be done until the loader exists. Note the date of the check and try again later. |
| Pre-release or snapshot | Section 2.5. Work on a separate branch; declared only after its real trial (D-158); a snapshot alone does not justify a stable release |
| An entity or item no longer renders | A defect to fix; no silent exclusion |
| Images of unchanged elements differ slightly | Find the cause (lighting, rounding, backend); if the game changed, it is a real change; if the agent changed, increment `renderRevision` |
| NeoForge mods on the new version (1.20.5 and later) | Once the Fabric agent is listed, section 11.1, only when NeoForge has a stable release for the version (D-228) |

### 2.4 Shipping to users

The agents ship inside the application: a Minecraft version is supported on a user's machine after a
new application version (`docs/RELEASE_GUIDE.md`), or, when only agents changed, after an agents pack
for the version they have installed (section 2.7, D-247). Once it is installed, users update their
current collection from the application.

A render revision raised after a release reaches users' collections: at their next update, every
element of a collection of that family is rendered again and compared, and the changed images come
out modified once, for review. Name those versions and images in the release notes
(`CHANGELOG.md`). In wave U5B `legacy-1.8` goes from revision 1, shipped in v1.0.0-beta.1, to 2
(D-197, D-167, D-206): a 1.8 collection then shows 12 entities modified under each camera (primed
TNT, the minecarts, the boat, the End crystal, the item frame, the experience orb) and the armor
stand under the default, front and side cameras, and nothing else. The
other families that shipped had already moved since that release (D-205).

### 2.5 Adding a snapshot (wave U4)

A weekly snapshot, a pre-release or a release candidate is added to `fabric-26` like any version
(section 2.2), with these steps first, which decide whether it is worth an agent at all.

1. **What changed.** `npm run mas -- versions scan --series <series>` compares each version of the
   series with the one before it (client jar and asset index, downloaded from Mojang once, after
   the ownership attestation). `unchanged` means no file that can change an image moved: its images
   would be those of the version before, and an agent is rarely worth it. `adaptation` is a signal
   to look at, not a proof: only the compile tells. The scan cannot see code changes.
2. **Does the agent compile?** `node scripts/build-agents.mjs --try <version>` compiles
   `fabric-26` (another family with `--adapter <family>`) with each source variant (`src/mc*`),
   newest first: the digits sorted as numbers, the order of the versions since every variant of an
   adapter has the same number of digits (D-170). `compiles` names the variant;
   `needs adaptation` prints the first compiler errors (write a new variant, D-57); `could not try`
   means Gradle failed before compiling (network, unknown version) and says nothing about the code.
3. **Declare**, once the trial of step 5 has passed. Add the version to `minecraft_versions` in
   `agents/adapters/fabric-26/gradle.properties`; if it needs a variant other than the one
   `build.gradle.kts` picks for its series, extend that choice (a new variant is a new
   `src/mc<series>s<snapshot>` folder, D-57). If the trial proved only some render types, add
   `coverage_<version>=inventory,blockstate` (the types proven): the version then shows as partly
   supported (D-158). Regenerate the dependency verification for that version (`agents/README.md`,
   D-130).
4. **The loader's form of the id.** Fabric Loader renames snapshot ids (D-161). The build converts
   them; a launch that refuses the mod with "requires version … of minecraft" means a new id shape:
   read the version the loader prints in `game.log` and extend the conversion in
   `build.gradle.kts`.
5. **Trial with the real game** (section 2.2, step 7), including the graphics backend: since 26.4
   the game may choose Vulkan by default (D-16, D-124). The version is declared only after it.
6. **Size.** `npm run dist` then `npm run release:inspect`: every jar ships in the installer (about
   275 KB each for 26.4), so note how much the added versions cost. Snapshot jars stay once the
   release of their series is supported, until the owner decides otherwise: removing one leaves the
   fixed-version collections of that snapshot without a renderer (D-163).

Which snapshots get a jar (D-163): those whose scan is not `unchanged`, and the newest of the series.
Compare each new generation with the one of the version before it: an image that changes while its
files did not (the guardian's eye before D-163) means a state that depends on the world, the player
or the time, to fix in the agent before declaring (D-115). Wave U5A found such states in every
family (the guardian's eye, the light the falling block and paintings read from the level, the
falling block's position, the chest icons of 24 to 26 December, the framing of paintings: D-165 to
D-169); check them in each new family or version, against a neighbour whose files did not change.

### 2.6 Adding a version before 1.8 (wave U5B)

A version from 1.0 to 1.7.10 goes to the family of its range (`families.ts`,
`docs/VERSION_COMPATIBILITY.md`, section 3) and follows section 2.2, with these checks first. The
four proven families, `legacy-1.7`, `legacy-1.6`, `legacy-1.3-1.5` and `legacy-1.0-1.2`, show each
step (`docs/VERSION_COMPATIBILITY.md`, 5.8; D-192 to D-199, D-202).

1. **Mojang lists it.** The engine installs from Mojang's manifest only (I-2). A version Ornithe
   knows but Mojang does not list (1.3, 1.4, 1.4.1, 1.4.3, 1.5, 1.6.3) cannot be declared. The
   alphas and betas have no family (D-191).
2. **Ornithe serves it.** Before any code:
   - Feather: `maven.ornithemc.net/releases/net/ornithemc/feather-gen2/maven-metadata.xml` lists
     `<id>+build.2` (the adapters' `feather_build`);
   - the loader profile, `meta.ornithemc.net/v3/versions/fabric-loader/<id>/0.20.1/profile/json`,
     answers and lists `calamus-intermediary-gen2:<id>`. Ornithe may know the version under another
     id: add it to `ORNITHE_IDS` in `loaderInstaller.ts`, with a test (1.0 is `1.0.0`, D-201);
   - Ornithe's own installer writes version files from a host outside the allow-list. The engine
     never uses them: it keeps Mojang's version file and points the profile's parent
     (`<id>-vanilla`) at it.
3. **The launch.** Mojang's files of 1.3.1 to 1.5.2 start `net.minecraft.launchwrapper.Launch` with
   positional arguments (player, session), `--gameDir` and `--assetsDir`, and bring ASM 4.1
   (`asm-all`). The Ornithe profile's main class replaces it, Fabric Loader starts the old client
   itself and takes the game folder from `--gameDir`, and the engine leaves `asm-all` off the
   classpath (D-191). A smoke that stops at once on "duplicate ASM classes found on classpath" means
   another ASM jar to leave off. After the first smoke, check that the game wrote nothing outside
   the instance: no `.minecraft` folder under the user's Roaming, Local or home folder (I-3). These
   games also call Mojang hosts of their time (resources, skins, snooper); those calls fail
   harmlessly and are the game's, not the engine's.
4. **The asset index.** Before 1.7.3 the index is `virtual` (`legacy`, used by 1.6.x and 1.7.2) or
   `map_to_resources` (`pre-1.6`); the engine lays it out before each launch (D-187). A smoke that
   fails with `studio_failed` and "the ready message could not be sent: cannot encode ready", the
   language list empty, means the game found no language file: the layout is missing (before
   D-203's amendment the same case waited 120 s for `ready_timeout`).
   `npm run mas -- versions diff <a> <b>` reads these jars (D-185, D-186): the pairs whose files
   did not change serve step 8.
5. **Names.** Before 1.7.2 the game has numeric ids only. Extend the adapter's
   `ids/legacy-names.json` with the 1.7.10 name of each numeric id the version adds, checking the
   translation keys id by id against 1.7.10's; an id that 1.7.10 gave to something else is named
   from its own key (block 95, `minecraft:lockedchest`). An enumeration warns "numeric ids have no
   1.7.10 name" for every id the table misses (D-184).
6. **The slots' state and `opaqueSprite`.** Draw icons in the state the version's inventory screens
   use, read in its decompiled screen code and set by the agent, never inherited from the frame
   (1.0 to 1.6: blending off, alpha test 0.1; 1.7: alpha test 0.1, the game's `renderGuiItem`
   blending flat icons itself; D-199). Compare the icons at the family's boundaries: a translucent
   icon on one side and an opaque one on the other is a state to read, and what remains after it
   may be the game's own change (the cube icons turn at 1.3, D-208). An icon that fills its slot
   opaque is right only if the game draws it so: the agent hints `opaqueSprite` when every texel of
   its sprite is drawn opaque in that state (D-189). A `no_transparency` failure without the hint
   is a state to set or a hint to give, never a check to relax.
7. **What is listed.** Block views and items as D-195 says, so that no element is listed twice;
   block views the game draws only in a world fail with `unsupported` and the reason (D-196).
8. **Fixed states** (D-198): the falling block's spot, the time of day (no `doDaylightCycle` before
   1.6.1, no integrated server before 1.3), the animated textures (before 1.5, the textures drawn by
   code, one rule for 1.0 to 1.4.7 whose icons the agent hints `animated`; a dynamic texture the
   agent does not know fails the studio), the compass and the clock, the Christmas chest (from
   1.4.6), primed TNT (fuse 79), the player's position, paintings facing the camera (D-197) and, in
   `legacy-1.0-1.2` and `legacy-1.3-1.5`, at the fixed spot (D-167). Check them as in 2.5: two
   generations of the version give the same images, and so do two versions whose files did not
   change; render one version in a second studio world too (a new instance), since a portrait that
   reads the world's position or light differs there. Then compare the boundary with the next
   family: the same entity lit differently on both sides is a state of the agent (rescaled normals,
   D-197), not of the game, until the game's code says otherwise.

### 2.7 When only an agent changes: an agents pack (D-247)

A new Minecraft version whose agent needs no change of the application, or a fixed agent, reaches
users without an application release: an agents pack is attached to the GitHub release of the
version they have installed (`docs/RELEASE_GUIDE.md`, section 6.2). The users get it from
**Settings → Updates**. When the application's own code changes too, make a normal release.

1. **The agent.** Change the adapter as in section 2.2 (its `gradle.properties`: the versions it is
   built for, `render_revision` when the images change), then build the agents:

   ```powershell
   npm run agents:build
   ```

2. **The real trial**, as in section 2.2, step 7: the agent is proven with the real game before it
   is shipped (D-158), and the documents of step 10 are updated.
3. **The dry run**, for the application version the users have installed (here 1.0.0). Its build
   folder must still hold that version (`--dir` names another folder). Read what it prints: the
   Minecraft versions added and removed, the agents changed, the files it would upload.

   ```powershell
   npm run release:agents -- 1.0.0
   ```

4. **The pack**, with the key file and the token set on the command line first:

   ```powershell
   $env:MAS_UPDATE_SIGNING_KEY_FILE = "C:\path\outside\repo\update-signing-key.pem"
   ```

   ```powershell
   $env:GH_TOKEN = gh auth token
   ```

   ```powershell
   npm run release:agents -- 1.0.0 --yes
   ```

   ```powershell
   Remove-Item Env:GH_TOKEN, Env:MAS_UPDATE_SIGNING_KEY_FILE
   ```

5. **Commit** the adapter's change on its branch and open the pull request, as in section 2.2,
   step 11: the next application release bundles the same agents.

## 3. Dependencies, Electron and Node.js

### 3.1 Dependabot pull requests

`.github/dependabot.yml` opens grouped pull requests every Monday:

| Ecosystem | Groups | Prefix |
|---|---|---|
| npm | development dependencies, production dependencies | `Deps:` |
| Gradle | one group for `agents/common` and the six builds in `agents/adapters/` | `Agent:` |
| GitHub Actions | one group | `CI:` |

Rules for accepting them:

- **At least two weeks old** for any version taken (D-77). A more recent version waits.
- **Same major versions as the Hemisphere launcher** for Electron, electron-vite, React and
  Tailwind (D-03). A major version change needs a written decision, not just a merge.
- Gson is excluded from Dependabot: version 2.2.4 is the one shipped with Minecraft 1.8 (D-23).
- A new agent family adds its folder to the Gradle `directories` list in `.github/dependabot.yml`
  (the file says so).
- GitHub Actions is not used (D-132): only the local output of `npm run check` counts.

After merging an npm group: `npm ci`, then `npm run check`. After a Gradle group:
`npm run agents:build`, and, if a build plugin (Loom, Ornithe) changed, a
real-game trial on one version of the family.

### 3.2 Electron, electron-builder, electron-updater

Versions at commit `c55c6cd` (`apps/desktop/package.json`): Electron 44.11.3, electron-builder
26.18.0, electron-updater 6.8.11, electron-vite 5.0.0. They are also recorded in
`docs/TECHNICAL_DECISIONS.md`, part 3.

Every month, read Electron's security notes: a Chromium vulnerability fixed in a minor Electron
version justifies an application release. Every quarter, check that the major version in use is
still maintained by Electron (schedule published on the Electron website).

To change versions:

1. Dedicated branch; change the version in `apps/desktop/package.json`; `npm install` to update
   `package-lock.json`, then `npm ci`.
2. `npm run check`, then `npm run build`.
3. Try the window: `npm run dev` (`MAS_DEV_PAGE=app` for the whole window on the simulated
   engine), then the installed application with the real game.
4. Package contents: `npm run dist`, then
   `npm run release:inspect -- apps/desktop/dist/win-unpacked`. Check by hand that the Electron
   fuses (`electronFuses` in `apps/desktop/electron-builder.yml`) are as declared: a fuse whose
   name or default changes shows up here.
5. Update chain, if electron-updater or electron-builder changes: install the previous build,
   publish the new one to a test location and check by hand that the application finds and applies
   the update.
6. Update part 3 of `docs/TECHNICAL_DECISIONS.md` and D-77.

### 3.3 Node.js

Node.js is used by the repository tools and by the engine in development; the installed
application uses the Node.js built into Electron. Declared version: 24 (`.nvmrc`) and
`"node": ">=24"`, `"npm": ">=11"` (`engines` in `package.json`). The CI workflow (disabled, D-132)
reads `.nvmrc`.

To change versions: change `.nvmrc` and `engines` together, install the version on the machine,
`npm ci`, `npm run check`, then record the version in part 3 of
`docs/TECHNICAL_DECISIONS.md`. Every quarter, compare the version in use with the end-of-support
schedule published by Node.js.

### 3.4 Java, Gradle and mod loaders

| Tool | Version (wave U5, 5 December 2026) | Where to change it |
|---|---|---|
| JDK to build the agents | 25 | Machine (no CI since D-132) |
| Gradle | 9.9.3, in all 19 builds (`agents/common`, the 14 adapters and the 4 NeoForge adapters of wave U6C) | `gradle/wrapper/gradle-wrapper.properties` of each build |
| Fabric Loader | 0.20.1 in every family | `gradle.properties` of each family (`loader_version`) |
| NeoForge (wave U6C) | One pinned release per version, 20.6.144 to 26.3.0.119 (D-228) | `gradle.properties` of each NeoForge family (`neoforge_version_<mc>`); section 11.2 |
| ModDevGradle (wave U6C) | `net.neoforged.moddev` 2.0.149 in the four NeoForge families | `plugins` block of each NeoForge family's `build.gradle.kts` |
| Build plugins | `net.fabricmc.fabric-loom` 1.19.7 (`fabric-26`); `fabric-loom` 1.19.6 (the six Fabric families from 1.15 to 1.21.11); `fabric-loom` 1.18.4 and `ploceus` 1.18.5 (the seven Ornithe families, 1.0 to 1.14.4) | `plugins` block of each family's `build.gradle.kts` |
| Feather (Ornithe names) | Build 2 for every Ornithe family | `gradle.properties` of each family (`feather_build`) |
| gitleaks | 8.30.1 ran in the CI, removed with D-132; locally `npm run hygiene:check` looks for secret patterns | — |

The Java that runs the game is not managed by hand: the engine downloads the Java runtime that
Mojang declares for each version.

Since wave U6B, Fabric Loader's version is also what the checks of a collection's mods compare
with (`depends.fabricloader`), and the checks copy its rules (how it reads `fabric.mod.json`, its
version predicates, the mods it provides itself). Changing `loader_version` in a family is therefore
a mods change too: follow section 10.3 before shipping it. The same holds for a NeoForge release
(section 11.2).

## 4. A broken agent family

Signs: `npm run agents:build` fails, `npm run mas -- session smoke --version <v>` or a render fails
on a version that was already supported, or users see a session error on that version. Common causes: a build plugin or
a Maven repository removed, a loader version deleted, a change on Mojang's side.

1. Find the version's family: `npm run mas -- versions list` (family column) or
   `docs/VERSION_COMPATIBILITY.md`, section 3. The families are declared in
   `packages/core/src/minecraft/families.ts`.
2. Reproduce: `npm run agents:build`, then `npm run mas -- session smoke --version <v>` (launches
   the game). The session log is in the `sessions` folder of the data folder.
3. Fix it in the family, within the boundaries of `docs/VERSION_COMPATIBILITY.md`, section 3:
   - a new version that breaks `fabric-26`: section 2 of this guide;
   - a family to add or rebuild: the procedure for adding a family in `agents/README.md`;
   - a family that has become too heterogeneous: split it and record the new boundary and its
     reason.
4. Never a fallback: no agent from another family, no image from another version (I-1, I-2). As
   long as the family is broken, the application must refuse the version with a clear message.
5. Prove it: `npm run agents:build`, then render the version again (`npm run mas -- render run
   --version <v>`), look at the images, and make a regression check of the family's other
   versions. If the images change, increment `renderRevision` (both places of section 2, D-204).
6. Update the proof table (`docs/VERSION_COMPATIBILITY.md`, section 7) and `CHANGELOG.md`.

If a download comes from a new host (a new loader repository, for example), add it to
`packages/core/src/minecraft/officialHosts.ts` through a reviewed change and a written decision
(D-37). The engine refuses any other host, redirects included. The current list: Mojang
(`piston-meta`, `piston-data`, `launchermeta`, `launcher`, `libraries.minecraft.net`,
`resources.download.minecraft.net`), Fabric (`meta.fabricmc.net`, `maven.fabricmc.net`) and Ornithe
(`meta.ornithemc.net`, `maven.ornithemc.net`).

## 5. Update signing key

Every published update is signed with an Ed25519 key. Installed applications accept the public keys
in `apps/desktop/src/main/updater/releaseKeys.json` **of their own version**. Each entry has four
fields: `keyId` (16 hexadecimal characters, the start of the SHA-256 of the public key),
`publicKey`, `addedAt`, `note`. A single defect (an identifier that does not match the key, an
unknown or missing field, a duplicate key) makes the whole file refused (D-108): the scripts stop
and the application accepts no key at all, hence no update.

**At commit `c55c6cd`, the list is empty.** The production key does not exist yet: updates are
disabled in the application, and `npm run release:verify` refuses to publish. The maintainer
creates it at the first release (`docs/RELEASE_GUIDE.md`, section 2).

### 5.1 Creating a key

```powershell
npm run release:keys -- --out C:\path\outside\repo\update-signing-key.pem
```

The script refuses a path inside the repository and a file that already exists. It writes the
private key without displaying it and prints the entry to copy into `releaseKeys.json`. Then: two
offline copies of the private key, on two separate media (encrypted drive, password manager); no
GitHub secret since D-132. Never a private key in the repository, in a log or in a conversation.

### 5.2 Planned rotation

The rule is D-100:

1. Generate the new key pair outside the repository
   (`npm run release:keys -- --out C:\path\outside\repo\new-key.pem`).
2. **Add** its line to `releaseKeys.json` without removing the old one; publish a version N
   **signed with the old key** (`MAS_UPDATE_SIGNING_KEY_FILE` still points to the old key).
3. Sign the following versions with the new key (`MAS_UPDATE_SIGNING_KEY_FILE` points to it; the
   `UPDATE_SIGNING_KEY` secret only if the GitHub Actions path is resumed, D-132).
4. When version N is widespread enough, remove the old key in a version signed with the new one.
   An installation older than N does not know the new key: it refuses the update and must be
   reinstalled by hand.
5. Keep two offline copies of the new key, then destroy the old key when nothing depends on it any
   more.

No lifetime is set for the key (D-100). Suggestion: decide every year whether to change it, and
change it anyway at the slightest doubt.

### 5.3 Compromised or lost key

- **Compromised** (someone else may have read it, but you still have it):
  1. Generate a new key pair at once (5.2, step 1) and sign with it from now on.
  2. Publish a version whose `releaseKeys.json` lists **only the new key**, signed with the new
     key. Installations that still accept only the old key refuse this update: they must be
     reinstalled by hand from the public repository.
  3. Alternative, if the compromise is judged limited (the key was read but the repository was not
     touched): follow the planned rotation so that healthy installations move to the new key by
     themselves, then remove the old key **as soon as possible**. Until an installation has received
     that version, it accepts a file signed with the stolen key; a real attack also needs access to
     the repository's releases or to the user's network.
  4. If the repository may have been touched, revoke the GitHub access used to publish (the token
     of the signed-in `gh`), and check that the repository's releases are the ones that were
     published.
- **Lost** (no copy left): rotation is impossible, since no version can be signed in a way the
  installed applications accept. Generate a new key pair and add it to `releaseKeys.json`, publish
  a new version signed with it, and **reinstall it by hand** on every machine (old installations
  refuse it). The two offline copies exist to avoid this case.

### 5.4 Publishing access

Releases are published from the maintainer's machine (`docs/RELEASE_GUIDE.md`, section 6), with the
GitHub authentication of the signed-in `gh` CLI, placed in `GH_TOKEN` for the publish command only.
No token is stored in the repository or in GitHub secrets.

## 6. Verifying libraries

The application repairs nothing by itself and makes no backup. Verification is for finding a
damaged or missing image early, while a healthy backup still exists.

```powershell
npm run mas -- library verify --library "D:\path\to\the\library"
npm run mas -- library verify --collection <id> --library "D:\path\to\the\library" --json
```

It checks each collection: index files, readable PNGs, SHA-256 and pixels, dimensions, images
outside the index, duplicate keys and paths, transactions left open. It repairs nothing and resumes
no transaction: it lists the findings with the proposed action. It only writes a report in
`REPORTS/` of each collection (`.json` and `.html`) and a history line, frozen collections included.

Exit code `0`: no finding. Code `1`: at least one finding, an undeclared folder, an unverified
collection or a report that could not be written. Details are in `packages/cli/README.md`.

In the application, the same verification runs from **Reports → Verify the library** or from
**Verify** on a collection's page.

**Backing up and restoring.** Libraries never go into Git (I-4). To back one up, when no command is
running (`mas library verify` reports no open transaction; `mas collection list` replays one left
open), copy the whole library folder to another disk, then verify the copy
(`npm run mas -- library verify --library <copy>`). A collection is self-contained: its folder
(`collections/<folder>/`, named after the collection since `library.json` 1.1, D-139) is enough,
provided `library.json`, which declares it, is kept too. Never empty a collection's `TEMP/` while
`METADATA/journal.json` exists, and never copy a library while `library-journal.json` sits at its
root (a folder rename in progress or cut: open the library once so that it is finished or undone):
they hold what makes recovery possible. To restore: put the folder back, point the commands at it (`--library`,
`MAS_LIBRARY_DIR`, or Settings → Library in the application), run `mas collection list` (which
resumes a transaction left open), then `mas library verify`.

Every quarter, also run a restore test: copy a backup into a test folder, verify it, then delete
it. The data folder is monitored with `npm run mas -- cache status`;
`npm run mas -- cache clean --sessions` lists what it would delete and deletes nothing without
`--yes`.

## 7. Quarterly real-game checks

Run locally, one game session at a time, for the reference version of each family (the
`minecraft_version` of its `gradle.properties`: 26.3, 1.21.11, 1.21.4, 1.21.1, 1.20.1, 1.19.2,
1.16.5, 1.13.2, 1.12.2, 1.8) and 26.2, which include the seven versions supported in 1.0.0-beta.1:

```powershell
npm run mas -- session smoke --version 26.3
npm run mas -- render run --version 26.3
npm run mas -- contact-sheet <session>
```

Open the contact sheet and look at the images; `mas reference compare <session>` lists what changed
against the local gallery. Then `npm run dist` and a manual trial of the installed application with
the real game. Compare with the previous run. A regression becomes a fix branch. The automated
real-game, package, update and performance runs are retired
([D-137](TECHNICAL_DECISIONS.md#d-137--one-tree-the-project-folder-is-the-public-repository-the-tests-are-retired)).

## 8. Adding a rendering feature

Wave U3 added the first features built on top of the rendered images rather than inside the agent:
sizes derived from the master image, and the studio's live render feed. A new feature of that kind
follows the same path.

- **The game renders, the application derives.** Every image of `LIBRARY\` comes from the game
  (I-1). What the application computes from it (a smaller size, a sprite sheet, a thumbnail) is
  derived from that master image, never drawn otherwise, never enlarged, and its result is checked
  (dimensions, visible pixels). A feature that needs a larger image needs a new render at that
  size, approved first (I-6).
- **One list of sizes.** The sizes offered are `SIZE_PRESETS` in `packages/contracts/src/sizes.ts`,
  used by the wizard, Settings and the exports. Adding one is a change of that list, its unit test
  (`packages/contracts/test/sizes.test.ts`), the user guide and `docs/ASSET_FORMAT.md` C.1; any
  integer from 16 to 2,048 stays valid in files and on the command line.
- **Formats grow by minor versions.** A new field is optional and written only when it is used
  (`collectionFormatVersion`, `exportManifestFormatVersion`): a file that does not use it stays
  byte for byte what the previous version wrote, and older versions keep reading and changing it.
  Prove it with a test before and after, then run `npm run schemas:build`.
- **The studio shows what the engine reports.** A new stage or counter is a field of
  `StudioSnapshotSchema` (`packages/contracts/src/ipc/workflows.ts`) set by
  `apps/desktop/src/engine/studioObserver.ts` from a real event, never from a timer; the simulated
  engine (`apps/desktop/src/renderer/testing/simulatedStudio.ts`, scenario `rendering`) shows it on
  the development pages, and the layout checks cover it. Motion uses transforms and opacity only,
  stays bounded, and stops with "Reduce animations" or the system's reduced motion.
- **Trial.** A real generation with the real game, isolated under `.mas-data\` with
  `MAS_CONFIG_DIR`, `MAS_DATA_DIR` and `MAS_LIBRARY_DIR`, and the written files checked (dimensions,
  transparency), as in the U3 report of `docs/MAJOR_UPDATE_PLAN.md`.

## 9. Adding an asset source (wave U6A)

An **asset source** is something the game draws an element's image from: the client jar of the
collection's version (`minecraft`, always the last), the resource packs of the collection's
environment (`pack-<12 hex>`, wave U6A), and the Fabric mods of wave U6B (`mod`). Each source is a
layer of a layered resource source and has an id in the index's `sources` (D-211, D-217). Wave U6A
built the path with packs and wave U6B followed it for mods (`environments/modLayers.ts`, D-224); a
new kind of source follows them.

1. **Where the layer is opened.** `resources/layeredSource.ts` reads layers top first, the jar last;
   the highest layer holding a path wins, a layer may hide the files below it (`hides`), and a
   resource's `.mcmeta` never comes from below its winner. Packs are opened by
   `environments/packLayers.ts` (`openEnvironmentLayers`, overlays and filter as the version applies
   them); the preview adds the jar (`workflows/preview.ts`, `openPlanResources`) and gives the layered
   source to `buildResourceGraph` and `fingerprintTargets`. A new kind of source opens its own layers
   in `environments/` and is placed where the game puts it (mods between the jar and the packs).
   Close every layer when done (they hold ZIP files open).
2. **What it changes.** With layers, each dependency is hashed from the winning file, the
   collection's `settingsFingerprint` covers what the game draws with, in order (for packs their
   SHA-256, never a name or an acceptance, D-217), the resource graph is
   1.1 (`sources`, `providers`) and the index 1.1 (`sources`, each element's `source`). The source
   kind joins `ASSET_SOURCE_KINDS` (`packages/contracts/src/assetSources.ts`), its id rule beside
   `packSourceId`, and the environment's identity (`environmentId`) and instance (D-215) take it
   into account. Then `npm run schemas:build`, and `docs/ASSET_FORMAT.md` (B.1, A.6) and the SDK
   (`packages/sdk`, a minor version) follow.
3. **Vanilla stays unchanged.** A collection without the new source must take the old code path and
   write the same bytes: `fingerprints.json`, `resource-graph.json` and `index.json` 1.0, the same
   `settingsFingerprint`, the same instance and `options.txt`. Prove it with a test that pins the
   files of a generation and integration on a fixture to their bytes before the change
   (`packages/core/test/workflows/environmentPreview.test.ts` does it for packs), then on a real
   collection: copy it under `.mas-data\`, compute its fingerprints with the code before and after,
   and compare (zero difference, section 7 of `docs/MAJOR_UPDATE_PLAN.md`).
4. **Read the game's code of each era.** Never guess a rule of the game: find the decompiled sources
   (`-sources.jar` of Loom or Ploceus in `%USERPROFILE%\.gradle\caches`, or `gradlew genSources` in
   the family's adapter, or `javap -c -p` on the client jar) and quote the class and method in the
   decision. For packs, what was read and must be read again for a new era:
   - the pack format of the version: `version.json` `pack_version` of the client jar from 1.14 (an
     int; `{resource, data}`; `{resource_major, resource_minor, …}` from 1.21.9), the table of
     `environments/packFormats.ts` before; a new shape of that field is refused until read
     (`VersionPackFormatError`);
   - how `pack.mcmeta` is judged (`PackCompatibility`, `PackFormat` from 1.21.9, `InclusiveRange`
     before), the overlay rules (`OverlayMetadataSection`) and the filter (`ResourceFilterSection`):
     `environments/compatibility.ts`, `packMetadata.ts`, `packLayers.ts` (D-212);
   - how `options.txt` selects packs (`skin` in 1.6.x, `resourcePacks` and
     `incompatibleResourcePacks` from 1.7.2, ids `vanilla` and `file/<name>` from 1.13; what
     `Options.loadSelectedResourcePacks` does with a compatible pack listed as incompatible):
     `minecraft/resourcePackOptions.ts` (D-214). A version outside the eras read is refused, never
     guessed: a new version that changes these classes extends the eras with a test;
   - for mods: what the loader adds as packs or resources. Fabric Loader adds none of a mod's
     `assets/` itself; Fabric API's resource loader module does (`MOD_RESOURCE_LOADER_IDS`), so the
     mods' layers are opened only when the environment holds it (D-224). No adapter carries Fabric
     API: the agent adds no resources.
5. **Trial.** A real generation of one version with a test pack generated by a script (never a pack
   copied from the game, I-4), its images compared with a collection of the game alone of the same
   version (the conflict view, D-218), and the vanilla collection's files compared before and after.

## 10. Fabric mods (wave U6B)

A collection's Fabric mods are checked by rules copied from Fabric Loader 0.20.1 and by three lists
kept in `packages/contracts/src/mods.ts`. Each list is open: an id is added by decision (a line in
the decision that owns it), in the same commit as its test, never guessed from a mod's name. No mod
is downloaded for a test: the jars of the tests are synthetic, written by the test itself.

### 10.1 Adding a renderer-replacing mod id

`RENDERER_REPLACING_MOD_IDS` lists the mods that replace the game's renderer or its shaders: a
collection refuses them (`renderer-replaced`, D-223), as it refuses a mod that `provides` one of
these ids.

1. Read the mod's own `fabric.mod.json` (its `id` and `provides`), from the jar its authors publish,
   without launching it; take the id exactly as written.
2. Check that it replaces the rendering (chunk or entity rendering, shaders), not only a setting or a
   menu: a mod that changes how an image is drawn without replacing the renderer is a matter for the
   checks of level warning, not for this list.
3. Add the id to the list with its reason in D-223, and a case to the checks' tests
   (`packages/core/test/environments/`). A collection that already holds this mod refuses its next
   render with that check; say so in the release notes.

### 10.2 Adding a resource-loader mod id

`MOD_RESOURCE_LOADER_IDS` lists the ids of the Fabric API module that adds every mod's `assets/` to
the game's resources (`fabric-resource-loader-v0`, and `-v1` where Fabric API publishes it). With one
of them in the environment, the mods' layers are opened between the packs and the jar
(`modResourcesLoaded`, D-224); without, the warning `no-resource-loader` is given.

1. Find the module in the Fabric API release concerned: its `fabric.mod.json` `id`, and the code that
   registers the mods' resource packs. Read that code to check that it adds each mod's `assets/` as
   the game's resources, in an order the layers can follow.
2. Add the id, with a line in D-224, and a test that a mod holding textures is drawn from its layer
   with it and gets the warning without it. A change of order between mods is a change of
   `settingsFingerprint` for every collection with mods: record it as a decision.

### 10.3 A new Fabric Loader version

The checks read what Fabric Loader 0.20.1 reads. Before raising `loader_version` (section 3.4):

1. Read, in the new loader's sources, what the checks copy and compare it with the code:
   - how `fabric.mod.json` is parsed (`ModMetadataParser`, its schema versions, the fields and their
     shapes): `environments/fabricModJson.ts`;
   - version parsing and predicates (`SemanticVersion`, `VersionPredicateParser`), and how a Mojang
     version id becomes the `minecraft` built-in mod's version: `environments/modVersions.ts`;
   - the mods the loader provides itself (`MinecraftGameProvider.getBuiltinMods`,
     `ModDiscoverer.createJavaMod`) and the jars it nests in its own jar (0.20.1: MixinExtras 0.5.5):
     `BUILTIN_MOD_IDS` (contracts) and the table `LOADER_BUNDLED` of `environments/modChecks.ts`,
     which holds one entry per loader version: a new version needs its own entry, or a mod that
     depends on a nested library of the loader gets a false `missing-dependency`;
   - which dependency failures stop the launch and which only warn: `environments/modChecks.ts` and
     the levels of `MOD_CHECK_RULES`.
2. Any difference is a decision (D-220, D-221 or D-222 amended), with its tests, in the same commit
   as the new version. The `fabricLog.ts` reader of the launch errors is checked against what the
   new loader writes.
3. Trial: a real generation with a synthetic mod per family (section 7), and a launch refused for a
   missing dependency, to see the check and the log agree.

Also re-read `DirectoryModCandidateFinder.isValidFile` (what `mods/` loads, which `layOutMods`
follows, D-223) and `FabricGuiEntry.displayError` (where `fabric.noGui` is read, D-227).

## 11. NeoForge: adding a Minecraft version, a new NeoForge release, the installer eras

A collection's NeoForge mods run on the version's NeoForge agent, with one pinned NeoForge release
per version (D-228), installed by Cubefolio's own reading of NeoForge's installer (D-233), and checked
by rules copied from FancyModLoader (FML, D-231). Every value below is read from NeoForge's own files
on `maven.neoforged.net` (the only NeoForge host, D-37), never guessed; no third-party mod is
downloaded for a test: the test mods are built from Cubefolio's own sources. The lists of section 10
(`RENDERER_REPLACING_MOD_IDS`) are shared: a NeoForge renderer id is added as in 10.1, read from its
`META-INF/neoforge.mods.toml` (D-232).

### 11.1 Adding a Minecraft version

NeoForge is offered on a version only when both hold:

- the version has a Fabric agent in a family compiled against Mojang's names (1.20.5 and later):
  first add the version to the Fabric family (section 2);
- NeoForge has a **stable** release for it: `maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml`
  lists the releases; a version whose releases all end with `-beta` is not offered (D-228).

Then:

1. **The release.** Take the latest stable release of the version. Its installer
   (`neoforge-<v>-installer.jar`) gives, in `version.json`, the FML version
   (`net.neoforged.fancymodloader:loader`) and the main class, and in `install_profile.json` the
   processors (11.3).
2. **The family.** In the NeoForge family of the same name (`NEOFORGE_FAMILIES`,
   `packages/core/src/minecraft/families.ts`), `gradle.properties`: add the version to
   `minecraft_versions` and a line `neoforge_version_<mc>=<release>`. `build.gradle.kts` repeats the
   Fabric family's table of source variants for the versions it builds: add the version's variant if
   the Fabric family gave it one. Regenerate the dependency verification
   (`gradlew --write-verification-metadata sha256 build -Pminecraft_version=<mc>`, D-130) and read
   what it added.
3. **Development launch** (`agents/README.md`, "NeoForge agents"): `runClient` on the game's Java up to
   the title screen, with `-Dmixin.debug.export=true`; every mixin of the list must apply or be shown,
   with `javap` on the patched game jar, to target a class loaded later. NeoForge patches some of the
   game's classes: a mixin that fails because of a patch gets a NeoForge-only copy of the same name in
   the NeoForge build (as `ChristmasChestMixin` up to 1.21.4, D-228), never a change of the Fabric
   code.
4. **The checks' tables** (`packages/core/src/environments/neoforgeChecks.ts`): `FML_OF_NEOFORGE`
   gains the release and its FML version; `neoforgeJarJar` gains the MixinExtras version that
   NeoForge's universal jar nests (its `META-INF/jarjar/metadata.json`). Without them the checks use no
   FML version (the 3.9 Maven dialect) and a mod nesting another MixinExtras range is not compared with
   NeoForge's own.
5. **Build and trial.** `npm run agents:build` (the version's NeoForge entry appears in
   `agents/dist/agents.json`), then a real trial in the application: the NeoForge installation with the
   real hosts (11.3), a generation with a test mod built from our sources, and one collection refused
   before launch. Only then the version stays listed (D-228); otherwise remove it from
   `minecraft_versions`.
6. **Documents.** The tables of D-228 and of `docs/VERSION_COMPATIBILITY.md` (section 2), and
   `agents/README.md`.

A **new family** (a new Fabric family of Mojang-named versions): a new
`agents/adapters/neoforge-<range>` copied from the closest NeoForge family, `fabric_adapter` and
`render_revision` set to the Fabric family's; then `NEOFORGE_FAMILIES` (`families.ts`), the preset of
`OPTIONS_PRESETS` (`minecraft/instanceManager.ts`, the Fabric family's), the agent's mod id in
`AGENT_MOD_IDS` (`environments/modChecks.ts`), the folder in `.github/dependabot.yml`, and the steps
above.

### 11.2 A new NeoForge release for a version already offered

The pinned release changes only by a decision (D-228 amended), never by itself: a collection's checks
compare with that release, and its mods may require it.

1. Read the new installer's `version.json` and `install_profile.json` and compare them with the
   current release's: FML version, main class, libraries, processors (11.3).
2. Read what changed in FML between the two FML versions where the checks copy it (D-231): how
   `neoforge.mods.toml` is read (`ModFileInfo`, `ModInfo`: `environments/neoforgeModsToml.ts`), the
   Maven version of `maven-artifact` it uses (`environments/mavenVersions.ts`: the 3.8 and 3.9
   dialects), `ModSorter` and `UniqueModListBuilder` (`neoforgeChecks.ts`), the version support matrix
   (`VersionSupportMatrix`), the `javafml` version it reports (`javaFmlVersionOf`), `ModsFolderLocator`
   (`isNeoForgeModFileName`, `minecraft/instanceManager.ts`), `ResourcePackLoader` (the layer order,
   `environments/modLayers.ts`, D-234) and the log lines `minecraft/neoforgeLog.ts` reads (D-233). Any
   difference is a decision with its tests, in the same commit.
3. Change `neoforge_version_<mc>` (the agent's `neoforge.mods.toml` requires that release or later),
   the two tables of 11.1 step 4, regenerate the dependency verification, `npm run agents:build`, and
   the real trial of 11.1 step 5. The agent's `renderRevision` is the Fabric family's: a release
   alone does not change it.
4. The variable `CI`: from NeoForge 26.3 (FML 12) the launch sets `CI=true`, which makes FML print a
   refusal and exit (`loaderStartOptions`, `NEOFORGE_CI_FROM`, `session/gameLauncher.ts`). A release
   whose FML changes `FatalErrorReporting` or `DisplayWindow.isSupportedEnvironment` is checked there.

### 11.3 The installer eras

`neoforgeInstaller.ts` (D-233) runs the client processors of `install_profile.json` itself, with the
version's Mojang Java, and only the tools and tasks it knows (`KNOWN_PROCESSORS`): installertools
`MCP_DATA`, `MERGE_MAPPING` and `PROCESS_MINECRAFT_JAR`, jarsplitter, AutoRenamingTool,
binarypatcher. `DOWNLOAD_MOJMAPS` is never run: the engine downloads the version's `client_mappings`
with the SHA-1 of Mojang's version file and writes it at the path the profile gives.

| Era | NeoForge | Client processors | Main class |
|---|---|---|---|
| a | 20.6 to 21.8 | MCP_DATA, DOWNLOAD_MOJMAPS (replaced), MERGE_MAPPING, jarsplitter, AutoRenamingTool, binarypatcher (installertools 2.1.2, 3.0.13 for 21.8) | `cpw.mods.bootstraplauncher.BootstrapLauncher` (module path; `checkIgnoredGameJar`, `minecraft/minecraftRuntime.ts`) |
| b | 21.10, 21.11 | DOWNLOAD_MOJMAPS (replaced), PROCESS_MINECRAFT_JAR (installertools 4.0.6) | `net.neoforged.fml.startup.Client` (plain classpath) |
| c | 26.x | PROCESS_MINECRAFT_JAR only (installertools 4.0.17), no mappings | `net.neoforged.fml.startup.Client` |

A release that brings another processor, task or tool is refused at installation
(`NeoForgeInstallError`, "not one the engine runs"). To accept it:

1. Download its sources jar from `maven.neoforged.net` and read it whole: what it reads, what it
   writes, whether it opens any URL. A tool that downloads is never run; what it would fetch is
   downloaded by the engine through the `Downloader`, from an allow-listed host, with a SHA-1 it can
   check (as `DOWNLOAD_MOJMAPS`).
2. Add it to `KNOWN_PROCESSORS` with a comment that cites what was read, and a test with the
   imitation of the official hosts (`packages/core/test/minecraft/neoforgeInstaller.test.ts`).
3. Real installation with the real hosts on a copy of the data folder (`MAS_DATA_DIR` under
   `.mas-data/`): the hosts contacted, the time, the files added, a second run that runs no processor;
   then the trial of 11.1 step 5.

A new main class, or a new way FML refuses a launch, is read in FML's sources before any trial:
`checkIgnoredGameJar` covers BootstrapLauncher only, and the watch of a refused launch
(`minecraft/gameProcess.ts`) knows the lines of `neoforgeLog.ts` only.

## 12. Reference documents

| Need | Document |
|---|---|
| Agent families and supported versions | `docs/VERSION_COMPATIBILITY.md` |
| Building the agents | `agents/README.md` |
| Publishing a version, D-17 | `docs/RELEASE_GUIDE.md` |
| Security model | `SECURITY.md` |
| `mas` command line | `packages/cli/README.md` |
| Decisions and tool versions | `docs/TECHNICAL_DECISIONS.md` |
| Contributing | `CONTRIBUTING.md` |
| User guide | `docs/USER_GUIDE.md` |

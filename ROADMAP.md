# Roadmap

Last updated: 6 December 2026.

## Where the project stands

The application is feature-complete for its first public release, **1.0.0-beta.1**: real rendering
of blocks, items and entities on seven exact Minecraft versions (1.8, 1.12.2, 1.16.5, 1.20.1,
1.21.11, 26.2, 26.3), libraries and collections, differential updates, exports, the `mas` command
line, the TypeScript SDK, a Windows installer and signed updates. It was built in twelve development
stages (waves 00 to 11), whose detailed reports are kept in the project's archived private
repository; the decisions they took are in [`docs/TECHNICAL_DECISIONS.md`](docs/TECHNICAL_DECISIONS.md).
Since then, wave U4 added eleven 26.4 snapshots, wave U5A every release from 1.13 to 1.21.11 and
the last patches of 1.8 to 1.12, and wave U5B the releases from 1.0 to 1.7.10: 93 versions in
fourteen families, and 94 with the release of 26.4 (D-244)
([`docs/VERSION_COMPATIBILITY.md`](docs/VERSION_COMPATIBILITY.md)). Wave U6A renders a collection with
resource packs, chosen and ordered on its Environment screen (D-210 to D-218). Wave U6B adds Fabric
mods to that screen, from Minecraft 1.15, checked before any launch (D-219 to D-227), validated by
the owner. Wave U6C adds NeoForge mods on eleven versions from 1.20.6, one loader per collection,
checked with NeoForge's own rules (D-228 to D-234); Forge mods are refused (D-229); it is validated by the
owner. Wave U7 adds a render cache shared across collections, the comparator of any two versions,
the provenance of an element in its sheet, the environment in `export.json` 1.2, the environment
changes in a collection's history and the explorer's provenance filters (D-235 to D-241); it is
delivered, tried with the real game, and validated by the owner. Every wave of the plan is done.

## Milestones

| Milestone | Condition | Reached |
|---|---|---|
| Feasibility proved | The seven witness renders on a recent and a historical version | 27 November 2026 |
| Complete rendering engine | Blocks, items, entities, six version families | 30 November 2026 |
| Updatable library | First real differential update | 30 November 2026 |
| Usable application | Complete window, explorer, studio, exports | 30 November 2026 |
| First public installer | `v1.0.0-beta.1` published on this repository's releases | |
| Stable version | `v1.0.0` published | |

## Next

The major update that follows `1.0.0-beta.1` is planned in waves U1 to U7, with the audit that led
to them: [`docs/MAJOR_UPDATE_PLAN.md`](docs/MAJOR_UPDATE_PLAN.md).

| Priority | Change |
|---|---|
| P1 | **More Minecraft versions.** Eleven 26.4 snapshots render since wave U4, chosen by their asset changes, and 26.4 itself since its release day (D-244), 47 historical versions since wave U5A and 28 more, 1.0 to 1.7.10, since wave U5B. Every version without a capture agent is refused. |
| P1 | Windows 11 trial of the installer and of real rendering |
| P2 | Resource packs: a collection rendered with packs and vanilla compared with a pack per element since wave U6A; the comparator of any two versions and the sources in an element's sheet since wave U7 |
| P2 | Equipped entities: armour, saddles, held items |
| P2 | Rename suggestions between versions |
| P3 | Entity poses and animations |
| P3 | Modded content: Fabric mods since wave U6B; NeoForge mods since wave U6C; Forge mods are not supported (D-229) |
| P3 | Linux and macOS |

Full ranking: [`docs/PRODUCT_SPEC.md`](docs/PRODUCT_SPEC.md), section 10.

## Recurring maintenance

| Event | Procedure |
|---|---|
| New Minecraft version | [`docs/MAINTENANCE.md`](docs/MAINTENANCE.md), "Adding a Minecraft version" |
| New major version of Electron or Node.js | Dependency update on a dedicated branch, `npm run check`, a build and a trial of the installed application (D-137) |
| Change to the export format | Rules of [`docs/ASSET_FORMAT.md`](docs/ASSET_FORMAT.md), part B.3 |

# Library: collections, staging area and transactional writes

This folder manages a library on disk (`docs/ASSET_FORMAT.md`, part A): `library.json`, the
collections, their staging area (`NEW/`, `UPDATED/`), their archive and their metadata. It only
imports `platform/` and `@mas/contracts`.

**Firm rule: only `transaction.ts`, `staging.ts` and `folderRename.ts` write into a library** (the last one only the library journal and the move of a collection folder, D-139). All the other modules of
`library/`, `diff/`, `workflows/`, `resources/`, `watch/` and `export/` go through them. Until D-137, a test read these folders with the TypeScript analyzer and refused
any disk-writing API elsewhere (`writeFile`, `rename`, `copyFile`, `cp`, `mkdir`, `rm`, `unlink`,
`open` for writing, `createWriteStream`, `atomicWriteFile`...).

| File | Role |
|---|---|
| `transaction.ts` | The journal, the steps, recovery, locks, disk checks, the `LibraryError` errors |
| `staging.ts` | Atomic deposit of an image in `NEW|UPDATED/<version>/`, update plan, difference images, pending versions, confirmed discard |
| `archive.ts` | Paths `ARCHIVE/<version>/<path>` and the steps of an integration (copy to the archive, then move) |
| `folderRename.ts` | The folder a name gives (`checkCollectionName`), the journaled move of a collection folder on rename, `recoverLibrary` (D-139) |
| `library.ts` | `initLibrary`, `openLibrary` (runs `recoverLibrary` first), `listCollections` |
| `collection.ts` | `createCollection`, `openCollection`, `renameCollection`, `duplicateCollection`, `freezeCollection` |
| `deletion.ts` | `deleteCollection` (confirmed: the folder to the Windows Recycle Bin, then out of `library.json`, D-243), `describeCollectionDeletion` (read only) |
| `profiles.ts`, `naming.ts`, `categories.ts`, `indexBuilder.ts`, `history.ts`, `verifier.ts` | Profiles, names, categories, index, history, verification (package LA): they prepare, `transaction.ts` writes |

## The transactional model (D-12, confirmed and refined)

A modification of a collection is **a transaction**: `runTransaction(collection, spec, options)`,
where `spec` lists `mkdir`, `copy`, `move` and `write` steps. The collection ends in the state from
before or the state from after, never in between, even if the process stops at any moment.

An integration flow calls it like this:

```ts
const collection = await openCollection(library, id, { write: true }) // lock, then recovery
await runTransaction(collection, {
  operation: 'integration',
  toRevision: collection.manifest.revision + 1,
  minecraftVersion: '26.3',
  steps: [
    ...integrationImageSteps(elements), // copy LIBRARY → ARCHIVE, then move staging → LIBRARY
    { op: 'write', to: ASSET_INDEX_PATH, data: index },
    { op: 'write', to: metadataFilePath('history'), data: history },
    { op: 'write', to: COLLECTION_MANIFEST_FILE, data: manifest },
    { op: 'write', to: reportPaths(reportId).json, data: report },
  ],
})
await collection.close()
```

Sequence:

1. **Refusal before any write.** A journal left open (`journal-open`), a frozen collection
   (`frozen`), a forbidden step (`invalid-step`), a wrong `collection.json` (`invalid-manifest`), an
   unreachable folder (`disk-unavailable`), read-only (`read-only`) or a disk too full for the bytes
   to write plus 8 MB of margin (`disk-full`, via `fs.statfs`).
2. **Preparation in `TEMP/<id>/`.** Each content to write is written and synced there (`w-<n>`) with
   its SHA-256.
3. **Journal.** `METADATA/journal.json` (`mas.journal`) is written in `TEMP/`, synced, then renamed:
   it exists before the first step. It lists all the steps, with their SHA-256.
4. **Steps, in order.** `mkdir`. `copy`: copy into `TEMP/`, SHA-256 check, then rename to the target;
   an identical target is skipped, a different target is refused (`archive-conflict`). `move`:
   rename. `write`: rename of the prepared file (atomic replacement on NTFS, with retries on
   `EPERM`/`EBUSY`).
5. **Closing.** The journal switches to `committed` (or `rolled-back`), then joins
   `METADATA/journals/<id>.json`, and `TEMP/<id>/` is emptied.

Additions to the text of D-12:

- **Backups in the journal.** Before a `move` or a `write` replaces an existing file, the transaction
  adds a `copy` step of that file: to `ARCHIVE/` for an image of `LIBRARY/` (required, I-5),
  otherwise to `TEMP/<id>/b-<n>` (index, history, `collection.json`). The journal format has
  therefore not changed.
- **Archive rules.** `ARCHIVE/` only receives copies (a duplication writes the copies of the source
  archive there, in a new collection); nothing ever leaves `LIBRARY/` or `ARCHIVE/`; no step deletes.
  A report is never rewritten. An identical file is not rewritten.
- **Locks.** `METADATA/collection.lock` per collection (a second process is refused with a message
  that names it; the lock of a dead process is taken over) and `library.lock` during a change of
  `library.json`.

## Recovery

`recoverCollection` is called by `openCollection` (and must be called at the start of every command).

- **Replay first**, from the first step: each step is idempotent and checked by its SHA-256 (done if
  the target already has the right content, to do if the source still has it). The `done` marks are
  not trusted: they are only recorded every 64 steps.
- **Rollback otherwise**, if a step is impossible (source gone or modified, archive conflict), in
  reverse order, from the state of the disk: a moved or written file goes back to its source, the
  backup is put back, a copy outside `TEMP/` is stored in `TEMP/`, a created empty folder is removed.
  Nothing is erased in `LIBRARY/` or `ARCHIVE/`.
- **Unreadable journal**: nothing is touched, error `recovery-failed`, the collection stays blocked
  until examined (`verifier.ts` reports it).
- **Impossible rollback** (backup copy missing or damaged, `TEMP/` emptied by hand): each copy that a
  rollback would put back is checked before anything is undone; if one is missing, nothing is
  touched, error `recovery-failed`, the journal stays open.
- A failure during recovery is itself recovered at the next opening.

Until D-137, the test `transactionFaults.test.ts` cut a realistic integration at each of its 47 failure points
(before the journal, before and after each step, before each rename, including that of `index.json`,
before and after the commit), in three variants (simple restart, damaged prepared contents, deleted
prepared contents), then reopens the collection: the fingerprint of the tree is always exactly the
one from before or the one from after. It also cuts the recovery itself at each of its points.
Finally, it empties `TEMP/` under the open journal at each of the 47 points: recovery ends before (29
points) or after (3), or refuses (`recovery-failed`, 15) without changing anything, at the first
attempt as at the next.

## Folder named after the collection (D-139)

A collection folder is `collections/<folder>`, where `<folder>` is the display name made safe for
Windows (`collectionFolderName` of `@mas/contracts`, rules in `docs/ASSET_FORMAT.md`, A.4). The id never
changes and never names the folder any more; a 1.0 library keeps its `collections/<id>` folders until
their next rename.

- **Choice.** `chooseCollectionFolder` (and `checkCollectionName`, read from the disk) compares the
  folder, without case, with every other entry of `library.json` and every entry of `collections/`
  (orphans and files included). For a rename, the collection's own folder never counts, and a folder
  that already is the target, or its `Name (n)`, stays (`unchanged`). Taken → `name-taken` with the
  first free `<name> (n)`.
- **Rename.** Under `library.lock`, the collection opened for writing (its lock held, its own
  recovery first): `library-journal.json` at the root (stage `prepared`), one `rename` of the folder
  (retried 8 times over about 5.5 s on `EPERM`/`EACCES`/`EBUSY`, then `folder-in-use` and the journal rolled back),
  `collection.lock` follows the folder (`moveCollectionLock`, the exit cleanup of `platform/lock.ts`
  too), stage `moved`, `library.json` rewritten atomically (format 1.1), stage `listed`, the `rename`
  transaction of the collection in the new folder, stage `named`, then `committed` and the journal
  moved to `<new folder>/METADATA/journals/<id>.json`. A failure of the name step moves the folder
  back. Fault points for tests (`faults`): `after-journal`, `after-move`, `after-list`, `after-name`,
  `after-commit`.
- **Recovery.** `recoverLibrary` (run by `openLibrary`, and under the lock before create, duplicate and
  rename) decides from the disk, not only from the stage: old folder present and new absent → rolled
  back; new present and old absent → finished forward (`library.json`, then the name); both or
  neither → `failed`, nothing written, the journal kept, and `listCollections` shows a problem on that
  collection. Library or collection held by another live process → `skipped-locked`.

## Frozen collections

A frozen collection (historical after its first integration, or frozen by choice) refuses any
modification: images, index, `collection.json`, staging area, archive, metadata, renaming. The
message says why and suggests creating a new collection. Reading and verification remain possible.

**Provisional decision, not yet confirmed by the maintainer**: the verification of a frozen
collection may write its report into `REPORTS/` and **one** line of `METADATA/history.json`, nothing
else. This is the explicit option `frozenAllowance: 'verification-report'` of `runTransaction`; the
transaction checks that the history keeps its lines and gains only one. The journal and `TEMP/` are
used as for any transaction (they are not part of the collection's content).

Duplication: the copy of a frozen collection stays frozen, unless it becomes a `current` or
`snapshot` collection (provisional: the most cautious choice).

Deletion (D-243): a frozen collection can be deleted, by an explicit and confirmed action; deleting
it is not changing it. Its folder goes to the Windows Recycle Bin whole, never deleted for good.

## Known limits

- Regenerating an already archived version for the same element gives `archive-conflict` (an archive
  is never overwritten): the regeneration flow (wave 06, package W) must choose another path or skip
  the copy.
- The space check is done before writing; another program filling the disk during the transaction
  gives a write error, then the rollback.
- A rename that `recoverLibrary` reports `failed` (both or neither folder present) needs a person:
  put the folder back at one of the two names, then open the library again.
- A duplication interrupted after the folder was created leaves an orphan folder, reported by
  `listCollections` (`orphans`), never deleted automatically.
- The architecture test only sees the known APIs (`node:fs`, the write helpers of `platform/`); a
  child process that would write is not detected.
- The staging area (`stageImage`, `discardStaging`) is not journaled: a deposit is atomic file by
  file, and a discard moves each folder with a single rename into `TEMP/` before erasing it.

# User guide

This guide explains how to use Cubefolio day to day: install it, create a collection of images,
keep it up to date, browse it, export it and back it up. It describes the application as built for
version `1.0.0-beta.1`.

> Cubefolio is an unofficial tool: it is not approved by or associated with Mojang or Microsoft.

## 1. Before you start

### What the application does

The application starts a real copy of Minecraft: Java Edition, in the version you choose, and has it
draw every block, every item and every entity. The images, transparent PNG files, are stored in
**collections**. A collection holds the images of one version of the game. When Minecraft releases a
new version, the application only redraws what changed and shows you each change before adding it.

Two words come up often in the window:

- **the engine**: the part of the application that works in the background (downloads, renders,
  writes to the library);
- **the capture agent**: the small module the application adds to its own copy of the game so that
  the game draws the images. A version of Minecraft can only be rendered if a capture agent exists
  for it.

### Limits to know about

- **Windows only**: Windows 10 or 11, 64-bit. A graphics card is required, because the game itself
  draws the images.
- **Unsigned installer.** The installer has no code-signing certificate for now (decision D-17).
  Windows therefore shows a SmartScreen warning (section 2).
- **Supported Minecraft versions**: only those that have a capture agent. Today these are 94
  versions: every release Mojang lists from 1.0 to 1.7.10 and from 1.13 to 1.21.11, 26.2, 26.3
  and 26.4, 1.8 and the last patch of 1.8 to 1.12 (1.8.9, 1.9.4, 1.10.2, 1.11.2, 1.12.2), and eleven 26.4
  snapshots. Other versions are listed
  but refused, with the reason. Details are in [VERSION_COMPATIBILITY.md](VERSION_COMPATIBILITY.md).
- **Internet connection**: needed the first time a version of the game is used (it is downloaded from
  Mojang's official servers) and to look for updates.
- **Resource packs**: from Minecraft 1.6.1 (one pack at a time in 1.6.x); the texture packs of 1.0 to
  1.5.2 are not loaded, and features only OptiFine draws are not drawn (section 5, "Render with
  resource packs").
- **Mods**: Fabric mods on the versions whose capture agent runs Fabric Loader (Minecraft 1.15 and
  later), NeoForge mods on eleven versions from 1.20.6, one loader per collection; mods that replace
  the game's renderer are refused, and Forge mods are not supported (section 5, "Render with Fabric
  mods" and "Render with NeoForge mods").

### Owning the game

You need a Minecraft: Java Edition licence. The application only asks you to state it by ticking
**"I own a Minecraft: Java Edition licence"**. Only this statement is kept, with its date. No account,
password or session is asked for: the application never connects to a Microsoft or Mojang account.
The application downloads Minecraft, Mojang's Java runtimes and the Fabric/Ornithe loader by itself,
from official hosts only, and checks every file's fingerprint (SHA-1). The game files stay in the
application's data folder and are never shared. Your own Minecraft installation is never read or
changed.

## 2. Install

1. Download `Cubefolio-Setup-<version>.exe` from the files of the latest release on the GitHub
   Releases page of `Kyoonit/cubefolio`. Releases marked "Pre-release" are betas.
2. Optional, but recommended: compare the file's fingerprint with the SHA-256 shown next to it on
   the release page. In a command prompt:
   `certutil -hashfile Cubefolio-Setup-<version>.exe SHA256`.
3. Run the file. Windows may show "Windows protected your PC". This message does not say the file is
   dangerous: it only says that Microsoft does not know the publisher yet, because the installer is
   not code-signed. Click **More info**, then **Run anyway**. If your antivirus holds the file back,
   check the fingerprint, then allow it or download it again.
4. The installer installs **for your Windows account only**: it does not ask for administrator
   rights. It lets you choose the installation folder. It always creates a Start menu shortcut; the
   desktop shortcut is only created if you tick **Create a shortcut on the desktop**. At the end, it
   can start the application.

Only one window of the application can be open at a time: starting it again brings the existing
window to the front.

## 3. First launch

The **Welcome** page guides you through two steps: **Licence** and **Library**. The **Next** and
**Back** buttons move from one step to the other.

1. **Licence**: tick "I own a Minecraft: Java Edition licence". Without this box you cannot go to the
   next step. The **Minecraft EULA** and **Usage guidelines** links open in your browser.
2. **Library**: the folder where the collections will be stored. By default:
   `C:\Users\<your name>\Documents\Cubefolio Library`. **Choose another folder** lets you pick
   another one, on another drive for example. The folder cannot be the root of a drive, a network
   path, the Minecraft folder (`.minecraft`) or a folder of the application. If the folder already
   holds a library, it is opened. Finish with **Create the library** (or **Open the library** if it
   already exists).

The application writes nothing outside this folder and its own data folder, apart from the exports
you ask for and the update cache (`%LOCALAPPDATA%\@masdesktop-updater`).

### Where the application keeps its files

| What | Where, by default | Can it be deleted? |
|---|---|---|
| Your library (the collections and their images) | `Documents\Cubefolio Library` | No: it is your work. Back it up (section 9). |
| Settings (`settings.json`, licence statement) | `%APPDATA%\Cubefolio` | Yes, but you will have to go through the first launch again. |
| Downloaded data (game versions, Java, game instances, thumbnails, game session logs) | `%LOCALAPPDATA%\Cubefolio` | Yes: everything is downloaded again when needed, except the resource packs below. The simplest way is **Settings → Cache**, which never touches them. |
| Resource packs you imported (section 5, "Render with resource packs") | `%LOCALAPPDATA%\Cubefolio\environments\packs` | Not without need: they cannot be downloaded again. A collection whose pack is missing refuses to render until you import the same pack again. |
| Mods you imported (section 5, "Render with Fabric mods") | `%LOCALAPPDATA%\Cubefolio\environments\mods` | Not without need, for the same reason: a collection whose mod is missing refuses to render until you import the same jar again. |

The exact locations are shown in **Settings → Folders**, with an **Open** button for each.

**Settings → Cache** shows the space each part of the downloaded data takes, and cleans the parts you
select, after a confirmation. One part is the **Shared render cache**: the images the game rendered
for your collections, kept so that another collection rendering the same element with exactly the same
version, settings, capture agent, packs and mods takes the image instead of rendering it again. Its
facts are the rendering contexts it holds, the contexts refused after a check, its entries and its
images. Cleaning it never touches a library: the game simply renders those images again when a
collection needs them (they are rendered, not downloaded). It cannot be cleaned while an operation
renders with it; the box says so.

## 4. The window at a glance

On the left, the **navigation rail** lists the eight sections:

| Section | Used for |
|---|---|
| **Dashboard** | See where the library stands and what to do next. A single main action is offered depending on the state. |
| **Collections** | Create, open, generate, rename, duplicate, verify, export and delete collections. |
| **Explorer** | Browse the images, search, filter, open an element's sheet, compare. |
| **Versions** | See the Minecraft versions, which ones are supported, and how much space they take. |
| **Rendering Studio** | Follow live what the game does during a render. |
| **Updates** | Update a collection to a new Minecraft version. |
| **Reports** | Read the history of operations and verify the library. |
| **Settings** | Set up the library, rendering, the game, the licence, the cache, exports, application updates and appearance. |

At the top, a bar shows the library and its state. At the bottom, the **activity bar** shows the work
in progress; a click leads to the screen concerned. Notifications appear at the bottom right.

Handy shortcuts: `?` shows the list of shortcuts, `Ctrl+K` or `/` puts the cursor in the search,
`Alt+1` to `Alt+8` open the sections in the order of the rail.

### The Versions section

Versions are grouped by series (such as 26.4) and dated, twenty a page. **Kind** shows all of them,
the stable releases or the snapshots; **Availability** shows all, the supported ones or those in the
cache. **Show the snapshots by default** is saved: the list then opens on All instead of Stable.
Each version says where it stands:

| Status | Meaning |
|---|---|
| **Supported** | A capture agent renders its inventory icons, block views and entity portraits. |
| **Partly supported** | Only the renders named were proven for it; the others fail, with the reason, when a collection asks for them. |
| **Not supported yet** | No capture agent is built for this exact version. |
| **Agent error** | Its capture agent is there but cannot be used; the engine says why. |

Only a supported or partly supported version can be installed.

**Check changes** on a version, or **Check the series** (its releases and snapshots, 100 at most),
tells what the game's assets changed compared with the version before: **No asset change**, **New
assets**, **Modified assets**, or **Needs renderer adaptation**. The last one is only a signal: only
compiling the capture agent can tell. Each version shows its verdict, what it was compared with and
when, and the files counted by group.

The check asks first. The confirmation says what is compared with what, and what is downloaded: the
game files of each version involved (the version and the one before it) that are not in the data
folder yet, about 40 MB each, from Mojang only. It never changes a collection or an image, installs,
starts or renders nothing, and never touches your own Minecraft. The files it downloads stay in the
cache, where an install finds them again: the version still reads **Not installed** and is listed under
**In the cache**. A panel follows the check; **Cancel
the check** keeps the versions already compared. At the end it says how many versions were compared,
what was downloaded, the results by verdict, and the versions that could not be compared, with why.

A check waits while the cache is cleaned, while another check runs, or while an operation uses the
version; without your confirmation that you own Minecraft (Settings), nothing is checked or
installed.

**Compare two versions** (at the top of Versions) compares any two versions or snapshots, file by
file. Choose the **Older version** and the **Newer version** (by default the latest release and the
one before it; **Swap** exchanges them), then **Compare**. The confirmation says what is compared and
what is downloaded from Mojang (about 40 MB for each version not in the data folder yet). The result
gives the files that differ, how many of them are images, how many images changed dimensions and how
many changed transparency, then the list of files: for each one whether it was added, modified or
removed and, for an image, its dimensions and its transparency (**Opaque**, **Cutout** or
**Translucent**) before and after. Filter it by change, or show only the dimension or transparency
changes. An image that cannot be read on one side says why. Nothing of the comparison is kept: it
stays on screen until you **Put away**; the game files downloaded stay in the data folder. A
comparison waits for a cache cleaning, a check or another comparison, and for the operations that use
one of the two versions; it needs the licence statement, like a check.

## 5. Create a collection

### The four kinds of collection

| Kind | What it does |
|---|---|
| **Current** | Follows the latest stable version of Minecraft and is updated by difference. This is the kind to choose to always have recent images. |
| **Historical** | Fixed on one version. It is **frozen** after its first integration: it can be read and verified, but never changes again. |
| **Fixed version** | Stays on the version you choose, a release or a snapshot, without being frozen: it can be generated again. |
| **Custom** | Your own selection. It keeps its version. The window does not offer a button to freeze it at this time. |

### The wizard

In **Collections**, click **New collection**. The wizard has four steps; nothing is created before the
last one.

1. **Version**: choose the Minecraft version in the list. Only versions with a capture agent can be
   chosen; for the others, the reason is written. **Show the snapshots** and **Show every version**
   widen the list. Then give:
   - a **Name**, shown in the application and editable later (suggested: `Vanilla <version>`). It
     also names the collection's folder, shown under the field (section 5, "The folder of a
     collection follows its name");
   - an **Id**: lower case letters, digits, dots, dashes and underscores. It identifies the
     collection in exports and commands and **never changes**;
   - the **Kind** (see above). The version you choose suggests one.
2. **Content**:
   - the **Views**: **Inventory icons** (blocks and items as the inventory shows them), **Block views**
     (each block in the world, in its states) and **Entity portraits** (mobs and other entities);
   - the **Categories**: every category, or only those you tick;
   - for entities: **Include the babies**, **Tropical fish** (named varieties, all or none) and
     **Cameras** (three-quarter, front, side, back; each camera adds a portrait of every entity);
   - the **Languages of the names**: English is always there; add for example `fr_fr`.
3. **Render**: **Sizes of the images** (in pixels), **Margin (%)**, **Supersampling** (×1 fastest, ×4
   smoothest edges but slower), **Enchantment glint** and **Size of the entities** (each fills its
   image, or one shared scale so that a chicken stays smaller than a horse). The suggested values come
   from **Settings → Rendering**.

   Tick one size, or several (16, 32, 48, 64, 128, 256, 512, 1,024 and 2,048 px are offered).
   Minecraft renders each element **once**, at the largest size ticked (**Rendered by Minecraft**);
   the smaller ones are **Derived by the exports** from that image, never enlarged, and the
   collection's page offers them when you export. A size that does not divide the largest one evenly
   (48 px from 512 px, for example) is allowed, with a warning: its images may look slightly blurred.
   The sizes are chosen here, once: to have a size larger than the one rendered, create a new
   collection at that size.
4. **Summary**: read it over, fix things with **Change**, then click **Create the collection**. The
   collection is created **empty**, at revision 0.

### Generate the images

The collection's page opens. Click **Generate**.

- The first time, the game version, its mod loader and its Java environment are downloaded from the
  official servers, then checked.
- A Minecraft window opens by itself. **Do not touch it** during the render: do not close it, do not
  resize it, do not click in it. You can keep using the application. The game closes by itself at the
  end.
- Progress is shown on the collection's page, in the activity bar and in **Rendering Studio**.
  **Cancel the generation** stops cleanly: the images already rendered are kept, and **Generate again**
  will go faster.
- **Rendering Studio** shows the run live: the **Stages of the run** (**Render**, **Check**,
  **Integrate**, **Export**, each **To come**, **Running**, **Done**, **Failed** or **Not for this
  run**), the elements planned, done and remaining, the rate and the time left, bars **By render
  type** and **By category**, and, under **Latest renders**, the images as the game captures them,
  newest first, with their source (**Vanilla**, or **Resource packs over the game** for a collection
  with packs). Each new image appears with a short fade; nothing moves when the
  game renders nothing, nor when **Reduce animations** is on (**Settings → Appearance**) or Windows
  asks for fewer animations.

At the end, the **The first images are ready** panel says how many images are waiting. The collection
does not change until you integrate them:

- **Integrate…** opens a confirmation that says what is going to change. Confirm with **Integrate N
  images**. Every waiting image goes in, except those you rejected in **Updates**. The integration
  is written as a single block: if it is cut (a power failure, for example), it is finished or undone
  the next time the library is opened;
- **Discard…** throws away the waiting images; **Generate** will render them again.

The panel also counts the elements whose render failed. Those the collection acknowledged as
expected are counted apart (**N expected failures**): see **Expected failures** in section 6.

A **Historical** collection becomes frozen at that moment.

On a collection's page you also find **Verify**, **Rename** (see below), **Duplicate** (the copy
keeps the images and the profile, with its own history), **Export**, **Open the folder** and **Delete the
collection** (see below), as well
as the **History** of its operations. Under a generation, a preview or a regeneration, the history
lists the **Environment changes since the previous generation**: each change of packs or mods made
since the previous rendering, with its date.

### The folder of a collection follows its name

The name you give a collection also names its folder in the library: renaming "Vanilla 1.16.5" to
"Survival icons" moves `collections\Vanilla 1.16.5` to `collections\Survival icons`. The same rule
names the folder of a new collection and of a copy. The collection's identifier never changes.

- Characters Windows does not allow in a folder name (`< > : " / \ | ? *`) become `_`, runs of spaces
  become one space, and the folder name stops at 64 characters (the displayed name keeps up to 200).
  Under the name field, the dialog shows the folder the name gives, or says that the folder stays.
- **Two collections never share a folder.** Folders are compared without regard to case, so "Icons"
  and "icons" collide. When the folder is taken, by another collection or by any other folder in
  `collections`, the dialog says so and offers a free name such as "Icons (2)": **Use "Icons (2)"**
  fills the field. **Rename** stays unavailable until the name is free. A name already used by
  another collection, case ignored, is refused the same way. The same applies when you create or
  duplicate a collection.
- **Folder in use.** If an Explorer window, a terminal or an antivirus keeps a file of the folder
  open, Windows refuses the move. Cubefolio tries again for a few seconds, then says so; nothing was
  changed. Close the window or program that uses the folder and rename again.
- A rename is refused while the collection is being generated, integrated, verified or exported, or
  while the whole library is verified. While a rename runs, the other actions on that collection
  (export included) wait for it. A frozen collection cannot be renamed.
- **Interrupted rename.** If the application or the computer stops in the middle of a rename, the
  next opening of the library finishes it or undoes it, so that the folder and the name agree. If it
  can do neither, the library still opens, the dashboard and that collection show the problem, and
  renames are refused until it is settled: the message names the file `library-journal.json` and
  says what to do. Cubefolio never deletes that file.
- A library made by an earlier version keeps its folders (named after the identifiers) until each
  collection is renamed. Once a folder follows a name, an earlier version of Cubefolio can no longer
  open the library.

### Delete a collection

**Delete the collection**, at the end of the buttons of a collection's page (in red), removes a
collection you no longer want, a frozen historical collection included. A dialog asks you to
confirm it first: it names the collection, its folder and its number of images, says when it is a
historical collection (the record of its Minecraft version goes with it), and lists what stays.
**Cancel** is the first button and has the focus; only **Delete** deletes.

- **Nothing is deleted for good.** The collection's folder (its images, index, history and reports)
  is sent to the **Windows Recycle Bin**, then the collection leaves the library's list. A notice
  says so and you are back on the list of collections.
- **Exports already written elsewhere are not touched.** Exports that were kept in step with the
  collection are no longer refreshed (their files stay where they are).
- **Restoring.** In the Recycle Bin, **Restore** puts the folder back in the library's collections
  folder, with all its files. The library does **not** list it again by itself: the verification of
  the library (Reports) shows it as a folder the library does not list. Its images can be used from
  the folder directly.
- **When it is refused.** Nothing is changed when the collection is being generated, integrated,
  verified or exported, when an interrupted change is not settled yet, when another program holds
  the collection, or when Windows does not take the folder into the Recycle Bin (a network or
  removable drive, a Recycle Bin turned off or too small, a file kept open): the page says why. If
  the folder reached the Recycle Bin but the library could not be updated, the page says so: restore
  the folder to keep the collection, or delete the collection again to remove it from the list.
- From the command line: `mas collection delete <id>` says what would be deleted; add `--yes` to
  delete it.

### Render with resource packs: the Environment screen

A collection can be rendered with **resource packs**: the game loads them as its own pack screen
would, and draws every image with them. A collection without packs is rendered by the game alone, as
before. On a collection's page, **Environment** opens the screen of its environment, in seven parts:

- **Game version**: the Minecraft version, the kind of collection, the **Pack format** of the version
  (read from its game files: "Not known yet" until the version is installed, **Open Versions**) and how
  many packs it takes;
- **Resource packs**: what the integrated images were drawn with, the list of packs, what must be
  fixed before saving, the **Packs kept** and the two import buttons;
- **Mods**: the Fabric mods the game loads, their checks and the **Mods kept** (below, "Render with
  Fabric mods");
- **Rendering**: the render and sizes of the collection, the same with or without packs, and the
  **Game instance** of this list of packs with its size on disk ("Not prepared yet" before the first
  generation);
- **Conflicts**: which pack each integrated image takes its files from (below);
- **Classes of the elements**: what each element of the last generation is drawn from;
- **Diagnostics**: the text to copy for a bug report, and the game's logs.

**Import a pack.** **Import a ZIP** takes a `.zip` file; **Import a folder** takes an unzipped pack
(the folder that holds `pack.mcmeta`). A pack is read as untrusted input: every file is checked before
it is kept, and nothing in it is ever run. Cubefolio keeps its own copy, named by its SHA-256
fingerprint (a folder is zipped first), in its data folder: the same pack is kept once, whatever its
file name, and the original can be moved or deleted afterwards. The progress shows on the screen and
in the activity bar; at the end, "*name* is kept" (or "was kept already: nothing was written") offers
**Add it to the list**. A ZIP holds at most 100,000 entries, 256 MiB a file and 4 GiB in all; a folder
at most 65,534 files. A refused import says why and keeps nothing: no `pack.mcmeta` at the root (or
one inside a sub-folder: import that sub-folder), an encrypted or damaged archive, a link or a junction
in the folder, a file named after a Windows device (`con`, `aux`…), a file too large.

**Order the list.** The list reads top first, as in Minecraft: when two packs hold the same file, the
one higher in the list wins. A pack added from **Packs kept** (**Add to the list**) goes to the top.
Each pack has buttons to move it up or down and to remove it, the same with the mouse and the
keyboard (no drag and drop), a badge and its **Details** (description, formats declared, overlays,
filter, origin, size, files, SHA-256). Removing a pack from the list never deletes it: it stays in
**Packs kept** for any collection.

**Compatibility.** The badge gives the game's own verdict for the version, with the reason:

- **Compatible**: made for the version's pack format, or declaring a range that includes it;
- **Partially compatible**: made for another format. As in Minecraft, the game loads it only once
  accepted, and some of its files may not apply;
- **Incompatible**: the game cannot use it with this version (it declares no format the version
  reads): remove it;
- **No longer kept**: the copy is missing from the data folder: import the pack again, or remove it;
- **Not checked**: the version's pack format is not known until its game files are installed.

**Accept a pack.** Every pack the version can load (neither incompatible nor missing) has the box
**Load it even on a version that says it was made for another**, unticked when the pack is added.
On a partially compatible pack it is needed: without it the list cannot be saved. On a compatible
pack it is optional, "accepted ahead": a **Current** collection updated later to a version that calls
the pack partially compatible still renders with it. Without that box, such an update stops before
the game starts ("A resource pack of the list was made for another version…"), and its details name
the pack and the version: tick the box on the **Environment** screen, or remove the pack, then run
the update again.

**Save.** Changes to the list are only a draft: **Undo the changes** drops them. **Save the list…**
opens a confirmation that lists the packs added, removed and moved and those accepted (or no longer
accepted), says what the next render does, and what stays untouched (the images, the packs kept,
your own Minecraft installation). Confirm with **Save the list**. Nothing is rendered then: the list
is written in the collection with a line in its **History**. At the next generation or update, a new
list of packs, or a new order, renders every element again; the differences wait for your approval
in **Updates**, like any other change, and the images that did not change stay as they were. A change
of acceptances alone renders nothing again, as the confirmation and the saved message say. While the
integrated images were drawn with another list, a banner says so ("The packs changed since the
integrated images were drawn").

The list cannot change when the collection is:

- **frozen** (a Historical collection after its first integration): duplicate it, the copy has an
  environment of its own;
- waiting in the **staging area** (a preview not integrated or discarded yet): **Open Updates** and
  finish it first;
- **busy**: an operation works on it; try again once it ends.

**Conflicts.** For each source of the integrated images (each pack, then the game): **Images it
wins**, **Files it holds** and **Files it overrides** (the files it wins while a source below it
holds them too). Below, **Elements a pack changes** lists, twenty
a page, the elements that take at least one file from a pack, with the winner and the packs that hold
their files; **Source** keeps one pack. An element opens its **Sources** page: the final image, the
base, the packs that override it and the winner, each file with the sources that hold it (the first
wins) and, side by side, the same element in a collection of the same version drawn by the game alone,
with the number of pixels that differ. Without such a collection, the page offers **Create a
collection** of that version without packs.

The packs and the game instances live in the application's data folder, not in the library (section
3, "Where the application keeps its files"). The command line does the same with `mas packs` and
`mas environment` ([`packages/cli/README.md`](../packages/cli/README.md)).

Limits:

- **Minecraft 1.0 to 1.5.2** use texture packs, which Cubefolio does not load: the list stays empty
  and the screen says why.
- **Minecraft 1.6.1 to 1.6.4** apply one resource pack at a time: a collection of those versions takes
  one pack. Later versions take up to 32.
- **OptiFine features** (connected textures, CIT, emissive textures) are not drawn by the game alone:
  a pack that relies on them is rendered as Minecraft draws it, without them.
- **Elements drawn by code** (entity portraits, for example) have no known winner: the resource graph
  names no file for them, though a pack may still change them; the comparison with a vanilla
  collection still shows the difference.
- The comparison is one element against one vanilla collection of the same version; a comparator of
  any two collections, with dimension and transparency changes, comes in a later update.
- A list of packs cannot be saved while the version's game files are not installed (its pack format
  is not known yet): install the version in **Versions** first.
- **Filters** (Minecraft 1.19 and later): a pack can hide files of the packs below it with patterns.
  When Cubefolio cannot read a pattern exactly as the game reads it, the render stops before the
  game starts and names the pack: remove the pack. The game itself would apply such a pattern, or
  ignore the whole filter when the pattern is invalid; Cubefolio does not guess which. Such a pack
  is still imported, and renders with versions before 1.19, which never read filters.
- An earlier version of Cubefolio refuses a collection that has packs (it cannot read them), and a
  history that holds a change of packs.

### Render with Fabric mods

A collection of a version whose capture agent runs Fabric Loader (Minecraft 1.15 and later) can be
rendered with **Fabric mods**: the game loads them next to the capture agent, and the images show the
blocks, items and entities they add, drawn by the game itself. A collection without mods is rendered
as before. The **Mods** part of the **Environment** screen gives the loader (the Fabric Loader of the
capture agent, 0.20.1 today), the Java the version runs on and the agent family. A version whose
capture agent runs on Ornithe (Minecraft 1.0 to 1.14.4) takes no mod, and the part says so.

**Import mods.** **Import mods (.jar)** opens the system picker for one or several `.jar` files, at
most 64 at once; you can also drop `.jar` files on the **Mods** part. A jar is read as untrusted
input: its files are checked before it is kept, and nothing in it runs before you accept it (below).
Cubefolio keeps its own copy, named by its SHA-256 fingerprint, in its data folder, with the jars the
mod holds inside it: the same jar is kept once, whatever its file name. **Cubefolio never downloads a
mod or a dependency**: you import each jar yourself. A refused jar does not stop the others: the
result lists each mod kept and each jar refused with the reason, for example not a `.jar` archive,
damaged, encrypted, an entry whose name could leave its folder, too large (at most 1 GiB, 100,000
entries, 256 MiB a file and 4 GiB in all with the jars inside it), no `fabric.mod.json` at its root
(a Quilt mod's `quilt.mod.json` is not read either, as Fabric Loader does not read it), a
`fabric.mod.json` Fabric Loader would not read, or a jar inside it missing. NeoForge mods are kept
too (next section). A Forge mod is recognised and named, then refused: Cubefolio does not load Forge
mods. A jar that describes itself for both Fabric and NeoForge is refused: import the jar made for one
loader.

**The list.** The game loads the mods as a set, and Fabric Loader decides their order: the screen
shows them by mod id. Each mod gives its name, version, mod id, file, the jars inside it, the Java its
classes need, the namespaces of its files and how many elements of the last generation are its own,
a badge (**Accepted**, **Never launched**, **No longer kept**) and **Details** (description, side,
dependencies, what it provides, entry points, size, SHA-256…). **Mods kept** lists every mod imported;
**Add to the list** adds one. Removing a mod from the list never deletes it. A collection takes at
most 256 mods.

**Checks before a launch.** Cubefolio checks the list with Fabric Loader's own rules, without
launching anything, against the version, the Fabric Loader of its capture agent and its Java. Each
check gives the problem, what was **Expected** and **Found**, its **Effect on the images** and the
**Solution**, at one of three levels:

- **Error**, the generation or update is refused before the game starts: the version takes no mod;
  a mod is no longer kept, or was never accepted; a mod replaces the game's renderer; one mod id is
  given twice; a dependency is missing, or at a version it refuses; a mod is not made for this
  Minecraft, this Fabric Loader or this Java; its classes need a later Java; a mod breaks another of
  the list;
- **Warning**, the images may lack or differ: a server mod (the client does not load it), a declared
  conflict (Fabric Loader loads both), a recommended mod missing, and mods holding textures or models
  with no resource loader in the list (below);
- **Note**, nothing to do: a condition on the Minecraft version Cubefolio cannot check for this
  version id (the game checks it at launch), a suggested mod missing, or a `breaks` on a mod whose
  version Cubefolio cannot know yet.

The checks cannot see everything: a mixin that does not apply, for example, is seen only when the
game starts (below, "Diagnostics").

**Fabric API and the mods' textures.** The game reads a mod's models and textures only through a
resource loader, the one in Fabric API. Without it in the list, the mods' elements are drawn without
their files (the warning above says so). With it, the mods' files sit between your resource packs
and the game: a resource pack still wins over a mod.

**Accept and save.** Changes to the mods are a draft too: **Undo the changes to the mods** drops
them. **Save the mods…** opens a confirmation that lists the mods added and removed and the errors
the checks find. The first launch of a mod on this computer needs your acceptance: the confirmation
then shows the warning "Before the first launch of…": a mod runs its own code with the rights of your
Windows account, it can read and change your files like any program you start, and the separate game
folder keeps your own Minecraft apart but is not a sandbox. Add only mods from sources you trust.
**Accept and save** accepts the mods and writes the list; a mod accepted once is not asked again.
Nothing is rendered or launched then. At the next generation or update, the game starts with these
mods and renders every element again; the differences wait for your approval in **Updates**. A list
cannot be saved while the version takes no mod, a mod is no longer kept, or it holds more than 256
mods; a list with other errors is saved, and the next render is refused until they are solved. When
a saved mod still waits for your acceptance, **Review and accept…** opens the same confirmation. The
collection's page then shows a **Fabric mods** line, and the confirmations of **Generate** and of an
update name the mods and say that they run their own code.

**Classes of the elements.** After a generation, each element has a class, filtered by namespace and
class: **In the files** (its models and textures are in its own mod's files or the game's),
**Registered at load** (the game lists it, but no file describes it: the game draws its fallback),
**Generated at run time** (drawn by code: entity portraits, tints, special renderers), **Depends on
the environment** (its image uses a file that a pack or another mod provides) and **Not renderable**
(its render failed, with the failure code). The list shows twenty elements at a time (**Show
more**), and the namespace filter offers only the namespaces that have elements.

**Diagnostics.** **Copy diagnostics** copies a plain text for a bug report or a forum: the versions,
the loader, Java, the packs, the mods with their checks and the end of the game's log. Your user name
and your folders are left out (`~` and `<data>` stand for them). **Open logs** opens the game's logs
folder of this environment (the button waits for its first launch). When Fabric Loader refuses to
start the game, the render stops within seconds with the loader's own sentence, read from that log,
naming the mod; nothing is changed in the collection. Running it again changes nothing until the mod
is fixed: remove or replace the mod it names, or import what it needs.

The mods live in the application's data folder, not in the library (section 3). The command line has
`mas mods list` and `mas mods import <jar>…`, and `mas environment set --mod …` (or `--no-mods`;
`--yes` shows the warning and accepts), `mas environment checks`, `elements` and `diagnostics`
([`packages/cli/README.md`](../packages/cli/README.md)).

Limits:

- **Fabric from Minecraft 1.15, NeoForge on eleven versions from 1.20.6 (next section), no Forge.**
  The versions whose capture agent runs on Ornithe take no mod.
- **Mods that replace the renderer are refused** (Sodium, Iris, Canvas, VulkanMod, Nvidium,
  OptiFabric, and ports such as Embeddium, Rubidium, Magnesium and Oculus): with them the images
  would no longer be drawn by the game's own engine.
- **Cubefolio checks what a mod declares, not what it does.** A mod can still fail at launch or
  change other images; the checks, the diagnostics and the logs say what they can.
- **Elements the game does not list are not rendered**: an element appears only when the mod adds it
  to the game's registries, as the game's own elements are.
- **Which mod wins a shared file** follows the order Cubefolio assumes for Fabric API (the greatest
  mod id on top), not read from Fabric API itself: when it differs, the conflict view and the classes
  may name the wrong mod, while the images stay the game's.
- **Each environment takes about 38 MB on disk**, most of it Fabric's own copy of the game, like an
  environment of packs.
- An earlier version of Cubefolio refuses to change or render a collection that has mods: its file
  format is newer.

### Render with NeoForge mods

A collection can be rendered with **NeoForge mods** on the versions that have a NeoForge capture
agent: Minecraft 1.20.6, 1.21, 1.21.1, 1.21.3, 1.21.4, 1.21.5, 1.21.8, 1.21.10, 1.21.11, 26.2 and
26.3. Each runs one NeoForge version, chosen by Cubefolio (for example NeoForge 21.1.268 for
Minecraft 1.21.1; [`VERSION_COMPATIBILITY.md`](VERSION_COMPATIBILITY.md), section 2, lists them).
Everything of the previous section applies: import, the list, the checks, the warning and the
acceptance, the classes, the diagnostics. What differs:

- **One loader per collection.** A collection takes Fabric mods or NeoForge mods, never both: the
  first mod added decides. The **Mods** part lists the **Loaders** the version takes, each with its
  version and capture agent, and says which one the collection's mods use; each mod carries a
  **Fabric** or **NeoForge** badge. A mod of the other loader is not added from **Mods kept** (it stays
  kept for another collection), and a list of both cannot be saved. The **Game version** part has a
  **Starts with** line: the game alone, Fabric Loader, or NeoForge with its version.
- **NeoForge is installed by Cubefolio**, in its own data folder, the first time a collection with
  NeoForge mods of that version is rendered: its installer, from NeoForge's official server, and the
  files it needs, each checked, then the steps its installer runs to prepare the game, run with the
  version's Java. With the game itself already installed, in trials the first time: about 5 s and
  55 MB for 26.2 and 26.3, 6 to 12 s and 60 MB for 1.21.10 and 1.21.11, 12 to 45 s and 90 to 115 MB
  for 1.20.6 to 1.21.8 (longer when no NeoForge was installed before); about 1 s the next time. Your own Minecraft and its launcher are never
  touched.
- **The checks follow NeoForge's rules**: each dependency is required, optional, incompatible or
  discouraged, with a version range; a dependency for the server side only is not checked, as the
  client skips it. The errors add: a mod made for the other loader; a mod declared incompatible with
  another of the list; mods whose load order goes round in a circle; a mod that needs another NeoForge
  version, or another version of its language loader. The warnings add a mod that advises against
  another of the list (NeoForge loads both). **Details** of a NeoForge mod give its language loader,
  license, the mods in the jar, their dependencies (type, range, side, order) and the jars inside it
  (Jar-in-Jar), mods and libraries.
- **No resource loader is needed**: NeoForge always loads the mods' models and textures. Which mod
  wins a file two mods provide follows the order NeoForge loads them; a resource pack still wins over
  every mod.
- **When NeoForge refuses to start the game**, Cubefolio sees it in the game's log within seconds,
  stops the game and gives NeoForge's own sentence ("NeoForge refused to start Minecraft … with the
  mods of the collection: …"); nothing is changed in the collection. NeoForge refuses the same list
  every time: fix the mods first. In trials on 1.21.1 the game was stopped 4 to 5 s after its start;
  a mod whose mixin fails makes the game close by itself a few seconds later (these refusals were
  tried from the command line, not yet in the window).
- Renderer replacements for NeoForge are refused as for Fabric: Embeddium, Rubidium, Magnesium,
  Oculus, Xenon, Celeritas, and Sodium and Iris for NeoForge, also when a mod carries one inside it.

Limits:

- **NeoForge before 1.20.6 is not offered**, nor the versions NeoForge has only test (beta) releases
  for (1.20.5, 1.21.2, 1.21.6, 1.21.7, 1.21.9, and 26.4 for now), nor the 26.4 snapshots.
- **Forge mods are not supported.** A mod made for NeoForge before 1.20.5 describes itself as Forge
  mods do and is refused the same way.
- **Two jars giving the same mod id are an error**, where NeoForge would keep the newest one silently.
- **Some of the game's own images differ with NeoForge** (11 to 24 per version: faces that are not
  square to the axes lit lighter or darker, and the blaze's rods on 1.21.8 to 1.21.11), because
  NeoForge itself draws them so. Moving a collection to or from NeoForge mods changes those images.
- **A mod id with dots is refused at import**, although recent NeoForge releases accept it.
- An earlier version of Cubefolio, which knows Fabric mods only, refuses to change or render a
  collection with NeoForge mods: its file format is newer.

## 6. Update a collection

When Minecraft releases a new stable version, the **Dashboard** announces it ("Minecraft X is out")
with **See the update**. The **Updates** section shows it too: it reads Mojang's catalog and changes
nothing. **Check again** reads that catalog again.

Only a **Current** collection moves to a newer version. A Fixed version or Custom collection keeps its
version: a preview renders it again with the same version. A frozen Historical collection is never
updated.

If no capture agent supports the new version yet, the screen says so ("No capture agent supports
Minecraft X yet"): you have to wait for an application update that adds it (section 10).

### 1. Preview

In **Updates**, open the collection, then click **Preview Minecraft X** and confirm. The game only
renders the elements whose sources changed, plus a small **control sample** picked at random. The
**Render every element again** box renders everything: it is slower, and it finds changes the sources
do not show. The screen recommends it when the control sample finds differences.

Nothing changes in the collection during the preview. The result is a plan: **New**, **Modified**,
**Removed**, **Failed**, **Unchanged**.

When another collection already rendered some of these elements with exactly the same version,
settings, capture agent, packs and mods, the preview takes their images from the shared render cache
instead of rendering them, and the game renders a sample of them again to check them. Each of those
images carries the badge **From the render cache** in the review, and the review says how many images
came from the cache and how many were checked again. Both come from the plan the preview saved, so
they show whoever ran the preview (this window, the window before a restart, or `mas update preview`).
When the window did not follow the preview itself, it counts the images marked in the plan; an image
taken from the cache and identical to the collection's is unchanged and not listed, so the review then
says **At least N images**. If a check gives different bytes, nothing is taken from the cache: every
image is rendered by the game, the context is never used again, and the review says so. **Render every
element again**, and the regeneration of chosen elements, never use the cache.

The cache saves time when renders are slow (large sizes, many elements). For the first generation of
a collection that can use it, the game is started once more, to list the elements; at small sizes this
extra start can take longer than the renders it saves.

### 2. Review

Click **Review N elements**. Each new or modified element is shown, one by one. A modified element
opens in the comparator: the collection's image next to the new render, with the reason for the
change.

- **Accept** (`A`), **Reject** (`R`), **Skip** (`S`), arrows `←` `→` to move, `U` or `Ctrl+Z` to undo
  the last decision.
- **Grouped decisions**: accept or reject a whole class, or everything still pending. Each grouped
  decision is confirmed and can be undone.

A large release can list hundreds of modified elements. Each one says the share of its pixels that
differ from the collection's image ("0.391 % of the pixels differ"); you can decide by that share:

- **Order**: the list of modified elements in **Updates** and the review can show **Least different
  first** or **Most different first** (or **Plan order**). Elements without a measure (new ones, or
  modified ones whose size changed) come last. **Review N elements** opens the review in the order of
  the list.
- **Decide by difference** (in the review): pick a threshold, **0.5 %**, **1 %**, **2 %** or **5 %**.
  The card says how many pending modified elements differ by at most that share; **Accept these N**
  or **Reject these N** decides them at once, after a confirmation. Decisions you already took are
  kept, and elements whose size changed are never decided this way. `U` or `Ctrl+Z` undoes it like
  any other decision.
- **Check the rest by eye**: the filter **Over X %** (or **Review only these N** in the card) shows
  only the modified elements that differ by more than the threshold, or whose size changed.

Decisions are saved in the plan; nothing is written to the collection yet.

### 3. Integrate

**Go to the integration**, then **Integrate…**: the confirmation says what changes and what stays as
it is. Confirm with **Integrate**. While elements are still undecided, the first choice is **Accept
the N undecided and integrate…**, which accepts them and integrates everything else with them;
**Integrate only the decided ones…** leaves them out, and its confirmation says when no image goes
in.

- Replaced images are **archived**, never deleted (the collection's `ARCHIVE` folder).
- An element removed from the game is marked as removed; its image is kept.
- Rejected elements, or those left undecided, are not integrated: they keep their previous image and
  come back at the next update. Their images stay in the staging area, shown on the collection's
  page as **Left out of the last integration**: discard them, then **Preview again with** the
  same version to bring these elements back now. (The **Integrate…** of the collection's page
  integrates the undecided elements too.) As long as an element keeps an image older than the
  collection's version, the collection's page names it (**N elements still have images older than
  Minecraft X**) and Updates says **Up to date, except N elements**.
- Failed elements can be rendered again afterwards (**Render N elements again…**).

#### Expected failures

Some elements fail in every version, always for the same reason: the game draws nothing for air or
the light block (`empty_render`), and some blocks have no inventory image (`unsupported`). Rendering
them again changes nothing, and Cubefolio never makes an image up in their place. So that a new
failure does not get lost among them, a collection can **acknowledge** such a failure as expected:

- In the **Failed** list of a preview, or under the failures of the last integration, **Mark as
  expected…** acknowledges one element. When several elements failed with the same code, **Mark the
  N "code" failures as expected…** acknowledges them all at once. The confirmation says it plainly:
  no image is produced or replaced; only how the failure is counted changes.
- From then on, everywhere the collection's failures are shown (the preview, the confirmation of an
  integration, the collection's page, the reports, **Rendering Studio**), the **new failures** come
  first and are counted as failures. The **expected failures, acknowledged** come after them, in a
  quieter list, counted apart: they are never hidden.
- An acknowledgement holds for one element **and one failure code**. If the element later fails with
  another code, it is a new failure again. If it renders, its acknowledgement is listed as **no
  longer used**; it is never removed on its own. **No longer expected…** takes an acknowledgement
  back.
- **Render N elements again…** leaves the expected failures out; tick **Also render the expected
  failures again** to include them.
- A frozen (historical) collection can no longer change: acknowledge its failures before the
  integration that freezes it.

After the integration: **Open the report**, or **See the new and modified elements in Explorer**. To
give up on a preview, **Discard this preview…** throws away the waiting images without touching the
collection.

## 7. Explore and compare

### Browse

**Explorer** shows every element of a collection, as the game rendered it. Choose the collection at
the top, then:

- **Search**: by name, in English, or by identifier. One typo per word is tolerated.
- **Filters**: type, render, category, creative tab, version added, whether new at the latest update,
  status, variants, entity group; then **Namespace**, **Source** (the game, a resource pack, a mod, or
  drawn by code), **Pack**, **Mod** (the elements of the namespaces it owns and those its files win)
  and **Rendered with** (the version that rendered the image). These last ones are offered only when
  they can narrow the list: a collection of the game alone has no Namespace, Pack or Mod filter. Values
  of one filter add up; different filters narrow each other. Each filter you set is shown and can be
  removed. When you open another collection, a filter value it does not offer is not kept.
- **Sort by** (game order, name, identifier), **Thumbnail size**, **Group the variants under their
  element**.
- **Entity gallery**: entities by group, their variants folded.

### An element's sheet

Click an image (or press `Enter` on the keyboard): its **Sheet** shows the image at full size and what
is known about the element (identifiers, category, dimensions, versions, fingerprints, earlier images,
variants). Actions: **Copy the identifier**, **Copy the key**, **Open the file**, **Show in its
folder**, and **Regenerate this element** (the new image waits for your review in **Updates** before
replacing the old one; refused on a frozen collection).

Its **Provenance** section says where the image comes from: the **Namespace** of its identifier, the
**Source** that won (the game, a resource pack or a mod, or "Drawn by code" when no file describes
it), the **Mod** that owns the namespace, the **Overriding pack** when a pack's file wins, the
**Class** of the element (as on the Environment screen, from the last generation), **Why** when the
generation says so, and the **Date of the image** (when the integration that brought it ended).

On a wide window, the preview of the selected element (image, name, copy and open buttons) stays
beside the grid while you scroll, and its details follow below it. On a narrow window or with large
text, a bar under the context bar names the selected element; **Go to the sheet** (or `Enter`, or a
double click) shows its whole sheet above the grid.

### Compare

- **In the other versions** (on the sheet): the element in each other collection of the library.
  **Compare** opens the comparison, **Open there** opens the other collection, **See its whole
  history** shows its image in each collection, from the oldest version to the newest. Choose two
  points of the history to compare them. You therefore need several collections (for example a
  Historical one on 1.20.1 and a Current one) to compare versions.
- **Compare with another variant**: two variants of the same element.
- To compare the game files of two versions without any collection, use **Versions → Compare two
  versions** (section 4).

The comparator has four modes: **Side by side**, **Overlay** (with a slider), **Blink** and
**Difference** (the pixels that change, in colour). Keys `1` to `4` change the mode, `+`, `-` and `0`
set the zoom. The number of different pixels is shown.

## 8. Export

An export is a **standalone copy** meant for another program (a launcher, Herald, a website): the
images, `export.json` and `index.json`, in a folder or a ZIP file. The collection is never changed,
and you can keep working during the export.

1. Click **Export** on a collection's page (the whole collection) or in **Explorer** (the selected
   element or the search results).
2. Choose the **Profile**:

   | Provided profile | Contents |
   |---|---|
   | **Launcher** | 256 px images, PNG and JSON |
   | **Herald** | 512 px images, PNG and JSON |
   | **Archive** | Images at their original size, PNG, JSON and CSV, in a single ZIP file |
   | **Web** | 128 px images, PNG, JSON and a catalogue page |
   | **Sprite sheets 64 px** | Sheets of 64 px tiles on 32 columns, with the 64 px images and `index.json` |

3. Choose the **Sizes of the images**: **The profile's size**, **The collection's sizes** (when the
   collection was created with several sizes), or **Choose the sizes** and tick one or several.
   Several sizes write one folder per size (such as `64px` and `128px`), each with its own images and
   lists, and one `export.json` at the top; each image is reduced from the collection's image, never
   from a smaller one. Sprite sheets keep one size.
4. Give the **Destination folder** (a full path, for example `D:\Exports`, or **Choose a folder**) and
   the **Name of the export**. **One ZIP file** writes a `.zip` instead of a folder.
5. For an export of the whole collection, **Keep this export in step with the collection** makes it
   again, at the same place, after each integration of the collection in the application (see
   below).
6. The **Summary** says what will be written: number of elements and files, sizes, estimated size,
   state of the destination. Click **Export**.

Export safety rules:

- It never writes over other files: if the destination holds some, choose another name or another
  folder.
- If it finds a previous export in the same place, it offers **Replace the previous export**. The old
  one goes to the Windows **Recycle Bin**, from where you can restore it. On a network share or a USB
  drive, Windows has no Recycle Bin: the old one then stays alongside, renamed
  `…replaced-<date>-<time>`, for you to delete yourself. The export result says where it is.
- It never enlarges an image: a profile larger than the collection's images is refused.
- It is refused when the collection's resource packs or mods changed after its last generation: its
  images no longer match them. Generate or update the collection again, then export.
- It refuses a folder that is inside the Minecraft folder or that contains it, and writes nothing
  there: choose a folder outside.
- If cancelled or failed, it removes what it had started to write, so that nothing is left that looks
  like a valid export.

At the end: **Open the folder** (or **Show the ZIP file**). Your own profiles are created in
**Settings → Export profiles** (**New profile**, or **Duplicate** a provided profile, which cannot be
edited); a profile can hold one size or several. The format of the exported files is described in
[ASSET_FORMAT.md](ASSET_FORMAT.md).

### Exports kept in step

An export kept in step is made again after each integration of its collection in the application,
with the same profile, sizes and destination; the previous one goes to the Recycle Bin, as with
**Replace the previous export**. The collection's page lists them under **Exports kept in step**,
with the last export and, if it failed, why. **Stop keeping in step** asks first, then stops it: the
exported files stay where they are. At most 50 exports can be kept in step; they are recorded in the
application's settings on this computer, not in the library. A folder kept in step for one
collection cannot be kept for another, nor can a folder inside it or around it; and if the folder
holds another collection's export by then, it is not replaced and the failure is shown.

Not done: an integration made with the `mas` command line does not make the kept exports again, and
a refresh cut by closing the application is not resumed (the next integration makes it).

## 9. Back up your library

The application already protects the library: each change is written as a single block and is
finished or undone after an interruption, replaced images are archived, and a historical collection is
frozen. But it makes **no backup** for you: a disk failure or an accidental deletion takes everything
away. Keep a copy on another disk.

**Back up**

1. Wait until nothing is running (the activity bar is empty), then close the application.
2. Copy the **whole** library folder (by default `Documents\Cubefolio Library`) to another disk or
   personal storage. A single collection is copied with its `collections\<id>` folder, as long as you
   also keep `library.json`, which declares it. The `library.lock` and `collection.lock` files do not
   need to be copied.
3. If collections render with resource packs, keep the packs too: they are not in the library but in
   `%LOCALAPPDATA%\Cubefolio\environments\packs` (section 3), and cannot be downloaded again. Copy
   that folder, or keep the original ZIP files and folders: imported again on another computer, the
   same ZIP gives the same pack. The same goes for mods: keep
   `%LOCALAPPDATA%\Cubefolio\environments\mods`, or the original `.jar` files.
4. To check the copy: **Settings → Library → Change the folder**, choose the copy, then **Reports →
   Verify the library**. Then go back to the usual folder the same way. Changing the folder does not
   copy, move or delete anything. The verification only writes its report and one line of history in
   the copy.

**Verify regularly**: **Reports → Verify the library** checks every image and every file of every
collection. Nothing is repaired: each anomaly comes with a suggested action. A missing image in a
collection that is not frozen is rendered again (**Regenerate this element**); on a frozen
collection, put the file back from your backup. A collection's **Verify** page does the same for that
collection alone.

**Restore**: put the backed-up folder back in place, then point the application at it (**Settings →
Library → Change the folder**, or **Choose another folder** on the "The library cannot be found"
screen). Then run a verification.

Do not:

- ever empty a collection's `TEMP` folder while the file `METADATA\journal.json` exists: it holds what
  is needed to finish an interrupted change;
- treat an export as a backup: the application cannot import an export back.

## 10. Update the application

Everything is set in **Settings → Updates**.

| Setting | Default | Effect |
|---|---|---|
| **Channel**: **Stable** or **Beta** | The channel of your version: Beta for a pre-release (such as 1.0.0-beta.1), Stable otherwise | Stable: tested versions only. Beta: pre-releases that come earlier and may be rough. |
| **Check for updates automatically** | On | About 10 seconds after start, then every 6 hours. Nothing is downloaded or installed by this. |
| **Download updates automatically** | Off | The download starts as soon as a version is found. Installing always waits for your approval. |

The **Check for updates** button looks right away. When a version is found, a notification announces it
("Version X is available") and a small indicator stays at the end of the title bar, on every screen:
**Update available**, **Update ready to install** or **Update did not finish**. A click on it opens
**Settings → Updates**. Then:

1. Read the **release notes**: those of every version between yours and the new one, newest first,
   with their headings, lists and `code`. A link shows its site in brackets, "(github.com)", and opens
   in your browser. When older notes are not in the update file, **Open the release page** shows them;
2. **Download**;
3. **Install and restart**, or **Install when I close the application**.

What the application guarantees:

- **Signature checked.** Every update is signed. The signature is checked before the version is
  offered to you, and the downloaded file's fingerprint is recomputed after the download and again
  right before the installer starts, with **Install and restart** as with **Install when I close the
  application**. A file that does not match is deleted, never run.
- **A slow connection.** A download that receives nothing for a minute is stopped and started again
  by itself, up to three times. What was already received is not kept: the download starts again
  from the beginning, except the parts an update shares with your version, which are taken from
  your computer.
- **When GitHub asks to wait.** The application waits for the time GitHub gives, says until when,
  and asks nothing before then, not even for **Check for updates**.
- **An update that did not finish.** If the installer stops before the end, your version stays
  installed and works. At the next start, **Settings → Updates** says "The update to X did not
  finish", shows what the installer wrote, and offers **Open the installer's log**, **Open the
  release page** and **Dismiss**.
- **No interruption.** The installation waits until no operation is running (generation, preview,
  integration, export…) and the game is closed. The screen says what is running and offers you the
  installation again afterwards.
- **Your data stays.** An update touches neither your settings, nor your data, nor your library.
- **No going back.** Switching from the Beta channel to the Stable channel does not reinstall an older
  version: the application waits for a stable version newer than yours. Changing channel forgets what
  the old channel had offered.

### New capture agents

A new Minecraft version needs a capture agent built for it. Such agents can be published for your
version of the application, without a new version of it: every check for updates (automatic or
**Check for updates**) also looks for them. The **Capture agents** part of **Settings → Updates**
shows:

- the agents in use: **Installed with the application**, or **Newer agents** of a date, and how many
  Minecraft versions they render;
- when newer agents are published: their date, the Minecraft versions they add, the agents they
  replace, and how much is downloaded (files the application already has are copied, not
  downloaded). **Install the new agents…** asks for confirmation first.

Once installed, the engine restarts on them by itself (a few seconds; the window stays open). If an
operation is running or a game client is open, nothing is installed and the screen says what runs;
an installed pack that waits says **Restart the engine now**, and is used at the next start anyway.

What the application guarantees:

- **Signed by the publisher.** The list of agents is signed with the same key as the updates, for
  your version only. Every file is checked against its fingerprint and size before it is used, and
  again at every start. Agents older than the ones in use, agents that need a newer application, and
  files downloaded from anywhere but the GitHub release are refused, and the screen says why.
- **Nothing else changes.** Your library and collections stay as they are until you generate and
  approve again. The agents installed with the application stay available: if newer agents fail
  their check at start, those are used and the screen says why.
- The Versions screen says when a version not supported yet may get its agent this way.

Current limits:

- The command line (`mas`) does not use these agents: it keeps its own agents folder.
- A build that holds no release key shows "Updates are off: this build holds no release key to check
  signatures with, so every update would be refused."
- A development build shows "Updates are off in this build: it is a development build, not an
  installed application."
- The application looks for its updates on the public GitHub Releases page of `Kyoonit/cubefolio`. If
  an update fails several times, download the installer from that page and run it: it replaces the
  application while keeping your data.

## 11. Uninstall

Go through **Windows Settings → Apps**. Uninstalling removes the application and its shortcuts, and
**keeps your settings, your downloaded data and your library**.

It asks a single question, with **No** as the default: also delete the settings
(`%APPDATA%\Cubefolio`) and the downloaded data (`%LOCALAPPDATA%\Cubefolio`: cache, game versions,
thumbnails, and the resource packs and mods you imported)?

- The default library, in `Documents`, is **never** touched.
- On **Yes**, these two folders are deleted entirely. If you placed anything else in them, move it
  first.
- The update cache (`%LOCALAPPDATA%\@masdesktop-updater`) remains after uninstalling, even on Yes. It
  holds a copy of the installed version's installer, the base of the next update's download, and
  sometimes a downloaded update: about 120 MiB. Delete it by hand if you wish (decision D-152).

These choices are provisional (decision D-106) and may change before version 1.0.

## 12. When something goes wrong

General rule: an error screen says **what failed** and **what was not touched** ("Nothing was changed
in the collection", for example). An error never leaves a collection half changed.

| What you see | What it means | What to do |
|---|---|---|
| Notification **The engine stopped** | The part that works in the background stopped. Running operations are interrupted; your collections are unchanged. | Nothing: it restarts by itself ("The engine is running again"). Otherwise, **Restart the engine**. Then run the interrupted operation again. |
| **The library cannot be found** | The folder was moved, renamed, or is on a disconnected drive. Nothing was created in its place. | Reconnect the drive then **Try again**, or **Choose another folder** if the library was moved. |
| Notification **Interrupted change** (Completed or Undone) | A change that was cut off (power failure, forced close) was finished or undone when the library was opened. | Nothing: the collection is consistent. You can verify it. |
| **The generation of … was interrupted** | The game or the engine stopped before the end. The images already rendered are kept. | **Resume the generation** (Dashboard) or **Generate again** (collection page). |
| **The preview of Minecraft X was cut** | An update preview stopped before the end. | **Resume the preview**: it restarts where it stopped. |
| **Ownership of Minecraft not confirmed** | The licence is not stated. | **Settings → Game licence → State the licence**. |
| **No capture agent is built for Minecraft X** | This version is not supported yet. | Wait for an application version that adds it. No other game version is used in its place. |
| **The game did not connect in time**, **The game stopped unexpectedly**, **The game window was closed** | The game session failed or was closed. | Run the render again without touching the game window. Read the cause in **Rendering Studio** (**Cause of the stop**, **Full journal**). |
| **Another operation is already working on it** | Two operations cannot change the same thing at the same time. | Wait for the first one to end (activity bar). |
| **A resource pack of the list is no longer kept by Cubefolio** | The copy of a pack was deleted from the data folder (by hand, or with the folder at uninstall). Nothing was rendered. | Import the same pack again (**Environment → Import a ZIP**), or remove it from the list. |
| **A resource pack of the list was made for another version than the one rendered** | The version rendered (for an update, the new one) calls the pack partially compatible and it is not accepted. The details name the pack and the version. Nothing was rendered. | On the **Environment** screen, tick **Load it even on a version that says it was made for another** for that pack, or remove it; then run the render again. |
| **A resource pack of the list cannot be used with this version of Minecraft** | The game would not load it at all. Nothing was rendered. | Remove the pack from the list. |
| **A resource pack of the collection cannot be read** or **A kept resource pack is damaged** | Cubefolio's copy of a pack was damaged or changed after its import, or (from Minecraft 1.19) its filter cannot be read. The details name the pack. | Import the same pack again; for a filter, remove the pack from the list. |
| **This is not a resource pack: there is no pack.mcmeta file at its root** or **The pack.mcmeta file is inside a folder of the pack** | The ZIP or folder holds no pack, or the pack sits one folder deeper. Nothing was kept. | Import the folder that holds `pack.mcmeta`, or a ZIP of its contents. |
| **This version of Minecraft has no capture agent for the loader of these mods**, **A mod of the list, or a jar it holds, is no longer kept by Cubefolio**, **A mod of the list was never approved to run on this computer** or **The mods of the environment cannot be launched together** | The checks of the list failed before the game started; the details name the mod and every problem. Nothing was rendered. | Use a version that takes the mods' loader (Fabric from Minecraft 1.15, NeoForge on the versions of section 5); import the same jar again or remove it; confirm the environment again (**Review and accept…**) to see the warning and approve the mod; or follow the **Solution** of each error under **Checks before a launch**. |
| **The list holds mods of two loaders** | Fabric mods and NeoForge mods were saved in one list. Nothing was changed. | Remove the mods of one loader, or put them in another collection of the same version. |
| **Fabric Loader refused to start the game with the mods of the collection** | The game started, and Fabric Loader refused the mods (a dependency, a mixin, a crash on startup); the message gives its reason, the details the game's log. Nothing was changed in the collection. | Fix the mod it names (running it again changes nothing before); **Copy diagnostics** and **Open logs** on the **Environment** screen give the whole log for a bug report. |
| **NeoForge (FancyModLoader) refused to start the game with the mods of the collection** | The game started, and FancyModLoader refused the mods (a dependency, a version range, an ordering cycle, a mixin); the message gives its reason, the details the game's log. Nothing was changed in the collection. | Fix the mod it names: NeoForge refuses the same list every time. **Copy diagnostics** and **Open logs** on the **Environment** screen give the whole log. |
| **NeoForge could not be installed for this version** | A step of NeoForge's installer failed at the first generation of a NeoForge collection; the details name the step and its log. Nothing was launched. | Try again; if it fails the same way, send the step's log with a bug report. |
| **A file of NeoForge could not be downloaded from maven.neoforged.net** | NeoForge's official host refused the file or could not be reached. | Check the connection, then try again later. |
| **This is a Forge mod**, **The jar describes a mod for two loaders at once**, **This jar is not a mod** (at import) | The result names each refused jar and its reason: not a mod, a Forge mod (not supported), a jar for two loaders, damaged, unsafe or too large. Nothing was kept for that jar. | Import the Fabric or NeoForge version of the mod, from its own page; Cubefolio never downloads it. |
| **The disk is full** or **There is not enough free space on the disk** | No room left for images or downloads. | Free some space, for example **Settings → Cache → Clean the selection**: your collections are not touched. |
| **Some images are missing from the disk** (Explorer) | Files were moved or deleted outside the application. | **Verify the library**, then follow the suggested actions (section 9). |
| **This folder cannot hold the library** | Root of a drive, network path, Minecraft folder or application folder. | Choose a folder of your own on a local drive. |
| **The window cannot reach the application** | The window could not connect to the engine. Nothing was read or changed. | **Reload the window**; if it keeps happening, restart the application. |
| **Mojang could not be reached** | No network, or servers unavailable. | The application uses the saved copy of the version list. Try again later. |
| **The signature of the update is not valid** or **The downloaded file is damaged** | The update was refused; nothing was installed. | Try again later; if it keeps happening, download the installer from the GitHub Releases page. |
| **The update server could not be reached** | No network. | The application tries again by itself; **Check for updates** runs it right away. |
| **The update server asked to wait** | GitHub receives too many requests and gave a time. | Nothing to do: the application checks again after the time shown. The installer can also be downloaded by hand with **Open the release page**. |
| **The download stopped receiving data** | No data arrived for a minute, three times in a row. | The application tries again later; **Check for updates** runs it right away. |
| **The update to X did not finish** | The installer stopped before the end; your version still works and nothing of yours was touched. | Read what the installer wrote, then install X from **Open the release page**, or try the update again. **Dismiss** removes the notice. |
| **The new agents are not signed by the publisher**, **A file of the new agents does not match** or **A download led outside the release** (Capture agents) | Newer capture agents published for your version failed a check and were refused; nothing was installed. | Nothing to do: the agents in use stay, and the next check for updates looks again. If it keeps happening, wait for the next version of the application. |
| **Newer agents were installed but are not used** (Capture agents) | Installed agents failed their check at start (a file changed or is missing). The agents installed with the application are used. | **Check for updates** offers the newer agents again; install them once more. |

Closing the window during an operation opens a question: **Stop and close** stops what is running
cleanly (your collections stay as they were, a generation can resume), **Keep running** lets it finish.

### Describing a problem

- **Reports** lists every operation with its result. A report opens in the window, and **Open the HTML
  page** opens it in the browser.
- **Rendering Studio** shows the last lines of the game session's journal, and **Full journal** shows
  the whole journal.
- The logs of each game session (`session.log`, `game.log`) are in the `sessions` folder of the data
  folder (**Settings → Folders → Data folder → Open**). Keep them before cleaning the **Session logs**
  part of the cache.
- The application's own log is the file `logs\main.log` in the data folder
  (`%LOCALAPPDATA%\Cubefolio`); the previous one is `logs\main.1.log`. Attach them to your
  description.
- **Settings → About** gives the version of the application, of Electron, of Chromium and of Node.js:
  note them down with your description.

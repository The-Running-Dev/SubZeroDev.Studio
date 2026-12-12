# Design — SubZeroDev.Studio

Studio is a desktop app that lets an author open, edit, check, play and save a Game Engine campaign
without seeing its JSON. This document designs the first of the brief's three tools, the visual
editor. It also fixes the seams that the balancing tools and the AI assistant will build on.

## Premises

Agreed on 2026-12-12, before any approach was chosen:

1. Studio's file on disk is the engine's portable campaign document, format version 2, and
   nothing else. Studio checks it against ServiceContract's campaign schema
   (`schemas/content-contract/v2/campaign.json`). The brief's line that S191 publishes the schema
   is stale: GameEngine dropped S191 on 2026-12-10 because ServiceContract already builds it.
2. A hand-written TypeScript campaign is converted once, with the engine's `toPortable`. From then
   on the JSON is that campaign's source. Studio never writes TypeScript.
3. The engine is the only authority on validity. Studio runs the engine's checks and shows their
   findings; it re-implements no rule. An invalid campaign can be saved as work in progress. Only
   playing it requires it to pass.
4. "Plays in the engine" means a playtest inside Studio, run by the engine package. Studio does
   not publish.
5. One author, one campaign at a time, and campaigns about the size of Hollow Moon (its portable
   file is 724 KB). The whole document is held in memory.
6. The brief's Definition of done, Non-goals and Lifespan headings are still template
   placeholders. Its "Assumed" lines stand in for them: the two editor criteria, maintained for
   years, and no hosted authoring, accounts or cloud storage.

## Approach

**A desktop app built on Electron.** The author installs Studio and starts it like any other
program. Electron's main process owns the windows, the menus and the files. A separate background
process, the engine host, runs the engine package. Each window shows the editor UI.

The user chose the desktop app over a local web app started with `npx` and over a VS Code
extension. Electron was then chosen over Tauri; see *Alternatives considered*.

## Data model

All of it is in memory unless marked *persisted*.

**Campaign document** (*persisted*: the campaign file). It is the engine's `PortableCampaign`
exactly: `formatVersion: 2`, `catalog`, `campaign` (the `kindId`-discriminated body) and
`strings`. Studio adds no field to it and drops none it does not understand. Unknown fields cannot
exist: the schema is closed per kind, and a document that fails the schema is not opened for
editing.

**Open campaign.** One per window.
- `path`: absolute path of the campaign file. It is the open campaign's identity: opening a path
  that is already open focuses that window.
- `document`: the current campaign document.
- `history`: a list of applied edits with a cursor, for undo and redo.
- `revision`: names one state of the document. The loaded document is revision 0. Each new edit
  gets the next unused number. Undo and redo move to the revision of the state they restore, so
  one revision always means one exact document. A number is never given to two states in a
  window's lifetime.
- `savedRevision`: the revision the file on disk matches.
- `diskDigest`: `digestPortableCampaign` of the document as last read or written. It is used to
  notice that the file changed outside Studio.
- Derived: `dirty` is `revision !== savedRevision`. Undoing back to the saved state is clean
  again.

**Edit.** The only way the document changes, whether the author makes the change or, later, a
balancing tool or the AI assistant. An edit has a `label` for the undo menu and a list of patch
operations (`add`, `remove`, `replace`, after RFC 6902) on the document. Applying an edit also
records its inverse, so undo is applying the inverse. An edit that touches text also adds,
changes or removes the matching `strings` entries in the same operation list. Text and its key
therefore never come apart.

**Text and keys.** Content refers to text by string key (`LocKey`); the text is in
`document.strings`. The author edits only text. When new content needs text, Studio allocates the
key, readable and derived from where it is used: `<campaign id>.<entity id>.<field>`, with a
numeric suffix on collision. A key, once allocated, is never renamed. Deleting the last reference
to a key deletes the key in the same edit.

**Projections.** These are derived and rebuilt from the document on every revision; they are
never stored.
- Graph views: story-graph nodes and their transitions; world-graph locations and their
  connections; simulation event chains and their steps.
- Table views: each simulation definition table (jobs, courses, housing, items, events, NPCs and
  the rest), its rows and columns taken from the schema.

**Layout** (*persisted*: a sidecar file next to the campaign, `<stem>.studio.json`). Graph node
positions, by graph and node id. The engine never reads it. It is optional: when it is missing,
unreadable or names a node that no longer exists, Studio lays the graph out automatically and
carries on.

**Findings.** Derived, and keyed to the `revision` they were computed for. Each finding has a
source stage (`parse`, `schema`, `include`, `engine`, `reachability` or `internal`), a severity
(`error` or `warning`), the engine's reason code where there is one, a message, and a location in
the document where one can be resolved. Findings for an older revision are replaced, never merged.

**Playtest.** One per window at most, started from a single revision whose findings hold no
errors. It wraps the engine's `createPlaytest` and its `TextClient`. Where the game waits on a
result its host reports, such as an encounter the engine does not run, the author reports it. An
edit after the playtest starts marks it *stale*; it keeps running on the old revision until the
author restarts it. It is never persisted.

**Recovery copy** (*persisted*: under the app's user-data folder). The current document of a
dirty window, written at most every 30 seconds. It is deleted on save, and on closing with
"discard". On start, a recovery copy newer than its campaign file is offered for restore.

**Settings** (*persisted*: user-data folder). Recent files and window bounds. Nothing in them is
needed to open a campaign.

## Module boundaries

| Module | Runs in | Owns | Depends on | Exposes |
|---|---|---|---|---|
| `document` | each window | The open campaign: document, history, revisions, edits, key allocation, projections | the engine package's types only (type imports) | `OpenCampaign`, `applyEdit`, `undo`, `redo`, projections |
| `ui` | each window | Views: graph canvas, forms, findings panel, playtest pane, menus' window side | `document`, `bridge` types | nothing; it is the top |
| `bridge` | preload and main | The only channel between a window and the main process: typed requests, replies and events | nothing | `StudioApi` (window side), the channel definitions (main side) |
| `files` | main | Reading and writing campaign, layout, recovery and settings files; watching the open file | Node's file system | `openCampaignFile`, `saveCampaignFile`, `findIncludedCampaigns`, layout, recovery and settings functions |
| `engine-host` | its own background process | Running checks and playtests | the engine package, the JSON Schema validator, the vendored campaign schema | `check`, `startPlaytest`, `playtestAct`, `playtestReport`, `stopPlaytest` |
| `shell` | main | App lifecycle, windows, native menus and dialogs, one instance per machine, updates, routing `bridge` calls | `files`, `engine-host` (it starts the process), `bridge` | nothing; it is the top on the main side |

Dependency direction: `ui → document`, `ui → bridge`; `shell → files`, `shell → engine-host`,
`shell → bridge`; `document`, `files` and `engine-host` depend on no other Studio module. There
are no cycles. `document` has no Electron, browser or Node dependency, so it is tested on its
own, and the balancing tools and the AI assistant can reuse it.

Windows get no Node access. Each window runs with context isolation and without Node
integration, and it reaches the main process only through `StudioApi`.

The two later tools plug in at the same seams. Each one reads the open campaign from `document`
and asks `engine-host` for checks or runs. Any change it proposes is an `Edit`, so it is undoable
and checked like the author's own.

## Control flow

**Opening a campaign.** The author picks a file, either from a dialog, the recent list or by
dragging it onto the window.
1. `shell` asks `files` to read it. `files` parses the JSON.
2. `engine-host` checks the result against the schema. A document that fails the parse or the
   schema does not open for editing; the author sees its findings, with nothing to edit.
3. A document that passes opens in a new window, or in the current one if that window is empty
   and clean. Layout and any recovery copy are loaded with it.
4. The first full check runs (see the next path).

**Editing and checking.** The author changes something in a view.
1. `ui` turns the change into an `Edit`. `document` applies it, records the inverse and raises
   `revision`; the projections are rebuilt and the view redraws at once.
2. Checking runs after 300 ms with no further edit. The window sends the document and its
   revision to `shell`. If the campaign is a story-graph with `includes`, `shell` asks `files` to
   find each included campaign: a portable file in the same folder whose `campaign.id` and
   `campaign.version` match the include's reference. `shell` then sends the document, its
   revision and the included documents it found to `engine-host`.
3. `engine-host` runs the stages in order, each only if the one before produced no error:
   - `schema`, the vendored campaign schema;
   - `include`: one error for each included campaign that was not found, or that fails the
     schema;
   - `engine`: `fromPortable` on the campaign and on each included campaign, then
     `buildValidatedContentRegistry` with all of them and the engine's three kinds, which returns
     the Tier 1 and Tier 2 errors and warnings;
   - `reachability`, for story-graph only: `checkCampaignReachability`, the Tier 3 check.
4. The findings come back tagged with the revision. The window shows them only if that revision
   is still current. Each finding with a location links to its node, row or field.

**Saving.** The author saves.
1. `shell` asks `files` to write the current document. If the file's digest on disk no longer
   matches `diskDigest`, the author chooses first: overwrite it, or reload the version on disk
   and lose their edits.
2. `files` writes canonical JSON (two-space indent, a closing newline, keys in the document's own
   order) to a temporary file beside the target, then renames it over the target.
3. `savedRevision` and `diskDigest` are updated, the layout sidecar is written the same way, and
   the recovery copy is deleted.

Errors do not block a save. The title bar and the findings panel show that the saved campaign
does not pass.

**Playtesting.** The author starts a playtest; this needs the current revision's findings to hold
no errors.
1. `engine-host` builds the campaign and the included campaigns of the checked revision
   (`fromPortable`), then calls `createPlaytest` with all of them and starts a session through its
   `TextClient`.
2. The playtest pane shows the scene and its actions. Choosing an action calls `submitAction`,
   and the new scene comes back. When the game waits on a result its host reports, the pane also
   shows a form for the values the `PendingResult` declares; sending it calls `reportResult`.
3. An edit marks the playtest stale. Restarting it begins a new playtest from the current
   revision.

**Creating a campaign.** "New story-graph campaign" makes a minimal document that passes every
check: one start node, one ending, a catalog entry and their strings. The author fills it in
through forms. The file is written at the first save.

**Converting a TypeScript campaign** is not a Studio path (premise 2). It is a one-off script in
the campaign's own repository that calls the engine's `toPortable`; the engine's CLI gains no
export command. Studio's own tests make their
portable fixtures this way from the campaign builders the engine package exports. That gives one
campaign of each kind for the "open, edit, save, play" criterion.

## Distribution

- **Channel:** GitHub Releases on `The-Running-Dev/SubZeroDev.Studio`. Each release is built by
  CI from a version tag and carries the installer and the update metadata. Packaging is
  electron-builder; updates are electron-updater against the same releases.
- **Platforms:** Windows x64 (an NSIS installer), Linux x64 (an AppImage) and macOS (a DMG,
  universal for Apple silicon and Intel). One CI job per platform builds on that platform's own
  runner.
- **Signing:** none in v1. The macOS build is ad-hoc signed only, which Apple silicon needs to
  run it at all; it is not notarised.
- **First install:** download the installer for your platform from the latest release and run it.
  - Windows: SmartScreen warns about an unknown publisher; choose "Run anyway".
  - macOS: Gatekeeper blocks the first launch; allow it once in System Settings, Privacy &
    Security.
  - Linux: mark the AppImage executable and run it.
- **Upgrade:** on start, Studio checks the releases in the background.
  - Windows and Linux: a newer version downloads quietly and installs when Studio quits.
  - macOS: automatic install needs a signed app, so Studio shows that a newer version exists and
    links to its release; the author downloads and replaces the app by hand.
  - An open session is never interrupted.
- **Engine and schema versions:** each Studio release pins one version of
  `@the-running-dev/game-engine` and vendors the matching ServiceContract campaign schema. A
  build check fails when the schema's `$comment` names a different engine version from the one
  pinned. Picking up a new engine means releasing Studio again.

## Failure modes

| Where | What fails | Detected by | What Studio does | What the author sees | State left behind |
|---|---|---|---|---|---|
| Open | File missing, unreadable or locked | Read error | Nothing opens | The OS error and the path | Nothing |
| Open | Not JSON | Parse error | Nothing opens for editing | The parse error, line and column | Nothing |
| Open | Fails the schema, including `formatVersion` 1 or a newer engine's fields | Schema check | Nothing opens for editing | Each schema finding with its JSON path; for format 1, that the file predates format 2 | Nothing |
| Open | Layout sidecar missing or bad | Read or parse error | Automatic layout | A warning in the findings panel | Old sidecar untouched until the next save |
| Check | An included campaign is missing from the folder, or fails the schema | `files` finds no match, or the `include` stage | One `include` error per included campaign; later stages do not run | Which included campaign, by id and version, and why | Nothing |
| Check | `fromPortable` or the engine throws | Exception in `engine-host` | That revision gets one `internal` finding; the rest of Studio carries on | "The engine could not read this campaign" and the exception message | Document unchanged |
| Check | Reachability search hits its cap | `bounded: true` in the report | Affected endings and choices are reported as unknown, not as failures | "Not proven either way" | Nothing |
| Check | `engine-host` process dies | Process exit event | `shell` starts a new one and re-sends the current revision once; a second death in one minute stops checking for that window | Findings marked "checks are not running", with a retry button | Document unchanged |
| Check | Results arrive for an old revision | Revision compare | Discarded | Nothing | Nothing |
| Save | Disk full, permission denied, path gone | Write or rename error | Temporary file removed; target untouched | The OS error; the window stays dirty | Original file intact; recovery copy kept |
| Save | File changed outside Studio | Digest compare before writing | Asks: overwrite, or reload from disk | The choice | Depends on the choice; nothing until chosen |
| Watch | File changed outside Studio while clean | File watcher | Reloads it; history cleared | A notice | The new file's content |
| Watch | File changed outside Studio while dirty | File watcher | Nothing until save, which asks as above | A banner | Unchanged |
| Playtest | `createPlaytest` refuses | `ok: false` | No playtest | Its errors as findings | Nothing |
| Playtest | An action throws | Exception | Playtest ends | The error and the action that caused it | Nothing |
| App | Studio crashes or is killed | Recovery copy on next start | Offers to restore | "Restore unsaved changes to <file>?" | Recovery copy until restored or discarded |
| Update | Check or download fails | electron-updater error | Retried at the next start | Nothing, apart from a log line | Current version keeps working |

There is no partial save: the rename either happens or it does not. No retry runs without the
author asking, except the single automatic restart of `engine-host`.

## Concurrency and ordering

- **One Studio per machine.** A single-instance lock makes a second launch hand its file to the
  first instance instead.
- **One window per campaign file.** `shell` keeps a map from path to window. Opening an
  already-open path focuses that window.
- **Edits in a window are sequential.** The window's UI thread applies them one at a time, so
  `revision` order is application order.
- **Checks may overlap edits.** Each check carries its revision, and only results for the current
  revision are shown. `engine-host` handles one request at a time per window; a newer check
  request for a window replaces a queued older one.
- **Saving is serialised per window.** Edits made while a save is in flight stay dirty, with a
  revision above the one being written.
- **Another program editing the same file** is not prevented. The digest compare before every
  save and the file watcher detect it; the author decides.
- **Playtests read one fixed revision.** Edits never reach a running playtest.

## Alternatives considered

1. **How Studio is delivered.** Chosen: a desktop app.
   - Rejected: a local web app started with `npx`. It is cheaper, but authors who don't code
     would have to start it from a terminal.
   - Rejected: a VS Code extension. It would make every author install and work inside VS Code,
     against the brief's promise to hide the format from writers who don't code.
2. **Desktop runtime.** Chosen: Electron. The engine is a TypeScript package with a Node CLI;
   Electron runs it unchanged, and Studio stays one language and one toolchain.
   - Rejected: Tauri. It is smaller and its defaults are stricter, but its backend is Rust. The
     engine would then need either a bundled Node sidecar or to run inside the web view with no
     file access. Both add a second runtime to maintain for years.
3. **How changes are represented.** Chosen: every change is an `Edit` made of patch operations
   with recorded inverses.
   - Rejected: a mutable model with per-view undo code. Undo would be written once per view, and
     the AI assistant would have no uniform way to propose a change.
   - Rejected: a full document snapshot per undo step. It is simple, but costs about 724 KB per
     step at Hollow Moon's size, and it cannot describe what changed for review.
4. **Where graph positions live.** Chosen: a sidecar file next to the campaign.
   - Rejected: inside the campaign document. The schema is closed, so the engine would reject
     the extra fields; making room would change the engine's format for an editor's convenience.
   - Rejected: automatic layout only. Authors lose the arrangement they made every time they
     reopen the campaign.
5. **Simulation's definition tables.** Chosen: forms generated from the campaign schema, so a
   table or column the engine adds appears without new Studio code.
   - Rejected: a hand-built form per table. Every engine change would need a matching Studio
     change, and they would drift.
6. **Where the engine runs.** Chosen: a background process of its own.
   - Rejected: in the window. A bounded reachability search on a large campaign would freeze the
     UI.
   - Rejected: in the main process. The same freeze would block every window's menus and saves.
7. **When checks run.** Chosen: 300 ms after the last edit, on the whole document.
   - Rejected: only on save. Authors would find problems late and in bulk.
   - Rejected: incremental checks on the changed part only. The engine has no incremental entry
     point, and Studio may not re-implement its rules.
8. **Saving an invalid campaign.** Chosen: allowed, and shown as not passing.
   - Rejected: refusing the save. Authors would lose work in progress, or keep it only in a
     recovery copy.

## Open questions

None. The four left open when this design merged were answered on 2026-12-12 and are recorded in
[the decision log](90-decisions.md): the platforms and signing (*Distribution*), included
campaigns found in the same folder (*Control flow*), and a conversion script per campaign
repository.

The AI assistant's provider and the balancing tools' criteria stay open in the decision log; they
belong to those tools' own designs, not this one.

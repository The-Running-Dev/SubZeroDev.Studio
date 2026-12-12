# Decision log

Append-only. Newest at the top. The rejected alternatives are the point — without them, every future session relitigates the same choice.

Once the entries pass 64 KiB, `node tools/decisions.ts --rotate` moves the oldest word for word into `design/decisions/` and lists every entry in an `## Index` here; `--show "<words>"` prints an archived one.

### 2026-12-12 — An invalid campaign can be saved; only playtesting requires it to pass

Context: Authors build campaigns over many sessions, and a half-written campaign fails the engine's checks.

Chosen: Save always writes; the title bar and findings panel say the saved campaign does not pass. Playtesting is the gate.

Rejected: Refusing to save an invalid campaign, which loses work in progress or leaves it only in a recovery copy.

---

### 2026-12-12 — Checks run on the whole document 300 ms after the last edit

Context: Findings must stay current while the author edits, and Studio may not re-implement the engine's rules (premise 3).

Chosen: A debounced full check through the engine's own functions, tagged with the revision it was run for; results for a stale revision are discarded.

Rejected: Checking only on save, which surfaces problems late and in bulk. Incremental checks of the changed part, which the engine has no entry point for and which would mean Studio-side rules.

---

### 2026-12-12 — The engine runs in a background process of its own

Context: A bounded reachability search on a Hollow Moon-sized campaign can take long enough to be seen.

Chosen: An `engine-host` process started by the main process, one request at a time per window, restarted once automatically if it dies.

Rejected: Running the engine in the window, which freezes the editor. Running it in Electron's main process, which freezes every window's menus and saves.

---

### 2026-12-12 — Simulation's definition tables get forms generated from the campaign schema

Context: Simulation has many definition tables (jobs, courses, housing, items, events, NPCs and more), and the engine adds to them over time.

Chosen: Forms generated from the vendored ServiceContract campaign schema, so a new table or column needs no Studio code.

Rejected: A hand-built form per table, which drifts from the engine with every change.

---

### 2026-12-12 — Graph positions live in a sidecar file beside the campaign

Context: Authors arrange graph nodes by hand; the campaign schema is closed and has no place for positions.

Chosen: `<name>.studio.json` next to the campaign, optional and ignored when stale.

Rejected: Fields inside the campaign document, which the engine's closed schema rejects and which would change the engine's format for an editor. Automatic layout only, which throws away the author's arrangement on every open.

---

### 2026-12-12 — Every change is an Edit of patch operations with recorded inverses

Context: Undo, the later balancing tools and the AI assistant all need one way to change a campaign that can be reviewed and reversed.

Chosen: An `Edit` is a label plus RFC 6902-style `add`, `remove` and `replace` operations; applying one records its inverse.

Rejected: A mutable model with undo written per view, which gives the AI assistant no uniform way to propose a change. A full snapshot per undo step, about 724 KB each at Hollow Moon's size, and opaque about what changed.

---

### 2026-12-12 — Electron is Studio's desktop runtime

Context: The engine is a TypeScript package with a Node CLI, and Studio is to be maintained for years by one person. This adds Electron, electron-builder and electron-updater as dependencies.

Chosen: Electron. The engine runs unchanged in Node, and Studio stays one language and one toolchain. Packaging with electron-builder and updates with electron-updater from GitHub Releases.

Rejected: Tauri, which is smaller with stricter defaults but has a Rust backend; the engine would need a bundled Node sidecar or to run inside the web view without file access, a second runtime to keep for years. Neutralino and similar thin shells, which have no Node runtime for the engine either.

---

### 2026-12-12 — Studio is a desktop app

Context: The brief's later users are writers who don't code; Studio must be local, offline and without accounts.

Chosen: A desktop app with an installer, native file dialogs, double-click launch and automatic updates.

Rejected: A local web app started with `npx` in a browser tab: cheapest, and could be wrapped later, but authors who don't code would have to start it from a terminal. A VS Code extension, which forces every author into VS Code, against the brief's promise to hide the format, and ties Studio's lifespan to VS Code's extension API.

---

### 2026-12-12 — Studio's file is the engine's portable campaign document, validated only by the engine

Context: The brief left the file format open and said GameEngine's S191 would publish the schema; S191 was dropped on 2026-12-10 because ServiceContract already builds it.

Chosen: The engine's portable campaign, format version 2, checked against ServiceContract's `schemas/content-contract/v2/campaign.json` vendored at a pinned commit, then by the engine's own `fromPortable`, `buildValidatedContentRegistry` and, for story-graph, `checkCampaignReachability`. A hand-written TypeScript campaign is converted once with `toPortable`; Studio never writes TypeScript.

Rejected: A Studio format of its own, which would need a second converter and a second authority on validity. Editing TypeScript campaigns in place, which cannot round-trip helpers and computed content.

---

## Open

- Which platforms v1 ships for. Windows x64 is assumed first; macOS needs an Apple Developer ID and notarisation.
- Windows code signing: a certificate or signing service, or unsigned with the SmartScreen warning.
- Where included campaigns (story-graph `includes`) are found on disk. Assumed: as portable files in the same folder.
- How the user's own TypeScript campaigns are converted: a script in each campaign's repository, or an `export` command in the engine's CLI.
- The AI assistant's provider and dependency, deferred to its own design.
- The balancing tools' criteria, deferred to their own design.

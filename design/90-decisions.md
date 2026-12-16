# Decision log

Append-only. Newest at the top. The rejected alternatives are the point — without them, every future session relitigates the same choice.

Once the entries pass 64 KiB, `node tools/decisions.ts --rotate` moves the oldest word for word into `design/decisions/` and lists every entry in an `## Index` here; `--show "<words>"` prints an archived one.

### 2026-12-16 — The assistant's first change to a story's shape is one new scene, allowed by the author
Context: premise 15 needs the assistant to propose changes to a story's shape, and nothing said which first or how. Tried on 2026-12-16 with `qwen2.5:7b` on Ollama at its default address, on `start`, `town`, `road`, `forest` and `camp`, through a form with room for one new scene whose choices go only to listed scenes. A request for something new gave one scene in the required form in five of five, in 15.1 to 47.8 seconds, and "Make the new scene shorter." shortened it in five of five, in 9.2 to 19.2 seconds. Through the same form "What could happen here next?" added a scene in four of five and "Make this more tense." in three of five. With branches among the listed scenes, in an earlier run, new choices went to `heal-cap` and `barrow-arrive`, which mean nothing to the player. The engine's checks on a changed copy of `town` gave no error for a new scene without choices, nor for one with empty text, so those have to be refused by Studio.
Chosen: S28 adds one new scene and the choice that leads to it. The author allows it, off to begin with. The new scene has one to three choices, each to the selected scene or to a linked choice scene or ending that is sent. Studio makes every id and key. It is kept or left out whole, as part of the one edit.
Rejected: always allowing it, for the seven unwanted scenes in ten answers. Several scenes at once, because nothing shows the model keeps them consistent. A new choice to an existing scene first, because the author does that by hand in a moment. Branches as places, for the run above. Variables, requirements and effects, because the model is not told which exist and a wrong one can pass the checks. Simulations or worlds next, because the same question, whether the model can shape a campaign and not only word it, is cheaper to answer on a story.

### 2026-12-16 — S27.9: tried by hand, a shorter second answer works, the first version does not come back
Context: tried on 2026-12-16 with `qwen2.5:7b` on Ollama at its default address, on `start`, `town`, `road`, `forest` and `camp`, the scene's text and the first two labels chosen, each answer accepted before the next message. 1: "Make this more tense." took 20.6 to 59.7 seconds, 2: "Make only the scene's text shorter." 11.3 to 30.5 seconds, 3: "Give me back your first version of the scene's text." 12.1 to 25.2 seconds. The second answer shortened the scene's text and left both labels as they were in five of five. The third answer gave the first version back in none of five: four proposed nothing while replying that the original was restored, and the fifth (`town`) proposed a text of 60 characters against the first version's 83.
Chosen: keep the order of a request and the conversation as built. The answer to a request for an earlier version is the model's to give; Studio does not read its reply to find out what it meant. The earlier probe asked for "that one again" after a plain shorter answer, and the model managed it five of five; "first version" after accepted changes to three texts is a harder question, and "original" is what it took it to mean.
Rejected: a way to bring back an earlier proposal from Studio, because undo already restores what was accepted and the author can see every earlier answer in the conversation. A change to the instructions to make the model propose what it describes, because S27 leaves the instructions alone.

### 2026-12-16 — Earlier messages go into a request before the linked scenes
Context: the design adds linked scenes to a request first and earlier exchanges after them. Nothing has sent an exchange yet, so it had no effect. Measured on 2026-12-16 with `assistantRequest` on Hollow Moon's 85 scenes, the scene's text chosen and three earlier exchanges with a 200-character answer each: 16 scenes send none of them and 6 send only the latest; with 600-character answers, 22 send none. `qwen2.5:7b` on Ollama at its default address was then asked about `start`, `town`, `road`, `forest` and `camp`, the exchanges put first: "Make this more tense.", "Make it half as long.", "I liked your first version better. Give me that one again." With the exchanges, the second answer shortened the first in five of five and the third gave the first back word for word in five of five, in 6.0 to 11.9 seconds. Without them, the second answer shortened the original text instead and the third proposed nothing, in five of five each.
Chosen: exchanges first, newest back until one does not fit, then linked scenes where they fit. S27 builds it, with the conversation on screen and a way to clear one scene's. Structural changes to a story come after S27.
Rejected: linked scenes first, for the numbers above. A fixed share for each, because either can stand empty while the other is full. Structural changes before this, because refining an answer already works with a small model and costs little, and what is proposed there will need refining more than a text does.

### 2026-12-15 — S26.9: tried by hand, the default choice is usable and two labels cost little more
Context: S26.9 asks for "Make this more tense." sent to a real local model about `start`, `town`, `road`, `forest` and `camp` of Hollow Moon, once with the default choice and once with two labels chosen as well, and for the model, the times and how many proposed texts the author would keep.
Chosen: `qwen2.5:7b` on Ollama 0.40.21 at its default address, through the built `assistantRequest`, `ask` and `proposalOf`, with no earlier turns. Default choice (the scene's text alone), times 35.3, 40.2, 27.4, 19.0 and 16.2 seconds: five proposals of one text each, and the author would keep four (`start`, `town`, `road` and `camp`; `forest` became "The March remembers your every step.", which loses the victory). Two labels chosen as well (the scene's text and the first two choices), times 35.4, 45.3, 30.2, 25.3 and 26.4 seconds: five proposals of three texts each, 15 texts, and the author would keep 9: three scene texts (`road` renamed its scene "Abandoned road" and added "new threats", `forest` said "a dark victory") and six labels ("Hasten to the Old road", "Race to Gallows crossing", "Press on to Briarhaven", "Venture into Wychwood", "Hasten down the Old road", "Rush to Thorn camp"); the four left out invent "haunted" or change travel into fleeing or seeking refuge. Acceptance is the author's judgement, made here by the builder from the proposed text. Each time the model changed only the texts it was given.
Rejected: judging the model by a larger sample: five scenes show the choice works, and the bar is that the author decides.

### 2026-12-15 — The author chooses which texts may change, the scene's text alone to begin with
Context: the S25.11 entry below says `qwen2.5:7b` rewrites too much. Its message asked for the scene's text "and its choice labels", so rewriting every label was what it was told to do, and that conclusion does not follow. Asked again on 2026-12-15 through the same code, on Ollama at its default address, about the seven scenes of those ten that have more than one target. "Make this scene's text more tense. Keep the same events." changed the scene's text alone in seven of seven, in 15.4 to 37.6 seconds. "Make this more tense." changed every target in five of seven (5, 28, 28, 19 and 17 texts), and 7 of 21 and 5 of 19 in the others, in 16.8 to 112.4 seconds, with labels that lose their meaning ("Travel to Thorn camp" became "Bivouac at Thorn Camp", "Equip the Keeper’s wickblade" became "Hug the Keeper’s wickblade").
Chosen: the request lists only the targets the author chose, which the required form then holds the model to. The scene's text alone is chosen to begin with. In the answer the author can leave out any text, and Accept applies the kept ones as one edit after a check of exactly those. S26 builds both. Follow-up messages, named as next when S25 was planned, come after it.
Rejected: stronger instructions to the model, which nothing enforces. Leaving texts out of the answer only, because the wait for every label remains. Choosing before asking only, because one bad label would cost the good ones. Follow-up messages first, because refining an answer that rewrites 28 texts only repeats the problem.

### 2026-12-15 — S25.11: tried by hand, qwen2.5:7b rewrites too much, so the first message asks for less
Context: S25.11 asks for ten requests for new wording on Hollow Moon scenes sent to a real local model, with the model, the times, the usable answers and the answers the author would accept recorded.
Chosen: `qwen2.5:7b` on Ollama 0.40.21, on the 4 GB laptop graphics card, with `OLLAMA_NO_CLOUD=1`, on port 11534, started hidden and stopped afterwards. Ten scenes (`quarry-wave` and nine more), each asked "Give this scene's text and its choice labels fresh wording that feels more tense. Keep the same events." with no earlier turns. Times: 6, 13.6, 28.8, 29.7, 73.5, 84.4, 90.7, 91.5, 128.9 and 145.9 seconds, the median about 79; the first request included loading the model. Ten of ten answers were usable (a form Studio accepts, naming only listed targets, and `proposalOf` built an edit). The author would accept four of ten: `quarry-wave` and the three short import scenes. The six rejected each rewrote every choice label of a scene that has twenty to thirty of them, changing meaning (`Buy` became `Quaff` or `Gather`, `+12 gold` dropped, `Equip` became `Forge` or `Finger`) or inventing a name (`Ruined Heart`). Acceptance is the author's judgement, made here by the builder from the proposed text. The answer is all or nothing, so the author cannot take the scene text and leave the labels.
Rejected: tuning the prompt in this slice: the bar is that a small model is usable and the author decides, and the result says a follow-up should ask for the scene text alone, or let the author accept each string. Retrying an unusable answer: none was unusable.

### 2026-12-15 — S25: two constants live outside `contract.ts`
Context: `design/20-contract.md` lists `MAX_REQUEST_BYTES` and the default address with the assistant types, but `src/shared/contract.ts` holds types only and the window imports only types from it.
Chosen: `MAX_REQUEST_BYTES` (6,000) is exported from `src/document/assistant.ts`, where the request is built; `DEFAULT_ADDRESS` (`http://127.0.0.1:11434/v1`) from `src/assistant/index.ts`, with the main process that uses it. The view reads the default address through `assistantSettings()`.
Rejected: values in `contract.ts`, which would make a types-only file hold code that the window would then bundle. A third shared module for two constants.

### 2026-12-14 — S20: the time budget is a run's, and a batch that never starts is not restarted

**Context:** A batch process sends one message per run, so 30 seconds without a message is 30 seconds
on one run. The contract does not say what a silence before the batch's `started` message is.
**Chosen:** A run longer than 30 seconds is `failed` with `timeout` even if it is still moving. A
silence before `started` fails the batch with `engine-failed`, and no new process is started.
**Rejected:** A heartbeat message within a run, which adds an event kind to see the difference between
a slow run and a hung one; restarting before `started`, which leaves the batch without its metrics.

### 2026-12-14 — S19: how a story batch fills choices, names metrics and takes host results

**Context:** A story's choices can take whole numbers from a range, its player-visible numeric
variables differ by campaign, and the design only says the setup holds values for each host result.
**Chosen:** The adapter fills a whole number with the lowest, middle and highest value of the range
the view shows. The batch opens one session before it starts to read the campaign's metrics from the
view. The author types host results as one JSON object keyed by result id, which also covers a result
an included campaign waits on.
**Rejected:** Every value of a range, which multiplies without bound; reading the variables from the
document, which restates the engine's visibility rule; a generated field per declared value, which is
76 fields for Hollow Moon's import and cannot list an included campaign's waits.

### 2026-12-14 — A batch's start event carries the engine version and base digest

Context: found while planning. `BalanceReport` holds `engineVersion` and `baseDigest`, `ui` builds the report, and `ui` has no engine package to compute a digest with.

Chosen: `experiment` sends both on the `started` event of `BatchEvent`.

Rejected: `shell` filling them in at export, because the report `ui` passes across the bridge would not be a `BalanceReport`. `ui` computing the digest, because it would take the engine package as a dependency.

---

### 2026-12-14 — Balancing is a bounded experiment runner, and results are kept only by export

Context: the brief names balancing tools second and gives them no criteria. Engine 0.19.0 plays one session at a time through `createPlaytest`; nothing chooses moves automatically. The design is in `10-design.md`, the signatures in `20-contract.md`.

Chosen: Studio runs isolated seeded sessions in a separate process per batch, with two policies: a seeded random choice among the moves the engine offers, and a script recorded from a playtest. It shows a fixed set of engine-reported metrics per kind, their spread, and the author's targets. One proposed number change can be compared on the same seeds and accepted as one undoable edit. Results stay in memory; a report can be exported. The campaign format does not change.

Rejected: a reusable policy platform with sweeps, queues and saved history, because nothing needs it yet. Replaying recorded playtests only, because it explores nothing on its own. A single policy, because random play alone cannot test a route the author cares about and a script alone cannot explore. Saved result history, because it is a format to keep reading. A batch API in the engine, because it would not decide who chooses moves.

---

### 2026-12-14 — The first balancing release covers all three kinds, and this is its bar

Context: the brief says balancing criteria are defined when its turn comes. The author approved these on 2026-12-14. The brief is unchanged.

Chosen: for simulation, world-graph and story-graph alike, built in that order: the author runs a seeded batch offline without editing JSON or code; sees every run, failed and cut-off ones included; compares one proposed number change on the same seeds; accepts it as one undoable edit or discards it; and gets the same results from the same inputs.

Rejected: a release without the comparison, because the author would re-run and compare by hand. A release with simulation only, or with story-graph left out.

---

### 2026-12-13 — S14.4's invalid placement rule is the one the schema rejects, and is proved under Node

Context: engine 0.19.0 does not check placement rules when content loads. A rule that names an unknown terrain or zone passes `buildValidatedContentRegistry`. It shows up only when a scenario places the definition, as `placement_terrain_unsuitable` at that placement (`ruleAllows` in `spatial.ts`). So the only finding at a rule's own field is the schema's. The window cannot show one: an open refuses a file the schema rejects (`not-a-campaign`), and the forms cannot create one, since an edit that changes a value's type is refused and an enum offers only its values.

Chosen: S14.4's invalid rule is a schema-invalid one. Under Node, `checkDocument` reports it at the rule's field, the generated form has a control at that pointer, and removing the bad value clears the finding. The end-to-end test covers S14.1 to S14.3 only. A rule the engine rejects through a placement stays linked to that placement, as S11 already does. The engine gap is [SubZeroDev.GameEngine#779](https://github.com/The-Running-Dev/SubZeroDev.GameEngine/issues/779).

Rejected: an engine finding at the rule. That needs an engine release, or Studio checking rule ids itself, which the S11 decision rejected. Recording the gap and testing both kinds of finding, because the engine kind has no finding at the rule to test. Showing the placement's finding as S14.4's, because it is not linked to the rule's field. Blocking S14 on the engine.

---

### 2026-12-13 — S12 is split into flat forms (S12), nested forms (S15), and references and event chains (S16)

Context: S12 was checked against the vendored schema and engine 0.19.0 before any code. A simulation has 20 definition tables and about 20 top-level settings, and most rows nest deeply; `Condition` is a recursive union of six variants. The schema gives every id field as a plain string, so S12.3's reference columns had no source: the engine knows its references only from the hand-written Tier 1 `dangling_reference` checks in `kinds/simulation/validate.js`. An `EventChainDefinition` holds only `id`, `scope` and `labelKey`. Its steps are the events whose `chainId` names it, ordered by an optional `chainStep`, and nothing declares an edge. The simulation fixture has no events or chains. S11, which was smaller, compacted three times.

Chosen: three slices. S12 shows the tables and edits plain fields, with nested fields read-only and kept unchanged. S15 adds nested forms, union variants, adding and removing rows, and the settings form. S16 adds reference pickers and the event-chain graph. S14 now depends on S15, the slice that proves the nested generator. References come from a reference map internal to `ui`, copied from the engine's Tier 1 list and pinned by one test per entry that the engine reports `dangling_reference` there; a new engine reference needs one map line. An event-chain graph joins each step to the next in `chainStep` order and adds an edge for each `scheduledEvents` entry naming another event in the chain.

Rejected: two slices, one with the whole generator, because that slice would still be too large for one session. Keeping S12 whole, because it would compact mid-slice as S11 did. Waiting for the engine's schema to mark references, because S16 would block on an engine release. Free-text references with the engine's finding as the only check, because the editor would offer nothing. Step-order edges only, because a chain driven by `scheduledEvents` would look like a plain list.

---

### 2026-12-13 — S11 is redesigned as a map editor for the engine's tile-based world kind, and world definition forms become S14

Context: S11 was written for a world kind of places joined by connections, with a playtest that moves along them. Engine 0.19.0's `world-graph` kind has none of that: it is a tile-grid management simulation with maps (terrain, zones, spawns, exits, orthogonal or explicit directed edges) and scenarios (which map, and the buildings and scenery that start on it). Its actions are building, staffing, pricing and `advance_ticks`; nobody moves the player. The brief, design, contract (`GraphKind` held `"world"`) and slices all carried the wrong model. The MVP world fixture has one terrain, no scenery definitions and one scenario, so it cannot exercise most layout controls.

Chosen: Studio edits the world kind as shipped, with no engine change. The design gains derived map views, one per scenario plus one per unused map; the scenario shown is per-window state that never touches `startScenarioId`. The contract drops `"world"` from `GraphKind` and adds `maps` and edit builders for placements, terrain, spawns, exits, zones, explicit edges and topology, with invariants 17–20. A map shared by scenarios names them before it changes. Studio validates nothing about the layout; the engine's findings judge it. An explicit map starts with no edges rather than edges derived by Studio. The playtest gains "Advance 1 tick" (`advance_ticks`, one tick) through the existing `playtestAct` parameters. S11 becomes the full layout editor over a second, Studio-built layout fixture. Adding definitions, and creating or resizing maps and scenarios, go to a new S14 that reuses S12's schema-generated forms.

Rejected: placements only in S11, with the other layers in a new slice, because the first world editor could not paint a path or a zone and the explicit-topology preservation tests would wait. Forms only, after S12, because maps would become coordinates typed into rows. Keeping a graph of places, because the engine has no places, connections or movement. Asking the engine for a place-and-path kind, because Studio edits the engine as shipped. Deriving edges when a map turns explicit, because their cost would be Studio's guess at the engine's movement rule.

---

### 2026-12-13 — S10: Studio keeps one window; a second launch hands its path to the first, and S10.3 is met in that one window

Context: Invariant 14 and S10.3 read as one window per file: opening a path another window holds focuses that window. Studio has had one window since S1, and the author chose to keep it so.

Chosen: A single-instance lock. A second launch with a path sends it to the first instance, which restores and focuses its window and opens the path there; the second exits. Opening the path the window already holds returns `already-open` and leaves the document, unsaved changes included, as it is. A window that has since moved to a new story gets the file back through `reloadFromDisk`. Open still does not ask about unsaved work in the window it replaces.

Rejected: A window per file: the author answered "Keep one window", and every window-scoped piece (recovery keys, saves, checks) would need retesting across windows. Refusing a second launch outright: a double-click on a campaign file would do nothing.

---

### 2026-12-13 — S10: Two `StudioApi` members beyond the contract, `onOpenPath` and `restartChecks`

Context: The main process learns of a path to open from a second launch, the command line and Open Recent; the window owns the open flow (findings, banners, unsaved state). S10.4's retry button has to start the engine host again, which only the main process can do.

Chosen: `onOpenPath(listener)` delivers a path for the window to open through `openPath`, and `restartChecks()` starts a stopped host. Both are listed under the PR's "Differs from design". `reloadFromDisk` and `onExternalChange` are as contracted.

Rejected: The main process opening the file itself and pushing the result: two open paths, one of which skips the window's in-flight-save wait. Restarting on the next check without a button: S10.4 asks for one, and a host that dies on every start would restart forever.

---

### 2026-12-13 — S10: An outside change is a folder watch plus a digest that differs; an unreadable or missing file is not a change

Context: S10.1 needs Studio to notice the file changing on disk. Editors write by rename, which a watch on the file itself loses after the first change.

Chosen: Watch the file's folder, filter on its name, settle for 100 ms, then compare `readDigest` with the digest Studio last read or wrote, after any save in flight. A file that is not JSON, not a campaign or not found is skipped: half-written and deleted files say nothing, and the next readable change is compared. A clean window reloads, clearing undo; a dirty one shows a banner and keeps the document. While a reload runs, edits queue behind it as they do behind a save, and apply to the reloaded document. A reload deletes the window's recovery copies, as a save does. `samePath` and `normalPath` are shared with the recovery key.

Rejected: An unreadable file counting as a change: a save from another editor, caught mid-write, would raise a banner for a file that is fine a moment later. Polling the digest: a read per window per interval, and a change seen seconds late.

---

### 2026-12-13 — S10: The engine host restarts once a minute; a stopped host shows at the window's next check or open

Context: S10.4 restarts a killed host and stops at a second death within a minute.

Chosen: `restartingEngineHost` restarts on exit unless the last start was under 60 s ago, timed with `performance.now()`. A check in flight at the death is sent to the new host once; playtest calls in flight are answered as lost. Retry starts the minute again. A stopped host is reported as `host-unavailable` from the next check, and from an open, which would otherwise call the file `not-a-campaign`; the window then shows "checks are not running" with Retry. A death while idle sends the window nothing, and playtest sessions die with the host.

Rejected: Pushing a stopped event to the window: one more channel for a state the next check finds within 300 ms of an edit. Keeping playtest sessions across a restart: the host holds them in memory, and replaying them is a slice of its own.

---

### 2026-12-13 — S10: Recent files live in `settings.json` and show as File > Open Recent

Context: S10.5 keeps ten recent paths, most recent first, and drops one that is gone when opened.

Chosen: `userData/settings.json`, written through a temporary file and a rename, holds `recentFiles`; `asSettings` rejects anything else, and a read falls back to the defaults. A recent-files change never writes over a file that is there but unreadable (a lock, a hand edit); it shows for the run only. Opening or saving a file moves it to the front; an open that finds it missing removes it. The menu is rebuilt on each change.

Rejected: Electron's `app.addRecentDocument`: it exists only on Windows and macOS, keeps its own list Studio cannot read back on Windows, and cannot drop a missing file.

---

### 2026-12-13 — S9: The window asks for recovery copies with `nextRecovery`, and `writeRecovery` takes the window's path

Context: The contract gives the bridge `writeRecovery(document)` and `OpenedCampaign.recovery`, which offers a copy only when the author opens that campaign's file. After a crash, nothing opens a file, and a new story that was never saved has no file to open. The main process's file for a window also stays on the campaign opened before New Story (S8), so it cannot name the copy.

Chosen: One more `StudioApi` member, `nextRecovery(answer?)`, which the window calls on load: it answers the copy it was offered (restore or discard) and returns the next one, or null. The window shows "Restore unsaved changes to <file>?" in the page. `writeRecovery(document, campaignPath)` takes the path the window holds, or null for a campaign never saved. `OpenedCampaign.recovery` stays null. Both are listed under the PR's "Differs from design".

Rejected: `OpenedCampaign.recovery` alone: the author has to remember which file to open, and an unsaved new story is never offered. A native dialog per copy on start: it blocks the window before it has drawn, and asks before the author can see what is open. The main process's own file for the window: it names the wrong campaign after New Story.

---

### 2026-12-13 — S9: A recovery copy is keyed by its campaign's path, and every close deletes the window's copies

Context: A copy has to be found again after a crash, matched to its campaign, and never left behind once it is no longer needed.

Chosen: A copy of a saved campaign is `<sha256 of the resolved path, 32 hex>.json` in `userData/recovery`, the path lowercased except on Linux; a campaign never saved gets `unsaved-<16 hex>` for the life of its window, and a restored unsaved copy keeps its key. Writes go through a temporary file and a rename, queued per key. Saving deletes every copy the window wrote; closing the window does too, and the quit waits for those deletions. Listing deletes a copy older than its campaign file, and offers none that a live window owns or that was offered to another window.

Rejected: One random id per window for every copy: two windows on the same file, or a crash and a reopen, leave two copies of one campaign. Keeping a copy after a clean close: the close prompt already asked, so a copy left behind would be offered against the author's answer.

---

### 2026-12-13 — S9: Closing a dirty window asks "Discard unsaved changes?" through `beforeunload`

Context: S9.3 deletes the copy when the author closes with "discard", so a close of a dirty window has to ask. The window knows it is dirty; the main process does not.

Chosen: The window holds its unload with `beforeunload` while `dirty` is true. The main process answers `will-prevent-unload` with a native "Discard unsaved changes to <file>?" prompt, Discard or Cancel, Cancel the default. Discard closes, and the close deletes the copy. There is no Save button in it.

Rejected: A Save button in the prompt: Save can open a Save As dialog and fail, and a close that waits on either needs a state the window does not have yet. Asking the window over IPC on `close`: a second round trip for what `beforeunload` already says.

---

### 2026-12-13 — S9: Restoring is one undoable edit, and the first write waits a second

Context: S9.2 opens the recovered document with `dirty` true. Invariant 3 changes a document only through `applyEdit`, `undo` and `redo`. S9.1 bounds writes to at most one per 30 s.

Chosen: Restoring opens the copy's file, or starts a new story when it has none or the file does not open, then applies one edit, "Restore unsaved changes", that replaces the whole document: the window is dirty and Undo gives back the file as saved. The window's scheduler writes 1 s after an edit, so a burst of typing is one write, and then no sooner than 30 s after the last write. A failed write lists a `studio-recovery` warning until a write succeeds. The offer is withdrawn once the window has unsaved changes, so restoring never replaces the author's work without asking; the copy stays on disk and is offered at the next start. A copy whose file does not open is restored as a new campaign, with a warning that says why. A write that comes due during a save waits for the save, so it cannot land after the save deleted the copies.

Rejected: Opening the copy as the document with no edit: the window would have nothing to undo to, and `dirty` would need setting outside `applyEdit`. Writing on every edit, throttled: a write per key during typing until the first 30 s pass.

---

### 2026-12-13 — S8: An author adds an ending with an Add ending button and `addEnding`

Context: S8.3 asks for a campaign with two endings made through forms, but the contract's story functions add only choice scenes (`addScene`), and nothing turns a scene into an ending.

Chosen: `addEnding(document, nodeId)` and `newEndingId(document)` in `document/story.ts`, beside `addScene` and built the same way: one undoable edit that adds an ending node whose `endingId` is its node id, and its empty text string. An Add ending button beside Add scene calls it and selects the new ending. Both are listed under the PR's "Differs from design".

Rejected: A control that changes a scene's kind: changing kind has to drop or invent choices, outcomes and ending ids, and that is a larger edit with its own undo questions. Only the template's one ending: S8.3 needs two.

---

### 2026-12-13 — S8: The new-story template has words in it and is version 0.1.0

Context: S8.1 asks for zero `error` findings at every stage. A catalog with empty title, description or content notice, or a scene with no text, is the kind of thing a later check could call an error.

Chosen: Placeholder words: the description "<title>, a new story.", duration "Short", content notice "None.", start text "The story begins.", a choice "Go on", and the ending "The end.". Version "0.1.0", since the campaign is unpublished. The template's string keys are `<id>.<entity>.<field>` and are not recorded as this window's allocations, so removing a template scene keeps its strings, as removing an opened campaign's scene does.

Rejected: Empty strings: they pass today, but nothing promises they keep passing, and the author would face a blank page with no hint what goes where. Version "1.0.0": it claims a release that has not happened.

---

### 2026-12-13 — S8: New Story leaves the main process's file for the window alone until the first save

Context: The main process remembers each window's file (`WindowFiles`) for Save and for finding a campaign's includes. After New Story, it still names the campaign opened before.

Chosen: No new channel to clear it. The window sends every save of a campaign with no path through `saveAs`, which replaces the file on success; a new campaign has no includes to find; and the playtest gate reuses a check only when the revision and the document text both match, so the old campaign's check is never taken for the new one.

Rejected: A `studio:new` channel that clears the file: it is an interface the contract does not have, for a state no call can observe.

---

### 2026-12-13 — S8: Menu items carry their command as an id and go to the window they were chosen in

Context: S8.3 drives New Story and Save from the menus with Playwright. The menu sent each command to `BrowserWindow.getFocusedWindow()`, which is null when nothing has OS focus, as on a CI runner under xvfb.

Chosen: Each command item's `id` is its `MenuCommand`, and its click sends to the window Electron passes, falling back to the focused one. The script chooses an item with `Menu.getApplicationMenu().getMenuItemById(id).click(undefined, window, window.webContents)`, which is what Electron does for a click on the menu bar. New Story asks for the id and title in a small form in the page, since Electron has no prompt dialog.

Rejected: Sending `studio:menu-command` straight to the page, as the S3 probe does: it skips the menu, which S8.3 says to use. Focusing the window first: focus is not reliable without a window manager.

---

### 2026-12-13 — S7: An `include` finding has no code and points at the include that names it

Context: The contract's `include` stage reports an included campaign that is missing, ambiguous, unreadable or fails the schema. None of these come from an engine function, so there is no engine code to carry, and invariant 11 forbids inventing one.

Chosen: `code: null`, a message naming the campaign by id and version and saying why, and a location at `/campaign/includes/<i>` for the first include whose `ref` matches. A module that fails the schema is one `include` finding whose message joins the schema validator's messages for that file.

Rejected: A Studio code such as `studio-include-missing`: the layout warning's `studio-layout` is a code Studio owns because nothing else reports it, but here the reason is already in the message and the stage. One finding per schema failure in the module: the design asks for one error per included campaign, and those locations would point into another file.

---

### 2026-12-13 — S7: Reachability runs on the campaign as the registry composed it

Context: `checkCampaignReachability` throws on a story graph that still has `includes`, because a choice's `goto` names an alias rather than a node. The engine's own test composes first and passes the composed campaign with the registry's merged strings.

Chosen: When the campaign has `includes`, the `reachability` stage takes `registry.value.campaigns.get(id)` and `registry.value.strings`. A campaign without includes is checked as built, as before.

Rejected: Skipping reachability for an including campaign: an author of a town that sends you on errands loses the one stage that says whether its endings can be reached.

---

### 2026-12-13 — S7: The playtest plays the included campaigns its check saw

Context: Invariant 12 lets a playtest start only from a clean revision, and the gate reuses the check of an unchanged revision instead of checking again. The included campaigns are files beside the campaign, and they can change between the check and the start.

Chosen: The gate remembers the included documents with the check, and `startPlaytest` gets those. The gate finds included campaigns through the window's path; `open` passes the path itself, because the window does not hold it until the check has run. A campaign not yet saved has no folder, so each of its includes is `missing`. A check that gave an `include` finding is never reused: the files it is about change without a new revision, so a start looks again.

Rejected: Finding the included campaigns again at start: the playtest could then run a module the check never saw. Leaving an unsaved campaign's includes to the engine: it would report `include_missing` as an `engine` finding, a different stage for the same cause than a saved one.

---

### 2026-12-13 — S6: The window test runs after the other test files, alone

Context: S1.7 asserts that the window answers within 250 ms while a check runs. S6.2 adds a test file that runs Hollow Moon's reachability search, and vitest ran it in a parallel worker beside the window test: the window answered in 696 ms, on a 16-core machine.

Chosen: `npm test` runs every other file first, then `test/e2e` in a second vitest run of its own, so the timing measures the window against the check it starts and nothing else.

Rejected: Raising the 250 ms bound: it would measure the test machine's load, and stop guarding S1.7. Turning off file parallelism for the whole suite: every unit file would wait on the others for no gain.

---

### 2026-12-13 — S6: A path that names only a value is located where the document holds it once

Context: Most engine validation paths are not locations. A story graph's dangling goto, duplicate id, missing string key and unreachable node name only the value, a simulation's duplicate id and dangling reference likewise, and an include cycle is `a -> b -> a`. The contract asks `locate` for a pointer or null, from the path alone.

Chosen: `locate` maps the forms that are locations (`content…` with `[i]` steps, `<node>.awaits…`, `<node>.<choice id>.params…`, `<campaign>.<alias>…`, a simulation's root-relative tuning paths), then reads any other path as a value: a story node id, the campaign's id, title key or kind, a string key, and then a string the content holds in exactly one place. A value found in two places or none gives null. Engine 0.19.0, one injected error per form: 73 of Hollow Moon's 109 engine and reachability findings have no location (the duplicate choice id, and 72 `undeclared_param` cascades naming a variable used throughout), none of the world fixture's 3, and 1 of the simulation fixture's 4 (the duplicate id).

Rejected: Locating a value at its first occurrence: a duplicate id would jump to the original, not the copy. Reading the engine's `details` for a location: `locate`'s contracted signature takes the path alone, and the details are not a stable shape across codes. Locating only the `content…` forms: every story-graph reference error, the most common kind an author makes, would have no link.

---

### 2026-12-13 — S6: The engine host imports `locate` from `document`

Context: S6 sets `Finding.location` in `engine-host`, and the mapping is `document`'s `locate`. The design says `engine-host` depends on no other Studio module.

Chosen: `engine-host` imports `document/locate.ts`, which is pure and imports only `document`'s own `graph.ts` and `patch.ts`, so no cycle and nothing from Electron reaches the utility process. The slice's own Touches line names both modules for this.

Rejected: Setting locations in `ui` after the check returns: the playtest gate's findings and the check's would each need it, and `CheckResult` would cross the bridge with locations the contract says it carries already set. A copy of `locate` in `engine-host`: two mappings of one grammar to keep in step.

---

### 2026-12-13 — S6: Reachability findings are located at their scene

Context: An unreachable ending or an unsatisfiable choice comes from the reachability report with a node id, not an engine path.

Chosen: Each is located with `locate(document, nodeId)`, so it links to its scene like any other story finding. A choice's finding names the scene, not the choice inside it.

Rejected: Leaving them unlocated, as S1 did: they are the findings an author most needs to find, and the node id is already in hand. Pointing a choice's finding at the choice: the form a click opens is the scene's, so the scene is where it lands either way.

---

### 2026-12-13 — S5: Removing a scene leaves the choices that went to it pointing nowhere

Context: A scene can be the target of choices, branches, results and transitions in other scenes. Removing it has to do something about those.

Chosen: The removal takes out the scene and the strings only it used, and nothing else. The gotos that named it stay, the engine reports each as a missing node, the canvas draws no line for them, and the editor's goto list shows the target as "(missing)" so it can be pointed elsewhere. One undo restores the scene.

Rejected: Removing every transition into the scene too: a choice the author wrote silently disappears, and a branch's `otherwise` cannot be removed at all. Refusing to remove a scene that something still reaches: the author has to unpick every reference first, in a graph of 699 transitions.

---

### 2026-12-13 — S5: The layout sidecar is written after the save, and only what cannot be used in it is a warning

Context: The design says a save writes the sidecar "the same way" as the campaign, and that a missing or bad sidecar opens with automatic layout and a warning. Every campaign has no sidecar until its first save, and a sidecar can be readable but name a scene that has since been removed.

Chosen: The window calls `writeLayout` once the save returns, with the positions the author placed (dragged, or read from the sidecar) for scenes that still exist. A failure there is a warning, not a failed save: the campaign is already written. A missing sidecar opens with automatic layout and no warning. A sidecar naming a missing scene keeps every other position and gives one warning naming the ignored scenes. The warning is stage `internal`, code `studio-layout`, and stays in the findings until a save writes the layout again. Dragging does not mark the campaign unsaved, since positions are not campaign content: a window closed after dragging alone keeps the positions of the last save. Automatic layout is a breadth-first walk from the start scene, columns by distance, written here rather than taken from a layout library.

Rejected: Writing the sidecar inside `save`: the save's result would have to carry a second file's outcome, and a full disk while writing positions would report the campaign as unsaved. Warning on a missing sidecar: every campaign opened for the first time would show it. Discarding a whole sidecar for one missing scene: removing a scene would lose every other position. A layout dependency such as dagre: a new dependency for a few lines of deterministic code.

---

### 2026-12-13 — S5: Studio-allocated keys are the ones this window's history added

Context: S5.3 removes a key when its last reference goes, but only a key Studio allocated. Nothing in the campaign file records who wrote a key.

Chosen: A key counts as allocated when a step in the window's undo history, before the cursor, both added `/strings/<key>` and set a reference to it. A key allocated in an earlier session stays behind as an unused string after a reopen.

Rejected: A list of allocated keys in the layout sidecar: the sidecar is optional, and deleting it would then change what an edit removes. Treating every key of the `<campaign>.<node>.<field>` shape as allocated: an author's hand-written key of that shape would be deleted. Never removing keys: S5.3 fails.

---

### 2026-12-12 — S4: In a playtest, the author reports the results a host would

Context: Hollow Moon's encounters are fought by its host, not by the engine. The campaign's `awaits` nodes wait on a result the host reports through `SessionLayer.reportResult`, and both of its endings lie behind such reports: `fallen` needs `hp` at 0, which only a wave's report sets, and `beacon-lit` needs `cleared_beacon`, which only the gate and beacon waves or the start import set. The contract's playtest surface submitted actions only, so a playtest stopped at the first encounter and S4.2 could not pass. A breadth-first search over every available action found no ending in 4,299 states.

Chosen: `EngineHost.playtestReport` and `StudioApi.playtestReport` pass a `ResultReport` to the playtest's `SessionLayer`, and `PlaytestView.pending` carries the `PendingResult` the game waits on, so the pane can offer a form for its declared values. A refused report is an `action-refused` error, since the engine commits and refuses a report exactly as it does an action. After a report, `text` is the `TextClient`'s rendering of the scene, because `TextClient` has no report call.

Rejected: A fixture campaign whose ending actions alone reach, for S4.2 only: the contract stays, but an author still cannot play Hollow Moon past its first fight, so S4's own promise fails. Resolving results inside `engine-host` with values Studio chooses: that is a rule of Studio's own, against invariant 11, and the author would never see the outcome they are testing. Handing the window the playtest's whole `SessionLayer`: far more surface than one call needs.

---

### 2026-12-12 — S3: The window holds edits, undo and redo until a save returns

Context: Saves are serialised and edits made during a save stay dirty (invariant 7). `markSaved` takes no revision: it marks the campaign's current revision as the one on disk. If the revision moved while a save was in flight, the window could not say which revision the file holds; were the change an undo back to the previous save's revision, the window would show clean while the disk held something else.

Chosen: While a save is in flight, a field's change, Undo and Redo wait in a queue and run in order once the save returns. The revision the save wrote is then still current, so `markSaved` marks exactly it, and the queued changes leave the window dirty. A save takes milliseconds, so nothing waits long enough to notice. A check answer is shown only for the document object it was asked about, so a campaign reopened at revision 0 never takes an answer meant for the one before.

Rejected: A revision argument on `markSaved`, which is a contract change for a case the window can avoid. Marking nothing when the revision moved, which leaves an undo back to the earlier save shown as clean.

---

### 2026-12-12 — S2: The packaged app is driven by playwright-core, and the workflow publishes the release

Context: S2.2 has each release job launch the package it built and read the findings list. A packaged app's entry is fixed inside its archive, so S1's probe, which starts Electron on a script of its own, cannot reach it. S1 rejected Playwright for one test; S2.2 and S8.3 name its Electron driver.

Chosen: `playwright-core` 1.66.0, pinned, as a development dependency: the Electron driver without Playwright's browser downloads or test runner. It runs from one script, `scripts/smoke-packaged.ts`, which replaces only the native file dialog. S1's window test stays on its probe. electron-builder builds with `--publish never`, and the Release workflow's last job attaches the three files with `gh release create`, so publishing needs only the workflow's own token, only on a tag.

Rejected: Driving the packaged app over the Chrome DevTools Protocol by hand through `--remote-debugging-port`, which re-implements the driver. Launching the unpacked app folder instead of installing or mounting the package, which leaves the installer and the image untested. electron-builder's own GitHub publisher, which needs a token in every packaging job and publishes the update metadata that automatic updates, out of scope for S2, would read.

---

### 2026-12-12 — S1: Engine and reachability findings are worded the way the engine's own CLI words them

Context: The window must show the same findings as `buildValidatedContentRegistry` and `checkCampaignReachability` (S1.1), and the engine returns issues and a reachability report, not sentences.

Chosen: An engine issue reads `<code> at <path> <details as JSON>`, as the engine CLI's `describeValidationError` prints it, with the engine's own severity. A reachability ending or choice requirement that cannot hold is an error; one the bounded search could not settle is a warning that names the bound; neither has a code. Engine findings have no location until the contract's unresolved `locate` mapping is settled.

Rejected: Rewording engine issues into prose per code, which drifts from the engine with every new code. Making an `unknown` reachability result an error, which would refuse Hollow Moon, whose `beacon-lit` ending lies past the 50,000-state bound.

---

### 2026-12-12 — S1: One engine host process serves every window, one check at a time

Context: The design runs the engine in a background process and allows one request at a time per window. Hollow Moon's reachability search takes about 21 seconds.

Chosen: A single Electron utility process that answers checks in order. Opening a file returns after the whole check, and the window shows that it is checking meanwhile. If the process exits, every waiting check ends in an `internal` finding; restarting it is left to a later slice.

Rejected: A process per window, which spends a Node runtime per open file before more than one file can be open (S10). Returning from `openPath` before reachability finishes, which needs the progress events no S1 criterion asks for.

---

### 2026-12-12 — S1: The window tests drive the built application under Electron

Context: S1.1, S1.2, S1.3 and S1.7 are about what the real window shows and how fast the main process answers while the engine host works.

Chosen: Vitest for every test. The window test starts Electron on a probe script that runs the built application with the file dialog replaced by a queue of paths, reads the window through `executeJavaScript`, and prints one JSON report. CI runs it under `xvfb-run`. TypeScript 5.9, as the engine uses.

Rejected: Playwright's Electron driver, a dependency whose Electron support is experimental, for one test. Testing only the main-process modules, which cannot show that the window has no Node or that the engine runs in another process.

---

### 2026-12-12 — S1: The engine package comes from a tarball kept in the repository

Context: `@the-running-dev/game-engine` is published to GitHub Packages, which needs a token to install even a public package. Studio is a public repository.

Chosen: `vendor/the-running-dev-game-engine-0.19.0.tgz`, packed from the published 0.19.0 and identical to the archive ServiceContract vendors; `vendor/README.md` records its hash. A test fails when the vendored schema names an engine other than the pinned one (S1.6).

Rejected: Installing from GitHub Packages, which puts a token in every contributor's setup and in CI. A git dependency on GameEngine, which builds the engine on every install and pins a commit rather than a release.

---

### 2026-12-12 — S1: ajv checks campaigns against the vendored schema

Context: The schema stage needs a JSON Schema 2020-12 validator, and invariant 11 lets only the parser, the validator and the engine produce error findings.

Chosen: ajv 8 with the options the engine's own campaign-schema check (`cli/mcp/campaign-schema.js`) uses (`allErrors`, `strict: false`, no coercion, no defaults). A finding's code is ajv's keyword and its location the failing instance path; a failure repeated by several `anyOf` branches is shown once.

Rejected: `@cfworker/json-schema` and other smaller validators, which the engine does not use, so the two could disagree on the same file. Validating with the engine alone, which reports a malformed file as one `fromPortable` exception rather than a finding per problem.

---

### 2026-12-12 — Existing TypeScript campaigns are converted by a script in each campaign's repository

Context: Premise 2 converts each hand-written campaign once with the engine's `toPortable`; something has to call it.

Chosen: A short one-off script in each campaign's own repository. The engine's CLI is unchanged.

Rejected: An `export` command in the engine's `game-engine` CLI, which would be reusable but needs a GameEngine contract amendment and slice for a conversion each campaign runs once.

---

### 2026-12-12 — Included campaigns are found in the including campaign's folder

Context: A story-graph campaign with `includes` cannot be checked or played without the campaigns it includes, and the portable format names them only by id and version.

Chosen: `files` looks for each one as a portable file in the same folder whose `campaign.id` and `campaign.version` match. A missing, ambiguous or invalid one is an `include` error, which blocks the later checks and playtesting.

Rejected: Not supporting includes in v1, which leaves composed campaigns uncheckable. A content folder set in Studio's settings, which adds a setting every author must get right before anything works.

---

### 2026-12-12 — v1 ships unsigned for Windows, Linux and macOS

Context: Studio's first author is its developer; writers who don't code come later. Signing costs money every year on Windows and macOS, and macOS cannot auto-update an unsigned app.

Chosen: An NSIS installer for Windows x64, an AppImage for Linux x64 and a universal DMG for macOS, each built on its own CI runner. No signing; the macOS build is ad-hoc signed only. Windows and Linux auto-update; macOS shows that a new version exists and links to it.

Rejected: Windows only, which the user declined in favour of all three. A Windows certificate or signing service now, a cost to revisit before Studio goes to writers. An Apple Developer ID with notarisation, the same. Dropping macOS until it can be signed.

---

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

- Signing on Windows and macOS, to revisit before Studio is handed to writers who don't code.

---

### 2026-12-15 — Engine 0.19.2, and S18 built on it

Context: engine 0.19.0 threw "Validated world-graph map has no exit" when a build covered the only exit, so seeds of a world batch ended `failed` (S18.1) ([SubZeroDev.GameEngine#780](https://github.com/The-Running-Dev/SubZeroDev.GameEngine/issues/780)). Engine 0.19.1 fixes it. It also checks a placement rule's ids when content loads ([#779](https://github.com/The-Running-Dev/SubZeroDev.GameEngine/issues/779)), which supersedes the 2026-12-13 note on S14.4.

Chosen: vendor engine 0.19.2 and the schema ServiceContract generated from it, and build S18 on it. The world adapter offers every build, hire, price and open/close the view lists; a cut-off exit is not hidden from the moves. S14.4's test asserts only the schema finding after the bad value is removed, since the fixture's zone id is unknown to the engine.

Rejected: filtering builds that cover the only exit in the adapter, which would hide what the engine now handles.

### 2026-12-15 — Workflows call the shared GitHub-ActionTemplates

Context: `check.yml` and `release.yml` were written inline, though GameEngine, ServiceContract and PluginContract call [GitHub-ActionTemplates](https://github.com/The-Running-Dev/GitHub-ActionTemplates), so each decision (the check, the tag, the release) was made a second way here.

Chosen: `check.yml` runs the shared `node-ci.yml@v2`, with the whitespace, Markdown-link and Electron-sandbox checks as repository scripts in `build/` and `test:ci` for the virtual display; a `Check` job on `needs-gate` keeps the one check name the branch ruleset requires. `release.yml` uses `assert-tag-version` for the tag and `github-release` (created as a draft, then published) for the release. The three-platform package, install and update smoke steps stay in the workflow: no shared workflow builds an Electron app.

Rejected: Renaming the required check to `ci / Result`, which edits the ruleset. Moving the Electron packaging into the library now, which is a template of its own.

### 2026-12-15 — Electron packaging moves into the shared templates

Context: the previous entry kept the three-platform package, install and update smoke steps inline in `release.yml`, because no shared workflow built an Electron app. GitHub-ActionTemplates 2.7.0 now has `electron-package.yml`, with `release-files` and `publish-release`, built for this workflow.

Chosen: `release.yml` is one caller job on `electron-package.yml@v2`. The install, smoke, no-feed, next-version and update checks are `build/Test-Package.ps1`, run on each runner after packaging; the Ubuntu sandbox setup is `build/Initialize-ElectronSandbox.ps1`, run before it. The library checks the five files and the `latest.yml` and `latest-linux.yml` versions, creates the release as a draft with every file, then publishes it. The triggers, the artifact name `studio-<OS>` and the release title stay in the caller. This supersedes "the Electron packaging stays inline" in the entry above.

Rejected: Keeping the steps inline, which leaves Studio the one repository with its own release plumbing.

### 2026-12-15 — The AI assistant uses only a model on the author's machine

Context: the brief left the assistant's provider and dependency open. The author chose on 2026-12-15 between a hosted provider with their own key, a local model, and both. This resolves the provider item that was under *Open*.

Chosen: a model server the author installs and runs, reached through the chat interface Ollama, LM Studio and llama.cpp's server offer, with no new dependency in Studio. Studio connects only to this machine's own address, follows no redirect and refuses models Ollama names as cloud ones. It cannot see whether a local server passes a request on, and says so where the address is set.

Rejected: a hosted provider, which needs an account, costs money and sends the author's writing away. Both behind one interface, before either is shown to be useful. Shipping a model in Studio, for its size and a runtime per platform.

### 2026-12-15 — The assistant is a conversation that proposes, and its release bar

Context: the author chose the first job, what is sent and the kinds on 2026-12-15.

Chosen: an open conversation that can propose any change, which the author accepts as one undoable edit or discards. Each message sends the selected scene, the scenes linked to it, the campaign's title and the conversation about that scene. The first assistant release covers stories, simulations and worlds. It is built in slices, text changes to one story scene first, because that tests whether a small local model is useful at the least cost.

Rejected: single commands in place of a conversation. Sending the whole campaign, or the selected text alone. A release for stories only.

### 2026-12-15 — The model fills in listed targets, and a request is at most 6,000 bytes

Context: tried on 2026-12-15 with Ollama and `qwen2.5:7b` on a 4 GB laptop graphics card, using Hollow Moon. Three of three answers matched the required form and named only listed targets. The first took 119 seconds with the model loading, the others 8 to 11. A prompt of 15,106 tokens was cut to 2,050 with a normal success reply, and the instructions at its start were lost. Prompts of 4,000 to 14,000 characters (1,152 to 3,898 tokens) arrived whole at the default 4,096-token context.

Chosen: the model answers with words and new text for targets Studio lists; Studio builds the edit, checks it on a copy and shows old beside new. A request is at most 6,000 bytes, about 1,700 tokens of English, with an answer limit of 1,024 tokens. Whole linked scenes are left out to fit, and the view names them. Nothing is saved from a conversation.

Rejected: the model writing patches or JSON, where one wrong path can damage the campaign. Filling the context to its limit, because overflow is silent and other scripts use more tokens. Ollama's own interface, which can set the context size but works with no other server.

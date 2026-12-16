# Design — SubZeroDev.Studio

Studio is a desktop app that lets an author open, edit, check, play and save a Game Engine campaign
without seeing its JSON. This document designs the brief's three tools: the visual editor, the balancing
tools and the AI authoring assistant. The assistant's design covers, in full, text changes to a story
and one of three additions: a new scene, with what its choices do to the campaign's variables, a new
ending, or a requirement on a choice. What is left for the other kinds is in *Open questions*.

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
7. Added on 2026-12-13, when S11 was redesigned: the world-graph kind is the engine's tile-based
   management simulation as shipped, not a graph of places. A world campaign has maps (tile
   grids with terrain, zones, spawn points, exits and a topology) and scenarios (which map, and
   what stands on it at the start). Guests and staff move during ticks; the player never moves.
   Studio edits it as it is and asks the engine for no change.

Agreed on 2026-12-14 for the balancing tools:

8. Balancing works for any game, not only the ones known today, but it is written per campaign
   kind. Games own their strategies and their verdicts on balance.
9. The engine is the only authority on what happens in a run. The numbers Studio shows are
   measurements of runs, not validity findings and not a judgement that a game is balanced.
10. Balancing only proposes. A change reaches the campaign when the author accepts it, as one
    undoable edit.
11. All three kinds are designed now and built in the order simulation, world-graph,
    story-graph.
12. Runs are reproducible and bounded. Failed and cut-off runs are reported.
13. The first balancing release needs all three kinds.

Agreed on 2026-12-15 for the AI assistant:

14. The assistant uses only a model the author runs on their own machine. Studio needs no account
    and no key, itself sends nothing to a hosted service, and does the rest without a model.
15. The assistant is a conversation about the campaign that can propose any change. It only
    proposes: the author sees the change and accepts it as one undoable edit, or discards it.
16. Each message sends the model the selected scene, the scenes linked to it and the campaign's
    title, with the conversation about that scene. Nothing else of the campaign is sent, except the
    variables the author picks for a new scene (added 2026-12-16, for S29).
17. The first assistant release needs all three kinds.

## Approach

**A desktop app built on Electron.** The author installs Studio and starts it like any other
program. Electron's main process owns the windows, the menus and the files. A separate background
process, the engine host, runs the engine package. Each window shows the editor UI.

The user chose the desktop app over a local web app started with `npx` and over a VS Code
extension. Electron was then chosen over Tauri; see *Alternatives considered*.

**Balancing is a bounded experiment runner.** The author picks a policy (who chooses the moves),
a list of seeds and a step limit, and Studio plays one run per seed with the engine. It can play
the same seeds again with one number changed and show the two side by side. The author accepts
the change or discards it.

**The assistant is a conversation that ends in proposals.** The author selects a scene, writes a
message, and a model running on the author's machine answers. An answer is words, and where it suits,
new text for named places in that scene and, when the author allows it, one new scene or ending that a
new choice leads to, or one requirement on a choice that is there. Studio turns these into one edit,
checks it on a copy and shows it before anything
changes. The model never writes JSON into the campaign, never names a path in it and never applies
anything.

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
- Graph views: story-graph nodes and their transitions; simulation event chains and their steps.
- Map views, for world-graph: one per scenario, showing the scenario's map with what the scenario
  places on it, and one for each map no scenario uses, showing the map alone. A map view holds:
  - from the map: its size, each cell's terrain (the default, or the cell's override), the
    topology (orthogonal, or explicit with its directed edges, each with a cost and whether it
    is allowed), the zones with their cells, service radius and capacity, the spawn points and
    the exits;
  - from the scenario: its starting building placements and scenery placements, each with its
    definition, cell, rotation and, for a building, whether it starts open, and the footprint
    its definition gives;
  - which scenarios use the map.
  A map can be shared by several scenarios, so a change to its terrain, zones, spawns, exits or
  topology shows in every scenario that uses it; placements belong to one scenario.
- Table views: each simulation definition table (jobs, courses, housing, items, events, NPCs and
  the rest), its rows and columns taken from the schema.

**Layout** (*persisted*: a sidecar file next to the campaign, `<stem>.studio.json`). Graph node
positions, by graph and node id. Map views need none: a cell's place is its coordinates in the
document. The engine never reads it. It is optional: when it is missing,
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

**Map selection.** Per window, never persisted: which map view is shown. It opens on the
scenario named by `startScenarioId`. Choosing another scenario changes only what is shown; it is
not an edit and never changes `startScenarioId`.

**Recovery copy** (*persisted*: under the app's user-data folder). The current document of a
dirty window, written at most every 30 seconds. It is deleted on save, and on closing with
"discard". On start, a recovery copy newer than its campaign file is offered for restore.

**Settings** (*persisted*: user-data folder). Recent files, window bounds, and the assistant's
server address and model. Nothing in them is needed to open a campaign.

**Experiment setup.** Per window, never persisted:
- the policy: *seeded random*, which picks among the moves the engine offers, or a *script*;
- the seeds, an ordered list (20 by default, at most 1000);
- the step limit per run (500 by default, at most 10000), where a step is one move or one host
  result;
- the targets the author sets on metrics;
- for story-graph, the values to report for each host result the story can wait on.

**Script.** The moves and host results of one interactive playtest, in order. The author records it
by playing. It is kept in memory with the setup.

**Candidate.** One proposed number change: an `Edit` with one `replace` of a number by a number,
and the revision it was made against. The candidate document is that edit applied to a copy; the
open campaign does not change.

**Batch.** One per window at most. It holds an id, the base revision, a snapshot of the document
and its included campaigns, their digests, the engine version, the setup, the candidate if there
is one, and the run records. It has two *arms*, base and candidate, over the same seeds, or only
the base arm. Its state is running, finished, cancelled or failed. It is *stale* while the current
revision is not its base revision; that is derived.

**Run record.** Arm, seed, status, the moves submitted, the engine's refusals, and the metric
values. The status is one of:

| Status | Meaning |
|---|---|
| `completed` | The game ended |
| `cut-off` | The step limit was reached, or a script ran out before the game ended |
| `stuck` | The game had not ended and the policy had no move the engine accepted |
| `diverged` | The engine refused a script's move |
| `blocked` | The game waited on a host result the setup does not supply |
| `failed` | The engine threw, or the run made no progress within its time budget |

**Metric.** A named value read from what the engine shows the player, with a unit. Each kind has a
fixed list: every kind has the steps taken and, where the kind names one, the ending; simulation
adds weeks elapsed, cash and goals met; world-graph adds ticks, cash, total revenue and total
expenses; story-graph adds the numeric variables the player can see. A value the engine does not
show for a run is *unavailable*, never zero. Summaries (count, minimum, median, maximum, and for
a comparison the per-seed difference) are derived.

**Target.** A range on a numeric metric, or a wanted ending. Each target shows how many runs met
it, missed it and had no value, out of all runs of the arm.

**Report** (*persisted* only when the author exports one). One file with everything needed to
repeat a batch and everything it produced: the document and included campaigns, the engine
version, the setup, any script and candidate, and the run records. Studio does not read it back.
Nothing else about balancing is saved, and nothing is added to the campaign file.

**Conversation.** One per window, never persisted: the exchanges so far, each with the scene it was
about, the author's message and the model's answer. A message that failed or was cancelled is not in
it. The view shows the selected scene's exchanges, oldest first. Accepting, discarding, editing and
undo leave it as it is. "Start again" clears the selected scene's; opening another campaign clears all
of it.

**Assistant context.** What the model is told about the campaign, built from the document when the
author sends a message: the campaign's title, the selected scene (its text, and its choices with
their labels and where they go), and the scenes one step away in either direction, in the same
form. It also lists the *targets*: the places in the selected scene whose text the model may
replace. The author chooses them before asking, from the scene's text and its choices' labels. The
scene's text alone is chosen to begin with, and again whenever another scene is selected. A text whose
key the campaign uses in more than one place cannot be chosen, because changing it would change the
other places too.

The author can also allow *one new scene*. It is off to begin with, and again whenever another scene is
selected or a new scene is accepted: with it still on, "make the new scene shorter" would add a second
one. It is offered only where the selected scene is a choice scene. The context then lists the *places*
the new scene may lead on to: the selected scene, and each linked scene that is sent and is a choice
scene or an ending. A branch is not a place, because the player never sees one.

With a new scene allowed, the author can also pick up to four of the campaign's *variables* that its choices
may change. None is picked to begin with, and the picks are dropped whenever the new scene is no longer
allowed. A pick the document no longer declares is dropped too. The context then gives each one's name, its
label if it has one, its type, the values of an enum and the bounds of a number. With none picked the model is
told of no variables and can change none.

Instead of a new scene, the author can allow *one new ending*, from a choice scene only. It too is off
to begin with. The context then says that an ending is allowed, and lists no places and no variables. The
author decides whether it is a scene or an ending because the model does not: given both, it never drafted
an ending.

Or the author can allow *one requirement*, and says on which choice of the selected scene it would be. Only a
choice that has no requirement yet is offered. The author also picks one to four variables, as for a new
scene; the requirement can be about nothing else. Until both a choice and a variable are picked the message
allows no requirement, and the view says what is missing. The context names the choice, the picked variables,
and what the choice already adds to or takes from them. Without that last part the model makes a price up: for
a sword that costs 37 gold, with no price in any text, it required 50; told that the choice takes 37, it
required 37.

A message allows at most one of these three: allowing one takes the others away, with the variables picked for
them. All are off again when another scene is selected or an addition is accepted.

With no target chosen and nothing new allowed, the model can only answer in words.

**Assistant request.** The context, the earlier exchanges about the same scene, and the new message. It is at
most 6,000 bytes. The title, the selected scene, the picked variables, the choice a requirement would be on
and the message always go in whole; exchanges are added from the newest back until one does not fit, then
linked scenes in document order where they fit, each together with its entry among the places if it has one.
An exchange or a linked scene is sent whole or not at all. The view names what was left out.

Exchanges go before linked scenes because "make that shorter" means nothing without the exchange it
refers to. The other way round, 16 of Hollow Moon's 85 scenes have so many links that an exchange with a
200-character answer is never sent.

The limit exists because a model server that is sent too much can drop the start of it without an
error. At its usual settings Ollama holds 4,096 tokens for the question and the answer together;
6,000 bytes of English is about 1,700 tokens, which leaves room for Studio's instructions and an
answer of up to 1,024 tokens. It is an estimate: text in some other scripts costs more tokens per
byte, and a server set to hold less can still overflow.

**Proposal.** One per window at most: the new text for each target the model named, the new scene with its
effects, the new ending or the requirement if there is one, which of these the author keeps (all, to begin
with), the edit made from the kept ones, the revision it was made against, the old text, and the findings of
the check on a copy. A later answer that proposes something replaces it; an answer with only words leaves it.
It is *stale* while the current revision is not its own; that is derived.

**New scene.** Part of a proposal: the label of a new choice at the end of the selected scene's list,
the text of the choice scene it leads to, and that scene's own one to three choices, each with a label
and one of the listed places. It always has a way on, because the engine's checks do not report a choice
scene without one. It is kept or left out whole, except that each of its effects can be left out alone.

**Effect.** What a choice does to one picked variable the moment the player picks that choice: add or
subtract a whole number, or set a true/false or an enum variable to a value. The new choice in the
selected scene and each of the new scene's own choices has at most three. The view shows each under its
choice, because the same effect means something else on another one: a price on the choice that leads to
the widow is paid before she names it. It also says when an effect comes twice: when the new choice and
any way on both add, or both subtract, the same amount of the same variable. Only kept effects count, so
leaving one of the two out takes the words away. Setting a variable twice changes nothing more.

A new scene has no requirements, and the view says so beside each effect that subtracts. The engine does
not refuse a choice that takes more than the player has: it stops at the variable's lowest value, or goes
below zero where none is declared. In Hollow Moon a player with 5 gold pays 5 for a potion that costs 15. Only the author knows whether an amount is a price,
which needs a requirement, or a wound, which does not. For a price, the author accepts the scene and then asks
for a requirement on the choice that takes it.

**New ending.** Part of a proposal in place of a new scene: the label of a new choice at the end of the
selected scene's list, the text of the ending it leads to, and the ending's *outcome*, which is a win, a
loss or neither (neutral). The view shows all three, and it is kept or left out whole. An ending has no way
on, so none is asked for. After it is accepted the engine's search can stop before it reaches the ending and
say so. That is a warning, as Hollow Moon's own `beacon-lit` already has, and does not hold back Accept.

**Outcome.** Every ending in the editor shows its outcome and lets the author change it, whoever wrote the
ending. One that declares none shows as neutral, which is how the engine takes it, and nothing is written
until the author picks another.

**Requirement.** Part of a proposal in place of a new scene or ending: what must be true before the player may
take one existing choice, and the *reason* the player reads beside that choice while it is closed. It is one
to four *needs*, which must all hold. Each is about one picked variable, and no two are about the same one: a
whole number is at least or at most an amount, a true/false variable is true or false, an enum variable is or
is not one of its values. A need that every value the variable declares would meet, or none would, is not
accepted from the model, because it asks for nothing or shuts the choice for good.

The view shows the choice's label, the needs in words, the reason, and what the choice already adds to or
takes from the same variables. The author has to compare them: the model now and then writes a reason that
says the opposite of the needs. The requirement is kept or left out whole, because the reason names all of its
needs. A requirement closes a choice and never hides it. A choice that is already hidden at times still is.

The view also says when every choice of the scene would then have a requirement or be hidden at times. A
player could then find none open and be stuck, which the engine's checks do not report. It does not hold back
Accept: four of Hollow Moon's scenes are like that and play well.

In the story editor every choice that has a requirement says what it needs, in words, with a button that
removes the requirement and its reason. Without these an author could not see what they had accepted, nor take
it back later. A requirement with parts inside parts, as 38 of Hollow Moon's 154 have, is not put in words;
the editor says so and can still remove it.

## Module boundaries

| Module | Runs in | Owns | Depends on | Exposes |
|---|---|---|---|---|
| `document` | each window | The open campaign: document, history, revisions, edits (story, map and placement edits included), key allocation, projections | the engine package's types only (type imports) | `OpenCampaign`, `applyEdit`, `undo`, `redo`, projections |
| `ui` | each window | Views: graph canvas, map editor, forms, findings panel, playtest pane, menus' window side | `document`, `bridge` types | nothing; it is the top |
| `bridge` | preload and main | The only channel between a window and the main process: typed requests, replies and events | nothing | `StudioApi` (window side), the channel definitions (main side) |
| `files` | main | Reading and writing campaign, layout, recovery and settings files; watching the open file | Node's file system | `openCampaignFile`, `saveCampaignFile`, `findIncludedCampaigns`, layout, recovery and settings functions |
| `engine-host` | its own background process | Running checks and playtests | the engine package, the JSON Schema validator, the vendored campaign schema | `check`, `startPlaytest`, `playtestAct`, `playtestReport`, `stopPlaytest`, `playtestScript` |
| `experiment` | a background process per batch | Running batches: policies, per-kind adapters, metrics | the engine package | `runBatch` |
| `assistant` | main | Talking to the model server: the address rule, the instructions, the request, reading the answer | nothing | `listModels`, `ask` |
| `shell` | main | App lifecycle, windows, native menus and dialogs, one instance per machine, updates, routing `bridge` calls | `files`, `engine-host` (it starts the process), `experiment` (likewise), `assistant`, `bridge` | nothing; it is the top on the main side |

Dependency direction: `ui → document`, `ui → bridge`; `shell → files`, `shell → engine-host`,
`shell → experiment`, `shell → assistant`, `shell → bridge`; `document`, `files`, `engine-host`,
`experiment` and `assistant` depend on no other Studio module. There are no cycles. `document` has
no Electron, browser or Node dependency, so it is tested on its own, and the balancing tools and the
AI assistant reuse it.

Windows get no Node access. Each window runs with context isolation and without Node
integration, and it reaches the main process only through `StudioApi`.

The balancing tools and the AI assistant plug in at the same seams. Each reads the open campaign
from `document` and asks a background process for checks or runs. Any change it proposes is an
`Edit`, so it is undoable and checked like the author's own.

The assistant's work is split so that its two promises can each be checked in one place. `document`
decides what is sent: it builds the request from the open campaign, so a test can show that nothing
but the selected scene and its neighbours is in it. `assistant` decides where it goes: it refuses
any address that is not this machine's own. It runs in the main process because a window may not
open a network connection, and needs no process of its own because it only waits.

A **kind adapter** inside `experiment` is the only per-kind balancing code. It turns the engine's
offered actions and the player's view into the moves a policy can choose, and reads the metrics.
It decides nothing about whether a move is legal: the engine accepts or refuses it. An action
whose parameters the view gives no way to fill is left out and listed in the results as not
exercised.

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

**Editing a world's map.** The author opens a world campaign; the map editor shows the start
scenario's map view, and a selector lists every scenario and every map no scenario uses.
1. Choosing a scenario shows its map view. Nothing in the document changes.
2. The author works on the grid with one tool at a time:
   - place, move, rotate or remove a starting building or scenery item, choosing its definition
     from those the campaign already has; set whether a building starts open;
   - paint terrain onto cells, choosing from the campaign's terrain definitions; painting a cell
     with the map's default terrain removes its override;
   - add or remove a spawn point or an exit;
   - add a zone and paint its cells, set its name, description, service radius and capacity, or
     remove it;
   - on an explicit map, draw a directed edge between two cells, set its cost and whether it is
     allowed, or remove it; switch a map between orthogonal and explicit topology.
3. Each change is one `Edit` (see *Editing and checking*). A zone's name and description get
   allocated keys and `strings` entries in the same edit. A change to a shared map names, before
   it is made, the other scenarios it reaches.
4. Studio checks nothing about the layout itself. Overlaps, placement rules, limits, reachable
   exits and walkability are the engine's to judge, and they come back as findings. A finding
   located inside a map or a placement opens a map view that shows it, with its cell selected: the
   current view if it does, else the first in document order.

Switching a map to explicit starts it with no edges, so every move is blocked until the author
draws them. Studio does not derive edges, because how the engine costs an orthogonal step is the
engine's rule. Switching back to orthogonal removes the edges in the same undoable edit.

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
   and the new scene comes back. A world-graph playtest also has an "Advance 1 tick" control,
   which submits `advance_ticks` with one tick. The world's other actions take parameters that
   the pane does not ask for yet; choosing one shows the engine's refusal. When the game waits on a result its host reports, the pane also
   shows a form for the values the `PendingResult` declares; sending it calls `reportResult`.
3. An edit marks the playtest stale. Restarting it begins a new playtest from the current
   revision.

**Running a batch.** The author opens the balancing view, fills in the setup, optionally
proposes one number change, and starts. This needs the current revision's findings to hold no
errors.
1. `ui` snapshots the document and its revision; for a candidate it applies the edit to a copy
   with `document`.
2. `shell` finds the included campaigns. A candidate is first checked by `engine-host`; if it has
   errors, the batch does not start and its findings are shown.
3. `shell` starts an `experiment` process and sends it the batch. It plays runs one at a time,
   seed by seed, base then candidate, and sends each run record as it finishes.
4. For each run it builds the campaign, starts a new anonymous session with the run's seed, and
   repeats: stop if the game ended or the step limit is reached; report a host result if one is
   pending, or stop as `blocked`; otherwise let the policy choose a move and submit it.
   - Seeded random draws a verb among the available actions, then each parameter, from its own
     generator seeded by the run seed and step number. A refused move is recorded, removed from
     this step's choices and drawn again; when none is left the run is `stuck`.
   - A script submits its next entry. A refusal ends the run as `diverged`; it is never skipped.
5. The view shows the runs as they arrive, then the summaries, targets and, with a candidate, the
   base and candidate side by side.

The same snapshot, setup, script and seeds give the same run records, except a run that ran out
of time. The same seed is a controlled pairing, not a promise that both arms draw the same random
events once their content differs.

**Accepting a change.** The author accepts the candidate. This is allowed only while the batch is
not stale. `document` applies the candidate's edit as one edit; it is checked like any other and
undo reverses it. Discard drops the candidate.

**Exporting a report.** The author chooses a file; `files` writes the report as it writes a
campaign, through a temporary file and a rename. A cancelled or failed batch exports the runs it
has and says so. The report holds the targets on screen at export, because changing them needs no
new run, and it never replaces a campaign that is open.

**Asking the assistant.** The author selects a story scene, writes a message and sends it. This needs
a model to have been chosen; until then the view explains that the author runs a model server
themselves, asks for its address and lists the models it offers.
1. The author leaves the scene's text as the only one the model may change, or chooses others, and
   allows a new scene if they want one, with the variables its choices may change, or a new ending, or a
   requirement on a choice they pick, with the variables it may be about.
   `document` builds the request from the current document and that choice, within the size limit.
2. `shell` passes it to `assistant`, which adds Studio's fixed instructions and the form the answer
   must take, and sends it to the author's model server. The form allows words, new text for the
   listed targets and, only if the author allowed it, one new scene, whose choices have effects only
   if the author picked variables, or one new ending, or one requirement on the picked choice; and
   nothing else.
3. The view shows that it is waiting, for how long, and a Cancel button. The first answer after the
   server starts can take minutes, while it loads the model.
4. `assistant` reads the answer. One that is not in the form, names a target, a place, a choice or a
   variable that was not listed, or adds a scene, an ending or a requirement that was not allowed, is an
   error: nothing of it is proposed.
5. The view adds the exchange to the conversation, so the author's next message about this scene can refer to
   it. If the answer holds new text that differs from the old, a new scene, a new ending or a requirement,
   `document` makes one edit from it and applies it to a copy, and `engine-host` checks the copy. The view
   shows the scene it is for, each target with its old and new text, the new scene with where each of its
   choices leads and what it changes, or the new ending with its outcome, or the requirement in words with its
   reason, and any error the change would add. An earlier proposal stays on screen until then, and stays if
   the message fails, is cancelled or is answered in words alone.
6. The author can leave out any of the new texts, the new scene, one of its effects, the new ending or the
   requirement, and take it back in. Each time, the edit is made again from what is kept and a new copy is
   checked.

**Accepting a proposal.** This is allowed only while the proposal is not stale, at least one text, the new
scene, the new ending or the requirement is kept, the check of exactly what is kept has finished, and it adds
no error the campaign did not have already. `document` applies it as one edit; it is checked like any other,
and undo reverses all of it. What was left out is dropped with the proposal. Discard drops all of it and
leaves the conversation. The selected scene stays selected, and the author changes an accepted new scene as
any other: its choices, where they go, what they require and what they change. A new ending's text and outcome
are changed the same way.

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
- **Balancing** ships inside the same application. It adds no download, service or install step.
- **The assistant** ships inside the same application and adds no dependency. The model does not: an
  author who wants the assistant installs a model server (Ollama, for example) and a model, and
  starts it. Studio neither installs nor starts one. Without it the assistant's view says what is
  missing and everything else works.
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
| Map view | A scenario names a map that is not there, or a placement names a definition that is not there | Building the projection | The scenario is listed with no grid; the placement is drawn on its cell, one cell wide, marked unknown | The engine's finding for it | Document unchanged |
| Playtest | `createPlaytest` refuses | `ok: false` | No playtest | Its errors as findings | Nothing |
| Playtest | An action throws | Exception | Playtest ends | The error and the action that caused it | Nothing |
| App | Studio crashes or is killed | Recovery copy on next start | Offers to restore | "Restore unsaved changes to <file>?" | Recovery copy until restored or discarded |
| Update | Check or download fails | electron-updater error | Retried at the next start | Nothing, apart from a log line | Current version keeps working |
| Batch | The candidate has errors | Check before starting | No batch | The findings | Nothing |
| Batch | The engine throws in one run | Exception in `experiment` | That run is `failed`; the batch goes on | The message on that run | Other runs unaffected |
| Batch | A run stops making progress | No message within 30 s | The process is killed; that run is `failed`; a new process takes the remaining runs | The run, marked timed out | Finished runs kept |
| Batch | The `experiment` process dies otherwise | Process exit | The batch is `failed`; no automatic restart | What finished, and a message | Finished runs kept |
| Batch | Every run is `blocked` or `stuck` | Run statuses | Nothing special | The counts and which host result or action was missing | Nothing |
| Batch | The author cancels | Cancel command | The process is killed; the batch is `cancelled` | Finished runs, marked incomplete | No candidate applied |
| Report | Write fails | Write or rename error | Temporary file removed | The OS error | Batch still in memory |
| Assistant | No server answers at the address | Connection error | Nothing is sent again | That no model server is running there, and the address | Message kept in the box |
| Assistant | The address is not this machine's, or the model is one its server runs in a cloud | Check before sending | Nothing is sent | Which of the two, and why Studio refuses it | Settings as they were |
| Assistant | The server does not have the model | The server's reply | Nothing | The model's name, and the models it does have | Message kept |
| Assistant | The selected scene, the picked variables and the message alone are over the size limit | Building the request | Nothing is sent | That the scene is too long for the assistant or, with variables picked, that these together are, and to pick fewer | Message kept |
| Assistant | The answer is cut short, not in the form, names an unlisted target, place, choice or variable, or adds a scene, an ending or a requirement not allowed | Reading the answer | The answer is dropped | That the model's answer could not be used, with a way to ask again | Message kept; no proposal |
| Assistant | The server sends nothing for five minutes | Timer | The request is closed | That the model stopped answering | Message kept |
| Assistant | The server reports any other error | Its reply | Nothing | The server's message | Message kept |
| Assistant | The proposal would add an error | Check on the copy | Accept is not offered | The finding, beside the proposal | Document unchanged |
| Assistant | The check on the copy cannot run | As for any check | Accept is not offered | "Checks are not running", with a retry | Proposal kept |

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
- **A batch reads one snapshot.** Editing, checking and playtesting continue while it runs,
  because it has its own process. Each window runs one batch at a time, its runs in order.
- **Late run records** carry their batch id; a window drops those of a batch it no longer holds.
  Replacing the open campaign or closing the window cancels and discards its batch.
- **Sessions are never shared** between runs, or between a batch and the interactive playtest.
- **One question at a time per window.** A second cannot be sent until the first is answered, fails or
  is cancelled. Editing, checking, playtesting and batches continue meanwhile.
- **A proposal belongs to the revision the question was asked at.** If the author edits while the
  model is answering, the words are shown and the proposal arrives stale.
- **A late answer is dropped.** Cancelling, opening another campaign or closing the window closes the
  request, and nothing that arrives after it is shown.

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
9. **How a world is edited** (2026-12-13). Chosen: the full map editor in one slice, over a second
   world fixture with two scenarios sharing an explicit map with zones: placements, terrain,
   spawns, exits, zones and explicit edges, picking only definitions the campaign already has.
   - Rejected: placements only, with the other layers in a later slice. Smaller, but the first
     world editor an author meets could not paint a path or mark a zone, and the preservation
     tests for explicit topology would wait for a fixture the slice did not need.
   - Rejected: forms only, after the simulation forms. Maps and scenarios would be rows and
     coordinates typed by hand, which hides the layout the author is building.
   - Rejected: a graph of places, as first planned. The engine's world kind has no places,
     connections or player movement to project.
10. **Editing world definitions** (terrain, buildings, scenery, needs, products and the rest).
    Chosen: a later slice, reusing the simulation tables' schema-generated forms, with controls
    for nested conditions, effects and placement rules.
    - Rejected: inside the map editor's slice. It would double the slice, and the forms would be
      built before the simulation slice proves the generator.
11. **Deriving edges when a map turns explicit.** Chosen: an explicit map starts with no edges.
    - Rejected: generating an edge for each orthogonal step. Its cost would be Studio's guess at
      the engine's movement rule, which premise 3 forbids.
12. **What balancing is** (2026-12-14). Chosen: a bounded experiment runner with a seeded random
    policy and recorded scripts.
    - Rejected: a reusable policy platform with several policies, parameter sweeps, queues and
      saved history. Much larger contracts and UI before anything needs them.
    - Rejected: replaying recorded playtests only. Cheapest, but no automated exploration.
13. **Where batches run.** Chosen: their own process, one per batch.
    - Rejected: in `engine-host`. A long batch would hold up checks and the playtest, and
      stopping it would need cooperation from inside a run.
    - Rejected: several processes in parallel. Faster, but ordering and resource limits to design
      before any measurement says they are needed.
14. **Where policies live.** Chosen: in Studio, through the engine's public session and view API.
    - Rejected: a batch API in the engine. It would not say who chooses the moves, which is the
      missing part.
    - Rejected: campaign-supplied strategy code. Studio would run a game's code, and no
      published campaign carries any.
15. **Keeping results.** Chosen: in memory, with an export on request.
    - Rejected: saved history beside the campaign. It needs a format to keep reading for years.
    - Rejected: nothing to export. A result could not be kept or shown to anyone.

16. **Which model the assistant uses** (2026-12-15). Chosen: one the author runs on their own machine.
    - Rejected: a hosted provider with the author's own key. Drafts would be better, but the author
      would need an account, pay for use and send their writing to a third party.
    - Rejected: both, behind one interface. Two sets of failures, limits and privacy wording before
      either has shown that the assistant is useful.
    - Rejected: a model shipped inside Studio. Gigabytes per download, and a runtime for each
      platform to maintain.
17. **How Studio talks to the model server.** Chosen: the chat interface that Ollama, LM Studio and
    llama.cpp's server all offer, called directly.
    - Rejected: Ollama's own interface. It can set how much text the model holds, but ties Studio
      to one program.
    - Rejected: a client library or an agent framework. A dependency to maintain for one request.
18. **What the assistant does first.** Chosen: an open conversation that can propose changes.
    - Rejected: single commands such as "rewrite this" or "draft a scene". Easier to design and test,
      but the author could not say what they want in their own words or refine an answer.
19. **How a change comes back.** Chosen: the model fills in new text for targets Studio listed, and
    Studio builds the edit.
    - Rejected: the model writes the patch, or the changed JSON. Small models get paths and keys
      wrong, and an error could reach any part of the campaign.
    - Rejected: plain words that the author copies in by hand. Nothing to check, compare or undo.
20. **How much the model sees.** Chosen: the selected scene and the scenes linked to it.
    - Rejected: the whole campaign. Hollow Moon is far beyond what a small local model holds.
    - Rejected: the selected text alone. The model could not match the scenes around it.
21. **Keeping the conversation.** Chosen: in memory only.
    - Rejected: saving it beside the campaign. Another format to keep reading, and drafts the author
      rejected would be left in the campaign's folder.
22. **Who decides which texts may change** (2026-12-15, after S25). Chosen: the author, before asking,
    with the scene's text alone as the default; and again on the answer, text by text.
    - Rejected: telling the model in its instructions to change less. Nothing enforces it, and how much
      changes would still depend on how the author words the message.
    - Rejected: leaving texts out of the answer only. The model would still write every label first: up
      to 112 seconds against 15 to 38 for the scene's text alone.
    - Rejected: choosing before asking only. One bad label among several good ones would mean asking
      again and losing the good ones.
23. **What a message gives up when the request is full** (2026-12-16, after S26). Chosen: the linked
    scenes, and only then the oldest exchanges.
    - Rejected: giving up the exchanges before the linked scenes, as this design had it until S26. On
      Hollow Moon's most linked scenes the model would not remember the message before.
    - Rejected: a share of the request kept for each. Two limits to explain, and either can stand empty
      while the other is full.
    - Rejected: sending only the last answer's text. The author could not return to an earlier one.
24. **The first change to a story's shape** (2026-12-16, after S27). Chosen: one new scene with the
    choice that leads to it, allowed by the author for each scene they select, its ways on limited to
    listed scenes.
    - Rejected: always allowing it. Asked a question, or only to make the text more tense, the model
      added a scene nobody wanted in seven of ten answers.
    - Rejected: several scenes at once. More to read and check in one answer, and nothing yet shows that
      the model keeps them consistent.
    - Rejected: a new choice to a scene that already exists, first. The author does that by hand with one
      click and a label; a scene is what takes writing.
    - Rejected: letting a new scene lead to a branch. Offered branches, the model sent choices to ones
      such as `heal-cap`, which limits healing and means nothing to the player.
    - Rejected: letting the model set variables or requirements. It is not told which exist, and a wrong
      one can pass the checks. (Alternative 25 changes this for variables.)
25. **What a drafted scene may change** (2026-12-16, after S28). Chosen: effects on up to four variables
    the author picks for the message, each shown under its choice and kept or left out alone.
    - Rejected: sending every variable. Hollow Moon has 73, which take 5,254 of the request's 6,000 bytes.
    - Rejected: Studio picking those the selected scene already uses. `start` sets 72 of the 73, and a variable
      that is offered gets used: asked for a scene with no word of gold or health, with both offered, the model
      changed one in four of five answers.
    - Rejected: requirements from the model as well. Asked for something with a price, it added the check
      that the player can pay in three of seven answers. (Alternative 27 allows one on a choice the author
      picks, in a message of its own.)
    - Rejected: Studio adding that check to every effect that subtracts. A trap that takes 12 health would
      then be closed to the players it should kill.
    - Rejected: effects only on the choice that leads to the new scene. A scene that asks "will you buy it?"
      needs its price on the answer.
    - Rejected: setting a whole number to a value. It throws away what the player had, and adding and
      subtracting cover what was asked for in every trial.
26. **How the assistant ends a story** (2026-12-16, after S29). Chosen: one new ending, allowed by the author
    in place of a new scene, its outcome drafted by the model and shown before it is accepted.
    - Rejected: one option under which the model picks a scene or an ending. Asked for an ending six times,
      it gave a scene five times and words once.
    - Rejected: always allowing an ending. Asked "What could happen here next?" or "Make this more tense.", the
      model added one in eight of eight answers, each a question or a cliffhanger and not an end.
    - Rejected: a scene and an ending in one message. It is more to read and check, and two messages do it.
    - Rejected: the author sets the outcome before asking. The message says how the story ends, and the
      model gave the fitting outcome in six of six.
    - Rejected: drafting an ending without an outcome. The engine would then call every one neutral, a
      death included.
    - Rejected: effects on the choice that leads to the ending. Nothing is played after it, so they would
      change only what the ended game shows.
27. **How the assistant closes a choice to some players** (2026-12-16, after S30). Chosen: one requirement on
    one existing choice, both allowed and picked by the author, over up to four picked variables.
    - Rejected: always allowing one. Asked "What could happen here next?" or "Make this more tense.", the
      model added one in ten of ten answers, such as 100 gold to travel to a marsh.
    - Rejected: the model picking the choice. Hollow Moon's `town` has 27, and a requirement on the wrong one
      is easy to miss. The author knows which they mean.
    - Rejected: not sending what the choice takes. The model then made the price up.
    - Rejected: changing a requirement that is there. The view would have to show two sets of needs, and 38 of
      Hollow Moon's 154 are too deep for this form. Removing it and asking again does the same in two steps.
    - Rejected: needs of which any one is enough, and needs about the turn or the scenes visited. All of them
      together on variables is the form of 116 of Hollow Moon's 154.
    - Rejected: a requirement and a new scene in one message. It is more to check at once, and two messages do
      it.
    - Rejected: an example reason in the instructions. The model copied it in 5 of 12 answers.

## Open questions

The playtest pane's parameter forms for the world's other actions (build, hire, set a price and
the rest) are not designed here. The "Advance 1 tick" control is all S11 needs.

**The assistant beyond a new scene, a new ending and a requirement.** Premises 15 and 17 also need it to
propose a choice between scenes that exist, where a choice goes, and changes to simulations and worlds. This
design does not yet say what is selected in a simulation or a world, which rows count as neighbours, or what
the targets are. That waits until S31 has been tried. The seams do not change: `document` decides what is
sent and builds the edit.

**What "on this machine" can prove.** Studio can refuse an address that is not this machine's own
and a model named as a cloud one. It cannot see what the server does next: a server on this machine
can pass a request to another one, as Ollama does for its cloud models and LM Studio can for the
author's own linked machines. The view says so where the address is set.

**The assistant, as tried.** On 2026-12-15 Ollama with `qwen2.5:7b` on a laptop with a 4 GB graphics
card answered three Hollow Moon requests in the required form, each naming only listed targets. The
first took two minutes and the rest about ten seconds; the writing was usable but plain. LM Studio
and llama.cpp's server have not been tried.

After S25 the same model was asked about seven Hollow Moon scenes of 5 to 28 targets, in two ways.
Asked to make "this scene's text" more tense, it changed only the scene's text in all seven, in 15 to
38 seconds. Asked to "make this more tense", it rewrote every target in five of the seven, in up to 112
seconds, and many labels lost their meaning ("Travel to Thorn camp" became "Bivouac at Thorn Camp").
What the model may change decides both the quality and the wait, so the author sets it.

After S26 the same model was asked about five scenes, with the scene's text alone chosen: "Make this more
tense.", then "Make it half as long.", then "I liked your first version better. Give me that one again."
With the earlier exchanges in the request, each second answer shortened the first one and each third gave
the first one back word for word, in 6 to 12 seconds. Without them, the second shortened the original text
and the third proposed nothing. S27 then asked about three texts at once, each answer accepted: a shorter
second answer came back as asked in five of five, the first version in none.

After S27 the same model was asked about the same five scenes through a form with room for one new scene,
its ways on limited to the listed places. Asked for something new, such as "Let the player search the old
well.", it added one scene in the required form in five of five, in 15 to 48 seconds, and "Make the new
scene shorter." shortened it in five of five, in 9 to 19 seconds. Asked "What could happen here next?" or
"Make this more tense." through the same form, it added a scene in seven of ten, some with the choices
written out again in the text. In 22 of Hollow Moon's 37 choice scenes the selected scene is the only
place, because travel there goes through branches: a new scene then always leads back.

After S28 the same model was asked for seven new scenes that each change something, such as "Let the
player buy a potion from the blacksmith's widow for 15 gold, in a scene of its own.", with one or two
variables picked. All seven named the right variables and amounts, in 21 to 44 seconds, and a
second message ("Make it 20 gold instead.", "Make the new scene shorter.") kept or changed the effects
as asked in seven of seven. Two of the seven gave an effect twice, on the way in and on the way on; with
one sentence added to the instructions, one of seven did. With eight variables offered instead of two,
two of three first answers changed one that nobody asked for, such as a level gained from a healer.

After S29 the same model was asked for six endings through a form with room for one, such as "Let the player
eat the pale berries and die." It drafted one in the required form in six of six, in 16 to 44 seconds, each
with the fitting outcome. "Make the ending shorter." shortened it in four of four, and "Make it a sad ending
instead." made a loss of it with new text. Two things did not work: asked only to "Add an ending here.", it
wrote a text in which nothing ends, and "Make it a win." then changed the outcome and not a word of the text.

After S30 the same model was asked for a requirement on six choices through a form with room for one, such as
"Only from level 3, and with 30 gold." All six named the right variables, and every amount the message gave,
in 15 to 37 seconds; a second message ("Drop the gold.", "Make it 20 gold instead.") did as asked in six of
six, in 8 to 15 seconds. The reasons were weaker: in two of the six conversations one said something else than
the needs, such as "The crypt opens once the old road is cleared." for a crypt that now closes then. In an
earlier wording "until the old road is cleared" once became the opposite need, and a bare "Only with 5 gold."
once became at most 5. The needs are therefore always on screen in words.

Nothing else is open. The four left open when this design merged were answered on 2026-12-12 and are recorded in
[the decision log](90-decisions.md): the platforms and signing (*Distribution*), included
campaigns found in the same folder (*Control flow*), and a conversion script per campaign
repository.

**Balancing, verified.** S17, S18 and S19 ran a batch of each kind against engine 0.19.2: the public
projections give a policy enough to fill the parameters the adapters offer, and show each metric named
above. What a view cannot fill is reported as `notExercised`, not read from internal state. A gap in the
engine is reported and decided (an engine change or a smaller scope), as with the covered exit in
[SubZeroDev.GameEngine#780](https://github.com/The-Running-Dev/SubZeroDev.GameEngine/issues/780). The seed,
step and time limits stay provisional until those runs are timed.

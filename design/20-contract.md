# Contract — SubZeroDev.Studio

What every module of [the design](10-design.md) promises. Types named `Portable*`,
`ValidationError`, `CampaignCheckReport`, `CampaignRef`, `Scene`, `SessionActionResult`,
`PendingResult`, `ResultReport` and `ActionParams` are the engine package's own (`@the-running-dev/game-engine`, the version
Studio's release pins), imported, never redeclared.

## Invariants

Each one names the module that keeps it, and each can be checked by an assertion.

1. **Round trip.** Opening a campaign file and saving it with no edits writes a file whose
   `digestPortableCampaign` equals the original's. — `files`
2. **No foreign fields.** Every document `files` writes is one `engine-host` passed through the
   schema stage when it was opened, changed only by `Edit`s; Studio adds no field the schema does
   not define. — `document`
3. **One way to change.** `OpenCampaign.document` changes only through `applyEdit`, `undo` and
   `redo`. — `document`
4. **Undo is exact.** For any edit `e` applied at revision `r`, `undo` restores a document
   deep-equal to revision `r`'s, and `redo` restores the one after `e`. — `document`
5. **One revision, one document.** Two states with the same `revision` in one window are
   deep-equal; a revision number is never given to a second state. — `document`
6. **Dirty is exact.** `dirty` is true exactly when `revision !== savedRevision`. — `document`
7. **Text and key travel together.** After every edit, every `LocKey` the campaign body or
   catalog references has an entry in `strings`, and every entry in `strings` that Studio
   allocated is referenced. Keys Studio did not allocate are never deleted. — `document`
8. **Keys are stable.** An allocated key is never renamed. — `document`
9. **Findings match their revision.** A window shows only findings whose `revision` equals its
   current `revision`. — `ui`
10. **Stages are gated.** `engine-host` returns findings from a stage only if every earlier stage
    returned no `error`. `reachability` runs only for `kindId: "story-graph"`. — `engine-host`
11. **No rule of Studio's own.** Every `error` finding comes from the JSON parser, the schema
    validator, or an engine function. — `engine-host`
12. **Playtests need a clean revision.** `startPlaytest` is called, and a batch is started, only
    for a revision whose findings contain no `error`. — `shell`
13. **Saves are atomic.** After `saveCampaignFile` returns or throws, the file at the target path
    is either the complete old content or the complete new content. — `files`
14. **One window per file.** No two windows hold the same normalised path. — `shell`
15. **Windows have no Node.** A window reaches the file system and the engine only through
    `StudioApi`. — `bridge`
16. **Includes come from the campaign's folder.** Every included campaign passed to `engine-host`
    is a file in the same folder as the including campaign whose `campaign.id` and
    `campaign.version` equal the include's `ref`; at most one file matches each `ref`. — `files`
17. **Untouched layout is kept.** A map or placement edit changes only the entries it names and
    the `strings` entries of their keys. Every other value under the campaign's `maps` and
    `scenarios`, including an explicit map's edges and their order, is deep-equal before and
    after. A map's `topology.kind` changes only through `setTopology`. — `document`
18. **Map views are derived.** `maps(document)` depends on the document alone. Studio persists no
    map state, and the layout sidecar holds no map entries. — `document`
19. **Viewing is not editing.** Choosing a scenario or a map view makes no `Edit`, and leaves
    `startScenarioId`, `revision` and `dirty` as they were. — `ui`
20. **Studio offers what exists.** The map editor builds a map or placement edit only with
    definition and terrain ids that the current document defines. No map or placement edit adds
    a terrain, building or scenery definition. — `ui`
21. **Balancing proposes only.** Starting, running, finishing, cancelling or exporting a batch
    leaves `document`, `revision`, `dirty`, the undo history and the campaign file as they were.
    — `ui`
22. **Accepting is one edit on its own base.** A candidate is applied only through `applyEdit`,
    and only while the current revision equals the batch's `baseRevision`. — `ui`
23. **The engine plays every move.** A run's state changes only through `submitAction` and
    `reportResult`; `experiment` reads only the public projection. — `experiment`
24. **Runs are isolated.** Every run has its own anonymous session, with no profile read or
    written, and no session is shared with the playtest. — `experiment`
25. **Runs repeat.** Equal `BatchRequest`s give equal `RunRecord`s, except runs whose reason is
    `timeout`. No record holds a time or a session id. — `experiment`
26. **Every run is accounted for.** In a finished batch each arm has exactly one record per seed,
    and every summary and target count covers all of them; a missing metric is absent, never
    zero. — `ui`
27. **Both arms are alike.** Base and candidate use the same seeds, policy, step limit and host
    results, and differ only by the candidate's one number. — `experiment`
28. **No host result is invented.** `reportResult` is called only with values from the setup or
    the script. — `experiment`
29. **Measurements are not findings.** Nothing balancing produces is a `Finding` or changes
    whether a campaign may be saved or played. — `ui`
30. **The assistant proposes only.** Asking, answering, cancelling, failing or discarding leaves
    `document`, `revision`, `dirty`, the undo history and the campaign file as they were. — `ui`
31. **Accepting a proposal is one edit on its own base.** A proposal is applied only through
    `applyEdit`, only while the current revision equals its `baseRevision`, and only after a check of
    the copy gave no error finding that the current findings lack. The edit applied is the one whose
    copy was checked: the texts, the new scene and its effects, the new ending or the requirement that
    the author keeps, and nothing else. — `ui`
32. **Only the selection and its neighbours are sent.** Every string of the campaign in an
    `AssistantRequest`'s `context` is the campaign's title, belongs to the selected scene or to a
    scene one edge from it, or belongs to the declaration of a variable the author picked for it. Its
    `turns` are all about the selected scene. — `document`
33. **Requests are bounded.** An `AssistantRequest` is at most `MAX_REQUEST_BYTES` as UTF-8 JSON.
    `document` builds none larger and `assistant` sends none larger. — `document`, `assistant`
34. **The model server is on this machine.** `assistant` opens a connection only to an `http` address
    whose host is `127.0.0.1`, `localhost` or `[::1]`, follows no redirect, and asks for no model whose
    tag is `cloud` or ends in `-cloud`. — `assistant`
35. **The model names targets, not paths.** A proposal changes only the text of targets listed in the
    request it answers, and adds only what invariants 37 to 40 allow. A request lists only targets
    the author chose. An answer that names any other target, or one target twice, proposes nothing. —
    `assistant`, `document`, `ui`
36. **Conversations are not kept.** No message, answer or proposal is written to disk or to a log.
    — `ui`, `assistant`
37. **A new scene comes only when allowed, and always has a way on.** An answer adds a scene only when its
    request lists `places`, and then at most one, with one to three choices that each go to a listed
    place, and no text or label empty or blank. Any other answer that adds one proposes nothing. Studio
    allocates every id and key. — `assistant`, `document`, `ui`
38. **A new scene changes only picked variables, as their type allows.** Every effect in an answer names a
    variable its request lists. It adds or subtracts a safe integer of at least 1 for an `int`, and sets
    `true` or `false` for a `bool` or one of the declared values for an `enum`. A choice has at most three.
    An answer with any effect that breaks this proposes nothing. — `assistant`, `document`
39. **A new ending comes only when allowed, and never beside a new scene.** An answer adds an ending
    only when its request has `newEnding`, and then at most one, with an outcome of `win`, `loss` or
    `neutral`, no `next` and no `effects`, not even empty ones, and no text or label empty or blank. Any
    other answer that adds one proposes nothing. No request has both `newEnding` and `places`. Studio
    allocates every id and key. — `assistant`, `document`, `ui`
40. **A requirement comes only when allowed, on the one choice the author picked, over picked variables.**
    An answer adds a requirement only when its request has `requirement`, and then at most one, on that
    choice, which has no requirement yet. It has one to four needs on different listed variables and a
    reason that is not empty or blank. A need is `at least` or `at most` a safe integer for an `int`,
    `equal` to `true` or `false` for a `bool`, and `equal` or `not equal` to one of the declared values for an
    `enum`. No need is met by every value the variable declares, or by none. Any other answer that adds one
    proposes nothing. No request has `requirement` together with `places` or `newEnding`. Studio allocates the
    reason's key. — `assistant`, `document`, `ui`

## Public surface

Signatures only. Each block is one module's exported surface.

### `document`

```ts
type Revision = number;

type PatchOperation =
  | { readonly op: "add"; readonly path: string; readonly value: unknown }
  | { readonly op: "remove"; readonly path: string }
  | { readonly op: "replace"; readonly path: string; readonly value: unknown };

interface Edit {
  readonly label: string;
  readonly operations: readonly PatchOperation[];
}

interface OpenCampaign {
  readonly path: string | null;          // null until a new campaign is first saved
  readonly document: PortableCampaign;
  readonly revision: Revision;
  readonly savedRevision: Revision | null;
  readonly diskDigest: string | null;
  readonly dirty: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
}

function openCampaign(path: string, document: PortableCampaign, diskDigest: string): OpenCampaign;
function newStoryGraphCampaign(id: string, title: string): OpenCampaign;
function applyEdit(campaign: OpenCampaign, edit: Edit): Result<OpenCampaign, DocumentError>;
function undo(campaign: OpenCampaign): OpenCampaign;
function redo(campaign: OpenCampaign): OpenCampaign;
function markSaved(campaign: OpenCampaign, path: string, diskDigest: string): OpenCampaign;

function allocateKey(document: PortableCampaign, entityId: string, field: string): LocKey;
function setText(document: PortableCampaign, at: string, text: string): Edit;

type GraphKind = "story" | "event-chain";
interface GraphNode { readonly id: string; readonly label: string; readonly at: string }
interface GraphEdge { readonly from: string; readonly to: string; readonly label: string; readonly at: string }
interface GraphProjection {
  readonly kind: GraphKind;
  readonly graphId: string;
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
}
interface TableProjection {
  readonly tableId: string;
  readonly at: string;
  readonly rowIds: readonly string[];
}

function graphs(document: PortableCampaign): readonly GraphProjection[];
function tables(document: PortableCampaign): readonly TableProjection[];
function locate(document: PortableCampaign, enginePath: string): Location | null;
```

`at` and `Location.pointer` are JSON Pointers into the document.

How a story's ending counts for the player:

```ts
type EndingOutcome = "win" | "loss" | "neutral";

function endingOutcome(document: PortableCampaign, nodeId: string): EndingOutcome | null;
function setOutcome(document: PortableCampaign, nodeId: string, outcome: EndingOutcome): Edit;
```

- `endingOutcome` gives the outcome the engine uses: the one the ending declares, or `neutral` where it
  declares none. It is `null` for anything but an `ending` node of the document.
- `setOutcome` writes `outcome` on the `ending` node it is given, and changes nothing else. For any
  other node its edit has no operations.

What a story's choice requires of the player:

```ts
function choiceRequirement(document: PortableCampaign, nodeId: string, index: number): { readonly words: string | null } | null;
function removeRequirement(campaign: OpenCampaign, nodeId: string, index: number): Edit;
```

- `choiceRequirement` is `null` for a choice without `requirements`. `words` is a string for one comparison of
  a `var.<name>` field of a declared `bool`, `int` or `enum` variable with one value, and for an `all` of one
  or more of these. Each reads `<label> is <value>`, with the variable's name where it has no label, and one
  of `not`, `at least`, `at most`, `more than` and `less than` before the value where the operator is
  `not_equals`, `greater_or_equal`, `less_or_equal`, `greater_than` or `less_than`. They are joined by ` and `
  in document order. For any other requirement `words` is `null`.
- `removeRequirement` removes the choice's `requirements` and, where it has one, its `requirementFailKey`. It
  also removes `/strings/<key>` when Studio allocated that key and nothing else in the document uses it; any
  other string stays (invariant 7). For a choice without `requirements` its edit has no operations.

World-graph maps and their edits:

```ts
interface Cell { readonly x: number; readonly y: number }
type Rotation = 0 | 90 | 180 | 270;
type PlacementLayer = "building" | "scenery";

interface MapEdgeView {
  readonly from: Cell;
  readonly to: Cell;
  readonly edgeCost: number;
  readonly allowed: boolean;
  readonly at: string;
}
interface ZoneView {
  readonly id: string;
  readonly name: string;                  // the text of the zone's name key
  readonly cells: readonly Cell[];
  readonly serviceRadius: number;
  readonly maxOccupancy: number | null;
  readonly at: string;
}
interface PlacementView {
  readonly layer: PlacementLayer;
  readonly definitionId: string;
  readonly cell: Cell;
  readonly rotation: Rotation;
  readonly open: boolean | null;          // null for scenery
  readonly footprint: { readonly width: number; readonly height: number } | null; // null: no such definition
  readonly at: string;
}
interface MapProjection {
  readonly mapId: string;
  readonly scenarioId: string | null;     // null: a map no scenario uses
  readonly at: string;                    // the map
  readonly scenarioAt: string | null;
  readonly width: number;
  readonly height: number;
  readonly defaultTerrainId: string;
  readonly terrain: readonly (readonly string[])[]; // [y][x]: the cell's override, else the default
  readonly topology: "orthogonal_grid" | "explicit";
  readonly edges: readonly MapEdgeView[]; // empty for orthogonal_grid
  readonly zones: readonly ZoneView[];
  readonly spawnPoints: readonly Cell[];
  readonly exits: readonly Cell[];
  readonly placements: readonly PlacementView[]; // empty when scenarioId is null
  readonly sharedBy: readonly string[];   // every scenario whose mapId is this map, in document order
}

function maps(document: PortableCampaign): readonly MapProjection[];

function placeItem(document: PortableCampaign, scenarioId: string, layer: PlacementLayer,
  definitionId: string, cell: Cell, rotation: Rotation, open: boolean): Edit;
function moveItem(document: PortableCampaign, at: string, cell: Cell, rotation: Rotation): Edit;
function setItemOpen(document: PortableCampaign, at: string, open: boolean): Edit;
function removeItem(document: PortableCampaign, at: string): Edit;

function paintTerrain(document: PortableCampaign, mapId: string, cells: readonly Cell[], terrainId: string): Edit;
function toggleSpawn(document: PortableCampaign, mapId: string, cell: Cell): Edit;
function toggleExit(document: PortableCampaign, mapId: string, cell: Cell): Edit;

function addZone(document: PortableCampaign, mapId: string, zoneId: string, name: string, cells: readonly Cell[]): Edit;
function setZone(document: PortableCampaign, at: string, change: {
  readonly cells?: readonly Cell[];
  readonly serviceRadius?: number;
  readonly maxOccupancy?: number | null;
}): Edit;
function removeZone(campaign: OpenCampaign, at: string): Edit;

function addEdge(document: PortableCampaign, mapId: string, from: Cell, to: Cell, edgeCost: number, allowed: boolean): Edit;
function setEdge(document: PortableCampaign, at: string, change: {
  readonly edgeCost?: number;
  readonly allowed?: boolean;
}): Edit;
function removeEdge(document: PortableCampaign, at: string): Edit;
function setTopology(document: PortableCampaign, mapId: string, kind: "orthogonal_grid" | "explicit"): Edit;
```

`maps` returns one projection per scenario, in document order, then one per map no scenario
uses, in document order. It is empty for every kind but `world-graph`.

- `open` is written only for the building layer; `placeItem` ignores it for scenery.
- `paintTerrain` with the map's `defaultTerrainId` removes the cells' overrides; with any other
  id it replaces a cell's override in place or appends a new one.
- `toggleSpawn` and `toggleExit` remove the cell when it is listed and append it when it is not.
- `addZone` allocates `<campaign id>.<zone id>.name` and `.description` (invariant 7) and starts
  the zone with a service radius of 0 and no capacity limit. A zone's name and description change
  through `setText`. `removeZone` removes the keys Studio allocated, as `removeScene` does.
- `setTopology` to `explicit` writes an empty edge list; to `orthogonal_grid` it drops the
  edges. Either way it is one edit, so undo restores the edges exactly.
- None of these checks a placement, a terrain or an edge against the engine's rules (invariant
  11). A map, scenario or pointer that is not in the document gives an `Edit` whose application
  returns `path-not-found`.

The assistant's request and the edit its answer becomes:

```ts
// Exported from `src/document/assistant.ts`, not the contract, which holds types only.
const MAX_REQUEST_BYTES = 6000;
const MAX_VARIABLES = 4;                 // the most variables one request lists
type Adding = "scene" | "ending" | { readonly requirementOn: string }; // a choice id of the selected scene

interface AssistantScene {
  readonly id: string;
  readonly text: string;
  readonly choices: readonly { readonly id: string; readonly label: string; readonly goto: string }[];
}
interface AssistantVariable {
  readonly name: string;
  readonly label?: string;               // absent when the variable has none
  readonly type: "bool" | "int" | "enum";
  readonly values?: readonly string[];   // of an `enum`
  readonly min?: number;                 // of an `int`, where declared
  readonly max?: number;
}
interface AssistantContext {
  readonly campaignTitle: string;        // `catalog.title`
  readonly scene: AssistantScene;
  readonly targets: readonly string[];   // the chosen ones of `assistantTargets`, in its order
  readonly neighbours: readonly AssistantScene[];
  readonly places?: readonly string[];   // scene ids; absent unless the author allows a new scene
  readonly variables?: readonly AssistantVariable[]; // 1 to 4; only with `places` or `requirement`, and some picked
  readonly newEnding?: true;             // absent unless the author allows a new ending; never with `places`
  readonly requirement?: {               // absent unless the author allows one; never with the two above
    readonly choice: string;             // the id of the choice it would be on
    readonly effects?: readonly AssistantEffect[]; // what that choice adds to or takes from `variables`
  };
}
interface AssistantEffect {
  readonly variable: string;             // a name from `variables`
  readonly change: "add" | "subtract" | "set";
  readonly value: number | boolean | string;
}
interface AssistantNewScene {
  readonly label: string;                // of the new choice in the selected scene
  readonly effects?: readonly AssistantEffect[]; // of that choice, at most 3; absent when it has none
  readonly text: string;                 // of the new scene
  readonly next: readonly {              // 1 to 3
    readonly label: string;
    readonly effects?: readonly AssistantEffect[]; // as above
    readonly goto: string;               // from `places`
  }[];
}
interface AssistantNewEnding {
  readonly label: string;                // of the new choice in the selected scene
  readonly text: string;                 // of the ending
  readonly outcome: EndingOutcome;
}
interface AssistantNeed {
  readonly variable: string;             // a name from `variables`
  readonly is: "at least" | "at most" | "equal" | "not equal";
  readonly value: number | boolean | string;
}
interface AssistantRequirement {
  readonly choice: string;               // the one of the request's `requirement`
  readonly needs: readonly AssistantNeed[]; // 1 to 4, all of which must hold
  readonly reason: string;               // what the player reads while the choice is closed
}
interface AssistantReply {
  readonly reply: string;
  readonly changes: readonly { readonly target: string; readonly text: string }[];
  // At most one: a scene when the request has `places`, an ending when it has `newEnding`, a requirement when
  // it has `requirement`, else absent.
  readonly additions?: readonly (AssistantNewScene | AssistantNewEnding | AssistantRequirement)[];
}
interface AssistantTurn {
  readonly sceneId: string;
  readonly message: string;
  readonly answer: AssistantReply;
}
interface AssistantRequest {
  readonly context: AssistantContext;
  readonly turns: readonly AssistantTurn[]; // oldest first
  readonly message: string;
}
interface BuiltRequest {
  readonly request: AssistantRequest;
  readonly leftOut: { readonly sceneIds: readonly string[]; readonly turns: number };
}

function assistantTargets(document: PortableCampaign, sceneId: string): readonly string[];
function canAddScene(document: PortableCampaign, sceneId: string): boolean;
function choicesToClose(document: PortableCampaign, sceneId: string): readonly string[];
function additionKind(addition: AssistantNewScene | AssistantNewEnding | AssistantRequirement): "scene" | "ending" | "requirement";
function needWords(document: PortableCampaign, needs: readonly AssistantNeed[]): string;
function assistantVariables(document: PortableCampaign): readonly AssistantVariable[];
function assistantRequest(
  document: PortableCampaign,
  sceneId: string,
  chosen: readonly string[],
  turns: readonly AssistantTurn[],
  message: string,
  adding?: Adding,                       // what the author allows; nothing new when left out
  variables?: readonly string[],         // the names picked; none when left out
): Result<BuiltRequest, { readonly kind: "too-large" }>;

interface ProposedText { readonly target: string; readonly at: string; readonly before: string; readonly after: string }
interface ProposedScene extends AssistantNewScene { readonly sceneId: string; readonly choiceId: string }
interface ProposedEnding extends AssistantNewEnding { readonly sceneId: string; readonly choiceId: string }
interface ProposedRequirement extends AssistantRequirement {
  readonly sceneId: string;
  readonly label: string;                // the choice's label
  readonly effects?: readonly AssistantEffect[]; // what the choice adds to or takes from the variables of `needs`
  readonly noneAlwaysOpen: boolean;      // with it, each choice of the scene has `requirements` or `showWhen`
}
interface Proposal {
  readonly edit: Edit;
  readonly texts: readonly ProposedText[];
  readonly added: ProposedScene | ProposedEnding | ProposedRequirement | null;
}

function proposalOf(
  document: PortableCampaign,
  sceneId: string,
  changes: AssistantReply["changes"],
  addition?: AssistantNewScene | AssistantNewEnding | AssistantRequirement,
): Proposal | null;
```

- `assistantTargets` gives every target the author may choose in the scene: `scene.text`, then
  `choice.<choice id>.label` for each choice, in document order. A text whose key the document uses more
  than once is not one, nor is the label of a choice whose id another choice of the scene also has.
- `assistantRequest` lists as `targets` the names in `chosen` that `assistantTargets` gives, and ignores
  any other. None is allowed: the model can then only answer in words. The scene's text and labels are
  in the context whether chosen or not.
- `canAddScene` is true when the scene is a `choice` node of the document, for a new scene and a new
  ending alike. With `adding` `"scene"` and `canAddScene` true, `assistantRequest` gives `places`: the
  selected scene's id, which always goes in, then the id of each neighbour in the request whose node is
  a `choice` or an `ending`, in document order. Such a neighbour and its id are fitted together: both go
  in or neither does. Otherwise there is no `places` field.
- With `adding` `"ending"` and `canAddScene` true, the context has `newEnding: true` and neither `places` nor
  `variables`, whatever names are passed. Otherwise there is no `newEnding` field. Where `canAddScene` is
  false, the request is the one built without `adding`.
- `choicesToClose` gives the ids of the choices a requirement may go on, in document order: those of a
  `choice` node with neither `requirements` nor `requirementFailKey`, whose id no other choice of the scene
  has.
- With `adding` `{ requirementOn }`, where `choicesToClose` gives that id and at least one variable is listed,
  the context has `requirement` with that `choice`. Its `effects` are the choice's own `increment` and
  `decrement` effects on listed variables whose `by` is a safe integer of at least 1, as `add` and `subtract`
  in document order. It is absent where there are none. Otherwise there is neither `requirement` nor
  `variables`, and the request is the one built without `adding`.
- `needWords` gives the words `choiceRequirement` gives for the same needs once they are accepted. The view
  uses it for a proposal and for an earlier answer alike.
- `assistantVariables` gives each variable the document declares, in document order. An `enum` without
  values, and a declaration of any other type, is left out.
- When `adding` gives `places` or names a choice of `choicesToClose`, the request lists as `variables` the
  entries of `assistantVariables` whose names are in the `variables` argument, in that order: the first
  `MAX_VARIABLES` of them. Any other name is ignored. With none left, or in any other request, there is no
  `variables` field.
- `assistantRequest` always includes the title, the selected scene, its targets, the listed variables, the
  `requirement` and the message, and returns `too-large` when those alone pass `MAX_REQUEST_BYTES`. It then
  adds the turns whose `sceneId` is the selected scene, newest first, until one does not fit, so the turns
  sent are always the latest ones with none missing between them. Then it adds neighbours in document order,
  each if it fits.
- A neighbour is a scene of this document joined to the selected one by an edge of the story
  projection, in either direction. A scene of an included campaign is not one.
- `proposalOf` takes the document the request was built from, and the answer's changes and addition or
  those of them the author keeps. It drops a change whose text is the text already there, and returns
  `null` when no change is left and there is no addition. Its edit is the `setText` edits joined into
  one, then for an addition those that add the scene (`newSceneId`), its text, its choices in order and
  their labels, and the choice to it at the end of the selected scene's list. For an ending they are
  those that add it, with one new id as its node id and its `endingId`, its outcome, its text and the
  same choice. Each is made against the document as the ones before it leave it. A choice with effects
  gets an engine `effects` list in the same order: `{ op: "increment", var, by }` for `add`,
  `{ op: "decrement", var, by }` for `subtract` and `{ op: "set", var, value }` for `set`. One without
  gets no such field. To leave an effect out, the caller passes the addition without it. The edit is
  labelled `Apply the assistant's changes to <scene id>`.
- For a requirement the edit adds to the choice named, after the texts, `requirements` and a
  `requirementFailKey` that `allocateKey` gives, with the reason as its string. Each need becomes `{ field:
  "var.<variable>", operator, value }` with the operator `greater_or_equal` for `at least`, `less_or_equal`
  for `at most`, `equals` for `equal` and `not_equals` for `not equal`. One need is the requirement itself;
  more are an `all` of them in the order given. The `effects` of `added` follow the rule of the request's, for
  the variables of `needs`.
- It returns `null` when the addition breaks invariant 37 or 39, the selected scene is not a `choice` node,
  a `goto` names no scene of the document, or an effect breaks invariant 38 for the variables the document
  declares. It also does when the requirement breaks invariant 40 for those variables, or is on a choice that
  `choicesToClose` does not give.

### Shared result and finding types

```ts
type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

type FindingStage = "parse" | "schema" | "include" | "engine" | "reachability" | "internal";

interface Location {
  readonly pointer: string;             // JSON Pointer into the document
  readonly graphId?: string;
  readonly nodeId?: string;
  readonly tableId?: string;
  readonly rowId?: string;
}

interface Finding {
  readonly stage: FindingStage;
  readonly severity: "error" | "warning";
  readonly code: string | null;          // the engine's ReasonCode, the schema keyword, or null
  readonly message: string;
  readonly location: Location | null;
}

interface CheckResult {
  readonly revision: Revision;
  readonly findings: readonly Finding[];
  readonly reachability: CampaignCheckReport | null;
}
```

### `files`

```ts
interface LoadedFile {
  readonly path: string;
  readonly document: unknown;            // parsed JSON, not yet schema-checked
  readonly digest: string | null;        // null when the parsed value is not a campaign
}

function openCampaignFile(path: string): Promise<Result<LoadedFile, FileError>>;
function saveCampaignFile(
  path: string,
  document: PortableCampaign,
  expectedDigest: string | null,
): Promise<Result<{ readonly digest: string }, FileError>>;
function readDigest(path: string): Promise<Result<string, FileError>>;

type IncludeResolution =
  | { readonly found: true; readonly ref: CampaignRef; readonly path: string; readonly document: unknown }
  | { readonly found: false; readonly ref: CampaignRef; readonly reason: "missing" | "ambiguous" | FileError };

function findIncludedCampaigns(
  campaignPath: string,
  refs: readonly CampaignRef[],
): Promise<readonly IncludeResolution[]>;
function watchCampaignFile(path: string, onChange: () => void): { dispose(): void };

function readLayout(campaignPath: string): Promise<Result<Layout, FileError>>;
function writeLayout(campaignPath: string, layout: Layout): Promise<Result<void, FileError>>;

function writeRecovery(key: string, campaignPath: string | null, document: PortableCampaign): Promise<Result<void, FileError>>;
function listRecovery(): Promise<readonly RecoveryEntry[]>;
function deleteRecovery(key: string): Promise<void>;

function writeReport(path: string, report: BalanceReport): Promise<Result<void, FileError>>;

function readSettings(): Promise<Settings>;
function writeSettings(settings: Settings): Promise<Result<void, FileError>>;
```

### `engine-host`

Runs in its own process; `shell` calls it through a typed request channel.

```ts
interface EngineHost {
  check(windowId: string, revision: Revision, document: unknown, included: readonly IncludeResolution[]):
    Promise<CheckResult>;
  startPlaytest(
    windowId: string,
    revision: Revision,
    document: PortableCampaign,
    included: readonly PortableCampaign[],
    seed?: string,
  ): Promise<Result<PlaytestView, PlaytestError>>;
  playtestAct(windowId: string, actionId: string, params?: ActionParams):
    Promise<Result<PlaytestView, PlaytestError>>;
  playtestReport(windowId: string, report: ResultReport):
    Promise<Result<PlaytestView, PlaytestError>>;
  stopPlaytest(windowId: string): Promise<void>;
  playtestScript(windowId: string): Promise<Result<Script, PlaytestError>>;
  readonly engineVersion: string;
  readonly schemaEngineVersion: string;
}

interface PlaytestView {
  readonly revision: Revision;
  readonly seed: string;
  readonly scene: Scene;
  readonly text: string;                 // the TextClient's rendering
  readonly last: SessionActionResult | null;
  readonly pending: PendingResult | null; // the result the game waits on, from `pendingResult`
}
```

`playtestReport` passes `report` to the playtest's `SessionLayer.reportResult`: in a playtest the
author stands in for the host that would run an encounter. `TextClient` has no call for a report,
so after one `text` is its rendering of the scene (`getScene`); after an action it is its
rendering of the action's result (`submitAction`).

A world-graph playtest advances with `playtestAct("advance_ticks", { ticks: 1 })`. No bridge or
host member is added for it.

`check` takes `unknown` because it is also the schema check that decides whether a file opens.
`included` is empty for every campaign without `includes`; `shell` fills it from
`findIncludedCampaigns`, and `engine-host` turns each `found: false` entry into an `include`
finding.

### `experiment`

Runs in its own process, one per batch; `shell` starts it and may kill it at any time. The types
below are shared: `engine-host`, `files`, `bridge` and `ui` import them, type only, and
`experiment` imports `Edit` the same way. No module dependency follows from a type import.

```ts
type ScriptStep =
  | { readonly kind: "action"; readonly actionId: string; readonly params?: ActionParams }
  | { readonly kind: "result"; readonly report: ResultReport };
interface Script { readonly steps: readonly ScriptStep[] }

type Policy =
  | { readonly kind: "seeded-random" }
  | { readonly kind: "script"; readonly script: Script };

type Target =
  | { readonly metricId: string; readonly min?: number; readonly max?: number }
  | { readonly metricId: "ending"; readonly equals: string };

interface ExperimentSetup {
  readonly policy: Policy;
  readonly seeds: readonly string[];     // 1 to 1000, unique
  readonly stepLimit: number;            // 1 to 10000
  readonly targets: readonly Target[];
  readonly hostResults: Readonly<Record<string /* resultId */, ActionParams>>;
}

interface Candidate {
  readonly edit: Edit;                   // one `replace`, a number by a number
  readonly before: number;
  readonly after: number;
}

interface BatchRequest {
  readonly batchId: string;
  readonly baseRevision: Revision;
  readonly base: PortableCampaign;
  readonly candidate: { readonly change: Candidate; readonly document: PortableCampaign } | null;
  readonly included: readonly PortableCampaign[];
  readonly setup: ExperimentSetup;
}

type Arm = "base" | "candidate";
type RunStatus = "completed" | "cut-off" | "stuck" | "diverged" | "blocked" | "failed";

interface RunRecord {
  readonly arm: Arm;
  readonly seed: string;
  readonly status: RunStatus;
  readonly reason: string | null;        // why, for every status but `completed`
  readonly steps: readonly ScriptStep[]; // what was submitted and accepted
  readonly refusals: readonly { readonly step: number; readonly actionId: string; readonly code: string }[];
  readonly ending: string | null;
  readonly metrics: Readonly<Record<string /* metricId */, number>>; // absent: unavailable
}

interface MetricInfo { readonly id: string; readonly label: string; readonly unit: string | null }

type BatchEvent =
  | { readonly kind: "started"; readonly batchId: string; readonly engineVersion: string; readonly baseDigest: string;
      readonly metrics: readonly MetricInfo[]; readonly notExercised: readonly string[] }
  | { readonly kind: "run"; readonly batchId: string; readonly record: RunRecord }
  | { readonly kind: "finished"; readonly batchId: string }
  | { readonly kind: "cancelled"; readonly batchId: string }
  | { readonly kind: "failed"; readonly batchId: string; readonly error: BalanceError };

function runBatch(request: BatchRequest, emit: (event: BatchEvent) => void, skip?: number): Promise<void>;
```

`skip` is the number of runs already recorded, for the process that takes over after a timeout.
Runs are emitted seed by seed, base before candidate. `experiment` never emits `cancelled`;
`shell` does, after killing the process. Each of its messages within a run resets the 30-second
time budget that `shell` watches.

### `assistant`

Runs in the main process. It imports the request types from `document`, type only.

```ts
interface AssistantSettings {
  readonly address: string;              // the server's base address, "http://127.0.0.1:11434/v1" by default
  readonly model: string | null;         // null until the author has chosen one
}

function checkAddress(address: string): Result<string, AssistantError>;
function listModels(address: string, signal: AbortSignal): Promise<Result<readonly string[], AssistantError>>;
function ask(settings: AssistantSettings, request: AssistantRequest, signal: AbortSignal):
  Promise<Result<AssistantReply, AssistantError>>;
```

- `listModels` reads `GET <address>/models` and leaves out the models invariant 34 refuses.
- `ask` sends one `POST <address>/chat/completions` with `stream: true`, a limit of 1,024 answer
  tokens and a `json_schema` response format built from the request: `reply`, a string, and
  `changes`, whose `target` is one of the request's `targets`. When the request has `places`, the format
  also requires `additions`, a list of at most one, whose every `goto` is one of them, and the fixed
  instructions say what it is for. When it has none, the instructions and the format are those without it.
  `ask` checks the finished answer against the same rules itself, because not every server enforces the
  format. An answer that leaves `additions` out, or gives an empty list, adds nothing.
- When the request has `places` and `variables`, the format also requires `effects`, a list of at most three,
  on the addition and on each of its choices, with one form for each listed variable. The format does not hold
  an amount to the variable's `min` and `max`. The instructions then say what effects are for, that each
  belongs on the choice whose words make it happen, and to give each effect once, never again on a later
  choice. When the request has `places` alone, the instructions and the format are those without them. An
  answer that leaves `effects` out, or gives an empty list, changes nothing, whether or not the request has
  `variables`; either way the reply has no `effects` field there.
- When the request has `newEnding`, the format requires `additions`, a list of at most one with a
  `label`, a `text` and an `outcome` that is one of the three. The instructions say to add an ending
  only when asked, that the story stops there and it has no choices, and what each outcome means: `win`
  when the player reaches what the story is about, `loss` when the player fails or dies, `neutral` for
  neither. A request without `newEnding` gets the instructions and the format the bullets above give it,
  unchanged.
- When the request has `requirement`, the format requires `additions`, a list of at most one with the
  `choice`, one `needs` entry at least and at most as many as there are `variables`, with a form for each
  variable, and a `reason`. The instructions say to add one only when the author says what the player must
  have, be or have done before that choice, that all needs hold together, and that a need says when the choice
  is open, not when it is closed. They say that a price needs at least what the choice subtracts. They say
  that the reason tells the player what they still need and is written again whenever the needs change. They
  give no example of a reason. The effect instructions are not sent. A request without `requirement` gets the
  instructions and the format the bullets above give it, unchanged.
- An addition with `needs` is a requirement, one with an `outcome` an ending and any other a scene, for `ask`,
  `proposalOf` and the view (`additionKind`) alike. One with both an `outcome` and a `next` or `effects` is
  `not-in-form`, and so is one with `needs` and any field but `choice`, `needs` and `reason`.
- The `turns` are sent as they are, so an earlier answer that added a scene, an ending or a requirement is
  sent with it whole, whatever this request allows.
- `ask` sends the campaign's text as data under fixed instructions. Text in a campaign that reads
  like an instruction can at most change the words of an answer (invariant 35).
- Aborting the signal closes the connection and gives `cancelled`. Five minutes with nothing
  received gives `timeout`. Nothing is sent a second time.

### `bridge`: `StudioApi`

The only object a window can call. Every method returns a `Result`; none throws across the
bridge.

```ts
interface StudioApi {
  openDialog(): Promise<Result<OpenedCampaign | null, StudioError>>;
  openPath(path: string): Promise<Result<OpenedCampaign, StudioError>>;
  save(document: PortableCampaign, revision: Revision, overwrite: boolean): Promise<Result<SavedCampaign, StudioError>>;
  saveAs(document: PortableCampaign, revision: Revision): Promise<Result<SavedCampaign | null, StudioError>>;
  reloadFromDisk(): Promise<Result<OpenedCampaign, StudioError>>;
  check(document: PortableCampaign, revision: Revision): Promise<Result<CheckResult, StudioError>>;
  startPlaytest(document: PortableCampaign, revision: Revision, seed?: string): Promise<Result<PlaytestView, StudioError>>;
  playtestAct(actionId: string, params?: ActionParams): Promise<Result<PlaytestView, StudioError>>;
  playtestReport(report: ResultReport): Promise<Result<PlaytestView, StudioError>>;
  stopPlaytest(): Promise<void>;
  writeLayout(layout: Layout): Promise<Result<void, StudioError>>;
  writeRecovery(document: PortableCampaign, campaignPath: string | null): Promise<Result<void, StudioError>>;
  nextRecovery(answer?: RecoveryAnswer): Promise<Result<RecoveryEntry | null, StudioError>>; // null: none left to offer
  onExternalChange(listener: (dirtyOnDisk: true) => void): () => void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  onOpenPath(listener: (path: string) => void): () => void; // File > Open Recent, or a launch that named a file
  restartChecks(): Promise<void>;        // starts the engine host again after it stopped
  playtestScript(): Promise<Result<Script, StudioError>>;
  startBatch(request: BatchRequest): Promise<Result<void, StudioError>>;
  cancelBatch(batchId: string): Promise<void>;
  onBatchEvent(listener: (event: BatchEvent) => void): () => void;
  exportReport(report: BalanceReport): Promise<Result<{ readonly path: string } | null, StudioError>>; // null: dialog cancelled
  assistantSettings(): Promise<Result<AssistantSettings, StudioError>>;
  saveAssistantSettings(settings: AssistantSettings): Promise<Result<void, StudioError>>;
  assistantModels(address: string): Promise<Result<readonly string[], StudioError>>;
  askAssistant(request: AssistantRequest): Promise<Result<AssistantReply, StudioError>>;
  cancelAssistant(): Promise<void>;      // the pending askAssistant answers `cancelled`
}

interface RecoveryAnswer {
  readonly key: string;
  readonly restore: boolean;
}

interface OpenedCampaign {
  readonly path: string;
  readonly document: PortableCampaign;
  readonly digest: string;
  readonly layout: Layout | null;
  readonly recovery: RecoveryEntry | null;
  readonly findings: CheckResult;
}

interface SavedCampaign { readonly path: string; readonly digest: string; readonly revision: Revision }

type MenuCommand =
  | "new-story-graph" | "open" | "save" | "save-as" | "undo" | "redo"
  | "start-playtest" | "stop-playtest" | "close";
```

A proposal is checked with `check`, given the copy and its `baseRevision`. The window keeps that answer
with the proposal; it never becomes the campaign's own findings.

### `shell`

`shell` exports nothing for other modules. Its behaviour is bound by invariants 12 and 14 and
by the control flow in the design. It holds at most one `ask` per window, with the saved settings,
and aborts it when the window closes or opens another campaign.

## Persisted schemas

### Campaign file — `<name>.campaign.json`

The engine's `PortableCampaign`, format version 2, exactly as ServiceContract's
`schemas/content-contract/v2/campaign.json` defines it, pinned to the ServiceContract commit
that each Studio release vendors. Studio writes it as UTF-8 JSON with two-space indentation, keys
in the order they were read (new keys appended), and a closing newline. Studio owns no part of
this schema.

### Layout sidecar — `<name>.studio.json`

```ts
interface Layout {
  readonly studioLayout: 1;                       // this file's own format version
  readonly campaignId: string;
  readonly graphs: Readonly<Record<string /* graphId */, Readonly<Record<string /* nodeId */,
    { readonly x: number; readonly y: number }>>>>;
}
```

Unknown `studioLayout` versions, a different `campaignId`, or entries for nodes that no longer
exist are ignored, never errors. Positions are in canvas units, not pixels.

### Recovery copy — user-data `recovery/<key>.json`

```ts
interface RecoveryEntry {
  readonly studioRecovery: 1;
  readonly key: string;                   // stable per window: hash of the path, or a random id for unsaved campaigns
  readonly campaignPath: string | null;
  readonly writtenAt: string;             // ISO 8601, UTC
  readonly document: PortableCampaign;
}
```

### Settings — user-data `settings.json`

```ts
interface Settings {
  readonly studioSettings: 1;
  readonly recentFiles: readonly string[];  // most recent first, at most 10
  readonly windowBounds?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly assistant?: AssistantSettings;
}
```

A missing or unreadable settings file gives the defaults: no recent files, default bounds, and the
assistant's default address with no model. An `assistant` field of another shape is ignored and the
rest of the file is kept.

### Balance report — `<name>.balance.json`, written only on export

```ts
interface BalanceReport {
  readonly studioBalanceReport: 1;
  readonly engineVersion: string;
  readonly baseDigest: string;           // digestPortableCampaign of `request.base`
  readonly exportedAt: string;           // ISO 8601, UTC
  readonly outcome: "finished" | "cancelled" | "failed";
  readonly request: BatchRequest;
  readonly metrics: readonly MetricInfo[];
  readonly notExercised: readonly string[];
  readonly records: readonly RunRecord[];
}
```

Studio writes it and never reads it. A batch still running cannot be exported.

## Error semantics

Errors are values. Each module returns a `Result` whose error is one of the tagged unions below;
nothing throws across a module boundary. An exception inside `engine-host` becomes an `internal`
`Finding` or `PlaytestError`, never a thrown error.

### `document` — `DocumentError`

```ts
type DocumentError =
  | { readonly kind: "path-not-found"; readonly path: string }
  | { readonly kind: "type-mismatch"; readonly path: string; readonly expected: string };
```

| Error | Raised when | Retryable | Caller does |
|---|---|---|---|
| `path-not-found` | An operation's pointer does not exist, or its parent does not for `add` | No | Treat it as a defect in the view that built the edit: drop the edit, keep the document, report it |
| `type-mismatch` | An operation would put a value where the document holds a different JSON type | No | The same |

`applyEdit` is all-or-nothing: on any error, nothing of the edit is applied and `revision` does
not change.

### `files` — `FileError`

```ts
type FileError =
  | { readonly kind: "not-found"; readonly path: string }
  | { readonly kind: "access-denied"; readonly path: string }
  | { readonly kind: "busy"; readonly path: string }
  | { readonly kind: "not-json"; readonly path: string; readonly line: number; readonly column: number; readonly message: string }
  | { readonly kind: "changed-on-disk"; readonly path: string; readonly diskDigest: string }
  | { readonly kind: "no-space"; readonly path: string }
  | { readonly kind: "io"; readonly path: string; readonly code: string };
```

| Error | Raised when | Retryable | Caller does |
|---|---|---|---|
| `not-found` | The file or its folder does not exist | No | Open: tell the author and drop it from recent files. Save: offer Save As |
| `access-denied` | The OS refuses read or write | No | Tell the author; on save, offer Save As |
| `busy` | Another program holds the file locked (Windows) | Yes, by the author | Tell the author; keep the window dirty |
| `not-json` | The content does not parse | No | Show it as a `parse` finding; do not open for editing |
| `changed-on-disk` | `expectedDigest` was given and the file's digest differs | Yes, after a choice | Ask: overwrite (save again with `expectedDigest` null) or reload |
| `no-space` | The disk is full | Yes, by the author | Tell the author; keep the window dirty and the recovery copy |
| `io` | Any other OS error, with its code | No | Show the code and path |

Layout and recovery errors are logged and shown as a warning; they never block opening or
saving the campaign.

### `engine-host` — findings and `PlaytestError`

`check` never fails: every problem is a `Finding`.

| Finding stage | Produced when | Severity | Author does |
|---|---|---|---|
| `schema` | The schema validator rejects the document | error | Fix it; the file does not open for editing |
| `include` | An included campaign is missing, matched by more than one file, unreadable, or fails the schema | error | Add or fix the included campaign's file in the same folder |
| `engine` | `buildValidatedContentRegistry` returns errors or warnings | as the engine says | Fix the content at the location shown |
| `reachability` | An ending is unreachable or a choice requirement can never hold | error; `unknown` verdicts when `bounded` are warnings | Fix the graph, or accept an unknown |
| `internal` | `fromPortable` or an engine function throws | error | Report it; the exception message is in `message` |

```ts
type PlaytestError =
  | { readonly kind: "not-valid"; readonly findings: readonly Finding[] }
  | { readonly kind: "no-playtest" }
  | { readonly kind: "action-refused"; readonly result: SessionActionResult }
  | { readonly kind: "engine-failed"; readonly message: string }
  | { readonly kind: "host-unavailable" };
```

| Error | Raised when | Retryable | Caller does |
|---|---|---|---|
| `not-valid` | `createPlaytest` returns `ok: false` | No | Show its findings |
| `no-playtest` | `playtestAct` or `playtestReport` without a running playtest for that window | No | Start one |
| `action-refused` | `submitAction` or `reportResult` returns `ok: false` | No | Show the reasons; the playtest continues |
| `engine-failed` | The engine throws during a playtest | No | End the playtest; show the message |
| `host-unavailable` | The `engine-host` process is down | Yes, once automatically, then by the author | Show "checks are not running" with a retry |

### `experiment` — `BalanceError`

A problem inside one run is that run's `status` and `reason`, not an error.

```ts
type BalanceError =
  | { readonly kind: "not-valid"; readonly findings: readonly Finding[] }
  | { readonly kind: "bad-setup"; readonly field: string }
  | { readonly kind: "busy" }
  | { readonly kind: "engine-failed"; readonly message: string }
  | { readonly kind: "process-lost" };
```

| Error | Raised when | Retryable | Caller does |
|---|---|---|---|
| `not-valid` | The base or candidate has findings with errors | No | Show them; no batch starts |
| `bad-setup` | A setup value is outside its limits, or the candidate is not one number replacing one number | No | Point at the field |
| `busy` | The window already has a running batch | Yes, after it ends | Offer to cancel it |
| `engine-failed` | Building the campaign for a batch throws | No | Show the message |
| `process-lost` | The batch's process exits without finishing | Yes, by the author | Keep the records received; offer to start again |

### `assistant` — `AssistantError`

```ts
type AssistantError =
  | { readonly kind: "not-local"; readonly what: "address" | "model" }
  | { readonly kind: "unreachable"; readonly address: string }
  | { readonly kind: "no-model"; readonly model: string | null }
  | { readonly kind: "too-large" }
  | { readonly kind: "busy" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "timeout" }
  | { readonly kind: "bad-answer"; readonly reason: "cut-short" | "not-in-form" | "unknown-target" }
  | { readonly kind: "server"; readonly status: number; readonly message: string };
```

| Error | Raised when | Retryable | Caller does |
|---|---|---|---|
| `not-local` | The address or the model is one invariant 34 refuses | No | Say which, and open the assistant's settings |
| `unreachable` | The connection is refused, or breaks before the answer ends | Yes, by the author | Say that no server answers at the address |
| `no-model` | No model is chosen, or the server answers 404 for it | No | Open the settings with the models listed |
| `too-large` | The request is over `MAX_REQUEST_BYTES` | No | Say that the scene is too long for the assistant or, with variables picked, that these together are, and to pick fewer |
| `busy` | The window already has a question open | Yes, after it ends | Offer to cancel it |
| `cancelled` | The author cancelled, or the window moved on | Yes | Put the message back in the box |
| `timeout` | Five minutes passed with nothing received | Yes, by the author | Say that the model stopped answering |
| `bad-answer` | The answer hit the token limit (`cut-short`), is not the required JSON or adds a scene, an effect, an ending or a requirement in a form invariants 37 to 40 refuse, one of the three where only another is allowed included (`not-in-form`), names a target, place, choice or variable the request does not list, names a target twice, or adds anything when the request has none of `places`, `newEnding` and `requirement` (`unknown-target`) | Yes, by the author | Say that the answer could not be used; offer to ask again |
| `server` | The server answers any other error status, a redirect included | As the author judges | Show its message |

### `bridge` — `StudioError`

```ts
type StudioError =
  | { readonly kind: "file"; readonly error: FileError }
  | { readonly kind: "playtest"; readonly error: PlaytestError }
  | { readonly kind: "balance"; readonly error: BalanceError }
  | { readonly kind: "assistant"; readonly error: AssistantError }
  | { readonly kind: "not-a-campaign"; readonly findings: readonly Finding[] }
  | { readonly kind: "already-open"; readonly path: string };
```

| Error | Raised when | Retryable | Caller does |
|---|---|---|---|
| `file` | A `files` call failed | As the wrapped error | As the wrapped error |
| `playtest` | An `engine-host` playtest call failed | As the wrapped error | As the wrapped error |
| `balance` | Starting a batch failed | As the wrapped error | As the wrapped error |
| `assistant` | An `assistant` call failed | As the wrapped error | As the wrapped error |
| `not-a-campaign` | Opening a file whose parse or schema stage has errors | No | Show the findings in a read-only list |
| `already-open` | Opening a path that another window holds | No | Nothing; `shell` has focused that window |

## Unresolved

The design does not yet determine these signatures:

1. **How `locate` maps an engine path.** `ValidationError.path` is an engine-internal path, not a
   JSON Pointer into the portable document. Its grammar has to be read from the engine and pinned
   by tests; a path that cannot be mapped gives a finding with `location: null`.
2. **Simulation table descriptors.** `TableProjection` names a table by pointer; the form's
   column types, enums and references come from the vendored schema. The shape of the
   descriptor that the form generator reads is decided in `/plan`.
3. **The AI assistant beyond a story scene and one addition.** The surface above covers text changes to
   one story scene and, with it, one new scene with its effects, one new ending or one requirement. What a
   request and an answer hold for other changes to a story's shape, for simulations and for worlds is
   designed after S31 has been tried, and may extend `AssistantContext`,
   `AssistantReply` and `proposalOf`.
4. **Kind adapters.** How each adapter derives parameter values from a kind's projection, the
   metric ids, and which view field each reads are pinned by test for each kind against engine 0.19.2
   (S17, S18, S19).

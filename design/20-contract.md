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

### `shell`

`shell` exports nothing for other modules. Its behaviour is bound by invariants 12 and 14 and
by the control flow in the design.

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
}
```

A missing or unreadable settings file gives the defaults: no recent files and default bounds.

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

### `bridge` — `StudioError`

```ts
type StudioError =
  | { readonly kind: "file"; readonly error: FileError }
  | { readonly kind: "playtest"; readonly error: PlaytestError }
  | { readonly kind: "balance"; readonly error: BalanceError }
  | { readonly kind: "not-a-campaign"; readonly findings: readonly Finding[] }
  | { readonly kind: "already-open"; readonly path: string };
```

| Error | Raised when | Retryable | Caller does |
|---|---|---|---|
| `file` | A `files` call failed | As the wrapped error | As the wrapped error |
| `playtest` | An `engine-host` playtest call failed | As the wrapped error | As the wrapped error |
| `balance` | Starting a batch failed | As the wrapped error | As the wrapped error |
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
3. **The AI assistant.** A later tool. Its surface is not designed here; the contract commits it
   only to `Edit` and `EngineHost`.
4. **Kind adapters.** How each adapter derives parameter values from a kind's projection, the
   metric ids, and which view field each reads are not verified against engine 0.19.0. The first
   balancing slice of each kind pins them by test.

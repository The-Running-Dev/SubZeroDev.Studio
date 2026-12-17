// The contract's shared types (design/20-contract.md). Engine types are imported, never redeclared.
// Only the pieces a landed slice uses are declared here; later slices add theirs.
import type { CampaignCheckReport } from "@the-running-dev/game-engine/authoring";
import type {
  ActionParams,
  CampaignRef,
  LocKey,
  PendingResult,
  PortableCampaign,
  ResultReport,
  Scene,
  SessionActionResult,
} from "@the-running-dev/game-engine";

export type { ActionParams, CampaignCheckReport, CampaignRef, LocKey, PendingResult, PortableCampaign, ResultReport, Scene, SessionActionResult };

export type Revision = number;

export type PatchOperation =
  | { readonly op: "add"; readonly path: string; readonly value: unknown }
  | { readonly op: "remove"; readonly path: string }
  | { readonly op: "replace"; readonly path: string; readonly value: unknown };

export interface Edit {
  readonly label: string;
  readonly operations: readonly PatchOperation[];
}

export interface OpenCampaign {
  /** Null until a new campaign is first saved. */
  readonly path: string | null;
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

export type DocumentError =
  | { readonly kind: "path-not-found"; readonly path: string }
  | { readonly kind: "type-mismatch"; readonly path: string; readonly expected: string };

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export type FindingStage = "parse" | "schema" | "include" | "engine" | "reachability" | "internal";

export interface Location {
  readonly pointer: string;
  readonly graphId?: string;
  readonly nodeId?: string;
  readonly tableId?: string;
  readonly rowId?: string;
}

export interface Finding {
  readonly stage: FindingStage;
  readonly severity: "error" | "warning";
  readonly code: string | null;
  readonly message: string;
  readonly location: Location | null;
}

export interface CheckResult {
  readonly revision: Revision;
  readonly findings: readonly Finding[];
  readonly reachability: CampaignCheckReport | null;
}

export interface LoadedFile {
  readonly path: string;
  readonly document: unknown;
  readonly digest: string | null;
}

export type IncludeResolution =
  | { readonly found: true; readonly ref: CampaignRef; readonly path: string; readonly document: unknown }
  | { readonly found: false; readonly ref: CampaignRef; readonly reason: "missing" | "ambiguous" | FileError };

export type FileError =
  | { readonly kind: "not-found"; readonly path: string }
  | { readonly kind: "access-denied"; readonly path: string }
  | { readonly kind: "busy"; readonly path: string }
  | { readonly kind: "not-json"; readonly path: string; readonly line: number; readonly column: number; readonly message: string }
  | { readonly kind: "changed-on-disk"; readonly path: string; readonly diskDigest: string }
  | { readonly kind: "no-space"; readonly path: string }
  | { readonly kind: "io"; readonly path: string; readonly code: string };

/** User-data `settings.json`. */
export interface Settings {
  readonly studioSettings: 1;
  /** Most recent first, at most 10. */
  readonly recentFiles: readonly string[];
  readonly windowBounds?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** The assistant's model server and model. Absent until the author chooses one. */
  readonly assistant?: AssistantSettings;
}

export interface Layout {
  readonly studioLayout: 1;
  readonly campaignId: string;
  readonly graphs: Readonly<Record<string, Readonly<Record<string, { readonly x: number; readonly y: number }>>>>;
}

export type GraphKind = "story" | "event-chain";
export interface GraphNode { readonly id: string; readonly label: string; readonly at: string }
export interface GraphEdge { readonly from: string; readonly to: string; readonly label: string; readonly at: string }
export interface GraphProjection {
  readonly kind: GraphKind;
  readonly graphId: string;
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
}

/** One simulation definition table. `rowIds[i]` is the id of the row at `${at}/${i}`, or "" when that row has no string id. */
export interface TableProjection {
  readonly tableId: string;
  readonly at: string;
  readonly rowIds: readonly string[];
}

export interface Cell { readonly x: number; readonly y: number }
export type Rotation = 0 | 90 | 180 | 270;
export type PlacementLayer = "building" | "scenery";
export interface MapEdgeView { readonly from: Cell; readonly to: Cell; readonly edgeCost: number; readonly allowed: boolean; readonly at: string }
export interface ZoneView {
  readonly id: string;
  /** The text of the zone's name key. */
  readonly name: string;
  readonly cells: readonly Cell[];
  readonly serviceRadius: number;
  readonly maxOccupancy: number | null;
  readonly at: string;
}
export interface PlacementView {
  readonly layer: PlacementLayer;
  readonly definitionId: string;
  readonly cell: Cell;
  readonly rotation: Rotation;
  /** Null for scenery, which has no open state. */
  readonly open: boolean | null;
  /** Null when no definition of this layer has `definitionId`. */
  readonly footprint: { readonly width: number; readonly height: number } | null;
  readonly at: string;
}
export interface MapProjection {
  readonly mapId: string;
  readonly scenarioId: string | null;
  /** The map. */
  readonly at: string;
  readonly scenarioAt: string | null;
  readonly width: number;
  readonly height: number;
  readonly defaultTerrainId: string;
  /** Indexed `[y][x]`. */
  readonly terrain: readonly (readonly string[])[];
  readonly topology: "orthogonal_grid" | "explicit";
  /** Empty for an orthogonal grid. */
  readonly edges: readonly MapEdgeView[];
  readonly zones: readonly ZoneView[];
  readonly spawnPoints: readonly Cell[];
  readonly exits: readonly Cell[];
  /** Empty when `scenarioId` is null. */
  readonly placements: readonly PlacementView[];
  /** Every scenario whose `mapId` is this map, in document order. */
  readonly sharedBy: readonly string[];
}

export interface RecoveryEntry {
  readonly studioRecovery: 1;
  readonly key: string;
  readonly campaignPath: string | null;
  readonly writtenAt: string;
  readonly document: PortableCampaign;
}

/** The window's answer to the recovery copy it was offered. */
export interface RecoveryAnswer {
  readonly key: string;
  readonly restore: boolean;
}

export interface OpenedCampaign {
  readonly path: string;
  readonly document: PortableCampaign;
  readonly digest: string;
  readonly layout: Layout | null;
  readonly recovery: RecoveryEntry | null;
  readonly findings: CheckResult;
}

export interface SavedCampaign {
  readonly path: string;
  readonly digest: string;
  readonly revision: Revision;
}

export interface PlaytestView {
  readonly revision: Revision;
  readonly seed: string;
  readonly scene: Scene;
  /** The TextClient's rendering: of the action's result after an action, of the scene otherwise. */
  readonly text: string;
  readonly last: SessionActionResult | null;
  /** The result the game waits on, from `pendingResult`. */
  readonly pending: PendingResult | null;
}

export type PlaytestError =
  | { readonly kind: "not-valid"; readonly findings: readonly Finding[] }
  | { readonly kind: "no-playtest" }
  | { readonly kind: "action-refused"; readonly result: SessionActionResult }
  | { readonly kind: "engine-failed"; readonly message: string }
  | { readonly kind: "host-unavailable" };

/** One move a run made: an action the engine accepted, or a host result that was reported. */
export type ScriptStep =
  | { readonly kind: "action"; readonly actionId: string; readonly params?: ActionParams }
  | { readonly kind: "result"; readonly report: ResultReport };

export interface Script {
  readonly steps: readonly ScriptStep[];
}

export type Policy = { readonly kind: "seeded-random" } | { readonly kind: "script"; readonly script: Script };

export type Target =
  | { readonly metricId: string; readonly min?: number; readonly max?: number }
  | { readonly metricId: "ending"; readonly equals: string };

export interface ExperimentSetup {
  readonly policy: Policy;
  /** 1 to 1000, unique. */
  readonly seeds: readonly string[];
  /** 1 to 10000. */
  readonly stepLimit: number;
  readonly targets: readonly Target[];
  /** By result id. */
  readonly hostResults: Readonly<Record<string, ActionParams>>;
}

export interface Candidate {
  /** One `replace`, a number by a number. */
  readonly edit: Edit;
  readonly before: number;
  readonly after: number;
}

export interface BatchRequest {
  readonly batchId: string;
  readonly baseRevision: Revision;
  readonly base: PortableCampaign;
  readonly candidate: { readonly change: Candidate; readonly document: PortableCampaign } | null;
  /** The campaigns `base` includes; `shell` fills it. */
  readonly included: readonly PortableCampaign[];
  readonly setup: ExperimentSetup;
}

export type Arm = "base" | "candidate";
export type RunStatus = "completed" | "cut-off" | "stuck" | "diverged" | "blocked" | "failed";

export interface RunRecord {
  readonly arm: Arm;
  readonly seed: string;
  readonly status: RunStatus;
  /** Why, for every status but `completed`. */
  readonly reason: string | null;
  /** What was submitted and accepted. */
  readonly steps: readonly ScriptStep[];
  readonly refusals: readonly { readonly step: number; readonly actionId: string; readonly code: string }[];
  readonly ending: string | null;
  /** By metric id; an absent metric was unavailable. */
  readonly metrics: Readonly<Record<string, number>>;
}

export interface MetricInfo {
  readonly id: string;
  readonly label: string;
  readonly unit: string | null;
}

export type BalanceError =
  | { readonly kind: "not-valid"; readonly findings: readonly Finding[] }
  | { readonly kind: "bad-setup"; readonly field: string }
  | { readonly kind: "busy" }
  | { readonly kind: "engine-failed"; readonly message: string }
  | { readonly kind: "process-lost" };

export type BatchEvent =
  | {
      readonly kind: "started";
      readonly batchId: string;
      readonly engineVersion: string;
      readonly baseDigest: string;
      readonly metrics: readonly MetricInfo[];
      readonly notExercised: readonly string[];
    }
  | { readonly kind: "run"; readonly batchId: string; readonly record: RunRecord }
  | { readonly kind: "finished"; readonly batchId: string }
  | { readonly kind: "cancelled"; readonly batchId: string }
  | { readonly kind: "failed"; readonly batchId: string; readonly error: BalanceError };

/** What `exportReport` writes. Studio never reads it back. */
export interface BalanceReport {
  readonly studioBalanceReport: 1;
  readonly engineVersion: string;
  /** digestPortableCampaign of `request.base`. */
  readonly baseDigest: string;
  /** ISO 8601, UTC. */
  readonly exportedAt: string;
  readonly outcome: "finished" | "cancelled" | "failed";
  readonly request: BatchRequest;
  readonly metrics: readonly MetricInfo[];
  readonly notExercised: readonly string[];
  readonly records: readonly RunRecord[];
}

export type MenuCommand =
  | "new-story-graph" | "open" | "save" | "save-as" | "undo" | "redo"
  | "start-playtest" | "stop-playtest" | "close";

export type StudioError =
  | { readonly kind: "file"; readonly error: FileError }
  | { readonly kind: "playtest"; readonly error: PlaytestError }
  | { readonly kind: "not-a-campaign"; readonly findings: readonly Finding[] }
  | { readonly kind: "already-open"; readonly path: string }
  | { readonly kind: "balance"; readonly error: BalanceError }
  | { readonly kind: "assistant"; readonly error: AssistantError };

/** Where the assistant's model runs, and which model answers. */
export interface AssistantSettings {
  /** An `http` address on this machine; the models are listed at `<address>/models`. */
  readonly address: string;
  /** Null until the author picks one. */
  readonly model: string | null;
}

export interface AssistantScene {
  readonly id: string;
  readonly text: string;
  readonly choices: readonly { readonly id: string; readonly label: string; readonly goto: string }[];
}

export interface AssistantContext {
  /** `catalog.title`. */
  readonly campaignTitle: string;
  readonly scene: AssistantScene;
  /** What the model may change: "scene.text" and "choice.<choice id>.label", in document order. */
  readonly targets: readonly string[];
  readonly neighbours: readonly AssistantScene[];
  /** The scenes a new scene's choices may lead to. Absent unless the author allowed a new scene (invariant 37). */
  readonly places?: readonly string[];
  /** The variables the author picked: one to four, for a new scene's choices to change (invariant 38) or for a requirement's needs (invariant 40). Absent without `places` or `requirement`, or with none picked. */
  readonly variables?: readonly AssistantVariable[];
  /** True when the author allowed one new ending. Never with `places`, `variables` or `requirement` (invariant 39). */
  readonly newEnding?: true;
  /** Present when the author allowed one requirement on this choice of the scene. Never with `places` or `newEnding` (invariant 40). */
  readonly requirement?: {
    readonly choice: string;
    /** What that choice adds to or takes from `variables`. Absent where it does neither. */
    readonly effects?: readonly AssistantEffect[];
  };
}

/** How an ending counts for the player: the three the engine knows. */
export type EndingOutcome = "win" | "loss" | "neutral";

/** A variable of the campaign as the model sees it: its name, its label if it has one, its type, and what bounds it. */
export interface AssistantVariable {
  readonly name: string;
  readonly label?: string;
  readonly type: "bool" | "int" | "enum";
  /** An `enum`'s declared values. */
  readonly values?: readonly string[];
  /** An `int`'s bounds, where declared. */
  readonly min?: number;
  readonly max?: number;
}

/** One change a drafted choice makes: add to or subtract from an `int`, or set a `bool` or an `enum`. */
export interface AssistantEffect {
  readonly variable: string;
  readonly change: "add" | "subtract" | "set";
  readonly value: number | boolean | string;
}

/** A scene the assistant drafts: the label of the choice that leads to it, its text, and one to three choices on. */
export interface AssistantNewScene {
  readonly label: string;
  /** What choosing the new choice does to variables: at most three. Absent or empty changes nothing. */
  readonly effects?: readonly AssistantEffect[];
  readonly text: string;
  readonly next: readonly { readonly label: string; readonly effects?: readonly AssistantEffect[]; readonly goto: string }[];
}

/** An ending the assistant drafts: the label of the choice that leads to it, its text, and how it counts. It has no choices and no effects. */
export interface AssistantNewEnding {
  readonly label: string;
  readonly text: string;
  readonly outcome: EndingOutcome;
}

/** One thing a requirement needs of a variable: an `int` at least or at most a whole number, a `bool` equal to true or false, an `enum` equal or not equal to one of its values. */
export interface AssistantNeed {
  readonly variable: string;
  readonly is: "at least" | "at most" | "equal" | "not equal";
  readonly value: number | boolean | string;
}

/** A requirement the assistant proposes on one choice: all the needs must hold for the choice to be open, and the reason is what the player reads while it is closed. */
export interface AssistantRequirement {
  readonly choice: string;
  readonly needs: readonly AssistantNeed[];
  readonly reason: string;
}

export interface AssistantReply {
  readonly reply: string;
  readonly changes: readonly { readonly target: string; readonly text: string }[];
  /** At most one: a scene only when the request listed `places`, an ending only when it had `newEnding`, a requirement only when it had `requirement`. */
  readonly additions?: readonly (AssistantNewScene | AssistantNewEnding | AssistantRequirement)[];
}

export interface AssistantTurn {
  readonly sceneId: string;
  readonly message: string;
  readonly answer: AssistantReply;
}

/** What goes to the model. It holds only the selection and its neighbours (invariant 32). */
export interface AssistantRequest {
  readonly context: AssistantContext;
  readonly turns: readonly AssistantTurn[];
  readonly message: string;
}

export type AssistantError =
  | { readonly kind: "not-local"; readonly what: "address" | "model" }
  | { readonly kind: "unreachable"; readonly address: string }
  | { readonly kind: "no-model"; readonly model: string | null }
  | { readonly kind: "too-large" }
  | { readonly kind: "busy" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "timeout" }
  | { readonly kind: "bad-answer"; readonly reason: "cut-short" | "not-in-form" | "unknown-target" }
  | { readonly kind: "server"; readonly status: number; readonly message: string };

/** The window side of `bridge`. S1 lands `openDialog`, `openPath` and `check`, S3 `save` and `onMenuCommand`, S4 the playtest calls, S5 `writeLayout`, S8 `saveAs`, S9 `writeRecovery` and `nextRecovery`, S10 `reloadFromDisk`, `restartChecks`, `onExternalChange` and `onOpenPath`; later slices add the rest. */
export interface StudioApi {
  openDialog(): Promise<Result<OpenedCampaign | null, StudioError>>;
  openPath(path: string): Promise<Result<OpenedCampaign, StudioError>>;
  save(document: PortableCampaign, revision: Revision, overwrite: boolean): Promise<Result<SavedCampaign, StudioError>>;
  /** Asks where to write the campaign, then writes it there whatever the file held. Null when the dialog is cancelled. */
  saveAs(document: PortableCampaign, revision: Revision): Promise<Result<SavedCampaign | null, StudioError>>;
  check(document: PortableCampaign, revision: Revision): Promise<Result<CheckResult, StudioError>>;
  startPlaytest(document: PortableCampaign, revision: Revision, seed?: string): Promise<Result<PlaytestView, StudioError>>;
  playtestAct(actionId: string, params?: ActionParams): Promise<Result<PlaytestView, StudioError>>;
  playtestReport(report: ResultReport): Promise<Result<PlaytestView, StudioError>>;
  stopPlaytest(): Promise<void>;
  writeLayout(layout: Layout): Promise<Result<void, StudioError>>;
  /**
   * Writes the window's recovery copy. The window sends the path it holds, or null while its campaign
   * has no file: after New Story the shell still holds the last file's path until the first save.
   */
  writeRecovery(document: PortableCampaign, campaignPath: string | null): Promise<Result<void, StudioError>>;
  /**
   * Answers the recovery copy the window was offered, if `answer` is given, then returns the next copy
   * to offer, or null. Restoring hands the copy to the window; discarding deletes it.
   */
  nextRecovery(answer?: RecoveryAnswer): Promise<Result<RecoveryEntry | null, StudioError>>;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  /** Opens the window's file again as it is on disk, dropping its unsaved changes and its history. */
  reloadFromDisk(): Promise<Result<OpenedCampaign, StudioError>>;
  /** The window's file changed outside Studio. */
  onExternalChange(listener: (dirtyOnDisk: true) => void): () => void;
  /** Not in the contract: a path to open, from File > Open Recent or from a launch that named it. */
  onOpenPath(listener: (path: string) => void): () => void;
  /** Not in the contract: starts the engine host again after it stopped, from the window's retry button. */
  restartChecks(): Promise<void>;
  /** The moves and reported results of the window's playtest, to replay in a batch. */
  playtestScript(): Promise<Result<Script, StudioError>>;
  /** Starts a batch of runs; its records arrive at `onBatchEvent`. */
  startBatch(request: BatchRequest): Promise<Result<void, StudioError>>;
  cancelBatch(batchId: string): Promise<void>;
  onBatchEvent(listener: (event: BatchEvent) => void): () => void;
  /** Asks where to write the report of the window's last batch. Null when the dialog is cancelled. */
  exportReport(report: BalanceReport): Promise<Result<{ readonly path: string } | null, StudioError>>;
  assistantSettings(): Promise<Result<AssistantSettings, StudioError>>;
  saveAssistantSettings(settings: AssistantSettings): Promise<Result<AssistantSettings, StudioError>>;
  /** The models the server at `address` offers, leaving out cloud models. */
  assistantModels(address: string): Promise<Result<readonly string[], StudioError>>;
  /** One question; the window holds one at a time. */
  askAssistant(request: AssistantRequest): Promise<Result<AssistantReply, StudioError>>;
  cancelAssistant(): Promise<void>;
}

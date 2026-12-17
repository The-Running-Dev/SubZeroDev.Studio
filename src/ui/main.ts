import { graphs, includeTargets, LAYOUT_WARNING } from "../document/graph.js";
import { applyEdit, markSaved, newStoryGraphCampaign, openCampaign, redo, setText, undo } from "../document/index.js";
import { addChoice, addEnding, addScene, choiceRequirement, endingOutcome, newEndingId, newSceneId, removeChoice, removeRequirement, removeScene, setGoto, setOutcome } from "../document/story.js";
import {
  addEdge,
  addZone,
  maps,
  moveItem,
  paintTerrain,
  placeItem,
  removeEdge,
  removeItem,
  removeZone,
  setEdge,
  setItemOpen,
  setTopology,
  setZone,
  toggleExit,
  toggleSpawn,
} from "../document/world.js";
import type {
  ActionParams,
  Cell,
  CheckResult,
  Edit,
  EndingOutcome,
  Finding,
  GraphProjection,
  MapProjection,
  MenuCommand,
  OpenCampaign,
  OpenedCampaign,
  PendingResult,
  PlaytestView,
  RecoveryAnswer,
  RecoveryEntry,
  Result,
  Revision,
  Rotation,
  StudioApi,
  StudioError,
} from "../shared/contract.js";
import { createAssistantView } from "./assistant.js";
import { createBalanceView } from "./balance.js";
import { createCanvas } from "./canvas.js";
import { createChainView } from "./chain-view.js";
import { createMapCanvas } from "./map-canvas.js";
import {
  definitionIds,
  findingCell,
  initialView,
  newZoneId,
  otherScenarios,
  placementsAt,
  sameView,
  toggledCells,
  viewLabel,
  zonesAt,
} from "./map-view.js";
import { createCheckScheduler } from "./checks.js";
import { nodeKind, storyTextFields, textAt } from "./fields.js";
import { countBySeverity, describeStudioError, storyNodeOf } from "./findings.js";
import { buildReport, canStartPlaytest, initialValue, isStale, resolveKey } from "./playtest.js";
import { layoutGraph, layoutToSave, placedFrom, type Point } from "./graph-layout.js";
import { createRecoveryScheduler, RECOVERY_WARNING, recoveryName } from "./recovery.js";
import { windowTitle } from "./title.js";
import campaignSchema from "./campaign-schema.js";
import { createTableView } from "./table-view.js";

declare global {
  interface Window {
    readonly studio: StudioApi;
  }
}

const openButton = element<HTMLButtonElement>("open");
const newButton = element<HTMLButtonElement>("new");
const newForm = element<HTMLFormElement>("new-story");
const newId = element<HTMLInputElement>("new-story-id");
const newTitle = element<HTMLInputElement>("new-story-title");
const status = element<HTMLParagraphElement>("status");
const list = element<HTMLUListElement>("findings");
const editor = element<HTMLElement>("editor");
const pane = element<HTMLElement>("playtest");
const startButton = element<HTMLButtonElement>("playtest-start");
const stopButton = element<HTMLButtonElement>("playtest-stop");
const playStatus = element<HTMLSpanElement>("playtest-status");
const playText = element<HTMLPreElement>("playtest-text");
const playActions = element<HTMLDivElement>("playtest-actions");
const resultForm = element<HTMLFormElement>("playtest-result");
const addSceneButton = element<HTMLButtonElement>("scene-add");
const removeSceneButton = element<HTMLButtonElement>("scene-remove");
const addChoiceButton = element<HTMLButtonElement>("choice-add");
const addEndingButton = element<HTMLButtonElement>("ending-add");
const selection = element<HTMLSpanElement>("graph-selection");
const recoveryForm = element<HTMLFormElement>("recovery");
const recoveryMessage = element<HTMLSpanElement>("recovery-message");
const outside = element<HTMLDivElement>("outside");
const outsideMessage = element<HTMLSpanElement>("outside-message");
const overwriteButton = element<HTMLButtonElement>("outside-overwrite");
const reloadButton = element<HTMLButtonElement>("outside-reload");
const engineStopped = element<HTMLDivElement>("engine-stopped");
const tickControls = element<HTMLDivElement>("playtest-tick");
const advanceButton = element<HTMLButtonElement>("playtest-advance");
const mapSection = element<HTMLElement>("map");
const mapViewSelect = element<HTMLSelectElement>("map-view");
const mapTool = element<HTMLSelectElement>("map-tool");
const mapDefinition = element<HTMLSelectElement>("map-definition");
const mapDefinitionLabel = element<HTMLLabelElement>("map-definition-label");
const mapRotation = element<HTMLSelectElement>("map-rotation");
const mapOpen = element<HTMLInputElement>("map-open");
const mapTopology = element<HTMLButtonElement>("map-topology");
const mapNote = element<HTMLParagraphElement>("map-note");
const mapShared = element<HTMLDivElement>("map-shared");
const mapSharedMessage = element<HTMLSpanElement>("map-shared-message");
const mapDetails = element<HTMLDivElement>("map-details");
const mapCanvas = createMapCanvas(document.getElementById("map-canvas") as unknown as SVGSVGElement, { cell: (cell) => mapCell(cell) });
const tableView = createTableView(
  {
    section: element<HTMLElement>("tables"),
    tableList: element<HTMLSelectElement>("table-list"),
    rowList: element<HTMLSelectElement>("row-list"),
    addRow: element<HTMLButtonElement>("row-add"),
    removeRow: element<HTMLButtonElement>("row-remove"),
    form: element<HTMLElement>("row-form"),
    settings: element<HTMLDetailsElement>("settings"),
    settingsForm: element<HTMLElement>("settings-form"),
  },
  campaignSchema,
  { edit: (make, then) => structural((open) => ({ edit: make(open), ...(then === undefined ? {} : { then }) })), text: (at, text) => edited(at, text) },
);
const chainView = createChainView(
  { section: element<HTMLElement>("chains"), chainList: element<HTMLSelectElement>("chain-list"), canvas: document.getElementById("chain-canvas") as unknown as SVGSVGElement },
  (at) => tableView.reveal(at),
);
const canvas = createCanvas(document.getElementById("graph-canvas") as unknown as SVGSVGElement, {
  select: (nodeId) => select(nodeId, true),
  moved: (nodeId, at) => {
    placed.set(nodeId, at);
    renderGraph();
  },
});

const balanceView = createBalanceView(window.studio, describeStudioError, acceptChange);
const assistantView = createAssistantView(window.studio, describeStudioError, acceptChange);

/** The open campaign. It changes only through `document`'s functions (invariant 3). */
let campaign: OpenCampaign | null = null;
/** The findings for `campaign.revision`, or null while that revision has not been checked. */
let currentFindings: readonly Finding[] | null = null;
/** Every text field on the page, by the pointer of the key it edits. */
const fields = new Map<string, HTMLInputElement | HTMLTextAreaElement>();
/** The outcome list of each ending in the editor, by node id. */
const outcomes = new Map<string, HTMLSelectElement>();
let saving = false;
/** The story graph's positions the author placed, by dragging or in the sidecar the campaign opened with. Saving writes them. */
let placed = new Map<string, Point>();
/** The selected scene, which the graph's buttons act on. */
let selected: string | null = null;
/** The editor and canvas show this shape of the graph; a change to it rebuilds them. */
let shape = "";
/** The sidecar's warning, kept in view until a save writes the layout again: rechecks replace every other finding. */
let layoutWarning: Finding | null = null;
/** The last recovery write's warning, until a write succeeds. A failed write never blocks editing or saving (S9.4). */
let recoveryWarning: Finding | null = null;
/** Why a restored copy opened as a new campaign: its file did not open. Stands until another campaign opens or a save succeeds. */
let restoreWarning: Finding | null = null;
/** The recovery copy the window offers to restore, while it offers one. */
let offered: RecoveryEntry | null = null;
/**
 * The map view the window shows, by scenario (or by map, for a map no scenario uses). Per window and never
 * persisted; choosing another is not an edit (invariant 19).
 */
let mapView: MapProjection | null = null;
/** The cell the map editor's Select tool picked, whose placements, zones and edges the details list. */
let mapSelected: Cell | null = null;
/** The first cell of an edge being drawn. */
let edgeFrom: Cell | null = null;
/** The placement the Move tool picked up, by pointer. */
let moving: string | null = null;
/** A change to a shared map, held until the author has seen which other scenarios it reaches. */
let heldMapEdit: ((open: OpenCampaign) => { readonly edit: Edit; readonly then?: () => void }) | null = null;
/** What the details pane was built from; it is rebuilt only when this changes, so a field keeps its focus while typing. */
let detailsShape = "";
/** The details pane's text fields, by the pointer of the key each edits. */
const mapFields = new Map<string, HTMLInputElement>();
/** Changes asked for while a save is in flight. They run once it returns, so the revision a save wrote is still current when it is marked saved. */
const afterSave: (() => void)[] = [];

/** The running playtest, with the strings of the revision it started from, which label its actions. */
let playtest: { readonly view: PlaytestView; readonly strings: Readonly<Record<string, string>>; readonly world: boolean } | null = null;
/** A playtest call is in flight. The pane takes one at a time. */
let playing = false;
/** Moves on whenever the pane's playtest is replaced or ended, so a reply for an earlier one is dropped. */
let playtestGeneration = 0;
/** Counts started playtests, so a restart's result form is never the last playtest's. */
let playtestStart = 0;
/** What the last playtest call said, when it said more than the scene. */
let playtestMessage = "";

const checks = createCheckScheduler((revision) => void check(revision), {
  setTimeout: (run, milliseconds) => window.setTimeout(run, milliseconds),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
});

// A dirty window writes its recovery copy within 30 s of an edit, and at most once per 30 s (S9.1).
const recoveryWrites = createRecoveryScheduler(() => void writeRecovery(), {
  setTimeout: (run, milliseconds) => window.setTimeout(run, milliseconds),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
}, () => Date.now());

openButton.addEventListener("click", () => void openFromDialog());
newButton.addEventListener("click", () => askNewStory());
newForm.addEventListener("submit", (event) => {
  event.preventDefault();
  newForm.hidden = true;
  startNewStory(newId.value, newTitle.value);
});
element<HTMLButtonElement>("new-story-cancel").addEventListener("click", () => (newForm.hidden = true));
// A world's other actions take parameters the pane does not ask for yet; this one it fills in.
advanceButton.addEventListener("click", () => void act("advance_ticks", { ticks: 1 }));
mapViewSelect.addEventListener("change", () => {
  const views = campaign === null ? [] : maps(campaign.document);
  showMapView(views[Number(mapViewSelect.value)] ?? null);
});
mapTool.addEventListener("change", () => {
  edgeFrom = null;
  moving = null;
  dropHeldEdit();
  renderMap();
});
mapTopology.addEventListener("click", () => {
  const view = mapView;
  if (view === null || missingMap(view)) return;
  mapEdit((open) => ({ edit: setTopology(open.document, view.mapId, view.topology === "explicit" ? "orthogonal_grid" : "explicit") }));
});
element<HTMLButtonElement>("map-shared-apply").addEventListener("click", () => {
  const make = heldMapEdit;
  heldMapEdit = null;
  mapShared.hidden = true;
  if (make !== null) structural(make);
});
element<HTMLButtonElement>("map-shared-cancel").addEventListener("click", () => {
  dropHeldEdit();
  // A zone's text field may show what was typed; it goes back to the document's.
  detailsShape = "";
  renderMap();
});
startButton.addEventListener("click", () => void startPlaytest());
stopButton.addEventListener("click", () => void stopPlaytest());
addSceneButton.addEventListener("click", () =>
  // The id is chosen when the edit applies, not at the click: an add deferred by a save would
  // otherwise reuse an id that an earlier deferred add has taken since, and replace that scene.
  structural((open) => {
    const nodeId = newSceneId(open.document);
    return { edit: addScene(open.document, nodeId), then: () => select(nodeId, true) };
  }),
);
removeSceneButton.addEventListener("click", () => {
  const nodeId = selected;
  if (nodeId !== null) structural((open) => ({ edit: removeScene(open, nodeId), then: () => select(null, false) }));
});
addChoiceButton.addEventListener("click", () => {
  const nodeId = selected;
  if (nodeId !== null) structural((open) => ({ edit: addChoice(open.document, nodeId, nodeId) }));
});
addEndingButton.addEventListener("click", () =>
  structural((open) => {
    const nodeId = newEndingId(open.document);
    return { edit: addEnding(open.document, nodeId), then: () => select(nodeId, true) };
  }),
);
resultForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void reportResult();
});
window.studio.onMenuCommand((command) => void onMenu(command));
window.studio.onExternalChange(() => void changedOnDisk());
window.studio.onOpenPath((path) => void openFromPath(path));
overwriteButton.addEventListener("click", () => void save(false, true));
reloadButton.addEventListener("click", () => void reloadFromDisk(null));
element<HTMLButtonElement>("engine-retry").addEventListener("click", () => void restartChecks());
recoveryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void restoreOffered();
});
element<HTMLButtonElement>("recovery-discard").addEventListener("click", () => {
  if (offered !== null) void offerRecovery({ key: offered.key, restore: false });
});
// A dirty window holds its close; the shell asks the author whether to discard the changes.
window.addEventListener("beforeunload", (event) => {
  if (campaign?.dirty !== true) return;
  event.preventDefault();
  event.returnValue = false;
});
void offerRecovery();

async function onMenu(command: MenuCommand): Promise<void> {
  if (saving && (command === "undo" || command === "redo")) {
    afterSave.push(() => void onMenu(command));
    return;
  }
  switch (command) {
    case "open":
      return openFromDialog();
    case "new-story-graph":
      return askNewStory();
    case "save":
      return save(campaign?.path === null);
    case "save-as":
      return save(true);
    case "undo":
      if (campaign?.canUndo) changed(undo(campaign));
      return;
    case "redo":
      if (campaign?.canRedo) changed(redo(campaign));
      return;
    case "start-playtest":
      return startPlaytest();
    case "stop-playtest":
      return stopPlaytest();
    default:
      // Later slices handle the rest.
      return;
  }
}

async function openFromDialog(): Promise<void> {
  // Opening replaces the campaign, so it waits for a save to return and be marked on the campaign it wrote.
  if (saving) {
    afterSave.push(() => void openFromDialog());
    return;
  }
  openButton.disabled = true;
  show("checking", "Opening and checking…", []);
  try {
    const opened = await window.studio.openDialog();
    if (opened.ok && opened.value === null) {
      show("idle", "No file opened.", []);
      return;
    }
    showOpened(await unlessHeld(opened as Result<OpenedCampaign, StudioError>));
  } catch (error) {
    show("rejected", `Studio could not open the file: ${error instanceof Error ? error.message : String(error)}`, []);
  } finally {
    openButton.disabled = false;
  }
}

/** Opens a path the shell sent: from File > Open Recent, or named by a launch. */
async function openFromPath(path: string): Promise<void> {
  if (saving) {
    afterSave.push(() => void openFromPath(path));
    return;
  }
  show("checking", "Opening and checking…", []);
  try {
    showOpened(await unlessHeld(await window.studio.openPath(path)));
  } catch (error) {
    show("rejected", `Studio could not open the file: ${error instanceof Error ? error.message : String(error)}`, []);
  }
}

/**
 * The shell answers `already-open` for the file the window has (invariant 14). A window still showing
 * that file keeps its campaign, unsaved changes and all ("held"); one that has moved on to a new story
 * since gets the file back from disk.
 */
async function unlessHeld(opened: Result<OpenedCampaign, StudioError>): Promise<Result<OpenedCampaign, StudioError> | "held"> {
  if (opened.ok || opened.error.kind !== "already-open") return opened;
  if (campaign?.path === opened.error.path) return "held";
  return window.studio.reloadFromDisk();
}

function showOpened(opened: Result<OpenedCampaign, StudioError> | "held"): void {
  if (opened !== "held") {
    render(opened);
    return;
  }
  refreshFindings();
  if (currentFindings === null) show("checking", `${campaign?.path ?? "New campaign"}: checking…`, displayed([]));
}

function render(opened: Result<OpenedCampaign, StudioError>): void {
  if (!opened.ok) {
    const findings = opened.error.kind === "not-a-campaign" ? opened.error.findings : [];
    show("rejected", describeStudioError(opened.error), findings);
    if (hostStopped(opened.error)) engineStopped.hidden = false;
    return;
  }
  hideOutside();
  const { path, document, digest, findings } = opened.value;
  checks.dispose();
  campaign = openCampaign(path, document, digest);
  layoutWarning = findings.findings.find((finding) => finding.stage === "internal" && finding.code === LAYOUT_WARNING) ?? null;
  restoreWarning = null;
  currentFindings = findings.findings.filter((finding) => finding !== layoutWarning);
  placed = placedFrom(opened.value.layout);
  selected = null;
  resetMap(campaign);
  tableView.reset();
  chainView.reset();
  balanceView.reset();
  assistantView.reset();
  // The shell stopped the window's playtest when it opened this file.
  endPlaytest("");
  buildEditor(campaign);
  showFindings({ ...findings, findings: currentFindings });
}

/** Shows the form that names a new story. Its Create button starts it. */
function askNewStory(): void {
  newForm.hidden = false;
  newId.focus();
  newId.select();
}

/**
 * Replaces the window's campaign with a new story-graph campaign that has no file yet. Like opening, it
 * waits for a save in flight, and ends the playtest, which belongs to the campaign it started from.
 */
function startNewStory(id: string, title: string): void {
  if (saving) {
    afterSave.push(() => startNewStory(id, title));
    return;
  }
  checks.dispose();
  campaign = newStoryGraphCampaign(id, title);
  layoutWarning = null;
  restoreWarning = null;
  placed = new Map();
  selected = null;
  resetMap(campaign);
  tableView.reset();
  chainView.reset();
  balanceView.reset();
  assistantView.reset();
  hideOutside();
  endPlaytest("");
  void window.studio.stopPlaytest();
  // The last campaign's findings point at its scenes; they go now, not when the first check answers.
  show("checking", "", []);
  buildEditor(campaign);
  changed(campaign);
}

/** A field's text changed: one edit, one undo step. */
function edited(at: string, text: string): void {
  if (saving) {
    afterSave.push(() => edited(at, text));
    return;
  }
  if (campaign === null || textAt(campaign.document, at) === text) return;
  const applied = applyEdit(campaign, setText(campaign.document, at, text));
  if (!applied.ok) {
    show("rejected", `Studio could not change ${applied.error.path}: ${applied.error.kind}`, displayed(currentFindings ?? []));
    return;
  }
  changed(applied.value);
}

/**
 * One edit that changes the graph's shape, made from the campaign as it is when the edit applies, and
 * waiting for a save like any edit. `then` runs once it has applied.
 */
function structural(make: (open: OpenCampaign) => { readonly edit: Edit; readonly then?: () => void }): void {
  if (saving) {
    afterSave.push(() => structural(make));
    return;
  }
  if (campaign === null) return;
  const { edit, then } = make(campaign);
  const applied = applyEdit(campaign, edit);
  if (!applied.ok) {
    show("rejected", `Studio could not change ${applied.error.path}: ${applied.error.kind}`, displayed(currentFindings ?? []));
    return;
  }
  // An edit that changes nothing is no step to undo, and nothing to mark unsaved.
  if (unchanged(campaign, applied.value)) return;
  changed(applied.value);
  then?.();
}

/** A change a batch tried, kept only while the campaign is the one the batch ran (invariant 22). */
function acceptChange(edit: Edit, revision: Revision): void {
  if (saving) {
    afterSave.push(() => acceptChange(edit, revision));
    return;
  }
  if (campaign?.revision === revision) structural(() => ({ edit }));
}

function unchanged(before: OpenCampaign, after: OpenCampaign): boolean {
  return JSON.stringify(before.document) === JSON.stringify(after.document);
}

/** The campaign moved to another revision: show it, and check it once the edits stop. */
function changed(next: OpenCampaign): void {
  campaign = next;
  currentFindings = null;
  // A held map edit and a picked-up placement were made against the revision that just went.
  dropHeldEdit();
  moving = null;
  if (shapeOf(next) !== shape) buildEditor(next);
  else {
    for (const [at, field] of fields) {
      const text = textAt(next.document, at);
      if (field.value !== text) field.value = text;
    }
    for (const [nodeId, list] of outcomes) list.value = endingOutcome(next.document, nodeId) ?? "neutral";
    renderGraph();
  }
  renderMap();
  tableView.render(next);
  chainView.render(next);
  status.dataset.state = "checking";
  status.textContent = `${next.path ?? "New campaign"}: checking…`;
  updateTitle();
  renderPlaytest();
  checks.edited(next.revision);
  if (next.dirty) {
    recoveryWrites.edited();
    // Restoring now would replace the author's unsaved work; the copy stays on disk for the next start.
    withdrawOffer();
  }
}

/** Hides the offer to restore, leaving the copy unanswered. */
function withdrawOffer(): void {
  offered = null;
  recoveryForm.hidden = true;
}

/** Offers the next recovery copy left from a crash, after answering the one offered, if `answer` is given. */
async function offerRecovery(answer?: RecoveryAnswer): Promise<void> {
  offered = null;
  recoveryForm.hidden = true;
  let next: Result<RecoveryEntry | null, StudioError>;
  try {
    next = await window.studio.nextRecovery(answer);
  } catch (error) {
    console.error(error);
    return;
  }
  if (!next.ok || next.value === null) return;
  offered = next.value;
  recoveryMessage.textContent = `Restore unsaved changes to ${recoveryName(offered.campaignPath)}?`;
  recoveryForm.hidden = false;
}

/**
 * Opens the offered copy's campaign and restores the copy over it, as one edit the author can undo:
 * the window is dirty, and saving writes the recovered work. A copy with no file, or whose file does
 * not open, is restored as a new campaign.
 */
async function restoreOffered(): Promise<void> {
  const entry = offered;
  if (entry === null) return;
  if (saving) {
    afterSave.push(() => void restoreOffered());
    return;
  }
  withdrawOffer();
  // Unsaved work in the window is never replaced without asking; the copy is offered again at the next start.
  if (campaign?.dirty === true) return;
  const answered = await window.studio.nextRecovery({ key: entry.key, restore: true });
  if (!answered.ok) {
    show("rejected", describeStudioError(answered.error), []);
    return;
  }
  const opened = entry.campaignPath === null ? null : await unlessHeld(await window.studio.openPath(entry.campaignPath));
  // A window already showing the copy's campaign, clean, restores the copy over it as it is.
  if (opened === "held") showOpened(opened);
  else if (opened?.ok === true) render(opened);
  else {
    const reason = opened === null ? null : describeStudioError(opened.error);
    const { id, title } = entry.document.campaign as { id?: unknown; title?: unknown };
    checks.dispose();
    campaign = newStoryGraphCampaign(typeof id === "string" ? id : "story", typeof title === "string" ? title : "New story");
    layoutWarning = null;
    restoreWarning =
      reason === null
        ? null
        : { stage: "internal", severity: "warning", code: RECOVERY_WARNING, message: `${entry.campaignPath ?? ""} did not open (${reason}); the unsaved changes are restored as a new campaign.`, location: null };
    placed = new Map();
    selected = null;
    balanceView.reset();
  assistantView.reset();
    endPlaytest("");
    void window.studio.stopPlaytest();
  }
  if (campaign === null) return;
  const applied = applyEdit(campaign, { label: "Restore unsaved changes", operations: [{ op: "replace", path: "", value: entry.document }] });
  if (!applied.ok) {
    show("rejected", `Studio could not restore the unsaved changes: ${applied.error.kind}`, displayed(currentFindings ?? []));
    return;
  }
  changed(applied.value);
}

/** Writes the recovery copy of the campaign as it is now, if it has unsaved changes. */
async function writeRecovery(): Promise<void> {
  const open = campaign;
  if (open === null || !open.dirty) return;
  // A write that reached the shell after the save deleted the copies would leave one behind: wait for the save.
  if (saving) {
    afterSave.push(() => void writeRecovery());
    return;
  }
  let written: Result<void, StudioError>;
  try {
    written = await window.studio.writeRecovery(open.document, open.path);
  } catch (error) {
    written = { ok: false, error: { kind: "file", error: { kind: "io", path: "", code: error instanceof Error ? error.message : String(error) } } };
  }
  const warning: Finding | null = written.ok
    ? null
    : { stage: "internal", severity: "warning", code: RECOVERY_WARNING, message: `Studio could not keep a recovery copy of the unsaved changes: ${describeStudioError(written.error)}`, location: null };
  if ((warning === null) === (recoveryWarning === null)) {
    recoveryWarning = warning;
    return;
  }
  recoveryWarning = warning;
  refreshFindings();
}

async function check(revision: number): Promise<void> {
  if (campaign === null || campaign.revision !== revision) return;
  const asked = campaign.document;
  let result: Awaited<ReturnType<StudioApi["check"]>>;
  try {
    result = await window.studio.check(asked, revision);
  } catch (error) {
    if (campaign?.document === asked) show("rejected", `Studio could not check the campaign: ${error instanceof Error ? error.message : String(error)}`, []);
    return;
  }
  // An answer for a document the window has moved past is dropped (invariant 9). Comparing the
  // document too keeps a reopened campaign, which starts again at revision 0, from taking an old answer.
  if (!checks.isCurrent(revision) || campaign?.document !== asked) return;
  if (!result.ok) {
    if (hostStopped(result.error)) engineStopped.hidden = false;
    return;
  }
  engineStopped.hidden = true;
  if (!checks.isCurrent(result.value.revision)) return;
  currentFindings = result.value.findings;
  showFindings(result.value);
}

/**
 * Saves over the window's file, or, with `asNew`, where the author picks: a new campaign has no file yet.
 * A file changed outside Studio is not written over unless the author chose `overwrite` (S10.2).
 */
async function save(asNew: boolean, overwrite = false): Promise<void> {
  if (campaign === null || saving) return;
  saving = true;
  hideOutside();
  const { document, revision } = campaign;
  try {
    const saved = asNew ? await window.studio.saveAs(document, revision) : await window.studio.save(document, revision, overwrite);
    if (!saved.ok) {
      show("rejected", describeStudioError(saved.error), displayed(currentFindings ?? []));
      if (saved.error.kind === "file" && saved.error.error.kind === "changed-on-disk") {
        showOutside(`${recoveryName(saved.error.error.path)} changed on disk since Studio last read or wrote it.`, true);
      }
      return;
    }
    // A cancelled dialog wrote nothing: the window keeps its file, if it had one, and stays dirty.
    if (saved.value === null) return;
    // Nothing changes the campaign while saving, so the revision written is still current.
    if (campaign.revision === saved.value.revision) {
      campaign = markSaved(campaign, saved.value.path, saved.value.digest);
      restoreWarning = null;
      // The shell deleted the recovery copies; the write waiting would only write a clean campaign.
      recoveryWrites.saved();
    }
    updateTitle();
    await saveLayout(campaign);
  } finally {
    saving = false;
    // Edits made while saving apply now, after the save: they leave the window dirty.
    for (const change of afterSave.splice(0)) change();
  }
}

/**
 * The window's file changed outside Studio. A clean window loads it again, history and all gone; a dirty
 * one keeps its document and says so, and its next save asks before writing over the file (S10.1).
 */
async function changedOnDisk(): Promise<void> {
  if (saving) {
    afterSave.push(() => void changedOnDisk());
    return;
  }
  const open = campaign;
  if (open === null || open.path === null) return;
  if (open.dirty) {
    showOutside(`${recoveryName(open.path)} changed on disk. Your unsaved changes are kept; saving asks before writing over it.`, false);
    return;
  }
  await reloadFromDisk(`${recoveryName(open.path)} changed on disk and was reloaded.`);
}

/**
 * Loads the window's file again as it is on disk, dropping its unsaved changes and its history. Edits
 * made meanwhile wait, as they wait for a save, and apply to what was loaded.
 */
async function reloadFromDisk(message: string | null): Promise<void> {
  if (saving) {
    afterSave.push(() => void reloadFromDisk(message));
    return;
  }
  saving = true;
  hideOutside();
  try {
    let reloaded: Result<OpenedCampaign, StudioError>;
    try {
      reloaded = await window.studio.reloadFromDisk();
    } catch (error) {
      reloaded = { ok: false, error: { kind: "file", error: { kind: "io", path: campaign?.path ?? "", code: error instanceof Error ? error.message : String(error) } } };
    }
    render(reloaded);
    if (reloaded.ok && message !== null) showOutside(message, false);
  } finally {
    saving = false;
    for (const change of afterSave.splice(0)) change();
  }
}

/** Shows the banner about the file on disk; `choose` adds Overwrite and Reload. */
function showOutside(message: string, choose: boolean): void {
  outsideMessage.textContent = message;
  overwriteButton.hidden = !choose;
  reloadButton.hidden = !choose;
  outside.hidden = false;
}

function hideOutside(): void {
  outside.hidden = true;
}

/** The retry button: starts the engine host again and checks the revision the window holds. */
async function restartChecks(): Promise<void> {
  engineStopped.hidden = true;
  try {
    await window.studio.restartChecks();
  } catch (error) {
    console.error(error);
  }
  if (campaign !== null) checks.edited(campaign.revision);
}

function hostStopped(error: StudioError): boolean {
  return error.kind === "playtest" && error.error.kind === "host-unavailable";
}

/**
 * Writes the layout sidecar after a save. A failure is a warning, never a failed save: the campaign is
 * already on disk, and the next save tries the layout again.
 */
async function saveLayout(open: OpenCampaign): Promise<void> {
  let written: Result<void, StudioError>;
  try {
    written = await window.studio.writeLayout(layoutToSave(open.document.campaign.id, storyGraph(open), placed));
  } catch (error) {
    written = { ok: false, error: { kind: "file", error: { kind: "io", path: "", code: error instanceof Error ? error.message : String(error) } } };
  }
  layoutWarning = written.ok
    ? null
    : { stage: "internal", severity: "warning", code: LAYOUT_WARNING, message: `The campaign was saved, but its layout was not: ${describeStudioError(written.error)}`, location: null };
  refreshFindings();
}

/** Lists the findings again after a warning came or went, without waiting for a check. */
function refreshFindings(): void {
  if (currentFindings !== null && campaign !== null) showFindings({ revision: campaign.revision, findings: currentFindings, reachability: null });
  else list.replaceChildren(...displayed(currentFindings ?? []).map(row));
}

function storyGraph(open: OpenCampaign): GraphProjection | null {
  return graphs(open.document).find((graph) => graph.kind === "story") ?? null;
}

/** What the editor and canvas are built from: the scenes, their text fields and their transitions. */
function shapeOf(open: OpenCampaign): string {
  const graph = storyGraph(open);
  // A requirement shows in words beside its choice, so a choice gaining or losing one is a change of shape (S31.9).
  const requirements = storyTextFields(open.document).flatMap(({ nodeId }) => {
    const choices = ((open.document.campaign.content as unknown as { nodes: Record<string, { readonly choices?: readonly unknown[] }> }).nodes as Record<string, { readonly choices?: readonly unknown[] }>)[nodeId]?.choices ?? [];
    return choices.map((_, index) => choiceRequirement(open.document, nodeId, index)).map((found, index) => (found === null ? null : [nodeId, index, found.words]));
  });
  return JSON.stringify([storyTextFields(open.document).map(({ nodeId, fields: nodeFields }) => [nodeId, nodeFields.map((field) => field.at)]), graph?.edges.map((edge) => [edge.at, edge.to]), requirements.filter((found) => found !== null)]);
}

function renderGraph(): void {
  const graph = campaign === null ? null : storyGraph(campaign);
  const start = campaign === null ? null : (campaign.document.campaign.content as { startNodeId?: unknown }).startNodeId;
  canvas.render(graph, graph === null ? new Map() : layoutGraph(graph, typeof start === "string" ? start : null, placed), selected);
  const kind = campaign === null || selected === null ? null : nodeKind(campaign.document, selected);
  if (kind === null) selected = null;
  addSceneButton.disabled = graph === null;
  removeSceneButton.disabled = kind === null;
  addChoiceButton.disabled = kind !== "choice";
  addEndingButton.disabled = graph === null;
  selection.textContent = selected === null ? "" : `Selected: ${selected}`;
  assistantView.update(campaign, selected);
  for (const section of editor.querySelectorAll<HTMLElement>("section[data-node-id]")) {
    if (section.dataset.nodeId === selected) section.dataset.selected = "true";
    else delete section.dataset.selected;
  }
}

function select(nodeId: string | null, reveal: boolean): void {
  selected = nodeId;
  renderGraph();
  if (reveal && nodeId !== null) editor.querySelector<HTMLElement>(`section[data-node-id="${CSS.escape(nodeId)}"]`)?.scrollIntoView({ block: "nearest" });
}

function buildEditor(open: OpenCampaign): void {
  fields.clear();
  outcomes.clear();
  shape = shapeOf(open);
  const graph = storyGraph(open);
  const targets = new Map(graph?.edges.map((edge) => [edge.at, edge.to]) ?? []);
  const nodeIds = graph?.nodes.map((node) => node.id) ?? [];
  const included = includeTargets(open.document);
  const sections = storyTextFields(open.document).map(({ nodeId, fields: nodeFields }) => {
    const section = document.createElement("section");
    section.dataset.nodeId = nodeId;
    const heading = document.createElement("h2");
    heading.textContent = nodeId;
    heading.addEventListener("click", () => select(nodeId, false));
    section.append(heading);
    const outcome = endingOutcome(open.document, nodeId);
    if (outcome !== null) section.append(outcomeControl(nodeId, outcome));
    for (const { at, label, multiline } of nodeFields) {
      const wrapper = document.createElement("label");
      const caption = document.createElement("span");
      caption.textContent = label;
      const input = multiline ? document.createElement("textarea") : document.createElement("input");
      input.dataset.at = at;
      input.value = textAt(open.document, at);
      // Every keystroke is an edit, so the verdict follows the typing and nothing is left
      // uncommitted when Save or Undo comes from the menu while the field has focus.
      input.addEventListener("input", () => edited(at, input.value));
      fields.set(at, input);
      wrapper.append(caption, input);
      section.append(wrapper);
      const choice = /\/choices\/(\d+)\/labelKey$/.exec(at);
      if (choice !== null) section.append(choiceControls(open, nodeId, Number(choice[1]), at.replace(/labelKey$/, "goto"), targets, nodeIds, included));
    }
    return section;
  });
  editor.replaceChildren(...sections);
  renderGraph();
  renderMap();
  tableView.render(open);
  chainView.render(open);
  updateTitle();
}

/** How an ending counts for the player: win, loss or neutral. Choosing one is one edit that writes the ending's `outcome` and nothing else (S30.9). */
function outcomeControl(nodeId: string, current: string): HTMLElement {
  const wrapper = document.createElement("label");
  const caption = document.createElement("span");
  caption.textContent = "outcome";
  const list = document.createElement("select");
  list.dataset.outcomeFor = nodeId;
  for (const value of ["win", "loss", "neutral"]) list.append(new Option(value, value));
  list.value = current;
  list.addEventListener("change", () => structural((open) => ({ edit: setOutcome(open.document, nodeId, list.value as EndingOutcome) })));
  outcomes.set(nodeId, list);
  wrapper.append(caption, list);
  return wrapper;
}

/** Where a choice goes, as a list of the scenes and included campaigns, and a button that removes the choice. */
function choiceControls(
  open: OpenCampaign,
  nodeId: string,
  index: number,
  gotoAt: string,
  targets: ReadonlyMap<string, string>,
  nodeIds: readonly string[],
  included: ReturnType<typeof includeTargets>,
): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = "choice-controls";
  const caption = document.createElement("span");
  caption.textContent = "goes to";
  const goto = document.createElement("select");
  goto.dataset.at = gotoAt;
  const current = targets.get(gotoAt) ?? "";
  for (const id of nodeIds) goto.append(new Option(id, id));
  for (const { alias, label } of included) if (!nodeIds.includes(alias)) goto.append(new Option(label, alias));
  // A goto naming a scene that no longer exists stays visible, so it can be seen and pointed elsewhere.
  if (!nodeIds.includes(current) && !included.some(({ alias }) => alias === current)) goto.append(new Option(`${current} (missing)`, current));
  goto.value = current;
  goto.addEventListener("change", () => structural((open) => ({ edit: setGoto(open.document, gotoAt, goto.value) })));
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Remove choice";
  remove.dataset.removeChoice = String(index);
  remove.addEventListener("click", () => structural((open) => ({ edit: removeChoice(open, nodeId, index) })));
  wrapper.append(caption, goto, remove);
  // A requirement shows in words, or says Studio cannot put it in words; the one thing to do with it is take it off, in one step (S31.9).
  const requirement = choiceRequirement(open.document, nodeId, index);
  if (requirement !== null) {
    const words = document.createElement("span");
    words.className = "choice-requirement";
    words.dataset.requirementFor = `${nodeId}/${index}`;
    words.textContent = requirement.words === null ? "Studio cannot put this requirement in words." : `Requires: ${requirement.words}`;
    const take = document.createElement("button");
    take.type = "button";
    take.textContent = "Remove requirement";
    take.dataset.removeRequirement = String(index);
    take.addEventListener("click", () => structural((now) => ({ edit: removeRequirement(now, nodeId, index) })));
    wrapper.append(words, take);
  }
  return wrapper;
}

function showFindings(result: CheckResult): void {
  const shown = displayed(result.findings);
  const { errors, warnings } = countBySeverity(shown);
  show("opened", `${campaign === null ? "" : (campaign.path ?? "New campaign")}: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}.`, shown);
  updateTitle();
  renderPlaytest();
}

/** Starts a playtest of the current revision, replacing any running one. Only a checked revision with no error starts (invariant 12). */
async function startPlaytest(): Promise<void> {
  if (playing || !canStartPlaytest(campaign, currentFindings) || campaign === null) return;
  const { document: started, revision } = campaign;
  await playtestCall(() => window.studio.startPlaytest(started, revision), (view) => {
    playtestStart++;
    playtest = { view, strings: started.strings, world: started.campaign.kindId === "world-graph" };
  });
}

async function act(actionId: string, params?: ActionParams): Promise<void> {
  if (playing || playtest === null) return;
  await playtestCall(() => window.studio.playtestAct(actionId, params), (view) => {
    if (playtest !== null) playtest = { ...playtest, view };
  });
}

async function reportResult(): Promise<void> {
  const pending = playtest?.view.pending ?? null;
  if (playing || pending === null) return;
  const report = buildReport(pending, readResultForm(pending));
  await playtestCall(() => window.studio.playtestReport(report), (view) => {
    if (playtest !== null) playtest = { ...playtest, view };
  });
}

async function stopPlaytest(): Promise<void> {
  if (playtest === null) return;
  endPlaytest("Playtest stopped.");
  await window.studio.stopPlaytest();
}

/** Runs one playtest call. A refused action keeps the playtest; any other failure ends it. */
async function playtestCall(call: () => Promise<Result<PlaytestView, StudioError>>, done: (view: PlaytestView) => void): Promise<void> {
  const generation = ++playtestGeneration;
  playing = true;
  renderPlaytest();
  let result: Result<PlaytestView, StudioError>;
  try {
    result = await call();
  } catch (error) {
    result = { ok: false, error: { kind: "playtest", error: { kind: "engine-failed", message: error instanceof Error ? error.message : String(error) } } };
  }
  if (generation !== playtestGeneration) return;
  playing = false;
  if (result.ok) {
    playtestMessage = "";
    done(result.value);
  } else if (result.error.kind === "playtest" && result.error.error.kind === "action-refused") {
    playtestMessage = describeStudioError(result.error);
  } else {
    endPlaytest(describeStudioError(result.error));
    return;
  }
  renderPlaytest();
}

function endPlaytest(message: string): void {
  playtestGeneration++;
  playtest = null;
  playing = false;
  playtestMessage = message;
  renderPlaytest();
}

function renderPlaytest(): void {
  // A batch, like a playtest, starts only for a checked revision without errors (invariant 12).
  balanceView.update(campaign, canStartPlaytest(campaign, currentFindings));
  assistantView.update(campaign, selected);
  startButton.disabled = playing || !canStartPlaytest(campaign, currentFindings);
  startButton.textContent = playtest === null ? "Start playtest" : "Restart playtest";
  stopButton.disabled = playtest === null;
  if (playtest === null) {
    pane.dataset.state = playing ? "starting" : "idle";
    delete pane.dataset.revision;
    delete pane.dataset.seed;
    delete pane.dataset.stale;
    playText.textContent = "";
    playActions.replaceChildren();
    resultForm.replaceChildren();
    resultForm.hidden = true;
    tickControls.hidden = true;
    playStatus.textContent = playtestMessage;
    return;
  }
  tickControls.hidden = !playtest.world;
  advanceButton.disabled = playing || playtest.view.scene.status !== "active";
  const { view, strings } = playtest;
  const stale = isStale(view, campaign);
  pane.dataset.state = view.scene.status;
  pane.dataset.revision = String(view.revision);
  pane.dataset.seed = view.seed;
  pane.dataset.stale = String(stale);
  const parts = [`Revision ${view.revision}, seed ${view.seed}`];
  if (stale) parts.push("Stale: the campaign has changed since this playtest started. Restart to play the new revision.");
  if (playtestMessage !== "") parts.push(playtestMessage);
  playStatus.textContent = parts.join(" · ");
  if (playText.textContent !== view.text) playText.textContent = view.text;
  playActions.replaceChildren(
    ...view.scene.actions.map((action) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.actionId = action.id;
      button.textContent = resolveKey(strings, action.labelKey);
      button.disabled = playing || !action.available;
      if (action.reasonKey !== undefined) button.title = resolveKey(strings, action.reasonKey);
      button.addEventListener("click", () => void act(action.id));
      return button;
    }),
  );
  renderResultForm(view.pending);
}

/** The form for the result the game waits on: one field per declared value, starting at the lowest the declaration allows. */
function renderResultForm(pending: PendingResult | null): void {
  if (pending === null) {
    resultForm.replaceChildren();
    resultForm.hidden = true;
    return;
  }
  // Rebuilt only for a new wait, so a value being typed survives a refused report. A wait is its
  // playtest's start generation, result and ticket: a restart can wait on the same ticket again.
  const wait = `${playtestStart}:${pending.resultId}:${pending.ticket}`;
  if (resultForm.dataset.wait === wait && !resultForm.hidden) {
    for (const control of resultForm.querySelectorAll<HTMLButtonElement>("button")) control.disabled = playing;
    return;
  }
  resultForm.dataset.wait = wait;
  resultForm.dataset.resultId = pending.resultId;
  const heading = document.createElement("p");
  heading.textContent = `The game waits on the result "${pending.resultId}". Report how it ended:`;
  const rows = Object.entries(pending.values).map(([name, decl]) => {
    const wrapper = document.createElement("label");
    const caption = document.createElement("span");
    caption.textContent = name;
    let input: HTMLInputElement | HTMLSelectElement;
    if (decl.type === "enum") {
      input = document.createElement("select");
      for (const value of decl.values) input.append(new Option(value, value));
    } else {
      input = document.createElement("input");
      if (decl.type === "int") {
        input.type = "number";
        input.min = String(decl.min);
        input.max = String(decl.max);
        input.step = "1";
        input.value = String(initialValue(decl));
      } else {
        input.type = "checkbox";
      }
    }
    input.dataset.valueName = name;
    wrapper.append(caption, input);
    return wrapper;
  });
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.textContent = "Report result";
  submit.disabled = playing;
  resultForm.replaceChildren(heading, ...rows, submit);
  resultForm.hidden = false;
}

function readResultForm(pending: PendingResult): Record<string, string | boolean> {
  const inputs: Record<string, string | boolean> = {};
  for (const name of Object.keys(pending.values)) {
    const control = resultForm.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-value-name="${CSS.escape(name)}"]`);
    if (control === null) continue;
    inputs[name] = control instanceof HTMLInputElement && control.type === "checkbox" ? control.checked : control.value;
  }
  return inputs;
}

/** The window opens a campaign on its start scenario's map view, with nothing picked up. */
function resetMap(open: OpenCampaign): void {
  const views = maps(open.document);
  mapView = views[initialView(views, open.document)] ?? null;
  mapSelected = null;
  edgeFrom = null;
  moving = null;
  heldMapEdit = null;
  mapShared.hidden = true;
  detailsShape = "";
}

function currentMapIndex(): number {
  return campaign === null ? 0 : sameView(maps(campaign.document), mapView);
}

/** Shows another map view. Nothing in the document changes (invariant 19). */
function showMapView(view: MapProjection | null): void {
  mapView = view;
  mapSelected = null;
  edgeFrom = null;
  moving = null;
  heldMapEdit = null;
  mapShared.hidden = true;
  renderMap();
}

/** Opens the map view that shows `pointer`, the current one if it does, with its cell selected. */
function revealInMap(pointer: string): void {
  if (campaign === null) return;
  const views = maps(campaign.document);
  const found = findingCell(views, pointer, currentMapIndex());
  if (found === null) return;
  showMapView(views[found.view] ?? null);
  mapTool.value = "select";
  mapSelected = found.cell;
  renderMap();
  mapSection.scrollIntoView({ block: "nearest" });
}

function missingMap(view: MapProjection): boolean {
  return view.scenarioAt !== null && view.at === `${view.scenarioAt}/mapId`;
}

/**
 * A change to the map itself. On a map other scenarios share it is held, and the author is told which
 * scenarios it reaches, until they apply it. Placements belong to one scenario and never wait.
 */
function mapEdit(make: (open: OpenCampaign) => { readonly edit: Edit; readonly then?: () => void }): void {
  const others = mapView === null ? [] : otherScenarios(mapView);
  if (others.length === 0) {
    structural(make);
    return;
  }
  if (saving) {
    afterSave.push(() => mapEdit(make));
    return;
  }
  if (campaign === null) return;
  const trial = applyEdit(campaign, make(campaign).edit);
  if (trial.ok && unchanged(campaign, trial.value)) return;
  heldMapEdit = make;
  mapSharedMessage.textContent = `This changes map ${mapView?.mapId ?? ""}, which ${others.join(", ")} also ${others.length === 1 ? "uses" : "use"}.`;
  mapShared.dataset.scenarios = others.join(" ");
  mapShared.hidden = false;
}

function dropHeldEdit(): void {
  heldMapEdit = null;
  mapShared.hidden = true;
}

/** A click on a cell: what it does is the current tool's. */
function mapCell(cell: Cell): void {
  const view = mapView;
  if (campaign === null || view === null || missingMap(view)) return;
  const rotation = Number(mapRotation.value) as Rotation;
  const definition = mapDefinition.value;
  const scenarioId = view.scenarioId;
  switch (mapTool.value) {
    case "select":
      mapSelected = cell;
      renderMap();
      return;
    case "building":
    case "scenery": {
      const layer = mapTool.value;
      if (scenarioId === null || definition === "") return;
      structural((open) => ({ edit: placeItem(open.document, scenarioId, layer, definition, cell, rotation, mapOpen.checked) }));
      return;
    }
    case "move": {
      if (moving === null) {
        moving = placementsAt(view, cell)[0]?.at ?? null;
        renderMap();
        return;
      }
      const at = moving;
      const placement = view.placements.find((entry) => entry.at === at);
      moving = null;
      if (placement === undefined) {
        renderMap();
        return;
      }
      structural((open) => ({ edit: moveItem(open.document, at, cell, placement.rotation) }));
      return;
    }
    case "terrain":
      if (definition !== "") mapEdit((open) => ({ edit: paintTerrain(open.document, view.mapId, [cell], definition) }));
      return;
    case "spawn":
      mapEdit((open) => ({ edit: toggleSpawn(open.document, view.mapId, cell) }));
      return;
    case "exit":
      mapEdit((open) => ({ edit: toggleExit(open.document, view.mapId, cell) }));
      return;
    case "zone": {
      // Zones are chosen by id: a position names another zone once one before it is removed.
      const zone = view.zones.find((entry) => entry.id === definition);
      if (zone !== undefined) {
        mapEdit((open) => ({ edit: setZone(open.document, zone.at, { cells: toggledCells(zone, cell) }) }));
        return;
      }
      const zoneId = newZoneId(view);
      mapEdit((open) => ({
        edit: addZone(open.document, view.mapId, zoneId, zoneId, [cell]),
        then: () => {
          mapDefinition.value = zoneId;
        },
      }));
      return;
    }
    case "edge": {
      if (view.topology !== "explicit") return;
      if (edgeFrom === null) {
        edgeFrom = cell;
        renderMap();
        return;
      }
      const from = edgeFrom;
      edgeFrom = null;
      mapEdit((open) => ({ edit: addEdge(open.document, view.mapId, from, cell, 1, true) }));
      renderMap();
      return;
    }
  }
}

/** Draws the map section from the current revision: the view selector, the tool's choices, the grid and the details. */
function renderMap(): void {
  const views = campaign === null ? [] : maps(campaign.document);
  mapSection.hidden = views.length === 0;
  if (views.length === 0 || campaign === null) {
    mapView = null;
    mapCanvas.render(null, null, null);
    return;
  }
  const index = sameView(views, mapView);
  const view = views[index] ?? null;
  mapView = view;
  mapViewSelect.replaceChildren(...views.map((entry, i) => new Option(viewLabel(entry), String(i))));
  mapViewSelect.value = String(index);
  if (view === null) return;
  mapSection.dataset.scenario = view.scenarioId ?? "";
  mapSection.dataset.mapId = view.mapId;

  // Studio offers what exists (invariant 20): the choices are the document's own ids.
  const tool = mapTool.value;
  const previous = mapDefinition.value;
  const choices: [string, string][] =
    tool === "building" || tool === "scenery" || tool === "terrain"
      ? definitionIds(campaign.document, tool).map((id) => [id, id])
      : tool === "zone"
        ? [...view.zones.map((zone): [string, string] => [zone.id, zone.name === "" ? zone.id : `${zone.id}: ${zone.name}`]), ["", "New zone"]]
        : [];
  mapDefinition.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
  if (choices.some(([value]) => value === previous)) mapDefinition.value = previous;
  mapDefinitionLabel.hidden = choices.length === 0;
  const placing = (tool === "building" || tool === "scenery") && view.scenarioId !== null;
  mapRotation.disabled = !placing;
  mapOpen.disabled = tool !== "building" || view.scenarioId === null;
  mapTopology.textContent = view.topology === "explicit" ? "Make orthogonal" : "Make explicit";
  mapTopology.disabled = missingMap(view);

  const notes: string[] = [];
  if (missingMap(view)) notes.push(`Map ${view.mapId} is not in the campaign.`);
  const others = otherScenarios(view);
  if (others.length > 0) notes.push(`Map ${view.mapId} is also used by ${others.join(", ")}.`);
  if (view.scenarioId === null && (tool === "building" || tool === "scenery" || tool === "move")) notes.push("No scenario uses this map, so nothing stands on it.");
  if (tool === "edge" && view.topology !== "explicit") notes.push("Edges are drawn on an explicit map only.");
  if (tool === "edge" && edgeFrom !== null) notes.push(`Edge from (${edgeFrom.x}, ${edgeFrom.y}): choose the cell it goes to.`);
  if (tool === "move" && moving !== null) notes.push(`Moving ${view.placements.find((entry) => entry.at === moving)?.definitionId ?? ""}: choose its new cell.`);
  mapNote.textContent = notes.join(" ");

  mapCanvas.render(view, tool === "select" ? mapSelected : null, edgeFrom);
  renderMapDetails(view);
}

/** The selected cell's placements, zones and edges, each with the fields that change it. */
function renderMapDetails(view: MapProjection): void {
  const cell = mapTool.value === "select" ? mapSelected : null;
  const placements = cell === null ? [] : placementsAt(view, cell);
  const zones = cell === null ? [] : zonesAt(view, cell);
  const edges = cell === null ? [] : view.edges.filter((edge) => edge.from.x === cell.x && edge.from.y === cell.y);
  const shape = JSON.stringify([
    view.at,
    view.scenarioAt,
    cell,
    cell === null ? null : view.terrain[cell.y]?.[cell.x],
    placements,
    zones.map(({ name: _name, ...zone }) => zone),
    edges,
  ]);
  if (shape === detailsShape) {
    for (const [at, field] of mapFields) {
      const text = campaign === null ? "" : textAt(campaign.document, at);
      if (field.value !== text && document.activeElement !== field) field.value = text;
    }
    return;
  }
  detailsShape = shape;
  mapFields.clear();
  const sets: HTMLElement[] = [];
  if (cell !== null) {
    const heading = document.createElement("h3");
    heading.textContent = `Cell (${cell.x}, ${cell.y}): ${view.terrain[cell.y]?.[cell.x] ?? ""}`;
    sets.push(heading);
  }
  for (const placement of placements) {
    const set = fieldset(`${placement.layer} ${placement.definitionId}${placement.footprint === null ? " (unknown definition)" : ""}`, placement.at);
    const rotation = document.createElement("select");
    for (const value of [0, 90, 180, 270]) rotation.append(new Option(String(value), String(value)));
    rotation.value = String(placement.rotation);
    rotation.dataset.field = "rotation";
    rotation.addEventListener("change", () =>
      structural((open) => ({ edit: moveItem(open.document, placement.at, placement.cell, Number(rotation.value) as Rotation) })),
    );
    set.append(labelled("Rotation", rotation));
    if (placement.open !== null) {
      const open = checkbox(placement.open, "open");
      open.addEventListener("change", () => structural((doc) => ({ edit: setItemOpen(doc.document, placement.at, open.checked) })));
      set.append(labelled("Opens", open));
    }
    set.append(button("Remove", "remove", () => structural((doc) => ({ edit: removeItem(doc.document, placement.at) }))));
    sets.push(set);
  }
  for (const zone of zones) {
    const set = fieldset(`Zone ${zone.id}`, zone.at);
    for (const [field, caption] of [["nameKey", "Name"], ["descriptionKey", "Description"]] as const) {
      const at = `${zone.at}/text/${field}`;
      const input = document.createElement("input");
      input.dataset.at = at;
      input.value = campaign === null ? "" : textAt(campaign.document, at);
      // The zone's text is the map's: on a shared map it waits for Apply like any other map change.
      input.addEventListener("change", () => mapEdit((open) => ({ edit: setText(open.document, at, input.value) })));
      mapFields.set(at, input);
      set.append(labelled(caption, input));
    }
    const radius = number(zone.serviceRadius, "serviceRadius");
    radius.addEventListener("change", () => mapEdit((open) => ({ edit: setZone(open.document, zone.at, { serviceRadius: Number(radius.value) }) })));
    const capacity = number(zone.maxOccupancy, "maxOccupancy");
    capacity.placeholder = "no limit";
    capacity.addEventListener("change", () =>
      mapEdit((open) => ({ edit: setZone(open.document, zone.at, { maxOccupancy: capacity.value === "" ? null : Number(capacity.value) }) })),
    );
    set.append(labelled("Service radius", radius), labelled("Capacity", capacity));
    set.append(button("Remove zone", "remove", () => mapEdit((open) => ({ edit: removeZone(open, zone.at) }))));
    sets.push(set);
  }
  for (const edge of edges) {
    const set = fieldset(`Edge to (${edge.to.x}, ${edge.to.y})`, edge.at);
    const cost = number(edge.edgeCost, "edgeCost");
    cost.addEventListener("change", () => mapEdit((open) => ({ edit: setEdge(open.document, edge.at, { edgeCost: Number(cost.value) }) })));
    const allowed = checkbox(edge.allowed, "allowed");
    allowed.addEventListener("change", () => mapEdit((open) => ({ edit: setEdge(open.document, edge.at, { allowed: allowed.checked }) })));
    set.append(labelled("Cost", cost), labelled("Allowed", allowed));
    set.append(button("Remove edge", "remove", () => mapEdit((open) => ({ edit: removeEdge(open.document, edge.at) }))));
    sets.push(set);
  }
  mapDetails.replaceChildren(...sets);

  function fieldset(legend: string, at: string): HTMLFieldSetElement {
    const set = document.createElement("fieldset");
    set.dataset.at = at;
    const caption = document.createElement("legend");
    caption.textContent = legend;
    set.append(caption);
    return set;
  }
  function labelled(caption: string, control: HTMLElement): HTMLLabelElement {
    const wrapper = document.createElement("label");
    wrapper.append(`${caption} `, control);
    return wrapper;
  }
  function checkbox(checked: boolean, field: string): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    input.dataset.field = field;
    return input;
  }
  function number(value: number | null, field: string): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "number";
    input.min = "0";
    input.value = value === null ? "" : String(value);
    input.dataset.field = field;
    return input;
  }
  function button(text: string, field: string, click: () => void): HTMLButtonElement {
    const control = document.createElement("button");
    control.type = "button";
    control.textContent = text;
    control.dataset.field = field;
    control.addEventListener("click", click);
    return control;
  }
}

function updateTitle(): void {
  document.title = windowTitle({ path: campaign?.path ?? null, dirty: campaign?.dirty ?? false, findings: currentFindings });
  // Which revision the window shows, for a test to see that something was or was not an edit.
  if (campaign === null) delete document.body.dataset.revision;
  else document.body.dataset.revision = String(campaign.revision);
}

/** The findings to list: the check's, and the layout and recovery warnings while they stand. */
function displayed(findings: readonly Finding[]): readonly Finding[] {
  return [...findings, ...[layoutWarning, recoveryWarning, restoreWarning].filter((warning): warning is Finding => warning !== null)];
}

function show(state: string, message: string, findings: readonly Finding[]): void {
  status.dataset.state = state;
  status.textContent = message;
  list.replaceChildren(...findings.map(row));
}

function row(finding: Finding): HTMLLIElement {
  const item = document.createElement("li");
  item.dataset.stage = finding.stage;
  item.dataset.severity = finding.severity;
  if (finding.code !== null) item.dataset.code = finding.code;
  const label = document.createElement("span");
  label.className = "label";
  label.textContent = `${finding.severity} · ${finding.stage}${finding.code === null ? "" : ` · ${finding.code}`}`;
  // A finding in a story node is a button: clicking it selects the node and reveals its form. One in a
  // map or a placement opens a map view that shows it, with its cell selected. One in a simulation's or a
  // world's row or settings shows that row and focuses the field it names (S15.5, S14.4).
  const nodeId = storyNodeOf(finding);
  const pointer = finding.location?.pointer;
  const inMap = nodeId === null && pointer !== undefined && campaign !== null ? findingCell(maps(campaign.document), pointer, currentMapIndex()) : null;
  const inTable = nodeId === null && inMap === null && pointer !== undefined && tableView.shows(pointer);
  const message = document.createElement(nodeId === null && inMap === null && !inTable ? "span" : "button");
  message.className = "message";
  message.textContent = finding.message;
  if (message instanceof HTMLButtonElement && nodeId !== null) {
    message.type = "button";
    message.dataset.nodeId = nodeId;
    message.addEventListener("click", () => select(nodeId, true));
  } else if (message instanceof HTMLButtonElement && pointer !== undefined && inTable) {
    message.type = "button";
    message.dataset.tableAt = pointer;
    message.addEventListener("click", () => tableView.reveal(pointer));
  } else if (message instanceof HTMLButtonElement && pointer !== undefined) {
    message.type = "button";
    message.dataset.mapAt = pointer;
    message.addEventListener("click", () => revealInMap(pointer));
  }
  item.append(label, message);
  return item;
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The page has no #${id}`);
  return found as T;
}

import { applyEdit, markSaved, openCampaign, redo, setText, undo } from "../document/index.js";
import type {
  CheckResult,
  Finding,
  MenuCommand,
  OpenCampaign,
  OpenedCampaign,
  PendingResult,
  PlaytestView,
  Result,
  StudioApi,
  StudioError,
} from "../shared/contract.js";
import { createCheckScheduler } from "./checks.js";
import { storyTextFields, textAt } from "./fields.js";
import { countBySeverity, describeStudioError } from "./findings.js";
import { buildReport, canStartPlaytest, initialValue, isStale, resolveKey } from "./playtest.js";
import { windowTitle } from "./title.js";

declare global {
  interface Window {
    readonly studio: StudioApi;
  }
}

const openButton = element<HTMLButtonElement>("open");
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

/** The open campaign. It changes only through `document`'s functions (invariant 3). */
let campaign: OpenCampaign | null = null;
/** The findings for `campaign.revision`, or null while that revision has not been checked. */
let currentFindings: readonly Finding[] | null = null;
/** Every text field on the page, by the pointer of the key it edits. */
const fields = new Map<string, HTMLInputElement | HTMLTextAreaElement>();
let saving = false;
/** Changes asked for while a save is in flight. They run once it returns, so the revision a save wrote is still current when it is marked saved. */
const afterSave: (() => void)[] = [];

/** The running playtest, with the strings of the revision it started from, which label its actions. */
let playtest: { readonly view: PlaytestView; readonly strings: Readonly<Record<string, string>> } | null = null;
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

openButton.addEventListener("click", () => void openFromDialog());
startButton.addEventListener("click", () => void startPlaytest());
stopButton.addEventListener("click", () => void stopPlaytest());
resultForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void reportResult();
});
window.studio.onMenuCommand((command) => void onMenu(command));

async function onMenu(command: MenuCommand): Promise<void> {
  if (saving && (command === "undo" || command === "redo")) {
    afterSave.push(() => void onMenu(command));
    return;
  }
  switch (command) {
    case "open":
      return openFromDialog();
    case "save":
      return save();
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
    render(opened as Result<OpenedCampaign, StudioError>);
  } catch (error) {
    show("rejected", `Studio could not open the file: ${error instanceof Error ? error.message : String(error)}`, []);
  } finally {
    openButton.disabled = false;
  }
}

function render(opened: Result<OpenedCampaign, StudioError>): void {
  if (!opened.ok) {
    const findings = opened.error.kind === "not-a-campaign" ? opened.error.findings : [];
    show("rejected", describeStudioError(opened.error), findings);
    return;
  }
  const { path, document, digest, findings } = opened.value;
  checks.dispose();
  campaign = openCampaign(path, document, digest);
  currentFindings = findings.findings;
  // The shell stopped the window's playtest when it opened this file.
  endPlaytest("");
  buildEditor(campaign);
  showFindings(findings);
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
    show("rejected", `Studio could not change ${applied.error.path}: ${applied.error.kind}`, currentFindings ?? []);
    return;
  }
  changed(applied.value);
}

/** The campaign moved to another revision: show it, and check it once the edits stop. */
function changed(next: OpenCampaign): void {
  campaign = next;
  currentFindings = null;
  for (const [at, field] of fields) {
    const text = textAt(next.document, at);
    if (field.value !== text) field.value = text;
  }
  status.dataset.state = "checking";
  status.textContent = `${next.path ?? "New campaign"}: checking…`;
  updateTitle();
  renderPlaytest();
  checks.edited(next.revision);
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
  if (!result.ok || !checks.isCurrent(result.value.revision) || campaign?.document !== asked) return;
  currentFindings = result.value.findings;
  showFindings(result.value);
}

async function save(): Promise<void> {
  if (campaign === null || saving) return;
  saving = true;
  const { document, revision } = campaign;
  try {
    const saved = await window.studio.save(document, revision, false);
    if (!saved.ok) {
      show("rejected", describeStudioError(saved.error), currentFindings ?? []);
      return;
    }
    // Nothing changes the campaign while saving, so the revision written is still current.
    if (campaign.revision === saved.value.revision) campaign = markSaved(campaign, saved.value.path, saved.value.digest);
    updateTitle();
  } finally {
    saving = false;
    // Edits made while saving apply now, after the save: they leave the window dirty.
    for (const change of afterSave.splice(0)) change();
  }
}

function buildEditor(open: OpenCampaign): void {
  fields.clear();
  const sections = storyTextFields(open.document).map(({ nodeId, fields: nodeFields }) => {
    const section = document.createElement("section");
    section.dataset.nodeId = nodeId;
    const heading = document.createElement("h2");
    heading.textContent = nodeId;
    section.append(heading);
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
    }
    return section;
  });
  editor.replaceChildren(...sections);
  updateTitle();
}

function showFindings(result: CheckResult): void {
  const { errors, warnings } = countBySeverity(result.findings);
  show("opened", `${campaign?.path ?? ""}: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}.`, result.findings);
  updateTitle();
  renderPlaytest();
}

/** Starts a playtest of the current revision, replacing any running one. Only a checked revision with no error starts (invariant 12). */
async function startPlaytest(): Promise<void> {
  if (playing || !canStartPlaytest(campaign, currentFindings) || campaign === null) return;
  const { document: started, revision } = campaign;
  await playtestCall(() => window.studio.startPlaytest(started, revision), (view) => {
    playtestStart++;
    playtest = { view, strings: started.strings };
  });
}

async function act(actionId: string): Promise<void> {
  if (playing || playtest === null) return;
  await playtestCall(() => window.studio.playtestAct(actionId), (view) => {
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
    playStatus.textContent = playtestMessage;
    return;
  }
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

function updateTitle(): void {
  document.title = windowTitle({ path: campaign?.path ?? null, dirty: campaign?.dirty ?? false, findings: currentFindings });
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
  const message = document.createElement("span");
  message.className = "message";
  message.textContent = finding.message;
  item.append(label, message);
  return item;
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The page has no #${id}`);
  return found as T;
}

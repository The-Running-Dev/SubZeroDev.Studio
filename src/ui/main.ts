import { applyEdit, markSaved, openCampaign, redo, setText, undo } from "../document/index.js";
import type { CheckResult, Finding, MenuCommand, OpenCampaign, OpenedCampaign, Result, StudioApi, StudioError } from "../shared/contract.js";
import { createCheckScheduler } from "./checks.js";
import { storyTextFields, textAt } from "./fields.js";
import { countBySeverity, describeStudioError } from "./findings.js";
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

/** The open campaign. It changes only through `document`'s functions (invariant 3). */
let campaign: OpenCampaign | null = null;
/** The findings for `campaign.revision`, or null while that revision has not been checked. */
let currentFindings: readonly Finding[] | null = null;
/** Every text field on the page, by the pointer of the key it edits. */
const fields = new Map<string, HTMLInputElement | HTMLTextAreaElement>();
let saving = false;
/** Changes asked for while a save is in flight. They run once it returns, so the revision a save wrote is still current when it is marked saved. */
const afterSave: (() => void)[] = [];

const checks = createCheckScheduler((revision) => void check(revision), {
  setTimeout: (run, milliseconds) => window.setTimeout(run, milliseconds),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
});

openButton.addEventListener("click", () => void openFromDialog());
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

import type { Finding, OpenedCampaign, Result, StudioApi, StudioError } from "../shared/contract.js";
import { countBySeverity, describeStudioError } from "./findings.js";

declare global {
  interface Window {
    readonly studio: StudioApi;
  }
}

const openButton = element<HTMLButtonElement>("open");
const status = element<HTMLParagraphElement>("status");
const list = element<HTMLUListElement>("findings");

openButton.addEventListener("click", () => {
  void (async () => {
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
  })();
});

function render(opened: Result<OpenedCampaign, StudioError>): void {
  if (!opened.ok) {
    const findings = opened.error.kind === "not-a-campaign" ? opened.error.findings : [];
    show("rejected", describeStudioError(opened.error), findings);
    return;
  }
  const { path, findings } = opened.value;
  const { errors, warnings } = countBySeverity(findings.findings);
  show("opened", `${path}: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}.`, findings.findings);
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

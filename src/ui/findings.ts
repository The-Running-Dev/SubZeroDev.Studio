// Pure presentation helpers for the findings window: no DOM, so they are unit-tested under Node.
import { STORY_GRAPH_ID } from "../document/graph.js";
import type { AssistantError, BalanceError, FileError, Finding, StudioError } from "../shared/contract.js";
import { describePlaytestError } from "./playtest.js";

/**
 * True when the schema rejected the document's `formatVersion` because it is below 2. The schema
 * check appends the value it found to a `const` failure, which is how a format-1 file is told
 * apart from one with no version at all.
 */
export function predatesFormat2(findings: readonly Finding[]): boolean {
  return findings.some((finding) => {
    if (finding.stage !== "schema" || finding.code !== "const" || finding.location?.pointer !== "/formatVersion") return false;
    const found = /\(found (-?\d+(?:\.\d+)?)\)$/.exec(finding.message);
    return found !== null && Number(found[1]) < 2;
  });
}

/** The story node a finding's location is in, which clicking the finding selects; null for any other location. */
export function storyNodeOf(finding: Finding): string | null {
  const location = finding.location;
  return location?.graphId === STORY_GRAPH_ID && location.nodeId !== undefined ? location.nodeId : null;
}

export function describeFileError(error: FileError): string {
  switch (error.kind) {
    case "not-found":
      return `${error.path} was not found.`;
    case "access-denied":
      return `Studio may not read ${error.path}.`;
    case "busy":
      return `${error.path} is in use by another program.`;
    case "not-json":
      return `${error.path} is not JSON: line ${error.line}, column ${error.column}: ${error.message}`;
    case "changed-on-disk":
      return `${error.path} changed on disk.`;
    case "no-space":
      return `There is no space left to write ${error.path}.`;
    case "io":
      return `${error.path} could not be read (${error.code}).`;
  }
}

/** The headline for a failed open. A format-1 file is named as such, as the design's failure table asks. */
export function describeStudioError(error: StudioError): string {
  switch (error.kind) {
    case "file":
      return describeFileError(error.error);
    case "not-a-campaign": {
      if (predatesFormat2(error.findings)) return "This file predates campaign format 2. Studio opens format 2 campaigns only.";
      const internal = error.findings.find((finding) => finding.stage === "internal" && finding.severity === "error");
      return internal ? `Studio could not check this file: ${internal.message}` : "This file is not a campaign Studio can open.";
    }
    case "already-open":
      return `${error.path} is already open in another window.`;
    case "playtest":
      return describePlaytestError(error.error);
    case "balance":
      return describeBalanceError(error.error);
    case "assistant":
      return describeAssistantError(error.error);
  }
}

const BAD_ANSWERS = {
  "cut-short": "The model's answer was cut short, so it could not be used. Ask again.",
  "not-in-form": "The model's answer was not in the form Studio needs, so it could not be used. Ask again.",
  "unknown-target": "The model named text it was not allowed to change, or named it twice, so its answer could not be used. Ask again.",
} as const;

function describeAssistantError(error: AssistantError): string {
  switch (error.kind) {
    case "not-local":
      return error.what === "address"
        ? "Studio asks a model server on this computer only: use an http address on 127.0.0.1, localhost or [::1]."
        : "This model runs on another computer, so Studio will not use it. Choose a model that runs on this one.";
    case "unreachable":
      return `No model server answered at ${error.address}. Start one on this computer, or correct the address.`;
    case "no-model":
      return error.model === null ? "Choose a model first." : `The model server has no model named ${error.model}.`;
    case "too-large":
      return "This scene and its message are too long for the assistant. Shorten the message or the scene, or pick fewer variables.";
    case "busy":
      return "A question is already waiting in this window.";
    case "cancelled":
      return "Cancelled. Nothing was changed.";
    case "timeout":
      return "The model stopped answering, so the question ended. Nothing was changed.";
    case "bad-answer":
      return BAD_ANSWERS[error.reason];
    case "server":
      return `The model server answered ${error.status}: ${error.message}`;
  }
}

function describeBalanceError(error: BalanceError): string {
  switch (error.kind) {
    case "not-valid":
      return "The campaign has errors, so no batch started. Fix them and start again.";
    case "bad-setup":
      return `The batch was not started: "${error.field}" is outside its limits.`;
    case "busy":
      return "A batch is already running in this window. Start again when it ends.";
    case "engine-failed":
      return `The engine failed, so the batch ended: ${error.message}`;
    case "process-lost":
      return "The batch's process stopped before it finished. The runs received are kept; start it again.";
  }
}

export function countBySeverity(findings: readonly Finding[]): { errors: number; warnings: number } {
  let errors = 0;
  for (const finding of findings) if (finding.severity === "error") errors++;
  return { errors, warnings: findings.length - errors };
}

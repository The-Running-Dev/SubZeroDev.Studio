// Pure rules for the playtest pane: no DOM, so they are unit-tested under Node.
import type { Finding, OpenCampaign, PendingResult, PlaytestError, PlaytestView, ResultReport } from "../shared/contract.js";

type ValueDecl = PendingResult["values"][string];

/** A playtest may start only for a revision that has been checked and holds no error (invariant 12, which `shell` also enforces). */
export function canStartPlaytest(campaign: OpenCampaign | null, findings: readonly Finding[] | null): boolean {
  return campaign !== null && findings !== null && !findings.some((finding) => finding.severity === "error");
}

/** The playtest runs on the revision it started from; an edit since makes it stale until restarted. */
export function isStale(view: PlaytestView, campaign: OpenCampaign | null): boolean {
  return campaign === null || view.revision !== campaign.revision;
}

/** The text a key stands for in the document the playtest started from, or the key itself when it has none. */
export function resolveKey(strings: Readonly<Record<string, string>>, key: string): string {
  return strings[key] ?? key;
}

/** What a form field starts at: the lowest value the declaration allows. */
export function initialValue(decl: ValueDecl): string | number | boolean {
  switch (decl.type) {
    case "int":
      return decl.min;
    case "bool":
      return false;
    case "enum":
      return decl.values[0] ?? "";
  }
}

/**
 * One form field's input as the value the report carries. A number field gives text, which is
 * sent as an integer when it is one; anything else is sent as typed, for the engine to refuse.
 */
export function reportValue(decl: ValueDecl, input: string | boolean): string | number | boolean {
  if (decl.type === "int" && typeof input === "string" && /^-?\d+$/.test(input.trim())) return Number(input.trim());
  return input;
}

/** The report a filled form makes, in the order the result declares its values. */
export function buildReport(pending: PendingResult, inputs: Readonly<Record<string, string | boolean>>): ResultReport {
  const values: Record<string, string | number | boolean> = {};
  for (const [name, decl] of Object.entries(pending.values)) {
    const input = inputs[name];
    values[name] = input === undefined ? initialValue(decl) : reportValue(decl, input);
  }
  return { resultId: pending.resultId, ticket: pending.ticket, values };
}

export function describePlaytestError(error: PlaytestError): string {
  switch (error.kind) {
    case "not-valid":
      // A check that could not finish is an error too; say why rather than blame the campaign.
      {
        const unfinished = error.findings.find((finding) => finding.stage === "internal");
        if (unfinished) return `The check could not finish, so the campaign cannot be played: ${unfinished.message}`;
      }
      return "The campaign has errors, so it cannot be played. Fix them and start again.";
    case "no-playtest":
      return "No playtest is running. Start one.";
    case "action-refused": {
      const reasons = error.result.errors.map((issue) => (issue.path === undefined ? issue.code : `${issue.code} at ${issue.path}`));
      return `The engine refused that: ${reasons.length > 0 ? reasons.join("; ") : "no reason given"}. The playtest continues.`;
    }
    case "engine-failed":
      return `The engine failed, so the playtest ended: ${error.message}`;
    case "host-unavailable":
      return "The engine host is not running, so playtests and checks are not running.";
  }
}

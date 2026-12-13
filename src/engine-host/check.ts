import {
  buildValidatedContentRegistry,
  fromPortable,
  simulationKind,
  storyGraphKind,
  worldGraphKind,
  type KindRegistry,
  type PortableCampaign,
} from "@the-running-dev/game-engine";
import { checkCampaignReachability, type CampaignCheckReport } from "@the-running-dev/game-engine/authoring";
import { locate } from "../document/locate.js";
import type { CheckResult, Finding, Revision } from "../shared/contract.js";
import type { CampaignSchema } from "./schema.js";

/** The three kinds the engine ships, keyed as its own CLI keys them. */
export const ENGINE_KINDS: KindRegistry = {
  "story-graph": storyGraphKind,
  simulation: simulationKind,
  "world-graph": worldGraphKind,
};

/** One engine `ValidationError` or `ValidationWarning`, as `buildValidatedContentRegistry` returns it. */
interface EngineIssue {
  readonly code: string;
  readonly path?: string;
  readonly details?: unknown;
}

/**
 * The stages in order, each gated on the one before (invariant 10): `schema`, then `engine`, then
 * `reachability` for story graphs. Includes arrive in a later slice, so the `include` stage is not
 * run. Never throws: an exception becomes an `internal` finding carrying its message.
 */
export function checkDocument(schema: CampaignSchema, revision: Revision, document: unknown): CheckResult {
  const schemaFindings = schema.validate(document);
  if (schemaFindings.length > 0) return { revision, findings: schemaFindings, reachability: null };
  const portable = document as PortableCampaign;

  let built;
  try {
    built = fromPortable(portable).built;
  } catch (error) {
    return { revision, findings: [internalFinding(error)], reachability: null };
  }

  const findings: Finding[] = [];
  try {
    const registry = buildValidatedContentRegistry([built], ENGINE_KINDS);
    findings.push(...registry.errors.map((issue) => engineFinding(issue, "error", portable)));
    findings.push(...registry.warnings.map((issue) => engineFinding(issue, "warning", portable)));
    if (registry.errors.length > 0 || !registry.ok) return { revision, findings, reachability: null };
  } catch (error) {
    return { revision, findings: [...findings, internalFinding(error)], reachability: null };
  }

  if (portable.campaign.kindId !== "story-graph") return { revision, findings, reachability: null };
  try {
    const report = checkCampaignReachability(built);
    return { revision, findings: [...findings, ...reachabilityFindings(report, portable)], reachability: report };
  } catch (error) {
    return { revision, findings: [...findings, internalFinding(error)], reachability: null };
  }
}

/** The engine CLI's own description of a validation issue: its code, then where, then its details. */
export function describeEngineIssue(issue: EngineIssue): string {
  const where = issue.path === undefined ? "" : ` at ${issue.path}`;
  const details = issue.details === undefined ? "" : ` ${JSON.stringify(issue.details)}`;
  return `${issue.code}${where}${details}`;
}

/** An engine issue as a finding, located in `document` where its path names one place (`locate`). */
export function engineFinding(issue: EngineIssue, severity: Finding["severity"], document: PortableCampaign): Finding {
  const location = issue.path === undefined ? null : locate(document, issue.path);
  return { stage: "engine", severity, code: issue.code, message: describeEngineIssue(issue), location };
}

/**
 * An unreachable ending or a requirement that can never hold is an error; a verdict the bounded search
 * left `unknown` is a warning. Each is located at the node its ending or choice is on.
 */
export function reachabilityFindings(report: CampaignCheckReport, document: PortableCampaign): Finding[] {
  const findings: Finding[] = [];
  const bound = report.bounded ? ` within the search bound of ${report.exploredStates} states` : "";
  for (const ending of report.endings) {
    if (ending.status === "unreachable") {
      findings.push(reachabilityFinding(document, ending.nodeId, "error", `Ending "${ending.endingId}" at node "${ending.nodeId}" is unreachable.`));
    } else if (ending.status === "unknown") {
      findings.push(reachabilityFinding(document, ending.nodeId, "warning", `Ending "${ending.endingId}" at node "${ending.nodeId}" was not shown reachable${bound}.`));
    }
  }
  for (const choice of report.choiceRequirements) {
    if (choice.status === "unsatisfiable") {
      findings.push(reachabilityFinding(document, choice.nodeId, "error", `Choice "${choice.choiceId}" at node "${choice.nodeId}" has a requirement that can never hold.`));
    } else if (choice.status === "unknown") {
      findings.push(reachabilityFinding(document, choice.nodeId, "warning", `Choice "${choice.choiceId}" at node "${choice.nodeId}" was not shown satisfiable${bound}.`));
    }
  }
  return findings;
}

function reachabilityFinding(document: PortableCampaign, nodeId: string, severity: Finding["severity"], message: string): Finding {
  return { stage: "reachability", severity, code: null, message, location: locate(document, nodeId) };
}

export function internalFinding(error: unknown): Finding {
  const message = error instanceof Error ? error.message : String(error);
  return { stage: "internal", severity: "error", code: null, message, location: null };
}

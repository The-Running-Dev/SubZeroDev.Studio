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
import type { CampaignRef, CheckResult, Finding, IncludeResolution, Location, Revision } from "../shared/contract.js";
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
 * The stages in order, each gated on the one before (invariant 10): `schema`, then `include` for the
 * included campaigns `shell` found, then `engine` over the campaign and every included one, then
 * `reachability` for story graphs, on the campaign as the registry composed it. Never throws: an
 * exception becomes an `internal` finding carrying its message.
 */
export function checkDocument(schema: CampaignSchema, revision: Revision, document: unknown, included: readonly IncludeResolution[] = []): CheckResult {
  const schemaFindings = schema.validate(document);
  if (schemaFindings.length > 0) return { revision, findings: schemaFindings, reachability: null };
  const portable = document as PortableCampaign;

  const includeFindings = included.flatMap((resolution) => includeFinding(schema, portable, resolution));
  if (includeFindings.length > 0) return { revision, findings: includeFindings, reachability: null };
  const modules = included.flatMap((resolution) => (resolution.found ? [resolution.document as PortableCampaign] : []));

  let built;
  let builtModules;
  try {
    built = fromPortable(portable).built;
    builtModules = modules.map((module) => fromPortable(module).built);
  } catch (error) {
    return { revision, findings: [internalFinding(error)], reachability: null };
  }

  const findings: Finding[] = [];
  let composed = built;
  try {
    const registry = buildValidatedContentRegistry([built, ...builtModules], ENGINE_KINDS);
    findings.push(...registry.errors.map((issue) => engineFinding(issue, "error", portable)));
    findings.push(...registry.warnings.map((issue) => engineFinding(issue, "warning", portable)));
    if (registry.errors.length > 0 || !registry.ok || !registry.value) return { revision, findings, reachability: null };
    // A campaign that includes others is only whole once composed; the registry holds it so (reachability's own note).
    const campaign = registry.value.campaigns.get(built.campaign.id);
    if (built.campaign.includes !== undefined && campaign !== undefined) composed = { campaign, strings: registry.value.strings };
  } catch (error) {
    return { revision, findings: [...findings, internalFinding(error)], reachability: null };
  }

  if (portable.campaign.kindId !== "story-graph") return { revision, findings, reachability: null };
  try {
    const report = checkCampaignReachability(composed);
    return { revision, findings: [...findings, ...reachabilityFindings(report, portable)], reachability: report };
  } catch (error) {
    return { revision, findings: [...findings, internalFinding(error)], reachability: null };
  }
}

/**
 * The `include` stage for one included campaign: an error when `files` did not find exactly one file
 * for it, or when the file it found fails the schema. Located at the first include naming it.
 */
function includeFinding(schema: CampaignSchema, document: PortableCampaign, resolution: IncludeResolution): Finding[] {
  const named = `Included campaign "${resolution.ref.id}" ${resolution.ref.version}`;
  let message: string;
  if (!resolution.found) {
    if (resolution.reason === "missing") message = `${named} is missing: no file in the campaign's folder has its id and version.`;
    else if (resolution.reason === "ambiguous") message = `${named} is ambiguous: more than one file in the campaign's folder has its id and version.`;
    else message = `${named} could not be looked for: ${resolution.reason.kind} ${resolution.reason.path}.`;
  } else {
    const failures = schema.validate(resolution.document);
    if (failures.length === 0) return [];
    message = `${named} in ${resolution.path} fails the schema: ${failures.map((failure) => failure.message).join("; ")}`;
  }
  return [{ stage: "include", severity: "error", code: null, message, location: includeLocation(document, resolution.ref) }];
}

function includeLocation(document: PortableCampaign, ref: CampaignRef): Location | null {
  const includes = document.campaign.kindId === "story-graph" ? (document.campaign.includes ?? []) : [];
  const index = includes.findIndex((include) => include.ref.id === ref.id && include.ref.version === ref.version);
  return index < 0 ? null : { pointer: `/campaign/includes/${index}` };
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

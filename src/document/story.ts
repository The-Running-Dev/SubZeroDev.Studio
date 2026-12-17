// The edits that change a story graph's shape: adding and removing scenes and choices, and pointing a
// transition at another scene. Each is one undoable edit that keeps text and keys together
// (invariant 7): a new scene or choice gets its key and its `strings` entry in the same edit, and a
// removal takes with it the keys this window allocated that nothing else still references.
import type { Edit, EndingOutcome, OpenCampaign, PortableCampaign } from "../shared/contract.js";
import { NODES_POINTER } from "./graph.js";
import { allocateKey } from "./index.js";
import { orphanedKey, orphanedKeys, stringPointer } from "./keys.js";
import { escapeToken, valueAt } from "./patch.js";

/** The first of `scene`, `scene-2`, `scene-3`… that no node has. */
export function newSceneId(document: PortableCampaign): string {
  const nodes = nodesOf(document);
  if (!Object.hasOwn(nodes, "scene")) return "scene";
  for (let suffix = 2; ; suffix++) if (!Object.hasOwn(nodes, `scene-${suffix}`)) return `scene-${suffix}`;
}

/** A new choice scene with no choices yet, its text key allocated as `<campaign id>.<node id>.text`. */
export function addScene(document: PortableCampaign, nodeId: string): Edit {
  const textKey = allocateKey(document, nodeId, "text");
  return {
    label: `Add scene ${nodeId}`,
    operations: [
      { op: "add", path: nodePointer(nodeId), value: { id: nodeId, kind: "choice", textKey, choices: [] } },
      { op: "add", path: stringPointer(textKey), value: "" },
    ],
  };
}

/**
 * The first of `ending`, `ending-2`, `ending-3`… that no node has as its id or its ending id: the new
 * ending's ending id is its node id, and an opened campaign's endings may use ids of that form.
 */
export function newEndingId(document: PortableCampaign): string {
  const nodes = nodesOf(document);
  const taken = new Set(Object.keys(nodes));
  for (const node of Object.values(nodes))
    if (typeof node === "object" && node !== null && "endingId" in node && typeof node.endingId === "string")
      taken.add(node.endingId);
  if (!taken.has("ending")) return "ending";
  for (let suffix = 2; ; suffix++) if (!taken.has(`ending-${suffix}`)) return `ending-${suffix}`;
}

/**
 * A new ending scene, its ending id the node's id and its text key allocated as `<campaign id>.<node
 * id>.text`. Until a choice goes to it, reachability reports it unreachable.
 */
export function addEnding(document: PortableCampaign, nodeId: string): Edit {
  const textKey = allocateKey(document, nodeId, "text");
  return {
    label: `Add ending ${nodeId}`,
    operations: [
      { op: "add", path: nodePointer(nodeId), value: { id: nodeId, kind: "ending", textKey, endingId: nodeId } },
      { op: "add", path: stringPointer(textKey), value: "" },
    ],
  };
}

/**
 * Removes a scene. Transitions into it are left as they are, so the engine reports each as a dangling
 * reference until it is pointed elsewhere; the scene's own keys go with it when this window allocated
 * them and nothing else references them.
 */
export function removeScene(campaign: OpenCampaign, nodeId: string): Edit {
  const at = nodePointer(nodeId);
  return { label: `Remove scene ${nodeId}`, operations: [{ op: "remove", path: at }, ...orphanedKeys(campaign, at)] };
}

/** A new choice at the end of a choice scene's list, going to `goto`, its label key allocated with it. */
export function addChoice(document: PortableCampaign, nodeId: string, goto: string): Edit {
  const choices = valueAt(document, `${nodePointer(nodeId)}/choices`);
  const ids = new Set(Array.isArray(choices) ? choices.map((choice: { id?: unknown }) => choice.id) : []);
  let choiceId = "choice";
  for (let suffix = 2; ids.has(choiceId); suffix++) choiceId = `choice-${suffix}`;
  const labelKey = allocateKey(document, `${nodeId}.${choiceId}`, "label");
  return {
    label: `Add choice ${choiceId} to ${nodeId}`,
    operations: [
      { op: "add", path: `${nodePointer(nodeId)}/choices/-`, value: { id: choiceId, labelKey, goto } },
      { op: "add", path: stringPointer(labelKey), value: "" },
    ],
  };
}

export function removeChoice(campaign: OpenCampaign, nodeId: string, index: number): Edit {
  const at = `${nodePointer(nodeId)}/choices/${index}`;
  const choice = valueAt(campaign.document, at) as { id?: unknown } | undefined;
  const name = typeof choice?.id === "string" ? choice.id : `${index + 1}`;
  return { label: `Remove choice ${name} from ${nodeId}`, operations: [{ op: "remove", path: at }, ...orphanedKeys(campaign, at)] };
}

/** Points the transition whose `goto` is at `at` (a graph edge's `at`) at another scene. */
export function setGoto(document: PortableCampaign, at: string, nodeId: string): Edit {
  const from = valueAt(document, at);
  return { label: `Go to ${nodeId} instead of ${String(from)}`, operations: [{ op: "replace", path: at, value: nodeId }] };
}

function nodesOf(document: PortableCampaign): Readonly<Record<string, unknown>> {
  const nodes = valueAt(document, NODES_POINTER);
  return typeof nodes === "object" && nodes !== null ? (nodes as Record<string, unknown>) : {};
}

function nodePointer(nodeId: string): string {
  return `${NODES_POINTER}/${escapeToken(nodeId)}`;
}

/**
 * How an ending counts for the player: the outcome it declares, or `neutral` where it declares none. Null for anything
 * but an `ending` node of the document.
 */
export function endingOutcome(document: PortableCampaign, nodeId: string): EndingOutcome | null {
  const node = nodesOf(document)[nodeId] as { readonly kind?: unknown; readonly outcome?: unknown } | undefined;
  if (node?.kind !== "ending") return null;
  return node.outcome === "win" || node.outcome === "loss" ? node.outcome : "neutral";
}

/** The edit that sets an ending's `outcome` and nothing else. For a node that is not an ending it has no operations. */
export function setOutcome(document: PortableCampaign, nodeId: string, outcome: EndingOutcome): Edit {
  const label = `Set the outcome of ${nodeId}`;
  const node = nodesOf(document)[nodeId] as { readonly kind?: unknown; readonly outcome?: unknown } | undefined;
  if (node?.kind !== "ending") return { label, operations: [] };
  const path = `${NODES_POINTER}/${escapeToken(nodeId)}/outcome`;
  return { label, operations: [{ op: Object.hasOwn(node, "outcome") ? "replace" : "add", path, value: outcome }] };
}

/** One comparison in words: `<label> is <value>`, with `not`, `at least`, `at most`, `more than` or `less than` before the value. */
export function comparisonWords(label: string, operator: "equals" | "not_equals" | "greater_or_equal" | "less_or_equal" | "greater_than" | "less_than", value: number | boolean | string): string {
  const before = { equals: "", not_equals: "not ", greater_or_equal: "at least ", less_or_equal: "at most ", greater_than: "more than ", less_than: "less than " }[operator];
  return `${label} is ${before}${String(value)}`;
}

/** What a variable is called to the author: its label where it has a non-blank one, else its name. */
export function variableLabel(document: PortableCampaign, name: string): string {
  const declared = valueAt(document, `/campaign/content/variables/${escapeToken(name)}`) as { readonly labelKey?: unknown } | undefined;
  const key = declared?.labelKey;
  const label = typeof key === "string" && Object.hasOwn(document.strings, key) ? document.strings[key] : undefined;
  return label !== undefined && label.trim() !== "" ? label : name;
}

const COMPARISONS = ["equals", "not_equals", "greater_or_equal", "less_or_equal", "greater_than", "less_than"] as const;

/** One comparison of a `var.<name>` field of a declared bool, int or enum variable with one value, in words; null for any other. */
function comparisonOf(document: PortableCampaign, requirement: unknown): string | null {
  if (typeof requirement !== "object" || requirement === null || Array.isArray(requirement)) return null;
  const { field, operator, value } = requirement as { field?: unknown; operator?: unknown; value?: unknown };
  if (typeof field !== "string" || !field.startsWith("var.") || typeof operator !== "string" || !(COMPARISONS as readonly string[]).includes(operator)) return null;
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return null;
  const name = field.slice(4);
  const declared = valueAt(document, `/campaign/content/variables/${escapeToken(name)}`) as { readonly type?: unknown } | undefined;
  if (declared?.type !== "bool" && declared?.type !== "int" && declared?.type !== "enum") return null;
  return comparisonWords(variableLabel(document, name), operator as (typeof COMPARISONS)[number], value);
}

/**
 * What a choice needs before it is open. Null for a choice without `requirements`. `words` is the requirement in
 * words when it is one comparison of a declared variable, or an `all` of them, and null for any other requirement.
 */
export function choiceRequirement(document: PortableCampaign, nodeId: string, index: number): { readonly words: string | null } | null {
  const choice = valueAt(document, `${nodePointer(nodeId)}/choices/${index}`) as { readonly requirements?: unknown } | undefined;
  if (choice === undefined || !Object.hasOwn(choice, "requirements")) return null;
  const requirement = choice.requirements;
  const all = typeof requirement === "object" && requirement !== null && !Array.isArray(requirement) ? (requirement as { readonly all?: unknown }).all : undefined;
  const parts = Array.isArray(all) && all.length >= 1 && Object.keys(requirement as object).length === 1 ? all.map((part) => comparisonOf(document, part)) : [comparisonOf(document, requirement)];
  return { words: parts.every((part): part is string => part !== null) ? parts.join(" and ") : null };
}

/**
 * The edit that takes a choice's `requirements` and its `requirementFailKey` off it, and the reason's text with them
 * where this window allocated its key and nothing else uses it (invariant 7). Without `requirements` it has no operations.
 */
export function removeRequirement(campaign: OpenCampaign, nodeId: string, index: number): Edit {
  const at = `${nodePointer(nodeId)}/choices/${index}`;
  const choice = valueAt(campaign.document, at) as { readonly id?: unknown; readonly requirements?: unknown; readonly requirementFailKey?: unknown } | undefined;
  const label = `Remove the requirement from ${typeof choice?.id === "string" ? choice.id : `${index + 1}`} in ${nodeId}`;
  if (choice === undefined || !Object.hasOwn(choice, "requirements")) return { label, operations: [] };
  const operations: Edit["operations"][number][] = [{ op: "remove", path: `${at}/requirements` }];
  if (Object.hasOwn(choice, "requirementFailKey")) operations.push({ op: "remove", path: `${at}/requirementFailKey` }, ...orphanedKey(campaign, `${at}/requirementFailKey`));
  return { label, operations };
}

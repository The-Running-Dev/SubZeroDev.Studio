// The edits that change a story graph's shape: adding and removing scenes and choices, and pointing a
// transition at another scene. Each is one undoable edit that keeps text and keys together
// (invariant 7): a new scene or choice gets its key and its `strings` entry in the same edit, and a
// removal takes with it the keys this window allocated that nothing else still references.
import type { Edit, LocKey, OpenCampaign, PortableCampaign } from "../shared/contract.js";
import { NODES_POINTER } from "./graph.js";
import { allocateKey, allocatedKeys } from "./index.js";
import { escapeToken, valueAt } from "./patch.js";

type Json = unknown;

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

/** The removals of the keys under `at` that this window allocated and nothing outside `at` references. */
function orphanedKeys(campaign: OpenCampaign, at: string): Edit["operations"] {
  const removed = valueAt(campaign.document, at);
  if (removed === undefined) return [];
  const owned = new Set<LocKey>();
  collectKeys(removed, owned);
  const allocated = allocatedKeys(campaign);
  const elsewhere = new Set<string>();
  const { strings: _strings, ...body } = campaign.document;
  collectKeys(withoutPointer(body, at), elsewhere);
  return [...owned]
    .filter((key) => allocated.has(key) && !elsewhere.has(key) && Object.hasOwn(campaign.document.strings, key))
    .map((key) => ({ op: "remove" as const, path: stringPointer(key) }));
}

/** Every string a `…Key` field holds, anywhere under `value`. */
function collectKeys(value: Json, into: Set<string>): void {
  if (Array.isArray(value)) for (const item of value) collectKeys(item, into);
  else if (typeof value === "object" && value !== null)
    for (const [name, child] of Object.entries(value)) {
      if (name.endsWith("Key") && typeof child === "string") into.add(child);
      else collectKeys(child, into);
    }
}

/** `value` with whatever is at the document pointer `at` left out; `value` lacks `strings`, which `at` never names. */
function withoutPointer(value: Json, at: string): Json {
  const tokens = at.slice(1).split("/").map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
  const strip = (current: Json, depth: number): Json => {
    const token = tokens[depth];
    if (token === undefined || typeof current !== "object" || current === null) return current;
    const last = depth === tokens.length - 1;
    if (Array.isArray(current)) {
      const index = Number(token);
      return last ? current.filter((_, i) => i !== index) : current.map((item, i) => (i === index ? strip(item, depth + 1) : item));
    }
    const { [token]: child, ...rest } = current as Record<string, Json>;
    return last || child === undefined ? rest : { ...rest, [token]: strip(child, depth + 1) };
  };
  return strip(value, 0);
}

function nodesOf(document: PortableCampaign): Readonly<Record<string, unknown>> {
  const nodes = valueAt(document, NODES_POINTER);
  return typeof nodes === "object" && nodes !== null ? (nodes as Record<string, unknown>) : {};
}

function nodePointer(nodeId: string): string {
  return `${NODES_POINTER}/${escapeToken(nodeId)}`;
}

function stringPointer(key: LocKey): string {
  return `/strings/${escapeToken(key)}`;
}

// The assistant's two pure steps: the request for one scene, built from the document, and the edit an
// answer's changes make. Nothing here sends anything; the main process does that (invariants 30-33).
import type { AssistantNewScene, AssistantReply, AssistantRequest, AssistantScene, AssistantTurn, Edit, PortableCampaign, Result } from "../shared/contract.js";
import { graphs, NODES_POINTER } from "./graph.js";
import { setText } from "./index.js";
import { applyOperations, escapeToken, type StoredOperation } from "./patch.js";
import { addChoice, addScene, newSceneId } from "./story.js";

/** The most bytes of JSON one request holds (invariant 33). */
export const MAX_REQUEST_BYTES = 6000;

export interface BuiltRequest {
  readonly request: AssistantRequest;
  /** What did not fit: the linked scenes, and the selected scene's earlier turns. */
  readonly leftOut: { readonly sceneIds: readonly string[]; readonly turns: number };
}

export interface ProposedText {
  readonly target: string;
  /** The pointer of the key field whose text changes. */
  readonly at: string;
  readonly before: string;
  readonly after: string;
}

/** The scene a proposal adds: what the model drafted, and the ids Studio allocated for it. */
export interface ProposedScene extends AssistantNewScene {
  readonly sceneId: string;
  /** The id of the choice added to the selected scene, which goes to it. */
  readonly choiceId: string;
}

export interface Proposal {
  readonly edit: Edit;
  readonly texts: readonly ProposedText[];
  /** Null when the answer adds no scene. */
  readonly added: ProposedScene | null;
}

interface Node {
  readonly kind?: unknown;
  readonly textKey?: unknown;
  readonly choices?: readonly { readonly id?: unknown; readonly labelKey?: unknown; readonly goto?: unknown }[];
}

/**
 * The request that asks about `sceneId`: the title, that scene, what the model may change (the `chosen` names
 * that `assistantTargets` lists, in its order; none is allowed) and the message always; then the scene's earlier
 * turns, newest back, until one does not fit; then the scenes a story edge joins to it, in document order, each if it
 * fits. Too large when the first group alone passes the limit. With `newScene` and a selected scene that is a choice
 * scene, the request lists `places`: the selected scene, then each linked choice scene or ending that fits, which is
 * listed and sent together (invariant 37).
 */
export function assistantRequest(
  document: PortableCampaign,
  sceneId: string,
  chosen: readonly string[],
  turns: readonly AssistantTurn[],
  message: string,
  newScene = false,
): Result<BuiltRequest, { readonly kind: "too-large" }> {
  const scene = sceneOf(document, sceneId);
  const allowed = newScene && canAddScene(document, sceneId);
  const title = (document as { readonly catalog?: { readonly title?: unknown } }).catalog?.title;
  const base: AssistantRequest = {
    context: { campaignTitle: typeof title === "string" ? title : "", scene, targets: targetsOf(document, sceneId).map((target) => target.name).filter((name) => chosen.includes(name)), neighbours: [], ...(allowed ? { places: [sceneId] } : {}) },
    turns: [],
    message,
  };
  if (size(base) > MAX_REQUEST_BYTES) return { ok: false, error: { kind: "too-large" } };

  // The scene's earlier exchanges come first, newest back, and stop at the first that does not fit: the ones sent are
  // always the latest, with none missing between them. An exchange is sent whole or not at all.
  const own = turns.filter((candidate) => candidate.sceneId === sceneId);
  const kept: AssistantTurn[] = [];
  let request = base;
  for (const turn of [...own].reverse()) {
    const next: AssistantRequest = { ...request, turns: [turn, ...kept] };
    if (size(next) > MAX_REQUEST_BYTES) break;
    kept.unshift(turn);
    request = next;
  }
  const droppedTurns = own.length - kept.length;

  // Then the scenes a story edge joins to it, in document order, each if it fits.
  const neighbours: AssistantScene[] = [];
  const places: string[] = allowed ? [sceneId] : [];
  const leftOut: string[] = [];
  for (const id of neighbourIds(document, sceneId)) {
    const kind = nodeOf(document, id)?.kind;
    const listed = allowed && (kind === "choice" || kind === "ending");
    const context = { ...request.context, neighbours: [...neighbours, sceneOf(document, id)], ...(allowed ? { places: listed ? [...places, id] : places } : {}) };
    const next: AssistantRequest = { ...request, context };
    if (size(next) <= MAX_REQUEST_BYTES) {
      neighbours.push(sceneOf(document, id));
      if (listed) places.push(id);
      request = next;
    } else leftOut.push(id);
  }
  return { ok: true, value: { request, leftOut: { sceneIds: leftOut, turns: droppedTurns } } };
}

/** Whether a new scene may be added from `sceneId`: it is a choice scene, which has a list of choices to add one to. */
export function canAddScene(document: PortableCampaign, sceneId: string): boolean {
  return nodeOf(document, sceneId)?.kind === "choice";
}

/**
 * The one edit that makes the changes and adds the scene, with what each text was and becomes. A change that
 * leaves its text as it is drops out, and null stands for none left and no scene. A target that names no text of
 * the scene, or is named twice, gives no proposal at all; nor does a scene that breaks invariant 37: the selected
 * scene is not a choice scene, a text or label is blank, it has no choice or more than three, or a choice goes to
 * a scene the document does not have. Each step of the edit is computed against the document as the one before leaves it.
 */
export function proposalOf(document: PortableCampaign, sceneId: string, changes: AssistantReply["changes"], addition?: AssistantNewScene): Proposal | null {
  const targets = new Map(targetsOf(document, sceneId).map((target) => [target.name, target.at]));
  const named = new Set<string>();
  const texts: ProposedText[] = [];
  for (const change of changes) {
    const at = targets.get(change.target);
    if (at === undefined || named.has(change.target) || typeof change.text !== "string") return null;
    named.add(change.target);
    const before = textOf(document, at);
    if (before !== change.text) texts.push({ target: change.target, at, before, after: change.text });
  }
  if (addition !== undefined && !wellFormed(document, sceneId, addition)) return null;
  if (texts.length === 0 && addition === undefined) return null;

  let working = document;
  const operations: StoredOperation[] = [];
  const run = (edit: Edit): boolean => {
    const applied = applyOperations(working, edit.operations);
    if (!applied.ok) return false;
    operations.push(...edit.operations);
    working = applied.value.document as PortableCampaign;
    return true;
  };
  for (const text of texts) if (!run(setText(working, text.at, text.after))) return null;

  let added: ProposedScene | null = null;
  if (addition !== undefined) {
    const made = newSceneId(working);
    const base = `${NODES_POINTER}/${escapeToken(made)}`;
    if (!run(addScene(working, made)) || !run(setText(working, `${base}/textKey`, addition.text))) return null;
    for (const [index, next] of addition.next.entries()) {
      if (!run(addChoice(working, made, next.goto)) || !run(setText(working, `${base}/choices/${index}/labelKey`, next.label))) return null;
    }
    const from = `${NODES_POINTER}/${escapeToken(sceneId)}`;
    const index = (nodeOf(working, sceneId)?.choices ?? []).length;
    const choice = addChoice(working, sceneId, made);
    const choiceId = (choice.operations[0] as { readonly value?: { readonly id?: unknown } }).value?.id;
    if (typeof choiceId !== "string" || !run(choice) || !run(setText(working, `${from}/choices/${index}/labelKey`, addition.label))) return null;
    added = { ...addition, sceneId: made, choiceId };
  }
  return { edit: { label: `Apply the assistant's changes to ${sceneId}`, operations }, texts, added };
}

/** Invariant 37's form for a scene to add from `sceneId`: its texts and labels hold something, it has one to three choices, each to a scene of the document. */
function wellFormed(document: PortableCampaign, sceneId: string, addition: AssistantNewScene): boolean {
  const filled = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";
  return (
    canAddScene(document, sceneId) &&
    filled(addition.label) &&
    filled(addition.text) &&
    Array.isArray(addition.next) &&
    addition.next.length >= 1 &&
    addition.next.length <= 3 &&
    addition.next.every((next) => filled(next?.label) && typeof next.goto === "string" && nodeOf(document, next.goto) !== undefined)
  );
}

function size(request: AssistantRequest): number {
  return new TextEncoder().encode(JSON.stringify(request)).length;
}

function nodeOf(document: PortableCampaign, sceneId: string): Node | undefined {
  const nodes = (document.campaign.content as { readonly nodes?: Readonly<Record<string, Node>> }).nodes ?? {};
  return Object.hasOwn(nodes, sceneId) ? nodes[sceneId] : undefined;
}

function textOf(document: PortableCampaign, at: string): string {
  let value: unknown = document;
  for (const token of at.slice(1).split("/").map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))) {
    if (typeof value !== "object" || value === null) return "";
    value = (value as Record<string, unknown>)[token];
  }
  return typeof value === "string" && Object.hasOwn(document.strings, value) ? (document.strings[value] ?? "") : "";
}

function sceneOf(document: PortableCampaign, sceneId: string): AssistantScene {
  const node = nodeOf(document, sceneId);
  const text = (key: unknown): string => (typeof key === "string" && Object.hasOwn(document.strings, key) ? (document.strings[key] ?? "") : "");
  return {
    id: sceneId,
    text: text(node?.textKey),
    choices: (node?.choices ?? []).map((choice) => ({
      id: typeof choice.id === "string" ? choice.id : "",
      label: text(choice.labelKey),
      goto: typeof choice.goto === "string" ? choice.goto : "",
    })),
  };
}

/** How many times each string value outside the string table appears in the document. */
function keyUses(document: PortableCampaign): Map<string, number> {
  const counts = new Map<string, number>();
  const walk = (value: unknown): void => {
    if (typeof value === "string") counts.set(value, (counts.get(value) ?? 0) + 1);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (typeof value === "object" && value !== null) Object.values(value).forEach(walk);
  };
  walk(document.campaign);
  return counts;
}

/** The names of the texts of `sceneId` the author may let the model change: the scene's text, then each choice's label. */
export function assistantTargets(document: PortableCampaign, sceneId: string): readonly string[] {
  return targetsOf(document, sceneId).map((target) => target.name);
}

/** Each of those texts as it reads now, for the author to choose by. */
export function assistantTexts(document: PortableCampaign, sceneId: string): readonly { readonly name: string; readonly text: string }[] {
  return targetsOf(document, sceneId).map((target) => ({ name: target.name, text: textOf(document, target.at) }));
}

/** What the model may change in the scene, each with the pointer of the key field it edits. */
function targetsOf(document: PortableCampaign, sceneId: string): { readonly name: string; readonly at: string }[] {
  const node = nodeOf(document, sceneId);
  if (node === undefined) return [];
  const base = `${NODES_POINTER}/${escapeToken(sceneId)}`;
  const found: { name: string; at: string }[] = [];
  // Changing a string rewrites it wherever the document uses its key, so a key used twice is left alone.
  const uses = keyUses(document);
  const alone = (key: string): boolean => uses.get(key) === 1;
  if (typeof node.textKey === "string" && alone(node.textKey)) found.push({ name: "scene.text", at: `${base}/textKey` });
  const choices = node.choices ?? [];
  choices.forEach((choice, index) => {
    if (typeof choice.id !== "string" || typeof choice.labelKey !== "string" || !alone(choice.labelKey)) return;
    if (choices.filter((other) => other.id === choice.id).length > 1) return;
    found.push({ name: `choice.${choice.id}.label`, at: `${base}/choices/${index}/labelKey` });
  });
  return found;
}

/** The scenes a story edge joins to `sceneId`, either way round, in document order. Included campaigns' are not scenes of this one. */
function neighbourIds(document: PortableCampaign, sceneId: string): string[] {
  const graph = graphs(document).find((candidate) => candidate.kind === "story");
  if (graph === undefined) return [];
  const joined = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.from === sceneId) joined.add(edge.to);
    else if (edge.to === sceneId) joined.add(edge.from);
  }
  joined.delete(sceneId);
  return graph.nodes.map((node) => node.id).filter((id) => joined.has(id));
}

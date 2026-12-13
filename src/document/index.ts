// `document`: one window's open campaign, its edits and their history. Pure: no Electron, browser or
// Node module, and only type imports from the engine, so it runs and is tested on its own.
import type { DocumentError, Edit, LocKey, OpenCampaign, PortableCampaign, Result, Revision } from "../shared/contract.js";
import { applyOperations, escapeToken, parsePointer, valueAt, type StoredOperation } from "./patch.js";

interface Step {
  readonly label: string;
  readonly forward: readonly StoredOperation[];
  readonly inverse: readonly StoredOperation[];
  readonly before: Revision;
  readonly after: Revision;
}

/** What an `OpenCampaign` carries beyond the contract's fields. Kept beside it, so the object is exactly the contract's shape. */
interface History {
  readonly steps: readonly Step[];
  /** How many of `steps` are applied: `steps[cursor - 1]` is the one undo reverses. */
  readonly cursor: number;
  /** The next revision a new edit gets. Never goes down, so no number names two states. */
  readonly nextRevision: Revision;
}

const histories = new WeakMap<OpenCampaign, History>();

export function openCampaign(path: string, document: PortableCampaign, diskDigest: string): OpenCampaign {
  return make({ path, document, revision: 0, savedRevision: 0, diskDigest }, { steps: [], cursor: 0, nextRevision: 1 });
}

/**
 * The smallest story-graph campaign that passes every check: a start scene with one choice that goes to
 * the one ending, the catalog entry, and the strings they name. It has no file until it is first saved,
 * so it opens dirty. Its keys are not this window's allocations: removing its scenes keeps their strings.
 */
export function newStoryGraphCampaign(id: string, title: string): OpenCampaign {
  const key = (entity: string, field: string) => `${id}.${entity}.${field}`;
  const document: PortableCampaign = {
    formatVersion: 2,
    catalog: { title, description: `${title}, a new story.`, duration: "Short", contentNotice: "None.", featured: false },
    campaign: {
      id,
      kindId: "story-graph",
      version: "0.1.0",
      titleKey: key("campaign", "title"),
      content: {
        descriptionKey: key("campaign", "description"),
        variables: {},
        nodes: {
          start: { id: "start", kind: "choice", textKey: key("start", "text"), choices: [{ id: "choice", labelKey: key("start.choice", "label"), goto: "end" }] },
          end: { id: "end", kind: "ending", textKey: key("end", "text"), endingId: "end" },
        },
        startNodeId: "start",
        achievements: [],
      },
    },
    strings: {
      [key("campaign", "title")]: title,
      [key("campaign", "description")]: `${title}, a new story.`,
      [key("start", "text")]: "The story begins.",
      [key("start.choice", "label")]: "Go on",
      [key("end", "text")]: "The end.",
    },
  };
  return make({ path: null, document, revision: 0, savedRevision: null, diskDigest: null }, { steps: [], cursor: 0, nextRevision: 1 });
}

/** Applies an edit as one undoable step, or nothing of it. */
export function applyEdit(campaign: OpenCampaign, edit: Edit): Result<OpenCampaign, DocumentError> {
  const history = historyOf(campaign);
  const applied = applyOperations(campaign.document, edit.operations);
  if (!applied.ok) return applied;
  const revision = history.nextRevision;
  const step: Step = { label: edit.label, forward: edit.operations, inverse: applied.value.inverse, before: campaign.revision, after: revision };
  return {
    ok: true,
    value: make(
      { ...fields(campaign), document: applied.value.document as PortableCampaign, revision },
      { steps: [...history.steps.slice(0, history.cursor), step], cursor: history.cursor + 1, nextRevision: revision + 1 },
    ),
  };
}

export function undo(campaign: OpenCampaign): OpenCampaign {
  const history = historyOf(campaign);
  const step = history.steps[history.cursor - 1];
  if (step === undefined) return campaign;
  const document = replay(campaign.document, step.inverse, `undo "${step.label}"`);
  return make({ ...fields(campaign), document, revision: step.before }, { ...history, cursor: history.cursor - 1 });
}

export function redo(campaign: OpenCampaign): OpenCampaign {
  const history = historyOf(campaign);
  const step = history.steps[history.cursor];
  if (step === undefined) return campaign;
  const document = replay(campaign.document, step.forward, `redo "${step.label}"`);
  return make({ ...fields(campaign), document, revision: step.after }, { ...history, cursor: history.cursor + 1 });
}

/** The file at `path` now holds this campaign's current revision. */
export function markSaved(campaign: OpenCampaign, path: string, diskDigest: string): OpenCampaign {
  return make({ ...fields(campaign), path, savedRevision: campaign.revision, diskDigest }, historyOf(campaign));
}

/**
 * The keys this window allocated: those an applied step (one before the undo cursor) added to
 * `strings` together with a reference to them. A step that only fills in the missing string of a key
 * the body already held did not allocate it. A key allocated in an earlier session is not known here,
 * so it is kept, which is the safe side of invariant 7: an unused string, never a lost one.
 */
export function allocatedKeys(campaign: OpenCampaign): ReadonlySet<LocKey> {
  const history = historyOf(campaign);
  const keys = new Set<LocKey>();
  for (const step of history.steps.slice(0, history.cursor)) {
    const referenced = new Set<string>();
    for (const operation of step.forward)
      if (operation.op !== "remove" && !operation.path.startsWith("/strings/")) collectStrings(operation.value, referenced);
    for (const operation of step.forward) {
      if (operation.op !== "add" || !operation.path.startsWith("/strings/")) continue;
      const key = parsePointer(operation.path)?.[1];
      if (key !== undefined && referenced.has(key)) keys.add(key);
    }
  }
  return keys;
}

function collectStrings(value: unknown, into: Set<string>): void {
  if (typeof value === "string") into.add(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, into);
  else if (typeof value === "object" && value !== null) for (const child of Object.values(value)) collectStrings(child, into);
}

/** A key for new text:`<campaign id>.<entity id>.<field>`, with `-2`, `-3`… added when that key is taken. */
export function allocateKey(document: PortableCampaign, entityId: string, field: string): LocKey {
  const base = `${document.campaign.id}.${entityId}.${field}`;
  if (!Object.hasOwn(document.strings, base)) return base;
  for (let suffix = 2; ; suffix++) {
    const key = `${base}-${suffix}`;
    if (!Object.hasOwn(document.strings, key)) return key;
  }
}

/**
 * The edit that makes the text behind the key at `at` read `text`. The key stays as it is; only its
 * `strings` entry changes. Where `at` holds no key yet, one is allocated and both are added in the
 * same edit. A pointer that names no key field gives an edit `applyEdit` refuses.
 */
export function setText(document: PortableCampaign, at: string, text: string): Edit {
  const held = valueAt(document, at);
  const entity = entityOf(document, at);
  const label = `Change the text of ${entity}`;
  if (typeof held === "string") {
    const path = `/strings/${escapeToken(held)}`;
    const op = Object.hasOwn(document.strings, held) ? "replace" : "add";
    return { label, operations: [{ op, path, value: text }] };
  }
  if (held !== undefined) return { label, operations: [{ op: "replace", path: at, value: text }] };
  const key = allocateKey(document, entity, fieldOf(at));
  return {
    label,
    operations: [
      { op: "add", path: at, value: key },
      { op: "add", path: `/strings/${escapeToken(key)}`, value: text },
    ],
  };
}

function make(
  state: Pick<OpenCampaign, "path" | "document" | "revision" | "savedRevision" | "diskDigest">,
  history: History,
): OpenCampaign {
  const undoStep = history.steps[history.cursor - 1];
  const redoStep = history.steps[history.cursor];
  const campaign: OpenCampaign = {
    ...state,
    dirty: state.revision !== state.savedRevision,
    canUndo: undoStep !== undefined,
    canRedo: redoStep !== undefined,
    undoLabel: undoStep?.label ?? null,
    redoLabel: redoStep?.label ?? null,
  };
  histories.set(campaign, history);
  return campaign;
}

function fields(campaign: OpenCampaign): Pick<OpenCampaign, "path" | "document" | "revision" | "savedRevision" | "diskDigest"> {
  const { path, document, revision, savedRevision, diskDigest } = campaign;
  return { path, document, revision, savedRevision, diskDigest };
}

function historyOf(campaign: OpenCampaign): History {
  const history = histories.get(campaign);
  if (history === undefined) throw new Error("This campaign was not made by `document`; open it with openCampaign.");
  return history;
}

/** Undo and redo replay operations that applied before to this very document, so they cannot fail; if they do, it is a defect. */
function replay(document: PortableCampaign, operations: readonly StoredOperation[], what: string): PortableCampaign {
  const applied = applyOperations(document, operations);
  if (!applied.ok) throw new Error(`Could not ${what}: ${applied.error.kind} at ${applied.error.path}`);
  return applied.value.document as PortableCampaign;
}

/** The ids of the objects a pointer passes through, joined with dots: `town.go-road` for a choice of node `town`. */
function entityOf(document: PortableCampaign, at: string): string {
  const tokens = parsePointer(at) ?? [];
  const ids: string[] = [];
  let current: unknown = document;
  let ownerHasId = false;
  for (const token of tokens.slice(0, -1)) {
    current = valueAt(current, `/${escapeToken(token)}`);
    ownerHasId = typeof current === "object" && current !== null && "id" in current && typeof current.id === "string";
    if (ownerHasId) ids.push((current as { id: string }).id);
  }
  // An object kept in a map by its name (a variable) has no `id`: its name is its id.
  const owner = tokens[tokens.length - 2];
  if (!ownerHasId && owner !== undefined && !/^[0-9]+$/.test(owner)) ids.push(owner);
  // The campaign envelope carries the campaign's own id; its fields belong to the campaign as a whole.
  if (ids[0] === document.campaign.id) ids.shift();
  return ids.length === 0 ? "campaign" : ids.join(".");
}

/** `requirementFailKey` → `requirementFail`: the field a key is for, without the `Key` every key field ends in. */
function fieldOf(at: string): string {
  const tokens = parsePointer(at) ?? [];
  const last = tokens[tokens.length - 1] ?? "text";
  return last.endsWith("Key") && last.length > 3 ? last.slice(0, -3) : last;
}

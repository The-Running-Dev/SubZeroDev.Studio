// Applies RFC 6902 `add`, `remove` and `replace` to a JSON document without changing it: every
// container on an operation's path is copied, everything else is shared. Each operation also gives
// back its exact inverse, which is what undo applies.
import type { DocumentError, PatchOperation, Result } from "../shared/contract.js";

/**
 * An operation as the history keeps it. `index` is set only on the inverse of removing an object
 * member: it puts the member back where it was, so an undone document keeps its key order and is
 * written back byte for byte.
 */
export type StoredOperation = PatchOperation & { readonly index?: number };

type Json = unknown;
type JsonObject = Record<string, Json>;

export interface Applied {
  readonly document: Json;
  /** The operations that undo these, in the order to apply them. */
  readonly inverse: readonly StoredOperation[];
}

/** Applies every operation in order, or none: on the first error the input is returned untouched. */
export function applyOperations(document: Json, operations: readonly StoredOperation[]): Result<Applied, DocumentError> {
  let current = document;
  const inverse: StoredOperation[] = [];
  for (const operation of operations) {
    const applied = applyOperation(current, operation);
    if (!applied.ok) return applied;
    current = applied.value.document;
    inverse.unshift(applied.value.inverse);
  }
  return { ok: true, value: { document: current, inverse } };
}

/** Splits a JSON Pointer (RFC 6901) into its unescaped tokens, or null when it is not one. */
export function parsePointer(pointer: string): string[] | null {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) return null;
  return pointer
    .slice(1)
    .split("/")
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
}

export function escapeToken(token: string): string {
  return token.replaceAll("~", "~0").replaceAll("/", "~1");
}

/** The value at a pointer, or undefined when nothing is there. */
export function valueAt(document: Json, pointer: string): Json | undefined {
  const tokens = parsePointer(pointer);
  if (tokens === null) return undefined;
  let current: Json = document;
  for (const token of tokens) {
    const child = childOf(current, token);
    if (child === undefined) return undefined;
    current = child;
  }
  return current;
}

function applyOperation(document: Json, operation: StoredOperation): Result<{ document: Json; inverse: StoredOperation }, DocumentError> {
  const tokens = parsePointer(operation.path);
  if (tokens === null) return notFound(operation.path);
  if (tokens.length === 0) {
    // The whole document: only `replace` can name it, and a campaign stays an object.
    if (operation.op !== "replace") return notFound(operation.path);
    const mismatch = typeMismatch(operation.path, document, operation.value);
    if (mismatch) return mismatch;
    return { ok: true, value: { document: operation.value, inverse: { op: "replace", path: "", value: document } } };
  }
  const parentTokens = tokens.slice(0, -1);
  const last = tokens[tokens.length - 1] as string;
  const parent = valueAt(document, pointerOf(parentTokens));
  if (parent === undefined) return notFound(operation.path);

  let change: Result<{ parent: Json; inverse: StoredOperation }, DocumentError>;
  if (Array.isArray(parent)) change = changeArray(parent, last, operation);
  else if (isObject(parent)) change = changeObject(parent, last, operation);
  else return { ok: false, error: { kind: "type-mismatch", path: pointerOf(parentTokens), expected: "object or array" } };
  if (!change.ok) return change;
  return { ok: true, value: { document: replaceAt(document, parentTokens, change.value.parent), inverse: change.value.inverse } };
}

function changeObject(parent: JsonObject, key: string, operation: StoredOperation): Result<{ parent: Json; inverse: StoredOperation }, DocumentError> {
  const exists = Object.hasOwn(parent, key);
  const old = parent[key];
  switch (operation.op) {
    case "add": {
      if (exists) {
        // RFC 6902: `add` on an existing member replaces it.
        const mismatch = typeMismatch(operation.path, old, operation.value);
        if (mismatch) return mismatch;
        return { ok: true, value: { parent: { ...parent, [key]: operation.value }, inverse: { op: "replace", path: operation.path, value: old } } };
      }
      const entries = Object.entries(parent);
      const at = operation.index === undefined ? entries.length : Math.min(operation.index, entries.length);
      entries.splice(at, 0, [key, operation.value]);
      return { ok: true, value: { parent: Object.fromEntries(entries), inverse: { op: "remove", path: operation.path } } };
    }
    case "remove": {
      if (!exists) return notFound(operation.path);
      const entries = Object.entries(parent);
      const index = entries.findIndex(([name]) => name === key);
      entries.splice(index, 1);
      return { ok: true, value: { parent: Object.fromEntries(entries), inverse: { op: "add", path: operation.path, value: old, index } } };
    }
    case "replace": {
      if (!exists) return notFound(operation.path);
      const mismatch = typeMismatch(operation.path, old, operation.value);
      if (mismatch) return mismatch;
      return { ok: true, value: { parent: { ...parent, [key]: operation.value }, inverse: { op: "replace", path: operation.path, value: old } } };
    }
  }
}

function changeArray(parent: readonly Json[], token: string, operation: StoredOperation): Result<{ parent: Json; inverse: StoredOperation }, DocumentError> {
  const base = operation.path.slice(0, operation.path.length - escapeToken(token).length);
  if (operation.op === "add" && token === "-") {
    return { ok: true, value: { parent: [...parent, operation.value], inverse: { op: "remove", path: `${base}${parent.length}` } } };
  }
  if (!/^(0|[1-9][0-9]*)$/.test(token)) return notFound(operation.path);
  const index = Number(token);
  const copy = [...parent];
  switch (operation.op) {
    case "add":
      if (index > parent.length) return notFound(operation.path);
      copy.splice(index, 0, operation.value);
      return { ok: true, value: { parent: copy, inverse: { op: "remove", path: operation.path } } };
    case "remove":
      if (index >= parent.length) return notFound(operation.path);
      copy.splice(index, 1);
      return { ok: true, value: { parent: copy, inverse: { op: "add", path: operation.path, value: parent[index] } } };
    case "replace": {
      if (index >= parent.length) return notFound(operation.path);
      const mismatch = typeMismatch(operation.path, parent[index], operation.value);
      if (mismatch) return mismatch;
      copy[index] = operation.value;
      return { ok: true, value: { parent: copy, inverse: { op: "replace", path: operation.path, value: parent[index] } } };
    }
  }
}

/** A copy of `document` with the value at `tokens` swapped for `value`, copying only that path. */
function replaceAt(document: Json, tokens: readonly string[], value: Json): Json {
  if (tokens.length === 0) return value;
  const [head, ...rest] = tokens as [string, ...string[]];
  if (Array.isArray(document)) {
    const copy = [...document];
    copy[Number(head)] = replaceAt(document[Number(head)], rest, value);
    return copy;
  }
  const object = document as JsonObject;
  return { ...object, [head]: replaceAt(object[head], rest, value) };
}

function childOf(value: Json, token: string): Json | undefined {
  if (Array.isArray(value)) return /^(0|[1-9][0-9]*)$/.test(token) ? value[Number(token)] : undefined;
  if (isObject(value)) return Object.hasOwn(value, token) ? value[token] : undefined;
  return undefined;
}

function pointerOf(tokens: readonly string[]): string {
  return tokens.map((token) => `/${escapeToken(token)}`).join("");
}

function isObject(value: Json): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonType(value: Json): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function typeMismatch(path: string, held: Json, value: Json): { ok: false; error: DocumentError } | null {
  const expected = jsonType(held);
  return expected === jsonType(value) ? null : { ok: false, error: { kind: "type-mismatch", path, expected } };
}

function notFound(path: string): { ok: false; error: DocumentError } {
  return { ok: false, error: { kind: "path-not-found", path } };
}

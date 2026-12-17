// The keys an entity's text lives under, shared by the edits that remove an entity: a removal takes
// with it the keys this window allocated that nothing else still references (invariant 7).
import type { Edit, LocKey, OpenCampaign } from "../shared/contract.js";
import { allocatedKeys } from "./index.js";
import { escapeToken, valueAt } from "./patch.js";

type Json = unknown;

/** The removals of the keys under `at` that this window allocated and nothing outside `at` references. */
export function orphanedKeys(campaign: OpenCampaign, at: string): Edit["operations"] {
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

export function stringPointer(key: LocKey): string {
  return `/strings/${escapeToken(key)}`;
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

/** The removal of the string whose key the field at `at` holds, when this window allocated that key and nothing outside the field references it. */
export function orphanedKey(campaign: OpenCampaign, at: string): Edit["operations"] {
  const key = valueAt(campaign.document, at);
  if (typeof key !== "string" || !allocatedKeys(campaign).has(key) || !Object.hasOwn(campaign.document.strings, key)) return [];
  const elsewhere = new Set<string>();
  const { strings: _strings, ...body } = campaign.document;
  collectKeys(withoutPointer(body, at), elsewhere);
  return elsewhere.has(key) ? [] : [{ op: "remove" as const, path: stringPointer(key) }];
}

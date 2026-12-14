// A change to try: one number of the campaign's content replaced by another, on a copy.
import { applyOperations, escapeToken } from "../document/patch.js";
import type { BatchRequest, PortableCampaign, RunRecord } from "../shared/contract.js";

export interface ContentNumber {
  /** The number's JSON pointer in the campaign. */
  readonly at: string;
  readonly value: number;
}

/** Every number in the campaign's content, in its own order. */
export function contentNumbers(document: PortableCampaign): ContentNumber[] {
  const found: ContentNumber[] = [];
  const walk = (value: unknown, at: string): void => {
    if (typeof value === "number") found.push({ at, value });
    else if (typeof value === "object" && value !== null) for (const [key, next] of Object.entries(value)) walk(next, `${at}/${escapeToken(key)}`);
  };
  walk(document.campaign.content, "/campaign/content");
  return found;
}

/** The text of the object or array holding the number at `at`, or "" when there is none. */
export function holderOf(document: PortableCampaign, at: string): string {
  let holder: unknown = document;
  for (const token of at.split("/").slice(1, -1)) {
    const key = token.replaceAll("~1", "/").replaceAll("~0", "~");
    holder = typeof holder === "object" && holder !== null ? (holder as Record<string, unknown>)[key] : undefined;
  }
  return JSON.stringify(holder) ?? "";
}

/** The candidate that replaces the number at `at` with what was typed, or null when that is not a number. */
export function candidateOf(document: PortableCampaign, at: string, text: string): BatchRequest["candidate"] {
  const before = contentNumbers(document).find((number) => number.at === at)?.value;
  const after = Number(text);
  if (before === undefined || text.trim() === "" || !Number.isFinite(after)) return null;
  const edit = { label: `Change ${at.replace("/campaign/content/", "")}`, operations: [{ op: "replace" as const, path: at, value: after }] };
  const applied = applyOperations(document, edit.operations);
  return applied.ok ? { change: { edit, before, after }, document: applied.value.document as PortableCampaign } : null;
}

/** For each seed, the candidate's value less the base's, or null where either run lacks the metric. */
export function differences(records: readonly RunRecord[], metricId: string): Map<string, number | null> {
  const value = (record: RunRecord): number | null => (Object.hasOwn(record.metrics, metricId) ? (record.metrics[metricId] as number) : null);
  const base = new Map(records.filter((record) => record.arm === "base").map((record) => [record.seed, value(record)]));
  return new Map(
    records
      .filter((record) => record.arm === "candidate")
      .map((record) => {
        const after = value(record);
        const before = base.get(record.seed) ?? null;
        return [record.seed, after === null || before === null ? null : after - before];
      }),
  );
}

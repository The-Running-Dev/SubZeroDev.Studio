// A change to try: which numbers it offers, what it builds and the per-seed differences (S22.3).
import { describe, expect, it } from "vitest";
import type { PortableCampaign, RunRecord } from "../src/shared/contract.ts";
import { candidateOf, contentNumbers, differences, holderOf } from "../src/ui/candidate.ts";
import { simulationFixture } from "./fixtures.ts";

function record(arm: RunRecord["arm"], seed: string, cash: number | null): RunRecord {
  return { arm, seed, status: "completed", reason: null, steps: [], refusals: [], ending: null, metrics: cash === null ? {} : { cash } };
}

describe("a change to try", () => {
  it("replaces one number of the content on a copy", () => {
    const document = simulationFixture();
    const before = JSON.stringify(document);
    const { at, value } = contentNumbers(document)[0]!;
    const candidate = candidateOf(document, at, String(value + 1))!;
    expect(candidate.change.edit.operations).toEqual([{ op: "replace", path: at, value: value + 1 }]);
    expect([candidate.change.before, candidate.change.after]).toEqual([value, value + 1]);
    expect(contentNumbers(candidate.document)[0]!.value).toBe(value + 1);
    expect(JSON.stringify(document)).toBe(before);
  });

  it.each(["", "  ", "lots", "Infinity"])("is none for %j", (text) => {
    const document = simulationFixture();
    expect(candidateOf(document, contentNumbers(document)[0]!.at, text)).toBeNull();
  });

  it("tells a number's holder from the one that takes its pointer", () => {
    const document = simulationFixture();
    const rows = (...values: number[]) => ({ ...document, campaign: { ...document.campaign, content: { rows: values.map((pay, id) => ({ id: `r${values.length}-${id}`, pay })) } } }) as unknown as PortableCampaign;
    const at = "/campaign/content/rows/0/pay";
    expect(holderOf(rows(1, 1), at)).toBe(holderOf(rows(1, 1), at));
    expect(holderOf(rows(1, 1), at)).not.toBe(holderOf(rows(1), at));
  });

  it("differs seed by seed, with no value where either run has none (S22.3)", () => {
    const records = [record("base", "1", 10), record("candidate", "1", 4), record("base", "2", null), record("candidate", "2", 7)];
    expect([...differences(records, "cash")]).toEqual([["1", -6], ["2", null]]);
  });
});

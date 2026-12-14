// Summaries and targets of a batch: S21.1 and S21.2.
import { describe, expect, it } from "vitest";
import type { RunRecord } from "../src/shared/contract.ts";
import { judge, summarize, toTarget } from "../src/ui/summaries.ts";

function record(value: number | null, ending: string | null = null): RunRecord {
  return { arm: "base", seed: "1", status: "completed", reason: null, steps: [], refusals: [], ending, metrics: value === null ? {} : { cash: value } };
}

describe("a batch's summaries", () => {
  it("shows count, minimum, median and maximum over the runs that have the metric (S21.1)", () => {
    const records = [record(10), record(2), record(null), record(1), record(3)];
    expect(summarize(records, "cash")).toEqual({ count: 4, min: 1, median: 2.5, max: 10 });
    expect(summarize(records.slice(0, 2), "cash")).toEqual({ count: 2, min: 2, median: 6, max: 10 });
    expect(summarize([record(null)], "cash")).toBeNull();
  });

  it.each([
    [{ metricId: "cash", min: 2 }, { met: 2, missed: 1, noValue: 1 }],
    [{ metricId: "cash", max: 2 }, { met: 2, missed: 1, noValue: 1 }],
    [{ metricId: "cash", min: 2, max: 2 }, { met: 1, missed: 2, noValue: 1 }],
    [{ metricId: "ending" as const, equals: "won" }, { met: 1, missed: 1, noValue: 2 }],
  ])("counts %j as met, missed and no value, adding up to every run (S21.2)", (target, counts) => {
    expect(judge([record(1, "won"), record(2, "lost"), record(3), record(null)], target)).toEqual(counts);
  });

  it("spells a target only from fields that say one", () => {
    expect(toTarget("cash", "0", "", "")).toEqual({ metricId: "cash", min: 0 });
    expect(toTarget("cash", "", "", "won")).toBeNull();
    expect(toTarget("ending", "1", "", " won ")).toEqual({ metricId: "ending", equals: "won" });
    expect(toTarget("", "1", "2", "")).toBeNull();
  });
});

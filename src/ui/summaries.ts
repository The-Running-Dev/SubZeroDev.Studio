// What a batch's records add up to: each metric's spread and how many runs meet each target. They are
// derived from the records, so a changed target needs no new run.
import type { RunRecord, Target } from "../shared/contract.js";

export interface Summary {
  readonly count: number;
  readonly min: number;
  readonly median: number;
  readonly max: number;
}

/** The spread of a metric over the runs that have it, or null when none has. */
export function summarize(records: readonly RunRecord[], metricId: string): Summary | null {
  const values = records.flatMap((record) => (Object.hasOwn(record.metrics, metricId) ? [record.metrics[metricId] as number] : [])).sort((a, b) => a - b);
  if (values.length === 0) return null;
  const middle = values.length >> 1;
  const median = values.length % 2 === 1 ? (values[middle] as number) : ((values[middle - 1] as number) + (values[middle] as number)) / 2;
  return { count: values.length, min: values[0] as number, median, max: values[values.length - 1] as number };
}

export interface Judged {
  readonly met: number;
  readonly missed: number;
  readonly noValue: number;
}

/** How many runs met the target, missed it and had no value. Both bounds are included. */
export function judge(records: readonly RunRecord[], target: Target): Judged {
  let met = 0;
  let missed = 0;
  for (const record of records) {
    if ("equals" in target) {
      if (record.ending === null) continue;
      if (record.ending === target.equals) met += 1;
      else missed += 1;
    } else if (Object.hasOwn(record.metrics, target.metricId)) {
      const value = record.metrics[target.metricId] as number;
      if (value >= (target.min ?? -Infinity) && value <= (target.max ?? Infinity)) met += 1;
      else missed += 1;
    }
  }
  return { met, missed, noValue: records.length - met - missed };
}

/** The target the author's fields spell, or null while they spell none. */
export function toTarget(metricId: string, min: string, max: string, ending: string): Target | null {
  if (metricId === "ending") return ending.trim() === "" ? null : { metricId: "ending", equals: ending.trim() };
  const bounds = { ...(min.trim() === "" ? {} : { min: Number(min) }), ...(max.trim() === "" ? {} : { max: Number(max) }) };
  return metricId === "" || Object.keys(bounds).length === 0 ? null : { metricId, ...bounds };
}

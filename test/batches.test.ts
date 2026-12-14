// The shell's side of a batch: S17.6 and the one-batch-per-window rule of S17.8.
import { describe, expect, it } from "vitest";
import type { StartBatchProcess } from "../src/experiment/client.ts";
import type { BatchEvent, BatchRequest, Finding } from "../src/shared/contract.ts";
import { Batches } from "../src/shell/batches.ts";
import { simulationFixture } from "./fixtures.ts";

const error = { severity: "error", stage: "schema", code: null, message: "broken", location: null } as unknown as Finding;
const included = [simulationFixture()];

function request(setup: Partial<BatchRequest["setup"]> = {}): BatchRequest {
  return {
    batchId: "batch",
    baseRevision: 1,
    base: simulationFixture(),
    candidate: null,
    included: [],
    setup: { policy: { kind: "seeded-random" }, seeds: ["1"], stepLimit: 10, targets: [], hostResults: {}, ...setup },
  };
}

function harness(findings: readonly Finding[] = []) {
  const processes: { request: BatchRequest; send: (event: BatchEvent) => void; exit: () => void; killed: boolean }[] = [];
  const start: StartBatchProcess = (batch, send, exit) => {
    const process = { request: batch, send, exit, killed: false };
    processes.push(process);
    return {
      kill: () => {
        process.killed = true;
      },
    };
  };
  const events: [number, BatchEvent][] = [];
  const batches = new Batches({ verdict: async () => ({ findings, included }) }, start, (windowId, event) => events.push([windowId, event]));
  return { batches, processes, events };
}

const balance = (result: unknown) => (result as { error: { error: unknown } }).error.error;

describe("starting a batch", () => {
  it("refuses a campaign with an error finding (S17.6)", async () => {
    const { batches, processes } = harness([error]);
    expect(balance(await batches.start(1, request()))).toEqual({ kind: "not-valid", findings: [error] });
    expect(processes).toEqual([]);
  });

  it.each([
    ["no seeds", { seeds: [] }, "seeds"],
    ["1001 seeds", { seeds: Array.from({ length: 1001 }, (_, index) => String(index)) }, "seeds"],
    ["a repeated seed", { seeds: ["1", "1"] }, "seeds"],
    ["a step limit of 0", { stepLimit: 0 }, "stepLimit"],
    ["a step limit of 10001", { stepLimit: 10_001 }, "stepLimit"],
    ["a script, before scripts exist", { policy: { kind: "script" as const, script: { steps: [] } } }, "policy"],
  ])("refuses %s, naming the field (S17.6)", async (_name, setup, field) => {
    const { batches, processes } = harness();
    expect(balance(await batches.start(1, request(setup)))).toEqual({ kind: "bad-setup", field });
    expect(processes).toEqual([]);
  });

  it("hands the process the included campaigns and forwards its events", async () => {
    const { batches, processes, events } = harness();
    expect(await batches.start(1, request())).toEqual({ ok: true, value: undefined });
    expect(processes[0]!.request.included).toEqual(included);
    processes[0]!.send({ kind: "finished", batchId: "batch" });
    processes[0]!.exit();
    expect(events).toEqual([[1, { kind: "finished", batchId: "batch" }]]);
    expect(processes[0]!.killed).toBe(true);
  });

  it("allows one batch per window (S17.8)", async () => {
    const { batches, processes } = harness();
    await batches.start(1, request());
    expect(balance(await batches.start(1, request()))).toEqual({ kind: "busy" });
    expect((await batches.start(2, request())).ok).toBe(true);
    processes[0]!.send({ kind: "finished", batchId: "batch" });
    expect((await batches.start(1, request())).ok).toBe(true);
  });

  it("reports a process that exits before it finishes", async () => {
    const { batches, processes, events } = harness();
    await batches.start(1, request());
    processes[0]!.exit();
    expect(events).toEqual([[1, { kind: "failed", batchId: "batch", error: { kind: "process-lost" } }]]);
  });

  it("cancels the batch it names, and no other", async () => {
    const { batches, processes, events } = harness();
    await batches.start(1, request());
    batches.cancel(1, "another");
    expect(processes[0]!.killed).toBe(false);
    batches.cancel(1, "batch");
    expect(processes[0]!.killed).toBe(true);
    expect(events).toEqual([[1, { kind: "cancelled", batchId: "batch" }]]);
    expect((await batches.start(1, request())).ok).toBe(true);
  });

  it("kills the batch of a window that goes, and says nothing more", async () => {
    const { batches, processes, events } = harness();
    await batches.start(1, request());
    batches.stop(1);
    processes[0]!.exit();
    expect(processes[0]!.killed).toBe(true);
    expect(events).toEqual([]);
  });
});

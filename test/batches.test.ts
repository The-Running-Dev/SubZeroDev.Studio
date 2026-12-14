// The shell's side of a batch: S17.6, the one-batch-per-window rule of S17.8, and S20.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StartBatchProcess } from "../src/experiment/client.ts";
import type { ExperimentSetup, BatchEvent, BatchRequest, Finding } from "../src/shared/contract.ts";
import { Batches } from "../src/shell/batches.ts";
import { contentNumbers } from "../src/ui/candidate.ts";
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
  const processes: { request: BatchRequest; skip: number; send: (event: BatchEvent) => void; exit: () => void; killed: boolean }[] = [];
  const start: StartBatchProcess = (batch, skip, send, exit) => {
    const process = { request: batch, skip, send, exit, killed: false };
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
    ["a script with an entry that is no move", { policy: { kind: "script" as const, script: { steps: [{ kind: "action" }] } } as unknown as ExperimentSetup["policy"] }, "policy"],
  ])("refuses %s, naming the field (S17.6)", async (_name, setup, field) => {
    const { batches, processes } = harness();
    expect(balance(await batches.start(1, request(setup)))).toEqual({ kind: "bad-setup", field });
    expect(processes).toEqual([]);
  });

  const tried = (operations: unknown): BatchRequest["candidate"] =>
    ({ change: { edit: { label: "Change", operations }, before: 0, after: 1 }, document: simulationFixture() }) as BatchRequest["candidate"];
  const number = contentNumbers(simulationFixture())[0]!;
  const replace = { op: "replace", path: number.at, value: number.value + 1 };

  it.each([
    ["two operations", [replace, replace]],
    ["an add", [{ ...replace, op: "add" }]],
    ["a text in place of a number", [{ ...replace, value: "1" }]],
    ["a number in place of no number", [{ op: "replace", path: "/campaign/id", value: 1 }]],
    ["a path that names nothing", [{ op: "replace", path: "/campaign/content/__proto__/x", value: 1 }]],
    ["an array's length", [{ op: "replace", path: `${contentNumbers(simulationFixture()).find(({ at }) => /\/\d+\//.test(at))!.at.replace(/\/\d+\/.*$/, "")}/length`, value: 0 }]],
  ])("refuses a candidate of %s (S22.1)", async (_name, operations) => {
    const { batches, processes } = harness();
    expect(balance(await batches.start(1, { ...request(), candidate: tried(operations) }))).toEqual({ kind: "bad-setup", field: "candidate" });
    expect(processes).toEqual([]);
  });

  it("refuses a candidate with an error finding and shows its findings (S22.1)", async () => {
    let checks = 0;
    const processes: unknown[] = [];
    const batches = new Batches(
      { verdict: async () => ({ findings: checks++ === 0 ? [] : [error], included: [] }) },
      (...args) => (processes.push(args), { kill: () => {} }),
      () => {},
    );
    expect(balance(await batches.start(1, { ...request(), candidate: tried([replace]) }))).toEqual({ kind: "not-valid", findings: [error] });
    expect(processes).toEqual([]);
  });

  it("makes the candidate arm from the base and the one number, and times its run out as its own (invariant 27)", async () => {
    vi.useFakeTimers();
    const { batches, processes, events } = harness();
    await batches.start(1, { ...request(), candidate: tried([replace]) });
    expect(contentNumbers(processes[0]!.request.candidate!.document)[0]!.value).toBe(number.value + 1);
    processes[0]!.send({ kind: "started", batchId: "batch", engineVersion: "0", baseDigest: "d", metrics: [], notExercised: [] });
    processes[0]!.send({ kind: "run", batchId: "batch", record: { arm: "base", seed: "1", status: "completed", reason: null, steps: [], refusals: [], ending: null, metrics: {} } });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(events.flatMap(([, event]) => (event.kind === "run" ? [`${event.record.arm} ${event.record.reason ?? event.record.status}`] : []))).toEqual(["base completed", "candidate timeout"]);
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

describe("a batch that hangs or is stopped", () => {
  afterEach(() => vi.useRealTimers());

  const started: BatchEvent = { kind: "started", batchId: "batch", engineVersion: "0", baseDigest: "d", metrics: [], notExercised: [] };
  const run = (seed: string): BatchEvent => ({
    kind: "run",
    batchId: "batch",
    record: { arm: "base", seed, status: "completed", reason: null, steps: [], refusals: [], ending: null, metrics: { steps: 0 } },
  });
  const seeds = (events: readonly [number, BatchEvent][]) => events.flatMap(([, event]) => (event.kind === "run" ? [`${event.record.seed} ${event.record.reason ?? event.record.status}`] : []));

  it("gives up a silent run and has a new process take the rest (S20.3)", async () => {
    vi.useFakeTimers();
    const { batches, processes, events } = harness();
    await batches.start(1, request({ seeds: ["1", "2", "3"] }));
    processes[0]!.send(started);
    processes[0]!.send(run("1"));
    vi.advanceTimersByTime(29_999);
    expect(processes).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(processes[0]!.killed).toBe(true);
    expect(processes[1]!.skip).toBe(2);
    // The killed process is no longer heard.
    processes[0]!.send(run("2"));
    processes[0]!.exit();
    processes[1]!.send(run("3"));
    processes[1]!.send({ kind: "finished", batchId: "batch" });
    expect(seeds(events)).toEqual(["1 completed", "2 timeout", "3 completed"]);
    expect(events.at(-1)![1].kind).toBe("finished");
  });

  it("finishes when the run it gives up is the last (S20.3)", async () => {
    vi.useFakeTimers();
    const { batches, processes, events } = harness();
    await batches.start(1, request());
    processes[0]!.send(started);
    vi.advanceTimersByTime(30_000);
    expect(processes).toHaveLength(1);
    expect(seeds(events)).toEqual(["1 timeout"]);
    expect(events.at(-1)![1].kind).toBe("finished");
  });

  it("gives up no run once every run is recorded", async () => {
    vi.useFakeTimers();
    const { batches, processes, events } = harness();
    await batches.start(1, request());
    processes[0]!.send(started);
    processes[0]!.send(run("1"));
    vi.advanceTimersByTime(30_000);
    expect(seeds(events)).toEqual(["1 completed"]);
    expect(events.at(-1)![1].kind).toBe("finished");
  });

  it("stays cancelled when the check it was waiting on then fails", async () => {
    let fail = (_error: Error): void => {};
    const events: BatchEvent[] = [];
    const batches = new Batches(
      { verdict: () => new Promise<never>((_resolve, reject) => (fail = reject)) },
      () => ({ kill: () => {} }),
      (_windowId, event) => events.push(event),
    );
    const starting = batches.start(1, request());
    batches.cancel(1, "batch");
    fail(new Error("host gone"));
    expect(await starting).toEqual({ ok: true, value: undefined });
    expect(events.map((event) => event.kind)).toEqual(["cancelled"]);
  });

  it("fails a batch that never starts", async () => {
    vi.useFakeTimers();
    const { batches, events } = harness();
    await batches.start(1, request());
    vi.advanceTimersByTime(30_000);
    expect(events).toMatchObject([[1, { kind: "failed", error: { kind: "engine-failed" } }]]);
  });

  it("does not restart a process that exits, or time a cancelled one (S20.1, S20.4)", async () => {
    vi.useFakeTimers();
    const { batches, processes, events } = harness();
    await batches.start(1, request({ seeds: ["1", "2"] }));
    processes[0]!.exit();
    await batches.start(2, request());
    batches.cancel(2, "batch");
    vi.advanceTimersByTime(60_000);
    expect(processes).toHaveLength(2);
    expect(events.map(([, event]) => event.kind)).toEqual(["failed", "cancelled"]);
  });
});

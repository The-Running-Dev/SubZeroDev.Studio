// The batch runner against the real engine: S17.1 to S17.5.
import { fromPortable } from "@the-running-dev/game-engine";
import { createPlaytest } from "@the-running-dev/game-engine/authoring";
import { describe, expect, it, vi } from "vitest";
import { runBatch } from "../src/experiment/runner.ts";
import { simulationAdapter } from "../src/experiment/simulation.ts";
import { worldAdapter } from "../src/experiment/world.ts";
import type { BatchEvent, BatchRequest, PortableCampaign, RunRecord } from "../src/shared/contract.ts";
import { simulationFixture, worldFixture } from "./fixtures.ts";
import { readHollowMoon } from "./support.ts";

const SEEDS = Array.from({ length: 20 }, (_, index) => String(index + 1));

function request(base: PortableCampaign, seeds: readonly string[] = SEEDS, stepLimit = 200): BatchRequest {
  return {
    batchId: "batch",
    baseRevision: 1,
    base,
    candidate: null,
    included: [],
    setup: { policy: { kind: "seeded-random" }, seeds, stepLimit, targets: [], hostResults: {} },
  };
}

async function play(batch: BatchRequest): Promise<{ events: BatchEvent[]; records: RunRecord[] }> {
  const events: BatchEvent[] = [];
  await runBatch(batch, (event) => events.push(event));
  return { events, records: events.flatMap((event) => (event.kind === "run" ? [event.record] : [])) };
}

/** Plays a record's steps in a new engine session and returns the last scene and the ending. */
async function replay(campaign: PortableCampaign, record: RunRecord) {
  const playtest = createPlaytest([fromPortable(campaign).built]).value!;
  const session = await playtest.client.createSession({ campaignId: campaign.campaign.id, seed: record.seed });
  const { sessionId, scene: first } = session.value;
  let scene = first;
  for (const step of record.steps) {
    if (step.kind !== "action") throw new Error("A simulation run reports no host result.");
    const result = (await playtest.client.submitAction(sessionId, step.actionId, step.params)).value;
    expect(result.errors).toEqual([]);
    scene = result.scene ?? (await playtest.client.getScene(sessionId)).value;
  }
  const { outcome } = await playtest.record(sessionId, record.seed);
  return { first, scene, ending: (outcome.terminal as { terminalId?: string | null }).terminalId ?? null };
}

describe("a batch of a simulation", () => {
  const campaign = simulationFixture();

  it("reports one run per seed, in seed order, then finishes (S17.1)", async () => {
    const { events, records } = await play(request(campaign));
    expect(events[0]?.kind).toBe("started");
    expect(events.at(-1)?.kind).toBe("finished");
    expect(records.map((record) => record.seed)).toEqual(SEEDS);
    for (const record of records) expect(["completed", "cut-off"], `${record.seed}: ${record.reason}`).toContain(record.status);
  });

  it("gives equal records for the same request (S17.2)", async () => {
    const batch = request(campaign, SEEDS.slice(0, 5));
    expect((await play(batch)).records).toEqual((await play(batch)).records);
  });

  it("replays each record to the same ending and metrics (S17.3, S17.4)", async () => {
    const { records } = await play(request(campaign));
    for (const record of records) {
      const replayed = await replay(campaign, record);
      expect(replayed.ending).toBe(record.ending);
      expect(record.metrics).toEqual({ steps: record.steps.length, ...simulationAdapter.measure(replayed.first, replayed.scene) });
      expect(Object.keys(record.metrics).sort()).toEqual(["cash", "goalsMet", "steps", "weeksElapsed"]);
    }
    expect(records.some((record) => record.metrics["weeksElapsed"]! > 0)).toBe(true);
  });

  it("never submits what the view cannot fill, and names it (S17.5)", async () => {
    const { events, records } = await play(request(campaign));
    const started = events[0];
    if (started?.kind !== "started") throw new Error("The batch did not start.");
    expect(started.notExercised).toContain("enroll_course");
    const submitted = records.flatMap((record) => record.steps.map((step) => (step.kind === "action" ? step.params?.["actionType"] : undefined)));
    expect(submitted.filter((type) => started.notExercised.includes(String(type)))).toEqual([]);
    expect(submitted.length).toBeGreaterThan(0);
  });

  it("fails the run that throws, with the message, and goes on (S20.2)", async () => {
    const moves = vi.spyOn(simulationAdapter, "moves").mockImplementationOnce(() => {
      throw new Error("broken");
    });
    const { events, records } = await play(request(campaign, ["1", "2"]));
    moves.mockRestore();
    expect(records[0]).toMatchObject({ status: "failed", reason: "broken" });
    expect(records[1]?.status).not.toBe("failed");
    expect(events.at(-1)?.kind).toBe("finished");
  });

  it("leaves out the runs already recorded, without starting the batch again (S20.3)", async () => {
    const events: BatchEvent[] = [];
    await runBatch(request(campaign, ["1", "2", "3"]), (event) => events.push(event), 2);
    expect(events.map((event) => (event.kind === "run" ? event.record.seed : event.kind))).toEqual(["3", "finished"]);
  });

  it("cuts a run off at the step limit", async () => {
    const { records } = await play(request(campaign, ["1"], 1));
    expect(records[0]).toMatchObject({ status: "cut-off", reason: "step-limit", ending: null, metrics: { steps: 1 } });
  });

  it("fails the batch, without records, when the campaign does not build", async () => {
    const broken = structuredClone(campaign) as unknown as { campaign: { kindId: string } };
    broken.campaign.kindId = "no-such-kind";
    const { events } = await play(request(broken as unknown as PortableCampaign, ["1"]));
    expect(events.map((event) => event.kind)).toEqual(["failed"]);
  });
});

describe("a batch of a story", () => {
  const campaign = readHollowMoon() as unknown as PortableCampaign;
  const content = campaign.campaign.content as unknown as {
    variables: Record<string, { initial: string | number | boolean }>;
    nodes: Record<string, { awaits?: { result: string; values: Record<string, unknown> } }>;
  };
  // An import that changes nothing, and every fight won with the same health left.
  const hostResults = {
    import: Object.fromEntries(Object.keys(content.nodes["start"]!.awaits!.values).map((name) => [name, content.variables[name]!.initial])),
    wave: { hp: 60 },
  };
  const supplied = (seeds = SEEDS, stepLimit = 200): BatchRequest => {
    const batch = request(campaign, seeds, stepLimit);
    return { ...batch, setup: { ...batch.setup, hostResults } };
  };

  it("blocks a run at a wait the setup gives no values for, naming it (S19.1)", async () => {
    const { records } = await play(request(campaign, SEEDS.slice(0, 3)));
    expect(records.map((record) => [record.status, record.reason])).toEqual(Array(3).fill(["blocked", "host-result import"]));
  });

  it("reports exactly the supplied values and goes on (S19.2)", async () => {
    const { records } = await play(supplied());
    const reports = records.flatMap((record) => record.steps.flatMap((step) => (step.kind === "result" ? [step.report] : [])));
    expect(new Set(reports.map((report) => report.resultId))).toEqual(new Set(["import", "wave"]));
    for (const report of reports) expect(report.values).toEqual(hostResults[report.resultId as keyof typeof hostResults]);
  });

  it("names the ending of every completed run, with none blocked or failed (S19.3)", async () => {
    const { records } = await play(supplied(SEEDS, 2000));
    expect(records.map((record) => record.seed)).toEqual(SEEDS);
    for (const record of records) {
      expect(["completed", "cut-off"], `${record.seed}: ${record.reason}`).toContain(record.status);
      if (record.status === "completed") expect(record.ending).toEqual(expect.any(String));
    }
    expect(records.filter((record) => record.status === "completed").length).toBeGreaterThan(0);
  }, 300_000);

  it("carries the steps and the numbers the player can see, and replays (S19.4, S19.5)", async () => {
    const batch = supplied(SEEDS.slice(0, 3), 100);
    const { events, records } = await play(batch);
    const started = events[0];
    if (started?.kind !== "started") throw new Error("The batch did not start.");
    expect(started.metrics.map((metric) => metric.id)).toEqual(expect.arrayContaining(["steps", "var:hp", "var:gold", "var:level"]));
    expect((await play(batch)).records).toEqual(records);
    for (const record of records) {
      const playtest = createPlaytest([fromPortable(campaign).built]).value!;
      const { sessionId } = (await playtest.client.createSession({ campaignId: campaign.campaign.id, seed: record.seed })).value;
      for (const step of record.steps) {
        const result =
          step.kind === "action"
            ? (await playtest.client.submitAction(sessionId, step.actionId, step.params)).value
            : await playtest.sessions.reportResult(sessionId, step.report);
        expect(result.errors).toEqual([]);
      }
      const view = (await playtest.client.getScene(sessionId)).value.view.kindView as { stats: { var: string; value: unknown }[] };
      const numbers = view.stats.filter((stat) => typeof stat.value === "number").map((stat) => [`var:${stat.var}`, stat.value]);
      expect(record.metrics).toEqual({ steps: record.steps.length, ...Object.fromEntries(numbers) });
    }
  });
});

describe("a batch of a world", () => {
  const campaign = worldFixture();

  // Red until the engine stops throwing "Validated world-graph map has no exit" when a build covers the
  // only exit (engine issue 780): such a run is reported as failed, not hidden or worked around.
  it("gives 20 records, none stuck or failed (S18.1)", async () => {
    const { records } = await play(request(campaign, SEEDS, 100));
    expect(records).toHaveLength(20);
    for (const record of records) expect(["completed", "cut-off"], `${record.seed}: ${record.reason}`).toContain(record.status);
  });

  it("carries ticks, cash, total revenue, total expenses and steps (S18.2)", async () => {
    const { records } = await play(request(campaign, SEEDS.slice(0, 5), 100));
    for (const record of records.filter((entry) => entry.status !== "failed")) {
      expect(Object.keys(record.metrics).sort()).toEqual(["cash", "expensesTotal", "revenueTotal", "steps", "ticks"]);
    }
    expect(records.some((record) => record.metrics["ticks"]! > 0)).toBe(true);
  });

  it("gives equal records for the same request (S18.3, S17.2)", async () => {
    const batch = request(campaign, SEEDS.slice(0, 5), 100);
    expect((await play(batch)).records).toEqual((await play(batch)).records);
  });

  it("replays each run that did not fail to the same ending and metrics (S18.3, S17.3)", async () => {
    const { records } = await play(request(campaign, SEEDS, 100));
    const kept = records.filter((record) => record.status !== "failed");
    expect(kept.length).toBeGreaterThan(0);
    for (const record of kept) {
      const replayed = await replay(campaign, record);
      expect(replayed.ending).toBe(record.ending);
      expect(record.metrics).toEqual({ steps: record.steps.length, ...worldAdapter.measure(replayed.first, replayed.scene) });
    }
  });

  it("never submits what the view cannot fill, and names it (S18.3, S17.5)", async () => {
    const { events } = await play(request(campaign, SEEDS.slice(0, 5), 100));
    const started = events[0];
    if (started?.kind !== "started") throw new Error("The batch did not start.");
    expect(started.notExercised).toEqual(worldAdapter.notExercised);
  });
});

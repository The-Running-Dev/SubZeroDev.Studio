// The batch runner against the real engine: S17.1 to S17.5.
import { fromPortable } from "@the-running-dev/game-engine";
import { createPlaytest } from "@the-running-dev/game-engine/authoring";
import { describe, expect, it } from "vitest";
import { runBatch } from "../src/experiment/runner.ts";
import { simulationAdapter } from "../src/experiment/simulation.ts";
import { worldAdapter } from "../src/experiment/world.ts";
import type { BatchEvent, BatchRequest, PortableCampaign, RunRecord } from "../src/shared/contract.ts";
import { simulationFixture, worldFixture } from "./fixtures.ts";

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

describe("a batch of a world", () => {
  const campaign = worldFixture();

  it("gives one record for each of 20 seeds, none stuck or failed (S18.1)", async () => {
    const { events, records } = await play(request(campaign, SEEDS, 100));
    expect(events.at(-1)?.kind).toBe("finished");
    expect(records.map((record) => record.seed)).toEqual(SEEDS);
    for (const record of records) expect(["completed", "cut-off"], `${record.seed}: ${record.reason}`).toContain(record.status);
  });

  it("records what the player's view shows, and replays to it (S18.2, S17.3)", async () => {
    const { records } = await play(request(campaign, SEEDS.slice(0, 5), 100));
    for (const record of records) {
      const replayed = await replay(campaign, record);
      expect(replayed.ending).toBe(record.ending);
      const view = replayed.scene.view.kindView as { tick: number; finances: Record<string, number> };
      expect(record.metrics).toEqual({
        steps: record.steps.length,
        ticks: view.tick,
        cash: view.finances["cashCents"],
        revenue: view.finances["revenueTotalCents"],
        expenses: view.finances["expensesTotalCents"],
      });
    }
    expect(records.some((record) => record.metrics["ticks"]! > 0)).toBe(true);
    expect(records.some((record) => record.metrics["expenses"]! > 0)).toBe(true);
  });

  it("gives equal records for the same request (S17.2)", async () => {
    const batch = request(campaign, SEEDS.slice(0, 3), 100);
    expect((await play(batch)).records).toEqual((await play(batch)).records);
  });

  it("submits only what the view can fill (S17.5)", async () => {
    const { events, records } = await play(request(campaign, SEEDS.slice(0, 5), 100));
    const started = events[0];
    if (started?.kind !== "started") throw new Error("The batch did not start.");
    expect(started.notExercised).toEqual(worldAdapter.notExercised);
    const submitted = new Set(records.flatMap((record) => record.steps.map((step) => (step.kind === "action" ? step.actionId : ""))));
    expect(submitted).toContain("advance_ticks");
    expect(submitted).toContain("build");
  });
});

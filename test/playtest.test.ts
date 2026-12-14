import { describe, expect, it } from "vitest";
import { fromPortable, type ActionParams, type PendingResult, type PortableCampaign } from "@the-running-dev/game-engine";
import { createPlaytest } from "@the-running-dev/game-engine/authoring";
import { Playtests } from "../src/engine-host/playtest.ts";
import { runBatch } from "../src/experiment/runner.ts";
import type { BatchRequest, PlaytestView, Result, PlaytestError, RunRecord, Script } from "../src/shared/contract.ts";
import { readHollowMoon } from "./support.ts";

const SEED = "studio-s4";
const WINDOW = 1;

function hollowMoon(): PortableCampaign {
  return readHollowMoon() as unknown as PortableCampaign;
}

/** Hollow Moon under Node, through the engine's own playtest and nothing of Studio's. */
async function nodeSession(document: PortableCampaign, seed: string) {
  const created = createPlaytest([fromPortable(document).built]);
  if (!created.ok || !created.value) throw new Error("Hollow Moon did not build");
  const { client, sessions } = created.value;
  const session = await client.createSession({ campaignId: document.campaign.id, seed });
  return { client, sessions, sessionId: session.value.sessionId, text: session.text };
}

type Step = { readonly act: string; readonly params?: ActionParams } | { readonly report: (pending: PendingResult) => ActionParams };

/** Every value at its lowest, with the hit points given: what a host reports when an encounter ends with the player on `hp`. */
function endedWith(hp: number): (pending: PendingResult) => ActionParams {
  return (pending) => {
    const values: Record<string, string | number | boolean> = {};
    for (const [name, decl] of Object.entries(pending.values)) {
      values[name] = name === "hp" ? hp : decl.type === "int" ? decl.min : decl.type === "bool" ? false : (decl.values[0] ?? "");
    }
    return values;
  };
}

/** Start to the `fallen` ending: the imported character walks the road, survives one wave and falls in the next. */
const ROUTE: readonly Step[] = [
  { report: endedWith(100) },
  { act: "travel-road" },
  { report: endedWith(60) },
  { act: "travel-forest" },
  { report: endedWith(0) },
];

function value(result: Result<PlaytestView, PlaytestError>): PlaytestView {
  if (!result.ok) throw new Error(`Expected a view, got ${JSON.stringify(result.error)}`);
  return result.value;
}

describe("playtests", () => {
  it("S4.1: the start scene's text is exactly the TextClient's for the same campaign and seed", async () => {
    const node = await nodeSession(hollowMoon(), SEED);
    const view = value(await new Playtests().start(WINDOW, 0, hollowMoon(), [], SEED));
    expect(view.text).toBe(node.text);
    expect(view.text.length).toBeGreaterThan(0);
    expect(view.seed).toBe(SEED);
    expect(view.revision).toBe(0);
    expect(view.last).toBeNull();
  });

  it("S4.2: a recorded route of actions and reports reaches its ending, every text matching the Node run", async () => {
    const node = await nodeSession(hollowMoon(), SEED);
    const recorded: { step: Step; text: string; sent: ActionParams | undefined }[] = [];
    for (const step of ROUTE) {
      if ("act" in step) {
        const submitted = await node.client.submitAction(node.sessionId, step.act, step.params);
        expect(submitted.value.ok).toBe(true);
        recorded.push({ step, text: submitted.text, sent: step.params });
      } else {
        const pending = await node.sessions.pendingResult(node.sessionId);
        if (pending === null) throw new Error("The route expected a result to report");
        const values = step.report(pending);
        const reported = await node.sessions.reportResult(node.sessionId, { resultId: pending.resultId, ticket: pending.ticket, values });
        expect(reported.ok).toBe(true);
        recorded.push({ step, text: (await node.client.getScene(node.sessionId)).text, sent: values });
      }
    }
    const ended = await node.client.getScene(node.sessionId);
    expect(ended.value.status).toBe("ended");

    const playtests = new Playtests();
    let view = value(await playtests.start(WINDOW, 0, hollowMoon(), [], SEED));
    expect(view.text).toBe(node.text);
    for (const { step, text, sent } of recorded) {
      if ("act" in step) {
        view = value(await playtests.act(WINDOW, step.act, step.params));
      } else {
        const pending = view.pending;
        if (pending === null) throw new Error("The playtest did not wait on the result the route reports");
        view = value(await playtests.report(WINDOW, { resultId: pending.resultId, ticket: pending.ticket, values: sent ?? {} }));
      }
      expect(view.text).toBe(text);
      expect(view.last?.ok).toBe(true);
    }
    expect(view.scene.status).toBe("ended");
    expect(view.scene.body).toEqual(ended.value.body);
  });

  /** Plays `ROUTE` in a playtest, with a refused action in the middle that is no part of it. */
  async function played(): Promise<{ script: Script; view: PlaytestView }> {
    const playtests = new Playtests();
    let view = value(await playtests.start(WINDOW, 0, hollowMoon(), [], SEED));
    for (const step of ROUTE) {
      if ("act" in step) {
        expect((await playtests.act(WINDOW, "no-such-action")).ok).toBe(false);
        view = value(await playtests.act(WINDOW, step.act, step.params));
      } else {
        const pending = view.pending!;
        view = value(await playtests.report(WINDOW, { resultId: pending.resultId, ticket: pending.ticket, values: step.report(pending) }));
      }
    }
    const script = playtests.script(WINDOW);
    if (!script.ok) throw new Error(script.error.kind);
    return { script: script.value, view };
  }

  async function replayed(script: Script, seeds: readonly string[] = [SEED], candidate = false): Promise<RunRecord[]> {
    const request: BatchRequest = {
      batchId: "batch",
      baseRevision: 0,
      base: hollowMoon(),
      // The arms differ in nothing: what matters is that the route runs as each.
      candidate: candidate ? { change: { edit: { label: "Change", operations: [] }, before: 0, after: 0 }, document: hollowMoon() } : null,
      included: [],
      setup: { policy: { kind: "script", script }, seeds, stepLimit: 100, targets: [], hostResults: {} },
    };
    const records: RunRecord[] = [];
    await runBatch(request, (event) => {
      if (event.kind === "run") records.push(event.record);
    });
    return records;
  }

  it("S23.1: the script holds the accepted moves and reported results, in order", async () => {
    const { script } = await played();
    expect(script.steps.map((step) => (step.kind === "action" ? step.actionId : step.report.resultId))).toEqual(["import", "travel-road", "wave", "travel-forest", "wave"]);
    expect(new Playtests().script(WINDOW)).toEqual({ ok: false, error: { kind: "no-playtest" } });
  });

  it("S23.2: run with the playtest's seed, the script gives its ending", async () => {
    const { script, view } = await played();
    expect(view.scene.status).toBe("ended");
    const [record] = await replayed(script);
    expect([record!.status, record!.reason]).toEqual(["completed", null]);
    expect(record!.ending).toBe("fallen");
    expect(record!.metrics["steps"]).toBe(script.steps.length);
    expect(record!.steps.map((step) => step.kind)).toEqual(script.steps.map((step) => step.kind));
  });

  it("S23.3: a refused move ends the run as diverged, naming the step and the code, and nothing follows", async () => {
    const { script } = await played();
    const broken: Script = { steps: [script.steps[0]!, { kind: "action", actionId: "no-such-action" }, ...script.steps.slice(1)] };
    const [record] = await replayed(broken);
    expect(record!.status).toBe("diverged");
    expect(record!.refusals).toHaveLength(1);
    expect(record!.reason).toBe(`step 2: ${record!.refusals[0]!.code}`);
    expect(record!.steps).toHaveLength(1);
  });

  it("S23.4: a script that runs out before the game ends gives cut-off", async () => {
    const { script } = await played();
    const [record] = await replayed({ steps: script.steps.slice(0, 2) });
    expect([record!.status, record!.reason]).toEqual(["cut-off", "script-ran-out"]);
  });

  it("S23.5: a script runs as both arms of a comparison", async () => {
    const { script } = await played();
    const records = await replayed(script, [SEED, "another"], true);
    expect(records.map((record) => `${record.seed} ${record.arm}`)).toEqual([`${SEED} base`, `${SEED} candidate`, "another base", "another candidate"]);
    expect(records[0]!.ending).toBe(records[1]!.ending);
  });

  it("S4.4: restarting plays the revision it is given, and the running playtest is replaced", async () => {
    const playtests = new Playtests();
    value(await playtests.start(WINDOW, 0, hollowMoon(), [], SEED));
    const edited = hollowMoon();
    const strings = { ...edited.strings, "hollow-moon.town.text": "Briarhaven, edited." };
    const restarted = value(await playtests.start(WINDOW, 3, { ...edited, strings }, [], SEED));
    expect(restarted.revision).toBe(3);
    const report = restarted.pending;
    if (report === null) throw new Error("Hollow Moon starts waiting on its import");
    const after = value(await playtests.report(WINDOW, { resultId: report.resultId, ticket: report.ticket, values: endedWith(100)(report) }));
    expect(after.text).toContain("Briarhaven, edited.");
    expect(after.revision).toBe(3);
  });

  it("S4.5: an action the scene does not offer is refused and the playtest continues; with none running, no-playtest", async () => {
    const playtests = new Playtests();
    const started = value(await playtests.start(WINDOW, 0, hollowMoon(), [], SEED));
    const refused = await playtests.act(WINDOW, "no-such-action");
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.kind).toBe("action-refused");
    if (refused.error.kind !== "action-refused") return;
    expect(refused.error.result.errors.length).toBeGreaterThan(0);
    // Still running, on the same wait.
    const pending = started.pending;
    if (pending === null) throw new Error("Hollow Moon starts waiting on its import");
    const reported = await playtests.report(WINDOW, { resultId: pending.resultId, ticket: pending.ticket, values: endedWith(100)(pending) });
    expect(reported.ok).toBe(true);

    expect(await new Playtests().act(WINDOW, "travel-road")).toEqual({ ok: false, error: { kind: "no-playtest" } });
    playtests.stop(WINDOW);
    expect(await playtests.act(WINDOW, "travel-road")).toEqual({ ok: false, error: { kind: "no-playtest" } });
  });

  it("S4.6: pending names the result and its values; a refused report keeps the playtest; with none running, no-playtest", async () => {
    const playtests = new Playtests();
    const started = value(await playtests.start(WINDOW, 0, hollowMoon(), [], SEED));
    const pending = started.pending;
    if (pending === null) throw new Error("Hollow Moon starts waiting on its import");
    expect(pending.resultId).toBe("import");
    expect(pending.values.hp).toEqual({ type: "int", min: 0, max: 236 });
    expect(pending.values.cleared_beacon).toEqual({ type: "bool" });
    expect(pending.values.location?.type).toBe("enum");

    const values = endedWith(100)(pending);
    const outOfRange = await playtests.report(WINDOW, { resultId: pending.resultId, ticket: pending.ticket, values: { ...values, hp: 999 } });
    const staleTicket = await playtests.report(WINDOW, { resultId: pending.resultId, ticket: pending.ticket + 1, values });
    for (const refused of [outOfRange, staleTicket]) {
      expect(refused.ok).toBe(false);
      if (!refused.ok) expect(refused.error.kind).toBe("action-refused");
    }
    // Still waiting on the same result, and a good report now lands.
    const reported = value(await playtests.report(WINDOW, { resultId: pending.resultId, ticket: pending.ticket, values }));
    expect(reported.last?.ok).toBe(true);
    expect(reported.pending).toBeNull();

    const none = await new Playtests().report(WINDOW, { resultId: pending.resultId, ticket: pending.ticket, values });
    expect(none).toEqual({ ok: false, error: { kind: "no-playtest" } });
  });

  it("a window's playtest is its own: another window has none", async () => {
    const playtests = new Playtests();
    value(await playtests.start(WINDOW, 0, hollowMoon(), [], SEED));
    expect(await playtests.act(WINDOW + 1, "travel-road")).toEqual({ ok: false, error: { kind: "no-playtest" } });
  });

  it("stopping or restarting one window's playtest leaves another window's running", async () => {
    const playtests = new Playtests();
    value(await playtests.start(WINDOW, 0, hollowMoon(), [], SEED));
    value(await playtests.start(WINDOW + 1, 0, hollowMoon(), [], SEED));
    value(await playtests.start(WINDOW, 1, hollowMoon(), [], SEED));
    playtests.stop(WINDOW);
    expect(await playtests.act(WINDOW, "travel-road")).toEqual({ ok: false, error: { kind: "no-playtest" } });
    // Still running: an action the scene does not offer is refused, not met with no-playtest.
    const other = await playtests.act(WINDOW + 1, "no-such-action");
    expect(!other.ok && other.error.kind).toBe("action-refused");
  });

  it("picks a seed when none is given", async () => {
    const view = value(await new Playtests(() => "chosen").start(WINDOW, 0, hollowMoon()));
    expect(view.seed).toBe("chosen");
  });

  it("a campaign the engine will not build is not-valid, with its errors as findings", async () => {
    const broken = hollowMoon();
    const content = (broken.campaign as unknown as { content: { startNodeId: string } }).content;
    const result = await new Playtests().start(WINDOW, 0, { ...broken, campaign: { ...broken.campaign, content: { ...content, startNodeId: "nowhere" } } } as PortableCampaign, [], SEED);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("not-valid");
    if (result.error.kind !== "not-valid") return;
    expect(result.error.findings.some((finding) => finding.severity === "error")).toBe(true);
  });
});

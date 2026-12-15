// A batch of runs. Every run builds the campaign, starts a new anonymous session with the run's seed
// and lets the policy play it; the engine accepts or refuses every move (invariants 23, 24).
import { digestPortableCampaign, ENGINE_VERSION, fromPortable } from "@the-running-dev/game-engine";
import { createPlaytest } from "@the-running-dev/game-engine/authoring";
import type { Arm, BatchEvent, BatchRequest, ExperimentSetup, PortableCampaign, RunRecord, RunStatus, ScriptStep } from "../shared/contract.js";
import type { KindAdapter, Move } from "./adapter.js";
import { drawer, drawMove } from "./random.js";
import { simulationAdapter } from "./simulation.js";
import { storyAdapter } from "./story.js";
import { worldAdapter } from "./world.js";

const ADAPTERS: Readonly<Record<string, KindAdapter>> = { simulation: simulationAdapter, "story-graph": storyAdapter, "world-graph": worldAdapter };

/** Plays every run of the batch, seed by seed, and emits each record as it finishes. Never throws. */
export async function runBatch(request: BatchRequest, emit: (event: BatchEvent) => void, skip = 0): Promise<void> {
  const { batchId, base, included, setup } = request;
  try {
    const kind = base.campaign.kindId;
    const adapter = ADAPTERS[kind];
    if (!adapter) throw new Error(`Studio cannot balance a ${kind} campaign yet.`);
    // The process that takes over after a timeout goes on where the last one stopped: the batch has
    // already started.
    if (skip === 0) {
      const begun = await started(batchId, adapter, base, included, setup.seeds);
      // Like the base, a candidate that does not build fails the batch.
      if (request.candidate) build(request.candidate.document, included);
      emit(begun);
    }
    const arms: readonly (readonly [Arm, PortableCampaign])[] = [["base", base], ...(request.candidate ? [["candidate", request.candidate.document] as const] : [])];
    // Seed by seed, base then candidate: both arms get the same seeds and setup (invariant 27).
    const runs = setup.seeds.flatMap((seed) => arms.map(([arm, document]) => ({ seed, arm, document })));
    for (const { seed, arm, document } of runs.slice(skip)) {
      emit({ kind: "run", batchId, record: await run(adapter, arm, document, included, seed, setup) });
    }
    emit({ kind: "finished", batchId });
  } catch (error) {
    emit({ kind: "failed", batchId, error: { kind: "engine-failed", message: message(error) } });
  }
}

async function started(
  batchId: string,
  adapter: KindAdapter,
  base: PortableCampaign,
  included: readonly PortableCampaign[],
  seeds: readonly string[],
): Promise<BatchEvent> {
  // A campaign that does not build fails the batch, not each of its runs.
  const first = await firstScene(base, included, seeds);
  // An included campaign's variables keep its own label keys.
  const strings = Object.assign({}, ...included.map((campaign) => campaign.strings), base.strings) as Record<string, string>;
  return {
    kind: "started",
    batchId,
    engineVersion: ENGINE_VERSION,
    baseDigest: await digestPortableCampaign(base),
    metrics: adapter.metrics(first, strings),
    notExercised: adapter.notExercised,
  };
}

/**
 * The first scene of the first seed that starts, which shows the metrics the campaign has. A seed the
 * engine throws on is that run's failure, not the batch's.
 */
async function firstScene(base: PortableCampaign, included: readonly PortableCampaign[], seeds: readonly string[]) {
  const playtest = build(base, included);
  let thrown: unknown;
  for (const seed of seeds) {
    try {
      return (await playtest.client.createSession({ campaignId: base.campaign.id, seed })).value.scene;
    } catch (error) {
      thrown = error;
    }
  }
  throw thrown;
}

function build(document: PortableCampaign, included: readonly PortableCampaign[]) {
  const created = createPlaytest([fromPortable(document).built, ...included.map((campaign) => fromPortable(campaign).built)]);
  if (!created.ok || !created.value) throw new Error(`The campaign did not build: ${created.errors.map((issue) => issue.code).join(", ")}`);
  return created.value;
}

async function run(
  adapter: KindAdapter,
  arm: Arm,
  document: PortableCampaign,
  included: readonly PortableCampaign[],
  seed: string,
  { stepLimit, hostResults, policy }: ExperimentSetup,
): Promise<RunRecord> {
  const steps: ScriptStep[] = [];
  const refusals: { step: number; actionId: string; code: string }[] = [];
  let metrics: () => Record<string, number> = () => ({});
  const record = (status: RunStatus, reason: string | null, ending: string | null = null): RunRecord => ({
    arm,
    seed,
    status,
    reason,
    steps,
    refusals,
    ending,
    metrics: { steps: steps.length, ...metrics() },
  });

  try {
    const playtest = build(document, included);
    const session = await playtest.client.createSession({ campaignId: document.campaign.id, seed });
    const { sessionId, scene: first } = session.value;
    let scene = first;
    metrics = () => adapter.measure(first, scene);

    while (scene.status === "active") {
      if (steps.length >= stepLimit) return record("cut-off", "step-limit");
      const pending = await playtest.sessions.pendingResult(sessionId);
      const step = steps.length;
      if (policy.kind === "script") {
        // The route is replayed as it was played; a refused entry ends the run, never skipped.
        const next = policy.script.steps[step];
        if (next === undefined) return record("cut-off", "script-ran-out");
        const result =
          next.kind === "action"
            ? (await playtest.client.submitAction(sessionId, next.actionId, next.params)).value
            : // A ticket belongs to the session that waits, not to the one the route was played in.
              await playtest.sessions.reportResult(sessionId, { ...next.report, ticket: pending?.ticket ?? next.report.ticket });
        if (!result.ok) {
          const code = result.errors[0]?.code ?? "refused";
          refusals.push({ step, actionId: next.kind === "action" ? next.actionId : next.report.resultId, code });
          return record("diverged", `step ${step + 1}: ${code}`);
        }
        steps.push(next.kind === "action" ? next : { kind: "result", report: { ...next.report, ticket: pending?.ticket ?? next.report.ticket } });
        scene = result.scene ?? (await playtest.client.getScene(sessionId)).value;
        continue;
      }
      if (pending) {
        // Only what the setup supplies is ever reported (invariant 28).
        const { resultId, ticket } = pending;
        const values = Object.hasOwn(hostResults, resultId) ? hostResults[resultId] : undefined;
        if (values === undefined) return record("blocked", `host-result ${resultId}`);
        const report = { resultId, ticket, values };
        const result = await playtest.sessions.reportResult(sessionId, report);
        if (!result.ok) {
          const code = result.errors[0]?.code ?? "refused";
          refusals.push({ step, actionId: resultId, code });
          return record("blocked", `host-result ${resultId} refused: ${code}`);
        }
        steps.push({ kind: "result", report });
        scene = result.scene ?? (await playtest.client.getScene(sessionId)).value;
        continue;
      }

      const draw = drawer(seed, step);
      let moves: readonly Move[] = adapter.moves(scene);
      let accepted = false;
      while (!accepted) {
        if (moves.length === 0) return record("stuck", "no-move-accepted");
        const move = drawMove(moves, draw);
        const result = (await playtest.client.submitAction(sessionId, move.actionId, move.params)).value;
        if (result.ok) {
          accepted = true;
          steps.push({ kind: "action", actionId: move.actionId, ...(move.params === undefined ? {} : { params: move.params }) });
          scene = result.scene ?? (await playtest.client.getScene(sessionId)).value;
        } else {
          refusals.push({ step, actionId: move.actionId, code: result.errors[0]?.code ?? "refused" });
          moves = moves.filter((other) => other !== move);
        }
      }
    }
    const { outcome } = await playtest.record(sessionId, seed);
    return record("completed", null, endingOf(outcome.terminal));
  } catch (error) {
    return record("failed", message(error));
  }
}

/** The ending's name, where the kind's outcome names one. */
function endingOf(terminal: unknown): string | null {
  const id = typeof terminal === "object" && terminal !== null ? (terminal as { terminalId?: unknown }).terminalId : undefined;
  return typeof id === "string" ? id : null;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

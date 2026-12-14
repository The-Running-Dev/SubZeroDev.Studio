// A batch of runs. Every run builds the campaign, starts a new anonymous session with the run's seed
// and lets the policy play it; the engine accepts or refuses every move (invariants 23, 24).
import { digestPortableCampaign, ENGINE_VERSION, fromPortable } from "@the-running-dev/game-engine";
import { createPlaytest } from "@the-running-dev/game-engine/authoring";
import type { BatchEvent, BatchRequest, PortableCampaign, RunRecord, RunStatus, ScriptStep } from "../shared/contract.js";
import type { KindAdapter, Move } from "./adapter.js";
import { drawer, drawMove } from "./random.js";
import { simulationAdapter } from "./simulation.js";
import { worldAdapter } from "./world.js";

const ADAPTERS: Readonly<Record<string, KindAdapter>> = { simulation: simulationAdapter, "world-graph": worldAdapter };

/** Plays every run of the batch, seed by seed, and emits each record as it finishes. Never throws. */
export async function runBatch(request: BatchRequest, emit: (event: BatchEvent) => void, skip = 0): Promise<void> {
  const { batchId, base, included, setup } = request;
  try {
    const kind = base.campaign.kindId;
    const adapter = ADAPTERS[kind];
    if (!adapter) throw new Error(`Studio cannot balance a ${kind} campaign yet.`);
    emit({
      kind: "started",
      batchId,
      engineVersion: ENGINE_VERSION,
      baseDigest: await digestPortableCampaign(base),
      metrics: adapter.metrics,
      notExercised: adapter.notExercised,
    });
    // A campaign that does not build fails the batch, not each of its runs.
    build(base, included);
    for (const seed of setup.seeds.slice(skip)) {
      emit({ kind: "run", batchId, record: await run(adapter, base, included, seed, setup.stepLimit) });
    }
    emit({ kind: "finished", batchId });
  } catch (error) {
    emit({ kind: "failed", batchId, error: { kind: "engine-failed", message: message(error) } });
  }
}

function build(document: PortableCampaign, included: readonly PortableCampaign[]) {
  const created = createPlaytest([fromPortable(document).built, ...included.map((campaign) => fromPortable(campaign).built)]);
  if (!created.ok || !created.value) throw new Error(`The campaign did not build: ${created.errors.map((issue) => issue.code).join(", ")}`);
  return created.value;
}

async function run(
  adapter: KindAdapter,
  document: PortableCampaign,
  included: readonly PortableCampaign[],
  seed: string,
  stepLimit: number,
): Promise<RunRecord> {
  const steps: ScriptStep[] = [];
  const refusals: { step: number; actionId: string; code: string }[] = [];
  let metrics: () => Record<string, number> = () => ({});
  const record = (status: RunStatus, reason: string | null, ending: string | null = null): RunRecord => ({
    arm: "base",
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
      if (pending) return record("blocked", `host-result ${pending.resultId}`);

      const step = steps.length;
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

// A window's batch of runs: the setup is checked, then the campaign (invariant 12), then a process of
// its own plays it. One per window.
import type { BatchProcess, StartBatchProcess } from "../experiment/client.js";
import type { BalanceError, BatchEvent, BatchRequest, Result, StudioError } from "../shared/contract.js";
import type { PlaytestGate } from "./playtests.js";

const MAX_SEEDS = 1000;
const MAX_STEPS = 10_000;
/** How long a batch process may send nothing before the run it is on is given up. */
const RUN_BUDGET_MS = 30_000;

interface Running {
  readonly batchId: string;
  process: BatchProcess | null;
  /** The time budget of the process's next message. */
  timer?: ReturnType<typeof setTimeout> | undefined;
}

export class Batches {
  /** Each window's running batch; its process is null while the campaign is being checked. */
  readonly #running = new Map<number, Running>();
  readonly #gate: Pick<PlaytestGate, "verdict">;
  readonly #start: StartBatchProcess;
  readonly #notify: (windowId: number, event: BatchEvent) => void;

  constructor(gate: Pick<PlaytestGate, "verdict">, start: StartBatchProcess, notify: (windowId: number, event: BatchEvent) => void) {
    this.#gate = gate;
    this.#start = start;
    this.#notify = notify;
  }

  async start(windowId: number, request: BatchRequest): Promise<Result<void, StudioError>> {
    const field = badField(request);
    if (field !== null) return refused({ kind: "bad-setup", field });
    if (this.#running.has(windowId)) return refused({ kind: "busy" });
    const running: Running = { batchId: request.batchId, process: null };
    this.#running.set(windowId, running);
    const current = (): boolean => this.#running.get(windowId) === running;
    try {
      const { findings, included } = await this.#gate.verdict(windowId, request.baseRevision, request.base);
      // The window closed, or opened another campaign, while it was checked.
      if (!current()) return { ok: true, value: undefined };
      if (findings.some((finding) => finding.severity === "error")) {
        this.#running.delete(windowId);
        return refused({ kind: "not-valid", findings });
      }

      this.#play(windowId, running, { ...request, included });
      return { ok: true, value: undefined };
    } catch (error) {
      // A batch cancelled while it was checked has already said so.
      if (!current()) return { ok: true, value: undefined };
      this.#running.delete(windowId);
      return refused({ kind: "engine-failed", message: error instanceof Error ? error.message : String(error) });
    }
  }

  /**
   * Plays the batch in a process of its own. A process that says nothing for the time budget is
   * killed, that run is `failed`, and a new process takes the runs after it.
   */
  #play(windowId: number, running: Running, request: BatchRequest): void {
    const { batchId } = request;
    const seeds = request.setup.seeds;
    let recorded = 0;
    let started = false;
    /** Which process speaks: one that was killed is no longer heard. */
    let generation = 0;
    const current = (mine: number): boolean => mine === generation && this.#running.get(windowId) === running;
    const end = (event: BatchEvent): void => {
      clearTimeout(running.timer);
      generation += 1;
      this.#running.delete(windowId);
      this.#notify(windowId, event);
      running.process?.kill();
    };
    const watch = (): void => {
      clearTimeout(running.timer);
      running.timer = setTimeout(timedOut, RUN_BUDGET_MS);
    };
    const spawn = (): void => {
      const mine = generation;
      running.process = this.#start(
        request,
        recorded,
        (event) => {
          if (!current(mine) || event.batchId !== batchId) return;
          if (event.kind === "finished" || event.kind === "failed") return end(event);
          if (event.kind === "started") started = true;
          if (event.kind === "run") recorded += 1;
          watch();
          this.#notify(windowId, event);
        },
        () => {
          if (current(mine)) end({ kind: "failed", batchId, error: { kind: "process-lost" } });
        },
      );
      watch();
    };
    const timedOut = (): void => {
      // Before the batch starts there is no run to give up.
      if (!started) return end({ kind: "failed", batchId, error: { kind: "engine-failed", message: "The campaign did not start within 30 seconds." } });
      // Every run is recorded; only the process's last word is missing.
      if (recorded >= seeds.length) return end({ kind: "finished", batchId });
      generation += 1;
      running.process?.kill();
      const seed = seeds[recorded] as string;
      recorded += 1;
      this.#notify(windowId, {
        kind: "run",
        batchId,
        record: { arm: "base", seed, status: "failed", reason: "timeout", steps: [], refusals: [], ending: null, metrics: { steps: 0 } },
      });
      if (recorded >= seeds.length) end({ kind: "finished", batchId });
      else spawn();
    };
    spawn();
  }

  /** Ends the window's batch if it is this one, and says so. */
  cancel(windowId: number, batchId: string): void {
    if (this.#running.get(windowId)?.batchId !== batchId) return;
    this.stop(windowId);
    this.#notify(windowId, { kind: "cancelled", batchId });
  }

  /** Ends the window's batch: the window closed, or holds another campaign now. */
  stop(windowId: number): void {
    const running = this.#running.get(windowId);
    this.#running.delete(windowId);
    clearTimeout(running?.timer);
    running?.process?.kill();
  }
}

function refused(error: BalanceError): Result<void, StudioError> {
  return { ok: false, error: { kind: "balance", error } };
}

/** The first setup value outside its limits, or null. The window's request is not trusted. */
function badField(request: BatchRequest): string | null {
  const setup = request?.setup;
  const seeds: unknown = setup?.seeds;
  if (!Array.isArray(seeds) || seeds.length < 1 || seeds.length > MAX_SEEDS) return "seeds";
  if (seeds.some((seed) => typeof seed !== "string") || new Set(seeds).size !== seeds.length) return "seeds";
  if (!Number.isInteger(setup.stepLimit) || setup.stepLimit < 1 || setup.stepLimit > MAX_STEPS) return "stepLimit";
  // Scripts and candidates arrive with their slices; until then neither is run as something else.
  if (setup.policy?.kind !== "seeded-random") return "policy";
  if (request.candidate !== null) return "candidate";
  return null;
}

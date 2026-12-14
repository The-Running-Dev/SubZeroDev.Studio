// A window's batch of runs: the setup is checked, then the campaign (invariant 12), then a process of
// its own plays it. One per window.
import type { BatchProcess, StartBatchProcess } from "../experiment/client.js";
import type { BalanceError, BatchEvent, BatchRequest, Result, StudioError } from "../shared/contract.js";
import type { PlaytestGate } from "./playtests.js";

const MAX_SEEDS = 1000;
const MAX_STEPS = 10_000;

interface Running {
  readonly batchId: string;
  process: BatchProcess | null;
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
      let over = false;
      const end = (event: BatchEvent): void => {
        over = true;
        if (current()) this.#running.delete(windowId);
        this.#notify(windowId, event);
        running.process?.kill();
      };
      running.process = this.#start(
        { ...request, included },
        (event) => {
          if (over || !current() || event.batchId !== request.batchId) return;
          if (event.kind === "finished" || event.kind === "failed") end(event);
          else this.#notify(windowId, event);
        },
        () => {
          if (over || !current()) return;
          end({ kind: "failed", batchId: request.batchId, error: { kind: "process-lost" } });
        },
      );
      return { ok: true, value: undefined };
    } catch (error) {
      if (current()) this.#running.delete(windowId);
      return refused({ kind: "engine-failed", message: error instanceof Error ? error.message : String(error) });
    }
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

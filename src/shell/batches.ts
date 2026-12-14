// A window's batch of runs: the setup is checked, then the campaign (invariant 12), then a process of
// its own plays it. One per window.
import type { BatchProcess, StartBatchProcess } from "../experiment/client.js";
import type { BalanceError, BatchEvent, BatchRequest, PortableCampaign, Result, StudioError } from "../shared/contract.js";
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
  /** What each window's last batch played with besides its request's own campaign. */
  readonly #played = new Map<number, { readonly batchId: string; readonly included: readonly PortableCampaign[] }>();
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
    // Only the base and the one number are trusted: the candidate arm is made from them here, so the
    // arms differ by nothing else (invariant 27).
    let candidate: BatchRequest["candidate"] = null;
    if (request.candidate !== null) {
      const document = changed(request.base, request.candidate?.change);
      if (document === null) return refused({ kind: "bad-setup", field: "candidate" });
      candidate = { change: request.candidate.change, document };
    }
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

      if (candidate !== null) {
        const verdict = await this.#gate.verdict(windowId, request.baseRevision, candidate.document);
        if (!current()) return { ok: true, value: undefined };
        if (verdict.findings.some((finding) => finding.severity === "error")) {
          this.#running.delete(windowId);
          return refused({ kind: "not-valid", findings: verdict.findings });
        }
      }

      this.#played.set(windowId, { batchId: request.batchId, included });
      this.#play(windowId, running, { ...request, candidate, included });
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
    const arms = request.candidate === null ? (["base"] as const) : (["base", "candidate"] as const);
    const runs = request.setup.seeds.flatMap((seed) => arms.map((arm) => ({ seed, arm })));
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
      if (recorded >= runs.length) return end({ kind: "finished", batchId });
      generation += 1;
      running.process?.kill();
      const { seed, arm } = runs[recorded] as (typeof runs)[number];
      recorded += 1;
      this.#notify(windowId, {
        kind: "run",
        batchId,
        record: { arm, seed, status: "failed", reason: "timeout", steps: [], refusals: [], ending: null, metrics: {} },
      });
      if (recorded >= runs.length) end({ kind: "finished", batchId });
      else spawn();
    };
    spawn();
  }

  /** The window's last batch as its report needs it: refused while it runs, or when it is another batch. */
  reportable(windowId: number, batchId: string): Result<readonly PortableCampaign[], StudioError> {
    if (this.#running.get(windowId)?.batchId === batchId) return refused({ kind: "busy" });
    const played = this.#played.get(windowId);
    return played?.batchId === batchId ? { ok: true, value: played.included } : refused({ kind: "bad-setup", field: "batchId" });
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

function refused(error: BalanceError): Result<never, StudioError> {
  return { ok: false, error: { kind: "balance", error } };
}

/** The first setup value outside its limits, or null. The window's request is not trusted. */
function badField(request: BatchRequest): string | null {
  const setup = request?.setup;
  const seeds: unknown = setup?.seeds;
  if (!Array.isArray(seeds) || seeds.length < 1 || seeds.length > MAX_SEEDS) return "seeds";
  if (seeds.some((seed) => typeof seed !== "string") || new Set(seeds).size !== seeds.length) return "seeds";
  if (!Number.isInteger(setup.stepLimit) || setup.stepLimit < 1 || setup.stepLimit > MAX_STEPS) return "stepLimit";
  if (setup.policy?.kind !== "seeded-random" && !(setup.policy?.kind === "script" && isScript(setup.policy.script))) return "policy";
  return null;
}

/** Whether every entry is a move or a result report. The engine judges what they hold. */
function isScript(script: { readonly steps?: unknown } | undefined): boolean {
  if (!Array.isArray(script?.steps)) return false;
  return script.steps.every((step: { kind?: unknown; actionId?: unknown; report?: { resultId?: unknown } } | null) =>
    step?.kind === "action" ? typeof step.actionId === "string" : step?.kind === "result" && typeof step.report?.resultId === "string",
  );
}

/** The base with the candidate's one number replaced, or null when the change is not that. */
function changed(base: PortableCampaign, change: NonNullable<BatchRequest["candidate"]>["change"] | undefined): PortableCampaign | null {
  const operations: unknown = change?.edit?.operations;
  if (!Array.isArray(operations) || operations.length !== 1) return null;
  const { op, path, value } = (operations[0] ?? {}) as { op?: unknown; path?: unknown; value?: unknown };
  if (op !== "replace" || typeof path !== "string" || !path.startsWith("/") || !Number.isFinite(value)) return null;
  const copy = structuredClone(base) as unknown;
  const keys = path.slice(1).split("/").map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
  const last = keys.pop() as string;
  let at = copy;
  for (const key of keys) at = typeof at === "object" && at !== null && Object.hasOwn(at, key) ? (at as Record<string, unknown>)[key] : null;
  // An array's `length` is a number too, and writing it would drop rows.
  if (typeof at !== "object" || at === null || (Array.isArray(at) && last === "length") || !Object.hasOwn(at, last) || typeof (at as Record<string, unknown>)[last] !== "number") return null;
  (at as Record<string, unknown>)[last] = value;
  return copy as PortableCampaign;
}

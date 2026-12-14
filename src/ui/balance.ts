// The balancing view: the author sets how many seeds and how long a run may be, starts a batch and
// sees every run as it arrives. It only reads the campaign: a batch changes nothing in it.
import type { BatchEvent, MetricInfo, OpenCampaign, RunRecord, StudioApi } from "../shared/contract.js";

/** Kinds with a kind adapter; each balancing slice adds its own. */
const BALANCED_KINDS = new Set(["simulation", "world-graph"]);

export interface BalanceView {
  /** Shows the view for a campaign it can balance. `runnable` is whether this revision may be played. */
  update(campaign: OpenCampaign | null, runnable: boolean): void;
  /** Drops what is shown: the window holds another campaign. */
  reset(): void;
}

export function createBalanceView(studio: Pick<StudioApi, "startBatch" | "cancelBatch" | "onBatchEvent">, describeError: (error: Extract<Awaited<ReturnType<StudioApi["startBatch"]>>, { ok: false }>["error"]) => string): BalanceView {
  const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const section = element<HTMLElement>("balance");
  const form = element<HTMLFormElement>("balance-setup");
  const seeds = element<HTMLInputElement>("balance-seeds");
  const limit = element<HTMLInputElement>("balance-limit");
  const start = element<HTMLButtonElement>("balance-start");
  const status = element<HTMLParagraphElement>("balance-status");
  const skipped = element<HTMLParagraphElement>("balance-not-exercised");
  const table = element<HTMLTableElement>("balance-runs");

  let campaign: OpenCampaign | null = null;
  let runnable = false;
  let batchId: string | null = null;
  let running = false;
  let metrics: readonly MetricInfo[] = [];
  let runs = 0;
  let total = 0;

  const show = (state: "idle" | "running" | "finished" | "failed", text: string): void => {
    status.dataset["state"] = state;
    status.textContent = text;
    running = state === "running";
    start.disabled = running || !runnable;
  };
  const row = (cells: readonly string[], cell: "td" | "th" = "td"): HTMLTableRowElement => {
    const line = document.createElement("tr");
    for (const text of cells) line.appendChild(document.createElement(cell)).textContent = text;
    return line;
  };
  const clear = (): void => {
    table.replaceChildren();
    skipped.textContent = "";
  };

  const runRow = (record: RunRecord): HTMLTableRowElement =>
    row([record.seed, record.status, record.reason ?? "", record.ending ?? "", ...metrics.map((metric) => String(record.metrics[metric.id] ?? "—"))]);

  const received = (event: BatchEvent): void => {
    if (event.batchId !== batchId) return;
    switch (event.kind) {
      case "started":
        metrics = event.metrics;
        table.appendChild(row(["Seed", "Status", "Reason", "Ending", ...metrics.map((metric) => (metric.unit === null ? metric.label : `${metric.label} (${metric.unit})`))], "th"));
        skipped.textContent = event.notExercised.length > 0 ? `Not exercised: ${event.notExercised.join(", ")}` : "";
        return;
      case "run":
        table.appendChild(runRow(event.record));
        show("running", `${++runs} of ${total} runs…`);
        return;
      case "finished":
        show("finished", `Finished: ${runs} of ${total} runs.`);
        return;
      case "cancelled":
        show("idle", `Cancelled after ${runs} of ${total} runs.`);
        return;
      case "failed":
        show("failed", describeError({ kind: "balance", error: event.error }));
        return;
    }
  };
  studio.onBatchEvent(received);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (campaign === null || running || !runnable) return;
    const id = crypto.randomUUID();
    batchId = id;
    runs = 0;
    // A count that is not a whole number sends no seeds, so the shell refuses it by name. One more
    // than the shell allows is enough for it to refuse a count that is too large.
    const count = Number(seeds.value);
    total = Number.isInteger(count) ? Math.min(Math.max(0, count), 1001) : 0;
    clear();
    show("running", "Starting…");
    void studio
      .startBatch({
        batchId: id,
        baseRevision: campaign.revision,
        base: campaign.document,
        candidate: null,
        included: [],
        setup: {
          policy: { kind: "seeded-random" },
          seeds: Array.from({ length: total }, (_, index) => String(index + 1)),
          stepLimit: Number(limit.value),
          targets: [],
          hostResults: {},
        },
      })
      .then(
        (started) => {
          if (batchId === id && !started.ok) show("failed", describeError(started.error));
        },
        (error: unknown) => {
          if (batchId === id) show("failed", `Studio could not start the batch: ${error instanceof Error ? error.message : String(error)}`);
        },
      );
  });

  return {
    update(next, mayRun) {
      campaign = next;
      runnable = mayRun;
      section.hidden = next === null || !BALANCED_KINDS.has(next.document.campaign.kindId);
      start.disabled = running || !runnable;
    },
    reset() {
      // The batch is of the campaign that is going.
      if (running && batchId !== null) void studio.cancelBatch(batchId);
      batchId = null;
      clear();
      show("idle", "");
    },
  };
}

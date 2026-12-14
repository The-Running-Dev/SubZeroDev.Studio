// The balancing view: the author sets how many seeds and how long a run may be, starts a batch and
// sees every run as it arrives. It only reads the campaign: a batch changes nothing in it.
import type { ActionParams, BatchEvent, MetricInfo, OpenCampaign, PortableCampaign, RunRecord, StudioApi, Target } from "../shared/contract.js";
import { judge, summarize, toTarget } from "./summaries.js";

/** Kinds with a kind adapter; each balancing slice adds its own. */
const BALANCED_KINDS = new Set(["simulation", "story-graph"]);

/** Each result the campaign's scenes wait on, with the names of the values it declares. */
export function hostWaits(document: PortableCampaign): string[] {
  const nodes = (document.campaign.content as { nodes?: Record<string, { awaits?: { result: string; values: object } }> }).nodes;
  const waits = new Map<string, Set<string>>();
  for (const { awaits } of Object.values(nodes ?? {})) {
    if (!awaits) continue;
    const names = waits.get(awaits.result) ?? new Set();
    for (const name of Object.keys(awaits.values)) names.add(name);
    waits.set(awaits.result, names);
  }
  return [...waits].map(([result, names]) => `${result} (${[...names].join(", ")})`);
}

/**
 * The setup's host results from what the author typed: an object of values for each result id, or
 * none when the field is empty. `null` when the text is not that. The engine judges the values.
 */
export function parseHostResults(text: string): Record<string, ActionParams> | null {
  if (text.trim() === "") return {};
  const isObject = (value: unknown): value is object => typeof value === "object" && value !== null && !Array.isArray(value);
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) && Object.values(parsed).every(isObject) ? (parsed as Record<string, ActionParams>) : null;
  } catch {
    return null;
  }
}

/** A metric's column name, with its unit where it has one. */
function heading(metric: MetricInfo): string {
  return metric.unit === null ? metric.label : `${metric.label} (${metric.unit})`;
}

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
  const cancel = element<HTMLButtonElement>("balance-cancel");
  const status = element<HTMLParagraphElement>("balance-status");
  const skipped = element<HTMLParagraphElement>("balance-not-exercised");
  const table = element<HTMLTableElement>("balance-runs");

  const summaries = element<HTMLTableElement>("balance-summaries");
  const targets = element<HTMLDivElement>("balance-targets");
  const addTarget = element<HTMLButtonElement>("balance-target-add");
  const host = element<HTMLLabelElement>("balance-host");
  const hostText = element<HTMLTextAreaElement>("balance-host-results");
  const hostHint = element<HTMLSpanElement>("balance-host-waits");

  let campaign: OpenCampaign | null = null;
  let runnable = false;
  let batchId: string | null = null;
  let running = false;
  let metrics: readonly MetricInfo[] = [];
  let runs = 0;
  let total = 0;
  let records: RunRecord[] = [];
  /** Each target row, with what it says now. */
  const rows: { line: HTMLDivElement; metric: HTMLSelectElement; read: () => Target | null; counts: HTMLSpanElement }[] = [];

  const show = (state: "idle" | "running" | "finished" | "failed", text: string): void => {
    status.dataset["state"] = state;
    status.textContent = text;
    running = state === "running";
    start.disabled = running || !runnable;
    cancel.disabled = !running;
  };
  const row = (cells: readonly string[], cell: "td" | "th" = "td"): HTMLTableRowElement => {
    const line = document.createElement("tr");
    for (const text of cells) line.appendChild(document.createElement(cell)).textContent = text;
    return line;
  };
  const shown = (): Target[] => rows.flatMap(({ read }) => read() ?? []);
  const judged = (): void => {
    for (const { read, counts } of rows) {
      const target = read();
      if (target === null) counts.textContent = "";
      else {
        const { met, missed, noValue } = judge(records, target);
        counts.textContent = `${met} met, ${missed} missed, ${noValue} no value`;
      }
    }
  };
  const summed = (): void => {
    summaries.replaceChildren(
      row(["Metric", "Runs", "Minimum", "Median", "Maximum"], "th"),
      ...metrics.map((metric) => {
        const spread = summarize(records, metric.id);
        const values = spread === null ? ["0", "—", "—", "—"] : [spread.count, spread.min, spread.median, spread.max].map(String);
        return row([heading(metric), ...values]);
      }),
    );
    judged();
  };
  /** Offers the batch's metrics, keeping each row's choice where the batch still has it. */
  const offer = (select: HTMLSelectElement): void => {
    const chosen = select.value;
    select.replaceChildren(...metrics.map((metric) => new Option(heading(metric), metric.id)), new Option("Ending", "ending"));
    // A metric this batch no longer has stays chosen, with no value: a target never moves to another.
    if (chosen !== "" && !Array.from(select.options).some((option) => option.value === chosen)) select.add(new Option(`${chosen} (not in this batch)`, chosen));
    if (chosen !== "") select.value = chosen;
  };
  const addRow = (): void => {
    const line = document.createElement("div");
    line.className = "controls";
    const metric = line.appendChild(document.createElement("select"));
    metric.ariaLabel = "Metric";
    const field = (label: string, type: "number" | "text"): HTMLInputElement => {
      const input = document.createElement("input");
      input.type = type;
      input.ariaLabel = input.placeholder = label;
      line.appendChild(input);
      return input;
    };
    const min = field("Minimum", "number");
    const max = field("Maximum", "number");
    const ending = field("Ending", "text");
    const counts = line.appendChild(document.createElement("span"));
    const remove = line.appendChild(document.createElement("button"));
    remove.type = "button";
    remove.textContent = "Remove";
    const entry = { line, metric, read: () => toTarget(metric.value, min.value, max.value, ending.value), counts };
    const fit = (): void => {
      min.hidden = max.hidden = metric.value === "ending";
      ending.hidden = !min.hidden;
      judged();
    };
    line.addEventListener("input", fit);
    remove.addEventListener("click", () => {
      rows.splice(rows.indexOf(entry), 1);
      line.remove();
    });
    rows.push(entry);
    targets.appendChild(line);
    offer(metric);
    fit();
  };
  addTarget.addEventListener("click", addRow);
  const clear = (): void => {
    records = [];
    summaries.replaceChildren();
    for (const { counts } of rows) counts.textContent = "";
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
        table.appendChild(row(["Seed", "Status", "Reason", "Ending", ...metrics.map(heading)], "th"));
        for (const { metric } of rows) offer(metric);
        addTarget.disabled = false;
        skipped.textContent = event.notExercised.length > 0 ? `Not exercised: ${event.notExercised.join(", ")}` : "";
        return;
      case "run":
        records.push(event.record);
        table.appendChild(runRow(event.record));
        judged();
        show("running", `${++runs} of ${total} runs…`);
        return;
      case "finished":
        show("finished", `Finished: ${runs} of ${total} runs.`);
        summed();
        return;
      case "cancelled":
        show("idle", `Cancelled: incomplete, ${runs} of ${total} runs.`);
        summed();
        return;
      case "failed":
        summed();
        show("failed", `${describeError({ kind: "balance", error: event.error })}${runs > 0 ? ` Incomplete, ${runs} of ${total} runs.` : ""}`);
        return;
    }
  };
  studio.onBatchEvent(received);
  cancel.addEventListener("click", () => {
    if (running && batchId !== null) void studio.cancelBatch(batchId);
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (campaign === null || running || !runnable) return;
    const hostResults = host.hidden ? {} : parseHostResults(hostText.value);
    if (hostResults === null) {
      show("failed", "Host results must be a JSON object holding an object of values for each result id.");
      return;
    }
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
          targets: shown(),
          hostResults,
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
      host.hidden = next?.document.campaign.kindId !== "story-graph";
      if (next !== null && !host.hidden) {
        const waits = hostWaits(next.document);
        hostHint.textContent = waits.length > 0 ? `Waits in this story: ${waits.join("; ")}` : "No scene in this campaign waits on a result.";
      }
    },
    reset() {
      // The batch is of the campaign that is going.
      if (running && batchId !== null) void studio.cancelBatch(batchId);
      batchId = null;
      clear();
      hostText.value = "";
      for (const { line } of rows.splice(0)) line.remove();
      metrics = [];
      addTarget.disabled = true;
      show("idle", "");
    },
  };
}

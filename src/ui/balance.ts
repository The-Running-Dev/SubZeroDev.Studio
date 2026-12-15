// The balancing view: the author sets how many seeds and how long a run may be, starts a batch and
// sees every run as it arrives. It only reads the campaign: a batch changes nothing in it.
import type { ActionParams, Arm, BalanceReport, BatchEvent, BatchRequest, Edit, Finding, MetricInfo, OpenCampaign, PortableCampaign, Revision, RunRecord, Script, StudioApi, Target } from "../shared/contract.js";
import { candidateOf, contentNumbers, differences, holderOf } from "./candidate.js";
import { judge, summarize, toTarget } from "./summaries.js";

/** Kinds with a kind adapter; each balancing slice adds its own. */
const BALANCED_KINDS = new Set(["simulation", "story-graph", "world-graph"]);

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

export function createBalanceView(
  studio: Pick<StudioApi, "startBatch" | "cancelBatch" | "onBatchEvent" | "playtestScript" | "exportReport">,
  describeError: (error: Extract<Awaited<ReturnType<StudioApi["startBatch"]>>, { ok: false }>["error"]) => string,
  /** Makes the edit as one undo step, if the campaign is still at `revision`. */
  accept: (edit: Edit, revision: Revision) => void,
): BalanceView {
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
  const policy = element<HTMLSelectElement>("balance-policy");
  const record = element<HTMLButtonElement>("balance-record");
  const routeText = element<HTMLSpanElement>("balance-route");

  const summaries = element<HTMLTableElement>("balance-summaries");
  const targets = element<HTMLDivElement>("balance-targets");
  const addTarget = element<HTMLButtonElement>("balance-target-add");
  const changeAt = element<HTMLSelectElement>("balance-change-at");
  const changeValue = element<HTMLInputElement>("balance-change-value");
  const acceptButton = element<HTMLButtonElement>("balance-accept");
  const discard = element<HTMLButtonElement>("balance-discard");
  const stale = element<HTMLParagraphElement>("balance-stale");
  const exportButton = element<HTMLButtonElement>("balance-export");
  const exported = element<HTMLSpanElement>("balance-export-status");
  const problems = element<HTMLUListElement>("balance-candidate-findings");
  const differs = element<HTMLTableElement>("balance-differences");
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
  /** What the batch on screen started from and tried. */
  let batch: { readonly revision: Revision; readonly request: BatchRequest } | null = null;
  /** The route the author played, kept until another campaign is shown. */
  let route: Script | null = null;
  /** Counts resets, so a route asked for before one is dropped. */
  let resets = 0;
  /** What the batch on screen said when it started, and how it ended. */
  let begun: Extract<BatchEvent, { kind: "started" }> | null = null;
  let outcome: BalanceReport["outcome"] | null = null;
  /** The revision the candidate findings on screen are of. */
  let found: Revision | null = null;
  /** The document whose numbers the change list offers. */
  let listed: PortableCampaign | null = null;
  /** Each target row, with what it says now. */
  const rows: { line: HTMLDivElement; metric: HTMLSelectElement; read: () => Target | null; counts: HTMLSpanElement }[] = [];

  const show = (state: "idle" | "running" | "finished" | "failed", text: string): void => {
    status.dataset["state"] = state;
    status.textContent = text;
    running = state === "running";
    start.disabled = running || !runnable;
    cancel.disabled = !running;
    offered();
  };
  /** Accept and Discard follow the batch: only a finished change to the current revision is kept. */
  const offered = (): void => {
    const tried = batch !== null && batch.request.candidate !== null;
    exportButton.disabled = batch === null || begun === null || outcome === null;
    const isStale = batch !== null && campaign !== null && campaign.revision !== batch.revision;
    stale.textContent = isStale ? "Stale: the campaign changed since this batch." : "";
    acceptButton.disabled = !tried || isStale || outcome !== "finished";
    discard.disabled = !tried;
    if (found !== null && campaign !== null && campaign.revision !== found) problems.replaceChildren();
  };
  const row = (cells: readonly string[], cell: "td" | "th" = "td"): HTMLTableRowElement => {
    const line = document.createElement("tr");
    for (const text of cells) line.appendChild(document.createElement(cell)).textContent = text;
    return line;
  };
  /** The shared file messages speak of reading, so a refused export says its own. */
  const notWritten = (error: Parameters<typeof describeError>[0]): string => {
    if (error.kind !== "file") return describeError(error);
    const failed = error.error;
    if (failed.kind === "io" && failed.code === "OPEN_CAMPAIGN") return `A report cannot replace the open campaign ${failed.path}.`;
    return `Studio could not write ${failed.path} (${failed.kind === "io" ? failed.code : failed.kind}).`;
  };
  const shown = (): Target[] => rows.flatMap(({ read }) => read() ?? []);
  const arms = (): readonly Arm[] => (batch?.request.candidate ? ["base", "candidate"] : ["base"]);
  const of = (arm: Arm): RunRecord[] => records.filter((record) => record.arm === arm);
  const judged = (): void => {
    for (const { read, counts } of rows) {
      const target = read();
      if (target === null) counts.textContent = "";
      else {
        counts.textContent = arms()
          .map((arm) => {
            const { met, missed, noValue } = judge(of(arm), target);
            return `${arms().length > 1 ? `${arm}: ` : ""}${met} met, ${missed} missed, ${noValue} no value`;
          })
          .join("; ");
      }
    }
  };
  const summed = (): void => {
    const compared = arms().length > 1;
    summaries.replaceChildren(
      row(["Metric", ...(compared ? ["Arm"] : []), "Runs", "Minimum", "Median", "Maximum"], "th"),
      ...metrics.flatMap((metric) =>
        arms().map((arm) => {
          const spread = summarize(of(arm), metric.id);
          const values = spread === null ? ["0", "—", "—", "—"] : [spread.count, spread.min, spread.median, spread.max].map(String);
          return row([heading(metric), ...(compared ? [arm] : []), ...values]);
        }),
      ),
    );
    if (compared) {
      const columns = metrics.map((metric) => differences(records, metric.id));
      differs.replaceChildren(
        row(["Seed", ...metrics.map((metric) => `${heading(metric)}: change`)], "th"),
        ...of("candidate").map(({ seed }) => row([seed, ...columns.map((column) => String(column.get(seed) ?? "—"))])),
      );
    }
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
  const routed = (next: Script | null): void => {
    route = next;
    policy.options[1]!.disabled = next === null;
    policy.value = next === null ? "seeded-random" : "script";
    routeText.textContent = next === null ? "" : `Route: ${next.steps.length} step${next.steps.length === 1 ? "" : "s"}.`;
  };
  record.addEventListener("click", () => {
    const asked = resets;
    void studio.playtestScript().then((script) => {
      if (asked !== resets) return;
      // A refusal keeps the route already recorded.
      if (script.ok) routed(script.value);
      else routeText.textContent = describeError(script.error);
    });
  });
  const clear = (): void => {
    records = [];
    batch = null;
    begun = null;
    outcome = null;
    exported.textContent = "";
    found = null;
    differs.replaceChildren();
    problems.replaceChildren();
    summaries.replaceChildren();
    for (const { counts } of rows) counts.textContent = "";
    table.replaceChildren();
    skipped.textContent = "";
  };

  const runRow = (record: RunRecord): HTMLTableRowElement =>
    row([record.seed, ...(arms().length > 1 ? [record.arm] : []), record.status, record.reason ?? "", record.ending ?? "", ...metrics.map((metric) => String(record.metrics[metric.id] ?? "—"))]);

  const received = (event: BatchEvent): void => {
    if (event.batchId !== batchId) return;
    switch (event.kind) {
      case "started":
        begun = event;
        metrics = event.metrics;
        table.appendChild(row(["Seed", ...(arms().length > 1 ? ["Arm"] : []), "Status", "Reason", "Ending", ...metrics.map(heading)], "th"));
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
        outcome = "finished";
        show("finished", `Finished: ${runs} of ${total} runs.`);
        summed();
        return;
      case "cancelled":
        outcome = "cancelled";
        show("idle", `Cancelled: incomplete, ${runs} of ${total} runs.`);
        summed();
        return;
      case "failed":
        outcome = "failed";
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
    let candidate: BatchRequest["candidate"] = null;
    if (changeAt.value !== "") {
      candidate = candidateOf(campaign.document, changeAt.value, changeValue.value);
      if (candidate === null) {
        show("failed", "Give the number to try in place of the one chosen.");
        return;
      }
    }
    const id = crypto.randomUUID();
    batchId = id;
    runs = 0;
    // A count that is not a whole number sends no seeds, so the shell refuses it by name. One more
    // than the shell allows is enough for it to refuse a count that is too large.
    const count = Number(seeds.value);
    const seedCount = Number.isInteger(count) ? Math.min(Math.max(0, count), 1001) : 0;
    total = seedCount * (candidate ? 2 : 1);
    clear();
    const request: BatchRequest = {
      batchId: id,
      baseRevision: campaign.revision,
      base: campaign.document,
      candidate,
      included: [],
      setup: {
        policy: policy.value === "script" && route !== null ? { kind: "script", script: route } : { kind: "seeded-random" },
        seeds: Array.from({ length: seedCount }, (_, index) => String(index + 1)),
        stepLimit: Number(limit.value),
        targets: shown(),
        hostResults,
      },
    };
    batch = { revision: campaign.revision, request };
    show("running", "Starting…");
    void studio
      .startBatch(request)
      .then(
        (started) => {
          if (batchId !== id || started.ok) return;
          const { error } = started;
          const findings: readonly Finding[] = error.kind === "balance" && error.error.kind === "not-valid" ? error.error.findings : [];
          // Nothing started, so there is nothing to accept.
          batch = null;
          found = campaign?.revision ?? null;
          for (const finding of findings) problems.appendChild(document.createElement("li")).textContent = `${finding.severity}: ${finding.message}`;
          show("failed", describeError(error));
        },
        (error: unknown) => {
          if (batchId === id) show("failed", `Studio could not start the batch: ${error instanceof Error ? error.message : String(error)}`);
        },
      );
  });

  acceptButton.addEventListener("click", () => {
    if (batch?.request.candidate) accept(batch.request.candidate.change.edit, batch.revision);
  });
  exportButton.addEventListener("click", () => {
    if (batch === null || begun === null || outcome === null) return;
    const exporting = batch;
    const { engineVersion, baseDigest, metrics: measured, notExercised } = begun;
    exported.textContent = "";
    void studio
      .exportReport({
        studioBalanceReport: 1,
        engineVersion,
        baseDigest,
        exportedAt: new Date().toISOString(),
        outcome,
        // Targets change without a new run, so the report holds the ones on screen.
        request: { ...exporting.request, setup: { ...exporting.request.setup, targets: shown() } },
        metrics: measured,
        notExercised,
        records,
      })
      .then((written) => {
        // Another batch is on screen by now, or the dialog was cancelled.
        if (batch !== exporting) return;
        if (!written.ok) exported.textContent = notWritten(written.error);
        else if (written.value !== null) exported.textContent = `Report written to ${written.value.path}`;
      })
      .catch((error: unknown) => {
        if (batch === exporting) exported.textContent = `Studio could not write the report: ${error instanceof Error ? error.message : String(error)}`;
      });
  });
  discard.addEventListener("click", () => {
    if (running && batchId !== null) void studio.cancelBatch(batchId);
    batchId = null;
    clear();
    changeAt.value = changeValue.value = "";
    show("idle", "");
  });
  /** The change list, keeping the choice only while what holds the chosen number is unchanged. */
  const list = (document_: PortableCampaign): void => {
    if (document_ === listed) return;
    const chosen = changeAt.value;
    // A pointer holds array positions, so after a deletion it can name another row's number.
    const keep = chosen !== "" && listed !== null && holderOf(listed, chosen) === holderOf(document_, chosen);
    listed = document_;
    changeAt.replaceChildren(new Option("Nothing", ""), ...contentNumbers(document_).map(({ at, value }) => new Option(`${at.replace("/campaign/content/", "")} (${value})`, at)));
    changeAt.value = keep ? chosen : "";
    if (chosen !== "" && !keep) changeValue.value = "";
  };

  return {
    update(next, mayRun) {
      campaign = next;
      runnable = mayRun;
      section.hidden = next === null || !BALANCED_KINDS.has(next.document.campaign.kindId);
      start.disabled = running || !runnable;
      if (next !== null && !section.hidden) list(next.document);
      offered();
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
      resets++;
      routed(null);
      hostText.value = changeValue.value = "";
      listed = null;
      changeAt.replaceChildren();
      for (const { line } of rows.splice(0)) line.remove();
      metrics = [];
      addTarget.disabled = true;
      show("idle", "");
    },
  };
}

// The balancing view through the built application: S17.7 and S17.8. Needs a build: `npm test` builds
// first.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import type { BalanceReport, BatchEvent, StudioApi } from "../../src/shared/contract.ts";
import { simulationFixture } from "../fixtures.ts";
import { readHollowMoon, writeFiles } from "../support.ts";

const electron = createRequire(import.meta.url)("electron") as string;
// No trailing separator: on Windows one would escape the quote that ends the argument.
const root = dirname(fileURLToPath(new URL("../../package.json", import.meta.url)));

async function withSimulation(body: (window: Page, path: string, app: ElectronApplication) => Promise<void>, campaign: unknown = simulationFixture()): Promise<void> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env["ELECTRON_RUN_AS_NODE"];
  const path = join(writeFiles({ "sim.campaign.json": JSON.stringify(campaign, null, 2) }), "sim.campaign.json");
  const app = await _electron.launch({ executablePath: electron, args: [root, `--user-data-dir=${writeFiles({})}`], env, timeout: 60_000 });
  try {
    await app.evaluate(({ dialog }, opened) => {
      dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [opened] })) as typeof dialog.showOpenDialog;
      // Closing a window with unsaved changes asks; answer "Discard" so the app can close.
      dialog.showMessageBoxSync = (() => 0) as typeof dialog.showMessageBoxSync;
    }, path);
    const window = await app.firstWindow();
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((shown) => shown.isVisible()))).toEqual([false]);
    await window.click("#open");
    await window.click("#balance-panel summary");
    await window.waitForSelector("#balance-start:enabled", { timeout: 60_000 });
    await body(window, path, app);
  } finally {
    await app.close();
  }
}

const batchState = (window: Page): Promise<string | undefined> => window.evaluate(() => document.getElementById("balance-status")?.dataset["state"]);

/** Makes the save dialog answer `path`, or be cancelled when it is null. */
const chooseToSave = (app: ElectronApplication, path: string | null): Promise<void> =>
  app.evaluate(({ dialog }, chosen) => {
    dialog.showSaveDialog = (() => Promise.resolve({ canceled: chosen === null, filePath: chosen ?? "" })) as typeof dialog.showSaveDialog;
  }, path);

const settled = (window: Page, state: string) =>
  window.waitForFunction((wanted) => document.getElementById("balance-status")?.dataset["state"] === wanted, state, { timeout: 60_000 });

const written = async (window: Page): Promise<string> => {
  await window.waitForFunction(() => document.getElementById("balance-export-status")?.textContent !== "", undefined, { timeout: 30_000 });
  return (await window.textContent("#balance-export-status")) ?? "";
};

describe("the balancing view", () => {
  it("exports a report that runs again to the same records (S24.1, S24.2, S24.4, S24.5)", { timeout: 120_000 }, async () => {
    await withSimulation(async (window, path, app) => {
      const folder = writeFiles({});
      const report = join(folder, "out.balance.json");
      expect(await window.isDisabled("#balance-export")).toBe(true);
      await window.fill("#balance-seeds", "3");
      await window.click("#balance-start");
      await settled(window, "finished");
      const bytes = readFileSync(path);

      // Cancelled dialog: nothing written, and nothing said.
      await chooseToSave(app, null);
      await window.click("#balance-export");
      expect(readdirSync(folder)).toEqual([]);

      // A folder cannot be written over, and the batch stays.
      await chooseToSave(app, folder);
      await window.click("#balance-export");
      expect(await written(window)).toContain(folder);
      expect(await window.isEnabled("#balance-export")).toBe(true);

      // Nor can the open campaign.
      await chooseToSave(app, path);
      await window.click("#balance-export");
      await window.waitForFunction(() => document.getElementById("balance-export-status")?.textContent?.includes("cannot replace the open campaign"), undefined, { timeout: 30_000 });
      expect(readFileSync(path)).toEqual(bytes);

      // A target added after the run is in the report.
      await window.click("#balance-target-add");
      await window.fill("#balance-targets [aria-label=Minimum]", "1");
      await chooseToSave(app, report);
      await window.click("#balance-export");
      await window.waitForFunction(() => document.getElementById("balance-export-status")?.textContent?.startsWith("Report written"), undefined, { timeout: 30_000 });
      expect(readFileSync(path)).toEqual(bytes);
      const saved = JSON.parse(readFileSync(report, "utf8")) as BalanceReport;
      expect(saved.studioBalanceReport).toBe(1);
      expect(saved.request.setup.targets).toEqual([{ metricId: expect.any(String), min: 1 }]);
      expect(saved.outcome).toBe("finished");
      expect(saved.records.map((record) => record.seed)).toEqual(["1", "2", "3"]);
      expect(new Date(saved.exportedAt).toISOString()).toBe(saved.exportedAt);

      // Running the report's request again gives its records, and the same campaign and engine.
      const again = await window.evaluate(async (request) => {
        const events: BatchEvent[] = [];
        const studio = (globalThis as unknown as { studio: StudioApi }).studio;
        await new Promise<void>((done, failed) => {
          const stop = studio.onBatchEvent((event) => {
            if (event.batchId !== "again") return;
            events.push(event);
            if (event.kind === "finished") done(stop());
            if (event.kind === "failed") failed(new Error(event.error.kind));
          });
          void studio.startBatch({ ...request, batchId: "again" });
        });
        return events;
      }, saved.request);
      expect(again.flatMap((event) => (event.kind === "run" ? [event.record] : []))).toEqual(saved.records);
      expect(again[0]).toMatchObject({ kind: "started", engineVersion: saved.engineVersion, baseDigest: saved.baseDigest });
    });
  });

  it("exports a cancelled batch with the runs it has, and not a running one (S24.3, S24.2)", { timeout: 120_000 }, async () => {
    await withSimulation(async (window, _path, app) => {
      const report = join(writeFiles({}), "cancelled.balance.json");
      await window.fill("#balance-seeds", "1000");
      await window.click("#balance-start");
      await window.waitForSelector("#balance-runs tr:nth-child(2)", { timeout: 60_000 });
      expect(await window.isDisabled("#balance-export")).toBe(true);
      await window.click("#balance-cancel");
      await settled(window, "idle");
      await chooseToSave(app, report);
      await window.click("#balance-export");
      await written(window);
      const saved = JSON.parse(readFileSync(report, "utf8")) as BalanceReport;
      expect(saved.outcome).toBe("cancelled");
      expect(saved.records.length).toBeGreaterThan(0);
      expect(saved.records.length).toBeLessThan(1000);
      expect(saved.request.setup.seeds).toHaveLength(1000);
    });
  });

  it("runs a batch, lists every run and changes nothing in the campaign (S17.7)", { timeout: 120_000 }, async () => {
    await withSimulation(async (window, path) => {
      const bytes = readFileSync(path);
      const shown = () => window.evaluate(() => ({ title: document.title, revision: document.body.dataset["revision"] }));
      const before = await shown();
      expect(await window.inputValue("#balance-seeds")).toBe("20");
      expect(await window.inputValue("#balance-limit")).toBe("500");

      await window.click("#balance-start");
      await window.waitForFunction(() => ["finished", "failed"].includes(document.getElementById("balance-status")?.dataset["state"] ?? ""), undefined, { timeout: 60_000 });

      expect(await window.textContent("#balance-status")).toBe("Finished: 20 of 20 runs.");
      const rows = await window.$$eval("#balance-runs tr", (lines) => lines.map((line) => Array.from(line.children, (cell) => cell.textContent ?? "")));
      expect(rows[0]).toEqual(["Seed", "Status", "Reason", "Ending", "Steps taken", "Weeks elapsed (weeks)", "Cash (cents)", "Goals met"]);
      expect(rows.slice(1).map((row) => row[0])).toEqual(Array.from({ length: 20 }, (_, index) => String(index + 1)));
      expect(await shown()).toEqual(before);
      expect(readFileSync(path)).toEqual(bytes);
    });
  });

  it("sums a batch up and judges it against targets that change without a new run (S21.1-S21.4)", { timeout: 120_000 }, async () => {
    await withSimulation(async (window) => {
      expect(await window.isDisabled("#balance-target-add")).toBe(true);
      await window.fill("#balance-seeds", "5");
      await window.click("#balance-start");
      await window.waitForFunction(() => document.getElementById("balance-status")?.dataset["state"] === "finished", undefined, { timeout: 60_000 });
      const findings = await window.textContent("#findings");
      const cells = await window.$$eval("#balance-summaries tr:nth-child(2) td", (all) => all.map((cell) => cell.textContent ?? ""));
      expect(cells.slice(0, 2)).toEqual(["Steps taken", "5"]);

      await window.click("#balance-target-add");
      const counts = () => window.textContent("#balance-targets span");
      await window.fill("#balance-targets [aria-label=Minimum]", "0");
      expect(await counts()).toBe("5 met, 0 missed, 0 no value");
      await window.fill("#balance-targets [aria-label=Minimum]", "1000000");
      expect(await counts()).toBe("0 met, 5 missed, 0 no value");
      await window.selectOption("#balance-targets select", "ending");
      await window.fill("#balance-targets [aria-label=Ending]", "nowhere");
      expect(await counts()).toMatch(/^0 met, \d+ missed, \d+ no value$/);

      expect(await window.textContent("#findings")).toBe(findings);
      expect(await window.isEnabled("#playtest-start")).toBe(true);
    });
  });

  it("tries a change seed by seed beside the base, and keeps it as one undo step (S22.2-S22.5)", { timeout: 120_000 }, async () => {
    await withSimulation(async (window, _path, app) => {
      await window.fill("#balance-seeds", "3");
      const chosen = await window.$eval("#balance-change-at option:nth-child(2)", (option) => (option as HTMLOptionElement).value);
      const label = () => window.$eval(`#balance-change-at option[value="${chosen}"]`, (option) => option.textContent ?? "");
      const before = await label();
      const value = Number(/\(([^()]*)\)$/.exec(before)![1]);
      const run = async () => {
        await window.selectOption("#balance-change-at", chosen);
        await window.fill("#balance-change-value", String(value + 1));
        await window.click("#balance-start");
        await window.waitForFunction(() => ["finished", "failed"].includes(document.getElementById("balance-status")?.dataset["state"] ?? ""), undefined, { timeout: 60_000 });
        expect(await window.textContent("#balance-status")).toBe("Finished: 6 of 6 runs.");
      };
      await run();
      expect(await window.$$eval("#balance-runs td:nth-child(-n+2)", (cells) => cells.map((cell) => cell.textContent))).toEqual(
        ["1", "base", "1", "candidate", "2", "base", "2", "candidate", "3", "base", "3", "candidate"],
      );
      expect(await window.$$eval("#balance-summaries tr:nth-child(-n+3) td:nth-child(2)", (cells) => cells.map((cell) => cell.textContent))).toEqual(["base", "candidate"]);
      expect(await window.$$eval("#balance-differences tr", (lines) => lines.length)).toBe(4);
      const revision = () => window.evaluate(() => document.body.dataset["revision"]);
      const start = await revision();

      await window.click("#balance-discard");
      expect(await revision()).toBe(start);
      expect(await label()).toBe(before);

      await run();
      // A Run that is refused leaves the finished batch as it was.
      await window.fill("#balance-change-value", "");
      await window.click("#balance-start");
      expect(await window.getAttribute("#balance-status", "data-state")).toBe("failed");
      expect(await window.isDisabled("#balance-accept")).toBe(false);
      await window.click("#balance-accept");
      expect(await label()).not.toBe(before);
      expect(await window.textContent("#balance-stale")).toContain("Stale");
      expect(await window.isDisabled("#balance-accept")).toBe(true);
      await app.evaluate(({ BrowserWindow, Menu }) => {
        const shown = BrowserWindow.getAllWindows()[0]!;
        Menu.getApplicationMenu()!.getMenuItemById("undo")!.click(undefined, shown, shown.webContents);
      });
      await window.waitForFunction((expected) => document.body.dataset["revision"] === expected, start);
      expect(await label()).toBe(before);
    });
  });

  it("replays the route played in the playtest over every seed (S23.1, S23.4)", { timeout: 120_000 }, async () => {
    await withSimulation(async (window) => {
      await window.click("#balance-record");
      await window.waitForFunction(() => document.getElementById("balance-route")?.textContent?.startsWith("No playtest is running"));
      expect(await window.$eval("#balance-policy option[value=script]", (option) => (option as HTMLOptionElement).disabled)).toBe(true);

      await window.click("#playtest-start");
      await window.click("#playtest-actions button:enabled >> nth=0");
      await window.waitForTimeout(500);
      await window.click("#balance-record");
      await window.waitForFunction(() => document.getElementById("balance-route")?.textContent?.startsWith("Route:"));
      expect(await window.inputValue("#balance-policy")).toBe("script");

      await window.fill("#balance-seeds", "3");
      await window.click("#balance-start");
      await window.waitForFunction(() => ["finished", "failed"].includes(document.getElementById("balance-status")?.dataset["state"] ?? ""), undefined, { timeout: 60_000 });
      expect(await window.textContent("#balance-status")).toBe("Finished: 3 of 3 runs.");
      expect(await window.$$eval("#balance-runs td:nth-child(3)", (cells) => cells.map((cell) => cell.textContent))).toEqual(Array(3).fill("script-ran-out"));
    });
  });

  it("cancels a batch, keeps its runs and ignores an old batch's events (S20.1, S20.5)", { timeout: 120_000 }, async () => {
    await withSimulation(async (window, _path, app) => {
      await window.fill("#balance-seeds", "1000");
      await window.click("#balance-start");
      await window.waitForSelector("#balance-runs tr:nth-child(2)", { timeout: 60_000 });
      await window.click("#balance-cancel");
      await window.waitForFunction(() => document.getElementById("balance-status")?.textContent?.startsWith("Cancelled: incomplete"));
      const rows = () => window.$$eval("#balance-runs tr", (lines) => lines.length);
      const kept = await rows();
      expect(kept).toBeGreaterThan(1);
      expect(await window.isDisabled("#balance-cancel")).toBe(true);

      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.send("studio:batch-event", { kind: "finished", batchId: "old" }));
      expect(await window.textContent("#balance-status")).toContain("Cancelled: incomplete");
      expect(await rows()).toBe(kept);
    });
  });

  it("ends the batch of a campaign a new story replaces", { timeout: 120_000 }, async () => {
    await withSimulation(async (window) => {
      await window.fill("#balance-seeds", "1000");
      await window.click("#balance-start");
      await window.waitForSelector("#balance-runs tr:nth-child(2)", { timeout: 60_000 });
      await window.click("#new");
      await window.click("#new-story-create");
      // A story is balanced too, so the view stays and starts empty.
      await window.waitForFunction(() => document.getElementById("balance-status")?.dataset["state"] === "idle" && document.querySelectorAll("#balance-runs tr").length === 0);

      const next = await window.evaluate(async (campaign) => {
        const studio = (globalThis as unknown as { studio: StudioApi }).studio;
        return studio.startBatch({
          batchId: "next",
          baseRevision: 1,
          base: campaign,
          candidate: null,
          included: [],
          setup: { policy: { kind: "seeded-random" }, seeds: ["1"], stepLimit: 10, targets: [], hostResults: {} },
        });
      }, simulationFixture());
      expect(next).toEqual({ ok: true, value: undefined });
    });
  });

  it("asks for a story's host results and sends what the author types (S19.2)", { timeout: 120_000 }, async () => {
    await withSimulation(async (window) => {
      const firstRun = async (): Promise<string[]> => {
        await window.click("#balance-start");
        await window.waitForFunction(() => ["finished", "failed"].includes(document.getElementById("balance-status")?.dataset["state"] ?? ""), undefined, { timeout: 60_000 });
        return window.$$eval("#balance-runs tr:nth-child(2) td", (cells) => cells.map((cell) => cell.textContent ?? ""));
      };
      expect(await window.textContent("#balance-host-waits")).toContain("wave (hp)");
      await window.fill("#balance-seeds", "1");
      await window.fill("#balance-limit", "5");
      expect((await firstRun()).slice(0, 3)).toEqual(["1", "blocked", "host-result import"]);

      await window.fill("#balance-host-results", "not JSON");
      await window.click("#balance-start");
      expect(await window.textContent("#balance-status")).toContain("must be a JSON object");

      await window.fill("#balance-host-results", JSON.stringify({ import: {} }));
      expect((await firstRun())[2]).toBe("host-result import refused: invalid_result");
    }, readHollowMoon());
  });

  it("refuses a seed count that is not a whole number", { timeout: 120_000 }, async () => {
    await withSimulation(async (window) => {
      await window.fill("#balance-seeds", "2.7");
      await window.click("#balance-start");
      await window.waitForFunction(() => document.getElementById("balance-status")?.dataset["state"] === "failed", undefined, { timeout: 60_000 });
      expect(await window.textContent("#balance-status")).toContain('"seeds"');
    });
  });

  it("leaves checks and playtests answering while a batch runs, and refuses a second (S17.8)", { timeout: 120_000 }, async () => {
    await withSimulation(async (window) => {
      await window.fill("#balance-seeds", "1000");
      await window.click("#balance-start");
      await window.waitForSelector("#balance-runs tr:nth-child(2)", { timeout: 60_000 });

      const answers = await window.evaluate(async (campaign) => {
        const studio = (globalThis as unknown as { studio: StudioApi }).studio;
        const second = await studio.startBatch({
          batchId: "second",
          baseRevision: 1,
          base: campaign,
          candidate: null,
          included: [],
          setup: { policy: { kind: "seeded-random" }, seeds: ["1"], stepLimit: 10, targets: [], hostResults: {} },
        });
        const check = await studio.check(campaign, 1);
        const playtest = await studio.startPlaytest(campaign, 1);
        return { second, check: check.ok, playtest: playtest.ok };
      }, simulationFixture());

      expect(answers).toEqual({ second: { ok: false, error: { kind: "balance", error: { kind: "busy" } } }, check: true, playtest: true });
      expect(await batchState(window)).toBe("running");
    });
  });
});

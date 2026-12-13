// S12.4, S12.5, S15 and S14: a Playwright script starts the built application under Electron and edits the simulation
// and layout fixtures' rows in the forms the schema generates. The native file dialogs are the one thing replaced. Needs a
// build: `npm test` builds first.
import { copyFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { buildValidatedContentRegistry, digestPortableCampaign, fromPortable, type PortableCampaign } from "@the-running-dev/game-engine";
import { checkDocument, ENGINE_KINDS } from "../../src/engine-host/check.ts";
import { loadCampaignSchema } from "../../src/engine-host/schema.ts";
import { layoutFixture, simulationFixture } from "../fixtures.ts";
import { writeFiles } from "../support.ts";

const electron = createRequire(import.meta.url)("electron") as string;
// No trailing separator: on Windows one would escape the quote that ends the argument.
const root = dirname(fileURLToPath(new URL("../../package.json", import.meta.url)));

const COMFORT = '#row-form [data-field="comfort"]';
const NAME = '#row-form [data-field="nameKey"]';

describe("a simulation's tables in the window (S12.4, S12.5)", () => {
  it("lists the tables and rows, edits plain fields one undo step at a time, and the saved file plays", { timeout: 240_000 }, async () => {
    const fixture = simulationFixture();
    const folder = writeFiles({ "sim.campaign.json": JSON.stringify(fixture, null, 2) });
    const path = join(folder, "sim.campaign.json");
    const app = await launch();
    try {
      const window = await open(app, path);
      // S12.1 in the window: every table, with its row count, and the first with rows chosen.
      expect(await window.locator("#table-list option").count()).toBe(21);
      expect(await window.textContent('#table-list option[value="housing"]')).toBe("housing (1)");

      // S12.4: saved with no edit, the file keeps its digest.
      await dialogs(app, path);
      await choose(app, "save");
      await window.waitForTimeout(500);
      expect(digestPortableCampaign(JSON.parse(readFileSync(path, "utf8")) as PortableCampaign)).toBe(digestPortableCampaign(fixture));

      // The housing row's form: plain fields are controls, nested ones fieldsets of their own (S15).
      await window.selectOption("#table-list", "housing");
      await window.waitForSelector('#tables[data-table="housing"][data-row="housing-free"]');
      expect(await window.inputValue(COMFORT)).toBe("50");
      expect(await window.locator('#row-form fieldset[data-field="tags"]').count()).toBe(1);
      const revision = Number(await window.getAttribute("body", "data-revision"));

      // S12.5: one field, one undo step.
      await window.fill(COMFORT, "75");
      await window.dispatchEvent(COMFORT, "change");
      await window.waitForFunction((at) => document.body.dataset["revision"] === at, String(revision + 1));
      expect(await window.title()).toMatch(/^●/);
      await choose(app, "undo");
      await window.waitForFunction((at) => document.body.dataset["revision"] === at, String(revision));
      expect(await window.inputValue(COMFORT)).toBe("50");
      await choose(app, "redo");
      await window.waitForFunction(() => (document.querySelector('#row-form [data-field="comfort"]') as HTMLInputElement).value === "75");

      // Typing a row's id keeps the form, and the author's place in it.
      await window.click('#row-form [data-field="id"]');
      await window.keyboard.press("End");
      await window.keyboard.type("-");
      await window.waitForSelector('#tables[data-row="housing-free-"]');
      expect(await window.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset["field"])).toBe("id");
      await window.keyboard.type("b");
      await window.waitForSelector('#tables[data-row="housing-free-b"]');
      expect(await window.inputValue('#row-form [data-field="id"]')).toBe("housing-free-b");
      await choose(app, "undo");
      await choose(app, "undo");
      await window.waitForSelector('#tables[data-row="housing-free"]');

      // S12.3: a localized key's field edits its text.
      await window.fill(NAME, "Shared Flat");
      await window.waitForFunction(() => document.getElementById("status")?.dataset["state"] === "opened", undefined, { timeout: 60_000 });

      // S12.3: an enum offers exactly the schema's values.
      await window.selectOption("#table-list", "scenarios");
      await window.waitForSelector('#tables[data-table="scenarios"][data-row="scenario-short"]');
      expect(await window.locator('#row-form [data-field="mode"] option').evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))).toEqual([
        "classic",
        "open_life",
        "challenge",
      ]);

      // Saved, and reopened from a copy of what was saved.
      await dialogs(app, path);
      await choose(app, "save");
      await window.waitForFunction(() => !document.title.startsWith("●"));
      const copy = join(folder, "copy.campaign.json");
      copyFileSync(path, copy);
      await dialogs(app, copy);
      await window.click("#open");
      await window.waitForFunction(() => document.title.startsWith("copy.campaign.json"));
      await window.selectOption("#table-list", "housing");
      await window.waitForSelector('#tables[data-table="housing"][data-row="housing-free"]');
      expect(await window.inputValue(COMFORT)).toBe("75");
      expect(await window.inputValue(NAME)).toBe("Shared Flat");

      // A playtest of it starts.
      await window.waitForFunction(() => document.getElementById("status")?.dataset["state"] === "opened", undefined, { timeout: 60_000 });
      expect(await window.locator('#findings li[data-severity="error"]').count()).toBe(0);
      expect(await play(window)).not.toBe("");
    } finally {
      await app.close();
    }

    // The saved file, under Node, without Studio: only the two fields changed.
    const file = JSON.parse(readFileSync(path, "utf8")) as PortableCampaign;
    expect(checkDocument(loadCampaignSchema(), 0, file).findings.filter((finding) => finding.severity === "error")).toEqual([]);
    expect(buildValidatedContentRegistry([fromPortable(file).built], ENGINE_KINDS).errors).toEqual([]);
    const housing = (file.campaign.content as unknown as { housing: Record<string, unknown>[] }).housing[0] ?? {};
    const before = (fixture.campaign.content as unknown as { housing: Record<string, unknown>[] }).housing[0] ?? {};
    expect(housing).toEqual({ ...before, comfort: 75 });
    expect(file.strings[before["nameKey"] as string]).toBe("Shared Flat");
    expect({ ...file, campaign: null, strings: null }).toEqual({ ...fixture, campaign: null, strings: null });
  });
});

describe("a simulation's nested values in the window (S15)", () => {
  it("adds and removes rows, nests a condition, links its finding to its field, and the saved file builds", { timeout: 240_000 }, async () => {
    const fixture = simulationFixture();
    const folder = writeFiles({ "sim.campaign.json": JSON.stringify(fixture, null, 2) });
    const path = join(folder, "sim.campaign.json");
    const requirements = "/campaign/content/housing/0/requirements";
    const condition = `${requirements}/0/condition`;
    const collection = `${condition}/exists/collection`;
    const app = await launch();
    try {
      const window = await open(app, path);
      // One edit: the action, then the window's next revision. A revision is a new number after an undo too.
      const step = async (action: () => Promise<unknown>): Promise<void> => {
        const before = await window.getAttribute("body", "data-revision");
        await action();
        await window.waitForFunction((at) => document.body.dataset["revision"] !== at, before);
      };

      // S15.3: Add row makes a row with a unique id and chooses it; Remove row takes it; each one undo step.
      await window.selectOption("#table-list", "jobs");
      await window.waitForSelector('#tables[data-table="jobs"]');
      expect(await window.isDisabled("#row-remove")).toBe(true);
      await step(() => window.click("#row-add"));
      await window.waitForSelector('#tables[data-table="jobs"][data-row="jobs-1"]');
      expect(await window.locator('#row-form fieldset[data-field="schedule"] [data-at="/campaign/content/jobs/0/schedule/weeklyTimeCost"]').count()).toBe(1);
      await step(() => window.click("#row-add"));
      await window.waitForSelector('#tables[data-table="jobs"][data-row="jobs-2"]');
      await step(() => window.click("#row-remove"));
      expect(await window.locator("#row-list option").count()).toBe(1);
      await step(() => choose(app, "undo"));
      await step(() => choose(app, "undo"));
      await step(() => choose(app, "undo"));
      expect(await window.locator("#row-list option").count()).toBe(0);

      // S15.4: the settings have a form of their own.
      await window.click("#settings > summary");
      expect(await window.locator('#settings-form [data-field="weeklyTimeUnits"]').count()).toBe(1);
      expect(await window.locator('#settings-form [data-action="add"][data-for="/campaign/content/needDriftPerWeek"]').count()).toBe(1);

      // S15.2: a requirement's condition offers its variants and nests.
      await window.selectOption("#table-list", "housing");
      await window.waitForSelector('#tables[data-table="housing"][data-row="housing-free"]');
      await step(() => window.click(`#row-form [data-action="add-item"][data-for="${requirements}"]`));
      const variant = `#row-form select[data-variant-for="${condition}"]`;
      expect(await window.locator(`${variant} option`).allTextContents()).toEqual(["Comparison", "All", "Any", "Not", "Exists", "Count"]);
      await step(() => window.selectOption(variant, { label: "Exists" }));
      await step(() => window.fill(`#row-form [data-at="${collection}"]`, "no-such-collection"));

      // S15.5: the engine's finding names the nested field, and choosing it focuses that field.
      const finding = `#findings [data-table-at="${collection}"]`;
      await window.waitForSelector(finding, { timeout: 60_000 });
      await window.click(finding);
      expect(await window.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset["at"])).toBe(collection);

      // A valid nested value: all of one not-comparison.
      await step(() => window.selectOption(variant, { label: "All" }));
      await step(() => window.click(`#row-form [data-action="add-item"][data-for="${condition}/all"]`));
      await step(() => window.selectOption(`#row-form select[data-variant-for="${condition}/all/0"]`, { label: "Not" }));
      await window.waitForSelector(`#row-form select[data-variant-for="${condition}/all/0/not"]`);
      await window.waitForFunction(() => document.getElementById("status")?.dataset["state"] === "opened", undefined, { timeout: 60_000 });
      expect(await window.locator(finding).count()).toBe(0);
      await dialogs(app, path);
      await choose(app, "save");
      await window.waitForFunction(() => !document.title.startsWith("●"));
    } finally {
      await app.close();
    }

    // The saved file, under Node, without Studio.
    const file = JSON.parse(readFileSync(path, "utf8")) as PortableCampaign;
    expect(checkDocument(loadCampaignSchema(), 0, file).findings.filter((found) => found.severity === "error")).toEqual([]);
    expect(buildValidatedContentRegistry([fromPortable(file).built], ENGINE_KINDS).errors).toEqual([]);
    const housing = (file.campaign.content as unknown as { housing: { requirements: unknown[] }[] }).housing[0];
    expect(housing?.requirements).toEqual([
      { type: "skill", condition: { all: [{ not: { field: "", operator: "equals" } }] }, failureCode: "", messageKey: "studio-simulation-fixture.housing-free.message" },
    ]);
    expect((file.campaign.content as unknown as { jobs: unknown[] }).jobs).toEqual([]);
  });
});

describe("a world's definitions in the window (S14.1–S14.3)", () => {
  it("adds definitions the map tools offer at once, makes a map and a scenario the start, and the saved file builds", { timeout: 240_000 }, async () => {
    const folder = writeFiles({ "layout.campaign.json": JSON.stringify(layoutFixture(), null, 2) });
    const path = join(folder, "layout.campaign.json");
    const map = "/campaign/content/maps/2";
    const scenario = "/campaign/content/scenarios/2";
    const app = await launch();
    try {
      const window = await open(app, path);
      const step = async (action: () => Promise<unknown>): Promise<void> => {
        const before = await window.getAttribute("body", "data-revision");
        await action();
        await window.waitForFunction((at) => document.body.dataset["revision"] !== at, before);
      };
      const field = (form: string, at: string): string => `${form} input[data-at="${at}"]`;
      const text = (at: string, value: string, form = "#row-form"): Promise<void> => step(() => window.fill(field(form, at), value));
      const number = (at: string, value: number): Promise<void> =>
        step(async () => {
          await window.fill(field("#row-form", at), String(value));
          await window.dispatchEvent(field("#row-form", at), "change");
        });
      const addItem = (at: string): Promise<void> => step(() => window.click(`#row-form [data-action="add-item"][data-for="${at}"]`));
      const table = async (tableId: string): Promise<void> => {
        await window.selectOption("#table-list", tableId);
        await window.waitForSelector(`#tables[data-table="${tableId}"]`);
      };

      // S14.1 in the window: every world table.
      expect(await window.locator("#table-list option").count()).toBe(17);

      // S14.2: a definition added in a form is offered at once by the map tool that places it.
      for (const [tableId, tool] of [["terrain", "terrain"], ["buildings", "building"], ["scenery", "scenery"]] as const) {
        await table(tableId);
        await step(() => window.click("#row-add"));
        await window.waitForSelector(`#tables[data-table="${tableId}"][data-row="${tableId}-1"]`);
        await window.selectOption("#map-tool", tool);
        expect(await window.locator("#map-definition option").evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))).toContain(`${tableId}-1`);
      }
      await window.selectOption("#map-tool", "select");
      // Blank, they are not yet definitions the engine accepts: taken back, one undo step each.
      for (let undone = 0; undone < 3; undone += 1) await step(() => choose(app, "undo"));
      await window.selectOption("#map-tool", "terrain");
      expect(await window.locator('#map-definition option[value="terrain-1"]').count()).toBe(0);
      await window.selectOption("#map-tool", "select");

      // S14.3: a map made and resized, a scenario on it, made the start.
      await table("maps");
      await step(() => window.click("#row-add"));
      await window.waitForSelector('#tables[data-table="maps"][data-row="maps-1"]');
      await number(`${map}/width`, 3);
      await number(`${map}/height`, 2);
      await text(`${map}/defaultTerrainId`, "grass");
      await addItem(`${map}/spawnPoints`);
      await addItem(`${map}/exits`);
      await number(`${map}/width`, 5);
      await number(`${map}/height`, 4);
      await number(`${map}/exits/0/x`, 4);
      await number(`${map}/exits/0/y`, 3);

      await table("scenarios");
      await step(() => window.click("#row-add"));
      await window.waitForSelector('#tables[data-table="scenarios"][data-row="scenarios-1"]');
      await text(`${scenario}/mapId`, "maps-1");
      await addItem(`${scenario}/failureIds`);
      await text(`${scenario}/failureIds/0`, "bankrupt");
      await number(`${scenario}/timeLimitTicks`, 100);
      await text(`${scenario}/timeLimitFailureId`, "bankrupt");
      await number(`${scenario}/guestSpawning/everyTicks`, 5);
      await number(`${scenario}/guestSpawning/maxActiveGuests`, 2);
      await addItem(`${scenario}/guestSpawning/pool`);
      await text(`${scenario}/guestSpawning/pool/0/archetypeId`, "guest");
      await number(`${scenario}/guestSpawning/pool/0/weight`, 1);
      await window.click("#settings > summary");
      await text("/campaign/content/startScenarioId", "scenarios-1", "#settings-form");

      await window.waitForFunction(() => document.getElementById("status")?.dataset["state"] === "opened", undefined, { timeout: 60_000 });
      expect(await window.locator('#map-view option').allTextContents()).toContain("scenarios-1 · map maps-1");
      await dialogs(app, path);
      await choose(app, "save");
      await window.waitForFunction(() => !document.title.startsWith("●"));
    } finally {
      await app.close();
    }

    // The saved file, reopened under Node, without Studio.
    const file = JSON.parse(readFileSync(path, "utf8")) as PortableCampaign;
    expect(buildValidatedContentRegistry([fromPortable(file).built], ENGINE_KINDS).errors).toEqual([]);
    expect(checkDocument(loadCampaignSchema(), 0, file).findings.filter((found) => found.severity === "error")).toEqual([]);
    const content = file.campaign.content as unknown as { startScenarioId: string; maps: unknown[]; scenarios: unknown[] };
    expect(content.startScenarioId).toBe("scenarios-1");
    expect(content.maps[2]).toMatchObject({ id: "maps-1", width: 5, height: 4, defaultTerrainId: "grass", spawnPoints: [{ x: 0, y: 0 }], exits: [{ x: 4, y: 3 }] });
    expect(content.scenarios[2]).toMatchObject({ id: "scenarios-1", mapId: "maps-1", timeLimitTicks: 100, timeLimitFailureId: "bankrupt" });
  });
});

describe("a simulation's references and event chains in the window (S16.2, S16.4)", () => {
  it("offers a reference's ids, shows a chain, opens a node's row, and undoes a step's change", { timeout: 240_000 }, async () => {
    const folder = writeFiles({ "sim.campaign.json": JSON.stringify(simulationFixture(), null, 2) });
    const app = await launch();
    try {
      const window = await open(app, join(folder, "sim.campaign.json"));
      const edges = (): Promise<string[]> =>
        window.locator("#chain-canvas line").evaluateAll((lines) => lines.map((line) => `${(line as SVGLineElement).dataset["from"]}>${(line as SVGLineElement).dataset["to"]}`));

      // S16.4: the chain, chosen, on the canvas.
      await window.waitForSelector("#chains:not([hidden])");
      expect(await window.locator("#chain-list option").allTextContents()).toEqual(["chain-move"]);
      await window.selectOption("#chain-list", "chain-move");
      expect(await window.locator("#chain-canvas g[data-node-id]").evaluateAll((nodes) => nodes.map((node) => (node as SVGGElement).dataset["nodeId"]))).toEqual([
        "event-move-plan",
        "event-move-day",
        "event-move-after",
      ]);
      const before = await edges();
      expect(before).toEqual(["event-move-plan>event-move-day", "event-move-day>event-move-after", "event-move-plan>event-move-day"]);
      expect(await window.locator("#chain-canvas line title").allTextContents()).toContain("event-move-plan → event-move-day: in 2 weeks");

      // A node opens its event's row form, where chainId offers the chains' ids (S16.2).
      await window.click('#chain-canvas g[data-node-id="event-move-day"]');
      await window.waitForSelector('#tables[data-table="events"][data-row="event-move-day"]');
      expect(await window.locator('#row-form select[data-field="chainId"] option').evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))).toEqual([
        "",
        "chain-move",
      ]);
      expect(await window.inputValue('#row-form select[data-field="chainId"]')).toBe("chain-move");

      // Its step moved before the first: the graph follows, and undo restores it.
      const revision = Number(await window.getAttribute("body", "data-revision"));
      await window.fill('#row-form input[data-field="chainStep"]', "0");
      await window.dispatchEvent('#row-form input[data-field="chainStep"]', "change");
      await window.waitForFunction((at) => document.body.dataset["revision"] === at, String(revision + 1));
      expect(await edges()).toEqual(["event-move-day>event-move-plan", "event-move-plan>event-move-after", "event-move-plan>event-move-day"]);
      await choose(app, "undo");
      await window.waitForFunction((at) => document.body.dataset["revision"] === at, String(revision));
      expect(await edges()).toEqual(before);
    } finally {
      await app.close();
    }
  });
});

async function launch(): Promise<ElectronApplication> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env["ELECTRON_RUN_AS_NODE"];
  // A user-data folder of its own, so the test writes no recovery copy into the author's.
  return _electron.launch({ executablePath: electron, args: [root, `--user-data-dir=${writeFiles({})}`], env, timeout: 60_000 });
}

/** Opens `path` through the Open button, and waits for its tables and its check. */
async function open(app: ElectronApplication, path: string): Promise<Page> {
  const window = await app.firstWindow();
  await window.waitForLoadState("domcontentloaded");
  await dialogs(app, path);
  await window.click("#open");
  await window.waitForSelector("#tables:not([hidden])", { timeout: 60_000 });
  await window.waitForFunction(() => document.getElementById("status")?.dataset["state"] === "opened", undefined, { timeout: 60_000 });
  return window;
}

/** Starts a playtest of the current revision and returns its first text. */
async function play(window: Page): Promise<string> {
  await window.waitForFunction(() => !(document.getElementById("playtest-start") as HTMLButtonElement).disabled, undefined, { timeout: 60_000 });
  const revision = await window.getAttribute("body", "data-revision");
  await window.click("#playtest-start");
  await window.waitForFunction(
    (at) => {
      const pane = document.getElementById("playtest");
      return pane?.dataset["state"] === "active" && pane.dataset["revision"] === at;
    },
    revision,
    { timeout: 60_000 },
  );
  return (await window.textContent("#playtest-text")) ?? "";
}

/** Chooses a File, Edit or Playtest menu item, in the window, the way a click on the menu does. */
async function choose(app: ElectronApplication, command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow, Menu }, id) => {
    const window = BrowserWindow.getAllWindows()[0];
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (window === undefined || item === null || item === undefined) throw new Error(`No menu item ${id}`);
    item.click(undefined, window, window.webContents);
  }, command);
}

/** What the open and save dialogs answer, and Discard for the close prompt a window with unsaved changes shows. */
async function dialogs(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showSaveDialog = (() => Promise.resolve({ canceled: false, filePath: chosen })) as typeof dialog.showSaveDialog;
    dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    dialog.showMessageBoxSync = (() => 0) as unknown as typeof dialog.showMessageBoxSync;
  }, path);
}

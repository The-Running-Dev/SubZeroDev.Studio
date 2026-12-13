// S11.2, S11.3, S11.6 and S11.7: a Playwright script starts the built application under Electron and lays out
// a world's map with the map editor alone. The native file dialogs are the one thing replaced. Needs a build:
// `npm test` builds first.
import { copyFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { buildValidatedContentRegistry, fromPortable, type PortableCampaign } from "@the-running-dev/game-engine";
import { checkDocument, ENGINE_KINDS } from "../../src/engine-host/check.ts";
import { loadCampaignSchema } from "../../src/engine-host/schema.ts";
import { layoutFixture, worldFixture } from "../fixtures.ts";
import { writeFiles } from "../support.ts";

const electron = createRequire(import.meta.url)("electron") as string;
// No trailing separator: on Windows one would escape the quote that ends the argument.
const root = dirname(fileURLToPath(new URL("../../package.json", import.meta.url)));

describe("a world's map in the window (S11.2, S11.6)", () => {
  it("shows another scenario without an edit, and names the scenario a shared-map change reaches", { timeout: 180_000 }, async () => {
    const path = join(writeFiles({ "layout.campaign.json": JSON.stringify(layoutFixture(), null, 2) }), "layout.campaign.json");
    const bytes = readFileSync(path, "utf8");
    const app = await launch();
    try {
      const window = await open(app, path);
      expect(await window.getAttribute("#map", "data-scenario")).toBe("harbour-day");
      expect(await placement(window, "kiosk")).toEqual({ x: "1", y: "1", open: "true" });
      expect(await window.locator('#map-canvas g[data-definition-id="palm"]').count()).toBe(1);
      const revision = await window.getAttribute("body", "data-revision");

      // S11.2: the second scenario's placements, and nothing in the document changed (invariant 19).
      await window.selectOption("#map-view", { label: "harbour-night · map plaza" });
      await window.waitForSelector('#map[data-scenario="harbour-night"]');
      expect(await placement(window, "kiosk")).toEqual({ x: "2", y: "2", open: "false" });
      expect(await window.locator('#map-canvas g[data-definition-id="palm"]').count()).toBe(0);
      expect(await window.getAttribute("body", "data-revision")).toBe(revision);
      expect(await window.title()).not.toMatch(/^●/);
      // Saving writes the document as it opened: the view is not in it.
      await dialogs(app, path);
      await choose(app, "save");
      await window.waitForTimeout(500);
      expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(JSON.parse(bytes));

      // S11.6: painting the shared map names harbour-day first, and Cancel makes no edit.
      await window.selectOption("#map-tool", "terrain");
      await window.selectOption("#map-definition", "water");
      await cell(window, 3, 0).click();
      await window.waitForSelector("#map-shared:not([hidden])");
      expect(await window.textContent("#map-shared-message")).toContain("harbour-day");
      expect(await window.getAttribute("body", "data-revision")).toBe(revision);
      await window.click("#map-shared-cancel");
      expect(await window.isHidden("#map-shared")).toBe(true);
      expect(await cell(window, 3, 0).getAttribute("data-terrain")).not.toBe("water");
      expect(await window.getAttribute("body", "data-revision")).toBe(revision);

      // Apply makes it, and it is one edit.
      await cell(window, 3, 0).click();
      await window.click("#map-shared-apply");
      await window.waitForSelector('#map-canvas rect[data-x="3"][data-y="0"][data-terrain="water"]');
      expect(await window.getAttribute("body", "data-revision")).toBe(String(Number(revision) + 1));
      expect(await window.title()).toMatch(/^●/);

      // Painting what is already there is no edit, so nothing is held.
      await cell(window, 3, 0).click();
      await window.waitForTimeout(200);
      expect(await window.isHidden("#map-shared")).toBe(true);
      expect(await window.getAttribute("body", "data-revision")).toBe(String(Number(revision) + 1));

      // A held change was made against a revision; undoing past it drops it.
      await cell(window, 2, 0).click();
      await window.waitForSelector("#map-shared:not([hidden])");
      await choose(app, "undo");
      await window.waitForSelector("#map-shared", { state: "hidden" });
      expect(await window.getAttribute("body", "data-revision")).toBe(revision);
      expect(await cell(window, 2, 0).getAttribute("data-terrain")).not.toBe("water");
    } finally {
      await app.close();
    }
  });
});

describe("a stall placed in the world fixture (S11.3, S11.7)", () => {
  it("is saved, reopened, undone and redone, and the playtest counts it from tick 0", { timeout: 240_000 }, async () => {
    const folder = writeFiles({ "world.campaign.json": JSON.stringify(worldFixture(), null, 2) });
    const path = join(folder, "world.campaign.json");
    const app = await launch();
    try {
      const window = await open(app, path);
      expect(await window.getAttribute("#map", "data-scenario")).toBe("opening");

      // S11.7: one building at tick 0.
      expect(firstLine(await play(window))).toMatch(/^Tick 0 • .*buildings 1\b/);

      // S11.3: an open stall at (3,1), rotation 0.
      await window.selectOption("#map-tool", "building");
      await window.selectOption("#map-definition", "stall");
      await window.selectOption("#map-rotation", "0");
      await window.check("#map-open");
      await cell(window, 3, 1).click();
      await window.waitForSelector(STALL);
      expect(await placement(window, "stall")).toEqual({ x: "3", y: "1", open: "true" });
      // Undo removes it and redo restores it.
      await choose(app, "undo");
      await window.waitForSelector(STALL, { state: "detached" });
      await choose(app, "redo");
      await window.waitForSelector(STALL);
      await window.waitForFunction(() => document.getElementById("status")?.dataset["state"] === "opened", undefined, { timeout: 60_000 });
      expect(await window.locator('#findings li[data-severity="error"]').count()).toBe(0);

      // S11.7: two at tick 0, and one tick later still two.
      expect(firstLine(await play(window))).toMatch(/^Tick 0 • .*buildings 2\b/);
      const before = await window.textContent("#playtest-text");
      await window.click("#playtest-advance:not([disabled])");
      await window.waitForFunction((text) => document.getElementById("playtest-text")?.textContent !== text, before);
      // After an action the text opens with what changed, then the scene.
      expect((await window.textContent("#playtest-text")) ?? "").toMatch(/^Tick 1 • .*buildings 2\b/m);

      // Saved, and reopened from a copy of what was saved.
      await dialogs(app, path);
      await choose(app, "save");
      await window.waitForFunction(() => !document.title.startsWith("●"));
      const copy = join(folder, "copy.campaign.json");
      copyFileSync(path, copy);
      await dialogs(app, copy);
      await window.click("#open");
      await window.waitForFunction(() => document.title.startsWith("copy.campaign.json"));
      await window.waitForSelector(STALL);

      // The Select tool's Remove takes it away again, as one edit undo puts back.
      await window.selectOption("#map-tool", "select");
      await cell(window, 3, 1).click();
      await window.click('#map-details fieldset[data-at$="/buildingPlacements/1"] button[data-field="remove"]');
      await window.waitForSelector(STALL, { state: "detached" });
      await choose(app, "undo");
      await window.waitForSelector(STALL);
    } finally {
      await app.close();
    }

    // The saved file, under Node, without Studio.
    const file = JSON.parse(readFileSync(path, "utf8")) as PortableCampaign;
    expect(checkDocument(loadCampaignSchema(), 0, file).findings.filter((finding) => finding.severity === "error")).toEqual([]);
    const registry = buildValidatedContentRegistry([fromPortable(file).built], ENGINE_KINDS);
    expect(registry.errors).toEqual([]);
    const content = file.campaign.content as unknown as { scenarios: { id: string; buildingPlacements: unknown[] }[] };
    expect(content.scenarios.find((scenario) => scenario.id === "opening")?.buildingPlacements).toContainEqual({
      definitionId: "stall",
      x: 3,
      y: 1,
      rotation: 0,
      open: true,
    });
  });
});

const STALL = '#map-canvas g[data-definition-id="stall"][data-x="3"][data-y="1"]';

async function launch(): Promise<ElectronApplication> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env["ELECTRON_RUN_AS_NODE"];
  // A user-data folder of its own, so the test writes no recovery copy into the author's.
  return _electron.launch({ executablePath: electron, args: [root, `--user-data-dir=${writeFiles({})}`], env, timeout: 60_000 });
}

/** Opens `path` through the Open button, and waits for its map and its check. */
async function open(app: ElectronApplication, path: string): Promise<Page> {
  const window = await app.firstWindow();
  await window.waitForLoadState("domcontentloaded");
  await dialogs(app, path);
  await window.click("#open");
  await window.waitForSelector("#map:not([hidden])", { timeout: 60_000 });
  await window.waitForFunction(() => document.getElementById("status")?.dataset["state"] === "opened", undefined, { timeout: 60_000 });
  return window;
}

function cell(window: Page, x: number, y: number) {
  return window.locator(`#map-canvas rect[data-x="${x}"][data-y="${y}"]`);
}

async function placement(window: Page, definitionId: string): Promise<{ x: string | null; y: string | null; open: string | null }> {
  const group = window.locator(`#map-canvas g[data-definition-id="${definitionId}"]`);
  return { x: await group.getAttribute("data-x"), y: await group.getAttribute("data-y"), open: await group.getAttribute("data-open") };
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

function firstLine(text: string): string {
  return text.split("\n")[0] ?? "";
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

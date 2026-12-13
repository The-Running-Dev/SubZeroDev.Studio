// S8.3 and S8.4: a Playwright script starts the built application under Electron and, using only the
// canvas, the forms and the menus, makes a story from nothing, saves it, reopens it and plays it to
// each ending. The native file dialogs are the one thing replaced. Needs a build: `npm test` builds first.
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { buildValidatedContentRegistry, fromPortable, type PortableCampaign } from "@the-running-dev/game-engine";
import { ENGINE_KINDS } from "../../src/engine-host/check.ts";
import { writeFiles } from "../support.ts";

const electron = createRequire(import.meta.url)("electron") as string;
// No trailing separator: on Windows one would escape the quote that ends the argument.
const root = dirname(fileURLToPath(new URL("../../package.json", import.meta.url)));

describe("a story made from nothing (S8.3, S8.4)", () => {
  it("is written in forms, saved, reopened and played to each of its two endings", async () => {
    const saved = join(writeFiles({}), "first.campaign.json");
    const env: Record<string, string> = { ...(process.env as Record<string, string>) };
    delete env["ELECTRON_RUN_AS_NODE"];
    // A user-data folder of its own, so the test writes no recovery copy into the author's.
    const app = await _electron.launch({ executablePath: electron, args: [root, `--user-data-dir=${writeFiles({})}`], env, timeout: 60_000 });
    try {
      const window = await app.firstWindow();
      await window.waitForLoadState("domcontentloaded");

      // New Story, from the File menu, named in its form.
      await choose(app, "new-story-graph");
      await window.fill("#new-story-id", "first");
      await window.fill("#new-story-title", "First");
      await window.click("#new-story-create");
      await window.waitForSelector('#graph-canvas g[data-node-id="end"]');
      expect(await window.title()).toBe("● New campaign — SubZeroDev Studio");

      // Three scenes and two endings: the template's start and end, two scenes and one ending added.
      await window.click("#scene-add");
      await window.waitForSelector('#graph-canvas g[data-node-id="scene"]');
      await window.click("#scene-add");
      await window.waitForSelector('#graph-canvas g[data-node-id="scene-2"]');
      await window.click("#ending-add");
      await window.waitForSelector('#graph-canvas g[data-node-id="ending"]');

      // Start's choice goes to the first scene; a second choice goes to the second.
      await window.selectOption('select[data-at="/campaign/content/nodes/start/choices/0/goto"]', "scene");
      await selectOnCanvas(window, "start");
      await window.click("#choice-add");
      await window.selectOption('select[data-at="/campaign/content/nodes/start/choices/1/goto"]', "scene-2");
      // Each scene's choice goes to an ending of its own.
      await selectOnCanvas(window, "scene");
      await window.click("#choice-add");
      await window.selectOption('select[data-at="/campaign/content/nodes/scene/choices/0/goto"]', "end");
      await selectOnCanvas(window, "scene-2");
      await window.click("#choice-add");
      await window.selectOption('select[data-at="/campaign/content/nodes/scene-2/choices/0/goto"]', "ending");

      // The words, typed into the forms.
      const words: Record<string, string> = {
        "/campaign/content/nodes/start/textKey": "A fork in the road.",
        "/campaign/content/nodes/start/choices/0/labelKey": "Go left",
        "/campaign/content/nodes/start/choices/1/labelKey": "Go right",
        "/campaign/content/nodes/scene/textKey": "The left road.",
        "/campaign/content/nodes/scene/choices/0/labelKey": "Walk on",
        "/campaign/content/nodes/scene-2/textKey": "The right road.",
        "/campaign/content/nodes/scene-2/choices/0/labelKey": "Walk on",
        "/campaign/content/nodes/end/textKey": "The first ending.",
        "/campaign/content/nodes/ending/textKey": "The second ending.",
      };
      for (const [at, text] of Object.entries(words)) await window.fill(`#editor [data-at="${at}"]`, text);
      await window.waitForFunction(() => document.getElementById("status")?.dataset["state"] === "opened");
      expect(await window.locator('#findings li[data-severity="error"]').count()).toBe(0);

      // S8.2: Save is Save As until the first save; a cancelled dialog writes nothing and leaves it dirty.
      await dialogs(app, null);
      await choose(app, "save");
      await window.waitForTimeout(500);
      expect(existsSync(saved)).toBe(false);
      expect(await window.title()).toBe("● New campaign — SubZeroDev Studio");
      await dialogs(app, saved);
      await choose(app, "save");
      await window.waitForFunction(() => !document.title.startsWith("●"));
      expect(await window.title()).toBe("first.campaign.json — SubZeroDev Studio");
      expect(existsSync(saved)).toBe(true);

      // Reopened from what was saved. Opening the file the window holds leaves the window as it is
      // (S10.3), so a copy of the saved bytes is opened instead.
      const copy = join(dirname(saved), "copy.campaign.json");
      copyFileSync(saved, copy);
      await dialogs(app, copy);
      await window.click("#open");
      await window.waitForFunction(
        () =>
          document.title.startsWith("copy.campaign.json") &&
          document.querySelector('#editor section[data-node-id="start"]') !== null &&
          document.getElementById("status")?.dataset["state"] === "opened",
      );
      expect(await window.locator("#graph-canvas g[data-node-id]").count()).toBe(5);
      expect(await window.locator('#findings li[data-severity="error"]').count()).toBe(0);

      // Played to each ending.
      // The engine's text client follows an ended scene's words with "(no actions available)".
      expect((await playTo(window, ["choice", "choice"])).split("\n")[0]).toBe("The first ending.");
      expect((await playTo(window, ["choice-2", "choice"])).split("\n")[0]).toBe("The second ending.");
    } finally {
      await app.close();
    }

    // S8.4: the saved file, under Node, without Studio.
    const file = JSON.parse(readFileSync(saved, "utf8")) as PortableCampaign;
    const registry = buildValidatedContentRegistry([fromPortable(file).built], ENGINE_KINDS);
    expect([...registry.errors, ...registry.warnings]).toEqual([]);
    expect(Object.keys((file.campaign.content as { nodes: object }).nodes).sort()).toEqual(["end", "ending", "scene", "scene-2", "start"]);
  });
});

/** Chooses a File, Edit or Playtest menu item, in the window, the way a click on the menu does. */
async function choose(app: ElectronApplication, command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow, Menu }, id) => {
    const window = BrowserWindow.getAllWindows()[0];
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (window === undefined || item === null || item === undefined) throw new Error(`No menu item ${id}`);
    item.click(undefined, window, window.webContents);
  }, command);
}

/** What the open and save dialogs answer: `path`, or a cancel when it is null. */
async function dialogs(app: ElectronApplication, path: string | null): Promise<void> {
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showSaveDialog = (() =>
      Promise.resolve(chosen === null ? { canceled: true, filePath: "" } : { canceled: false, filePath: chosen })) as typeof dialog.showSaveDialog;
    dialog.showOpenDialog = (() =>
      Promise.resolve(chosen === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, path);
}

/** A click on a scene's node, which selects it. */
async function selectOnCanvas(window: Page, nodeId: string): Promise<void> {
  const node = window.locator(`#graph-canvas g[data-node-id="${nodeId}"]`);
  await node.scrollIntoViewIfNeeded();
  await node.click();
  await window.waitForSelector(`#graph-canvas g[data-node-id="${nodeId}"][data-selected="true"]`);
}

/** Starts a playtest, takes `actions` in turn, and returns the text the game ends on. */
async function playTo(window: Page, actions: readonly string[]): Promise<string> {
  await window.waitForFunction(() => !(document.getElementById("playtest-start") as HTMLButtonElement).disabled, undefined, { timeout: 60_000 });
  await window.click("#playtest-start");
  // Before the first playtest the pane is idle, and before the second it shows the first one's end.
  await window.waitForFunction(() => document.getElementById("playtest")?.dataset["state"] === "active");
  for (const action of actions) {
    const before = await window.textContent("#playtest-text");
    await window.click(`#playtest-actions [data-action-id="${action}"]:not([disabled])`);
    await window.waitForFunction((text) => document.getElementById("playtest-text")?.textContent !== text, before);
  }
  await window.waitForFunction(() => document.getElementById("playtest")?.dataset["state"] === "ended");
  return (await window.textContent("#playtest-text")) ?? "";
}

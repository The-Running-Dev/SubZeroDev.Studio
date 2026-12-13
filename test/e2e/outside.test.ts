// S10.1 to S10.5: Playwright drives Studio while the test changes its file from outside, starts a second
// Studio, and kills the engine host. Each launch gets a user-data folder of its own, so the single-instance
// lock and settings.json are the test's, never the author's. Needs a build: `npm test` builds first.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { writeFiles } from "../support.ts";

const electron = createRequire(import.meta.url)("electron") as string;
// No trailing separator: on Windows one would escape the quote that ends the argument.
const root = dirname(fileURLToPath(new URL("../../package.json", import.meta.url)));
const START_TEXT = '#editor [data-at="/campaign/content/nodes/start/textKey"]';

describe("the file changes outside Studio (S10.1, S10.2)", () => {
  it("reloads a clean window, keeps a dirty one, and asks before a save writes over the change", async () => {
    const saved = join(writeFiles({}), "tale.campaign.json");
    const app = await launch(writeFiles({}));
    const child = app.process();
    try {
      const window = await app.firstWindow();
      await newStory(app, window);
      await dialogs(app, saved);
      await choose(app, "save");
      await clean(window);
      await window.fill(START_TEXT, "One.");
      await choose(app, "save");
      await clean(window);

      // S10.1: clean, so it reloads, and what it undid before is gone with the history.
      rewrite(saved, "One.", "From outside.");
      await window.waitForFunction((at) => (document.querySelector(at) as HTMLInputElement | null)?.value === "From outside.", START_TEXT);
      expect(await window.textContent("#outside-message")).toBe("tale.campaign.json changed on disk and was reloaded.");
      await choose(app, "undo");
      await window.waitForTimeout(300);
      expect(await window.inputValue(START_TEXT)).toBe("From outside.");
      expect(await window.title()).not.toMatch(/^●/);

      // S10.1: dirty, so the document stays and a banner says why.
      await window.fill(START_TEXT, "Mine.");
      await dirty(window);
      rewrite(saved, "From outside.", "Outside two.");
      await window.waitForFunction(() => document.getElementById("outside-message")?.textContent?.includes("Your unsaved changes are kept") === true);
      expect(await window.inputValue(START_TEXT)).toBe("Mine.");
      expect(await window.isHidden("#outside-overwrite")).toBe(true);

      // S10.2: the save is refused, and Overwrite writes the document.
      await choose(app, "save");
      await window.waitForSelector("#outside-overwrite:not([hidden])");
      expect(await window.textContent("#status")).toContain("changed on disk");
      expect(readFileSync(saved, "utf8")).toContain("Outside two.");
      await window.click("#outside-overwrite");
      await clean(window);
      expect(readFileSync(saved, "utf8")).toContain("Mine.");
      expect(await window.isHidden("#outside")).toBe(true);

      // S10.2: Reload loads the disk version instead.
      await window.fill(START_TEXT, "Mine again.");
      await dirty(window);
      rewrite(saved, "Mine.", "Outside three.");
      await window.waitForSelector("#outside:not([hidden])");
      await choose(app, "save");
      await window.waitForSelector("#outside-reload:not([hidden])");
      await window.click("#outside-reload");
      await clean(window);
      expect(await window.inputValue(START_TEXT)).toBe("Outside three.");
      expect(readFileSync(saved, "utf8")).not.toContain("Mine again.");
      await quit(app);
    } finally {
      if (child.exitCode === null) await kill(app);
    }
  });
});

describe("one Studio, one window per file, and the files it opened (S10.3, S10.5)", () => {
  it("hands a second launch's path to the first, keeps an open file as it is, and lists recent files", async () => {
    const userData = writeFiles({});
    const folder = writeFiles({});
    const first = join(folder, "first.campaign.json");
    const second = join(folder, "second.campaign.json");
    const app = await launch(userData);
    const child = app.process();
    try {
      const window = await app.firstWindow();
      await newStory(app, window);
      await dialogs(app, first);
      await choose(app, "save");
      await clean(window);
      await dialogs(app, second);
      await choose(app, "save-as");
      await window.waitForFunction(() => document.title.startsWith("second.campaign.json"));

      // S10.5: most recent first.
      await expect.poll(() => recentLabels(app), { timeout: 5_000, interval: 100 }).toEqual([second, first]);

      // S10.3: a second launch hands its path to the first and exits.
      const env: Record<string, string> = { ...(process.env as Record<string, string>) };
      delete env["ELECTRON_RUN_AS_NODE"];
      const launched = spawn(electron, [root, `--user-data-dir=${userData}`, first], { env, stdio: "ignore" });
      const code = await new Promise<number | null>((resolve) => launched.once("exit", resolve));
      expect(code).toBe(0);
      await window.waitForFunction(() => document.title.startsWith("first.campaign.json"));
      await expect.poll(() => recentLabels(app), { timeout: 5_000, interval: 100 }).toEqual([first, second]);

      // S10.3: opening the file the window has leaves it as it is, unsaved changes and all.
      await window.fill(START_TEXT, "Not saved.");
      await dirty(window);
      await dialogs(app, first);
      await choose(app, "open");
      await window.waitForTimeout(500);
      expect(await window.inputValue(START_TEXT)).toBe("Not saved.");
      expect(await window.title()).toMatch(/^● first\.campaign\.json/);

      // S10.5: a recent file that is gone leaves the list and settings.json.
      rmSync(second);
      await choose(app, "recent-1");
      await window.waitForFunction(() => document.getElementById("status")?.textContent?.includes("was not found") === true);
      await expect.poll(() => recentLabels(app), { timeout: 5_000, interval: 100 }).toEqual([first]);
      await expect.poll(() => settingsRecent(userData), { timeout: 5_000, interval: 100 }).toEqual([first]);
      await answerClose(app, 0);
      await quit(app);
    } finally {
      if (child.exitCode === null) await kill(app);
    }
  });
});

describe("the engine host dies (S10.4)", () => {
  it("restarts once, stops on a second death within a minute, and Retry starts it again", async () => {
    const app = await launch(writeFiles({}));
    const child = app.process();
    try {
      const window = await app.firstWindow();
      await newStory(app, window);
      await checked(window);

      // Killed once: a new host starts, and the next revision's findings arrive.
      const firstHost = await hostPid(app);
      expect(firstHost).not.toBeNull();
      process.kill(firstHost as number);
      await expect.poll(async () => { const pid = await hostPid(app); return pid !== null && pid !== firstHost; }, { timeout: 15_000, interval: 100 }).toBe(true);
      await window.fill(START_TEXT, "After a restart.");
      await checked(window);
      expect(await window.isHidden("#engine-stopped")).toBe(true);

      // Killed again within the minute: no new host, and the window says checks are not running.
      process.kill((await hostPid(app)) as number);
      await expect.poll(() => hostPid(app), { timeout: 15_000, interval: 100 }).toBeNull();
      await window.fill(START_TEXT, "With no host.");
      await window.waitForSelector("#engine-stopped:not([hidden])");
      expect(await window.textContent("#engine-stopped")).toContain("checks are not running");

      // Retry starts it, and the findings arrive.
      await window.click("#engine-retry");
      await checked(window);
      expect(await hostPid(app)).not.toBeNull();
      expect(await window.isHidden("#engine-stopped")).toBe(true);
      await answerClose(app, 0);
      await quit(app);
    } finally {
      if (child.exitCode === null) await kill(app);
    }
  });
});

/** Writes the file the way another program does, in place: `from` becomes `to` in its strings. */
function rewrite(path: string, from: string, to: string): void {
  const text = readFileSync(path, "utf8");
  if (!text.includes(JSON.stringify(from))) throw new Error(`${path} does not hold ${from}`);
  writeFileSync(path, text.replace(JSON.stringify(from), JSON.stringify(to)));
}

function clean(window: Page): Promise<unknown> {
  return window.waitForFunction(() => !document.title.startsWith("●"));
}

function dirty(window: Page): Promise<unknown> {
  return window.waitForFunction(() => document.title.startsWith("●"));
}

/** Waits for the findings of the revision the window holds. */
function checked(window: Page): Promise<unknown> {
  return window.waitForSelector('#status[data-state="opened"]', { timeout: 20_000 });
}

function hostPid(app: ElectronApplication): Promise<number | null> {
  return app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().find((metric) => metric.type === "Utility" && metric.name === "Studio engine host")?.pid ?? null);
}

/** The Open Recent items, as the paths they open. */
function recentLabels(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(({ Menu }) => {
    const labels: string[] = [];
    for (let index = 0; ; index++) {
      const item = Menu.getApplicationMenu()?.getMenuItemById(`recent-${index}`);
      if (item === null || item === undefined) return labels;
      labels.push(item.label.replaceAll("&&", "&"));
    }
  });
}

function settingsRecent(userData: string): readonly string[] | null {
  const path = join(userData, "settings.json");
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { recentFiles: string[] }).recentFiles : null;
}

function launch(userData: string): Promise<ElectronApplication> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env["ELECTRON_RUN_AS_NODE"];
  return _electron.launch({ executablePath: electron, args: [root, `--user-data-dir=${userData}`], env, timeout: 60_000 });
}

/** Closes the window, which quits Studio, and waits for the process to end. */
async function quit(app: ElectronApplication): Promise<void> {
  const child = app.process();
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await exited;
}

/**
 * Ends Studio the way a crash does: no close, no quit, no unload. On Windows the process Playwright
 * started is not Electron's main process, and killing it alone leaves Studio running, so the main
 * process is killed by its own pid.
 */
async function kill(app: ElectronApplication): Promise<void> {
  const child = app.process();
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  const main = await app.evaluate(() => process.pid).catch(() => null);
  if (main !== null && main !== child.pid) {
    process.kill(main, "SIGKILL");
    await waitUntilGone(main);
  }
  child.kill("SIGKILL");
  await exited;
}

async function waitUntilGone(pid: number): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Process ${pid} is still running`);
}

async function newStory(app: ElectronApplication, window: Page): Promise<void> {
  await window.waitForLoadState("domcontentloaded");
  await choose(app, "new-story-graph");
  await window.fill("#new-story-id", "tale");
  await window.fill("#new-story-title", "Tale");
  await window.click("#new-story-create");
  await window.waitForSelector(START_TEXT);
}

/** Chooses a menu item in the window, the way a click on the menu does. */
async function choose(app: ElectronApplication, command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow, Menu }, id) => {
    const window = BrowserWindow.getAllWindows()[0];
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (window === undefined || item === null || item === undefined) throw new Error(`No menu item ${id}`);
    item.click(undefined, window, window.webContents);
  }, command);
}

/** What the open and save dialogs answer. */
async function dialogs(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showSaveDialog = (() => Promise.resolve({ canceled: false, filePath: chosen })) as typeof dialog.showSaveDialog;
    dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, path);
}

/** What the close prompt answers: 0 Discard, 1 Cancel. */
async function answerClose(app: ElectronApplication, button: number): Promise<void> {
  await app.evaluate(({ dialog }, answer) => {
    dialog.showMessageBoxSync = (() => answer) as unknown as typeof dialog.showMessageBoxSync;
  }, button);
}

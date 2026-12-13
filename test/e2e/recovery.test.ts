// S9.1 to S9.4: a Playwright script edits a saved campaign, kills Studio without letting it close, and
// starts it again with the same user-data folder: Studio offers the unsaved changes back. Each launch
// gets a user-data folder of its own, so no test writes into the author's. Needs a build: `npm test`
// builds first.
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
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

describe("unsaved changes come back after a crash (S9)", () => {
  it("are written within 30 s, offered after a kill, restored dirty, and deleted on save and on discard", async () => {
    const userData = writeFiles({});
    const recovery = join(userData, "recovery");
    const saved = join(writeFiles({}), "tale.campaign.json");

    // A saved campaign, then an edit not saved.
    let app = await launch(userData);
    let window = await app.firstWindow();
    await newStory(app, window);
    await dialogs(app, saved);
    await choose(app, "save");
    await window.waitForFunction(() => !document.title.startsWith("●"));
    expect(copies(recovery)).toEqual([]);
    const edited = Date.now();
    await window.fill(START_TEXT, "Words not saved.");
    await window.waitForFunction(() => document.title.startsWith("●"));

    // S9.1: the copy is written within 30 s of the edit.
    await expect.poll(() => copies(recovery).length, { timeout: 30_000, interval: 250 }).toBe(1);
    expect(Date.now() - edited).toBeLessThan(30_000);
    const copy = JSON.parse(readFileSync(join(recovery, copies(recovery)[0] as string), "utf8")) as { campaignPath: string; document: { strings: Record<string, string> } };
    expect(copy.campaignPath).toBe(saved);
    expect(Object.values(copy.document.strings)).toContain("Words not saved.");

    // Killed: nothing closes, nothing is deleted.
    await kill(app);
    expect(copies(recovery).length).toBe(1);

    // Unsaved work is never replaced: a new story withdraws the offer, and the copy waits for the next start.
    app = await launch(userData);
    window = await app.firstWindow();
    await window.waitForSelector("#recovery:not([hidden])");
    await newStory(app, window);
    await window.waitForSelector("#recovery", { state: "hidden" });
    await answerClose(app, 0);
    await quit(app);
    expect(copies(recovery).length).toBe(1);

    // S9.2: the next start offers it, and restoring opens the campaign with the words and dirty.
    app = await launch(userData);
    const child = app.process();
    try {
      window = await app.firstWindow();
      await window.waitForSelector("#recovery:not([hidden])");
      expect(await window.textContent("#recovery-message")).toBe("Restore unsaved changes to tale.campaign.json?");
      await window.click("#recovery-restore");
      await window.waitForFunction(() => document.title.startsWith("● tale.campaign.json"));
      expect(await window.inputValue(START_TEXT)).toBe("Words not saved.");
      expect(await window.isHidden("#recovery")).toBe(true);

      // S9.3: saving deletes the copy.
      await choose(app, "save");
      await window.waitForFunction(() => !document.title.startsWith("●"));
      expect(readFileSync(saved, "utf8")).toContain("Words not saved.");
      await expect.poll(() => copies(recovery).length, { timeout: 5_000, interval: 100 }).toBe(0);

      // Closing a dirty window asks; Cancel keeps it open and keeps its copy.
      await window.fill(START_TEXT, "Words to discard.");
      await expect.poll(() => copies(recovery).length, { timeout: 30_000, interval: 250 }).toBe(1);
      await answerClose(app, 1);
      await closeWindow(app);
      await window.waitForTimeout(500);
      expect(await asked(app)).toEqual(["Discard unsaved changes to tale.campaign.json?"]);
      expect(await window.title()).toMatch(/^● tale\.campaign\.json/);
      expect(copies(recovery).length).toBe(1);

      // S9.3: Discard closes it and deletes the copy.
      await answerClose(app, 0);
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      await closeWindow(app);
      await exited;
    } finally {
      // Once Studio has quit, Playwright's handle is closed: ask the process it started instead.
      if (child.exitCode === null) await kill(app);
    }
    expect(copies(recovery)).toEqual([]);
    expect(readFileSync(saved, "utf8")).not.toContain("Words to discard.");

    // Nothing is offered on the next start.
    app = await launch(userData);
    try {
      window = await app.firstWindow();
      await window.waitForLoadState("domcontentloaded");
      await window.waitForTimeout(1_000);
      expect(await window.isHidden("#recovery")).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("a copy whose file is gone is restored as a new campaign, with a warning that says why", async () => {
    const userData = writeFiles({});
    const recovery = join(userData, "recovery");
    const saved = join(writeFiles({}), "tale.campaign.json");
    let app = await launch(userData);
    let window = await app.firstWindow();
    await newStory(app, window);
    await dialogs(app, saved);
    await choose(app, "save");
    await window.waitForFunction(() => !document.title.startsWith("●"));
    await window.fill(START_TEXT, "Words not saved.");
    await expect.poll(() => copies(recovery).length, { timeout: 30_000, interval: 250 }).toBe(1);
    await kill(app);
    rmSync(saved);

    app = await launch(userData);
    const child = app.process();
    try {
      window = await app.firstWindow();
      await window.waitForSelector("#recovery:not([hidden])");
      await window.click("#recovery-restore");
      await window.waitForFunction(() => document.title.startsWith("● New campaign"));
      expect(await window.inputValue(START_TEXT)).toBe("Words not saved.");
      expect(await window.textContent('#findings li[data-code="studio-recovery"]')).toContain("the unsaved changes are restored as a new campaign");
      await answerClose(app, 0);
      await quit(app);
    } finally {
      if (child.exitCode === null) await kill(app);
    }
  });

  it("S9.4: a write that fails is a warning, and editing and saving go on", async () => {
    // A file where the recovery folder should be: every write fails.
    const userData = writeFiles({ recovery: "not a folder" });
    const saved = join(writeFiles({}), "tale.campaign.json");
    const app = await launch(userData);
    try {
      const window = await app.firstWindow();
      await newStory(app, window);
      await window.fill(START_TEXT, "Words kept anyway.");
      await window.waitForSelector('#findings li[data-code="studio-recovery"][data-severity="warning"]', { timeout: 30_000 });
      await window.fill(START_TEXT, "Words kept anyway, and more.");
      await dialogs(app, saved);
      await choose(app, "save");
      await window.waitForFunction(() => !document.title.startsWith("●"));
      expect(readFileSync(saved, "utf8")).toContain("Words kept anyway, and more.");
    } finally {
      await app.close();
    }
  });
});

function launch(userData: string): Promise<ElectronApplication> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env["ELECTRON_RUN_AS_NODE"];
  return _electron.launch({ executablePath: electron, args: [root, `--user-data-dir=${userData}`], env, timeout: 60_000 });
}

/** Closes the window, which quits Studio, and waits for the process to end. */
async function quit(app: ElectronApplication): Promise<void> {
  const child = app.process();
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  await closeWindow(app);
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

/** The recovery copies in the folder; none when it does not exist. */
function copies(folder: string): string[] {
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".json")) : [];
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

/** What the close prompt answers: 0 Discard, 1 Cancel. Each prompt's message is kept for `asked`. */
async function answerClose(app: ElectronApplication, button: number): Promise<void> {
  await app.evaluate(({ dialog }, answer) => {
    const kept = globalThis as unknown as { studioAsked?: string[] };
    kept.studioAsked ??= [];
    dialog.showMessageBoxSync = ((_window: unknown, options: { message: string }) => {
      kept.studioAsked?.push(options.message);
      return answer;
    }) as unknown as typeof dialog.showMessageBoxSync;
  }, button);
}

function asked(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as unknown as { studioAsked?: string[] }).studioAsked ?? []);
}

async function closeWindow(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
}

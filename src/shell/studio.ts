import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { startEngineHost, type EngineHost } from "../engine-host/client.js";
import { CHANNELS } from "../bridge/channels.js";
import type { CheckResult, OpenedCampaign, Result, StudioError } from "../shared/contract.js";
import { openCampaign } from "./open.js";

export interface StudioOptions {
  /** Picks the file `openDialog` opens. Tests replace the native dialog with this. */
  readonly chooseFile?: (window: BrowserWindow) => Promise<string | null>;
}

export interface Studio {
  readonly engineHost: EngineHost;
  readonly window: BrowserWindow;
}

/** Starts the engine host, answers the bridge, and opens the first window. */
export async function startStudio(options: StudioOptions = {}): Promise<Studio> {
  await app.whenReady();
  const engineHost = startEngineHost();
  const chooseFile = options.chooseFile ?? chooseWithDialog;

  const open = (windowId: number, path: string): Promise<Result<OpenedCampaign, StudioError>> =>
    openCampaign(path, (document) => engineHost.check(windowId, 0, document));

  ipcMain.handle(CHANNELS.openDialog, async (event): Promise<Result<OpenedCampaign | null, StudioError>> => {
    const window = BrowserWindow.fromWebContents(event.sender);
    let path: string | null = null;
    try {
      path = window ? await chooseFile(window) : null;
    } catch (error) {
      // A dialog that fails chose nothing; the contract has no error for it.
      console.error(error);
    }
    if (path === null) return { ok: true, value: null };
    return open(event.sender.id, path);
  });
  ipcMain.handle(CHANNELS.openPath, (event, path: unknown) => {
    if (typeof path !== "string") return notFound(String(path));
    return open(event.sender.id, path);
  });
  ipcMain.handle(CHANNELS.check, async (event, document: unknown, revision: unknown): Promise<Result<CheckResult, StudioError>> => {
    const result = await engineHost.check(event.sender.id, typeof revision === "number" ? revision : 0, document);
    return { ok: true, value: result };
  });

  app.on("window-all-closed", () => {
    engineHost.dispose();
    app.quit();
  });

  return { engineHost, window: createWindow() };
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1100,
    height: 760,
    title: "SubZeroDev Studio",
    webPreferences: {
      preload: fileURLToPath(new URL("../bridge/preload.cjs", import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.loadFile(fileURLToPath(new URL("../ui/index.html", import.meta.url))).catch((error: unknown) => console.error(error));
  return window;
}

async function chooseWithDialog(window: BrowserWindow): Promise<string | null> {
  const chosen = await dialog.showOpenDialog(window, {
    title: "Open campaign",
    properties: ["openFile"],
    filters: [{ name: "Campaigns", extensions: ["json"] }],
  });
  return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
}

function notFound(path: string): Result<OpenedCampaign, StudioError> {
  return { ok: false, error: { kind: "file", error: { kind: "not-found", path } } };
}

import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu } from "electron";
import { startEngineHost, type EngineHost } from "../engine-host/client.js";
import { CHANNELS, EVENTS } from "../bridge/channels.js";
import { asLayout, writeLayout } from "../files/layout.js";
import { recoveryFiles } from "../files/recovery.js";
import { saveCampaignFile } from "../files/save.js";
import type {
  ActionParams,
  CheckResult,
  OpenedCampaign,
  PlaytestView,
  RecoveryAnswer,
  RecoveryEntry,
  Result,
  ResultReport,
  SavedCampaign,
  StudioError,
} from "../shared/contract.js";
import { discardPrompt, unsavedName } from "./close.js";
import { menuTemplate } from "./menu.js";
import { openCampaign } from "./open.js";
import { asStudioResult, PlaytestGate } from "./playtests.js";
import { WindowRecovery } from "./recovery.js";
import { WindowFiles } from "./saves.js";

export interface StudioOptions {
  /** Picks the file `openDialog` opens. Tests replace the native dialog with this. */
  readonly chooseFile?: (window: BrowserWindow) => Promise<string | null>;
  /** Picks the file `saveAs` writes, suggesting `suggestedName`. Tests replace the native dialog with this. */
  readonly chooseSavePath?: (window: BrowserWindow, suggestedName: string) => Promise<string | null>;
  /** Where recovery copies go; user-data `recovery/` by default. */
  readonly recoveryFolder?: string;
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
  const chooseSavePath = options.chooseSavePath ?? chooseSaveWithDialog;

  const files = new WindowFiles(saveCampaignFile);
  const gate = new PlaytestGate(engineHost, (windowId) => files.pathOf(windowId));
  const recovery = new WindowRecovery(
    recoveryFiles(options.recoveryFolder ?? join(app.getPath("userData"), "recovery")),
    () => `unsaved-${randomBytes(8).toString("hex")}`,
  );

  const open = async (windowId: number, path: string): Promise<Result<OpenedCampaign, StudioError>> => {
    const opened = await openCampaign(path, (document) => gate.check(windowId, 0, document, path));
    if (opened.ok) {
      files.opened(windowId, opened.value.path, opened.value.digest);
      // A playtest belongs to the campaign it started from; another campaign ends it.
      await gate.stop(windowId);
    }
    return opened;
  };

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
  ipcMain.handle(CHANNELS.save, async (event, document: unknown, revision: unknown, overwrite: unknown): Promise<Result<SavedCampaign, StudioError>> => {
    // The window sends the document it holds; `files` writes it as it is, and the engine host checks it separately.
    const saved = await files.save(event.sender.id, document as OpenedCampaign["document"], typeof revision === "number" ? revision : 0, overwrite === true);
    // The file holds the work now; the copies kept in case it did not are not needed.
    if (saved.ok) await recovery.saved(event.sender.id);
    return saved;
  });
  ipcMain.handle(CHANNELS.saveAs, async (event, document: unknown, revision: unknown): Promise<Result<SavedCampaign | null, StudioError>> => {
    const window = BrowserWindow.fromWebContents(event.sender);
    let path: string | null = null;
    try {
      path = window ? await chooseSavePath(window, suggestedFileName(document)) : null;
    } catch (error) {
      // As with opening: a dialog that fails chose nothing, and nothing is written.
      console.error(error);
    }
    const saved = await files.saveAs(event.sender.id, path, document as OpenedCampaign["document"], typeof revision === "number" ? revision : 0);
    if (saved.ok && saved.value !== null) await recovery.saved(event.sender.id);
    return saved;
  });
  ipcMain.handle(CHANNELS.check, async (event, document: unknown, revision: unknown): Promise<Result<CheckResult, StudioError>> => {
    const result = await gate.check(event.sender.id, typeof revision === "number" ? revision : 0, document);
    return { ok: true, value: result };
  });
  ipcMain.handle(CHANNELS.startPlaytest, (event, document: unknown, revision: unknown, seed: unknown): Promise<Result<PlaytestView, StudioError>> =>
    gate.start(
      event.sender.id,
      document as OpenedCampaign["document"],
      typeof revision === "number" ? revision : 0,
      typeof seed === "string" ? seed : undefined,
    ),
  );
  ipcMain.handle(CHANNELS.playtestAct, async (event, actionId: unknown, params: unknown): Promise<Result<PlaytestView, StudioError>> =>
    asStudioResult(await engineHost.playtestAct(event.sender.id, String(actionId), params === undefined || params === null ? undefined : (params as ActionParams))),
  );
  ipcMain.handle(CHANNELS.playtestReport, async (event, report: unknown): Promise<Result<PlaytestView, StudioError>> =>
    asStudioResult(await engineHost.playtestReport(event.sender.id, report as ResultReport)),
  );
  ipcMain.handle(CHANNELS.stopPlaytest, (event) => gate.stop(event.sender.id));
  ipcMain.handle(CHANNELS.writeLayout, (event, layout: unknown): Promise<Result<void, StudioError>> => saveLayout(files.pathOf(event.sender.id), layout));
  ipcMain.handle(CHANNELS.writeRecovery, async (event, document: unknown, campaignPath: unknown): Promise<Result<void, StudioError>> => {
    // The recovery files check the document's shape.
    if (campaignPath !== null && typeof campaignPath !== "string") {
      return { ok: false, error: { kind: "file", error: { kind: "io", path: "", code: "UNSUPPORTED_RECOVERY" } } };
    }
    return recovery.write(event.sender.id, campaignPath, document as OpenedCampaign["document"]);
  });
  ipcMain.handle(CHANNELS.nextRecovery, (event, answer: unknown): Promise<Result<RecoveryEntry | null, StudioError>> =>
    recovery.next(event.sender.id, asRecoveryAnswer(answer)),
  );

  // Copies a closing window deletes are gone before Studio quits, or the next start would offer them.
  let closing: Promise<void> = Promise.resolve();

  app.on("window-all-closed", () => {
    void closing.finally(() => {
      engineHost.dispose();
      app.quit();
    });
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate((command, chosenIn) => {
        const target = chosenIn instanceof BrowserWindow ? chosenIn : BrowserWindow.getFocusedWindow();
        target?.webContents.send(EVENTS.menuCommand, command);
      }, process.platform),
    ),
  );

  const window = createWindow();
  const windowId = window.webContents.id;
  // A dirty window's `beforeunload` holds the close; the author chooses whether its changes go.
  window.webContents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(window, { ...discardPrompt(unsavedName(window.getTitle())), buttons: ["Discard", "Cancel"] });
    if (choice === 0) event.preventDefault();
  });
  window.on("closed", () => {
    files.closed(windowId);
    void gate.closed(windowId);
    // A window closes clean or discarded: either way its recovery copies go.
    closing = recovery.closed(windowId).catch((error: unknown) => console.error(error));
  });
  return { engineHost, window };
}

/** Writes the open campaign's sidecar. A window with no file, or a value that is not a layout, writes nothing. */
async function saveLayout(path: string | null, value: unknown): Promise<Result<void, StudioError>> {
  if (path === null) return { ok: false, error: { kind: "file", error: { kind: "not-found", path: "" } } };
  const layout = asLayout(value);
  if (layout === null) return { ok: false, error: { kind: "file", error: { kind: "io", path, code: "UNSUPPORTED_LAYOUT" } } };
  const written = await writeLayout(path, layout);
  return written.ok ? written : { ok: false, error: { kind: "file", error: written.error } };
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

async function chooseSaveWithDialog(window: BrowserWindow, suggestedName: string): Promise<string | null> {
  const chosen = await dialog.showSaveDialog(window, {
    title: "Save campaign as",
    defaultPath: suggestedName,
    filters: [{ name: "Campaigns", extensions: ["json"] }],
  });
  return chosen.canceled || chosen.filePath === "" ? null : chosen.filePath;
}

/** `<campaign id>.campaign.json`, the name the engine's own campaigns use, or a plain one when the id is not usable. */
export function suggestedFileName(document: unknown): string {
  const campaign = typeof document === "object" && document !== null ? (document as { campaign?: { id?: unknown } }).campaign : undefined;
  const id = typeof campaign?.id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(campaign.id) ? campaign.id : "campaign";
  return `${id}.campaign.json`;
}

function asRecoveryAnswer(value: unknown): RecoveryAnswer | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { key, restore } = value as { key?: unknown; restore?: unknown };
  return typeof key === "string" && typeof restore === "boolean" ? { key, restore } : undefined;
}

function notFound(path: string): Result<OpenedCampaign, StudioError> {
  return { ok: false, error: { kind: "file", error: { kind: "not-found", path } } };
}

import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, webContents, type BaseWindow } from "electron";
import { startEngineHost } from "../engine-host/client.js";
import { startBatchProcess } from "../experiment/client.js";
import { ask, listModels } from "../assistant/index.js";
import { CHANNELS, EVENTS } from "../bridge/channels.js";
import { asLayout, writeLayout } from "../files/layout.js";
import { recoveryFiles } from "../files/recovery.js";
import { writeReport } from "../files/report.js";
import { samePath } from "../files/paths.js";
import { readDigest, saveCampaignFile } from "../files/save.js";
import { settingsFiles } from "../files/settings.js";
import { watchCampaignFile } from "../files/watch.js";
import type {
  BalanceReport,
  ActionParams,
  BatchRequest,
  CheckResult,
  OpenedCampaign,
  PlaytestView,
  RecoveryAnswer,
  RecoveryEntry,
  Result,
  ResultReport,
  SavedCampaign,
  Script,
  StudioError,
} from "../shared/contract.js";
import { Assistants } from "./assistants.js";
import { Batches } from "./batches.js";
import { discardPrompt, unsavedName } from "./close.js";
import { restartingEngineHost, type RestartingEngineHost } from "./engine.js";
import { pathFromArgs } from "./launch.js";
import { menuTemplate } from "./menu.js";
import { openCampaign } from "./open.js";
import { OutsideChanges } from "./outside.js";
import { asStudioResult, PlaytestGate } from "./playtests.js";
import { WindowRecovery } from "./recovery.js";
import { RecentFiles } from "./recent.js";
import { WindowFiles } from "./saves.js";

export interface StudioOptions {
  /** Picks the file `openDialog` opens. Tests replace the native dialog with this. */
  readonly chooseFile?: (window: BrowserWindow) => Promise<string | null>;
  /** Picks the file `saveAs` writes, suggesting `suggestedName`. Tests replace the native dialog with this. */
  readonly chooseSavePath?: (window: BrowserWindow, suggestedName: string) => Promise<string | null>;
  /** Where recovery copies go; user-data `recovery/` by default. */
  readonly recoveryFolder?: string;
  /** The campaign the launch named on its command line, opened once the window has loaded. */
  readonly initialPath?: string | null;
}

export interface Studio {
  readonly engineHost: RestartingEngineHost;
  readonly window: BrowserWindow;
}

/** Starts the engine host, answers the bridge, and opens the first window. */
export async function startStudio(options: StudioOptions = {}): Promise<Studio> {
  await app.whenReady();
  const engineHost = restartingEngineHost((onExit) => startEngineHost(onExit), () => performance.now());
  const chooseFile = options.chooseFile ?? chooseWithDialog;
  const chooseSavePath = options.chooseSavePath ?? chooseSaveWithDialog;

  const files = new WindowFiles(saveCampaignFile);
  const gate = new PlaytestGate(engineHost, (windowId) => files.pathOf(windowId));
  const batches = new Batches(gate, startBatchProcess, (windowId, event) => webContents.fromId(windowId)?.send(EVENTS.batch, event));
  const recovery = new WindowRecovery(
    recoveryFiles(options.recoveryFolder ?? join(app.getPath("userData"), "recovery")),
    () => `unsaved-${randomBytes(8).toString("hex")}`,
  );

  const outside = new OutsideChanges({
    watch: (path, onChange) => watchCampaignFile(path, onChange),
    readDigest,
    files: { digestOf: (windowId) => files.digestOf(windowId), settled: (windowId) => files.settled(windowId) },
    notify: (windowId) => webContents.fromId(windowId)?.send(EVENTS.externalChange, true),
  });

  /** The window a menu item acts on: the one it was chosen in, else the focused one. */
  const targetOf = (chosenIn: BaseWindow | undefined): BrowserWindow | null => (chosenIn instanceof BrowserWindow ? chosenIn : BrowserWindow.getFocusedWindow());
  const showMenu = (recentPaths: readonly string[]): void => {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        menuTemplate((command, chosenIn) => targetOf(chosenIn)?.webContents.send(EVENTS.menuCommand, command), process.platform, {
          paths: recentPaths,
          // The window opens it, as it opens any path, so an open waits for its save in progress.
          open: (path, chosenIn) => targetOf(chosenIn)?.webContents.send(EVENTS.openPath, path),
        }),
      ),
    );
  };
  const settings = settingsFiles(join(app.getPath("userData"), "settings.json"));
  const recent = new RecentFiles(settings, showMenu);
  const assistants = new Assistants(settings, { listModels, ask: (chosen, request, signal) => ask(chosen, request, signal) });
  showMenu([]);
  void recent.load();

  /**
   * Opens `path` in the window. The file the window already has is not opened again (invariant 14):
   * the window is focused and told it is `already-open`, unless it asked to reload it from disk.
   */
  const open = async (windowId: number, path: string, reload = false): Promise<Result<OpenedCampaign, StudioError>> => {
    const held = files.pathOf(windowId);
    if (!reload && held !== null && samePath(held, path)) {
      const contents = webContents.fromId(windowId);
      const window = contents === undefined ? null : BrowserWindow.fromWebContents(contents);
      if (window?.isMinimized()) window.restore();
      window?.focus();
      return { ok: false, error: { kind: "already-open", path: held } };
    }
    const opened = await openCampaign(path, (document) => gate.check(windowId, 0, document, path));
    if (opened.ok) {
      files.opened(windowId, opened.value.path, opened.value.digest);
      outside.follow(windowId, opened.value.path);
      void recent.add(opened.value.path);
      // A playtest belongs to the campaign it started from; another campaign ends it.
      await gate.stop(windowId);
      batches.stop(windowId);
      assistants.stop(windowId);
      return opened;
    }
    // A recent file that is gone leaves the list.
    if (opened.error.kind === "file" && opened.error.error.kind === "not-found") void recent.remove(path);
    // A stopped host checks nothing, so the campaign was not refused: the checks were not run.
    if (opened.error.kind === "not-a-campaign" && !engineHost.running) return { ok: false, error: { kind: "playtest", error: { kind: "host-unavailable" } } };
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
    if (saved.ok && saved.value !== null) {
      outside.follow(event.sender.id, saved.value.path);
      void recent.add(saved.value.path);
      await recovery.saved(event.sender.id);
    }
    return saved;
  });
  ipcMain.handle(CHANNELS.reloadFromDisk, async (event): Promise<Result<OpenedCampaign, StudioError>> => {
    const path = files.pathOf(event.sender.id);
    if (path === null) return notFound("");
    const opened = await open(event.sender.id, path, true);
    // The window holds the file as it is on disk now; its unsaved changes are gone, and so are their copies.
    if (opened.ok) await recovery.saved(event.sender.id);
    return opened;
  });
  ipcMain.handle(CHANNELS.check, async (event, document: unknown, revision: unknown): Promise<Result<CheckResult, StudioError>> => {
    const result = await gate.check(event.sender.id, typeof revision === "number" ? revision : 0, document);
    // A host that died twice in a minute answers every check as lost; the window says checks are not running instead.
    if (!engineHost.running) return { ok: false, error: { kind: "playtest", error: { kind: "host-unavailable" } } };
    return { ok: true, value: result };
  });
  ipcMain.handle(CHANNELS.restartChecks, () => engineHost.restart());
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
  ipcMain.handle(CHANNELS.playtestScript, async (event): Promise<Result<Script, StudioError>> => {
    const script = await engineHost.playtestScript(event.sender.id);
    return script.ok ? script : { ok: false, error: { kind: "playtest", error: script.error } };
  });
  ipcMain.handle(CHANNELS.stopPlaytest, (event) => gate.stop(event.sender.id));
  ipcMain.handle(CHANNELS.startBatch, (event, request: unknown) => batches.start(event.sender.id, request as BatchRequest));
  ipcMain.handle(CHANNELS.cancelBatch, (event, batchId: unknown) => batches.cancel(event.sender.id, batchId as string));
  ipcMain.handle(CHANNELS.exportReport, async (event, sent: unknown): Promise<Result<{ path: string } | null, StudioError>> => {
    const report = sent as BalanceReport;
    const played = batches.reportable(event.sender.id, report.request.batchId);
    if (!played.ok) return played;
    const window = BrowserWindow.fromWebContents(event.sender);
    const suggested = suggestedFileName(report.request.base).replace(/(\.campaign)?\.json$/, ".balance.json");
    let path: string | null;
    try {
      path = window ? await chooseReportWithDialog(window, suggested) : null;
    } catch (error) {
      return { ok: false, error: { kind: "file", error: { kind: "io", path: suggested, code: error instanceof Error ? error.message : String(error) } } };
    }
    if (path === null) return { ok: true, value: null };
    // A report never replaces a campaign a window has open (S24.5).
    if (BrowserWindow.getAllWindows().some((open) => samePath(files.pathOf(open.webContents.id), path))) {
      return { ok: false, error: { kind: "file", error: { kind: "io", path, code: "OPEN_CAMPAIGN" } } };
    }
    // The window's request names no included campaigns; the report holds the ones the batch played with.
    const written = await writeReport(path, { ...report, request: { ...report.request, included: played.value } });
    return written.ok ? { ok: true, value: { path } } : { ok: false, error: { kind: "file", error: written.error } };
  });
  ipcMain.handle(CHANNELS.assistantSettings, () => assistants.settings());
  ipcMain.handle(CHANNELS.saveAssistantSettings, (_event, settings: unknown) => assistants.save(settings));
  ipcMain.handle(CHANNELS.assistantModels, (event, address: unknown) => assistants.models(event.sender.id, address));
  ipcMain.handle(CHANNELS.askAssistant, (event, request: unknown) => assistants.ask(event.sender.id, request));
  ipcMain.handle(CHANNELS.cancelAssistant, (event) => assistants.cancel(event.sender.id));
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

  const window = createWindow();
  const windowId = window.webContents.id;
  // A second launch hands its campaign to this one and exits (`index.ts` holds the lock).
  app.on("second-instance", (_event, argv, workingDirectory) => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
    const path = pathFromArgs(argv, workingDirectory);
    if (path !== null) window.webContents.send(EVENTS.openPath, path);
  });
  const initialPath = options.initialPath ?? null;
  if (initialPath !== null) window.webContents.once("did-finish-load", () => window.webContents.send(EVENTS.openPath, initialPath));
  // A dirty window's `beforeunload` holds the close; the author chooses whether its changes go.
  window.webContents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(window, { ...discardPrompt(unsavedName(window.getTitle())), buttons: ["Discard", "Cancel"] });
    if (choice === 0) event.preventDefault();
  });
  window.on("closed", () => {
    files.closed(windowId);
    outside.closed(windowId);
    void gate.closed(windowId);
    batches.stop(windowId);
    assistants.stop(windowId);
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
  // The tests drive windows nobody should see: they take no focus, and keep running unthrottled.
  const hidden = !app.isPackaged && process.env["STUDIO_HIDDEN_WINDOWS"] === "1";
  const window = new BrowserWindow({
    show: !hidden,
    width: 1100,
    height: 760,
    title: "SubZeroDev Studio",
    webPreferences: {
      preload: fileURLToPath(new URL("../bridge/preload.cjs", import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !hidden,
      offscreen: hidden,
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

async function chooseReportWithDialog(window: BrowserWindow, suggestedName: string): Promise<string | null> {
  const chosen = await dialog.showSaveDialog(window, {
    title: "Export balance report",
    defaultPath: suggestedName,
    filters: [{ name: "Balance reports", extensions: ["json"] }],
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

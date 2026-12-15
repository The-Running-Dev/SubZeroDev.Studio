// The window side of `bridge`. A sandboxed preload loads no module but `electron`, so the channel
// names from `channels.ts` are repeated here; `test/bridge.test.ts` checks the two agree.
import electron = require("electron");
import type { BatchEvent, MenuCommand, StudioApi } from "../shared/contract.js";

const { contextBridge, ipcRenderer } = electron;

const studio: StudioApi = {
  openDialog: () => ipcRenderer.invoke("studio:open-dialog"),
  openPath: (path) => ipcRenderer.invoke("studio:open-path", path),
  save: (document, revision, overwrite) => ipcRenderer.invoke("studio:save", document, revision, overwrite),
  saveAs: (document, revision) => ipcRenderer.invoke("studio:save-as", document, revision),
  check: (document, revision) => ipcRenderer.invoke("studio:check", document, revision),
  startPlaytest: (document, revision, seed) => ipcRenderer.invoke("studio:start-playtest", document, revision, seed),
  playtestAct: (actionId, params) => ipcRenderer.invoke("studio:playtest-act", actionId, params),
  playtestReport: (report) => ipcRenderer.invoke("studio:playtest-report", report),
  stopPlaytest: () => ipcRenderer.invoke("studio:stop-playtest"),
  playtestScript: () => ipcRenderer.invoke("studio:playtest-script"),
  writeLayout: (layout) => ipcRenderer.invoke("studio:write-layout", layout),
  writeRecovery: (document, campaignPath) => ipcRenderer.invoke("studio:write-recovery", document, campaignPath),
  nextRecovery: (answer) => ipcRenderer.invoke("studio:next-recovery", answer),
  reloadFromDisk: () => ipcRenderer.invoke("studio:reload-from-disk"),
  restartChecks: () => ipcRenderer.invoke("studio:restart-checks"),
  startBatch: (request) => ipcRenderer.invoke("studio:start-batch", request),
  cancelBatch: (batchId) => ipcRenderer.invoke("studio:cancel-batch", batchId),
  exportReport: (report) => ipcRenderer.invoke("studio:export-report", report),
  assistantSettings: () => ipcRenderer.invoke("studio:assistant-settings"),
  saveAssistantSettings: (settings) => ipcRenderer.invoke("studio:save-assistant-settings", settings),
  assistantModels: (address) => ipcRenderer.invoke("studio:assistant-models", address),
  askAssistant: (request) => ipcRenderer.invoke("studio:ask-assistant", request),
  cancelAssistant: () => ipcRenderer.invoke("studio:cancel-assistant"),
  // Each listener gets the message only, never the IPC event, which would hand the window `sender`.
  onMenuCommand: (listener) => {
    const forward = (_event: unknown, command: MenuCommand) => listener(command);
    ipcRenderer.on("studio:menu-command", forward);
    return () => {
      ipcRenderer.removeListener("studio:menu-command", forward);
    };
  },
  onBatchEvent: (listener) => {
    const forward = (_event: unknown, batchEvent: BatchEvent) => listener(batchEvent);
    ipcRenderer.on("studio:batch-event", forward);
    return () => {
      ipcRenderer.removeListener("studio:batch-event", forward);
    };
  },
  onExternalChange: (listener) => {
    const forward = () => listener(true);
    ipcRenderer.on("studio:external-change", forward);
    return () => {
      ipcRenderer.removeListener("studio:external-change", forward);
    };
  },
  onOpenPath: (listener) => {
    const forward = (_event: unknown, path: unknown) => {
      if (typeof path === "string") listener(path);
    };
    ipcRenderer.on("studio:open-path-event", forward);
    return () => {
      ipcRenderer.removeListener("studio:open-path-event", forward);
    };
  },
};

contextBridge.exposeInMainWorld("studio", studio);

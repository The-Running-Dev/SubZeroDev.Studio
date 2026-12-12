// The window side of `bridge`. A sandboxed preload loads no module but `electron`, so the channel
// names from `channels.ts` are repeated here; `test/bridge.test.ts` checks the two agree.
import electron = require("electron");
import type { StudioApi } from "../shared/contract.js";

const { contextBridge, ipcRenderer } = electron;

const studio: StudioApi = {
  openDialog: () => ipcRenderer.invoke("studio:open-dialog"),
  openPath: (path) => ipcRenderer.invoke("studio:open-path", path),
  check: (document, revision) => ipcRenderer.invoke("studio:check", document, revision),
};

contextBridge.exposeInMainWorld("studio", studio);

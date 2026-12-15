// The IPC channel names `bridge` uses. The main process imports these; the sandboxed preload cannot
// import anything but `electron`, so it repeats them and `test/bridge.test.ts` checks they agree.

/** Calls a window makes and the main process answers (`ipcRenderer.invoke`). */
export const CHANNELS = {
  openDialog: "studio:open-dialog",
  openPath: "studio:open-path",
  save: "studio:save",
  saveAs: "studio:save-as",
  check: "studio:check",
  startPlaytest: "studio:start-playtest",
  playtestAct: "studio:playtest-act",
  playtestReport: "studio:playtest-report",
  stopPlaytest: "studio:stop-playtest",
  playtestScript: "studio:playtest-script",
  writeLayout: "studio:write-layout",
  writeRecovery: "studio:write-recovery",
  nextRecovery: "studio:next-recovery",
  reloadFromDisk: "studio:reload-from-disk",
  restartChecks: "studio:restart-checks",
  startBatch: "studio:start-batch",
  cancelBatch: "studio:cancel-batch",
  exportReport: "studio:export-report",
  assistantSettings: "studio:assistant-settings",
  saveAssistantSettings: "studio:save-assistant-settings",
  assistantModels: "studio:assistant-models",
  askAssistant: "studio:ask-assistant",
  cancelAssistant: "studio:cancel-assistant",
} as const;

/** Messages the main process sends a window (`webContents.send`). */
export const EVENTS = {
  menuCommand: "studio:menu-command",
  externalChange: "studio:external-change",
  openPath: "studio:open-path-event",
  batch: "studio:batch-event",
} as const;

/** IPC channel names. `preload.cts` repeats them, since a sandboxed preload can load no module but `electron`. */
export const CHANNELS = {
  openDialog: "studio:open-dialog",
  openPath: "studio:open-path",
  check: "studio:check",
} as const;

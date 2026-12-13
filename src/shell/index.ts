import { app, dialog, net, shell } from "electron";
import electronUpdater from "electron-updater";
import { pathFromArgs } from "./launch.js";
import { startStudio } from "./studio.js";
import { checkForUpdates, FEED_VARIABLE, updateNotice } from "./updates.js";

// One Studio per user: a second launch hands its campaign to the first (its `second-instance`) and exits.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Not awaited: Electron emits `ready` only once an ESM entry has finished evaluating, so a
  // top-level await on startup would wait for itself.
  startStudio({ initialPath: pathFromArgs(process.argv, process.cwd()) })
    .then(() =>
      checkForUpdates({
        platform: process.platform,
        version: app.getVersion(),
        packaged: app.isPackaged,
        feed: process.env[FEED_VARIABLE] || undefined,
        // Read only on Windows and Linux: on macOS it would be Squirrel's, which needs a signed app.
        updater: () => electronUpdater.autoUpdater,
        fetchText: async (url) => {
          const response = await net.fetch(url);
          if (!response.ok) throw new Error(`${url} answered ${response.status} ${response.statusText}`);
          return response.text();
        },
        notify: async (version, page) => {
          const notice = updateNotice(version);
          const { response } = await dialog.showMessageBox({ ...notice, buttons: [...notice.buttons] });
          if (response === 0) await shell.openExternal(page);
        },
        log: console,
      }),
    )
    .catch((error: unknown) => {
      console.error(error);
      app.exit(1);
    });
}

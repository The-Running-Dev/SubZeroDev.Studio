import { app } from "electron";
import { pathFromArgs } from "./launch.js";
import { startStudio } from "./studio.js";

// One Studio per user: a second launch hands its campaign to the first (its `second-instance`) and exits.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Not awaited: Electron emits `ready` only once an ESM entry has finished evaluating, so a
  // top-level await on startup would wait for itself.
  startStudio({ initialPath: pathFromArgs(process.argv, process.cwd()) }).catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });
}

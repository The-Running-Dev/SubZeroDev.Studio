import { app } from "electron";
import { startStudio } from "./studio.js";

// Not awaited: Electron emits `ready` only once an ESM entry has finished evaluating, so a
// top-level await on startup would wait for itself.
startStudio().catch((error: unknown) => {
  console.error(error);
  app.exit(1);
});

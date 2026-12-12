// Run by Electron itself, not by Vitest: `electron test/e2e/probe.mjs`. It starts the real shell
// against the built `dist/`, drives the window the way a person would, and prints one JSON line
// beginning `PROBE:` for `window.test.ts` to assert on. The native file dialog is replaced by a
// queue of paths from STUDIO_PROBE_FILES.
import { app } from "electron";
import { startStudio } from "../../dist/shell/studio.js";

const files = JSON.parse(process.env.STUDIO_PROBE_FILES ?? "{}");
const chosen = [files.format1, files.hollowMoon, files.editable];

// Not awaited at the top level: Electron emits `ready` only once an ESM entry has finished evaluating.
void probe();

async function probe() {
try {
  const { window } = await startStudio({ chooseFile: async () => chosen.shift() ?? null });
  const page = (code) => window.webContents.executeJavaScript(code, true);
  if (window.webContents.isLoading()) await new Promise((resolve) => window.webContents.once("did-finish-load", resolve));

  const preferences = window.webContents.getLastWebPreferences();
  const report = {
    contextIsolation: preferences.contextIsolation,
    nodeIntegration: preferences.nodeIntegration,
    typeofRequire: await page("typeof require"),
    typeofProcess: await page("typeof process"),
    typeofStudio: await page("typeof window.studio"),
  };

  // S1.3: a format-1 file, opened through the Open button.
  await page(`document.getElementById("open").click()`);
  await waitFor(page, `document.getElementById("status").dataset.state !== "checking"`);
  report.format1 = await readWindow(page);

  // S1.1 and S1.2: Hollow Moon, opened through the Open button, and while it is being checked a
  // call the main process answers by itself.
  await page(`document.getElementById("open").click()`);
  await waitFor(page, `document.getElementById("status").dataset.state === "checking"`);
  // The window says "checking" before the main process has done anything. Three seconds in, the
  // reachability search (about twenty seconds) is under way; were it running in the main process,
  // the call below would wait for it.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  report.whileChecking = await page(`(async () => {
    const started = performance.now();
    const result = await window.studio.openPath(${JSON.stringify(files.missing)});
    const milliseconds = performance.now() - started;
    return { milliseconds, result, stateAfter: document.getElementById("status").dataset.state };
  })()`);
  report.utilityProcesses = app
    .getAppMetrics()
    .filter((metric) => metric.type === "Utility")
    .map((metric) => metric.serviceName ?? metric.name ?? "");
  await waitFor(page, `document.getElementById("status").dataset.state !== "checking"`, 180_000);
  report.hollowMoon = await readWindow(page);

  // S3: a copy of Hollow Moon, opened, edited the way a person types, saved and undone from the menu.
  await page(`document.getElementById("open").click()`);
  await waitFor(page, `document.querySelector('[data-at="/campaign/content/nodes/town/textKey"]') !== null && document.title.includes("editable")`);
  const town = `document.querySelector('[data-at="/campaign/content/nodes/town/textKey"]')`;
  report.edit = { titleOpened: await page("document.title") };
  // Typed, not committed by leaving the field: Save comes from the menu while the field has focus.
  await page(`(() => { const field = ${town}; field.focus(); field.value = "The town, edited."; field.dispatchEvent(new Event("input")); })()`);
  report.edit.titleEdited = await page("document.title");
  window.webContents.send("studio:menu-command", "save");
  await waitFor(page, `!document.title.startsWith("●")`);
  report.edit.titleSaved = await page("document.title");
  window.webContents.send("studio:menu-command", "undo");
  await waitFor(page, `${town}.value !== "The town, edited."`);
  report.edit.textUndone = await page(`${town}.value`);
  report.edit.titleUndone = await page("document.title");

  console.log(`PROBE:${JSON.stringify(report)}`);
  app.exit(0);
} catch (error) {
  console.error(`PROBE_ERROR:${error instanceof Error ? error.stack : String(error)}`);
  app.exit(1);
}
}

function readWindow(page) {
  return page(`({
    state: document.getElementById("status").dataset.state,
    status: document.getElementById("status").textContent,
    findings: [...document.querySelectorAll("#findings li")].map((item) => ({
      stage: item.dataset.stage,
      severity: item.dataset.severity,
      code: item.dataset.code ?? null,
      message: item.querySelector(".message").textContent,
    })),
  })`);
}

async function waitFor(page, condition, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  while (!(await page(condition))) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${condition}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// The packaged-app check behind S2.2: launch an installed or mounted Studio, open Hollow Moon
// through the Open button, and require the findings list to show no `error` finding. The native
// file dialog is the one thing replaced; everything else is the packaged application. Then S17.9: a
// batch of one seed on a simulation, through the balancing view, must finish.
//
//   node scripts/smoke-packaged.ts --executable <path to the app's executable> [--campaign <path>]
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { _electron as electron } from "playwright-core";
import { simulationFixture } from "../test/fixtures.ts";

const { values } = parseArgs({
  options: {
    executable: { type: "string" },
    campaign: { type: "string" },
  },
});
if (values.executable === undefined) {
  console.error("Usage: node scripts/smoke-packaged.ts --executable <path> [--campaign <path>]");
  process.exit(2);
}
const campaign =
  values.campaign ?? createRequire(import.meta.url).resolve("@the-running-dev/game-engine/campaigns/hollow-moon.campaign.json");

// An AppImage mounts itself through FUSE, which CI runners lack; extracting and running is the
// AppImage runtime's own fallback. Other platforms ignore the variable.
const env: Record<string, string> = { ...(process.env as Record<string, string>), APPIMAGE_EXTRACT_AND_RUN: "1" };
delete env["ELECTRON_RUN_AS_NODE"];

const app = await electron.launch({ executablePath: values.executable, env, timeout: 120_000 });
let failed = true;
try {
  // A wrong path to a development Electron would otherwise pass for the package.
  if (!(await app.evaluate(({ app: electronApp }) => electronApp.isPackaged))) {
    throw new Error(`${values.executable} is not a packaged Studio.`);
  }
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
  }, campaign);
  const window = await app.firstWindow();
  await window.click("#open");
  await window.waitForFunction(
    () => {
      const state = document.getElementById("status")?.dataset["state"];
      return state === "opened" || state === "rejected";
    },
    undefined,
    { timeout: 300_000 },
  );
  const report = await window.evaluate(() => ({
    state: document.getElementById("status")?.dataset["state"] ?? null,
    status: document.getElementById("status")?.textContent ?? null,
    errors: document.querySelectorAll('#findings li[data-severity="error"]').length,
    findings: document.querySelectorAll("#findings li").length,
  }));
  console.log(JSON.stringify({ executable: values.executable, campaign, ...report }));
  failed = report.state !== "opened" || report.errors !== 0;
  if (failed) console.error(`Expected the campaign to open with 0 error findings; the window shows ${report.state} with ${report.errors}.`);

  if (!failed) {
    const folder = mkdtempSync(join(tmpdir(), "studio-smoke-"));
    try {
      const simulation = join(folder, "simulation.campaign.json");
      writeFileSync(simulation, JSON.stringify(simulationFixture(), null, 2));
      await app.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
      }, simulation);
      await window.click("#open");
      await window.click("#balance-panel summary", { timeout: 300_000 });
      await window.fill("#balance-seeds", "1");
      await window.click("#balance-start", { timeout: 300_000 });
      await window.waitForFunction(() => ["finished", "failed"].includes(document.getElementById("balance-status")?.dataset["state"] ?? ""), undefined, { timeout: 300_000 });
      const batch = await window.evaluate(() => ({
        state: document.getElementById("balance-status")?.dataset["state"] ?? null,
        status: document.getElementById("balance-status")?.textContent ?? null,
        runs: document.querySelectorAll("#balance-runs tr").length - 1,
      }));
      console.log(JSON.stringify({ campaign: "simulation", ...batch }));
      failed = batch.state !== "finished" || batch.runs !== 1;
      if (failed) console.error(`Expected a one-seed batch to finish with one run; it shows ${batch.state} with ${batch.runs}.`);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
} finally {
  await app.close();
}
process.exit(failed ? 1 : 0);

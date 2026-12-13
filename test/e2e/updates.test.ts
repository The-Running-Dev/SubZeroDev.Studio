// S13.4 through the shell's own wiring: the built application, started under Electron with a test
// update feed that drops every connection, logs the failed check, shows the author nothing, and opens a
// campaign as usual. The feed holds each request until the test reads Studio's output, since
// Playwright starts reading it first and drops what comes before. Needs a build: `npm test` builds
// first. The packaged builds are checked by `scripts/smoke-update.ts` in the release workflow.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { _electron } from "playwright-core";
import { simulationFixture } from "../fixtures.ts";
import { writeFiles } from "../support.ts";

const electron = createRequire(import.meta.url)("electron") as string;
// No trailing separator: on Windows one would escape the quote that ends the argument.
const root = dirname(fileURLToPath(new URL("../../package.json", import.meta.url)));

describe("an update feed that cannot be reached (S13.4)", () => {
  it("is logged, shows nothing, and leaves Studio working", { timeout: 120_000 }, async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const requested: string[] = [];
    const feed = createServer((request) => {
      requested.push(request.url ?? "");
      void released.then(() => request.socket.destroy());
    });
    await new Promise<void>((resolve) => feed.listen(0, "127.0.0.1", resolve));
    const address = feed.address();
    if (address === null || typeof address === "string") throw new Error("The feed has no port.");

    const env: Record<string, string> = { ...(process.env as Record<string, string>), STUDIO_UPDATE_FEED: `http://127.0.0.1:${address.port}/` };
    delete env["ELECTRON_RUN_AS_NODE"];
    const app = await _electron.launch({ executablePath: electron, args: [root, `--user-data-dir=${writeFiles({})}`], env, timeout: 60_000 });
    const output: string[] = [];
    for (const stream of [app.process().stdout, app.process().stderr]) stream?.on("data", (chunk: Buffer) => output.push(...chunk.toString("utf8").split(/\r?\n/)));
    try {
      const folder = writeFiles({ "sim.campaign.json": JSON.stringify(simulationFixture(), null, 2) });
      await app.evaluate(({ dialog, shell }, path) => {
        const seen = ((globalThis as Record<string, unknown>)["__shown"] = [] as string[]);
        dialog.showMessageBox = ((...args: unknown[]) => {
          seen.push(JSON.stringify(args.at(-1)));
          return Promise.resolve({ response: 1, checkboxChecked: false });
        }) as typeof dialog.showMessageBox;
        dialog.showMessageBoxSync = ((...args: unknown[]) => {
          seen.push(JSON.stringify(args.at(-1)));
          return 1;
        }) as typeof dialog.showMessageBoxSync;
        dialog.showErrorBox = (title: string) => void seen.push(title);
        shell.openExternal = (url: string) => {
          seen.push(url);
          return Promise.resolve();
        };
        dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
      }, join(folder, "sim.campaign.json"));
      release();

      const deadline = Date.now() + 60_000;
      while (!output.some((line) => line.includes("Studio update: the check failed:")) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200));
      expect(output.filter((line) => line.includes("Studio update: the check failed:")), output.join("\n")).toHaveLength(1);
      expect(requested.length).toBeGreaterThan(0);

      const window = await app.firstWindow();
      await window.click("#open");
      await window.waitForFunction(() => document.getElementById("status")?.dataset["state"] === "opened", undefined, { timeout: 60_000 });
      expect(await app.evaluate(() => (globalThis as Record<string, unknown>)["__shown"])).toEqual([]);
    } finally {
      await app.close();
      feed.close();
    }
  });
});

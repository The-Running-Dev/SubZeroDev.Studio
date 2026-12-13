// The packaged-update checks behind S13.2 to S13.4. It serves a test release feed over HTTP, points an
// installed or mounted Studio at it through `STUDIO_UPDATE_FEED`, opens Hollow Moon, and then:
//
//   --expect install  (Windows, Linux) `--feed` holds a package of `--version`, higher than the app's,
//                     and its `latest.yml` or `latest-linux.yml`. Studio must download it with the
//                     campaign window still open, and install it once it quits: the installed app then
//                     reports `--version`. `--installed` is the executable to check afterwards when
//                     the update gives it a new path (an AppImage takes the new package's name).
//   --expect notice   (macOS) the feed is one `latest.yml` naming `--version`. Studio must show the
//                     notice, open that release's page, and request nothing but `latest.yml`.
//   --expect failure  (any) the feed drops every connection, as one that cannot be reached would.
//                     Studio must log the failure, show nothing, and open the campaign with no error
//                     finding.
//
//   node scripts/smoke-update.ts --executable <path> --expect <mode> [--version <v>] [--feed <folder>] [--installed <path>]
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, normalize, sep } from "node:path";
import { parseArgs } from "node:util";
import { _electron as electron, type ElectronApplication } from "playwright-core";

const { values } = parseArgs({
  options: {
    executable: { type: "string" },
    expect: { type: "string" },
    version: { type: "string" },
    feed: { type: "string" },
    installed: { type: "string" },
  },
});
const mode = values.expect;
if (values.executable === undefined || (mode !== "install" && mode !== "notice" && mode !== "failure") || (mode !== "failure" && values.version === undefined)) {
  console.error("Usage: node scripts/smoke-update.ts --executable <path> --expect install|notice|failure [--version <v>] [--feed <folder>] [--installed <path>]");
  process.exit(2);
}
const executable = values.executable;
const version = values.version ?? "";
const campaign = createRequire(import.meta.url).resolve("@the-running-dev/game-engine/campaigns/hollow-moon.campaign.json");
const RELEASE_PAGE = `https://github.com/The-Running-Dev/SubZeroDev.Studio/releases/tag/v${version}`;

function fail(message: string): never {
  throw new Error(message);
}

async function waitFor<T>(what: string, seconds: number, probe: () => T | undefined | Promise<T | undefined>): Promise<T> {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const found = await probe();
    if (found !== undefined) return found;
    if (Date.now() > until) fail(`Timed out after ${seconds} s waiting for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/**
 * Serves `folder`, recording each path asked for. A request `hold` picks waits until `release()`, so
 * nothing Studio logs about it comes before the script is reading Studio's output: Playwright starts
 * reading it first, and drops what arrives before anyone else listens. With `drop`, every request is
 * answered by closing its connection, as a feed that cannot be reached would.
 */
function serve(folder: string, hold: (path: string) => boolean, drop = false): Promise<{ server: Server; url: string; requested: string[]; release: () => void }> {
  const requested: string[] = [];
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://feed").pathname).replace(/^\/+/, "");
    requested.push(path);
    const file = normalize(join(folder, path));
    const send = (): void => {
      if (drop) {
        request.socket.destroy();
        return;
      }
      if (!file.startsWith(normalize(folder) + sep) || !existsSync(file) || !statSync(file).isFile()) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { "content-length": statSync(file).size });
      createReadStream(file).pipe(response);
    };
    if (hold(path)) void released.then(send);
    else send();
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") fail("The feed has no port.");
      resolve({ server, url: `http://127.0.0.1:${address.port}/`, requested, release });
    }),
  );
}

async function launch(path: string, feed: string): Promise<{ app: ElectronApplication; output: string[] }> {
  // An AppImage mounts itself through FUSE, which CI runners lack; extracting and running is the
  // AppImage runtime's own fallback. Other platforms ignore the variable.
  const env: Record<string, string> = { ...(process.env as Record<string, string>), APPIMAGE_EXTRACT_AND_RUN: "1", STUDIO_UPDATE_FEED: feed };
  delete env["ELECTRON_RUN_AS_NODE"];
  const app = await electron.launch({ executablePath: path, env, timeout: 120_000 });
  const output: string[] = [];
  const child = app.process();
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", (chunk: Buffer) => output.push(...chunk.toString("utf8").split(/\r?\n/)));
  if (!(await app.evaluate(({ app: electronApp }) => electronApp.isPackaged))) fail(`${path} is not a packaged Studio.`);
  return { app, output };
}

/** Records every message box and external link instead of showing or opening them. */
async function recordNotices(app: ElectronApplication, response: number): Promise<void> {
  await app.evaluate(({ dialog, shell }, answer) => {
    const seen = ((globalThis as Record<string, unknown>)["__notices"] = { boxes: [] as unknown[], links: [] as string[] });
    dialog.showMessageBox = ((...args: unknown[]) => {
      seen.boxes.push(args.at(-1));
      return Promise.resolve({ response: answer, checkboxChecked: false });
    }) as typeof dialog.showMessageBox;
    shell.openExternal = ((url: string) => {
      seen.links.push(url);
      return Promise.resolve();
    }) as typeof shell.openExternal;
  }, response);
}

function notices(app: ElectronApplication): Promise<{ boxes: { message?: string }[]; links: string[] }> {
  return app.evaluate(() => (globalThis as Record<string, unknown>)["__notices"] as { boxes: { message?: string }[]; links: string[] });
}

async function openCampaign(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
  }, campaign);
  const window = await app.firstWindow();
  await window.click("#open");
  await window.waitForFunction(() => ["opened", "rejected"].includes(document.getElementById("status")?.dataset["state"] ?? ""), undefined, { timeout: 300_000 });
  const report = await window.evaluate(() => ({
    state: document.getElementById("status")?.dataset["state"] ?? null,
    errors: document.querySelectorAll('#findings li[data-severity="error"]').length,
  }));
  if (report.state !== "opened" || report.errors !== 0) fail(`Expected Hollow Moon to open with 0 error findings; the window shows ${report.state} with ${report.errors}.`);
}

/** The window is still there and still holds the campaign. */
async function stillOpen(app: ElectronApplication): Promise<void> {
  const windows = app.windows();
  if (windows.length !== 1 || windows[0]?.isClosed() !== false) fail(`Expected the campaign window to stay open; there are ${windows.length} windows.`);
  const state = await windows[0].evaluate(() => document.getElementById("status")?.dataset["state"] ?? null);
  if (state !== "opened") fail(`Expected the campaign window to still show the campaign; it shows ${state}.`);
}

async function versionOf(path: string): Promise<string> {
  const { app } = await launch(path, "http://127.0.0.1:9/");
  try {
    return await app.evaluate(({ app: electronApp }) => electronApp.getVersion());
  } finally {
    await app.close();
  }
}

function logged(output: readonly string[], text: string): string | undefined {
  return output.find((line) => line.includes(`Studio update: ${text}`));
}

if (mode === "install") {
  const folder = values.feed ?? fail("--expect install needs --feed.");
  const feed = await serve(folder, () => true);
  const { app, output } = await launch(executable, feed.url);
  try {
    feed.release();
    await openCampaign(app);
    const line = await waitFor(`Studio to download ${version}`, 300, () => logged(output, `downloaded ${version}`) ?? (logged(output, "the ") !== undefined ? fail(output.join("\n")) : undefined));
    console.log(line.trim());
    // S13.2: the download closes nothing.
    await stillOpen(app);
  } catch (error) {
    console.error(output.join("\n"));
    await app.close().catch(() => undefined);
    throw error;
  }
  // Studio quits as the author would; the update installs as it does. On Linux the quit runs the new
  // AppImage and waits for it, so a Studio that never quits fails here rather than at the job's limit.
  const quit = app.close();
  await Promise.race([quit, new Promise((_, reject) => setTimeout(() => reject(new Error("Studio did not quit within 180 s.")), 180_000).unref())]).catch((error: unknown) => {
    console.error(output.join("\n"));
    app.process().kill();
    throw error;
  });
  feed.server.close();
  const installed = values.installed ?? executable;
  if (process.platform === "win32") {
    // The installer runs on after Studio exits; it replaces the executable, then finishes.
    const installer = (await import("node:fs")).readdirSync(folder).find((name) => name.endsWith(".exe") && !name.includes("uninstaller")) ?? fail(`${folder} holds no installer.`);
    await waitFor(`the installed executable to become ${version}`, 300, () => {
      const found = execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Item -LiteralPath '${installed}').VersionInfo.FileVersion`], { encoding: "utf8" }).trim();
      return found === version ? found : undefined;
    });
    await waitFor("the installer to finish", 300, () => (execFileSync("tasklist", ["/FI", `IMAGENAME eq ${installer}`, "/NH"], { encoding: "utf8" }).includes(installer) ? undefined : true));
  } else {
    await waitFor(`${installed} to exist`, 120, () => (existsSync(installed) ? true : undefined));
    if (installed !== executable && existsSync(executable)) fail(`The update left the old ${basename(executable)} beside the new one.`);
  }
  const found = await versionOf(installed);
  console.log(JSON.stringify({ executable, installed, expected: version, found }));
  if (found !== version) fail(`Expected the installed Studio to be ${version}; it is ${found}.`);
} else if (mode === "notice") {
  const folder = values.feed ?? mkdtempSync(join(tmpdir(), "studio-feed-"));
  if (values.feed === undefined) writeFileSync(join(folder, "latest.yml"), `version: ${version}\n`);
  // The answer waits until the notice is recorded, so the check cannot win the race to the dialog.
  const feed = await serve(folder, (path) => path === "latest.yml");
  const { app, output } = await launch(executable, feed.url);
  try {
    await recordNotices(app, 0);
    feed.release();
    await openCampaign(app);
    const seen = await waitFor("the update notice", 60, async () => {
      const current = await notices(app);
      return current.links.length > 0 ? current : undefined;
    });
    // Anything it would download would be asked for by now.
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    console.log(JSON.stringify({ executable, boxes: seen.boxes, links: seen.links, requested: feed.requested }));
    if (seen.boxes.length !== 1 || !(seen.boxes[0]?.message ?? "").includes(version)) fail(`Expected one notice naming ${version}.`);
    if (seen.links.length !== 1 || seen.links[0] !== RELEASE_PAGE) fail(`Expected the notice to open ${RELEASE_PAGE}; it opened ${seen.links.join(", ")}.`);
    if (feed.requested.some((path) => path !== "latest.yml")) fail(`Expected nothing downloaded; Studio asked the feed for ${feed.requested.join(", ")}.`);
    await stillOpen(app);
  } catch (error) {
    console.error(output.join("\n"));
    throw error;
  } finally {
    await app.close();
    feed.server.close();
  }
} else {
  const feed = await serve(mkdtempSync(join(tmpdir(), "studio-feed-")), () => true, true);
  const { app, output } = await launch(executable, feed.url);
  try {
    await recordNotices(app, 1);
    feed.release();
    const line = await waitFor("the failed check to be logged", 120, () => logged(output, "the check failed"));
    console.log(line.trim());
    // S13.4: Studio still works, and the author was shown nothing.
    await openCampaign(app);
    const seen = await notices(app);
    if (seen.boxes.length !== 0 || seen.links.length !== 0) fail(`Expected nothing shown; Studio showed ${JSON.stringify(seen)}.`);
  } catch (error) {
    console.error(output.join("\n"));
    throw error;
  } finally {
    await app.close();
    feed.server.close();
  }
}
console.log(`The ${mode} check passed.`);

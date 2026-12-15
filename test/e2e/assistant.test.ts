// The assistant view through the built application, against a fake model server (S25.4 to S25.6, S25.9,
// S25.10). Windows stay hidden. Needs a build: `npm test` builds first.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { startFakeModel } from "../fake-model.ts";
import { readHollowMoon, writeFiles } from "../support.ts";

const electron = createRequire(import.meta.url)("electron") as string;
// No trailing separator: on Windows one would escape the quote that ends the argument.
const root = dirname(fileURLToPath(new URL("../../package.json", import.meta.url)));

interface Node {
  readonly textKey: string;
  readonly choices: readonly { readonly id: string; readonly labelKey: string }[];
}

const SCENE = "quarry-wave";
const TEXT_AT = `#editor [data-at="/campaign/content/nodes/${SCENE}/textKey"]`;
const ABANDON_AT = `#editor [data-at="/campaign/content/nodes/${SCENE}/choices/0/labelKey"]`;

const dirty = (window: Page): Promise<unknown> => window.waitForFunction(() => document.title.startsWith("●"));
const clean = (window: Page): Promise<unknown> => window.waitForFunction(() => !document.title.startsWith("●"));

async function menu(app: ElectronApplication, command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow, Menu }, id) => {
    const window = BrowserWindow.getAllWindows()[0];
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (window === undefined || item === null || item === undefined) throw new Error(`No menu item ${id}`);
    item.click(undefined, window, window.webContents);
  }, command);
}

describe("the assistant view", () => {
  it("proposes, accepts as one step, withdraws, cancels and names an address nobody answers (S25.4 to S25.6, S25.9, S25.10)", { timeout: 180_000 }, async () => {
    const moon = readHollowMoon() as { campaign: { content: { nodes: Record<string, Node> } }; strings: Record<string, string> };
    const node = moon.campaign.content.nodes[SCENE];
    if (node === undefined) throw new Error(`Hollow Moon has no ${SCENE}`);
    const abandon = node.choices.findIndex((choice) => choice.id === "abandon");
    expect(abandon).toBe(0);
    const oldText = moon.strings[node.textKey] ?? "";
    const oldLabel = moon.strings[node.choices[0]?.labelKey ?? ""] ?? "";
    const newText = "The quarry floor shakes, and the wave comes on.";
    const newLabel = "Turn back";
    const proposal = { reply: "Here is new wording.", changes: [{ target: "scene.text", text: newText }, { target: "choice.abandon.label", text: newLabel }] };

    const model = await startFakeModel({ answer: { content: JSON.stringify(proposal) } });
    const userData = writeFiles({ "settings.json": JSON.stringify({ studioSettings: 1, recentFiles: [], assistant: { address: model.address, model: "fake-model:1b" } }) });
    const campaign = join(writeFiles({ "moon.campaign.json": JSON.stringify(moon) }), "moon.campaign.json");
    const env: Record<string, string> = { ...(process.env as Record<string, string>) };
    delete env["ELECTRON_RUN_AS_NODE"];
    const app = await _electron.launch({ executablePath: electron, args: [root, `--user-data-dir=${userData}`], env, timeout: 60_000 });
    try {
      await app.evaluate(({ dialog }, opened) => {
        dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [opened] })) as typeof dialog.showOpenDialog;
        dialog.showMessageBoxSync = (() => 0) as typeof dialog.showMessageBoxSync;
      }, campaign);
      const window = await app.firstWindow();
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((shown) => shown.isVisible()))).toEqual([false]);
      await window.click("#open");
      await window.waitForSelector(`#editor section[data-node-id="${SCENE}"]`, { timeout: 60_000 });
      await window.click(`#editor section[data-node-id="${SCENE}"] h2`);
      await window.click("#assistant-panel summary");
      await window.waitForSelector("#assistant-send:enabled", { timeout: 10_000 });
      const before = readFileSync(campaign, "utf8");

      // S25.4, S25.5: asking changes nothing; the answer shows old and new for both texts.
      await window.fill("#assistant-message", "Make the wave more urgent.");
      await window.click("#assistant-send");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 60_000 });
      expect(await window.textContent("#assistant-changes")).toContain(oldText);
      expect(await window.textContent("#assistant-changes")).toContain(newText);
      expect(await window.textContent("#assistant-changes")).toContain(oldLabel);
      expect(await window.textContent("#assistant-changes")).toContain(newLabel);
      expect(await window.inputValue(TEXT_AT)).toBe(oldText);
      expect(await window.title()).not.toMatch(/^●/);
      expect(readFileSync(campaign, "utf8")).toBe(before);
      const sent = model.requests.find((request) => request.url.endsWith("/chat/completions"));
      expect(JSON.stringify(sent?.body)).toContain(oldText);

      // Discard drops it with nothing changed.
      await window.click("#assistant-discard");
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(await window.inputValue(TEXT_AT)).toBe(oldText);
      expect(await window.title()).not.toMatch(/^●/);

      // S25.4: Accept changes exactly the two strings, and one undo restores them.
      await window.fill("#assistant-message", "Make the wave more urgent.");
      await window.click("#assistant-send");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 60_000 });
      await window.click("#assistant-accept");
      await dirty(window);
      expect(await window.inputValue(TEXT_AT)).toBe(newText);
      expect(await window.inputValue(ABANDON_AT)).toBe(newLabel);
      await menu(app, "undo");
      await window.waitForFunction((at) => (document.querySelector(at) as HTMLInputElement | null)?.value !== undefined, TEXT_AT);
      expect(await window.inputValue(TEXT_AT)).toBe(oldText);
      expect(await window.inputValue(ABANDON_AT)).toBe(oldLabel);
      await clean(window);

      // S25.6: an edit made after the answer arrived takes Accept away, and the view says why.
      await window.fill("#assistant-message", "Again.");
      await window.click("#assistant-send");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 60_000 });
      await window.fill(ABANDON_AT, "Walk away");
      await window.waitForFunction(() => (document.getElementById("assistant-accept") as HTMLButtonElement).disabled);
      expect(await window.textContent("#assistant-reason")).toContain("campaign changed");
      await window.click("#assistant-discard");
      await menu(app, "undo");
      await clean(window);

      // S25.9: while waiting the view counts seconds and can cancel; editing still works; the message comes back.
      model.answer = { hang: true };
      await window.fill("#assistant-message", "Will you answer?");
      await window.click("#assistant-send");
      await window.waitForFunction(() => /^\d+ s$/.test(document.getElementById("assistant-elapsed")?.textContent ?? ""));
      expect(await window.isEnabled("#assistant-cancel")).toBe(true);
      await window.fill(TEXT_AT, "Typed while waiting.");
      await dirty(window);
      await window.click("#assistant-cancel");
      await window.waitForFunction(() => (document.getElementById("assistant-message") as HTMLTextAreaElement).value === "Will you answer?");
      expect(await window.isEnabled("#assistant-send")).toBe(true);
      await expect.poll(() => model.closedEarly(), { timeout: 10_000 }).toBe(1);
      await menu(app, "undo");
      await clean(window);

      // A second question can then be sent.
      model.answer = { content: JSON.stringify({ reply: "Nothing to change.", changes: [] }) };
      await window.click("#assistant-send");
      await window.waitForFunction(() => document.getElementById("assistant-reply")?.textContent === "Nothing to change.", undefined, { timeout: 60_000 });

      // S25.10: with no server the view names the address, and the campaign works as before.
      await model.stop();
      await window.fill("#assistant-message", "Anyone there?");
      await window.click("#assistant-send");
      await window.waitForFunction((address) => document.getElementById("assistant-status")?.textContent?.includes(address) === true, model.address, { timeout: 30_000 });
      await window.fill(TEXT_AT, "Still editable.");
      await dirty(window);
      expect(await window.inputValue(TEXT_AT)).toBe("Still editable.");
    } finally {
      await model.stop();
      await app.close();
    }
  });
});

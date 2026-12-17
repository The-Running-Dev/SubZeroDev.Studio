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

const POTION_AT = `#editor [data-at="/campaign/content/nodes/${SCENE}/choices/1/labelKey"]`;
const KEEP = (target: string): string => `#assistant-changes input[data-keep="${target}"]`;
const PICK = (target: string): string => `#assistant-target-list input[data-target="${target}"]`;

/** What the last question sent to the fake model carried as campaign data. */
function lastContext(model: Awaited<ReturnType<typeof startFakeModel>>): { scene: { choices: { label: string }[] }; targets: string[] } {
  const sent = model.requests.filter((request) => request.url.endsWith("/chat/completions")).at(-1);
  const content = (sent?.body as { messages: { content: string }[] }).messages[1]?.content ?? "";
  return JSON.parse(content.slice(content.indexOf("\n") + 1)) as { scene: { choices: { label: string }[] }; targets: string[] };
}

/** The last question sent to the fake model: the messages of the chat, and the campaign data in its second. */
function lastChat(model: Awaited<ReturnType<typeof startFakeModel>>): { messages: { role: string; content: string }[]; data: { scene: { id: string; text: string } } } {
  const sent = model.requests.filter((request) => request.url.endsWith("/chat/completions")).at(-1);
  const messages = (sent?.body as { messages: { role: string; content: string }[] }).messages;
  const content = messages[1]?.content ?? "";
  return { messages, data: JSON.parse(content.slice(content.indexOf("\n") + 1)) as { scene: { id: string; text: string } } };
}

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
      // The answer changes a choice's label too, so the author chooses it first (S26.1).
      await window.check(`#assistant-target-list input[data-target="choice.abandon.label"]`);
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
      await window.waitForFunction(() => document.getElementById("assistant-conversation")?.textContent?.includes("Nothing to change.") === true, undefined, { timeout: 60_000 });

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

  it("chooses which texts the model may change and which of its proposals to keep (S26.1 to S26.8)", { timeout: 360_000 }, async () => {
    const moon = readHollowMoon() as { campaign: { content: { nodes: Record<string, Node> } }; strings: Record<string, string> };
    const node = moon.campaign.content.nodes[SCENE];
    if (node === undefined) throw new Error(`Hollow Moon has no ${SCENE}`);
    const text = (key: string | undefined): string => moon.strings[key ?? ""] ?? "";
    const oldText = text(node.textKey);
    const oldAbandon = text(node.choices[0]?.labelKey);
    const oldPotion = text(node.choices[1]?.labelKey);
    const names = ["scene.text", ...node.choices.map((choice) => `choice.${choice.id}.label`)];
    const answer = (...changes: string[]): { content: string } => ({
      content: JSON.stringify({ reply: "Here you are.", changes: changes.map((target) => ({ target, text: `New ${target}` })) }),
    });

    const model = await startFakeModel({ answer: answer("scene.text") });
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
      await window.click("#open");
      await window.waitForSelector(`#editor section[data-node-id="${SCENE}"]`, { timeout: 60_000 });
      await window.click(`#editor section[data-node-id="${SCENE}"] h2`);
      await window.click("#assistant-panel summary");
      await window.waitForSelector("#assistant-send:enabled", { timeout: 10_000 });
      const before = readFileSync(campaign, "utf8");
      const chosen = (): Promise<string[]> =>
        window.$$eval("#assistant-target-list input", (boxes: HTMLInputElement[]) => boxes.filter((box) => box.checked).map((box) => box.dataset["target"] ?? ""));
      const ask = async (message: string): Promise<void> => {
        await window.fill("#assistant-message", message);
        await window.click("#assistant-send");
      };

      // S26.1: the scene's text and its four labels are listed, each label as it reads now, with only the text chosen.
      expect(await window.$$eval("#assistant-target-list input", (boxes: HTMLInputElement[]) => boxes.map((box) => box.dataset["target"]))).toEqual(names);
      expect(node.choices).toHaveLength(4);
      const listed = (await window.textContent("#assistant-target-list")) ?? "";
      for (const choice of node.choices) expect(listed).toContain(text(choice.labelKey));
      expect(await chosen()).toEqual(["scene.text"]);
      await window.click(`#editor section[data-node-id="start"] h2`);
      await window.click(`#editor section[data-node-id="${SCENE}"] h2`);
      expect(await chosen()).toEqual(["scene.text"]);

      // S26.8: choosing and taking back changes nothing.
      await window.check(PICK("choice.abandon.label"));
      await window.uncheck(PICK("choice.abandon.label"));
      expect(await window.title()).not.toMatch(/^●/);
      expect(readFileSync(campaign, "utf8")).toBe(before);

      // S26.2: only the chosen text is listed as one the model may change; the labels still go with the scene.
      await ask("Make it tense.");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 60_000 });
      expect(lastContext(model).targets).toEqual(["scene.text"]);
      expect(lastContext(model).scene.choices.map((choice) => choice.label)).toEqual(node.choices.map((choice) => text(choice.labelKey)));
      await window.click("#assistant-discard");

      // S26.3: an answer that names a text that was not chosen proposes nothing and says it could not be used.
      model.answer = answer("choice.abandon.label");
      await ask("Again.");
      await window.waitForFunction(() => document.getElementById("assistant-status")?.textContent?.includes("could not be used") === true, undefined, { timeout: 60_000 });
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(await window.textContent("#assistant-changes")).toBe("");

      // S26.6, S26.7: three proposed texts are kept at first; leaving one out and taking it back re-checks the copy.
      await window.check(PICK("choice.abandon.label"));
      await window.check(PICK("choice.use-potion.label"));
      model.answer = answer("scene.text", "choice.abandon.label", "choice.use-potion.label");
      await ask("All three.");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 60_000 });
      expect(lastContext(model).targets).toEqual(["scene.text", "choice.abandon.label", "choice.use-potion.label"]);
      expect(await window.$$eval("#assistant-changes input[data-keep]", (boxes: HTMLInputElement[]) => boxes.every((box) => box.checked))).toBe(true);
      expect(await window.$$eval("#assistant-changes input[data-keep]", (boxes: HTMLInputElement[]) => boxes.length)).toBe(3);
      await window.uncheck(KEEP("choice.use-potion.label"));
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 120_000 });
      await window.uncheck(KEEP("scene.text"));
      await window.uncheck(KEEP("choice.abandon.label"));
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(await window.textContent("#assistant-reason")).toContain("Keep at least one");
      await window.check(KEEP("scene.text"));
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 120_000 });
      await window.check(KEEP("choice.abandon.label"));
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 120_000 });
      expect(await window.title()).not.toMatch(/^●/);
      expect(readFileSync(campaign, "utf8")).toBe(before);

      await window.click("#assistant-accept");
      await dirty(window);
      expect(await window.inputValue(TEXT_AT)).toBe("New scene.text");
      expect(await window.inputValue(ABANDON_AT)).toBe("New choice.abandon.label");
      expect(await window.inputValue(POTION_AT)).toBe(oldPotion);
      await menu(app, "undo");
      await window.waitForFunction((at) => (document.querySelector(at) as HTMLInputElement | null)?.value !== undefined, TEXT_AT);
      expect(await window.inputValue(TEXT_AT)).toBe(oldText);
      expect(await window.inputValue(ABANDON_AT)).toBe(oldAbandon);
      expect(await window.inputValue(POTION_AT)).toBe(oldPotion);
      await clean(window);

      // S26.4: with nothing chosen a question can still be sent, with no text listed, and the answer is shown.
      for (const name of names) await window.uncheck(PICK(name));
      model.answer = { content: JSON.stringify({ reply: "It is about a wave.", changes: [] }) };
      await ask("What is this scene about?");
      await window.waitForFunction(() => document.getElementById("assistant-conversation")?.textContent?.includes("It is about a wave.") === true, undefined, { timeout: 60_000 });
      expect(lastContext(model).targets).toEqual([]);
      expect(readFileSync(campaign, "utf8")).toBe(before);
    } finally {
      await model.stop();
      await app.close();
    }
  });

  it("keeps the conversation of each scene, refines a proposal in further messages and starts again (S27.1 to S27.8)", { timeout: 900_000 }, async () => {
    const moon = readHollowMoon() as { campaign: { content: { nodes: Record<string, Node> } }; strings: Record<string, string> };
    const node = moon.campaign.content.nodes[SCENE];
    if (node === undefined) throw new Error(`Hollow Moon has no ${SCENE}`);
    const oldText = moon.strings[node.textKey] ?? "";
    const propose = (text: string, reply = "Here you are."): { content: string } => ({ content: JSON.stringify({ reply, changes: [{ target: "scene.text", text }] }) });
    const words = (reply: string): { content: string } => ({ content: JSON.stringify({ reply, changes: [] }) });

    const model = await startFakeModel({ answer: propose("First version.") });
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
      await window.click("#open");
      await window.waitForSelector(`#editor section[data-node-id="${SCENE}"]`, { timeout: 60_000 });
      await window.click(`#editor section[data-node-id="${SCENE}"] h2`);
      await window.click("#assistant-panel summary");
      await window.waitForSelector("#assistant-send:enabled", { timeout: 10_000 });
      const before = readFileSync(campaign, "utf8");
      const select = async (id: string): Promise<void> => {
        await window.click(`#editor section[data-node-id="${id}"] h2`);
      };
      const ask = async (message: string): Promise<void> => {
        await window.fill("#assistant-message", message);
        await window.click("#assistant-send");
      };
      const settled = (): Promise<unknown> => window.waitForSelector("#assistant-send:enabled", { timeout: 60_000 });
      const listed = (): Promise<string[]> => window.$$eval("#assistant-conversation li", (items) => items.map((item) => item.textContent ?? ""));
      const shownTexts = (): Promise<string> => window.textContent("#assistant-changes").then((text) => text ?? "");

      // S27.1: the first message and its answer are in the second request, before the new message.
      expect(await window.isDisabled("#assistant-restart")).toBe(true);
      await ask("Make it tense.");
      await settled();
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 120_000 });
      expect(await listed()).toEqual(["You: Make it tense.Assistant: Here you are."]);
      expect(lastChat(model).messages).toHaveLength(3);
      expect(await window.textContent("#assistant-proposal-for")).toContain(SCENE);
      model.answer = words("Nothing more to change.");
      await ask("Is that all?");
      await settled();
      const second = lastChat(model).messages;
      expect(second.map((message) => message.role)).toEqual(["system", "user", "user", "assistant", "user"]);
      expect(second[2]?.content).toBe("Make it tense.");
      expect(JSON.parse(second[3]?.content ?? "{}")).toEqual({ reply: "Here you are.", changes: [{ target: "scene.text", text: "First version." }] });
      expect(second[4]?.content).toBe("Is that all?");

      // S27.5: an answer in words alone leaves the proposal and its kept texts on screen.
      expect(await shownTexts()).toContain("First version.");
      expect(await window.isEnabled("#assistant-accept")).toBe(true);
      expect(await listed()).toHaveLength(2);

      // S27.1, S27.5: a failed message goes back into the box, is in no later request, and leaves the proposal.
      model.answer = { status: 500, body: JSON.stringify({ error: { message: "broken" } }) };
      await ask("This will fail.");
      await settled();
      expect(await window.inputValue("#assistant-message")).toBe("This will fail.");
      expect(await listed()).toHaveLength(2);
      expect(await shownTexts()).toContain("First version.");
      await window.fill("#assistant-message", "");

      // S27.4: another scene shows its own messages, and the proposal still names its scene.
      await select("start");
      expect(await listed()).toEqual([]);
      expect(await window.isDisabled("#assistant-restart")).toBe(true);
      expect(await window.textContent("#assistant-proposal-for")).toContain(SCENE);
      model.answer = words("Start is a quiet scene.");
      await ask("What is this?");
      await settled();
      expect(lastChat(model).messages.map((message) => message.content)).not.toContain("Make it tense.");
      expect(await listed()).toEqual(["You: What is this?Assistant: Start is a quiet scene."]);
      await select(SCENE);
      expect(await listed()).toHaveLength(2);
      expect(await shownTexts()).toContain("First version.");

      // S27.4: an answer arriving after another scene was selected joins the scene it was asked about.
      model.answer = { after: 1500, then: words("Slow answer.") };
      await ask("Take your time.");
      await select("start");
      await settled();
      expect(await listed()).toEqual(["You: What is this?Assistant: Start is a quiet scene."]);
      await select(SCENE);
      expect(await listed()).toHaveLength(3);

      // S27.5, S27.6: a new proposal replaces the old one; accepting while an answer is awaited leaves the new one out of date.
      model.answer = { after: 1500, then: propose("Second version.") };
      await ask("Try again.");
      await window.click("#assistant-accept");
      await dirty(window);
      expect(await window.inputValue(TEXT_AT)).toBe("First version.");
      await settled();
      expect(await shownTexts()).toContain("Second version.");
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(await window.textContent("#assistant-reason")).toContain("campaign changed");
      expect(await listed()).toHaveLength(4);

      // S27.6: an exchange stays after the proposal is accepted or discarded and after undo; the next request holds the text as it now stands.
      await window.click("#assistant-discard");
      expect(await listed()).toHaveLength(4);
      model.answer = propose("Third version.");
      await ask("One more.");
      await settled();
      expect(lastChat(model).data.scene.text).toBe("First version.");
      expect(lastChat(model).messages.filter((message) => message.role === "assistant")).toHaveLength(4);
      // Each proposal is checked twice on the whole of Hollow Moon, and the checks of the proposal discarded before it run first.
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      await window.click("#assistant-accept");
      await window.waitForFunction((at) => (document.querySelector(at) as HTMLInputElement | null)?.value === "Third version.", TEXT_AT);
      expect(await listed()).toHaveLength(5);
      await menu(app, "undo");
      await window.waitForFunction((at) => (document.querySelector(at) as HTMLInputElement | null)?.value === "First version.", TEXT_AT, { timeout: 10_000 });
      expect(await listed()).toHaveLength(5);
      await menu(app, "undo");
      await window.waitForFunction(([at, old]) => (document.querySelector(at as string) as HTMLInputElement | null)?.value === old, [TEXT_AT, oldText], { timeout: 10_000 });
      await clean(window);

      // S27.7: Start again removes this scene's messages and no other's; the next request holds none of them.
      await window.click("#assistant-restart");
      expect(await listed()).toEqual([]);
      expect(await window.isDisabled("#assistant-restart")).toBe(true);
      await select("start");
      expect(await listed()).toHaveLength(1);
      await select(SCENE);
      model.answer = words("Fresh start.");
      await ask("Hello again.");
      await settled();
      expect(lastChat(model).messages.map((message) => message.role)).toEqual(["system", "user", "user"]);
      expect(await window.isEnabled("#assistant-restart")).toBe(true);

      // S27.7: while an answer is awaited, Start again is not offered.
      model.answer = { hang: true };
      await ask("Anybody?");
      expect(await window.isDisabled("#assistant-restart")).toBe(true);
      await window.click("#assistant-cancel");
      await settled();

      // S27.8: the conversation is in no file; opening a campaign again clears it.
      expect(readFileSync(campaign, "utf8")).not.toContain("Hello again.");
      expect(readFileSync(join(userData, "settings.json"), "utf8")).not.toContain("Hello again.");
      expect(readFileSync(join(userData, "settings.json"), "utf8")).not.toContain("What is this?");
      expect(readFileSync(campaign, "utf8")).toBe(before);
      // Opening the same file again is held by the shell, so the window moves to a new story first and then back to the file.
      await window.click("#new");
      await window.click("#new-story-create");
      await window.waitForSelector(`#editor section[data-node-id="${SCENE}"]`, { state: "detached", timeout: 60_000 });
      await window.click("#open");
      await window.waitForSelector(`#editor section[data-node-id="${SCENE}"]`, { timeout: 60_000 });
      await select(SCENE);
      await window.waitForSelector("#assistant-send:enabled", { timeout: 10_000 });
      expect(await listed()).toEqual([]);
      await select("start");
      expect(await listed()).toEqual([]);
    } finally {
      await model.stop();
      await app.close();
    }
  });

  it("offers one new scene where it can go, shows it, keeps or leaves it out, and accepts it as one step (S28.1 to S28.8)", { timeout: 900_000 }, async () => {
    const moon = readHollowMoon() as { campaign: { content: { nodes: Record<string, Node> } }; strings: Record<string, string> };
    const town = moon.campaign.content.nodes["town"];
    if (town === undefined) throw new Error("Hollow Moon has no town");
    expect(town.choices).toHaveLength(27);
    const nextAt = `#editor [data-at="/campaign/content/nodes/town/choices/27/labelKey"]`;
    const scene = { label: "Search the old well", text: "You lower the bucket. Something heavy catches the rope.", next: [{ label: "Pull it up", goto: "town" }, { label: "Leave it", goto: "road" }] };
    const answered = (...additions: unknown[]): { content: string } => ({ content: JSON.stringify({ reply: "Here is a scene.", changes: [], additions }) });
    const TOGGLE = "#assistant-new-scene";
    // Once earlier answers are in the request, a place may be left out to fit, so later answers go only to town and start, which always stay.
    const later = { ...scene, next: [{ label: "Pull it up", goto: "town" }, { label: "Leave it", goto: "start" }] };

    const model = await startFakeModel({ answer: answered(scene) });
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
      await window.click("#open");
      await window.waitForSelector(`#editor section[data-node-id="town"]`, { timeout: 60_000 });
      const select = async (id: string): Promise<void> => {
        await window.click(`#editor section[data-node-id="${id}"] h2`);
      };
      const chats = (): number => model.requests.filter((request) => request.url.endsWith("/chat/completions")).length;
      // Asks, and returns once the model has been asked and its answer is on screen.
      const ask = async (message: string): Promise<void> => {
        const before = chats();
        await window.fill("#assistant-message", message);
        await window.click("#assistant-send");
        while (chats() === before) await new Promise((resolve) => setTimeout(resolve, 50));
        await window.waitForSelector("#assistant-send:enabled", { timeout: 60_000 });
      };
      const settled = (): Promise<unknown> => window.waitForSelector("#assistant-send:enabled", { timeout: 60_000 });
      const shown = (): Promise<string> => window.textContent("#assistant-changes").then((text) => text ?? "");
      const sentData = (): { places?: string[]; neighbours: { id: string }[] } => {
        const sent = model.requests.filter((request) => request.url.endsWith("/chat/completions")).at(-1)!.body as { messages: { content: string }[] };
        const content = sent.messages[1]?.content ?? "";
        return JSON.parse(content.slice(content.indexOf("\n") + 1)) as { places?: string[]; neighbours: { id: string }[] };
      };
      const sentFormat = (): string => JSON.stringify((model.requests.filter((request) => request.url.endsWith("/chat/completions")).at(-1)!.body as { response_format: unknown }).response_format);
      await select("town");
      await window.click("#assistant-panel summary");
      await window.waitForSelector("#assistant-send:enabled", { timeout: 10_000 });
      const before = readFileSync(campaign, "utf8");

      // S28.1: offered for a choice scene, off to begin with; not for a branch or an ending.
      expect(await window.isVisible(TOGGLE)).toBe(true);
      expect(await window.isChecked(TOGGLE)).toBe(false);
      expect(await window.textContent("#assistant-ask")).toContain("Add one new scene");
      await select("road-arrive");
      expect(await window.isVisible(TOGGLE)).toBe(false);
      await select("fallen");
      expect(await window.isVisible(TOGGLE)).toBe(false);
      await select("town");

      // S28.2: with it off, nothing about a new scene is sent.
      await ask("Let the player search the old well.");
      await settled();
      expect(sentData().places).toBeUndefined();
      expect(sentFormat()).not.toContain("additions");
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(await shown()).toBe("");

      // S28.2: on for town, the places are town, start and road, and the view names the scenes left out.
      await window.check(TOGGLE);
      await ask("Let the player search the old well.");
      await settled();
      expect(sentData().places).toEqual(["town", "start", "road"]);
      expect(sentFormat()).toContain("additions");
      const leftOut = (await window.textContent("#assistant-left-out")) ?? "";
      expect(leftOut).toContain("cross");
      expect(leftOut).toContain("barrow");

      // S28.4: the proposal shows the new choice, the scene, where each choice goes and that it sets no variables; nothing changed.
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      const proposal = await shown();
      expect(proposal).toContain(scene.label);
      expect(proposal).toContain(scene.text);
      for (const one of scene.next) expect(proposal).toContain(one.label);
      expect(proposal).toMatch(/town/);
      expect(proposal).toMatch(/road/);
      expect(proposal).toContain("sets no variables");
      expect(await window.title()).not.toMatch(/^●/);
      expect(readFileSync(campaign, "utf8")).toBe(before);
      expect(await window.$$eval("#assistant-conversation li", (items) => items.map((item) => item.textContent ?? "").at(-1) ?? "")).toContain(scene.text);

      // S28.8: the next message, with the option still on, sends the whole answer before it.
      expect(await window.isChecked(TOGGLE)).toBe(true);
      model.answer = answered({ ...later, text: "A shorter scene." });
      await ask("Make the new scene shorter.");
      await settled();
      const sent = (model.requests.filter((request) => request.url.endsWith("/chat/completions")).at(-1)!.body as { messages: { role: string; content: string }[] }).messages;
      expect(sent.map((message) => message.role)).toEqual(["system", "user", "user", "assistant", "user", "assistant", "user", "assistant", "user"].slice(0, sent.length));
      const earlier = sent.filter((message) => message.role === "assistant").at(-1);
      expect(JSON.parse(earlier?.content ?? "{}")).toEqual({ reply: "Here is a scene.", changes: [], additions: [scene] });
      expect(sent.at(-1)?.content).toBe("Make the new scene shorter.");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      expect(await shown()).toContain("A shorter scene.");
      expect(await shown()).not.toContain(scene.text);

      // S28.6: the scene can be left out, and Accept is then not offered; with new text too, the other is made alone.
      expect(await window.isChecked(`#assistant-changes input[data-keep="new-scene"]`)).toBe(true);
      await window.uncheck(`#assistant-changes input[data-keep="new-scene"]`);
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(await window.textContent("#assistant-reason")).toContain("Keep at least one");
      model.answer = { content: JSON.stringify({ reply: "Both.", changes: [{ target: "scene.text", text: "A quieter town." }], additions: [later] }) };
      await ask("Both, please.");
      await settled();
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      expect(await window.$$eval("#assistant-changes input[data-keep]", (boxes: HTMLInputElement[]) => boxes.filter((box) => box.checked).length)).toBe(2);
      await window.uncheck(KEEP("scene.text"));
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      await window.uncheck(`#assistant-changes input[data-keep="new-scene"]`);
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(await window.textContent("#assistant-reason")).toContain("Keep at least one");
      await window.check(KEEP("scene.text"));
      await window.check(`#assistant-changes input[data-keep="new-scene"]`);
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });

      // S28.5: Accept is one step: a 28th choice to the new scene, which stays selected-by-town; the toggle goes off; one undo gives it all back.
      await window.click("#assistant-accept");
      await dirty(window);
      await window.waitForSelector(`#editor section[data-node-id="scene"]`, { timeout: 30_000 });
      expect(await window.inputValue(nextAt)).toBe(scene.label);
      expect(await window.inputValue(`#editor [data-at="/campaign/content/nodes/town/textKey"]`)).toBe("A quieter town.");
      expect(await window.isChecked(TOGGLE)).toBe(false);
      expect(await window.isVisible(TOGGLE)).toBe(true);
      await menu(app, "undo");
      await window.waitForSelector(`#editor section[data-node-id="scene"]`, { state: "detached", timeout: 30_000 });
      await clean(window);
      expect(await window.$(nextAt)).toBeNull();

      // S28.1: turned on, it is off again after another scene is selected and then town again.
      await window.check(TOGGLE);
      await select("start");
      await select("town");
      expect(await window.isChecked(TOGGLE)).toBe(false);

      // S28.7: two additions, or one the model was not allowed to make, propose nothing and say so.
      await window.check(TOGGLE);
      model.answer = answered(later, later);
      await ask("Two scenes.");
      await window.waitForFunction(() => document.getElementById("assistant-status")?.textContent?.includes("could not be used") === true, undefined, { timeout: 120_000 });
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      model.answer = answered({ ...scene, next: [{ label: "Away", goto: "cross" }] });
      await ask("Somewhere else.");
      await window.waitForFunction(() => document.getElementById("assistant-status")?.textContent?.includes("could not be used") === true, undefined, { timeout: 120_000 });
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(readFileSync(campaign, "utf8")).toBe(before);

      // S28.8: with the option off again, an earlier answer that added a scene is still sent whole, and nothing about places is.
      await window.uncheck(TOGGLE);
      model.answer = { content: JSON.stringify({ reply: "Only words.", changes: [] }) };
      await ask("Just talk.");
      expect(sentData().places).toBeUndefined();
      const history = (model.requests.filter((request) => request.url.endsWith("/chat/completions")).at(-1)!.body as { messages: { role: string; content: string }[] }).messages;
      expect(history.some((message) => message.role === "assistant" && message.content.includes("A shorter scene."))).toBe(true);
    } finally {
      await model.stop();
      await app.close();
    }
  });
  it("offers up to four variables for a new scene, shows each effect, leaves one out, and accepts them as one step (S29.1, S29.4 to S29.7)", { timeout: 900_000 }, async () => {
    const moon = readHollowMoon() as { campaign: { content: { nodes: Record<string, Node>; variables: Record<string, unknown> } }; strings: Record<string, string> };
    const names = Object.keys(moon.campaign.content.variables);
    expect(names).toHaveLength(73);
    const scene = {
      label: "Buy a round",
      effects: [
        { variable: "gold", change: "subtract", value: 15 },
        { variable: "item_potion", change: "add", value: 1 },
      ],
      text: "The room cheers.",
      next: [{ label: "Sit down", effects: [], goto: "town" }],
    };
    const answered = (...additions: unknown[]): { content: string } => ({ content: JSON.stringify({ reply: "Here is a scene.", changes: [], additions }) });
    const TOGGLE = "#assistant-new-scene";
    const VARIABLE = (name: string): string => `#assistant-variable-list input[data-variable="${name}"]`;
    const model = await startFakeModel({ answer: answered(scene) });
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
      await window.click("#open");
      await window.waitForSelector(`#editor section[data-node-id="town"]`, { timeout: 60_000 });
      const select = async (id: string): Promise<void> => {
        await window.click(`#editor section[data-node-id="${id}"] h2`);
      };
      const chats = (): number => model.requests.filter((request) => request.url.endsWith("/chat/completions")).length;
      const ask = async (message: string): Promise<void> => {
        const before = chats();
        await window.fill("#assistant-message", message);
        await window.click("#assistant-send");
        while (chats() === before) await new Promise((resolve) => setTimeout(resolve, 50));
        await window.waitForSelector("#assistant-send:enabled", { timeout: 60_000 });
      };
      const shown = (): Promise<string> => window.textContent("#assistant-changes").then((text) => text ?? "");
      const sentVariables = (): { name: string }[] | undefined => {
        const sent = model.requests.filter((request) => request.url.endsWith("/chat/completions")).at(-1)!.body as { messages: { content: string }[] };
        const content = sent.messages[1]?.content ?? "";
        return (JSON.parse(content.slice(content.indexOf("\n") + 1)) as { variables?: { name: string }[] }).variables;
      };
      await select("town");
      await window.click("#assistant-panel summary");
      await window.waitForSelector("#assistant-send:enabled", { timeout: 10_000 });

      // S29.1: nothing is offered with the option off; with it on, all 73, and a fifth cannot be picked.
      expect(await window.isVisible("#assistant-variables")).toBe(false);
      await window.check(TOGGLE);
      expect(await window.$$eval("#assistant-variable-list input", (boxes) => boxes.length)).toBe(73);
      for (const name of ["gold", "item_potion", "hp", "weapon"]) await window.check(VARIABLE(name));
      expect(await window.isDisabled(VARIABLE("armor"))).toBe(true);
      expect(await window.isDisabled(VARIABLE("gold"))).toBe(false);
      await window.uncheck(VARIABLE("hp"));
      await window.uncheck(VARIABLE("weapon"));
      expect(await window.isDisabled(VARIABLE("armor"))).toBe(false);

      // S29.2: only the two picked are sent, in campaign order, with their labels.
      await ask("Let the player buy a round for fifteen gold and get a potion.");
      expect(sentVariables()?.map((variable) => variable.name)).toEqual(["gold", "item_potion"]);
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });

      // S29.4: each effect is under its choice, with the warning beside the subtraction; picks stay for the next message.
      const proposal = await shown();
      expect(proposal).toContain("Subtract 15 from Gold. A player with less than 15 Gold can still choose this.");
      expect(proposal).toContain("Add 1 to Red draught");
      expect(proposal).not.toContain("sets no variables");
      expect(await window.isChecked(VARIABLE("gold"))).toBe(true);

      // S29.6: an effect can be left out alone, and the rest are accepted.
      await window.uncheck(`#assistant-changes input[data-effect="new.1"]`);
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      await window.click("#assistant-accept");
      await dirty(window);
      await window.waitForSelector(`#editor section[data-node-id="scene"]`, { timeout: 30_000 });
      expect(await window.isChecked(TOGGLE)).toBe(false);
      await menu(app, "save");
      await clean(window);
      const saved = JSON.parse(readFileSync(campaign, "utf8")) as { campaign: { content: { nodes: Record<string, { choices: { effects?: unknown[] }[] }> } } };
      expect(saved.campaign.content.nodes["town"]!.choices.at(-1)!.effects).toEqual([{ op: "decrement", var: "gold", by: 15 }]);
      expect(saved.campaign.content.nodes["scene"]!.choices[0]).not.toHaveProperty("effects");
      await menu(app, "undo");
      await window.waitForSelector(`#editor section[data-node-id="scene"]`, { state: "detached", timeout: 30_000 });

      // S29.1: the picks are cleared once the scene was accepted, on turning the option off and on, and on another scene and back.
      await window.check(TOGGLE);
      const picked = (): Promise<number> => window.$$eval("#assistant-variable-list input:checked", (boxes: HTMLElement[]) => boxes.length);
      expect(await picked()).toBe(0);
      await window.check(VARIABLE("gold"));
      await window.uncheck(TOGGLE);
      expect(await window.isVisible("#assistant-variables")).toBe(false);
      await window.check(TOGGLE);
      expect(await picked()).toBe(0);
      await window.check(VARIABLE("gold"));
      await select("start");
      await select("town");
      await window.check(TOGGLE);
      expect(await picked()).toBe(0);

      // S29.7: an effect on a variable not picked proposes nothing and says so.
      await window.check(VARIABLE("gold"));
      model.answer = answered({ ...scene, effects: [{ variable: "hp", change: "subtract", value: 5 }] });
      await ask("Hurt the player.");
      await window.waitForFunction(() => document.getElementById("assistant-status")?.textContent?.includes("could not be used") === true, undefined, { timeout: 120_000 });
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
    } finally {
      await model.stop();
      await app.close();
    }
  });

  it("offers one new ending in place of a new scene, shows it with its outcome, accepts it as one step, and lists every ending's outcome (S30.1, S30.4 to S30.6, S30.8, S30.9)", { timeout: 900_000 }, async () => {
    const moon = readHollowMoon() as { campaign: { content: { nodes: Record<string, Node> } }; strings: Record<string, string> };
    const nextAt = `#editor [data-at="/campaign/content/nodes/town/choices/27/labelKey"]`;
    const ending = { label: "Rest by the fire", text: "You sit by the fire, and the war goes on without you.", outcome: "neutral" };
    const answered = (...additions: unknown[]): { content: string } => ({ content: JSON.stringify({ reply: "Here is an ending.", changes: [], additions }) });
    const TOGGLE = "#assistant-new-scene";
    const ENDING = "#assistant-new-ending";
    const OUTCOME = (id: string): string => `#editor section[data-node-id="${id}"] select[data-outcome-for="${id}"]`;
    const model = await startFakeModel({ answer: answered(ending) });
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
      await window.click("#open");
      await window.waitForSelector(`#editor section[data-node-id="town"]`, { timeout: 60_000 });
      const select = async (id: string): Promise<void> => {
        await window.click(`#editor section[data-node-id="${id}"] h2`);
      };
      const chats = (): number => model.requests.filter((request) => request.url.endsWith("/chat/completions")).length;
      const ask = async (message: string): Promise<void> => {
        const before = chats();
        await window.fill("#assistant-message", message);
        await window.click("#assistant-send");
        while (chats() === before) await new Promise((resolve) => setTimeout(resolve, 50));
        await window.waitForSelector("#assistant-send:enabled", { timeout: 60_000 });
      };
      const shown = (): Promise<string> => window.textContent("#assistant-changes").then((text) => text ?? "");
      const sentBody = (): { messages: { role: string; content: string }[]; response_format: unknown } => model.requests.filter((request) => request.url.endsWith("/chat/completions")).at(-1)!.body as { messages: { role: string; content: string }[]; response_format: unknown };
      const sentData = (): { places?: string[]; variables?: unknown; newEnding?: boolean } => {
        const content = sentBody().messages[1]?.content ?? "";
        return JSON.parse(content.slice(content.indexOf("\n") + 1)) as { places?: string[]; variables?: unknown; newEnding?: boolean };
      };
      const none = `could not be used`;
      await select("town");
      await window.click("#assistant-panel summary");
      await window.waitForSelector("#assistant-send:enabled", { timeout: 10_000 });
      const before = readFileSync(campaign, "utf8");

      // S30.1: offered beside the new scene, both off; not for a branch or an ending; each turns the other off.
      expect(await window.isVisible(ENDING)).toBe(true);
      expect(await window.isChecked(ENDING)).toBe(false);
      expect(await window.isChecked(TOGGLE)).toBe(false);
      expect(await window.textContent("#assistant-ask")).toContain("Add one new ending");
      await select("road-arrive");
      expect(await window.isVisible(ENDING)).toBe(false);
      await select("fallen");
      expect(await window.isVisible(ENDING)).toBe(false);
      await select("town");
      await window.check(TOGGLE);
      await window.check(`#assistant-variable-list input[data-variable="gold"]`);
      await window.check(ENDING);
      expect(await window.isChecked(TOGGLE)).toBe(false);
      expect(await window.isVisible("#assistant-variables")).toBe(false);
      await window.check(TOGGLE);
      expect(await window.isChecked(ENDING)).toBe(false);
      expect(await window.$$eval("#assistant-variable-list input:checked", (boxes: HTMLElement[]) => boxes.length)).toBe(0);
      await window.check(ENDING);

      // S30.2: with it on, the request says so and lists no places or variables.
      await ask("Let the player settle down with the blacksmith's widow and leave the war to others.");
      expect(sentData().newEnding).toBe(true);
      expect(sentData().places).toBeUndefined();
      expect(sentData().variables).toBeUndefined();
      expect(JSON.stringify(sentBody().response_format)).toContain("outcome");

      // S30.4: the proposal shows the label, the text and the outcome, and changes nothing.
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      const proposal = await shown();
      expect(proposal).toContain(ending.label);
      expect(proposal).toContain(ending.text);
      expect(proposal).toContain("neutral");
      expect(await window.title()).not.toMatch(/^●/);
      expect(readFileSync(campaign, "utf8")).toBe(before);
      const line = await window.$$eval("#assistant-conversation li", (items) => items.map((item) => item.textContent ?? "").at(-1) ?? "");
      expect(line).toContain(ending.text);
      expect(line).toContain("neutral");

      // S30.8: the next message, with the option still on, sends the whole earlier answer, and the new answer replaces the proposal.
      expect(await window.isChecked(ENDING)).toBe(true);
      model.answer = answered({ ...ending, text: "A shorter ending.", outcome: "win" });
      await ask("Make the ending shorter.");
      const sent = sentBody().messages;
      const earlier = sent.filter((message) => message.role === "assistant").at(-1);
      expect(JSON.parse(earlier?.content ?? "{}")).toEqual({ reply: "Here is an ending.", changes: [], additions: [ending] });
      expect(sent.at(-1)?.content).toBe("Make the ending shorter.");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      expect(await shown()).toContain("A shorter ending.");
      expect(await shown()).not.toContain(ending.text);
      expect(await shown()).toContain("win");

      // S30.6: either can be left out, and with both out Accept is not offered and the view says why.
      model.answer = { content: JSON.stringify({ reply: "Both.", changes: [{ target: "scene.text", text: "A quieter town." }], additions: [ending] }) };
      await ask("Both, please.");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      expect(await window.$$eval("#assistant-changes input[data-keep]", (boxes: HTMLInputElement[]) => boxes.filter((box) => box.checked).length)).toBe(2);
      await window.uncheck(KEEP("new-ending"));
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      await window.uncheck(KEEP("scene.text"));
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(await window.textContent("#assistant-reason")).toContain("Keep at least one");
      // With only the ending kept, Accept makes only the ending; with only the text kept, only the text.
      const both = { content: JSON.stringify({ reply: "Both.", changes: [{ target: "scene.text", text: "A quieter town." }], additions: [ending] }) };
      const townBefore = await window.inputValue(`#editor [data-at="/campaign/content/nodes/town/textKey"]`);
      await window.check(KEEP("new-ending"));
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      await window.click("#assistant-accept");
      await dirty(window);
      await window.waitForSelector(`#editor section[data-node-id="ending"]`, { timeout: 30_000 });
      expect(await window.inputValue(`#editor [data-at="/campaign/content/nodes/town/textKey"]`)).toBe(townBefore);
      await menu(app, "undo");
      await window.waitForSelector(`#editor section[data-node-id="ending"]`, { state: "detached", timeout: 30_000 });
      await clean(window);
      model.answer = both;
      await window.check(ENDING);
      await ask("Both, again.");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      await window.uncheck(KEEP("new-ending"));
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      await window.click("#assistant-accept");
      await dirty(window);
      await window.waitForFunction((value) => (document.querySelector('#editor [data-at="/campaign/content/nodes/town/textKey"]') as HTMLInputElement).value === value, "A quieter town.", { timeout: 30_000 });
      expect(await window.$(`#editor section[data-node-id="ending"]`)).toBeNull();
      await menu(app, "undo");
      await clean(window);
      expect(await window.inputValue(`#editor [data-at="/campaign/content/nodes/town/textKey"]`)).toBe(townBefore);
      await window.check(ENDING);
      await ask("Both, once more.");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      await window.check(KEEP("scene.text"));
      await window.check(KEEP("new-ending"));
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });

      // S30.5: Accept is one step: a 28th choice to a new ending, shown in the editor with its outcome; the option goes off; one undo gives it all back.
      await window.click("#assistant-accept");
      await dirty(window);
      await window.waitForSelector(`#editor section[data-node-id="ending"]`, { timeout: 30_000 });
      expect(await window.inputValue(nextAt)).toBe(ending.label);
      expect(await window.inputValue(`#editor [data-at="/campaign/content/nodes/town/textKey"]`)).toBe("A quieter town.");
      expect(await window.inputValue(`#editor [data-at="/campaign/content/nodes/ending/textKey"]`)).toBe(ending.text);
      expect(await window.inputValue(OUTCOME("ending"))).toBe("neutral");
      expect(await window.isChecked(ENDING)).toBe(false);
      expect(await window.isVisible(ENDING)).toBe(true);
      await menu(app, "undo");
      await window.waitForSelector(`#editor section[data-node-id="ending"]`, { state: "detached", timeout: 30_000 });
      await clean(window);
      expect(await window.$(nextAt)).toBeNull();

      // S30.1: turned on, it is off again after another scene is selected and then town again.
      await window.check(ENDING);
      await select("start");
      await select("town");
      expect(await window.isChecked(ENDING)).toBe(false);

      // S30.7: a scene where an ending was asked for proposes nothing and says so.
      await window.check(ENDING);
      model.answer = answered({ label: "Search the well", text: "You lower the bucket.", next: [{ label: "Back", goto: "town" }] });
      await ask("A scene instead.");
      await window.waitForFunction((text) => document.getElementById("assistant-status")?.textContent?.includes(text) === true, none, { timeout: 120_000 });
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(readFileSync(campaign, "utf8")).toBe(before);

      // S30.8: with the option off, the earlier answers are still sent whole.
      await window.uncheck(ENDING);
      model.answer = { content: JSON.stringify({ reply: "Only words.", changes: [] }) };
      await ask("Just talk.");
      expect(sentData().newEnding).toBeUndefined();
      expect(sentBody().messages.some((message) => message.role === "assistant" && message.content.includes("A shorter ending."))).toBe(true);

      // S30.9: every ending has an outcome list, and no other scene has one; setting it is one undo step.
      expect(await window.inputValue(OUTCOME("fallen"))).toBe("loss");
      expect(await window.inputValue(OUTCOME("beacon-lit"))).toBe("win");
      expect(await window.$(`#editor section[data-node-id="town"] select[data-outcome-for]`)).toBeNull();
      expect(await window.$(`#editor section[data-node-id="road-arrive"] select[data-outcome-for]`)).toBeNull();
      expect(await window.$$eval("#editor select[data-outcome-for]", (lists) => lists.every((list) => ["win", "loss", "neutral"].every((value) => Array.from((list as HTMLSelectElement).options).some((option) => option.value === value))))).toBe(true);
      await window.selectOption(OUTCOME("fallen"), "win");
      await dirty(window);
      expect(await window.inputValue(OUTCOME("fallen"))).toBe("win");
      await menu(app, "undo");
      await clean(window);
      expect(await window.inputValue(OUTCOME("fallen"))).toBe("loss");
    } finally {
      await model.stop();
      await app.close();
    }
  });

  it("offers one requirement on one choice, shows it in words, accepts it as one step, and shows and removes every requirement in the editor (S31.1, S31.2, S31.4, S31.5, S31.6, S31.8, S31.9)", { timeout: 900_000 }, async () => {
    const moon = readHollowMoon() as { campaign: { content: { nodes: Record<string, { choices?: { id: string; requirements?: unknown }[] }> } }; strings: Record<string, string> };
    const nodes = moon.campaign.content.nodes;
    const at = (scene: string, id: string): number => nodes[scene]!.choices!.findIndex((choice) => choice.id === id);
    const gold30 = { choice: "rest", needs: [{ variable: "gold", is: "at least", value: 30 }], reason: "The innkeeper wants 30 gold." };
    const answered = (...additions: unknown[]): { content: string } => ({ content: JSON.stringify({ reply: "Here is a requirement.", changes: [], additions }) });
    const TOGGLE = "#assistant-new-requirement";
    const SCENE_ON = "#assistant-new-scene";
    const ENDING_ON = "#assistant-new-ending";
    const CHOICE = (id: string): string => `#assistant-choice-list input[data-choice="${id}"]`;
    const VARIABLE = (name: string): string => `#assistant-variable-list input[data-variable="${name}"]`;
    const REST_AT = `#editor [data-at="/campaign/content/nodes/town/choices/${at("town", "rest")}/labelKey"]`;
    const model = await startFakeModel({ answer: answered(gold30) });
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
      await window.click("#open");
      await window.waitForSelector(`#editor section[data-node-id="town"]`, { timeout: 60_000 });
      const select = async (id: string): Promise<void> => {
        await window.click(`#editor section[data-node-id="${id}"] h2`);
      };
      const chats = (): number => model.requests.filter((request) => request.url.endsWith("/chat/completions")).length;
      const ask = async (message: string): Promise<void> => {
        const before = chats();
        await window.fill("#assistant-message", message);
        await window.click("#assistant-send");
        while (chats() === before) await new Promise((resolve) => setTimeout(resolve, 50));
        await window.waitForSelector("#assistant-send:enabled", { timeout: 60_000 });
      };
      const shown = (): Promise<string> => window.textContent("#assistant-changes").then((text) => text ?? "");
      const sentBody = (): { messages: { role: string; content: string }[] } => model.requests.filter((request) => request.url.endsWith("/chat/completions")).at(-1)!.body as { messages: { role: string; content: string }[] };
      const sentData = (): { requirement?: { choice: string; effects?: unknown[] }; variables?: { name: string }[]; places?: string[]; newEnding?: boolean } => {
        const content = sentBody().messages[1]?.content ?? "";
        return JSON.parse(content.slice(content.indexOf("\n") + 1)) as { requirement?: { choice: string; effects?: unknown[] }; variables?: { name: string }[]; places?: string[]; newEnding?: boolean };
      };
      await select("town");
      await window.click("#assistant-panel summary");
      await window.waitForSelector("#assistant-send:enabled", { timeout: 10_000 });
      const before = readFileSync(campaign, "utf8");

      // S31.1: offered beside the others, all off; the choices without a requirement by label, none chosen; the variables; what is missing is said.
      expect(await window.isVisible(TOGGLE)).toBe(true);
      expect(await window.isChecked(TOGGLE)).toBe(false);
      expect(await window.textContent("#assistant-ask")).toContain("Add a requirement to one choice");
      await window.check(TOGGLE);
      expect(await window.$$eval("#assistant-choice-list input", (boxes) => boxes.length)).toBe(18);
      expect(await window.$$eval("#assistant-choice-list input:checked", (boxes) => boxes.length)).toBe(0);
      expect(await window.textContent("#assistant-choice-list")).toContain("Rest by the fire");
      expect(await window.$(CHOICE("use-potion"))).toBeNull();
      expect(await window.$$eval("#assistant-variable-list input", (boxes) => boxes.length)).toBe(73);
      expect(await window.textContent("#assistant-requirement-missing")).toContain("choice");
      await window.check(CHOICE("rest"));
      expect(await window.textContent("#assistant-requirement-missing")).toContain("variable");
      await window.check(SCENE_ON);
      expect(await window.isChecked(TOGGLE)).toBe(false);
      await window.check(ENDING_ON);
      expect(await window.isChecked(SCENE_ON)).toBe(false);
      await window.check(TOGGLE);
      expect(await window.isChecked(ENDING_ON)).toBe(false);
      expect(await window.$$eval("#assistant-choice-list input:checked", (boxes) => boxes.length)).toBe(0);
      await select("road-arrive");
      expect(await window.isVisible(TOGGLE)).toBe(false);
      await select("fallen");
      expect(await window.isVisible(TOGGLE)).toBe(false);
      await select("town");
      expect(await window.isChecked(TOGGLE)).toBe(false);

      // S31.2: with a choice picked and no variable, the request is the all-off one; with both, it carries the requirement.
      await window.check(TOGGLE);
      await window.check(CHOICE("rest"));
      await ask("Only let the player rest if they have at least 30 gold.");
      expect(sentData().requirement).toBeUndefined();
      await window.check(VARIABLE("gold"));
      expect(await window.textContent("#assistant-requirement-missing")).toBe("");
      await ask("Only let the player rest if they have at least 30 gold.");
      expect(sentData().requirement).toEqual({ choice: "rest" });
      expect(sentData().variables?.map((variable) => variable.name)).toEqual(["gold"]);
      expect(sentData().places).toBeUndefined();

      // S31.4: the proposal shows the choice, the need in words and the reason, and changes nothing.
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      const proposal = await shown();
      expect(proposal).toContain("Rest by the fire");
      expect(proposal).toContain("Gold is at least 30");
      expect(proposal).toContain(gold30.reason);
      expect(proposal).not.toContain("no open choice");
      expect(await window.title()).not.toMatch(/^●/);
      expect(readFileSync(campaign, "utf8")).toBe(before);

      // S31.8: the next message sends the whole earlier answer, and the new answer replaces the proposal.
      model.answer = answered({ ...gold30, needs: [{ variable: "gold", is: "at least", value: 20 }] });
      await ask("Make it 20 gold instead.");
      const earlier = sentBody().messages.filter((message) => message.role === "assistant").at(-1);
      expect(JSON.parse(earlier?.content ?? "{}")).toEqual({ reply: "Here is a requirement.", changes: [], additions: [gold30] });
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      expect(await shown()).toContain("Gold is at least 20");
      expect(await shown()).not.toContain("Gold is at least 30");

      // S31.6: with new text and a requirement, either may be left out, and with both out Accept is not offered.
      model.answer = { content: JSON.stringify({ reply: "Both.", changes: [{ target: "scene.text", text: "A quieter town." }], additions: [gold30] }) };
      await ask("Both, please.");
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      expect(await window.$$eval("#assistant-changes input[data-keep]", (boxes: HTMLInputElement[]) => boxes.filter((box) => box.checked).length)).toBe(2);
      await window.uncheck(KEEP("new-requirement"));
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });
      await window.uncheck(KEEP("scene.text"));
      expect(await window.isDisabled("#assistant-accept")).toBe(true);
      expect(await window.textContent("#assistant-reason")).toContain("Keep at least one");
      await window.check(KEEP("scene.text"));
      await window.check(KEEP("new-requirement"));
      await window.waitForSelector("#assistant-accept:enabled", { timeout: 240_000 });

      // S31.5: Accept is one step: the requirement shows in the editor in words, the option goes off, and one undo gives it all back.
      await window.click("#assistant-accept");
      await dirty(window);
      const words = `#editor section[data-node-id="town"] [data-requirement-for="town/${at("town", "rest")}"]`;
      await window.waitForSelector(words, { timeout: 30_000 });
      expect(await window.textContent(words)).toContain("Gold is at least 30");
      expect(await window.isChecked(TOGGLE)).toBe(false);
      await menu(app, "undo");
      await window.waitForSelector(words, { state: "detached", timeout: 30_000 });
      await clean(window);
      expect(await window.inputValue(REST_AT)).toBe("Rest by the fire");

      // S31.9: the editor says what each requirement is in words, or that it cannot, and takes it off in one step.
      await select("start");
      const buy = `[data-requirement-for="start/${at("start", "buy-arming")}"]`;
      expect(await window.textContent(buy)).toContain("Gold is at least 45");
      expect(await window.$(`[data-requirement-for="start/${at("start", "rest")}"]`)).toBeNull();
      expect(await window.textContent(`[data-requirement-for="town/${at("town", "use-potion")}"]`)).toContain("cannot put");
      expect(await window.textContent(`[data-requirement-for="kiln/${at("kiln", "travel-beacon")}"]`)).toContain(" and ");
      const remove = `#editor section[data-node-id="start"] button[data-remove-requirement="${at("start", "buy-arming")}"]`;
      await window.click(remove);
      await dirty(window);
      await window.waitForSelector(buy, { state: "detached", timeout: 30_000 });
      await menu(app, "undo");
      await window.waitForSelector(buy, { timeout: 30_000 });
      await clean(window);
      expect(await window.textContent(buy)).toContain("Gold is at least 45");
    } finally {
      await model.stop();
      await app.close();
    }
  });
});

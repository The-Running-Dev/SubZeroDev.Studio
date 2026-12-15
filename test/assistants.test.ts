import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ADDRESS, ask, listModels } from "../src/assistant/index.ts";
import { settingsFiles } from "../src/files/settings.ts";
import type { AssistantRequest } from "../src/shared/contract.ts";
import { Assistants, DEFAULT_ASSISTANT_SETTINGS } from "../src/shell/assistants.ts";
import { RecentFiles } from "../src/shell/recent.ts";
import { startFakeModel, type FakeModel } from "./fake-model.ts";

const request: AssistantRequest = {
  context: { campaignTitle: "T", scene: { id: "s", text: "x", choices: [] }, targets: ["scene.text"], neighbours: [] },
  turns: [],
  message: "darker",
};

let folder: string;
let server: FakeModel | null = null;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "studio-assistants-"));
});
afterEach(async () => {
  await server?.stop();
  server = null;
  await rm(folder, { recursive: true, force: true });
});

const path = (): string => join(folder, "settings.json");
const assistants = (): Assistants => new Assistants(settingsFiles(path()), { listModels, ask: (chosen, sent, signal) => ask(chosen, sent, signal) });

describe("assistant settings", () => {
  it("S25.1: with no settings file the choice is the default address and no model", async () => {
    expect(await assistants().settings()).toEqual({ ok: true, value: { address: DEFAULT_ADDRESS, model: null } });
    expect(DEFAULT_ASSISTANT_SETTINGS.address).toBe("http://127.0.0.1:11434/v1");
  });

  it("S25.1: a settings.json without the field still opens, and the choice is kept across a restart", async () => {
    await writeFile(path(), JSON.stringify({ studioSettings: 1, recentFiles: ["a.json"], windowBounds: { x: 1, y: 2, width: 3, height: 4 } }));
    expect(await assistants().settings()).toEqual({ ok: true, value: DEFAULT_ASSISTANT_SETTINGS });
    const saved = await assistants().save({ address: "http://localhost:1234/v1/", model: "qwen2.5:7b" });
    expect(saved).toEqual({ ok: true, value: { address: "http://localhost:1234/v1", model: "qwen2.5:7b" } });
    // A new instance, as after a restart.
    expect(await assistants().settings()).toEqual({ ok: true, value: { address: "http://localhost:1234/v1", model: "qwen2.5:7b" } });
    const file = JSON.parse(await readFile(path(), "utf8")) as Record<string, unknown>;
    expect(file["recentFiles"]).toEqual(["a.json"]);
    expect(file["windowBounds"]).toEqual({ x: 1, y: 2, width: 3, height: 4 });
  });

  it("an assistant field of the wrong shape is ignored and the rest of the settings still open", async () => {
    await writeFile(path(), JSON.stringify({ studioSettings: 1, recentFiles: ["a.json"], assistant: { address: 5 } }));
    expect(await assistants().settings()).toEqual({ ok: true, value: DEFAULT_ASSISTANT_SETTINGS });
    expect((await settingsFiles(path()).readSettings()).recentFiles).toEqual(["a.json"]);
  });

  it("S25.8: an address that is not on this machine is not kept", async () => {
    const refused = await assistants().save({ address: "http://example.com/v1", model: null });
    expect(refused).toEqual({ ok: false, error: { kind: "assistant", error: { kind: "not-local", what: "address" } } });
    await expect(readFile(path(), "utf8")).rejects.toThrow();
  });

  it("leaves a settings file it cannot read as it is", async () => {
    await writeFile(path(), "{ not json");
    const saved = await assistants().save({ address: DEFAULT_ADDRESS, model: "m" });
    expect(saved.ok).toBe(false);
    expect(await readFile(path(), "utf8")).toBe("{ not json");
  });
});

describe("assistant questions", () => {
  it("S25.9: a second question while one waits is busy, and after Cancel a new one can be sent", async () => {
    server = await startFakeModel({ answer: { hang: true } });
    const team = assistants();
    await team.save({ address: server.address, model: "m" });
    const first = team.ask(1, request);
    await expect.poll(() => server!.requests.length).toBe(1);
    expect(await team.ask(1, request)).toEqual({ ok: false, error: { kind: "assistant", error: { kind: "busy" } } });
    expect(server.requests).toHaveLength(1);
    team.cancel(1);
    expect(await first).toEqual({ ok: false, error: { kind: "assistant", error: { kind: "cancelled" } } });
    server.answer = { content: JSON.stringify({ reply: "ok", changes: [] }) };
    expect(await team.ask(1, request)).toEqual({ ok: true, value: { reply: "ok", changes: [] } });
  });

  it("a question given up while the settings are still being read is never sent", async () => {
    server = await startFakeModel();
    const team = assistants();
    await team.save({ address: server.address, model: "m" });
    const asked = team.ask(1, request);
    team.stop(1);
    expect(await asked).toEqual({ ok: false, error: { kind: "assistant", error: { kind: "cancelled" } } });
    expect(server.requests).toHaveLength(0);
  });

  it("each window has its own question, and closing a window gives its question up", async () => {
    server = await startFakeModel({ answer: { hang: true } });
    const team = assistants();
    await team.save({ address: server.address, model: "m" });
    const one = team.ask(1, request);
    const two = team.ask(2, request);
    await expect.poll(() => server!.requests.length).toBe(2);
    team.stop(1);
    expect(await one).toEqual({ ok: false, error: { kind: "assistant", error: { kind: "cancelled" } } });
    team.stop(2);
    expect(await two).toEqual({ ok: false, error: { kind: "assistant", error: { kind: "cancelled" } } });
  });

  it("S25.3: a request over the limit is too-large and nothing is sent", async () => {
    server = await startFakeModel();
    const team = assistants();
    await team.save({ address: server.address, model: "m" });
    const big = { ...request, message: "x".repeat(7000) };
    expect(await team.ask(1, big)).toEqual({ ok: false, error: { kind: "assistant", error: { kind: "too-large" } } });
    expect(await team.ask(1, { nonsense: true })).toEqual({ ok: false, error: { kind: "assistant", error: { kind: "bad-answer", reason: "not-in-form" } } });
    expect(server.requests).toEqual([]);
  });

  it("no model chosen is reported without sending anything", async () => {
    server = await startFakeModel();
    const team = assistants();
    await team.save({ address: server.address, model: null });
    expect(await team.ask(1, request)).toEqual({ ok: false, error: { kind: "assistant", error: { kind: "no-model", model: null } } });
    expect(server.requests).toEqual([]);
  });

  it("S25.1: lists the models of the chosen address", async () => {
    server = await startFakeModel({ models: ["a", "b-cloud", "c"] });
    expect(await assistants().models(1, server.address)).toEqual({ ok: true, value: ["a", "c"] });
  });
});

describe("settings.json shared with the recent files", () => {
  it("keeps both changes when the model is chosen while a recent file is added", async () => {
    server = await startFakeModel();
    const files = settingsFiles(path());
    const team = new Assistants(files, { listModels, ask: (chosen, sent, signal) => ask(chosen, sent, signal) });
    const recent = new RecentFiles(files, () => undefined, "win32");
    for (let round = 0; round < 10; round += 1) {
      const name = `C:\\campaigns\\c${round}.json`;
      await Promise.all([team.save({ address: server.address, model: `m${round}` }), recent.add(name)]);
      const stored = JSON.parse(await readFile(path(), "utf8")) as { recentFiles: string[]; assistant: { model: string } };
      expect(stored.assistant.model).toBe(`m${round}`);
      expect(stored.recentFiles[0]).toBe(name);
    }
  });
});

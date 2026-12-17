// S30: an ending the assistant drafts, below the view: the request, the answer's checks, the proposal and the edit, and the outcome of an ending.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { ask } from "../src/assistant/index.ts";
import { MAX_REQUEST_BYTES, assistantRequest, assistantTargets, proposalOf } from "../src/document/assistant.ts";
import { applyEdit, openCampaign, undo } from "../src/document/index.ts";
import { endingOutcome, setOutcome } from "../src/document/story.ts";
import { addEnding, newEndingId } from "../src/document/story.ts";
import { Playtests } from "../src/engine-host/playtest.ts";
import { checkDocument } from "../src/engine-host/check.ts";
import { loadCampaignSchema } from "../src/engine-host/schema.ts";
import type { AssistantNewEnding, AssistantRequest, AssistantTurn, PortableCampaign } from "../src/shared/contract.ts";
import { startFakeModel, type FakeModel } from "./fake-model.ts";
import { readHollowMoon } from "./support.ts";

const moon = (): PortableCampaign => readHollowMoon() as unknown as PortableCampaign;
interface Node {
  readonly kind: string;
  readonly textKey: string;
  readonly outcome?: string;
  readonly endingId?: string;
  readonly next?: unknown;
  readonly choices?: { id: string; labelKey: string; goto: string }[];
}
const nodesOf = (document: PortableCampaign): Record<string, Node> => (document.campaign.content as { nodes: Record<string, Node> }).nodes;
const choiceScenes = (document: PortableCampaign): string[] => Object.entries(nodesOf(document)).filter(([, node]) => node.kind === "choice").map(([id]) => id);

const rest: AssistantNewEnding = { label: "Rest by the fire", text: "You sit by the fire, and the war goes on without you.", outcome: "neutral" };
const answerWith = (value: unknown) => ({ content: JSON.stringify(value) });

const running: FakeModel[] = [];
const serve = async (...args: Parameters<typeof startFakeModel>): Promise<FakeModel> => {
  const model = await startFakeModel(...args);
  running.push(model);
  return model;
};
afterEach(async () => {
  await Promise.all(running.splice(0).map((model) => model.stop()));
});

describe("the request that allows an ending (S30.2, S30.3)", () => {
  const MESSAGE = "Let the player settle down with the blacksmith's widow and leave the war to others.";
  const baseline = JSON.parse(readFileSync(new URL("./fixtures/assistant-request-bodies-s29.json", import.meta.url), "utf8")) as Record<string, unknown>;
  const build = (id: string, adding: "scene" | "ending" | undefined, turns: readonly AssistantTurn[] = [], variables: readonly string[] = []) => {
    const document = moon();
    const built = assistantRequest(document, id, ["scene.text"], turns, MESSAGE, adding, variables);
    if (!built.ok) throw new Error("too large");
    return built.value.request;
  };

  it("S30.2: with the option off, and with a new scene with and without a variable picked, the body sent is byte for byte the one before this slice sent", async () => {
    const cases: [string, "scene" | undefined, string[]][] = [
      ["off", undefined, []],
      ["scene", "scene", []],
      ["scene-gold", "scene", ["gold"]],
    ];
    for (const [key, adding, variables] of cases) {
      const server = await serve({ answer: answerWith({ reply: "Done.", changes: [], ...(adding === undefined ? {} : { additions: [] }) }) });
      await ask({ address: server.address, model: "fake-model:1b" }, build("town", adding, [], variables), new AbortController().signal);
      expect(JSON.stringify(server.requests.at(-1)?.body), key).toBe(JSON.stringify(baseline[key]));
    }
  });

  it("S30.2: with the ending on, the context says so, lists no places or variables, and fits; picked variables change nothing", () => {
    const request = build("town", "ending");
    expect(request.context.newEnding).toBe(true);
    expect(request.context).not.toHaveProperty("places");
    expect(request.context).not.toHaveProperty("variables");
    expect(new TextEncoder().encode(JSON.stringify(request)).length).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
    expect(JSON.stringify(build("town", "ending", [], ["gold", "weapon"]))).toBe(JSON.stringify(request));
    // Off, the context has no trace of it.
    expect(build("town", undefined).context).not.toHaveProperty("newEnding");
    expect(build("town", "scene").context).not.toHaveProperty("newEnding");
  });

  it("S30.2: where a scene cannot take an addition, the request is the one built without it", () => {
    for (const id of ["road-arrive", "fallen"]) {
      expect(JSON.stringify(build(id, "ending"))).toBe(JSON.stringify(build(id, undefined)));
      expect(build(id, "ending").context).not.toHaveProperty("newEnding");
    }
  });

  it("S30.2: the format requires additions, at most one, with exactly a label, a text and an outcome of win, loss or neutral", async () => {
    const server = await serve({ answer: answerWith({ reply: "Done.", changes: [], additions: [] }) });
    const settings = { address: server.address, model: "m" };
    await ask(settings, build("town", undefined), new AbortController().signal);
    const off = server.requests.at(-1)!.body as { messages: { content: string }[] };
    await ask(settings, build("town", "ending"), new AbortController().signal);
    const on = server.requests.at(-1)!.body as {
      messages: { role: string; content: string }[];
      response_format: { json_schema: { schema: { required: string[]; properties: Record<string, { maxItems?: number; items?: { required: string[]; additionalProperties: boolean; properties: Record<string, { enum?: string[] }> } }> } } };
    };
    const { required, properties } = on.response_format.json_schema.schema;
    expect(required).toEqual(["reply", "changes", "additions"]);
    expect(properties["additions"]?.maxItems).toBe(1);
    expect(properties["additions"]?.items?.required).toEqual(["label", "text", "outcome"]);
    expect(Object.keys(properties["additions"]?.items?.properties ?? {})).toEqual(["label", "text", "outcome"]);
    expect(properties["additions"]?.items?.properties["outcome"]?.enum).toEqual(["win", "loss", "neutral"]);
    expect(properties["additions"]?.items?.additionalProperties).toBe(false);
    expect(on.messages[0]!.content.startsWith(off.messages[0]!.content)).toBe(true);
    expect(on.messages[0]!.content.length).toBeGreaterThan(off.messages[0]!.content.length);
    expect(on.messages[1]!.content).toContain('"newEnding":true');
  });

  it("S30.3: for each of the 37 choice scenes, an earlier exchange that added a 600-byte ending is sent and the request fits", () => {
    const document = moon();
    const ids = choiceScenes(document);
    expect(ids).toHaveLength(37);
    let worst = 0;
    for (const id of ids) {
      const addition: AssistantNewEnding = { label: "Rest", text: "x".repeat(600), outcome: "neutral" };
      const turn: AssistantTurn = { sceneId: id, message: "Add an ending.", answer: { reply: "Here it is.", changes: [], additions: [addition] } };
      const built = assistantRequest(document, id, assistantTargets(document, id), [turn], "Make the ending shorter.", "ending");
      if (!built.ok) throw new Error(`${id} is too large`);
      expect(built.value.request.turns, id).toEqual([turn]);
      worst = Math.max(worst, new TextEncoder().encode(JSON.stringify(built.value.request)).length);
    }
    expect(worst).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
  });

  it("S30.8: an earlier answer with an ending is sent whole whatever the options now", async () => {
    const server = await serve({ answer: answerWith({ reply: "Shorter.", changes: [], additions: [rest] }) });
    const settings = { address: server.address, model: "m" };
    const earlier: AssistantTurn = { sceneId: "town", message: "Add an ending.", answer: { reply: "Added.", changes: [], additions: [rest] } };
    for (const adding of ["ending", "scene", undefined] as const) {
      const document = moon();
      const built = assistantRequest(document, "town", ["scene.text"], [earlier], "Make the ending shorter.", adding);
      if (!built.ok) throw new Error("too large");
      await ask(settings, built.value.request, new AbortController().signal);
      const { messages } = server.requests.at(-1)!.body as { messages: { role: string; content: string }[] };
      expect(messages.map((message) => message.role), String(adding)).toEqual(["system", "user", "user", "assistant", "user"]);
      expect(JSON.parse(messages[3]!.content)).toEqual(earlier.answer);
      expect(messages[4]!.content).toBe("Make the ending shorter.");
    }
  });
});

describe("ask with an ending allowed (S30.7)", () => {
  const base: AssistantRequest = {
    context: { campaignTitle: "Hollow Moon", scene: { id: "town", text: "The town.", choices: [{ id: "a", label: "Go", goto: "road" }] }, targets: ["scene.text"], neighbours: [] },
    turns: [],
    message: "Let the player settle down.",
  };
  const withEnding: AssistantRequest = { ...base, context: { ...base.context, newEnding: true } };
  const withPlaces: AssistantRequest = { ...base, context: { ...base.context, places: ["town", "road"] } };
  const scene = { label: "Search the well", text: "You lower the bucket.", next: [{ label: "Back", goto: "road" }] };

  it("S30.2: an answer with one ending is returned with it, and one with none or an empty list adds nothing", async () => {
    const server = await serve({ answer: answerWith({ reply: "Added.", changes: [], additions: [rest] }) });
    const settings = { address: server.address, model: "m" };
    expect(await ask(settings, withEnding, new AbortController().signal)).toEqual({ ok: true, value: { reply: "Added.", changes: [], additions: [rest] } });
    server.answer = answerWith({ reply: "Nothing.", changes: [], additions: [] });
    expect(await ask(settings, withEnding, new AbortController().signal)).toEqual({ ok: true, value: { reply: "Nothing.", changes: [] } });
    for (const outcome of ["win", "loss"] as const) {
      server.answer = answerWith({ reply: "Added.", changes: [], additions: [{ ...rest, outcome }] });
      expect(await ask(settings, withEnding, new AbortController().signal)).toEqual({ ok: true, value: { reply: "Added.", changes: [], additions: [{ ...rest, outcome }] } });
    }
  });

  it("S30.7: answers that cannot be used say they could not be used and propose nothing", async () => {
    const server = await serve();
    const settings = { address: server.address, model: "m" };
    const cases: [string, unknown, AssistantRequest, string][] = [
      ["an ending with both options off", rest, base, "unknown-target"],
      ["an ending with a new scene allowed", rest, withPlaces, "not-in-form"],
      ["a scene with an ending allowed", scene, withEnding, "not-in-form"],
      ["a scene with one choice and an ending allowed", { ...scene, next: [{ label: "Back", goto: "road" }] }, withEnding, "not-in-form"],
      ["two endings", [rest, { ...rest, label: "Rest again" }], withEnding, "not-in-form"],
      ["an ending with next", { ...rest, next: [{ label: "On", goto: "road" }] }, withEnding, "not-in-form"],
      ["an ending with an empty next", { ...rest, next: [] }, withEnding, "not-in-form"],
      ["an ending with effects", { ...rest, effects: [{ variable: "gold", change: "add", value: 1 }] }, withEnding, "not-in-form"],
      ["an ending with empty effects", { ...rest, effects: [] }, withEnding, "not-in-form"],
      ["no outcome", { label: rest.label, text: rest.text }, withEnding, "not-in-form"],
      ["outcome draw", { ...rest, outcome: "draw" }, withEnding, "not-in-form"],
      ["an empty label", { ...rest, label: "" }, withEnding, "not-in-form"],
      ["a blank label", { ...rest, label: "  " }, withEnding, "not-in-form"],
      ["an empty text", { ...rest, text: "" }, withEnding, "not-in-form"],
      ["a blank text", { ...rest, text: " \n" }, withEnding, "not-in-form"],
      ["null", null, withEnding, "not-in-form"],
    ];
    for (const [name, addition, asked, reason] of cases) {
      server.answer = answerWith({ reply: "x", changes: [], additions: Array.isArray(addition) ? addition : [addition] });
      expect(await ask(settings, asked, new AbortController().signal), name).toEqual({ ok: false, error: { kind: "bad-answer", reason } });
    }
  });
});

describe("proposalOf with a new ending (S30.4 to S30.6)", () => {
  it("S30.4: an ending alone gives a proposal that names the ending, its outcome and the choice, and changes no existing text", () => {
    const document = moon();
    const proposal = proposalOf(document, "town", [], rest);
    if (proposal === null) throw new Error("no proposal");
    expect(proposal.texts).toEqual([]);
    expect(proposal.added).toEqual({ ...rest, sceneId: "ending", choiceId: "choice" });
    expect(JSON.stringify(document)).toBe(JSON.stringify(moon()));
  });

  it("S30.5: accepting is one undo step that gives town a last choice to a new ending, with its outcome and exactly that text", () => {
    const document = moon();
    const campaign = openCampaign("hollow-moon.campaign.json", document, "digest");
    expect(nodesOf(document)["town"]!.choices).toHaveLength(27);
    const proposal = proposalOf(document, "town", [], rest);
    if (proposal === null) throw new Error("no proposal");
    const applied = applyEdit(campaign, proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const next = applied.value.document;
    expect(proposal.edit.label).toBe("Apply the assistant's changes to town");
    expect(applied.value.canUndo).toBe(true);

    const choices = nodesOf(next)["town"]!.choices!;
    expect(choices).toHaveLength(28);
    const last = choices.at(-1)!;
    expect(next.strings[last.labelKey]).toBe(rest.label);
    expect(last.goto).toBe("ending");
    const made = nodesOf(next)["ending"]!;
    expect(made).toMatchObject({ kind: "ending", endingId: "ending", outcome: "neutral" });
    expect(made).not.toHaveProperty("choices");
    expect(made).not.toHaveProperty("next");
    expect(next.strings[made.textKey]).toBe(rest.text);
    expect(Object.hasOwn(document.strings, made.textKey)).toBe(false);
    expect(Object.hasOwn(document.strings, last.labelKey)).toBe(false);

    expect(JSON.stringify(undo(applied.value).document)).toBe(JSON.stringify(document));
    const errors = checkDocument(loadCampaignSchema(), 0, next).findings.filter((finding) => finding.severity === "error");
    expect(errors).toEqual([]);
  }, 120_000);

  it("S30.5: in a playtest, picking the new choice ends the story", async () => {
    const document = moon();
    const proposal = proposalOf(document, "start", [], rest);
    if (proposal === null) throw new Error("no proposal");
    const applied = applyEdit(openCampaign("m.json", document, "d"), proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const playtests = new Playtests();
    const started = await playtests.start(1, 0, applied.value.document, [], "seed");
    if (!started.ok) throw new Error(JSON.stringify(started.error));
    const labelKey = nodesOf(applied.value.document)["start"]!.choices!.at(-1)!.labelKey;
    const choice = started.value.scene.actions.find((action) => action.labelKey === labelKey);
    if (choice === undefined) throw new Error("the new choice is not offered");
    const picked = await playtests.act(1, choice.id);
    if (!picked.ok) throw new Error(JSON.stringify(picked.error));
    expect(picked.value.scene.status).toBe("ended");
  }, 120_000);

  it("S30.5: a second ending takes the next free id, as node id and as endingId", () => {
    const document = moon();
    const first = applyEdit(openCampaign("m.json", document, "d"), proposalOf(document, "town", [], rest)!.edit);
    if (!first.ok) throw new Error("rejected");
    const again = proposalOf(first.value.document, "town", [], rest);
    expect(again?.added?.sceneId).toBe("ending-2");
    expect((again?.added as { choiceId?: string } | null | undefined)?.choiceId).toBe("choice-2");
    const second = applyEdit(first.value, again!.edit);
    if (!second.ok) throw new Error("rejected");
    expect(nodesOf(second.value.document)["ending-2"]?.endingId).toBe("ending-2");
  });

  it("S30.5: from camp the copy checks with no error", () => {
    const document = moon();
    const proposal = proposalOf(document, "camp", [], rest);
    if (proposal === null) throw new Error("no proposal");
    const applied = applyEdit(openCampaign("m.json", document, "d"), proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const before = checkDocument(loadCampaignSchema(), 0, document).findings;
    const after = checkDocument(loadCampaignSchema(), 0, applied.value.document).findings;
    expect(after.filter((finding) => finding.severity === "error")).toEqual([]);
    const warnings = (findings: typeof after): string[] => findings.filter((finding) => finding.severity === "warning").map((finding) => finding.message);
    expect(warnings(after).length).toBe(warnings(before).length + 1);
    const added = warnings(after).filter((message) => !warnings(before).includes(message));
    expect(added).toHaveLength(1);
    expect(added[0]).toContain('Ending "ending" at node "ending" was not shown reachable');
  }, 180_000);

  it("S30.6: text changes and an ending make one edit, and each can be left out", () => {
    const document = moon();
    const campaign = openCampaign("m.json", document, "d");
    const both = proposalOf(document, "town", [{ target: "scene.text", text: "A quieter town." }], rest);
    if (both === null) throw new Error("no proposal");
    const applied = applyEdit(campaign, both.edit);
    if (!applied.ok) throw new Error("rejected");
    expect(applied.value.document.strings[nodesOf(document)["town"]!.textKey]).toBe("A quieter town.");
    expect(nodesOf(applied.value.document)["ending"]).toBeDefined();
    expect(JSON.stringify(undo(applied.value).document)).toBe(JSON.stringify(document));

    const textOnly = proposalOf(document, "town", [{ target: "scene.text", text: "A quieter town." }]);
    expect(textOnly?.added).toBeNull();
    expect(proposalOf(document, "town", [])).toBeNull();
  });

  it("gives no proposal when the scene is not a choice scene, or the ending is not in form", () => {
    const document = moon();
    expect(proposalOf(document, "road-arrive", [], rest)).toBeNull();
    expect(proposalOf(document, "fallen", [], rest)).toBeNull();
    const bad = [
      { ...rest, label: "" },
      { ...rest, text: "  " },
      { ...rest, outcome: "draw" },
      { ...rest, next: [{ label: "x", goto: "town" }] },
      { label: "x", text: "y" },
    ] as unknown as AssistantNewEnding[];
    for (const addition of bad) expect(proposalOf(document, "town", [], addition), JSON.stringify(addition)).toBeNull();
  });
});

describe("the outcome of an ending (S30.9)", () => {
  it("is the declared outcome, neutral where an ending declares none, and null for any other node", () => {
    const document = moon();
    expect(endingOutcome(document, "fallen")).toBe("loss");
    expect(endingOutcome(document, "beacon-lit")).toBe("win");
    expect(endingOutcome(document, "town")).toBeNull();
    expect(endingOutcome(document, "road-arrive")).toBeNull();
    expect(endingOutcome(document, "no-such-node")).toBeNull();
    const nodeId = newEndingId(document);
    const applied = applyEdit(openCampaign("m.json", document, "d"), addEnding(document, nodeId));
    if (!applied.ok) throw new Error("rejected");
    const bare = nodesOf(applied.value.document)[nodeId]!;
    expect(bare.kind).toBe("ending");
    expect(Object.hasOwn(bare, "outcome")).toBe(false);
    expect(endingOutcome(applied.value.document, nodeId)).toBe("neutral");
  });

  it("setOutcome changes only the outcome, in one undo step, and is empty for a node that is not an ending", () => {
    const document = moon();
    const campaign = openCampaign("m.json", document, "d");
    const applied = applyEdit(campaign, setOutcome(document, "fallen", "win"));
    if (!applied.ok) throw new Error("rejected");
    expect(endingOutcome(applied.value.document, "fallen")).toBe("win");
    const expected = JSON.parse(JSON.stringify(document)) as PortableCampaign;
    (nodesOf(expected)["fallen"] as { outcome?: string }).outcome = "win";
    expect(JSON.stringify(applied.value.document)).toBe(JSON.stringify(expected));
    expect(JSON.stringify(undo(applied.value).document)).toBe(JSON.stringify(document));
    expect(setOutcome(document, "town", "win").operations).toEqual([]);
    expect(setOutcome(document, "no-such-node", "win").operations).toEqual([]);
  });
});

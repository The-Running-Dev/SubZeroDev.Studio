// S31: a requirement the assistant proposes on one choice, below the view: the request, the answer's checks, the proposal and the edit,
// and the words and the removal of a requirement in the story editor.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { ask } from "../src/assistant/index.ts";
import { MAX_REQUEST_BYTES, assistantRequest, assistantTargets, choicesToClose, closableChoices, needWords, proposalOf } from "../src/document/assistant.ts";
import { applyEdit, newStoryGraphCampaign, openCampaign, undo } from "../src/document/index.ts";
import { choiceRequirement, removeRequirement } from "../src/document/story.ts";
import { checkDocument } from "../src/engine-host/check.ts";
import { Playtests } from "../src/engine-host/playtest.ts";
import { loadCampaignSchema } from "../src/engine-host/schema.ts";
import type { AssistantNeed, AssistantNewEnding, AssistantNewScene, AssistantRequest, AssistantRequirement, AssistantTurn, PortableCampaign } from "../src/shared/contract.ts";
import { startFakeModel, type FakeModel } from "./fake-model.ts";
import { readHollowMoon } from "./support.ts";

const moon = (): PortableCampaign => readHollowMoon() as unknown as PortableCampaign;
interface Choice {
  readonly id: string;
  readonly labelKey: string;
  readonly goto: string;
  readonly requirements?: unknown;
  readonly requirementFailKey?: string;
  readonly effects?: unknown;
}
interface Node {
  readonly kind: string;
  readonly textKey: string;
  readonly choices?: Choice[];
}
const nodesOf = (document: PortableCampaign): Record<string, Node> => (document.campaign.content as { nodes: Record<string, Node> }).nodes;
const choiceScenes = (document: PortableCampaign): string[] => Object.entries(nodesOf(document)).filter(([, node]) => node.kind === "choice").map(([id]) => id);
const choiceOf = (document: PortableCampaign, scene: string, id: string): Choice => nodesOf(document)[scene]!.choices!.find((choice) => choice.id === id)!;
const answerWith = (value: unknown) => ({ content: JSON.stringify(value) });
const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

const gold30: AssistantRequirement = { choice: "rest", needs: [{ variable: "gold", is: "at least", value: 30 }], reason: "The innkeeper wants 30 gold." };
const message = "Only let the player rest if they have at least 30 gold.";

const running: FakeModel[] = [];
const serve = async (...args: Parameters<typeof startFakeModel>): Promise<FakeModel> => {
  const model = await startFakeModel(...args);
  running.push(model);
  return model;
};
afterEach(async () => {
  await Promise.all(running.splice(0).map((model) => model.stop()));
});

describe("the request that allows a requirement (S31.2, S31.3, S31.8)", () => {
  const baseline = JSON.parse(readFileSync(new URL("./fixtures/assistant-request-bodies-s30.json", import.meta.url), "utf8")) as Record<string, unknown>;
  const build = (adding: Parameters<typeof assistantRequest>[5], variables: readonly string[] = [], turns: readonly AssistantTurn[] = [], scene = "town") => {
    const built = assistantRequest(moon(), scene, ["scene.text"], turns, message, adding, variables);
    if (!built.ok) throw new Error("too large");
    return built.value.request;
  };

  it("S31.2: all options off, a new scene with and without a variable, an ending, and the option with a pick missing send the bodies sent before", async () => {
    const cases: [string, Parameters<typeof assistantRequest>[5], string[], string][] = [
      ["off", undefined, [], "off"],
      ["scene", "scene", [], "scene"],
      ["scene-gold", "scene", ["gold"], "scene-gold"],
      ["ending", "ending", [], "ending"],
      ["no choice picked", undefined, ["gold"], "off"],
      ["no variable picked", { requirementOn: "rest" }, [], "off"],
    ];
    for (const [name, adding, variables, key] of cases) {
      const request = build(adding, variables);
      const server = await serve({ answer: answerWith({ reply: "Done.", changes: [], ...(adding === undefined || (typeof adding === "object" && variables.length === 0) ? {} : { additions: [] }) }) });
      await ask({ address: server.address, model: "fake-model:1b" }, request, new AbortController().signal);
      expect(JSON.stringify(server.requests.at(-1)?.body), name).toBe(JSON.stringify(baseline[key]));
    }
  });

  it("S31.2: with a choice and a variable picked, the campaign data has the requirement and the variable alone", () => {
    const request = build({ requirementOn: "rest" }, ["gold"]);
    expect(request.context.requirement).toEqual({ choice: "rest" });
    expect(request.context.variables?.map((variable) => variable.name)).toEqual(["gold"]);
    expect(request.context).not.toHaveProperty("places");
    expect(request.context).not.toHaveProperty("newEnding");
    const road = build({ requirementOn: "travel-road" }, ["journey_turn"]);
    expect(road.context.requirement?.effects).toEqual([{ variable: "journey_turn", change: "add", value: 1 }]);
  });

  it("S31.2: the format allows one addition, exactly that choice, one need on a picked variable and a reason", async () => {
    const server = await serve({ answer: answerWith({ reply: "Done.", changes: [], additions: [] }) });
    await ask({ address: server.address, model: "m" }, build({ requirementOn: "rest" }, ["gold"]), new AbortController().signal);
    const body = server.requests.at(-1)!.body as {
      messages: { role: string; content: string }[];
      response_format: { json_schema: { schema: { required: string[]; properties: Record<string, { maxItems?: number; items?: unknown }> } } };
    };
    const { required, properties } = body.response_format.json_schema.schema;
    expect(required).toEqual(["reply", "changes", "additions"]);
    expect(properties["additions"]?.maxItems).toBe(1);
    const item = JSON.stringify(properties["additions"]?.items);
    expect(item).toContain('"enum":["rest"]');
    expect(item).toContain('"at least"');
    expect(item).toContain('"at most"');
    expect(item).toContain('"reason"');
    expect(body.messages[1]!.content).toContain('"requirement":{"choice":"rest"}');
  });

  it("S31.3: for all 37 choice scenes, four needs and a 200-byte reason are sent with the exchange and the request fits", () => {
    const document = moon();
    const ids = choiceScenes(document);
    expect(ids).toHaveLength(37);
    const needs: AssistantNeed[] = [
      { variable: "pending_encounter", is: "equal", value: "none" },
      { variable: "location", is: "not equal", value: "town" },
      { variable: "weapon", is: "equal", value: "sword" },
      { variable: "armor", is: "not equal", value: "plate" },
    ];
    const picks = needs.map((need) => need.variable);
    let worst = 0;
    let checked = 0;
    for (const id of ids) {
      const closable = choicesToClose(document, id);
      if (closable.length === 0) continue;
      const addition: AssistantRequirement = { choice: closable[0]!, needs, reason: "x".repeat(200) };
      const turn: AssistantTurn = { sceneId: id, message: "Add a requirement.", answer: { reply: "Here it is.", changes: [], additions: [addition] } };
      const built = assistantRequest(document, id, assistantTargets(document, id), [turn], "Make the reason shorter.", { requirementOn: closable[0]! }, picks);
      if (!built.ok) throw new Error(`${id} is too large`);
      expect(built.value.request.turns, id).toEqual([turn]);
      worst = Math.max(worst, bytes(built.value.request));
      checked++;
    }
    expect(checked).toBeGreaterThan(30);
    expect(worst).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
  });

  it("S31.8: an earlier answer with a requirement is sent whole before the new message whatever the options now", async () => {
    const server = await serve({ answer: answerWith({ reply: "Lower.", changes: [], additions: [{ ...gold30, needs: [{ variable: "gold", is: "at least", value: 20 }] }] }) });
    const earlier: AssistantTurn = { sceneId: "town", message, answer: { reply: "Added.", changes: [], additions: [gold30] } };
    for (const adding of [{ requirementOn: "rest" }, "scene", "ending", undefined] as const) {
      const built = assistantRequest(moon(), "town", ["scene.text"], [earlier], "Make it 20 gold instead.", adding, adding !== undefined && typeof adding === "object" ? ["gold"] : []);
      if (!built.ok) throw new Error("too large");
      await ask({ address: server.address, model: "m" }, built.value.request, new AbortController().signal);
      const { messages } = server.requests.at(-1)!.body as { messages: { role: string; content: string }[] };
      expect(messages.map((entry) => entry.role), JSON.stringify(adding)).toEqual(["system", "user", "user", "assistant", "user"]);
      expect(JSON.parse(messages[3]!.content)).toEqual(earlier.answer);
      expect(messages[4]!.content).toBe("Make it 20 gold instead.");
    }
  });
});

describe("the choices that may get a requirement (S31.1)", () => {
  it("town offers its 18 choices without a requirement, by label; a branch and an ending offer none", () => {
    const document = moon();
    const choices = closableChoices(document, "town");
    expect(nodesOf(document)["town"]!.choices).toHaveLength(27);
    expect(choices).toHaveLength(18);
    expect(choices.find((choice) => choice.id === "rest")?.label).toBe("Rest by the fire");
    expect(choices.some((choice) => choice.id === "use-potion")).toBe(false);
    expect(closableChoices(document, "road-arrive")).toEqual([]);
    expect(closableChoices(document, "fallen")).toEqual([]);
  });

  it("a scene whose every choice has a requirement offers none", () => {
    const document = moon();
    const copy = JSON.parse(JSON.stringify(document)) as PortableCampaign;
    for (const choice of nodesOf(copy)["town"]!.choices!) (choice as { requirements?: unknown }).requirements = { field: "var.gold", operator: "greater_or_equal", value: 1 };
    expect(closableChoices(copy, "town")).toEqual([]);
  });
});

describe("ask with a requirement allowed (S31.7)", () => {
  const base: AssistantRequest = {
    context: {
      campaignTitle: "Hollow Moon",
      scene: { id: "town", text: "The town.", choices: [{ id: "rest", label: "Rest", goto: "town" }] },
      targets: ["scene.text"],
      neighbours: [],
      variables: [
        { name: "gold", label: "Gold", type: "int", min: 0, max: 99 },
        { name: "level", label: "Level", type: "int", min: 1, max: 10 },
        { name: "weapon", label: "Weapon", type: "enum", values: ["none", "sword"] },
        { name: "cleared_road", label: "Cleared road", type: "bool" },
      ],
      requirement: { choice: "rest" },
    } as AssistantRequest["context"],
    turns: [],
    message,
  };
  const off: AssistantRequest = { ...base, context: (({ requirement: _r, variables: _v, ...rest }) => rest)(base.context) };
  const scene: AssistantNewScene = { label: "Search", text: "You look.", next: [{ label: "Back", goto: "town" }] };
  const ending: AssistantNewEnding = { label: "Rest", text: "The end.", outcome: "neutral" };

  it("S31.2: one requirement is returned whole", async () => {
    const server = await serve({ answer: answerWith({ reply: "Added.", changes: [], additions: [gold30] }) });
    expect(await ask({ address: server.address, model: "m" }, base, new AbortController().signal)).toEqual({ ok: true, value: { reply: "Added.", changes: [], additions: [gold30] } });
  });

  it("S31.7: answers that cannot be used say they could not be used", async () => {
    const server = await serve();
    const need = (n: Partial<AssistantNeed>): AssistantNeed => ({ variable: "gold", is: "at least", value: 30, ...n }) as AssistantNeed;
    const withNeeds = (needs: unknown, extra: object = {}) => ({ ...gold30, needs, ...extra });
    const cases: [string, unknown, AssistantRequest][] = [
      ["a requirement with all options off", gold30, off],
      ["a scene", scene, base],
      ["an ending", ending, base],
      ["two requirements", [gold30, gold30], base],
      ["another choice", { ...gold30, choice: "travel-road" }, base],
      ["no needs", withNeeds([]), base],
      ["two needs on gold", withNeeds([need({}), need({ is: "at most", value: 50 })]), base],
      ["a variable not picked", withNeeds([need({ variable: "hp" })]), base],
      ["1.5 gold", withNeeds([need({ value: 1.5 })]), base],
      ["the text 30", withNeeds([need({ value: "30" })]), base],
      ["at least 0 gold", withNeeds([need({ value: 0 })]), base],
      ["at least 11 for level", withNeeds([need({ variable: "level", value: 11 })]), base],
      ["gold equal to 5", withNeeds([need({ is: "equal", value: 5 })]), base],
      ["cleared_road not equal to true", withNeeds([need({ variable: "cleared_road", is: "not equal", value: true })]), base],
      ["weapon at least sword", withNeeds([need({ variable: "weapon", is: "at least", value: "sword" })]), base],
      ["weapon equal to spoon", withNeeds([need({ variable: "weapon", is: "equal", value: "spoon" })]), base],
      ["an empty reason", withNeeds(gold30.needs, { reason: "" }), base],
      ["a blank reason", withNeeds(gold30.needs, { reason: "  " }), base],
      ["an outcome", { ...gold30, outcome: "win" }, base],
      ["effects", { ...gold30, effects: [] }, base],
    ];
    for (const [name, addition, asked] of cases) {
      server.answer = answerWith({ reply: "x", changes: [], additions: Array.isArray(addition) && !name.startsWith("two") ? addition : Array.isArray(addition) ? addition : [addition] });
      const result = await ask({ address: server.address, model: "m" }, asked, new AbortController().signal);
      expect(result.ok, name).toBe(false);
      if (!result.ok) expect(result.error.kind, name).toBe("bad-answer");
    }
  });
});

describe("proposalOf with a requirement (S31.4 to S31.7, S31.10, S31.11)", () => {
  it("S31.4: a requirement for town's rest names the choice, its needs in words and the reason, and changes nothing", () => {
    const document = moon();
    const proposal = proposalOf(document, "town", [], gold30);
    if (proposal === null) throw new Error("no proposal");
    expect(proposal.texts).toEqual([]);
    expect(proposal.added).toMatchObject({ sceneId: "town", label: "Rest by the fire", noneAlwaysOpen: false });
    expect(needWords(document, gold30.needs)).toContain("at least 30");
    expect(JSON.stringify(document)).toBe(JSON.stringify(moon()));
  });

  it("S31.4: a choice that adds to the variable says so, and a scene's only open choice says no choice would be open", () => {
    const document = moon();
    const road: AssistantRequirement = { choice: "travel-road", needs: [{ variable: "journey_turn", is: "at most", value: 5 }], reason: "Too late." };
    const proposal = proposalOf(document, "town", [], road);
    expect(proposal?.added).toMatchObject({ effects: [{ variable: "journey_turn", change: "add", value: 1 }] });
    const quarry = proposalOf(document, "quarry", [], { ...gold30, choice: "travel-road" });
    expect((quarry?.added as { noneAlwaysOpen?: boolean } | undefined)?.noneAlwaysOpen).toBe(true);
    expect((proposalOf(document, "town", [], gold30)?.added as { noneAlwaysOpen?: boolean }).noneAlwaysOpen).toBe(false);
  });

  it("S31.5: accepting is one undo step with the requirement and the reason's key and nothing else", () => {
    const document = moon();
    const proposal = proposalOf(document, "town", [], gold30);
    if (proposal === null) throw new Error("no proposal");
    const applied = applyEdit(openCampaign("m.json", document, "d"), proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const rest = choiceOf(applied.value.document, "town", "rest");
    expect(rest.requirements).toEqual({ field: "var.gold", operator: "greater_or_equal", value: 30 });
    expect(rest.requirementFailKey).toBe("hollow-moon.town.rest.requirementFail");
    expect(applied.value.document.strings["hollow-moon.town.rest.requirementFail"]).toBe(gold30.reason);
    const expected = JSON.parse(JSON.stringify(document)) as PortableCampaign;
    Object.assign(choiceOf(expected, "town", "rest"), { requirements: rest.requirements, requirementFailKey: rest.requirementFailKey });
    (expected.strings as Record<string, string>)["hollow-moon.town.rest.requirementFail"] = gold30.reason;
    expect(JSON.parse(JSON.stringify(applied.value.document))).toEqual(JSON.parse(JSON.stringify(expected)));
    expect(JSON.stringify(undo(applied.value).document)).toBe(JSON.stringify(document));
  });

  it("S31.5: two needs are an all in order; a bool and an enum use equals and not_equals", () => {
    const document = moon();
    const two: AssistantRequirement = {
      choice: "rest",
      needs: [
        { variable: "gold", is: "at least", value: 30 },
        { variable: "weapon", is: "not equal", value: "sword" },
        { variable: "cleared_road", is: "equal", value: true },
      ],
      reason: "Not yet.",
    };
    const applied = applyEdit(openCampaign("m.json", document, "d"), proposalOf(document, "town", [], two)!.edit);
    if (!applied.ok) throw new Error("rejected");
    expect(choiceOf(applied.value.document, "town", "rest").requirements).toEqual({
      all: [
        { field: "var.gold", operator: "greater_or_equal", value: 30 },
        { field: "var.weapon", operator: "not_equals", value: "sword" },
        { field: "var.cleared_road", operator: "equals", value: true },
      ],
    });
  });

  it("S31.5: from start, a playtest with 25 gold shows rest closed with the reason", async () => {
    const document = moon();
    const proposal = proposalOf(document, "start", [], gold30);
    if (proposal === null) throw new Error("no proposal");
    const applied = applyEdit(openCampaign("m.json", document, "d"), proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const playtests = new Playtests();
    const started = await playtests.start(1, 0, applied.value.document, [], "seed");
    if (!started.ok) throw new Error(JSON.stringify(started.error));
    const labelKey = choiceOf(applied.value.document, "start", "rest").labelKey;
    const action = started.value.scene.actions.find((candidate) => candidate.labelKey === labelKey);
    expect(action).toBeDefined();
    expect(action?.available).toBe(false);
    expect(applied.value.document.strings[action?.reasonKey ?? ""]).toBe(gold30.reason);
  }, 120_000);

  it("S31.6: a requirement with new texts is one edit; either may be left out", () => {
    const document = moon();
    const both = proposalOf(document, "town", [{ target: "scene.text", text: "A quieter town." }], gold30);
    const applied = applyEdit(openCampaign("m.json", document, "d"), both!.edit);
    if (!applied.ok) throw new Error("rejected");
    expect(applied.value.document.strings[nodesOf(document)["town"]!.textKey]).toBe("A quieter town.");
    expect(choiceOf(applied.value.document, "town", "rest").requirements).toBeDefined();
    expect(proposalOf(document, "town", [{ target: "scene.text", text: "A quieter town." }])?.added).toBeNull();
    expect(proposalOf(document, "town", [])).toBeNull();
  });

  it("S31.7: handed straight to document, bad requirements give no proposal", () => {
    const document = moon();
    const bad: AssistantRequirement[] = [
      { ...gold30, needs: [] },
      { ...gold30, needs: [{ variable: "gold", is: "at least", value: 1 }, { variable: "gold", is: "at most", value: 9 }] },
      { ...gold30, needs: [{ variable: "gold", is: "at least", value: 1.5 }] },
      { ...gold30, needs: [{ variable: "gold", is: "at least", value: "30" }] },
      { ...gold30, needs: [{ variable: "gold", is: "at least", value: 0 }] },
      { ...gold30, needs: [{ variable: "level", is: "at least", value: 11 }] },
      { ...gold30, needs: [{ variable: "gold", is: "equal", value: 5 }] },
      { ...gold30, needs: [{ variable: "cleared_road", is: "not equal", value: true }] },
      { ...gold30, needs: [{ variable: "weapon", is: "at least", value: "sword" }] },
      { ...gold30, needs: [{ variable: "weapon", is: "equal", value: "spoon" }] },
      { ...gold30, reason: "" },
      { ...gold30, reason: "   " },
      { ...gold30, choice: "use-potion" },
      { ...gold30, choice: "no-such-choice" },
    ];
    for (const addition of bad) expect(proposalOf(document, "town", [], addition), JSON.stringify(addition)).toBeNull();
    expect(proposalOf(document, "road-arrive", [], gold30)).toBeNull();
    expect(proposalOf(document, "fallen", [], gold30)).toBeNull();
  });

  it("S31.10: in a new story whose only variable nothing changes, at least 5 of it is an error the engine names, so the copy does not check", () => {
    const document = JSON.parse(JSON.stringify(newStoryGraphCampaign("s", "S").document)) as PortableCampaign;
    (document.campaign.content as { variables: Record<string, unknown> }).variables["gold"] = { type: "int", initial: 0, min: 0, visible: true, labelKey: "s.var.gold" };
    (document.strings as Record<string, string>)["s.var.gold"] = "Gold";
    const findings = (copy: PortableCampaign) => checkDocument(loadCampaignSchema(), 0, copy).findings.filter((finding) => finding.severity === "error").map((finding) => finding.message);
    const before = findings(document);
    const proposal = proposalOf(document, "start", [], { choice: "choice", needs: [{ variable: "gold", is: "at least", value: 5 }], reason: "Need gold." });
    if (proposal === null) throw new Error("no proposal");
    const applied = applyEdit(openCampaign("s.json", document, "d"), proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const added = findings(applied.value.document).filter((message) => !before.includes(message));
    expect(added.some((message) => message.includes("requirement that can never hold"))).toBe(true);
  }, 120_000);

  it("S31.11: a choice a new scene adds is offered, and the request carries its effects", () => {
    const document = moon();
    const added = proposalOf(document, "town", [], { label: "Pay the toll", effects: [{ variable: "gold", change: "subtract", value: 15 }], text: "You pay.", next: [{ label: "On", goto: "town" }] } as AssistantNewScene);
    if (added === null) throw new Error("no proposal");
    const applied = applyEdit(openCampaign("m.json", document, "d"), added.edit);
    if (!applied.ok) throw new Error("rejected");
    const next = applied.value.document;
    const id = nodesOf(next)["town"]!.choices!.at(-1)!.id;
    expect(choicesToClose(next, "town")).toContain(id);
    const built = assistantRequest(next, "town", ["scene.text"], [], "Only if they can pay.", { requirementOn: id }, ["gold"]);
    if (!built.ok) throw new Error("too large");
    expect(built.value.request.context.requirement).toEqual({ choice: id, effects: [{ variable: "gold", change: "subtract", value: 15 }] });
  });
});

describe("a requirement in the story editor (S31.9)", () => {
  const indexOf = (document: PortableCampaign, scene: string, id: string): number => nodesOf(document)[scene]!.choices!.findIndex((choice) => choice.id === id);

  it("says what the choice needs in words, or that it cannot be put in words, or nothing", () => {
    const document = moon();
    expect(choiceRequirement(document, "start", indexOf(document, "start", "buy-arming"))?.words).toContain("at least 45");
    expect(choiceRequirement(document, "town", indexOf(document, "town", "use-potion"))?.words).toBeNull();
    expect(choiceRequirement(document, "start", indexOf(document, "start", "rest"))).toBeNull();
    const beacon = choiceRequirement(document, "kiln", indexOf(document, "kiln", "travel-beacon"));
    expect(beacon?.words?.split(" and ")).toHaveLength(3);
  });

  it("116 of the 154 requirements of Hollow Moon are in words", () => {
    const document = moon();
    let all = 0;
    let words = 0;
    for (const [scene, node] of Object.entries(nodesOf(document))) {
      (node.choices ?? []).forEach((choice, index) => {
        if (choice.requirements === undefined) return;
        all++;
        if (choiceRequirement(document, scene, index)?.words !== null) words++;
      });
    }
    expect([all, words]).toEqual([154, 116]);
  });

  it("removing takes requirements and requirementFailKey off in one undo step", () => {
    const document = moon();
    const index = indexOf(document, "start", "buy-arming");
    const applied = applyEdit(openCampaign("m.json", document, "d"), removeRequirement(openCampaign("m.json", document, "d"), "start", index));
    if (!applied.ok) throw new Error("rejected");
    const choice = choiceOf(applied.value.document, "start", "buy-arming");
    expect(choice).not.toHaveProperty("requirements");
    expect(choice).not.toHaveProperty("requirementFailKey");
    const expected = JSON.parse(JSON.stringify(document)) as PortableCampaign;
    delete (choiceOf(expected, "start", "buy-arming") as { requirements?: unknown }).requirements;
    delete (choiceOf(expected, "start", "buy-arming") as { requirementFailKey?: unknown }).requirementFailKey;
    expect(JSON.parse(JSON.stringify(applied.value.document))).toEqual(JSON.parse(JSON.stringify({ ...expected, strings: document.strings })));
    expect(JSON.stringify(undo(applied.value).document)).toBe(JSON.stringify(document));
  });

  it("removing a requirement Studio wrote also removes the text Studio wrote for it", () => {
    const document = moon();
    const added = applyEdit(openCampaign("m.json", document, "d"), proposalOf(document, "town", [], gold30)!.edit);
    if (!added.ok) throw new Error("rejected");
    const index = indexOf(added.value.document, "town", "rest");
    const removed = applyEdit(added.value, removeRequirement(added.value, "town", index));
    if (!removed.ok) throw new Error("rejected");
    expect(Object.hasOwn(removed.value.document.strings, "hollow-moon.town.rest.requirementFail")).toBe(false);
    expect(JSON.stringify(removed.value.document)).toBe(JSON.stringify(document));
  });
});

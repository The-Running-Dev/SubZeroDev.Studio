// S29: variables for a drafted scene, in the document layer: what the request says of them and how each effect becomes an engine operation.
import { describe, expect, it } from "vitest";
import { MAX_REQUEST_BYTES, assistantRequest, assistantTargets, assistantVariables, proposalOf } from "../src/document/assistant.ts";
import { applyEdit, openCampaign, undo } from "../src/document/index.ts";
import { checkDocument } from "../src/engine-host/check.ts";
import { loadCampaignSchema } from "../src/engine-host/schema.ts";
import type { AssistantEffect, AssistantNewScene, AssistantTurn, PortableCampaign } from "../src/shared/contract.ts";
import { readHollowMoon } from "./support.ts";

const moon = (): PortableCampaign => readHollowMoon() as unknown as PortableCampaign;
const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;
interface Node {
  readonly kind: string;
  readonly choices?: { id: string; labelKey: string; goto: string; effects?: unknown[] }[];
}
const nodesOf = (document: PortableCampaign): Record<string, Node> => (document.campaign.content as { nodes: Record<string, Node> }).nodes;
const choiceScenes = (document: PortableCampaign): string[] => Object.entries(nodesOf(document)).filter(([, node]) => node.kind === "choice").map(([id]) => id);

const effect = (variable: string, change: AssistantEffect["change"], value: AssistantEffect["value"]): AssistantEffect => ({ variable, change, value });
const scene = (own: readonly AssistantEffect[] | undefined, way: readonly AssistantEffect[] | undefined): AssistantNewScene => ({
  label: "Search the old well",
  ...(own === undefined ? {} : { effects: own }),
  text: "You lower the bucket. Something heavy catches the rope.",
  next: [{ label: "Pull it up", ...(way === undefined ? {} : { effects: way }), goto: "town" }],
});

describe("the variables the assistant may offer (S29.1)", () => {
  it("lists all 73 of Hollow Moon in campaign order, with the label where there is one, the type, and the limits", () => {
    const variables = assistantVariables(moon());
    expect(variables).toHaveLength(73);
    expect(variables.filter((variable) => variable.type === "bool")).toHaveLength(38);
    expect(variables.filter((variable) => variable.type === "int")).toHaveLength(25);
    expect(variables.filter((variable) => variable.type === "enum")).toHaveLength(10);
    expect(variables.filter((variable) => variable.label === undefined)).toHaveLength(20);
    const names = Object.keys((moon().campaign.content as { variables: Record<string, unknown> }).variables);
    expect(variables.map((variable) => variable.name)).toEqual(names);
    expect(variables.find((variable) => variable.name === "gold")).toEqual({ name: "gold", label: "Gold", type: "int", min: 0 });
    expect(variables.find((variable) => variable.name === "weapon")?.values).toEqual(["debtfang", "wickblade", "sword", "arming", "cleaver", "moonsteel"]);
    expect(variables.find((variable) => variable.name === "hp")).toMatchObject({ type: "int", min: 0, max: 236 });
  });

  it("leaves out an enum with no values and any type it does not know", () => {
    const document = moon();
    const content = document.campaign.content as unknown as { variables: Record<string, unknown> };
    content.variables["empty_enum"] = { type: "enum", initial: "", values: [], visible: false, labelKey: "x" };
    content.variables["odd"] = { type: "string", initial: "", visible: false, labelKey: "x" };
    const names = assistantVariables(document).map((variable) => variable.name);
    expect(names).not.toContain("empty_enum");
    expect(names).not.toContain("odd");
    expect(names).toHaveLength(73);
  });
});

describe("the request that names variables (S29.2, S29.3)", () => {
  const ask = (id: string, variables: readonly string[], turns: readonly AssistantTurn[] = [], adding: "scene" | "ending" | null = "scene") => {
    const built = assistantRequest(moon(), id, ["scene.text"], turns, "Let the player pay for a drink.", adding ?? undefined, variables);
    if (!built.ok) throw new Error("too large");
    return built.value;
  };

  it("with none picked, is the request S28 sent", () => {
    const none = ask("town", []);
    expect(JSON.stringify(none.request)).not.toContain("variables");
    expect(JSON.stringify(none.request)).toBe(JSON.stringify(ask("town", [], [], "scene").request));
  });

  it("with item_potion and gold picked, lists them in campaign order with name, label, type and minimum, within 6,000 bytes", () => {
    const { request } = ask("town", ["gold", "item_potion"]);
    const names = Object.keys((moon().campaign.content as { variables: Record<string, unknown> }).variables);
    expect(names.indexOf("gold")).toBeLessThan(names.indexOf("item_potion"));
    expect(request.context.variables).toEqual([
      { name: "gold", label: "Gold", type: "int", min: 0 },
      { name: "item_potion", label: "Red draught", type: "int", min: 0 },
    ]);
    expect(bytes(request)).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
  });

  it("names at most four, and none without a new scene or for a name the campaign does not have", () => {
    const five = ask("town", ["gold", "hp", "weapon", "armor", "location"]);
    expect(five.request.context.variables).toHaveLength(4);
    expect(ask("town", ["gold"], [], null).request.context).not.toHaveProperty("variables");
    expect(ask("town", ["nothing-like-it"]).request.context).not.toHaveProperty("variables");
    expect(ask("road-arrive", ["gold"]).request.context).not.toHaveProperty("variables");
  });

  it("S29.3: for each of the 37 choice scenes, four of the longest entries and an earlier answer with 3 choices each subtracting 100 potions, fits in 6,000 bytes", () => {
    const document = moon();
    for (const id of choiceScenes(document)) {
      const addition: AssistantNewScene = {
        label: "l".repeat(40),
        effects: Array.from({ length: 3 }, () => effect("item_potion", "subtract", 100)),
        text: "t".repeat(600),
        next: ["a", "b", "c"].map((letter) => ({ label: letter.repeat(40), effects: Array.from({ length: 3 }, () => effect("item_potion", "subtract", 100)), goto: id })),
      };
      const turn: AssistantTurn = { sceneId: id, message: "Add a scene.", answer: { reply: "Here it is.", changes: [], additions: [addition] } };
      const built = assistantRequest(document, id, assistantTargets(document, id), [turn], "Make the new scene shorter.", "scene", ["pending_encounter", "location", "weapon", "armor"]);
      if (!built.ok) throw new Error(`${id} is too large`);
      expect(built.value.request.turns, id).toEqual([turn]);
      expect(bytes(built.value.request), id).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
    }
  });

  it("S29.3: where the variables do not fit, nothing is built", () => {
    const document = moon();
    const content = document.campaign.content as unknown as { variables: Record<string, { values?: string[] }> };
    content.variables["weapon"]!.values = Array.from({ length: 400 }, (_, index) => `value-number-${index}`);
    const built = assistantRequest(document, "town", ["scene.text"], [], "Add a scene.", "scene", ["weapon"]);
    expect(built.ok).toBe(false);
  });
});

describe("proposalOf with effects (S29.5)", () => {
  const well = scene([effect("gold", "subtract", 15), effect("item_potion", "add", 1)], undefined);

  it("accepting is one undo step; the new choice has exactly the engine operations, the way on has no effects field, and the engine's checks are clean", () => {
    const document = moon();
    const campaign = openCampaign("m.json", document, "d");
    const proposal = proposalOf(document, "town", [], well);
    if (proposal === null) throw new Error("no proposal");
    const applied = applyEdit(campaign, proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const next = applied.value.document;
    const last = nodesOf(next)["town"]!.choices!.at(-1)!;
    expect(last.effects).toEqual([
      { op: "decrement", var: "gold", by: 15 },
      { op: "increment", var: "item_potion", by: 1 },
    ]);
    const made = nodesOf(next)[last.goto]!;
    for (const way of made.choices!) expect(way).not.toHaveProperty("effects");
    expect(Object.keys(last)).toEqual(expect.arrayContaining(["id", "labelKey", "goto", "effects"]));
    expect(checkDocument(loadCampaignSchema(), 0, next).findings.filter((finding) => finding.severity === "error")).toEqual([]);
    expect(JSON.stringify(undo(applied.value).document)).toBe(JSON.stringify(document));
  });

  it("an enum is set to a value it declares, and a bool to a boolean", () => {
    const document = moon();
    const proposal = proposalOf(document, "town", [], scene([effect("weapon", "set", "cleaver")], [effect("cleared_road", "set", true)]));
    if (proposal === null) throw new Error("no proposal");
    const applied = applyEdit(openCampaign("m.json", document, "d"), proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const last = nodesOf(applied.value.document)["town"]!.choices!.at(-1)!;
    expect(last.effects).toEqual([{ op: "set", var: "weapon", value: "cleaver" }]);
    const way = nodesOf(applied.value.document)[last.goto]!.choices![0]!;
    expect(way.effects).toEqual([{ op: "set", var: "cleared_road", value: true }]);
  });

  it("an empty list leaves no effects field", () => {
    const document = moon();
    const proposal = proposalOf(document, "town", [], scene([], []));
    const applied = applyEdit(openCampaign("m.json", document, "d"), proposal!.edit);
    if (!applied.ok) throw new Error("rejected");
    const last = nodesOf(applied.value.document)["town"]!.choices!.at(-1)!;
    expect(last).not.toHaveProperty("effects");
  });

  it("S29.7: each of these effects is no proposal", () => {
    const document = moon();
    const bad: AssistantEffect[][] = [
      [effect("nothing-like-it", "add", 1)],
      [effect("gold", "add", 1), effect("gold", "add", 1), effect("gold", "add", 1), effect("gold", "add", 1)],
      [effect("weapon", "add", 1)],
      [effect("gold", "set", 5)],
      [effect("gold", "add", 0)],
      [effect("gold", "add", -5)],
      [effect("gold", "add", 2.5)],
      [effect("gold", "add", 1e21)],
      [effect("gold", "add", "15")],
      [effect("weapon", "set", "banana")],
      [effect("cleared_road", "set", "true")],
      [effect("gold", "multiply" as "add", 2)],
    ];
    for (const list of bad) {
      expect(proposalOf(document, "town", [], scene(list, undefined)), JSON.stringify(list)).toBeNull();
      expect(proposalOf(document, "town", [], scene(undefined, list)), JSON.stringify(list)).toBeNull();
    }
    expect(proposalOf(document, "town", [], scene([effect("gold", "add", 1), effect("gold", "add", 1), effect("gold", "add", 1)], undefined))).not.toBeNull();
  });
});

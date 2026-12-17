// S28: a scene the assistant drafts, in the document layer: when it is allowed, what the request holds, and the one edit it makes.
import { describe, expect, it } from "vitest";
import { MAX_REQUEST_BYTES, assistantRequest, assistantTargets, canAddScene, proposalOf } from "../src/document/assistant.ts";
import { applyEdit, openCampaign, undo } from "../src/document/index.ts";
import { checkDocument } from "../src/engine-host/check.ts";
import { loadCampaignSchema } from "../src/engine-host/schema.ts";
import type { AssistantNewScene, AssistantTurn, PortableCampaign } from "../src/shared/contract.ts";
import { readHollowMoon } from "./support.ts";

const moon = (): PortableCampaign => readHollowMoon() as unknown as PortableCampaign;
const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;
interface Node {
  readonly kind: string;
  readonly textKey: string;
  readonly choices?: { id: string; labelKey: string; goto: string }[];
}
const nodesOf = (document: PortableCampaign): Record<string, Node> => (document.campaign.content as { nodes: Record<string, Node> }).nodes;
const choiceScenes = (document: PortableCampaign): string[] => Object.entries(nodesOf(document)).filter(([, node]) => node.kind === "choice").map(([id]) => id);

const well: AssistantNewScene = {
  label: "Search the old well",
  text: "You lower the bucket. Something heavy catches the rope.",
  next: [
    { label: "Pull it up", goto: "town" },
    { label: "Leave it", goto: "road" },
  ],
};

describe("canAddScene (S28.1)", () => {
  it("is true for a choice scene and false for a branch, an ending and a scene the document does not have", () => {
    const document = moon();
    expect(canAddScene(document, "town")).toBe(true);
    expect(canAddScene(document, "start")).toBe(true);
    expect(canAddScene(document, "road-arrive")).toBe(false);
    expect(canAddScene(document, "fallen")).toBe(false);
    expect(canAddScene(document, "no-such-scene")).toBe(false);
    expect(nodesOf(document)["road-arrive"]?.kind).not.toBe("choice");
    expect(nodesOf(document)["fallen"]?.kind).not.toBe("choice");
    expect(choiceScenes(document)).toHaveLength(37);
  });
});

describe("the request that allows a new scene (S28.2)", () => {
  const build = (id: string, newScene: "scene" | "ending" | undefined, turns: readonly AssistantTurn[] = []) => {
    const document = moon();
    const built = assistantRequest(document, id, ["scene.text"], turns, "Let the player search the old well.", newScene);
    if (!built.ok) throw new Error("too large");
    return built.value;
  };

  it("with the option off or not given, has no places, and is the request S27 sent", () => {
    const off = build("town", undefined);
    const none = build("town", undefined);
    expect(off.request.context).not.toHaveProperty("places");
    expect(JSON.stringify(off.request)).toBe(JSON.stringify(none.request));
    expect(JSON.stringify(off.request)).not.toContain("places");
  });

  it("with it on for town, lists town, start and road, in one request of at most 6,000 bytes, naming cross and barrow among the scenes left out", () => {
    const { request, leftOut } = build("town", "scene");
    expect(request.context.places).toEqual(["town", "start", "road"]);
    expect(bytes(request)).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
    expect(leftOut.sceneIds).toContain("cross");
    expect(leftOut.sceneIds).toContain("barrow");
    expect(request.context.neighbours.map((scene) => scene.id)).toEqual(expect.arrayContaining(["start", "road"]));
  });

  it("with it on for camp, lists only camp", () => {
    expect(build("camp", "scene").request.context.places).toEqual(["camp"]);
  });

  it("lists a linked scene that is a branch only if it is a choice scene or an ending", () => {
    const document = moon();
    const places = build("town", "scene").request.context.places ?? [];
    for (const id of places) expect(["choice", "ending"]).toContain(nodesOf(document)[id]?.kind);
  });

  it("gives a scene that cannot take a new scene no places, even if asked for one", () => {
    expect(build("road-arrive", "scene").request.context).not.toHaveProperty("places");
    expect(build("fallen", "scene").request.context).not.toHaveProperty("places");
  });

  it("S28.3: for each of the 37 choice scenes, with one earlier exchange whose answer adds a 600-byte scene of three choices, the request holds the exchange within the limit", () => {
    const document = moon();
    let worst = 0;
    for (const id of choiceScenes(document)) {
      const addition: AssistantNewScene = {
        label: "l".repeat(40),
        text: "t".repeat(600),
        next: ["a", "b", "c"].map((letter) => ({ label: letter.repeat(40), goto: id })),
      };
      const turn: AssistantTurn = { sceneId: id, message: "Add a scene.", answer: { reply: "Here it is.", changes: [], additions: [addition] } };
      const built = assistantRequest(document, id, assistantTargets(document, id), [turn], "Make the new scene shorter.", "scene");
      if (!built.ok) throw new Error(`${id} is too large`);
      expect(built.value.request.turns, id).toEqual([turn]);
      expect(built.value.leftOut.turns).toBe(0);
      worst = Math.max(worst, bytes(built.value.request));
      expect(bytes(built.value.request), id).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
    }
    expect(worst).toBeGreaterThan(0);
  });

  it("S28.8: an earlier answer with an addition is sent whole whether or not this request allows a new scene", () => {
    const document = moon();
    const turn: AssistantTurn = { sceneId: "town", message: "Add a scene.", answer: { reply: "Here.", changes: [], additions: [well] } };
    for (const allowed of ["scene", undefined] as const) {
      const built = assistantRequest(document, "town", ["scene.text"], [turn], "Make the new scene shorter.", allowed);
      if (!built.ok) throw new Error("too large");
      expect(built.value.request.turns).toEqual([turn]);
    }
  });
});

describe("proposalOf with a new scene (S28.4 to S28.6)", () => {
  const before = (): PortableCampaign => moon();

  it("S28.4: an addition alone gives a proposal that names the new scene, its choices and where each goes, and changes no existing text", () => {
    const document = before();
    const proposal = proposalOf(document, "town", [], well);
    if (proposal === null) throw new Error("no proposal");
    expect(proposal.texts).toEqual([]);
    expect(proposal.added).toEqual({ ...well, sceneId: "scene", choiceId: "choice" });
    expect(JSON.stringify(document)).toBe(JSON.stringify(moon()));
  });

  it("S28.5: accepting is one undo step that gives town a last choice to a new choice scene with exactly that text and those two choices", () => {
    const document = before();
    const campaign = openCampaign("hollow-moon.campaign.json", document, "digest");
    const town = nodesOf(document)["town"]!;
    expect(town.choices).toHaveLength(27);
    const proposal = proposalOf(document, "town", [], well);
    if (proposal === null) throw new Error("no proposal");
    const applied = applyEdit(campaign, proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const next = applied.value.document;
    expect(proposal.edit.label).toBe("Apply the assistant's changes to town");
    expect(applied.value.canUndo).toBe(true);

    const choices = nodesOf(next)["town"]!.choices!;
    expect(choices).toHaveLength(28);
    const last = choices.at(-1)!;
    expect(last.goto).toBe(proposal.added?.sceneId);
    expect(next.strings[last.labelKey]).toBe(well.label);
    const made = nodesOf(next)[last.goto]!;
    expect(made.kind).toBe("choice");
    expect(next.strings[made.textKey]).toBe(well.text);
    expect(made.choices!.map((choice) => [next.strings[choice.labelKey], choice.goto])).toEqual(well.next.map((one) => [one.label, one.goto]));

    // Every new id and key is one the document did not have.
    const ids = [last.goto, last.id, ...made.choices!.map((choice) => choice.id)];
    expect(Object.hasOwn(nodesOf(document), last.goto)).toBe(false);
    expect(town.choices!.map((choice) => choice.id)).not.toContain(last.id);
    expect(new Set(made.choices!.map((choice) => choice.id)).size).toBe(2);
    expect(ids.every((id) => id.length > 0)).toBe(true);
    const newKeys = [last.labelKey, made.textKey, ...made.choices!.map((choice) => choice.labelKey)];
    expect(new Set(newKeys).size).toBe(4);
    for (const key of newKeys) {
      expect(Object.hasOwn(document.strings, key), key).toBe(false);
      expect(Object.hasOwn(next.strings, key), key).toBe(true);
    }

    expect(JSON.stringify(undo(applied.value).document)).toBe(JSON.stringify(document));
    const errors = checkDocument(loadCampaignSchema(), 0, next).findings.filter((finding) => finding.severity === "error");
    expect(errors).toEqual([]);
  });

  it("S28.5: a second scene added later takes the next free id and keys", () => {
    const document = before();
    const first = applyEdit(openCampaign("m.json", document, "d"), proposalOf(document, "town", [], well)!.edit);
    if (!first.ok) throw new Error("rejected");
    const again = proposalOf(first.value.document, "town", [], well);
    expect(again?.added?.sceneId).toBe("scene-2");
    expect((again?.added as { choiceId?: string } | null | undefined)?.choiceId).toBe("choice-2");
  });

  it("S28.6: text changes and an addition make one edit, and each can be left out", () => {
    const document = before();
    const campaign = openCampaign("m.json", document, "d");
    const both = proposalOf(document, "town", [{ target: "scene.text", text: "A quieter town." }], well);
    if (both === null) throw new Error("no proposal");
    expect(both.texts.map((text) => text.target)).toEqual(["scene.text"]);
    expect(both.added?.sceneId).toBe("scene");
    const applied = applyEdit(campaign, both.edit);
    if (!applied.ok) throw new Error("rejected");
    expect(applied.value.document.strings[nodesOf(document)["town"]!.textKey]).toBe("A quieter town.");
    expect(nodesOf(applied.value.document)["scene"]).toBeDefined();
    expect(JSON.stringify(undo(applied.value).document)).toBe(JSON.stringify(document));

    const textOnly = proposalOf(document, "town", [{ target: "scene.text", text: "A quieter town." }]);
    expect(textOnly?.added).toBeNull();
    const kept = applyEdit(campaign, textOnly!.edit);
    if (!kept.ok) throw new Error("rejected");
    expect(Object.keys(nodesOf(kept.value.document))).toHaveLength(Object.keys(nodesOf(document)).length);

    const sceneOnly = proposalOf(document, "town", [], well);
    expect(sceneOnly?.texts).toEqual([]);
    expect(proposalOf(document, "town", [])).toBeNull();
    expect(proposalOf(document, "town", [], undefined)).toBeNull();
  });

  it("gives no proposal when the selected scene is not a choice scene, or a goto names no scene", () => {
    const document = before();
    expect(proposalOf(document, "road-arrive", [], well)).toBeNull();
    expect(proposalOf(document, "fallen", [], well)).toBeNull();
    expect(proposalOf(document, "town", [], { ...well, next: [{ label: "x", goto: "no-such-scene" }] })).toBeNull();
  });

  it("S28.7: an addition without text, with an empty or blank label, with no choice or four, is no proposal", () => {
    const document = before();
    const one = { label: "On", goto: "town" };
    const bad: AssistantNewScene[] = [
      { ...well, text: "" },
      { ...well, text: "   " },
      { ...well, label: "" },
      { ...well, label: " \n" },
      { ...well, next: [] },
      { ...well, next: [one, one, one, one] },
      { ...well, next: [{ label: "", goto: "town" }] },
      { ...well, next: [{ label: "  ", goto: "town" }] },
    ];
    for (const addition of bad) expect(proposalOf(document, "town", [], addition), JSON.stringify(addition)).toBeNull();
    // One to three choices are fine.
    expect(proposalOf(document, "town", [], { ...well, next: [one] })).not.toBeNull();
    expect(proposalOf(document, "town", [], { ...well, next: [one, one, one] })).not.toBeNull();
  });
});

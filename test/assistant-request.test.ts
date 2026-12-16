import { describe, expect, it } from "vitest";
import { MAX_REQUEST_BYTES, assistantRequest, assistantTargets, proposalOf } from "../src/document/assistant.ts";
import { graphs } from "../src/document/graph.ts";
import { applyEdit, openCampaign, undo } from "../src/document/index.ts";
import type { AssistantTurn, PortableCampaign } from "../src/shared/contract.ts";
import { readHollowMoon } from "./support.ts";

const moon = (): PortableCampaign => readHollowMoon() as unknown as PortableCampaign;
const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;
const nodesOf = (document: PortableCampaign) => (document.campaign.content as { nodes: Record<string, { textKey: string; choices?: { id: string; labelKey: string; goto: string }[] }> }).nodes;

describe("assistantRequest", () => {
  it("S25.2: holds the title, the scene, the scenes one edge away and the message, and no string only another scene has", () => {
    const document = moon();
    const built = assistantRequest(document, "quarry-wave", assistantTargets(document, "quarry-wave"), [], "Make it darker");
    if (!built.ok) throw new Error("too large");
    const { request } = built.value;
    expect(request.context.campaignTitle).toBe("Hollow Moon");
    expect(request.context.scene.id).toBe("quarry-wave");
    expect(request.context.scene.text).toBe(document.strings[nodesOf(document)["quarry-wave"]!.textKey]);
    expect(request.message).toBe("Make it darker");
    expect(request.turns).toEqual([]);
    expect(request.context.targets[0]).toBe("scene.text");
    expect(request.context.targets).toContain("choice.use-potion.label");

    const story = graphs(document).find((graph) => graph.kind === "story")!;
    const joined = new Set(story.edges.flatMap((edge) => (edge.from === "quarry-wave" ? [edge.to] : edge.to === "quarry-wave" ? [edge.from] : [])));
    joined.delete("quarry-wave");
    const sent = request.context.neighbours.map((scene) => scene.id);
    expect(new Set([...sent, ...built.value.leftOut.sceneIds])).toEqual(joined);
    expect(sent).toEqual(story.nodes.map((node) => node.id).filter((id) => sent.includes(id)));

    const text = JSON.stringify(request);
    const near = new Set(["quarry-wave", ...joined]);
    let checked = 0;
    for (const [id, node] of Object.entries(nodesOf(document))) {
      if (near.has(id)) continue;
      const own = document.strings[node.textKey];
      if (own === undefined || own.length < 20) continue;
      expect(text).not.toContain(own);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(50);
  });

  it("S25.3: every Hollow Moon scene is at most 6,000 bytes, or too-large and nothing is built; what was left out is named", () => {
    const document = moon();
    let leftOut = 0;
    let tooLarge = 0;
    for (const id of Object.keys(nodesOf(document))) {
      const built = assistantRequest(document, id, assistantTargets(document, id), [], "Rewrite this");
      if (!built.ok) {
        expect(built.error.kind).toBe("too-large");
        tooLarge += 1;
        continue;
      }
      expect(bytes(built.value.request)).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
      const story = graphs(document).find((graph) => graph.kind === "story")!;
      const joined = new Set(story.edges.flatMap((edge) => (edge.from === id ? [edge.to] : edge.to === id ? [edge.from] : [])));
      joined.delete(id);
      const sent = built.value.request.context.neighbours.map((scene) => scene.id);
      expect(new Set([...sent, ...built.value.leftOut.sceneIds])).toEqual(joined);
      leftOut += built.value.leftOut.sceneIds.length;
    }
    expect(leftOut).toBeGreaterThan(0);
    expect(tooLarge).toBeGreaterThanOrEqual(0);
  });

  it("S25.3: a scene whose own text passes the limit is too-large", () => {
    const document = moon();
    const key = nodesOf(document)["quarry-wave"]!.textKey;
    const big = { ...document, strings: { ...document.strings, [key]: "x".repeat(MAX_REQUEST_BYTES) } } as PortableCampaign;
    const built = assistantRequest(big, "quarry-wave", assistantTargets(big, "quarry-wave"), [], "Shorten");
    expect(built).toEqual({ ok: false, error: { kind: "too-large" } });
  });

  it("measures bytes, not characters", () => {
    const document = moon();
    const key = nodesOf(document)["quarry-wave"]!.textKey;
    const wide = { ...document, strings: { ...document.strings, [key]: "é".repeat(2900) } } as PortableCampaign;
    const built = assistantRequest(wide, "quarry-wave", assistantTargets(wide, "quarry-wave"), [], "m");
    if (built.ok) expect(bytes(built.value.request)).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
    expect(built.ok).toBe(false);
  });

  it("S27.1: the later request holds the earlier exchanges of the selected scene, whole and in order, and none of another scene", () => {
    const document = moon();
    const turn = (n: number, sceneId = "quarry-wave"): AssistantTurn => ({ sceneId, message: `ask ${n}`, answer: { reply: `ok ${n}`, changes: [{ target: "scene.text", text: `new ${n}` }] } });
    const built = assistantRequest(document, "quarry-wave", assistantTargets(document, "quarry-wave"), [turn(1), turn(2, "elsewhere"), turn(3)], "now");
    if (!built.ok) throw new Error("too large");
    expect(built.value.request.turns).toEqual([turn(1), turn(3)]);
    expect(built.value.request.message).toBe("now");
    expect(built.value.leftOut.turns).toBe(0);
    expect(JSON.stringify(built.value.request)).not.toContain("ask 2");
  });

  it("S27.2: for every Hollow Moon scene the request holds one earlier exchange with 600 bytes of new text, within the limit", () => {
    const document = moon();
    const earlier: AssistantTurn = { sceneId: "", message: "Make this more tense.", answer: { reply: "Here is a tenser scene.", changes: [{ target: "scene.text", text: "t".repeat(600) }] } };
    let linkedLeftOut = 0;
    for (const id of Object.keys(nodesOf(document))) {
      const turn = { ...earlier, sceneId: id };
      const built = assistantRequest(document, id, assistantTargets(document, id), [turn], "Make it shorter.");
      if (!built.ok) throw new Error(`${id} is too large`);
      expect(built.value.request.turns).toEqual([turn]);
      expect(built.value.leftOut.turns).toBe(0);
      expect(bytes(built.value.request)).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
      linkedLeftOut += built.value.leftOut.sceneIds.length;
    }
    expect(linkedLeftOut).toBeGreaterThan(0);
  });

  it("S27.3: exchanges are added newest back until one does not fit: the latest are sent in order, none missing between them, and the rest counted", () => {
    const document = moon();
    const turn = (n: number): AssistantTurn => ({ sceneId: "quarry-wave", message: `ask ${n} ${"m".repeat(400)}`, answer: { reply: `ok ${n}`, changes: [] } });
    const turns = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map(turn);
    const built = assistantRequest(document, "quarry-wave", assistantTargets(document, "quarry-wave"), turns, "now");
    if (!built.ok) throw new Error("too large");
    const kept = built.value.request.turns;
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(15);
    expect(kept).toEqual(turns.slice(-kept.length));
    expect(built.value.leftOut.turns).toBe(15 - kept.length);
    expect(bytes(built.value.request)).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
    // Exchanges come before the linked scenes: with this many, the scenes that do not fit are the ones left out.
    expect(built.value.leftOut.sceneIds.length).toBeGreaterThan(0);
  });

  it("S27.3: an older, shorter exchange is not sent in place of a newer one that does not fit", () => {
    const document = moon();
    const short: AssistantTurn = { sceneId: "quarry-wave", message: "short", answer: { reply: "ok", changes: [] } };
    const long: AssistantTurn = { sceneId: "quarry-wave", message: "x".repeat(MAX_REQUEST_BYTES), answer: { reply: "ok", changes: [] } };
    const built = assistantRequest(document, "quarry-wave", assistantTargets(document, "quarry-wave"), [short, long], "now");
    if (!built.ok) throw new Error("too large");
    expect(built.value.request.turns).toEqual([]);
    expect(built.value.leftOut.turns).toBe(2);
  });

  it("S27.3: linked scenes are added after the exchanges, in document order, each if it fits", () => {
    const document = moon();
    const without = assistantRequest(document, "quarry-wave", assistantTargets(document, "quarry-wave"), [], "now");
    const withOne = assistantRequest(document, "quarry-wave", assistantTargets(document, "quarry-wave"), [{ sceneId: "quarry-wave", message: "a", answer: { reply: "b", changes: [] } }], "now");
    if (!without.ok || !withOne.ok) throw new Error("too large");
    const sent = withOne.value.request.context.neighbours.map((scene) => scene.id);
    const story = graphs(document).find((graph) => graph.kind === "story")!;
    expect(sent).toEqual(story.nodes.map((node) => node.id).filter((id) => sent.includes(id)));
    expect(withOne.value.request.turns).toHaveLength(1);
    expect(new Set([...sent, ...withOne.value.leftOut.sceneIds])).toEqual(new Set([...without.value.request.context.neighbours.map((scene) => scene.id), ...without.value.leftOut.sceneIds]));
  });

  it("gives no target to a string the document uses in more than one place", () => {
    const document = moon();
    const nodes = nodesOf(document);
    const choices = nodes["quarry-wave"]!.choices!;
    const shared = {
      ...document,
      campaign: { ...document.campaign, content: { ...document.campaign.content, nodes: { ...nodes, "quarry-wave": { ...nodes["quarry-wave"], choices: [{ ...choices[0]! }, ...choices.slice(1)] }, start: { ...nodes.start, textKey: nodes["quarry-wave"]!.textKey } } } },
    } as unknown as PortableCampaign;
    const built = assistantRequest(shared, "quarry-wave", assistantTargets(shared, "quarry-wave"), [], "m");
    if (!built.ok) throw new Error("too large");
    expect(built.value.request.context.targets).not.toContain("scene.text");
    expect(built.value.request.context.targets).toContain("choice.use-potion.label");
  });

  it("gives no target to a choice whose id another choice of the scene also has", () => {
    const document = moon();
    const nodes = nodesOf(document);
    const choices = nodes["quarry-wave"]!.choices!;
    const doubled = {
      ...document,
      campaign: { ...document.campaign, content: { ...document.campaign.content, nodes: { ...nodes, "quarry-wave": { ...nodes["quarry-wave"], choices: [...choices, { ...choices[0]! }] } } } },
    } as unknown as PortableCampaign;
    const built = assistantRequest(doubled, "quarry-wave", assistantTargets(doubled, "quarry-wave"), [], "m");
    if (!built.ok) throw new Error("too large");
    expect(built.value.request.context.targets).not.toContain(`choice.${choices[0]!.id}.label`);
    expect(built.value.request.context.targets).toContain("choice.use-potion.label");
  });
});

describe("assistantTargets and the chosen texts (S26.1, S26.2, S26.4, S26.5)", () => {
  it("S26.1: lists the scene text, then each choice label, in document order", () => {
    const document = moon();
    const choices = nodesOf(document)["quarry-wave"]!.choices!;
    expect(assistantTargets(document, "quarry-wave")).toEqual(["scene.text", ...choices.map((choice) => `choice.${choice.id}.label`)]);
    expect(assistantTargets(document, "quarry-wave")).toHaveLength(5);
    expect(assistantTargets(document, "no-such-scene")).toEqual([]);
  });

  it("S26.2: lists as targets only the chosen ones, in the list's order, and still holds the scene's labels", () => {
    const document = moon();
    const labels = nodesOf(document)["quarry-wave"]!.choices!.map((choice) => document.strings[choice.labelKey]);
    const only = assistantRequest(document, "quarry-wave", ["scene.text"], [], "m");
    if (!only.ok) throw new Error("too large");
    expect(only.value.request.context.targets).toEqual(["scene.text"]);
    expect(only.value.request.context.scene.choices.map((choice) => choice.label)).toEqual(labels);
    expect(labels).toHaveLength(4);
    const two = assistantRequest(document, "quarry-wave", ["choice.abandon.label", "scene.text"], [], "m");
    if (!two.ok) throw new Error("too large");
    expect(two.value.request.context.targets).toEqual(["scene.text", "choice.abandon.label"]);
  });

  it("S26.2: a chosen name that is not a target, and one named twice, are not listed", () => {
    const built = assistantRequest(moon(), "quarry-wave", ["scene.title", "scene.text", "scene.text", "choice.nope.label"], [], "m");
    if (!built.ok) throw new Error("too large");
    expect(built.value.request.context.targets).toEqual(["scene.text"]);
  });

  it("S26.4: nothing chosen lists no target and still builds the request", () => {
    const built = assistantRequest(moon(), "quarry-wave", [], [], "What is this scene about?");
    if (!built.ok) throw new Error("too large");
    expect(built.value.request.context.targets).toEqual([]);
    expect(built.value.request.message).toBe("What is this scene about?");
  });

  it("S26.5: a text whose key the document uses twice is not among the targets", () => {
    const document = moon();
    const nodes = nodesOf(document);
    const shared = {
      ...document,
      campaign: { ...document.campaign, content: { ...document.campaign.content, nodes: { ...nodes, start: { ...nodes.start, textKey: nodes["quarry-wave"]!.textKey } } } },
    } as unknown as PortableCampaign;
    expect(assistantTargets(shared, "quarry-wave")).not.toContain("scene.text");
    expect(assistantTargets(shared, "quarry-wave")).toContain("choice.use-potion.label");
  });
});

describe("proposalOf", () => {
  it("S25.4: new text for the scene and one choice shows old and new for both, and accepting changes exactly those two strings in one undo step", () => {
    const document = moon();
    const campaign = openCampaign("hollow-moon.campaign.json", document, "digest");
    const node = nodesOf(document)["quarry-wave"]!;
    const proposal = proposalOf(document, "quarry-wave", [
      { target: "scene.text", text: "The quarry floor shakes." },
      { target: "choice.use-potion.label", text: "Drink the potion" },
    ]);
    if (proposal === null) throw new Error("no proposal");
    expect(proposal.texts).toEqual([
      { target: "scene.text", at: "/campaign/content/nodes/quarry-wave/textKey", before: document.strings[node.textKey], after: "The quarry floor shakes." },
      {
        target: "choice.use-potion.label",
        at: "/campaign/content/nodes/quarry-wave/choices/1/labelKey",
        before: document.strings[node.choices![1]!.labelKey],
        after: "Drink the potion",
      },
    ]);
    expect(proposal.edit.label).toBe("Apply the assistant's changes to quarry-wave");

    const applied = applyEdit(campaign, proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const changed = Object.keys(applied.value.document.strings).filter((key) => applied.value.document.strings[key] !== document.strings[key]);
    expect(changed.sort()).toEqual([node.textKey, node.choices![1]!.labelKey].sort());
    expect(applied.value.document.strings[node.textKey]).toBe("The quarry floor shakes.");
    expect(applied.value.document.strings[node.choices![1]!.labelKey]).toBe("Drink the potion");
    expect(applied.value.canUndo).toBe(true);
    expect(JSON.stringify(undo(applied.value).document)).toBe(JSON.stringify(document));
  });

  it("S26.6: the proposal of the kept changes alone changes exactly those strings, in one undo step", () => {
    const document = moon();
    const campaign = openCampaign("hollow-moon.campaign.json", document, "digest");
    const node = nodesOf(document)["quarry-wave"]!;
    const changes = [
      { target: "scene.text", text: "The quarry floor shakes." },
      { target: "choice.use-potion.label", text: "Drink the potion" },
      { target: "choice.abandon.label", text: "Give up" },
    ];
    const kept = changes.filter((change) => change.target !== "choice.use-potion.label");
    const proposal = proposalOf(document, "quarry-wave", kept);
    if (proposal === null) throw new Error("no proposal");
    expect(proposal.texts.map((text) => text.target)).toEqual(["scene.text", "choice.abandon.label"]);
    const applied = applyEdit(campaign, proposal.edit);
    if (!applied.ok) throw new Error("rejected");
    const abandon = node.choices!.find((choice) => choice.id === "abandon")!;
    const changed = Object.keys(applied.value.document.strings).filter((key) => applied.value.document.strings[key] !== document.strings[key]);
    expect(changed.sort()).toEqual([node.textKey, abandon.labelKey].sort());
    expect(JSON.stringify(undo(applied.value).document)).toBe(JSON.stringify(document));
    expect(proposalOf(document, "quarry-wave", [])).toBeNull();
  });

  it("drops a change whose text is unchanged, and gives null when none remain", () => {
    const document = moon();
    const node = nodesOf(document)["quarry-wave"]!;
    const same = document.strings[node.textKey]!;
    const some = proposalOf(document, "quarry-wave", [
      { target: "scene.text", text: same },
      { target: "choice.abandon.label", text: "Give up" },
    ]);
    expect(some?.texts.map((text) => text.target)).toEqual(["choice.abandon.label"]);
    expect(proposalOf(document, "quarry-wave", [{ target: "scene.text", text: same }])).toBeNull();
    expect(proposalOf(document, "quarry-wave", [])).toBeNull();
  });

  it("S25.7: an unlisted or repeated target gives no proposal", () => {
    const document = moon();
    expect(proposalOf(document, "quarry-wave", [{ target: "scene.title", text: "x" }])).toBeNull();
    expect(proposalOf(document, "quarry-wave", [{ target: "scene.text", text: "x" }, { target: "choice.nope.label", text: "y" }])).toBeNull();
    expect(proposalOf(document, "quarry-wave", [{ target: "scene.text", text: "x" }, { target: "scene.text", text: "y" }])).toBeNull();
    expect(proposalOf(document, "no-such-scene", [{ target: "scene.text", text: "x" }])).toBeNull();
  });
});

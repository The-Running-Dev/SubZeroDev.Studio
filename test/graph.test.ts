import { describe, expect, it } from "vitest";
import { graphs, STORY_GRAPH_ID } from "../src/document/graph.ts";
import { allocatedKeys, applyEdit, openCampaign, setText, undo } from "../src/document/index.ts";
import { addChoice, addScene, newSceneId, removeChoice, removeScene, setGoto } from "../src/document/story.ts";
import type { Edit, OpenCampaign, PortableCampaign } from "../src/shared/contract.ts";
import { readHollowMoon } from "./support.ts";

const hollowMoon = () => readHollowMoon() as unknown as PortableCampaign;
const open = () => openCampaign("hollow-moon.campaign.json", hollowMoon(), "sha-256:disk");

function applied(campaign: OpenCampaign, edit: Edit): OpenCampaign {
  const result = applyEdit(campaign, edit);
  if (!result.ok) throw new Error(`${result.error.kind} at ${result.error.path}`);
  return result.value;
}

type Node = Record<string, unknown> & {
  choices?: { goto: string }[];
  awaits?: { goto: string };
  branches?: { goto: string }[];
  otherwise?: { goto: string };
  transitions?: { goto: string }[];
  goto?: string;
};
const nodesOf = (document: PortableCampaign) => (document.campaign.content as unknown as { nodes: Record<string, Node> }).nodes;

describe("S5.1: the story graph", () => {
  it("has one node per scene and one edge per transition, one to one", () => {
    const document = hollowMoon();
    const projections = graphs(document);
    expect(projections).toHaveLength(1);
    const [story] = projections;
    expect(story?.kind).toBe("story");
    expect(story?.graphId).toBe(STORY_GRAPH_ID);

    const nodes = nodesOf(document);
    expect(story?.nodes.map((node) => node.id)).toEqual(Object.keys(nodes));
    expect(story?.nodes.map((node) => node.at)).toEqual(Object.keys(nodes).map((id) => `/campaign/content/nodes/${id}`));

    const expected: string[] = [];
    for (const [id, node] of Object.entries(nodes)) {
      for (const transition of [...(node.choices ?? []), ...(node.awaits ? [node.awaits] : []), ...(node.branches ?? []), ...(node.otherwise ? [node.otherwise] : []), ...(node.transitions ?? [])])
        expected.push(`${id}->${transition.goto}`);
      if (typeof node.goto === "string") expected.push(`${id}->${node.goto}`);
    }
    const edges = story?.edges.map((edge) => `${edge.from}->${edge.to}`) ?? [];
    expect(edges.toSorted()).toEqual(expected.toSorted());
    // 442 choices, 20 awaits, 191 branches and 46 otherwise: every one an edge.
    expect(edges).toHaveLength(442 + 20 + 191 + 46);
    // Each edge names the goto it stands for, so editing it edits that transition.
    for (const edge of story?.edges ?? []) expect(edge.at.endsWith("/goto")).toBe(true);
  });

  it("is rebuilt from the document: a new scene and a repointed choice show at once", () => {
    let campaign = open();
    campaign = applied(campaign, addScene(campaign.document, "cellar"));
    const edge = graphs(campaign.document)[0]?.edges.find((candidate) => candidate.from === "town");
    if (edge === undefined) throw new Error("town has no edge");
    campaign = applied(campaign, setGoto(campaign.document, edge.at, "cellar"));
    const story = graphs(campaign.document)[0];
    expect(story?.nodes.some((node) => node.id === "cellar")).toBe(true);
    expect(story?.edges.find((candidate) => candidate.at === edge.at)?.to).toBe("cellar");
  });

  it("projects nothing for a campaign of another kind", () => {
    const document = hollowMoon();
    expect(graphs({ ...document, campaign: { ...document.campaign, kindId: "simulation" } } as unknown as PortableCampaign)).toEqual([]);
  });
});

describe("S5.2: adding a scene", () => {
  it("allocates <campaign id>.<node id>.text and its string in the same edit, and undo removes both", () => {
    const opened = open();
    const id = newSceneId(opened.document);
    expect(id).toBe("scene");
    const added = applied(opened, addScene(opened.document, id));
    const node = nodesOf(added.document)[id];
    expect(node).toEqual({ id, kind: "choice", textKey: "hollow-moon.scene.text", choices: [] });
    expect(added.document.strings["hollow-moon.scene.text"]).toBe("");
    expect(added.revision).toBe(1);

    const undone = undo(added);
    expect(nodesOf(undone.document)[id]).toBeUndefined();
    expect(Object.hasOwn(undone.document.strings, "hollow-moon.scene.text")).toBe(false);
    expect(undone.document).toEqual(opened.document);
  });

  it("adds a numeric suffix when the key is taken", () => {
    const opened = open();
    const taken = { ...opened.document, strings: { ...opened.document.strings, "hollow-moon.scene.text": "Someone else's" } };
    const campaign = openCampaign("hollow-moon.campaign.json", taken, "sha-256:disk");
    const added = applied(campaign, addScene(campaign.document, "scene"));
    expect(nodesOf(added.document).scene?.textKey).toBe("hollow-moon.scene.text-2");
    expect(added.document.strings["hollow-moon.scene.text-2"]).toBe("");
    expect(added.document.strings["hollow-moon.scene.text"]).toBe("Someone else's");
  });

  it("names new scenes and choices that are not taken", () => {
    let campaign = open();
    campaign = applied(campaign, addScene(campaign.document, newSceneId(campaign.document)));
    expect(newSceneId(campaign.document)).toBe("scene-2");
    campaign = applied(campaign, addChoice(campaign.document, "scene", "town"));
    campaign = applied(campaign, addChoice(campaign.document, "scene", "start"));
    expect(nodesOf(campaign.document).scene?.choices).toEqual([
      { id: "choice", labelKey: "hollow-moon.scene.choice.label", goto: "town" },
      { id: "choice-2", labelKey: "hollow-moon.scene.choice-2.label", goto: "start" },
    ]);
    expect(campaign.document.strings["hollow-moon.scene.choice-2.label"]).toBe("");
  });
});

describe("S5.3: removing a scene or choice keeps text and keys together", () => {
  it("removes the keys this window allocated with the last scene that references them", () => {
    let campaign = open();
    campaign = applied(campaign, addScene(campaign.document, "cellar"));
    campaign = applied(campaign, addChoice(campaign.document, "cellar", "town"));
    campaign = applied(campaign, setText(campaign.document, "/campaign/content/nodes/cellar/textKey", "A damp cellar."));
    expect([...allocatedKeys(campaign)].toSorted()).toEqual(["hollow-moon.cellar.choice.label", "hollow-moon.cellar.text"]);

    const removed = applied(campaign, removeScene(campaign, "cellar"));
    expect(nodesOf(removed.document).cellar).toBeUndefined();
    expect(Object.hasOwn(removed.document.strings, "hollow-moon.cellar.text")).toBe(false);
    expect(Object.hasOwn(removed.document.strings, "hollow-moon.cellar.choice.label")).toBe(false);
    // One edit: one undo brings the scene and both strings back.
    const back = undo(removed);
    expect(back.document).toEqual(campaign.document);
  });

  it("keeps a key Studio did not allocate", () => {
    const campaign = open();
    const town = nodesOf(campaign.document).town as unknown as { textKey: string; choices: { labelKey: string }[] };
    const removed = applied(campaign, removeScene(campaign, "town"));
    expect(nodesOf(removed.document).town).toBeUndefined();
    expect(removed.document.strings[town.textKey]).toBe(campaign.document.strings[town.textKey]);
    for (const choice of town.choices) expect(Object.hasOwn(removed.document.strings, choice.labelKey)).toBe(true);
    expect(Object.keys(removed.document.strings)).toHaveLength(Object.keys(campaign.document.strings).length);
  });

  it("keeps an allocated key another scene still references", () => {
    let campaign = open();
    campaign = applied(campaign, addScene(campaign.document, "cellar"));
    campaign = applied(campaign, addScene(campaign.document, "attic"));
    // The attic borrows the cellar's text.
    campaign = applied(campaign, { label: "Share text", operations: [{ op: "replace", path: "/campaign/content/nodes/attic/textKey", value: "hollow-moon.cellar.text" }] });
    const removed = applied(campaign, removeScene(campaign, "cellar"));
    expect(Object.hasOwn(removed.document.strings, "hollow-moon.cellar.text")).toBe(true);
  });

  it("forgets an allocation that was undone", () => {
    let campaign = open();
    campaign = applied(campaign, addScene(campaign.document, "cellar"));
    expect(allocatedKeys(undo(campaign)).size).toBe(0);
  });

  it("does not count filling in a missing string as allocating its key", () => {
    const document = hollowMoon();
    const { "hollow-moon.town.text": _town, ...strings } = document.strings;
    let campaign = openCampaign("hollow-moon.campaign.json", { ...document, strings }, "sha-256:disk");
    campaign = applied(campaign, setText(campaign.document, "/campaign/content/nodes/town/textKey", "Filled in."));
    expect(allocatedKeys(campaign).has("hollow-moon.town.text")).toBe(false);
    const removed = applied(campaign, removeScene(campaign, "town"));
    expect(removed.document.strings["hollow-moon.town.text"]).toBe("Filled in.");
  });

  it("removes an allocated choice label with its choice, and keeps an original one", () => {
    let campaign = open();
    const before = nodesOf(campaign.document).town?.choices?.length ?? 0;
    campaign = applied(campaign, addChoice(campaign.document, "town", "start"));
    const removed = applied(campaign, removeChoice(campaign, "town", before));
    expect(nodesOf(removed.document).town?.choices).toHaveLength(before);
    expect(Object.hasOwn(removed.document.strings, "hollow-moon.town.choice.label")).toBe(false);

    const original = nodesOf(campaign.document).town?.choices?.[0] as unknown as { labelKey: string };
    const removedOriginal = applied(campaign, removeChoice(campaign, "town", 0));
    expect(Object.hasOwn(removedOriginal.document.strings, original.labelKey)).toBe(true);
  });
});

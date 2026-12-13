import { describe, expect, it } from "vitest";
import { graphs, STORY_GRAPH_ID } from "../src/document/graph.ts";
import type { GraphProjection, PortableCampaign } from "../src/shared/contract.ts";
import { layoutGraph, layoutToSave, placedFrom } from "../src/ui/graph-layout.ts";
import { readHollowMoon } from "./support.ts";

function projection(nodes: string[], edges: [string, string][]): GraphProjection {
  return {
    kind: "story",
    graphId: STORY_GRAPH_ID,
    nodes: nodes.map((id) => ({ id, label: id, at: `/campaign/content/nodes/${id}` })),
    edges: edges.map(([from, to], index) => ({ from, to, label: "", at: `/campaign/content/nodes/${from}/choices/${index}/goto` })),
  };
}

describe("automatic layout", () => {
  it("puts each node in the column of its distance from the start, rows in projection order", () => {
    const graph = projection(["b", "start", "c", "d"], [["start", "b"], ["start", "c"], ["b", "d"], ["c", "d"]]);
    expect(Object.fromEntries(layoutGraph(graph, "start", new Map()))).toEqual({
      b: { x: 220, y: 0 },
      start: { x: 0, y: 0 },
      c: { x: 220, y: 56 },
      d: { x: 440, y: 0 },
    });
  });

  it("puts nodes the start cannot reach in one column after the last, and ignores edges to missing nodes", () => {
    const graph = projection(["start", "a", "lost", "orphan"], [["start", "a"], ["a", "gone"], ["lost", "orphan"]]);
    const positions = layoutGraph(graph, "start", new Map());
    expect(positions.get("lost")).toEqual({ x: 440, y: 0 });
    expect(positions.get("orphan")).toEqual({ x: 440, y: 56 });
    expect(positions.has("gone")).toBe(false);
  });

  it("keeps a placed node where the author put it and lays out the others as before", () => {
    const graph = projection(["start", "a", "b"], [["start", "a"], ["start", "b"]]);
    const positions = layoutGraph(graph, "start", new Map([["a", { x: 7, y: 9 }]]));
    expect(positions.get("a")).toEqual({ x: 7, y: 9 });
    expect(positions.get("b")).toEqual({ x: 220, y: 56 });
  });

  it("gives every Hollow Moon node a position, and the same one every time", () => {
    const document = readHollowMoon() as unknown as PortableCampaign;
    const [story] = graphs(document);
    if (story === undefined) throw new Error("Hollow Moon has a story graph");
    const first = layoutGraph(story, "start", new Map());
    expect(first.size).toBe(85);
    expect(first.get("start")).toEqual({ x: 0, y: 0 });
    expect([...layoutGraph(story, "start", new Map())]).toEqual([...first]);
  });
});

describe("the layout a save writes", () => {
  it("holds only placed positions of nodes that still exist, under the story graph", () => {
    const graph = projection(["start", "a"], [["start", "a"]]);
    const placed = new Map([["a", { x: 1, y: 2 }], ["removed", { x: 3, y: 4 }]]);
    expect(layoutToSave("hollow-moon", graph, placed)).toEqual({ studioLayout: 1, campaignId: "hollow-moon", graphs: { story: { a: { x: 1, y: 2 } } } });
  });

  it("writes a node named __proto__ as a position", () => {
    const saved = layoutToSave("c", projection(["__proto__"], []), new Map([["__proto__", { x: 1, y: 2 }]]));
    expect(JSON.parse(JSON.stringify(saved)).graphs.story).toEqual(JSON.parse('{"__proto__":{"x":1,"y":2}}'));
    expect(Object.keys(saved.graphs["story"] ?? {})).toEqual(["__proto__"]);
  });

  it("round-trips through placedFrom", () => {
    const layout = layoutToSave("hollow-moon", projection(["a"], []), new Map([["a", { x: 5, y: 6 }]]));
    expect(Object.fromEntries(placedFrom(layout))).toEqual({ a: { x: 5, y: 6 } });
    expect(placedFrom(null).size).toBe(0);
  });
});

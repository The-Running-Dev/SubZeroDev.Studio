// Where the canvas draws each node. A node the author placed keeps its place; every other node is laid
// out automatically, in columns by its distance from the start node. No layout library: the layered
// walk is a few lines, and it is deterministic, so the same campaign always opens the same way.
import { STORY_GRAPH_ID } from "../document/graph.js";
import type { GraphProjection, Layout } from "../shared/contract.js";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export const NODE_WIDTH = 160;
export const NODE_HEIGHT = 36;
const COLUMN = 220;
const ROW = 56;

/**
 * A position for every node of the projection. `placed` positions win; the rest go in columns by
 * breadth-first distance from `startNodeId`, in the projection's node order within a column. Nodes
 * the start cannot reach go in one column after the last.
 */
export function layoutGraph(projection: GraphProjection, startNodeId: string | null, placed: ReadonlyMap<string, Point>): Map<string, Point> {
  const ids = new Set(projection.nodes.map((node) => node.id));
  const next = new Map<string, string[]>();
  for (const edge of projection.edges) {
    if (!ids.has(edge.to)) continue;
    const targets = next.get(edge.from) ?? [];
    targets.push(edge.to);
    next.set(edge.from, targets);
  }
  const depth = new Map<string, number>();
  if (startNodeId !== null && ids.has(startNodeId)) {
    depth.set(startNodeId, 0);
    const queue = [startNodeId];
    for (let index = 0; index < queue.length; index++) {
      const from = queue[index] as string;
      for (const to of next.get(from) ?? []) {
        if (depth.has(to)) continue;
        depth.set(to, (depth.get(from) ?? 0) + 1);
        queue.push(to);
      }
    }
  }
  const unreached = depth.size === 0 ? 0 : Math.max(...depth.values()) + 1;
  const rows = new Map<number, number>();
  const positions = new Map<string, Point>();
  for (const { id } of projection.nodes) {
    const column = depth.get(id) ?? unreached;
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    positions.set(id, placed.get(id) ?? { x: column * COLUMN, y: row * ROW });
  }
  return positions;
}

/** The story graph's placed positions in a layout, for the nodes the projection still has. */
export function placedFrom(layout: Layout | null): Map<string, Point> {
  return new Map(Object.entries(layout?.graphs[STORY_GRAPH_ID] ?? {}));
}

/** The layout a save writes: the campaign id and the position of every node the author placed that still exists. */
export function layoutToSave(campaignId: string, projection: GraphProjection | null, placed: ReadonlyMap<string, Point>): Layout {
  const ids = new Set(projection?.nodes.map((node) => node.id) ?? []);
  const story: Record<string, Point> = {};
  for (const [id, at] of placed) if (ids.has(id)) story[id] = { x: at.x, y: at.y };
  return { studioLayout: 1, campaignId, graphs: projection === null ? {} : { [STORY_GRAPH_ID]: story } };
}

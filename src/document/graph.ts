// Graph projections: the campaign's structure as nodes and edges, rebuilt from the document on every
// revision and never stored. S5 projects story graphs; world graphs and event chains come later.
import type { GraphEdge, GraphNode, GraphProjection, PortableCampaign } from "../shared/contract.js";
import { escapeToken } from "./patch.js";

/** The one graph a story-graph campaign has. Layouts key its positions by this id. */
export const STORY_GRAPH_ID = "story";

export const NODES_POINTER = "/campaign/content/nodes";

/** The code of the one warning a layout sidecar Studio could not wholly use gives. The window keeps it in view until the next save. */
export const LAYOUT_WARNING = "studio-layout";

interface StoryNode {
  readonly textKey?: unknown;
  readonly choices?: readonly { readonly id?: unknown; readonly labelKey?: unknown; readonly goto?: unknown }[];
  readonly awaits?: { readonly result?: unknown; readonly goto?: unknown };
  readonly branches?: readonly { readonly goto?: unknown }[];
  readonly otherwise?: { readonly goto?: unknown };
  readonly transitions?: readonly { readonly weight?: unknown; readonly goto?: unknown }[];
  readonly goto?: unknown;
}

export function graphs(document: PortableCampaign): readonly GraphProjection[] {
  if (document.campaign.kindId !== "story-graph") return [];
  const content = document.campaign.content as { readonly nodes?: Readonly<Record<string, StoryNode>> };
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (const [id, node] of Object.entries(content.nodes ?? {})) {
    const at = `${NODES_POINTER}/${escapeToken(id)}`;
    nodes.push({ id, label: id, at });
    const edge = (goto: unknown, label: string, pointer: string) => {
      if (typeof goto === "string") edges.push({ from: id, to: goto, label, at: pointer });
    };
    node.choices?.forEach((choice, index) => {
      const text = typeof choice.labelKey === "string" ? document.strings[choice.labelKey] : undefined;
      edge(choice.goto, text ?? (typeof choice.id === "string" ? choice.id : `choice ${index + 1}`), `${at}/choices/${index}/goto`);
    });
    if (node.awaits !== undefined) edge(node.awaits.goto, `result ${String(node.awaits.result)}`, `${at}/awaits/goto`);
    node.branches?.forEach((branch, index) => edge(branch.goto, `branch ${index + 1}`, `${at}/branches/${index}/goto`));
    if (node.otherwise !== undefined) edge(node.otherwise.goto, "otherwise", `${at}/otherwise/goto`);
    node.transitions?.forEach((transition, index) => edge(transition.goto, `weight ${String(transition.weight)}`, `${at}/transitions/${index}/goto`));
    edge(node.goto, "", `${at}/goto`);
  }
  return [{ kind: "story", graphId: STORY_GRAPH_ID, nodes, edges }];
}

/**
 * The other campaigns a story graph includes, as the aliases a choice's `goto` names to enter them,
 * each with a label naming the campaign. Not nodes of this graph, so the canvas draws no edge to them.
 */
export function includeTargets(document: PortableCampaign): readonly { readonly alias: string; readonly label: string }[] {
  if (document.campaign.kindId !== "story-graph") return [];
  return (document.campaign.includes ?? []).map((include) => ({
    alias: include.alias,
    label: `${include.alias} (includes "${include.ref.id}" ${include.ref.version})`,
  }));
}

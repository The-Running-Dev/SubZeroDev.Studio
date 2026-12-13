// Opening a campaign's layout: the sidecar's positions for the nodes that still exist, and one
// warning when anything in it had to be ignored. A missing sidecar is the usual case for a campaign
// never opened in Studio, so it gives automatic layout and no warning.
import { graphs, LAYOUT_WARNING } from "../document/graph.js";
import { layoutPath, readLayout } from "../files/layout.js";
import type { FileError, Finding, Layout, PortableCampaign } from "../shared/contract.js";

export interface OpenedLayout {
  readonly layout: Layout | null;
  readonly warning: Finding | null;
}

export async function openLayout(campaignPath: string, document: PortableCampaign): Promise<OpenedLayout> {
  const read = await readLayout(campaignPath);
  if (!read.ok) {
    if (read.error.kind === "not-found") return { layout: null, warning: null };
    return { layout: null, warning: warning(`The layout in ${layoutPath(campaignPath)} was not used (${describe(read.error)}); the graph is laid out automatically.`) };
  }
  const stored = read.value;
  if (stored.campaignId !== document.campaign.id)
    return { layout: null, warning: warning(`The layout in ${layoutPath(campaignPath)} is for campaign ${stored.campaignId}, not ${document.campaign.id}; the graph is laid out automatically.`) };

  const existing = new Map(graphs(document).map((graph) => [graph.graphId, new Set(graph.nodes.map((node) => node.id))]));
  const kept: [string, Record<string, { x: number; y: number }>][] = [];
  const ignored: string[] = [];
  for (const [graphId, positions] of Object.entries(stored.graphs)) {
    const nodes = existing.get(graphId);
    const keep: [string, { x: number; y: number }][] = [];
    for (const [nodeId, at] of Object.entries(positions)) {
      if (nodes?.has(nodeId)) keep.push([nodeId, at]);
      else ignored.push(nodes === undefined ? `${graphId}/${nodeId}` : nodeId);
    }
    if (nodes !== undefined) kept.push([graphId, Object.fromEntries(keep)]);
  }
  const layout: Layout = { studioLayout: 1, campaignId: stored.campaignId, graphs: Object.fromEntries(kept) };
  if (ignored.length === 0) return { layout, warning: null };
  const named = ignored.slice(0, 5).join(", ") + (ignored.length > 5 ? ` and ${ignored.length - 5} more` : "");
  return {
    layout,
    warning: warning(`The layout in ${layoutPath(campaignPath)} places ${ignored.length === 1 ? "a node" : `${ignored.length} nodes`} the campaign no longer has (${named}); ${ignored.length === 1 ? "it was" : "they were"} ignored and the rest laid out automatically.`),
  };
}

function warning(message: string): Finding {
  return { stage: "internal", severity: "warning", code: LAYOUT_WARNING, message, location: null };
}

function describe(error: FileError): string {
  switch (error.kind) {
    case "not-json":
      return `it is not JSON at line ${error.line}, column ${error.column}`;
    case "io":
      return error.code === "UNSUPPORTED_LAYOUT" ? "it is not a layout this version of Studio reads" : `error ${error.code}`;
    case "access-denied":
      return "it could not be read";
    case "busy":
      return "it is in use";
    default:
      return error.kind;
  }
}

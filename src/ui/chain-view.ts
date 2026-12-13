// A simulation's event chains (S16.4): a list of them, and the chosen one on a canvas, step after step.
// Choosing a node opens its event's row form. Positions an author drags to are the window's alone: the
// layout sidecar holds the story graph, and an event chain is laid out again each time it is opened.
import { graphs } from "../document/graph.js";
import type { GraphProjection, OpenCampaign } from "../shared/contract.js";
import { createCanvas } from "./canvas.js";
import { layoutGraph, type Point } from "./graph-layout.js";

export interface ChainElements {
  readonly section: HTMLElement;
  readonly chainList: HTMLSelectElement;
  readonly canvas: SVGSVGElement;
}

export interface ChainView {
  /** Draws the chains of `open`, keeping the chosen chain where it still exists. */
  readonly render: (open: OpenCampaign | null) => void;
  /** Forgets the chosen chain and the nodes moved, for a newly opened campaign. */
  readonly reset: () => void;
}

/** `open(at)` shows the row at `at`, the event a chosen node stands for. */
export function createChainView(elements: ChainElements, open: (at: string) => void): ChainView {
  const { section, chainList } = elements;
  let chainId: string | null = null;
  let selected: string | null = null;
  let current: OpenCampaign | null = null;
  const placed = new Map<string, Map<string, Point>>();
  const canvas = createCanvas(elements.canvas, {
    select(nodeId) {
      selected = nodeId;
      const at = chosen()?.nodes.find((node) => node.id === nodeId)?.at;
      render(current);
      if (at !== undefined) open(at);
    },
    moved(nodeId, at) {
      if (chainId === null) return;
      const positions = placed.get(chainId) ?? new Map<string, Point>();
      positions.set(nodeId, at);
      placed.set(chainId, positions);
      render(current);
    },
  });

  chainList.addEventListener("change", () => {
    chainId = chainList.value;
    selected = null;
    render(current);
  });

  function chains(): readonly GraphProjection[] {
    return current === null ? [] : graphs(current.document).filter((graph) => graph.kind === "event-chain");
  }

  function chosen(): GraphProjection | null {
    return chains().find((graph) => graph.graphId === chainId) ?? null;
  }

  function render(next: OpenCampaign | null): void {
    current = next;
    const projections = chains();
    section.hidden = projections.length === 0;
    if (!projections.some((graph) => graph.graphId === chainId)) chainId = projections[0]?.graphId ?? null;
    const ids = projections.map((graph) => graph.graphId);
    if (JSON.stringify([...chainList.options].map((option) => option.value)) !== JSON.stringify(ids)) chainList.replaceChildren(...ids.map((id) => new Option(id, id)));
    chainList.value = chainId ?? "";
    const graph = chosen();
    if (graph !== null && !graph.nodes.some((node) => node.id === selected)) selected = null;
    canvas.render(graph, graph === null ? new Map() : layoutGraph(graph, graph.nodes[0]?.id ?? null, placed.get(graph.graphId) ?? new Map()), selected);
  }

  return {
    render,
    reset() {
      chainId = null;
      selected = null;
      placed.clear();
    },
  };
}

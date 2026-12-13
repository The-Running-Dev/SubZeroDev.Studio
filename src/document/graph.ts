// Graph projections: the campaign's structure as nodes and edges, rebuilt from the document on every
// revision and never stored: a story-graph campaign's one story graph, and a simulation's event chains.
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
  if (document.campaign.kindId === "simulation") return eventChains(document);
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

const EVENTS_POINTER = "/campaign/content/events";

interface ChainEvent {
  readonly id?: unknown;
  readonly chainId?: unknown;
  readonly chainStep?: unknown;
  readonly automaticOutcome?: Outcome;
  readonly choices?: readonly { readonly outcomes?: readonly { readonly outcome?: Outcome }[] }[];
}

interface Outcome {
  readonly scheduledEvents?: readonly { readonly eventId?: unknown; readonly inWeeks?: unknown }[];
}

/**
 * One projection per event chain, in document order. Its nodes are the chain's events by `chainStep`, then
 * those without one in document order. An edge joins each step to the next, labelled with the next step's
 * number: its `chainStep`, or for a step without one the number the engine gives it, one past the step before.
 * One edge more joins a step to each event of the chain its outcomes schedule.
 */
function eventChains(document: PortableCampaign): readonly GraphProjection[] {
  const content = document.campaign.content as { readonly eventChains?: readonly { readonly id?: unknown }[]; readonly events?: readonly ChainEvent[] };
  const events = (content.events ?? []).map((event, index) => ({ event, at: `${EVENTS_POINTER}/${index}` }));
  const projections: GraphProjection[] = [];
  for (const chain of content.eventChains ?? []) {
    if (typeof chain.id !== "string") continue;
    const steps = events.filter(({ event }) => event.chainId === chain.id && typeof event.id === "string");
    const numbered = steps.filter(({ event }) => typeof event.chainStep === "number").sort((a, b) => (a.event.chainStep as number) - (b.event.chainStep as number));
    const ordered = [...numbered, ...steps.filter(({ event }) => typeof event.chainStep !== "number")];
    const nodes: GraphNode[] = ordered.map(({ event, at }) => ({ id: event.id as string, label: event.id as string, at }));
    const edges: GraphEdge[] = [];
    let number = 0;
    ordered.forEach(({ event, at }, index) => {
      number = typeof event.chainStep === "number" ? event.chainStep : number + 1;
      const before = ordered[index - 1];
      if (before !== undefined) edges.push({ from: before.event.id as string, to: event.id as string, label: String(number), at: `${at}/${typeof event.chainStep === "number" ? "chainStep" : "chainId"}` });
    });
    const ids = new Set(nodes.map((node) => node.id));
    for (const { event, at } of ordered) {
      const scheduled = (outcome: Outcome | undefined, outcomeAt: string) =>
        outcome?.scheduledEvents?.forEach((entry, index) => {
          if (typeof entry.eventId === "string" && ids.has(entry.eventId))
            edges.push({ from: event.id as string, to: entry.eventId, label: `in ${String(entry.inWeeks)} weeks`, at: `${outcomeAt}/scheduledEvents/${index}` });
        });
      scheduled(event.automaticOutcome, `${at}/automaticOutcome`);
      event.choices?.forEach((choice, c) => choice.outcomes?.forEach((outcome, o) => scheduled(outcome.outcome, `${at}/choices/${c}/outcomes/${o}/outcome`)));
    }
    projections.push({ kind: "event-chain", graphId: chain.id, nodes, edges });
  }
  return projections;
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

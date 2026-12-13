// The text a story-graph campaign shows a player, as the fields the window edits: every node's text
// and every choice's label, each named by the JSON Pointer of the key that holds it.
import type { PortableCampaign } from "../shared/contract.js";

export interface TextField {
  /** The JSON Pointer of the key field, which `setText` takes. */
  readonly at: string;
  readonly label: string;
  readonly multiline: boolean;
}

export interface NodeFields {
  readonly nodeId: string;
  readonly fields: readonly TextField[];
}

export function storyTextFields(document: PortableCampaign): readonly NodeFields[] {
  if (document.campaign.kindId !== "story-graph") return [];
  const content = document.campaign.content as { nodes?: Record<string, { textKey?: unknown; choices?: readonly { id: string; labelKey?: unknown }[] }> };
  const nodes = content.nodes ?? {};
  return Object.entries(nodes).map(([nodeId, node]) => {
    const base = `/campaign/content/nodes/${escape(nodeId)}`;
    const fields: TextField[] = [{ at: `${base}/textKey`, label: "Text", multiline: true }];
    (node.choices ?? []).forEach((choice, index) => {
      fields.push({ at: `${base}/choices/${index}/labelKey`, label: `Choice ${choice.id}`, multiline: false });
    });
    return { nodeId, fields };
  });
}

/** The kind of a story-graph node, or null when the document has no such node. */
export function nodeKind(document: PortableCampaign, nodeId: string): string | null {
  const nodes = (document.campaign.content as { nodes?: Record<string, { kind?: unknown }> }).nodes ?? {};
  const kind = Object.hasOwn(nodes, nodeId) ? nodes[nodeId]?.kind : undefined;
  return typeof kind === "string" ? kind : null;
}

/** The text a key field's key stands for, or "" when the field or its string is missing. */
export function textAt(document: PortableCampaign, at: string): string {
  let value: unknown = document;
  for (const token of at.slice(1).split("/").map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))) {
    if (typeof value !== "object" || value === null) return "";
    value = (value as Record<string, unknown>)[token];
  }
  return typeof value === "string" ? (document.strings[value] ?? "") : "";
}

function escape(token: string): string {
  return token.replaceAll("~", "~0").replaceAll("/", "~1");
}

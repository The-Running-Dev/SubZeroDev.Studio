// The form a simulation table's rows are edited in, read from the vendored schema: no DOM, so it is
// unit-tested under Node. A property the schema adds shows in the form without a change here (S12.2).
import type { Edit, PortableCampaign } from "../shared/contract.js";
import { escapeToken, valueAt } from "../document/patch.js";

/** Plain fields edit in place; a nested one (an object, an array or a union) shows read-only until S15. */
export type FieldKind = "text" | "number" | "boolean" | "enum" | "key" | "nested";

export interface FormField {
  readonly name: string;
  readonly kind: FieldKind;
  /** The values an enum field offers, in the schema's order. Empty for every other kind. */
  readonly values: readonly string[];
  readonly required: boolean;
}

type Node = Readonly<Record<string, unknown>>;

const SIMULATION = "simulation";

/** The fields of one row of `tableId`, in the schema's property order. Empty when the schema has no such table. */
export function rowFields(schema: unknown, tableId: string): readonly FormField[] {
  const table = simulationContent(schema)?.properties;
  const items = isNode(table) ? property(table, tableId) : undefined;
  const row = isNode(items) && isNode(items.items) ? resolve(schema, items.items) : undefined;
  if (row === undefined || !isNode(row.properties)) return [];
  const required = new Set(Array.isArray(row.required) ? row.required : []);
  return Object.entries(row.properties).map(([name, node]) => ({ name, required: required.has(name), ...classify(schema, node) }));
}

/** The pointer of `field` in the row at `rowAt`. */
export function fieldAt(rowAt: string, field: FormField): string {
  return `${rowAt}/${escapeToken(field.name)}`;
}

/**
 * Sets a plain field, or removes it when `value` is undefined and the field is optional. A required field
 * given no value is left as it is, so the edit changes nothing.
 */
export function setField(document: PortableCampaign, rowAt: string, field: FormField, value: string | number | boolean | undefined): Edit {
  const at = fieldAt(rowAt, field);
  const present = valueAt(document, at) !== undefined;
  const label = `Set ${field.name}`;
  if (value === undefined) {
    if (field.required || !present) return { label, operations: [] };
    return { label: `Clear ${field.name}`, operations: [{ op: "remove", path: at }] };
  }
  return { label, operations: [{ op: present ? "replace" : "add", path: at, value }] };
}

/** The simulation branch's content definition: what `campaign.content` is when `kindId` is "simulation". */
function simulationContent(schema: unknown): Node | undefined {
  if (!isNode(schema) || !Array.isArray(schema.anyOf)) return undefined;
  for (const branch of schema.anyOf) {
    const body = resolve(schema, branch);
    const campaign = body !== undefined && isNode(body.properties) ? resolve(schema, property(body.properties, "campaign")) : undefined;
    if (campaign === undefined || !isNode(campaign.properties)) continue;
    const kindId = resolve(schema, property(campaign.properties, "kindId"));
    if (kindId?.const === SIMULATION) return resolve(schema, property(campaign.properties, "content"));
  }
  return undefined;
}

function classify(schema: unknown, node: unknown): Pick<FormField, "kind" | "values"> {
  // A localized key is a string by type; the reference to the key definition is what marks it.
  if (isNode(node) && typeof node.$ref === "string" && node.$ref.endsWith("__LocKey")) return { kind: "key", values: [] };
  const resolved = resolve(schema, node);
  if (resolved === undefined) return { kind: "nested", values: [] };
  const values = enumValues(schema, resolved);
  if (values !== null) return { kind: "enum", values };
  if (resolved.type === "string") return { kind: "text", values: [] };
  if (resolved.type === "number" || resolved.type === "integer") return { kind: "number", values: [] };
  if (resolved.type === "boolean") return { kind: "boolean", values: [] };
  return { kind: "nested", values: [] };
}

/** The string values a node allows when it allows only listed strings: an enum, a const, or a union of them. */
function enumValues(schema: unknown, node: Node): readonly string[] | null {
  if (Array.isArray(node.enum)) return node.enum.every((value) => typeof value === "string") ? (node.enum as string[]) : null;
  if (typeof node.const === "string") return [node.const];
  if (!Array.isArray(node.anyOf)) return null;
  const values: string[] = [];
  for (const branch of node.anyOf) {
    const resolved = resolve(schema, branch);
    const listed = resolved === undefined ? null : enumValues(schema, resolved);
    if (listed === null) return null;
    for (const value of listed) if (!values.includes(value)) values.push(value);
  }
  return values;
}

/** Follows `$ref`s into the schema's definitions. Undefined when one does not resolve. */
function resolve(schema: unknown, node: unknown, depth = 0): Node | undefined {
  if (!isNode(node) || depth > 32) return undefined;
  if (typeof node.$ref !== "string") return node;
  const match = /^#\/definitions\/(.+)$/.exec(node.$ref);
  const definitions = isNode(schema) && isNode(schema.definitions) ? schema.definitions : undefined;
  if (match?.[1] === undefined || definitions === undefined) return undefined;
  return resolve(schema, property(definitions, decodeURIComponent(match[1])), depth + 1);
}

function property(node: Node, name: string): unknown {
  return Object.hasOwn(node, name) ? node[name] : undefined;
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

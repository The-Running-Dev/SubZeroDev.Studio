// The forms a simulation's or a world's rows and settings are edited in, read from the vendored schema:
// no DOM, so it is unit-tested under Node. A property or a union variant the schema adds shows in the form without a
// change here (S12.2, S15.1). Objects, arrays, records and unions nest to any depth, following the value
// the document holds, so a recursive definition such as `Condition` is only as deep as the campaign's.
// Nothing here is kind-specific: the kind is the document's, or the caller's, and simulation by default.
import type { Edit, OpenCampaign, PatchOperation, PortableCampaign } from "../shared/contract.js";
import { orphanedKeys, stringPointer } from "../document/keys.js";
import { escapeToken, parsePointer, valueAt } from "../document/patch.js";
import { CONTENT_POINTER, kindTables } from "../document/tables.js";

/** What a schema node is edited as. */
export type FieldKind =
  | "text"
  | "number"
  | "boolean"
  | "enum"
  | "key"
  | "null"
  | "object"
  | "record"
  | "array"
  | "union"
  /** A node the form cannot edit, shown as it is. */
  | "unknown";

export interface FormField {
  readonly name: string;
  readonly kind: FieldKind;
  /** The values an enum field offers, or the labels of a union's variants, in the schema's order. Empty for every other kind. */
  readonly values: readonly string[];
  readonly required: boolean;
  /** The schema node the field's value follows. */
  readonly node: unknown;
}

/**
 * One control of a form, for the value the document holds at `at`. An object's children are its
 * properties, an array's its items, a record's its entries, and a union's the variant the value is.
 */
export interface FormNode extends FormField {
  readonly at: string;
  /** Whether the document holds a value at `at`. An absent optional field still has a node. */
  readonly present: boolean;
  /** For a union, the index of the variant the value is; -1 when it is none of them. */
  readonly variant: number;
  readonly children: readonly FormNode[];
}

type Node = Readonly<Record<string, unknown>>;

const SIMULATION = "simulation";
/** Deeper than any campaign nests; a schema that recurses without a value to follow stops here. */
const MAX_DEPTH = 64;

/** The schema node of one row of `kindId`'s table `tableId`, or undefined when the schema has no such table. */
export function rowNode(schema: unknown, tableId: string, kindId: string = SIMULATION): unknown {
  const table = kindContent(schema, kindId)?.properties;
  const items = isNode(table) ? resolve(schema, property(table, tableId)) : undefined;
  return isNode(items) && isNode(items.items) ? items.items : undefined;
}

/** The fields of one row of `tableId`, in the schema's property order. Empty when the schema has no such table. */
export function rowFields(schema: unknown, tableId: string, kindId: string = SIMULATION): readonly FormField[] {
  return objectFields(schema, rowNode(schema, tableId, kindId));
}

/** The campaign's top-level settings: every property of the kind's content that is not a definition table (S15.4, S14.3). */
export function settingsFields(schema: unknown, kindId: string = SIMULATION): readonly FormField[] {
  const tableIds = new Set<string>(kindTables(kindId));
  return objectFields(schema, kindContent(schema, kindId)).filter((field) => !tableIds.has(field.name));
}

/** The form of the row at `rowAt`: one node per field, each nested as deep as the value is. */
export function rowForm(schema: unknown, document: PortableCampaign, tableId: string, rowAt: string): readonly FormNode[] {
  return rowFields(schema, tableId, document.campaign.kindId).map((field) => formNode(schema, document, field, fieldAt(rowAt, field), 0));
}

/** The form of the campaign's settings. */
export function settingsForm(schema: unknown, document: PortableCampaign): readonly FormNode[] {
  return settingsFields(schema, document.campaign.kindId).map((field) => formNode(schema, document, field, fieldAt(CONTENT_POINTER, field), 0));
}

/** The form's shape without its values: the same string while only values change, so the form need not be rebuilt. */
export function formShape(nodes: readonly FormNode[]): string {
  const shape = (node: FormNode): unknown => [node.at, node.kind, node.present, node.variant, node.values, node.children.map(shape)];
  return JSON.stringify(nodes.map(shape));
}

/** The pointer of `field` in the object at `parentAt`. */
export function fieldAt(parentAt: string, field: Pick<FormField, "name">): string {
  return `${parentAt}/${escapeToken(field.name)}`;
}

/**
 * Sets a plain field, or removes it when `value` is undefined and the field is optional. A required field
 * given no value is left as it is, so the edit changes nothing.
 */
export function setField(document: PortableCampaign, rowAt: string, field: Pick<FormField, "name" | "required">, value: string | number | boolean | undefined): Edit {
  return setValue(document, fieldAt(rowAt, field), field, value);
}

/** `setField` for the value at any pointer. */
export function setValue(document: PortableCampaign, at: string, field: Pick<FormField, "name" | "required">, value: string | number | boolean | undefined): Edit {
  const present = valueAt(document, at) !== undefined;
  const label = `Set ${field.name}`;
  if (value === undefined) {
    if (field.required || !present) return { label, operations: [] };
    return { label: `Clear ${field.name}`, operations: [{ op: "remove", path: at }] };
  }
  return { label, operations: [{ op: present ? "replace" : "add", path: at, value }] };
}

/** The first of `<table>-1`, `<table>-2`… that no row of the table has as its id. */
export function newRowId(document: PortableCampaign, tableId: string): string {
  const rows = valueAt(document, tableAt(tableId));
  const taken = new Set(Array.isArray(rows) ? rows.map((row) => (isNode(row) ? row.id : undefined)) : []);
  for (let suffix = 1; ; suffix++) if (!taken.has(`${tableId}-${suffix}`)) return `${tableId}-${suffix}`;
}

/**
 * Adds a row at the end of `tableId`: the minimum value its schema requires (S15.3), its id unique in
 * the table, and each localized key it requires allocated with an empty string in the same edit.
 */
export function addRow(schema: unknown, document: PortableCampaign, tableId: string): Edit {
  const id = newRowId(document, tableId);
  const keys = keyMaker(document, id);
  const kindId = document.campaign.kindId;
  const minimum = minimumValue(schema, rowNode(schema, tableId, kindId), tableId, keys.make);
  const hasId = rowFields(schema, tableId, kindId).some((field) => field.name === "id");
  const row = hasId && isNode(minimum) ? { ...minimum, id } : minimum;
  // An optional table the campaign leaves out is added with the row in it.
  const add: PatchOperation = Array.isArray(valueAt(document, tableAt(tableId)))
    ? { op: "add", path: `${tableAt(tableId)}/-`, value: row }
    : { op: "add", path: tableAt(tableId), value: [row] };
  return { label: `Add ${tableId} row ${id}`, operations: [add, ...keys.operations()] };
}

/** Removes a row, and the keys this window allocated for it that nothing else references. */
export function removeRow(open: OpenCampaign, tableId: string, index: number): Edit {
  const at = `${tableAt(tableId)}/${index}`;
  const row = valueAt(open.document, at);
  const name = isNode(row) && typeof row.id === "string" && row.id !== "" ? row.id : `${index + 1}`;
  if (row === undefined) return { label: `Remove ${tableId} row ${name}`, operations: [] };
  return { label: `Remove ${tableId} row ${name}`, operations: [{ op: "remove", path: at }, ...orphanedKeys(open, at)] };
}

/** Adds the minimum value of an absent optional field at its pointer. */
export function addValue(schema: unknown, document: PortableCampaign, field: Pick<FormNode, "name" | "node" | "at">): Edit {
  const label = `Add ${field.name}`;
  if (valueAt(document, field.at) !== undefined) return { label, operations: [] };
  return addAt(schema, document, field.at, field.name, field.node, label);
}

/** Adds an item at the end of an array: the minimum value the array's items require. */
export function addItem(schema: unknown, document: PortableCampaign, array: Pick<FormNode, "name" | "node" | "at">): Edit {
  return addAt(schema, document, `${array.at}/-`, array.name, arrayItem(schema, array.node), `Add an item to ${array.name}`);
}

/** Adds a record entry named `name`, unless the record already has one. */
export function addEntry(schema: unknown, document: PortableCampaign, record: Pick<FormNode, "name" | "node" | "at">, name: string): Edit {
  const at = `${record.at}/${escapeToken(name)}`;
  const label = `Add ${name} to ${record.name}`;
  if (name === "" || valueAt(document, at) !== undefined) return { label, operations: [] };
  return addAt(schema, document, at, name, recordValue(schema, record.node), label);
}

/** Removes an array item, a record entry or an optional field, and the keys under it this window allocated. */
export function removeValue(open: OpenCampaign, at: string, name: string): Edit {
  if (valueAt(open.document, at) === undefined) return { label: `Remove ${name}`, operations: [] };
  return { label: `Remove ${name}`, operations: [{ op: "remove", path: at }, ...orphanedKeys(open, at)] };
}

/**
 * Makes the value at `at` the minimum value of the union's variant `index` (S15.2), taking with it the
 * keys this window allocated under the old value. A value of another JSON type is removed and added,
 * since a patch's `replace` keeps a value's type.
 */
export function switchVariant(schema: unknown, open: OpenCampaign, union: Pick<FormNode, "name" | "node" | "at">, index: number): Edit {
  const options = variants(schema, union.node);
  const variant = options[index];
  const label = `Make ${union.name} ${variant?.label ?? "another variant"}`;
  const held = valueAt(open.document, union.at);
  if (variant === undefined || (held !== undefined && options.findIndex((option) => matches(schema, option.node, held)) === index)) return { label, operations: [] };
  const keys = keyMaker(open.document, entityAt(open.document, union.at));
  const value = minimumValue(schema, variant.node, union.name, keys.make);
  const change: PatchOperation[] =
    held === undefined
      ? [{ op: "add", path: union.at, value }]
      : jsonType(held) === jsonType(value)
        ? [{ op: "replace", path: union.at, value }]
        : [
            { op: "remove", path: union.at },
            { op: "add", path: union.at, value },
          ];
  return { label, operations: [...change, ...(held === undefined ? [] : orphanedKeys(open, union.at)), ...keys.operations()] };
}

/**
 * The least value `node` allows (S15.3): an object with its required properties only, an empty array or
 * record, the first enum value or variant, zero, false and empty text. A localized key is a new key,
 * from `key`, named for the field it is in.
 */
export function minimumValue(schema: unknown, node: unknown, name: string, key: (field: string) => string, depth = 0): unknown {
  if (depth > MAX_DEPTH) return null;
  if (isKey(node)) return key(name);
  const resolved = resolve(schema, node);
  if (resolved === undefined) return null;
  const values = enumValues(schema, resolved);
  if (values !== null) return values[0] ?? "";
  if (Object.hasOwn(resolved, "const")) return resolved.const;
  const options = variants(schema, resolved);
  if (options.length > 0) return minimumValue(schema, options[0]?.node, name, key, depth + 1);
  switch (resolved.type) {
    case "string":
      return "";
    case "number":
    case "integer":
      return 0;
    case "boolean":
      return false;
    case "null":
      return null;
    case "array":
      return [];
  }
  if (isNode(resolved.properties)) {
    const required = new Set(Array.isArray(resolved.required) ? resolved.required : []);
    const value: Record<string, unknown> = {};
    for (const [field, child] of Object.entries(resolved.properties)) if (required.has(field)) value[field] = minimumValue(schema, child, field, key, depth + 1);
    return value;
  }
  return resolved.type === "object" || resolved.additionalProperties !== undefined ? {} : null;
}

/** The variants of a union: its `anyOf` or `oneOf` branches, or one per type of a node with several types. */
export function variants(schema: unknown, node: unknown): readonly { readonly label: string; readonly node: unknown }[] {
  const resolved = resolve(schema, node);
  if (resolved === undefined) return [];
  const branches = Array.isArray(resolved.anyOf) ? resolved.anyOf : Array.isArray(resolved.oneOf) ? resolved.oneOf : null;
  if (branches !== null) {
    const unionName = definitionName(node);
    return branches.map((branch: unknown, index: number) => ({ label: variantLabel(schema, branch, index, unionName), node: branch }));
  }
  if (Array.isArray(resolved.type)) return resolved.type.map((type) => ({ label: String(type), node: { type } }));
  return [];
}

/** Whether `value` is a value of `node`, checked as deep as telling a union's variants apart needs. */
export function matches(schema: unknown, node: unknown, value: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  if (isKey(node)) return typeof value === "string";
  const resolved = resolve(schema, node);
  if (resolved === undefined) return false;
  if (Array.isArray(resolved.enum)) return resolved.enum.some((allowed) => allowed === value);
  if (Object.hasOwn(resolved, "const")) return resolved.const === value;
  const options = variants(schema, resolved);
  if (options.length > 0) return options.some((option) => matches(schema, option.node, value, depth + 1));
  switch (resolved.type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number";
    case "integer":
      return Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    case "array":
      return Array.isArray(value);
  }
  if (resolved.type !== "object" && !isNode(resolved.properties) && resolved.additionalProperties === undefined) return true;
  if (!isNode(value)) return false;
  const properties = isNode(resolved.properties) ? resolved.properties : {};
  const required = Array.isArray(resolved.required) ? resolved.required : [];
  if (!required.every((field) => typeof field === "string" && Object.hasOwn(value, field))) return false;
  if (resolved.additionalProperties === false && !Object.keys(value).every((field) => Object.hasOwn(properties, field))) return false;
  return Object.entries(value).every(([field, child]) => !Object.hasOwn(properties, field) || matches(schema, properties[field], child, depth + 1));
}

function addAt(schema: unknown, document: PortableCampaign, at: string, name: string, node: unknown, label: string): Edit {
  const keys = keyMaker(document, entityAt(document, at));
  const value = minimumValue(schema, node, name, keys.make);
  return { label, operations: [{ op: "add", path: at, value }, ...keys.operations()] };
}

function formNode(schema: unknown, document: PortableCampaign, field: FormField, at: string, depth: number): FormNode {
  const value = valueAt(document, at);
  const present = value !== undefined;
  const base: FormNode = { ...field, at, present, variant: -1, children: [] };
  if (!present || depth > MAX_DEPTH) return base;
  switch (field.kind) {
    case "object":
      return { ...base, children: objectFields(schema, field.node).map((child) => formNode(schema, document, child, fieldAt(at, child), depth + 1)) };
    case "array": {
      if (!Array.isArray(value)) return { ...base, kind: "unknown", values: [] };
      const item = arrayItem(schema, field.node);
      const shape = classify(schema, item);
      return { ...base, children: value.map((_, index) => formNode(schema, document, { name: `${field.name} ${index + 1}`, required: true, node: item, ...shape }, `${at}/${index}`, depth + 1)) };
    }
    case "record": {
      if (!isNode(value)) return { ...base, kind: "unknown", values: [] };
      const entry = recordValue(schema, field.node);
      const shape = classify(schema, entry);
      return { ...base, children: Object.keys(value).map((name) => formNode(schema, document, { name, required: false, node: entry, ...shape }, fieldAt(at, { name }), depth + 1)) };
    }
    case "union": {
      const options = variants(schema, field.node);
      const variant = options.findIndex((option) => matches(schema, option.node, value));
      const chosen = options[variant];
      if (chosen === undefined) return base;
      // The variant is drawn at the union's own place: its fields are the value's.
      const inner = formNode(schema, document, { name: field.name, required: true, node: chosen.node, ...classify(schema, chosen.node) }, at, depth + 1);
      return { ...base, variant, children: [inner] };
    }
    default:
      return base;
  }
}

function objectFields(schema: unknown, node: unknown): readonly FormField[] {
  const resolved = resolve(schema, node);
  if (resolved === undefined || !isNode(resolved.properties)) return [];
  const required = new Set(Array.isArray(resolved.required) ? resolved.required : []);
  return Object.entries(resolved.properties).map(([name, child]) => ({ name, required: required.has(name), node: child, ...classify(schema, child) }));
}

function arrayItem(schema: unknown, node: unknown): unknown {
  const resolved = resolve(schema, node);
  return resolved !== undefined && isNode(resolved.items) ? resolved.items : {};
}

function recordValue(schema: unknown, node: unknown): unknown {
  const value = resolve(schema, node)?.additionalProperties;
  return isNode(value) ? value : {};
}

/** A kind's content definition: what `campaign.content` is in the schema branch whose `kindId` is `kindId`. */
function kindContent(schema: unknown, kindId: string): Node | undefined {
  if (!isNode(schema) || !Array.isArray(schema.anyOf)) return undefined;
  for (const branch of schema.anyOf) {
    const body = resolve(schema, branch);
    const campaign = body !== undefined && isNode(body.properties) ? resolve(schema, property(body.properties, "campaign")) : undefined;
    if (campaign === undefined || !isNode(campaign.properties)) continue;
    const kind = resolve(schema, property(campaign.properties, "kindId"));
    if (kind?.const === kindId) return resolve(schema, property(campaign.properties, "content"));
  }
  return undefined;
}

function classify(schema: unknown, node: unknown): Pick<FormField, "kind" | "values"> {
  // A localized key is a string by type; the reference to the key definition is what marks it.
  if (isKey(node)) return { kind: "key", values: [] };
  const resolved = resolve(schema, node);
  if (resolved === undefined) return { kind: "unknown", values: [] };
  const values = enumValues(schema, resolved);
  if (values !== null) return { kind: "enum", values };
  const options = variants(schema, node);
  if (options.length > 0) return { kind: "union", values: options.map((option) => option.label) };
  switch (resolved.type) {
    case "string":
      return { kind: "text", values: [] };
    case "number":
    case "integer":
      return { kind: "number", values: [] };
    case "boolean":
      return { kind: "boolean", values: [] };
    case "null":
      return { kind: "null", values: [] };
    case "array":
      return { kind: "array", values: [] };
  }
  if (isNode(resolved.properties)) return { kind: "object", values: [] };
  if (isNode(resolved.additionalProperties) || resolved.additionalProperties === true) return { kind: "record", values: [] };
  return { kind: "unknown", values: [] };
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

/** A variant's name: its definition's, less the union's own name (`AllCondition` in `Condition` is `All`); else its required fields or its type. */
function variantLabel(schema: unknown, branch: unknown, index: number, unionName: string | null): string {
  const name = definitionName(branch);
  if (name !== null) return unionName !== null && name.endsWith(unionName) && name.length > unionName.length ? name.slice(0, -unionName.length) : name;
  const resolved = resolve(schema, branch);
  if (typeof resolved?.title === "string") return resolved.title;
  if (Array.isArray(resolved?.required) && resolved.required.length > 0) return resolved.required.join(" ");
  if (typeof resolved?.type === "string") return resolved.type;
  return `variant ${index + 1}`;
}

/** `simulation__AllCondition` → `AllCondition`: the name a `$ref` gives, without its kind's prefix. */
function definitionName(node: unknown): string | null {
  if (!isNode(node) || typeof node.$ref !== "string") return null;
  const match = /^#\/definitions\/(.+)$/.exec(node.$ref);
  if (match?.[1] === undefined) return null;
  const name = decodeURIComponent(match[1]);
  const prefix = name.lastIndexOf("__");
  return prefix === -1 ? name : name.slice(prefix + 2);
}

function isKey(node: unknown): boolean {
  return isNode(node) && typeof node.$ref === "string" && node.$ref.endsWith("__LocKey");
}

/**
 * Allocates the keys a new value needs, as `<campaign id>.<entity>.<field>`, with `-2`, `-3`… added when
 * a key is taken in the document or by this same edit, and gives the `strings` entries that go with them.
 */
function keyMaker(document: PortableCampaign, entity: string): { make: (field: string) => string; operations: () => PatchOperation[] } {
  const made: string[] = [];
  const make = (field: string): string => {
    const name = field.endsWith("Key") && field.length > 3 ? field.slice(0, -3) : field;
    const base = `${document.campaign.id}.${entity}.${name}`;
    let key = base;
    for (let suffix = 2; Object.hasOwn(document.strings, key) || made.includes(key); suffix++) key = `${base}-${suffix}`;
    made.push(key);
    return key;
  };
  return { make, operations: () => made.map((key) => ({ op: "add", path: stringPointer(key), value: "" })) };
}

/** The ids of the content objects a pointer passes through, joined with dots, or `campaign` when none has one. */
function entityAt(document: PortableCampaign, at: string): string {
  const tokens = parsePointer(at) ?? [];
  const ids: string[] = [];
  let current: unknown = document;
  for (const token of tokens) {
    current = Array.isArray(current) ? current[Number(token)] : isNode(current) && Object.hasOwn(current, token) ? current[token] : undefined;
    if (current === undefined) break;
    if (current !== document.campaign && isNode(current) && typeof current.id === "string" && current.id !== "") ids.push(current.id);
  }
  return ids.length === 0 ? "campaign" : ids.join(".");
}

function tableAt(tableId: string): string {
  return `${CONTENT_POINTER}/${escapeToken(tableId)}`;
}

function jsonType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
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

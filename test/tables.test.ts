// S12.1–S12.5 under Node: the table projections, the form the schema generates, and the edits it makes.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyEdit, openCampaign, setText, undo } from "../src/document/index.ts";
import { SIMULATION_TABLES, tables } from "../src/document/tables.ts";
import { valueAt } from "../src/document/patch.ts";
import { CAMPAIGN_SCHEMA_URL } from "../src/engine-host/schema.ts";
import { rowFields, setField, type FormField } from "../src/ui/table-form.ts";
import type { PortableCampaign } from "../src/shared/contract.ts";
import { includeFixtures, simulationFixture } from "./fixtures.ts";

type Node = Record<string, unknown>;

const schema = JSON.parse(readFileSync(CAMPAIGN_SCHEMA_URL, "utf8")) as Node & { definitions: Record<string, Node> };
const definitions = schema.definitions;

/** Resolves a `$ref` one or more steps, independently of the code under test. */
function resolved(node: unknown): Node {
  let current = node as Node;
  while (typeof current.$ref === "string") current = definitions[decodeURIComponent(current.$ref.replace("#/definitions/", ""))] as Node;
  return current;
}

const simulationCampaign = definitions["simulation__SimulationCampaign"] as Node & { properties: Record<string, Node> };

function rowDefinition(tableId: string): Node & { properties: Record<string, Node>; required?: string[] } {
  return resolved((simulationCampaign.properties[tableId] as Node).items) as Node & { properties: Record<string, Node>; required?: string[] };
}

function field(tableId: string, name: string): FormField {
  const found = rowFields(schema, tableId).find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no field ${tableId}.${name}`);
  return found;
}

describe("tables (S12.1)", () => {
  it("projects every definition table the schema gives a simulation, in schema order, with the fixture's row ids", () => {
    // A definition table is an array property of SimulationCampaign whose items require an id.
    const fromSchema = Object.entries(simulationCampaign.properties)
      .filter(([, node]) => node.type === "array" && ((resolved(node.items).required as string[] | undefined) ?? []).includes("id"))
      .map(([name]) => name);
    expect(fromSchema).toHaveLength(21);
    expect(SIMULATION_TABLES).toEqual(fromSchema);

    const projections = tables(simulationFixture());
    expect(projections.map((table) => table.tableId)).toEqual(fromSchema);
    expect(projections.find((table) => table.tableId === "housing")).toEqual({ tableId: "housing", at: "/campaign/content/housing", rowIds: ["housing-free"] });
    const rows = Object.fromEntries(projections.map((table) => [table.tableId, table.rowIds]));
    expect(rows).toMatchObject({ locations: ["home"], backgrounds: ["background-default"], scenarios: ["scenario-short"], jobs: [], eventChains: ["chain-move"], events: ["event-move-day", "event-move-after", "event-quiet", "event-move-plan"] });
  });

  it("projects no tables for a story graph, and no rows where a table is not a list", () => {
    expect(tables(includeFixtures().host)).toEqual([]);
    const broken = structuredClone(simulationFixture());
    (broken.campaign.content as unknown as Node).jobs = {};
    expect(tables(broken).find((table) => table.tableId === "jobs")?.rowIds).toEqual([]);
  });
});

describe("the row form (S12.2–S12.4)", () => {
  it("has a field for every property the schema gives each table's rows, plain ones editable", () => {
    for (const tableId of SIMULATION_TABLES) {
      const fields = rowFields(schema, tableId);
      expect(fields.map((entry) => entry.name), tableId).toEqual(Object.keys(rowDefinition(tableId).properties));
      for (const entry of fields) expect(entry.required, `${tableId}.${entry.name}`).toBe((rowDefinition(tableId).required ?? []).includes(entry.name));
    }
    expect(field("housing", "id").kind).toBe("text");
    expect(field("housing", "nameKey").kind).toBe("key");
    expect(field("housing", "upfrontCostCents").kind).toBe("number");
    expect(field("housing", "unitsAvailable")).toMatchObject({ kind: "number", required: false });
    expect(field("jobs", "contested").kind).toBe("boolean");
  });

  it("shows a plain property added to a copy of the schema", () => {
    const copy = structuredClone(schema);
    const housing = copy.definitions["simulation__HousingDefinition"] as { properties: Record<string, unknown>; required: string[] };
    housing.properties["studioNote"] = { type: "string" };
    housing.properties["studioMood"] = { type: "string", enum: ["calm", "busy"] };
    housing.properties["studioCount"] = { type: "integer" };
    housing.required.push("studioNote");
    const fields = rowFields(copy, "housing");
    expect(fields.slice(-3).map(({ node: _node, ...shape }) => shape)).toEqual([
      { name: "studioNote", kind: "text", values: [], required: true },
      { name: "studioMood", kind: "enum", values: ["calm", "busy"], required: false },
      { name: "studioCount", kind: "number", values: [], required: false },
    ]);
    // The vendored schema itself is untouched.
    expect(rowFields(schema, "housing").some((entry) => entry.name === "studioNote")).toBe(false);
  });

  it("offers exactly the schema's values for an enum field", () => {
    expect(field("scenarios", "mode")).toMatchObject({ name: "mode", kind: "enum", values: resolved(definitions["simulation__GameMode"]).enum, required: true });
    expect(field("jobs", "tier").values).toEqual(["entry", "skilled", "professional", "senior"]);
    expect(field("eventChains", "scope").values).toEqual(["game", "profile"]);
    expect(field("items", "stacking").values).toEqual(["refresh", "stack"]);
  });

  it("tells objects, arrays, records and unions apart, for S15 to nest", () => {
    for (const [tableId, name, kind] of [
      ["housing", "requirements", "array"],
      ["housing", "tags", "array"],
      ["locations", "unlockedBy", "union"],
      ["jobs", "schedule", "object"],
      ["events", "choices", "array"],
      ["backgrounds", "startingSkills", "record"],
    ] as const) {
      expect(field(tableId, name).kind, `${tableId}.${name}`).toBe(kind);
    }
  });

  it("gives no fields for a table the schema does not have, or a schema it cannot read", () => {
    expect(rowFields(schema, "relationshipDrift").length).toBeGreaterThan(0);
    expect(rowFields(schema, "no-such-table")).toEqual([]);
    expect(rowFields({}, "housing")).toEqual([]);
    expect(rowFields(null, "housing")).toEqual([]);
  });
});

describe("editing a row (S12.5)", () => {
  const HOUSING = "/campaign/content/housing/0";

  function only(before: PortableCampaign, after: PortableCampaign, at: string): void {
    const strip = (document: PortableCampaign) => {
      const copy = structuredClone(document) as unknown as Node;
      const tokens = at.split("/").slice(1);
      let parent = copy;
      for (const token of tokens.slice(0, -1)) parent = parent[token] as Node;
      delete parent[tokens.at(-1) as string];
      return copy;
    };
    expect(strip(after)).toEqual(strip(before));
  }

  it("is one undo step that changes only that field", () => {
    const before = simulationFixture();
    const open = openCampaign("sim.campaign.json", before, "digest");
    const edited = applyEdit(open, setField(open.document, HOUSING, field("housing", "comfort"), 75));
    if (!edited.ok) throw new Error(edited.error.kind);
    expect(valueAt(edited.value.document, `${HOUSING}/comfort`)).toBe(75);
    only(before, edited.value.document, `${HOUSING}/comfort`);
    expect(edited.value.canUndo).toBe(true);
    const undone = undo(edited.value);
    expect(undone.document).toEqual(before);
    expect(undone.canUndo).toBe(false);
  });

  it("adds an optional field, clears it again, and never clears a required one", () => {
    const before = simulationFixture();
    const open = openCampaign("sim.campaign.json", before, "digest");
    const units = field("housing", "unitsAvailable");
    const added = applyEdit(open, setField(open.document, HOUSING, units, 3));
    if (!added.ok) throw new Error(added.error.kind);
    expect(valueAt(added.value.document, `${HOUSING}/unitsAvailable`)).toBe(3);
    only(before, added.value.document, `${HOUSING}/unitsAvailable`);
    expect(setField(added.value.document, HOUSING, units, undefined).operations).toEqual([{ op: "remove", path: `${HOUSING}/unitsAvailable` }]);
    expect(setField(open.document, HOUSING, units, undefined).operations).toEqual([]);
    expect(setField(open.document, HOUSING, field("housing", "comfort"), undefined).operations).toEqual([]);
  });

  it("edits a key field's text, and only that string", () => {
    const before = simulationFixture();
    const open = openCampaign("sim.campaign.json", before, "digest");
    const key = valueAt(before, `${HOUSING}/nameKey`) as string;
    const edited = applyEdit(open, setText(open.document, `${HOUSING}/nameKey`, "Cheap Housing"));
    if (!edited.ok) throw new Error(edited.error.kind);
    expect(edited.value.document.strings[key]).toBe("Cheap Housing");
    expect({ ...edited.value.document, strings: {} }).toEqual({ ...before, strings: {} });
    expect({ ...edited.value.document.strings, [key]: before.strings[key] }).toEqual(before.strings);
  });
});

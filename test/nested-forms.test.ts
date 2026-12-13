// S15.1–S15.5 under Node: the generated form nests to any depth, unions switch variant, adding and removing
// make the minimum value in one undo step each, the settings have a form of their own, and a bad nested value
// comes back as a finding at its field.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyEdit, openCampaign, undo } from "../src/document/index.ts";
import { valueAt } from "../src/document/patch.ts";
import { SIMULATION_TABLES } from "../src/document/tables.ts";
import { checkDocument } from "../src/engine-host/check.ts";
import { CAMPAIGN_SCHEMA_URL, loadCampaignSchema } from "../src/engine-host/schema.ts";
import type { Edit, OpenCampaign, PortableCampaign } from "../src/shared/contract.ts";
import {
  addEntry,
  addItem,
  addRow,
  addValue,
  removeRow,
  removeValue,
  rowForm,
  settingsFields,
  settingsForm,
  switchVariant,
  type FormNode,
} from "../src/ui/table-form.ts";
import { simulationFixture } from "./fixtures.ts";

type Node = Record<string, unknown>;
type Schema = Node & { definitions: Record<string, Node> };

const schema = JSON.parse(readFileSync(CAMPAIGN_SCHEMA_URL, "utf8")) as Schema;
const HOUSING = "/campaign/content/housing/0";
const REQUIREMENT = `${HOUSING}/requirements/0`;
const CONDITION = `${REQUIREMENT}/condition`;
const LOC_KEY = Object.keys(schema.definitions).find((name) => name.endsWith("__LocKey")) ?? "";

/** Resolves a `$ref` one or more steps in `from`, independently of the code under test. */
function resolved(from: Schema, node: unknown): Node {
  let current = node as Node;
  while (typeof current.$ref === "string") current = from.definitions[decodeURIComponent(current.$ref.replace("#/definitions/", ""))] as Node;
  return current;
}

function apply(open: OpenCampaign, edit: Edit): OpenCampaign {
  expect(edit.operations.length, edit.label).toBeGreaterThan(0);
  const result = applyEdit(open, edit);
  if (!result.ok) throw new Error(`${edit.label}: ${result.error.kind}`);
  return result.value;
}

function opened(document: PortableCampaign = simulationFixture()): OpenCampaign {
  return openCampaign("sim.campaign.json", document, "digest");
}

/** Every node of a form, depth first. */
function all(nodes: readonly FormNode[]): FormNode[] {
  return nodes.flatMap((node) => [node, ...all(node.children)]);
}

/** The node at `at` of `kind` in the row or settings form. */
function nodeAt(nodes: readonly FormNode[], at: string, kind?: FormNode["kind"]): FormNode {
  const found = all(nodes).find((node) => node.at === at && (kind === undefined || node.kind === kind));
  if (found === undefined) throw new Error(`no ${kind ?? "node"} at ${at}`);
  return found;
}

function housingForm(open: OpenCampaign, from: unknown = schema): readonly FormNode[] {
  return rowForm(from, open.document, "housing", HOUSING);
}

/** A copy of `document` without the values at `pointers`, for comparing everything an edit did not name. */
function without(document: PortableCampaign, ...pointers: string[]): unknown {
  const copy = structuredClone(document) as unknown as Node;
  for (const pointer of pointers) {
    const tokens = pointer
      .split("/")
      .slice(1)
      .map((token) => token.replace(/~1/g, "/").replace(/~0/g, "~"));
    let parent = copy;
    for (const token of tokens.slice(0, -1)) parent = parent[token] as Node;
    const last = tokens.at(-1) as string;
    if (Array.isArray(parent)) parent.splice(Number(last), 1);
    else delete parent[last];
  }
  return copy;
}

/** Housing's first row with one requirement in it, as the form adds it. */
function withRequirement(from: unknown = schema): OpenCampaign {
  const open = opened();
  return apply(open, addItem(from, open.document, nodeAt(housingForm(open, from), `${HOUSING}/requirements`, "array")));
}

describe("every property at any depth has a field (S15.1)", () => {
  it("follows the schema into every object a new row of each table holds, its optional ones and array items added", () => {
    let open = opened();
    for (const tableId of SIMULATION_TABLES) open = apply(open, addRow(schema, open.document, tableId));
    const forms = () =>
      SIMULATION_TABLES.flatMap((tableId) => {
        const rows = valueAt(open.document, `/campaign/content/${tableId}`) as unknown[];
        return all(rowForm(schema, open.document, tableId, `/campaign/content/${tableId}/${rows.length - 1}`));
      });
    // Fill in what the minimum value leaves out, a few levels down, so the deeper objects have values to follow.
    for (let pass = 0; pass < 4; pass++)
      for (const node of forms()) {
        if (node.kind === "object" && !node.present) open = apply(open, addValue(schema, open.document, node));
        else if (node.kind === "array" && node.present && node.children.length === 0) open = apply(open, addItem(schema, open.document, node));
      }
    let objects = 0;
    for (const node of forms()) {
      if (node.kind !== "object") continue;
      expect(node.present, node.at).toBe(true);
      {
        objects++;
        const properties = resolved(schema, node.node).properties as Node;
        expect(
          node.children.map((child) => child.name),
          node.at,
        ).toEqual(Object.keys(properties));
      }
    }
    expect(objects).toBeGreaterThan(SIMULATION_TABLES.length);
  });

  it("shows a nested property and a union variant added to a copy of the schema, with no change to the form code", () => {
    const copy = structuredClone(schema);
    (copy.definitions["simulation__JobSchedule"] as { properties: Node }).properties["studioShift"] = { type: "string" };
    copy.definitions["simulation__StudioCondition"] = {
      type: "object",
      properties: { studio: { type: "string" } },
      required: ["studio"],
      additionalProperties: false,
    };
    (copy.definitions["simulation__Condition"] as { anyOf: Node[] }).anyOf.push({ $ref: "#/definitions/simulation__StudioCondition" });

    let open = opened();
    open = apply(open, addRow(copy, open.document, "jobs"));
    const schedule = nodeAt(rowForm(copy, open.document, "jobs", "/campaign/content/jobs/0"), "/campaign/content/jobs/0/schedule", "object");
    expect(schedule.children.at(-1)).toMatchObject({ name: "studioShift", kind: "text", required: false, present: false });
    expect(rowForm(schema, open.document, "jobs", "/campaign/content/jobs/0").map((node) => node.name)).not.toContain("studioShift");

    open = withRequirement(copy);
    const condition = nodeAt(housingForm(open, copy), CONDITION, "union");
    expect(condition.values).toEqual(["Comparison", "All", "Any", "Not", "Exists", "Count", "Studio"]);
    open = apply(open, switchVariant(copy, open, condition, 6));
    expect(valueAt(open.document, CONDITION)).toEqual({ studio: "" });
    expect(nodeAt(housingForm(open, copy), CONDITION, "union").variant).toBe(6);
    expect(nodeAt(housingForm(open, copy), `${CONDITION}/studio`, "text").required).toBe(true);
  });
});

describe("a union offers its variants (S15.2)", () => {
  it("replaces the value with the variant's minimum value, one undo step", () => {
    const before = withRequirement();
    const condition = nodeAt(housingForm(before), CONDITION, "union");
    expect(condition.values).toEqual(["Comparison", "All", "Any", "Not", "Exists", "Count"]);
    expect(condition.variant).toBe(0);
    expect(switchVariant(schema, before, condition, 0).operations).toEqual([]);

    const exists = apply(before, switchVariant(schema, before, condition, 4));
    expect(valueAt(exists.document, CONDITION)).toEqual({ exists: { collection: "", where: { field: "", operator: "equals" } } });
    expect(without(exists.document, CONDITION)).toEqual(without(before.document, CONDITION));
    expect(undo(exists).document).toEqual(before.document);
  });

  it("nests the recursive variants: all, any and not hold conditions of their own", () => {
    let open = withRequirement();
    open = apply(open, switchVariant(schema, open, nodeAt(housingForm(open), CONDITION, "union"), 1));
    expect(valueAt(open.document, CONDITION)).toEqual({ all: [] });
    open = apply(open, addItem(schema, open.document, nodeAt(housingForm(open), `${CONDITION}/all`, "array")));
    open = apply(open, switchVariant(schema, open, nodeAt(housingForm(open), `${CONDITION}/all/0`, "union"), 3));
    open = apply(open, switchVariant(schema, open, nodeAt(housingForm(open), `${CONDITION}/all/0/not`, "union"), 2));
    open = apply(open, addItem(schema, open.document, nodeAt(housingForm(open), `${CONDITION}/all/0/not/any`, "array")));
    expect(valueAt(open.document, CONDITION)).toEqual({ all: [{ not: { any: [{ field: "", operator: "equals" }] } }] });
    const deepest = nodeAt(housingForm(open), `${CONDITION}/all/0/not/any/0`, "union");
    expect(deepest.values[deepest.variant]).toBe("Comparison");
    expect(nodeAt(housingForm(open), `${CONDITION}/all/0/not/any/0/operator`, "enum").values).toContain("equals");
  });

  it("allocates a variant's keys, and takes the keys this window allocated under the old value", () => {
    // No vendored Condition variant holds a key, so a copy of the schema adds one.
    const copy = structuredClone(schema);
    copy.definitions["simulation__NoteCondition"] = {
      type: "object",
      properties: { noteKey: { $ref: `#/definitions/${LOC_KEY}` } },
      required: ["noteKey"],
      additionalProperties: false,
    };
    (copy.definitions["simulation__Condition"] as { anyOf: Node[] }).anyOf.push({ $ref: "#/definitions/simulation__NoteCondition" });
    const before = withRequirement(copy);
    const noted = apply(before, switchVariant(copy, before, nodeAt(housingForm(before, copy), CONDITION, "union"), 6));
    const key = "studio-simulation-fixture.housing-free.note";
    expect(valueAt(noted.document, CONDITION)).toEqual({ noteKey: key });
    expect(noted.document.strings[key]).toBe("");
    const back = apply(noted, switchVariant(copy, noted, nodeAt(housingForm(noted, copy), CONDITION, "union"), 0));
    expect(back.document).toEqual(before.document);
    expect(undo(back).document).toEqual(noted.document);
  });
});

describe("adding and removing (S15.3)", () => {
  it("adds a row with the minimum value its schema requires, a unique id and its keys, one undo step", () => {
    const before = opened();
    const added = apply(before, addRow(schema, before.document, "jobs"));
    const titleKey = "studio-simulation-fixture.jobs-1.title";
    const descriptionKey = "studio-simulation-fixture.jobs-1.description";
    expect(valueAt(added.document, "/campaign/content/jobs")).toEqual([
      {
        id: "jobs-1",
        titleKey,
        descriptionKey,
        employerId: "",
        careerPathId: "",
        tier: "entry",
        schedule: { weeklyTimeCost: 0, flexibility: 0 },
        compensation: { baseWeeklyPayCents: 0 },
        requirements: [],
        performance: { factors: [], weeklyDriftToward: 0, minimumAcceptable: 0 },
        promotionPaths: [],
        terminationRules: [],
        contested: false,
        tags: [],
      },
    ]);
    // Required properties only: the schema's optional ones are absent.
    const job = resolved(schema, (resolved(schema, schema.definitions["simulation__SimulationCampaign"]).properties as Node)["jobs"]);
    const row = resolved(schema, job.items);
    expect(Object.keys(valueAt(added.document, "/campaign/content/jobs/0") as Node).sort()).toEqual([...(row.required as string[])].sort());
    expect(Object.keys(row.properties as Node).length).toBeGreaterThan((row.required as string[]).length);

    expect(added.document.strings[titleKey]).toBe("");
    expect(added.document.strings[descriptionKey]).toBe("");
    expect(without(added.document, "/campaign/content/jobs/0", `/strings/${titleKey}`, `/strings/${descriptionKey}`)).toEqual(before.document);
    expect(undo(added).document).toEqual(before.document);

    const second = apply(added, addRow(schema, added.document, "jobs"));
    expect(valueAt(second.document, "/campaign/content/jobs/1/id")).toBe("jobs-2");
    const housing = apply(before, addRow(schema, before.document, "housing"));
    expect(valueAt(housing.document, "/campaign/content/housing/1/id")).toBe("housing-1");
  });

  it("removes a row with the keys this window allocated for it, one undo step, and keeps keys it did not", () => {
    const before = opened();
    const added = apply(before, addRow(schema, before.document, "jobs"));
    const removed = apply(added, removeRow(added, "jobs", 0));
    expect(removed.document).toEqual(before.document);
    expect(undo(removed).document).toEqual(added.document);

    const fixtureRow = apply(before, removeRow(before, "housing", 0));
    expect(fixtureRow.document.strings).toEqual(before.document.strings);
    expect(without(fixtureRow.document, "/campaign/content/housing")).toEqual(without(before.document, "/campaign/content/housing"));
    expect(valueAt(fixtureRow.document, "/campaign/content/housing")).toEqual([]);
  });

  it("adds an array item, an optional value and a record entry as their minimum, and removes each", () => {
    const before = opened();
    const withItem = withRequirement();
    const messageKey = "studio-simulation-fixture.housing-free.message";
    expect(valueAt(withItem.document, REQUIREMENT)).toEqual({ type: "skill", condition: { field: "", operator: "equals" }, failureCode: "", messageKey });
    expect(without(withItem.document, REQUIREMENT, `/strings/${messageKey}`)).toEqual(before.document);
    const dropped = apply(withItem, removeValue(withItem, REQUIREMENT, "requirement 1"));
    expect(dropped.document).toEqual(before.document);

    const skills = "/campaign/content/backgrounds/0/startingSkills";
    const record = nodeAt(rowForm(schema, before.document, "backgrounds", "/campaign/content/backgrounds/0"), skills, "record");
    const entry = apply(before, addEntry(schema, before.document, record, "cooking"));
    expect(valueAt(entry.document, skills)).toEqual({ cooking: 0 });
    expect(without(entry.document, `${skills}/cooking`)).toEqual(before.document);
    expect(addEntry(schema, entry.document, record, "cooking").operations).toEqual([]);
    expect(addEntry(schema, before.document, record, "").operations).toEqual([]);
    expect(undo(entry).document).toEqual(before.document);

    const drift = nodeAt(settingsForm(schema, before.document), "/campaign/content/needDriftPerWeek", "object");
    expect(drift.present).toBe(false);
    const optional = apply(before, addValue(schema, before.document, drift));
    expect(valueAt(optional.document, "/campaign/content/needDriftPerWeek")).toEqual({});
    expect(addValue(schema, optional.document, drift).operations).toEqual([]);
    expect(apply(optional, removeValue(optional, "/campaign/content/needDriftPerWeek", "needDriftPerWeek")).document).toEqual(before.document);
  });
});

describe("the campaign's settings (S15.4)", () => {
  it("are every content property that is not a table, generated the same way", () => {
    const content = resolved(schema, schema.definitions["simulation__SimulationCampaign"]).properties as Node;
    const expected = Object.keys(content).filter((name) => !(SIMULATION_TABLES as readonly string[]).includes(name));
    expect(settingsFields(schema).map((field) => field.name)).toEqual(expected);
    const form = settingsForm(schema, simulationFixture());
    expect(form.map((node) => node.name)).toEqual(expected);
    expect(nodeAt(form, "/campaign/content/needDriftPerWeek").kind).toBe("object");
    expect(nodeAt(form, "/campaign/content/weeklyTimeUnits").kind).toBe("number");
    expect(nodeAt(form, "/campaign/content/descriptionKey").kind).toBe("key");
    expect(nodeAt(form, "/campaign/content/goalFailurePrecedence").kind).toBe("enum");
  });
});

describe("a nested value against the engine (S15.5)", () => {
  it("an invalid one is a finding at its field, and a valid one passes", () => {
    const check = loadCampaignSchema();
    let open = withRequirement();
    expect(checkDocument(check, 0, open.document).findings).toEqual([]);
    open = apply(open, switchVariant(schema, open, nodeAt(housingForm(open), CONDITION, "union"), 4));
    const collection = `${CONDITION}/exists/collection`;
    open = apply(open, { label: "Set collection", operations: [{ op: "replace", path: collection, value: "no-such-collection" }] });
    const findings = checkDocument(check, 0, open.document).findings;
    expect(findings).toMatchObject([{ stage: "engine", code: "unknown_collection", location: { pointer: collection } }]);
    open = apply(open, switchVariant(schema, open, nodeAt(housingForm(open), CONDITION, "union"), 1));
    expect(checkDocument(check, 0, open.document).findings).toEqual([]);
  });
});

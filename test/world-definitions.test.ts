// S14.1–S14.4 under Node: a world campaign's definition tables, their schema-generated forms, the map tools
// offering what a form adds, a map and scenario made in forms passing the engine, and placement rules.
import { readFileSync } from "node:fs";
import { buildValidatedContentRegistry, fromPortable } from "@the-running-dev/game-engine";
import { describe, expect, it } from "vitest";
import { applyEdit, openCampaign } from "../src/document/index.ts";
import { valueAt } from "../src/document/patch.ts";
import { WORLD_TABLES, tables } from "../src/document/tables.ts";
import { ENGINE_KINDS, checkDocument } from "../src/engine-host/check.ts";
import { CAMPAIGN_SCHEMA_URL, loadCampaignSchema } from "../src/engine-host/schema.ts";
import type { Edit, OpenCampaign, PortableCampaign } from "../src/shared/contract.ts";
import { definitionIds } from "../src/ui/map-view.ts";
import { addItem, addRow, removeValue, rowFields, rowForm, setValue, settingsFields, settingsForm, switchVariant, type FormNode } from "../src/ui/table-form.ts";
import { layoutFixture, worldFixture } from "./fixtures.ts";

type Node = Record<string, unknown>;
type Schema = Node & { definitions: Record<string, Node> };

const schema = JSON.parse(readFileSync(CAMPAIGN_SCHEMA_URL, "utf8")) as Schema;
const WORLD = "world-graph";
const CONTENT = "/campaign/content";

/** Resolves a `$ref` one or more steps, independently of the code under test. */
function resolved(node: unknown): Node {
  let current = node as Node;
  while (typeof current.$ref === "string") current = schema.definitions[decodeURIComponent(current.$ref.replace("#/definitions/", ""))] as Node;
  return current;
}

const worldCampaign = schema.definitions["world_graph__WorldGraphCampaign"] as Node & { properties: Record<string, Node> };

function apply(open: OpenCampaign, edit: Edit): OpenCampaign {
  expect(edit.operations.length, edit.label).toBeGreaterThan(0);
  const result = applyEdit(open, edit);
  if (!result.ok) throw new Error(`${edit.label}: ${result.error.kind}`);
  return result.value;
}

function opened(document: PortableCampaign = layoutFixture()): OpenCampaign {
  return openCampaign("layout.campaign.json", document, "digest");
}

function all(nodes: readonly FormNode[]): FormNode[] {
  return nodes.flatMap((node) => [node, ...all(node.children)]);
}

function nodeAt(nodes: readonly FormNode[], at: string, kind?: FormNode["kind"]): FormNode {
  const found = all(nodes).find((node) => node.at === at && (kind === undefined || node.kind === kind));
  if (found === undefined) throw new Error(`no ${kind ?? "node"} at ${at}`);
  return found;
}

function rowAt(open: OpenCampaign, tableId: string, id: string): string {
  const rows = valueAt(open.document, `${CONTENT}/${tableId}`) as { id: string }[];
  const index = rows.findIndex((row) => row.id === id);
  expect(index, `${tableId} ${id}`).toBeGreaterThanOrEqual(0);
  return `${CONTENT}/${tableId}/${index}`;
}

/** Adds a row to `tableId` through the form and returns its id and pointer. */
function added(open: OpenCampaign, tableId: string): { open: OpenCampaign; id: string; at: string } {
  const before = (valueAt(open.document, `${CONTENT}/${tableId}`) as unknown[]).length;
  const next = apply(open, addRow(schema, open.document, tableId));
  const at = `${CONTENT}/${tableId}/${before}`;
  return { open: next, id: (valueAt(next.document, at) as { id: string }).id, at };
}

/** Sets the plain value at `at` as the form's field there would. */
function set(open: OpenCampaign, at: string, value: string | number | boolean): OpenCampaign {
  const name = at.split("/").at(-1) as string;
  return apply(open, setValue(open.document, at, { name, required: true }, value));
}

/** Adds an item to the array at `at` in the row form of `tableId` at `row`. */
function item(open: OpenCampaign, tableId: string, row: string, at: string): OpenCampaign {
  return apply(open, addItem(schema, open.document, nodeAt(rowForm(schema, open.document, tableId, row), at, "array")));
}

function engineErrors(document: PortableCampaign): readonly unknown[] {
  return buildValidatedContentRegistry([fromPortable(JSON.parse(JSON.stringify(document)) as PortableCampaign).built], ENGINE_KINDS).errors;
}

describe("a world's tables (S14.1)", () => {
  it("projects every definition table the schema gives a world, in schema order, with the fixture's row ids", () => {
    const fromSchema = Object.entries(worldCampaign.properties)
      .filter(([, node]) => node.type === "array" && ((resolved(node.items).required as string[] | undefined) ?? []).includes("id"))
      .map(([name]) => name);
    expect(fromSchema).toHaveLength(17);
    expect(WORLD_TABLES).toEqual(fromSchema);

    const projections = tables(layoutFixture());
    expect(projections.map((table) => table.tableId)).toEqual(fromSchema);
    const rows = Object.fromEntries(projections.map((table) => [table.tableId, table.rowIds]));
    expect(rows).toMatchObject({ maps: ["meadow", "plaza"], terrain: ["grass", "stone", "water"], buildings: ["kiosk"], scenery: ["palm"], scenarios: ["harbour-day", "harbour-night"], staffRoles: [] });
    expect(projections.find((table) => table.tableId === "terrain")?.at).toBe(`${CONTENT}/terrain`);
    expect(tables(worldFixture()).map((table) => table.tableId)).toEqual(fromSchema);
  });

  it("generates each table's form from the schema, and the settings form from the rest", () => {
    for (const tableId of WORLD_TABLES) {
      const row = resolved((worldCampaign.properties[tableId] as Node).items) as Node & { properties: Record<string, Node>; required?: string[] };
      const fields = rowFields(schema, tableId, WORLD);
      expect(fields.map((entry) => entry.name), tableId).toEqual(Object.keys(row.properties));
      for (const entry of fields) expect(entry.required, `${tableId}.${entry.name}`).toBe((row.required ?? []).includes(entry.name));
    }
    expect(rowFields(schema, "maps", WORLD).map((entry) => [entry.name, entry.kind])).toEqual(
      expect.arrayContaining([["width", "number"], ["height", "number"], ["defaultTerrainId", "text"], ["topology", "union"]]),
    );
    expect(rowFields(schema, "buildings", WORLD).find((entry) => entry.name === "placementRules")?.kind).toBe("array");
    expect(settingsFields(schema, WORLD).map((entry) => [entry.name, entry.kind])).toEqual([
      ["startScenarioId", "text"],
      ["ticksPerDay", "number"],
      ["maxTicksPerAction", "number"],
    ]);
    // The document's kind picks the forms: the world's own, not the simulation's default.
    const document = layoutFixture();
    expect(settingsForm(schema, document).map((node) => node.at)).toEqual(["startScenarioId", "ticksPerDay", "maxTicksPerAction"].map((name) => `${CONTENT}/${name}`));
    expect(rowForm(schema, document, "maps", `${CONTENT}/maps/0`).map((node) => node.name)).toContain("defaultTerrainId");
  });
});

describe("a definition added in a form (S14.2)", () => {
  it("is offered at once by the map tools", () => {
    let open = opened();
    for (const [tableId, kind] of [["terrain", "terrain"], ["buildings", "building"], ["scenery", "scenery"]] as const) {
      const before = definitionIds(open.document, kind);
      const row = added(open, tableId);
      open = row.open;
      expect(definitionIds(open.document, kind)).toEqual([...before, row.id]);
    }
  });
});

describe("a map and a scenario made in forms (S14.3)", () => {
  it("are created, resized and made the start, and the saved file passes the engine", () => {
    let open = opened();
    expect(engineErrors(open.document)).toEqual([]);

    const map = added(open, "maps");
    open = map.open;
    open = set(open, `${map.at}/width`, 3);
    open = set(open, `${map.at}/height`, 2);
    open = set(open, `${map.at}/defaultTerrainId`, "grass");
    open = item(open, "maps", map.at, `${map.at}/spawnPoints`);
    open = item(open, "maps", map.at, `${map.at}/exits`);
    open = set(open, `${map.at}/exits/0/x`, 2);
    // Resized: wider and taller than first made, the exit moved to the new corner.
    open = set(open, `${map.at}/width`, 5);
    open = set(open, `${map.at}/height`, 4);
    open = set(open, `${map.at}/exits/0/x`, 4);
    open = set(open, `${map.at}/exits/0/y`, 3);

    const scenario = added(open, "scenarios");
    open = scenario.open;
    open = set(open, `${scenario.at}/mapId`, map.id);
    open = set(open, `${scenario.at}/startingCashCents`, 5000);
    open = item(open, "scenarios", scenario.at, `${scenario.at}/failureIds`);
    open = set(open, `${scenario.at}/failureIds/0`, "bankrupt");
    open = set(open, `${scenario.at}/timeLimitTicks`, 100);
    open = set(open, `${scenario.at}/timeLimitFailureId`, "bankrupt");
    open = set(open, `${scenario.at}/guestSpawning/everyTicks`, 5);
    open = set(open, `${scenario.at}/guestSpawning/maxActiveGuests`, 2);
    open = item(open, "scenarios", scenario.at, `${scenario.at}/guestSpawning/pool`);
    open = set(open, `${scenario.at}/guestSpawning/pool/0/archetypeId`, "guest");
    open = set(open, `${scenario.at}/guestSpawning/pool/0/weight`, 1);
    open = set(open, `${CONTENT}/startScenarioId`, scenario.id);

    // Saved and reopened: the text the window writes, read back.
    const saved = JSON.parse(JSON.stringify(open.document, null, 2)) as PortableCampaign;
    const content = saved.campaign.content as unknown as Node;
    expect(content.startScenarioId).toBe(scenario.id);
    expect(valueAt(saved, map.at)).toMatchObject({ id: map.id, width: 5, height: 4, defaultTerrainId: "grass", spawnPoints: [{ x: 0, y: 0 }], exits: [{ x: 4, y: 3 }] });
    expect(valueAt(saved, scenario.at)).toMatchObject({ mapId: map.id, startingCashCents: 5000, timeLimitTicks: 100, timeLimitFailureId: "bankrupt" });
    expect(engineErrors(saved)).toEqual([]);
    expect(checkDocument(loadCampaignSchema(), 1, saved).findings.filter((finding) => finding.severity === "error")).toEqual([]);
  });
});

describe("a placement rule in a nested form (S14.4)", () => {
  const SCENERY = `${CONTENT}/scenery/0`;
  const RULE = `${SCENERY}/placementRules/0`;
  const form = (open: OpenCampaign): readonly FormNode[] => rowForm(schema, open.document, "scenery", rowAt(open, "scenery", "palm"));

  it("round-trips through each variant", () => {
    let open = opened();
    expect(valueAt(open.document, `${SCENERY}/placementRules`)).toEqual([]);
    open = item(open, "scenery", SCENERY, `${SCENERY}/placementRules`);
    expect(valueAt(open.document, RULE)).toEqual({ kind: "terrain", terrainIds: [] });

    open = apply(open, switchVariant(schema, open, nodeAt(form(open), RULE, "union"), 2));
    expect(valueAt(open.document, RULE)).toEqual({ kind: "zone", zoneIds: [], mode: "inside" });
    open = item(open, "scenery", SCENERY, `${RULE}/zoneIds`);
    open = set(open, `${RULE}/zoneIds/0`, "shore");
    open = set(open, `${RULE}/mode`, "outside");

    const back = opened(JSON.parse(JSON.stringify(open.document)) as PortableCampaign);
    expect(valueAt(back.document, RULE)).toEqual({ kind: "zone", zoneIds: ["shore"], mode: "outside" });
    const union = nodeAt(form(back), RULE, "union");
    expect(union.variant).toBe(2);
    expect(nodeAt(form(back), `${RULE}/mode`).kind).toBe("enum");

    open = apply(back, switchVariant(schema, back, union, 3));
    expect(valueAt(open.document, RULE)).toEqual({ kind: "distance_from_zone", zoneIds: [], minimumTiles: 0, maximumTiles: 0 });
    open = set(open, `${RULE}/minimumTiles`, 2);
    expect(valueAt(opened(JSON.parse(JSON.stringify(open.document)) as PortableCampaign).document, RULE)).toEqual({
      kind: "distance_from_zone",
      zoneIds: [],
      minimumTiles: 2,
      maximumTiles: 0,
    });
  });

  it("an invalid one comes back as a finding at its field, which the form shows", () => {
    const check = loadCampaignSchema();
    let open = opened();
    expect(checkDocument(check, 0, open.document).findings).toEqual([]);
    open = item(open, "scenery", SCENERY, `${SCENERY}/placementRules`);
    open = apply(open, switchVariant(schema, open, nodeAt(form(open), RULE, "union"), 2));
    // Only a file can hold one: the form refuses an edit that changes a value's type, and the window opens no
    // file the schema rejects. Engine 0.19.1 checks a rule's ids (engine issue 779), so only the schema finding is asserted (2026-12-13, S14.4). A zone id that is not text:
    // the rule is still a zone rule, its id is not.
    const invalid = structuredClone(open.document);
    (valueAt(invalid, RULE) as Node).zoneIds = ["shore", 5];
    const findings = checkDocument(check, 0, invalid).findings;
    const bad = `${RULE}/zoneIds/1`;
    expect(findings.filter((finding) => finding.location?.pointer === bad)).toMatchObject([{ stage: "schema", severity: "error" }]);
    expect(nodeAt(form(opened(invalid)), RULE, "union").variant).toBe(2);
    expect(nodeAt(form(opened(invalid)), bad).name).toBeDefined();
    // Removed in the form, the schema has nothing to say; the engine still finds the zone "shore" unknown.
    const reopened = opened(invalid);
    const fixed = apply(reopened, removeValue(reopened, bad, "zoneIds"));
    expect(checkDocument(check, 0, fixed.document).findings.filter((finding) => finding.stage === "schema" && finding.location?.pointer.startsWith(RULE))).toEqual([]);
  });
});

// S16.1–S16.3 under Node: the reference map has one entry for each `dangling_reference` check the engine
// makes, a reference field offers the referenced table's ids, and a simulation's event chains project as
// graphs step after step.
import { readFileSync } from "node:fs";
import { buildValidatedContentRegistry, fromPortable } from "@the-running-dev/game-engine";
import { describe, expect, it } from "vitest";
import { applyEdit, openCampaign } from "../src/document/index.ts";
import { graphs } from "../src/document/graph.ts";
import { valueAt } from "../src/document/patch.ts";
import { CONTENT_POINTER, tables } from "../src/document/tables.ts";
import { ENGINE_KINDS } from "../src/engine-host/check.ts";
import { CAMPAIGN_SCHEMA_URL } from "../src/engine-host/schema.ts";
import type { Edit, OpenCampaign, PortableCampaign } from "../src/shared/contract.ts";
import { referenceIds, referenceTable, SIMULATION_REFERENCES, type Reference } from "../src/ui/references.ts";
import { addItem, addRow, addValue, rowForm, setValue, type FormNode } from "../src/ui/table-form.ts";
import { simulationFixture } from "./fixtures.ts";

const schema = JSON.parse(readFileSync(CAMPAIGN_SCHEMA_URL, "utf8")) as unknown;
const MISSING = "studio-missing";

function apply(open: OpenCampaign, edit: Edit): OpenCampaign {
  const result = applyEdit(open, edit);
  if (!result.ok) throw new Error(`${edit.label}: ${result.error.kind}`);
  return result.value;
}

function danglingPaths(document: PortableCampaign): string[] {
  const registry = buildValidatedContentRegistry([fromPortable(document).built], ENGINE_KINDS);
  const issues = [...registry.errors, ...registry.warnings] as { code: string; path?: string }[];
  // A throw inside the validator loses every error but this one, which would make the test prove nothing.
  expect(issues.map((issue) => issue.code)).not.toContain("invalid_simulation_content");
  return issues.filter((issue) => issue.code === "dangling_reference").map((issue) => issue.path ?? "");
}

function find(nodes: readonly FormNode[], at: string): FormNode {
  const all = (list: readonly FormNode[]): FormNode[] => list.flatMap((node) => [node, ...all(node.children)]);
  const node = all(nodes).find((candidate) => candidate.at === at);
  if (node === undefined) throw new Error(`no form node at ${at}`);
  return node;
}

function rows(open: OpenCampaign, table: string): number {
  return tables(open.document).find((entry) => entry.tableId === table)?.rowIds.length ?? 0;
}

/**
 * A document whose first `reference.table` row holds `reference`'s field, built through the row form: the
 * row, each array on the way and its first item added at their minimum when absent. The tables it can
 * name each have a row. Returns the document and the field's pointer.
 */
function withReference(reference: Reference, by?: string): { open: OpenCampaign; at: string } {
  let open = openCampaign("sim.campaign.json", simulationFixture(), "digest");
  const targets = typeof reference.target === "string" ? [reference.target] : Object.values(reference.target.tables);
  for (const table of [...new Set([...targets, reference.table])]) if (rows(open, table) === 0) open = apply(open, addRow(schema, open.document, table));
  const rowAt = `${CONTENT_POINTER}/${reference.table}/0`;
  if (typeof reference.target !== "string" && by !== undefined) {
    const kind = find(rowForm(schema, open.document, reference.table, rowAt), `${rowAt}/${reference.target.by}`);
    open = apply(open, setValue(open.document, kind.at, kind, by));
  }
  let at = rowAt;
  for (const step of reference.path) {
    const parentAt = at;
    at = `${at}/${step === "*" ? "0" : step}`;
    if (valueAt(open.document, at) !== undefined) continue;
    const nodes = rowForm(schema, open.document, reference.table, rowAt);
    open = apply(open, step === "*" ? addItem(schema, open.document, find(nodes, parentAt)) : addValue(schema, open.document, find(nodes, at)));
  }
  return { open, at };
}

/** One case per entry, and per table an entry's row can pick. */
interface Case {
  name: string;
  reference: Reference;
  by?: string;
}
const CASES: Case[] = SIMULATION_REFERENCES.flatMap((reference): Case[] =>
  typeof reference.target === "string"
    ? [{ name: `${reference.table}/${reference.path.join("/")}`, reference }]
    : Object.keys(reference.target.tables).map((by) => ({ name: `${reference.table}/${reference.path.join("/")} (${by})`, reference, by })),
);

describe("the reference map (S16.1)", () => {
  it.each(CASES)("the engine reports dangling_reference for $name", ({ reference, by }) => {
    const { open, at } = withReference(reference, by);
    const field = { name: at.slice(at.lastIndexOf("/") + 1), required: true };
    const valid = referenceIds(open.document, at)?.[0];
    expect(valid, "the referenced table has a row").toBeDefined();
    const named = apply(open, setValue(open.document, at, field, valid as string));
    expect(danglingPaths(named.document)).toEqual([]);
    const missing = apply(named, setValue(named.document, at, field, MISSING));
    expect(danglingPaths(missing.document)).toEqual([MISSING]);
  });

  it("has as many entries as the engine's validator has dangling_reference checks", () => {
    const source = readFileSync(new URL("../node_modules/@the-running-dev/game-engine/dist/kinds/simulation/validate.js", import.meta.url), "utf8");
    expect(SIMULATION_REFERENCES.length).toBe(source.match(/error\("dangling_reference"/g)?.length);
  });
});

describe("reference fields (S16.2)", () => {
  it("offer exactly the ids of the referenced table's rows", () => {
    let open = openCampaign("sim.campaign.json", simulationFixture(), "digest");
    open = apply(open, addRow(schema, open.document, "eventChains"));
    expect(referenceIds(open.document, `${CONTENT_POINTER}/events/0/chainId`)).toEqual(["chain-move", "eventChains-1"]);
    expect(referenceIds(open.document, `${CONTENT_POINTER}/scenarios/0/startingLocationId`)).toEqual(["home"]);
    expect(referenceIds(open.document, `${CONTENT_POINTER}/scenarios/0/startingBackgroundIds/0`)).toEqual(["background-default"]);
  });

  it("are no reference outside the map, nor in another kind", () => {
    const document = simulationFixture();
    expect(referenceIds(document, `${CONTENT_POINTER}/events/0/id`)).toBeNull();
    expect(referenceIds(document, `${CONTENT_POINTER}/scenarios/0/startingBackgroundIds`)).toBeNull();
    const other = { ...document, campaign: { ...document.campaign, kindId: "world-graph" } } as PortableCampaign;
    expect(referenceIds(other, `${CONTENT_POINTER}/events/0/chainId`)).toBeNull();
  });

  it("offer an opportunity's targetId from the table its kind names", () => {
    const reference = SIMULATION_REFERENCES.find((entry) => entry.table === "opportunities") as Reference;
    const { open, at } = withReference(reference, "course_place");
    expect(referenceTable(open.document, at)).toBe("courses");
    expect(referenceIds(open.document, at)).toEqual(tables(open.document).find((table) => table.tableId === "courses")?.rowIds);
    const kind = { name: "kind", required: true };
    const social = apply(open, setValue(open.document, `${CONTENT_POINTER}/opportunities/0/kind`, kind, "social"));
    expect(referenceTable(social.document, at)).toBe("npcs");
    expect(referenceIds(social.document, at)).toEqual(tables(social.document).find((table) => table.tableId === "npcs")?.rowIds);
  });
});

describe("event chains (S16.3)", () => {
  it("project one graph per chain, its events by chainStep and then in document order", () => {
    const [chain, ...rest] = graphs(simulationFixture());
    expect(rest).toEqual([]);
    expect(chain).toEqual({
      kind: "event-chain",
      graphId: "chain-move",
      nodes: [
        { id: "event-move-plan", label: "event-move-plan", at: "/campaign/content/events/3" },
        { id: "event-move-day", label: "event-move-day", at: "/campaign/content/events/0" },
        { id: "event-move-after", label: "event-move-after", at: "/campaign/content/events/1" },
      ],
      edges: [
        { from: "event-move-plan", to: "event-move-day", label: "2", at: "/campaign/content/events/0/chainStep" },
        { from: "event-move-day", to: "event-move-after", label: "3", at: "/campaign/content/events/1/chainId" },
        { from: "event-move-plan", to: "event-move-day", label: "in 2 weeks", at: "/campaign/content/events/3/automaticOutcome/scheduledEvents/0" },
      ],
    });
  });

  it("project chains in document order, a choice's scheduled event among the edges", () => {
    const document = structuredClone(simulationFixture());
    const content = document.campaign.content as unknown as { eventChains: { id: string; scope: string }[]; events: Record<string, unknown>[] };
    content.eventChains.unshift({ id: "chain-first", scope: "game" });
    content.events[2] = {
      ...content.events[2],
      chainId: "chain-first",
      choices: [{ id: "go", labelKey: "k", outcomes: [{ outcome: { effects: [], messages: [], scheduledEvents: [{ eventId: "event-quiet", inWeeks: 1 }, { eventId: "event-move-day", inWeeks: 4 }] } }] }],
    };
    const projections = graphs(document);
    expect(projections.map((graph) => graph.graphId)).toEqual(["chain-first", "chain-move"]);
    // The scheduled event in another chain is no edge of this one.
    expect(projections[0]?.edges).toEqual([
      { from: "event-quiet", to: "event-quiet", label: "in 1 weeks", at: "/campaign/content/events/2/choices/0/outcomes/0/outcome/scheduledEvents/0" },
    ]);
  });
});

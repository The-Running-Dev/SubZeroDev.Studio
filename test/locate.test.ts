import { buildValidatedContentRegistry, fromPortable, type PortableCampaign } from "@the-running-dev/game-engine";
import { describe, expect, it } from "vitest";
import { locate } from "../src/document/locate.ts";
import { checkDocument, ENGINE_KINDS } from "../src/engine-host/check.ts";
import { loadCampaignSchema } from "../src/engine-host/schema.ts";
import type { Location } from "../src/shared/contract.ts";
import { simulationFixture, worldFixture } from "./fixtures.ts";
import { readHollowMoon } from "./support.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- the injections reach into untyped content

type Fixture = "hollow-moon" | "world" | "simulation";

/** One engine path form: an error that makes the engine emit it, the path it emits, and where `locate` puts it. */
interface Row {
  readonly form: string;
  readonly fixture: Fixture;
  readonly inject: (document: Json) => void;
  readonly code: string;
  readonly path: string;
  readonly expected: Location | null;
}

function fixture(name: Fixture): Json {
  if (name === "hollow-moon") return readHollowMoon();
  return structuredClone(name === "world" ? worldFixture() : simulationFixture());
}

const story = (nodeId: string, pointer: string): Location => ({ pointer, graphId: "story", nodeId });

// The forms, read from engine 0.19.0's dist: core/validation/tiered.js, core/registry/build.js,
// kinds/story-graph/{campaign,validate,params}.js, core/registry/compose.js,
// kinds/simulation/validate.js and kinds/world-graph/validate.js.
const ROWS: readonly Row[] = [
  // Core: the value itself, or a string key.
  { form: "core: the campaign id", fixture: "hollow-moon", inject: (d) => { d.campaign.version = "1.3.0+att"; }, code: "reserved_version_identifier", path: "hollow-moon", expected: { pointer: "/campaign/id" } },
  { form: "core: the title key", fixture: "hollow-moon", inject: (d) => { d.campaign.titleKey = "hollow-moon.no-such.title"; }, code: "missing_string_key", path: "hollow-moon.no-such.title", expected: { pointer: "/campaign/titleKey" } },
  { form: "core: a string key", fixture: "hollow-moon", inject: (d) => { d.strings["core.reason.studio_test"] = "x"; }, code: "protected_string_key", path: "core.reason.studio_test", expected: { pointer: "/strings/core.reason.studio_test" } },
  // Story graph.
  { form: "story: content", fixture: "hollow-moon", inject: (d) => { d.campaign.content.nodes.start.choices = null; }, code: "invalid_story_graph_content", path: "content", expected: { pointer: "/campaign/content" } },
  { form: "story: content.<field>", fixture: "hollow-moon", inject: (d) => { d.campaign.content.startNodeId = 3; }, code: "invalid_story_graph_content", path: "content.startNodeId", expected: { pointer: "/campaign/content/startNodeId" } },
  { form: "story: a node id", fixture: "hollow-moon", inject: (d) => { d.campaign.content.nodes.orphan = { ...structuredClone(d.campaign.content.nodes.fallen), id: "orphan" }; }, code: "unreachable_node", path: "orphan", expected: story("orphan", "/campaign/content/nodes/orphan") },
  { form: "story: a value named once", fixture: "hollow-moon", inject: (d) => { d.campaign.content.nodes.start.choices[0].goto = "no-such-scene"; }, code: "dangling_reference", path: "no-such-scene", expected: story("start", "/campaign/content/nodes/start/choices/0/goto") },
  { form: "story: a value named more than once", fixture: "hollow-moon", inject: (d) => { d.campaign.content.nodes.start.choices[1].id = "travel-road"; }, code: "duplicate_id", path: "travel-road", expected: null },
  { form: "story: <node>.awaits.values", fixture: "hollow-moon", inject: (d) => { d.campaign.content.nodes.start.awaits.values = {}; }, code: "empty_result_values", path: "start.awaits.values", expected: story("start", "/campaign/content/nodes/start/awaits/values") },
  { form: "story: <node>.<choice>.params.<name>.<bound>", fixture: "hollow-moon", inject: (d) => { d.campaign.content.nodes["road-wave"].choices[1].params.hp.min = 1.5; }, code: "invalid_param_declaration", path: "road-wave.use-potion.params.hp.min", expected: story("road-wave", "/campaign/content/nodes/road-wave/choices/1/params/hp/min") },
  { form: "story: <campaign>.<alias>", fixture: "hollow-moon", inject: (d) => { d.campaign.includes = [{ alias: "m", ref: { id: "no-such-module", version: "1.0.0" }, binding: {} }]; }, code: "include_missing", path: "hollow-moon.m", expected: { pointer: "/campaign/includes/0" } },
  { form: "story: an include cycle", fixture: "hollow-moon", inject: (d) => { d.campaign.includes = [{ alias: "m", ref: { id: "hollow-moon", version: "1.3.0" }, binding: {} }]; }, code: "include_cycle", path: "hollow-moon -> hollow-moon", expected: null },
  // World graph: always rooted at content, with [i] indexes.
  { form: "world: content.<catalog>", fixture: "world", inject: (d) => { d.campaign.content.products = {}; }, code: "invalid_array", path: "content.products", expected: { pointer: "/campaign/content/products" } },
  { form: "world: content.<catalog>[i].<field>", fixture: "world", inject: (d) => { d.campaign.content.maps[0].width = 2.5; }, code: "unsafe_integer", path: "content.maps[0].width", expected: { pointer: "/campaign/content/maps/0/width" } },
  { form: "world: content.<catalog>[i].text.<key>", fixture: "world", inject: (d) => { d.campaign.content.products[0].text.nameKey = "world-graph-mvp.no-such.name"; }, code: "missing_string_key", path: "content.products[0].text.nameKey", expected: { pointer: "/campaign/content/products/0/text/nameKey" } },
  // Simulation.
  { form: "simulation: content.<collection>", fixture: "simulation", inject: (d) => { d.campaign.content.jobs = {}; }, code: "invalid_simulation_content", path: "content.jobs", expected: { pointer: "/campaign/content/jobs" } },
  { form: "simulation: <scalar>", fixture: "simulation", inject: (d) => { d.campaign.content.weeklyTimeUnits = 0; }, code: "invalid_tuning_value", path: "weeklyTimeUnits", expected: { pointer: "/campaign/content/weeklyTimeUnits" } },
  { form: "simulation: <record>.<key>", fixture: "simulation", inject: (d) => { d.campaign.content.needDriftPerWeek = { ...d.campaign.content.needDriftPerWeek, bogus: 1 }; }, code: "unknown_tuning_key", path: "needDriftPerWeek.bogus", expected: { pointer: "/campaign/content/needDriftPerWeek/bogus" } },
  { form: "simulation: a value named once", fixture: "simulation", inject: (d) => { d.campaign.content.scenarios[0].startingHousingId = "no-such-housing"; }, code: "dangling_reference", path: "no-such-housing", expected: { pointer: "/campaign/content/scenarios/0/startingHousingId" } },
  { form: "simulation: a value named more than once", fixture: "simulation", inject: (d) => { d.campaign.content.housing.push(structuredClone(d.campaign.content.housing[0])); }, code: "duplicate_id", path: "housing-free", expected: null },
];

function injected(row: Row): PortableCampaign {
  const document = fixture(row.fixture);
  row.inject(document);
  return document as PortableCampaign;
}

function engineIssues(document: PortableCampaign): { code: string; path?: string }[] {
  const registry = buildValidatedContentRegistry([fromPortable(document).built], ENGINE_KINDS);
  return [...registry.errors, ...registry.warnings];
}

describe("locate", () => {
  it("S6.1: maps each engine path form to the JSON Pointer of what it names, one row per form", () => {
    for (const row of ROWS) {
      const document = injected(row);
      const issues = engineIssues(document);
      expect(issues, `${row.form}: the engine emits ${row.code} at ${row.path}`).toContainEqual(expect.objectContaining({ code: row.code, path: row.path }));
      expect(locate(document, row.path), row.form).toEqual(row.expected);
    }
  });

  it("names a story node by its id, and the start node's own warnings by it", () => {
    const document = readHollowMoon() as unknown as PortableCampaign;
    expect(locate(document, "road-arrive")).toEqual(story("road-arrive", "/campaign/content/nodes/road-arrive"));
  });

  it("names a story node whose id has a dot in it, and escapes one with a slash", () => {
    const document = readHollowMoon() as unknown as PortableCampaign;
    const nodes = (document.campaign.content as unknown as { nodes: Record<string, unknown> }).nodes;
    nodes["act.two"] = nodes["fallen"];
    nodes["act/three"] = nodes["fallen"];
    expect(locate(document, "act.two")).toEqual(story("act.two", "/campaign/content/nodes/act.two"));
    expect(locate(document, "act/three")).toEqual(story("act/three", "/campaign/content/nodes/act~1three"));
  });

  it("gives no location for a path that names nothing", () => {
    const document = readHollowMoon() as unknown as PortableCampaign;
    expect(locate(document, "")).toBeNull();
    expect(locate(document, "no-such-thing")).toBeNull();
    expect(locate(document, "content.")).toBeNull();
    expect(locate(document, "content[x]")).toBeNull();
  });

  // One row reaches Hollow Moon's bounded reachability search, which takes tens of seconds under load.
  it("S6.2: counts the findings, one injected error per form, that have no location", { timeout: 180_000 }, () => {
    const schema = loadCampaignSchema();
    const count = (): Record<Fixture, { engine: number; unlocated: number }> => ({
      "hollow-moon": { engine: 0, unlocated: 0 },
      world: { engine: 0, unlocated: 0 },
      simulation: { engine: 0, unlocated: 0 },
    });
    const counts = count();
    const schemaFirst: string[] = [];
    for (const row of ROWS) {
      const { findings } = checkDocument(schema, 1, injected(row));
      if (findings.every((finding) => finding.stage === "schema")) {
        schemaFirst.push(row.form);
        continue;
      }
      // The engine and reachability stages are the ones whose findings carry an engine path or node id.
      const located = findings.filter((finding) => finding.stage === "engine" || finding.stage === "reachability");
      counts[row.fixture].engine += located.length;
      counts[row.fixture].unlocated += located.filter((finding) => finding.location === null).length;
    }
    // The shape forms, the include forms and an unknown tuning key are rejected by the schema stage,
    // which locates its own findings, so the engine never reports them through `checkDocument`.
    expect(schemaFirst).toEqual([
      "story: content",
      "story: content.<field>",
      "story: <campaign>.<alias>",
      "story: an include cycle",
      "world: content.<catalog>",
      "simulation: content.<collection>",
      "simulation: <record>.<key>",
    ]);
    // Hollow Moon: the duplicate choice id, and 72 `undeclared_param` findings that emptying
    // `start.awaits.values` sets off, each naming only a variable the campaign uses in many places.
    // The simulation: the duplicate housing id. Every reachability finding is located at its node.
    expect(counts).toEqual({
      "hollow-moon": { engine: 109, unlocated: 73 },
      world: { engine: 3, unlocated: 0 },
      simulation: { engine: 4, unlocated: 1 },
    });
  });
});

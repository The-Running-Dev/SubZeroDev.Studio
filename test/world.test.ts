import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildValidatedContentRegistry, digestPortableCampaign, fromPortable } from "@the-running-dev/game-engine";
import { allocatedKeys, applyEdit, openCampaign, redo, undo } from "../src/document/index.ts";
import {
  addEdge,
  addZone,
  maps,
  moveItem,
  paintTerrain,
  placeItem,
  removeEdge,
  removeItem,
  removeZone,
  setEdge,
  setItemOpen,
  setTopology,
  setZone,
  toggleExit,
  toggleSpawn,
} from "../src/document/world.ts";
import { ENGINE_KINDS } from "../src/engine-host/check.ts";
import { loadCampaignSchema } from "../src/engine-host/schema.ts";
import { openCampaignFile } from "../src/files/open.ts";
import { saveCampaignFile } from "../src/files/save.ts";
import type { Edit, OpenCampaign, PortableCampaign } from "../src/shared/contract.ts";
import { LAYOUT_FIXTURE_ID, layoutFixture, worldFixture } from "./fixtures.ts";
import { readHollowMoon, writeFiles } from "./support.ts";

const schema = loadCampaignSchema();
const MAPS = "/campaign/content/maps";
const SCENARIOS = "/campaign/content/scenarios";
// The engine sorts maps by id, so the unused meadow comes before the shared plaza.
const MEADOW = `${MAPS}/0`;
const PLAZA = `${MAPS}/1`;

function opened(document: PortableCampaign): OpenCampaign {
  return openCampaign("/c/fixture.campaign.json", document, digestPortableCampaign(document));
}

function applied(campaign: OpenCampaign, edit: Edit): OpenCampaign {
  const result = applyEdit(campaign, edit);
  if (!result.ok) throw new Error(`${edit.label} did not apply: ${JSON.stringify(result.error)}`);
  return result.value;
}

/** The pointers of the smallest parts of `before` and `after` that differ. */
function changedPaths(before: unknown, after: unknown, at = ""): string[] {
  if (before === after) return [];
  const bothObjects = typeof before === "object" && before !== null && typeof after === "object" && after !== null;
  if (!bothObjects || Array.isArray(before) !== Array.isArray(after)) return [at];
  if (Array.isArray(before) && Array.isArray(after) && before.length !== after.length) return [at];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].flatMap((key) =>
    changedPaths((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], `${at}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`),
  );
}

function engineErrors(document: PortableCampaign): readonly unknown[] {
  return buildValidatedContentRegistry([fromPortable(document).built], ENGINE_KINDS).errors;
}

describe("S11.1: map projections", () => {
  it("the world fixture is one 5×3 all-sand orthogonal map with a spawn, an exit and an open kiosk", () => {
    const projections = maps(worldFixture());
    expect(projections).toHaveLength(1);
    const [beach] = projections;
    expect(beach).toMatchObject({
      mapId: "beach",
      scenarioId: "opening",
      at: `${MAPS}/0`,
      scenarioAt: `${SCENARIOS}/0`,
      width: 5,
      height: 3,
      defaultTerrainId: "sand",
      topology: "orthogonal_grid",
      edges: [],
      zones: [],
      spawnPoints: [{ x: 0, y: 1 }],
      exits: [{ x: 4, y: 1 }],
      sharedBy: ["opening"],
    });
    expect(beach?.terrain).toEqual(Array.from({ length: 3 }, () => Array.from({ length: 5 }, () => "sand")));
    expect(beach?.placements).toEqual([
      {
        layer: "building",
        definitionId: "kiosk",
        cell: { x: 1, y: 1 },
        rotation: 0,
        open: true,
        footprint: { width: 1, height: 1 },
        at: `${SCENARIOS}/0/buildingPlacements/0`,
      },
    ]);
  });

  it("the layout fixture is one projection per scenario, then the map no scenario uses", () => {
    const projections = maps(layoutFixture());
    expect(projections.map((projection) => [projection.scenarioId, projection.mapId])).toEqual([
      ["harbour-day", "plaza"],
      ["harbour-night", "plaza"],
      [null, "meadow"],
    ]);
    const [day, night, meadow] = projections as [(typeof projections)[0], (typeof projections)[0], (typeof projections)[0]];
    // The two scenarios share the map: its terrain, zones and edges are the same, its placements their own.
    for (const field of ["at", "terrain", "zones", "edges", "spawnPoints", "exits", "sharedBy"] as const) expect(night[field]).toEqual(day[field]);
    expect(day.sharedBy).toEqual(["harbour-day", "harbour-night"]);
    expect(day.terrain[0]).toEqual(["stone", "grass", "grass", "grass"]);
    expect(day.topology).toBe("explicit");
    expect(day.edges).toHaveLength(6);
    expect(day.edges[3]).toEqual({ from: { x: 2, y: 1 }, to: { x: 1, y: 1 }, edgeCost: 1, allowed: false, at: `${PLAZA}/topology/edges/3` });
    expect(day.zones).toEqual([
      { id: "market", name: "zone-market name", cells: [{ x: 1, y: 0 }, { x: 2, y: 0 }], serviceRadius: 1, maxOccupancy: 4, at: `${PLAZA}/zones/0` },
    ]);
    expect(day.placements.map((placement) => [placement.layer, placement.definitionId, placement.cell, placement.rotation, placement.open])).toEqual([
      ["building", "kiosk", { x: 1, y: 1 }, 0, true],
      ["scenery", "palm", { x: 0, y: 2 }, 90, null],
    ]);
    expect(night.placements.map((placement) => [placement.definitionId, placement.cell, placement.open, placement.at])).toEqual([
      ["kiosk", { x: 2, y: 2 }, false, `${SCENARIOS}/1/buildingPlacements/0`],
    ]);
    expect(meadow).toMatchObject({ scenarioId: null, scenarioAt: null, at: `${MEADOW}`, topology: "orthogonal_grid", edges: [], placements: [], sharedBy: [] });
  });

  it("a story graph has no maps", () => {
    expect(maps(readHollowMoon() as unknown as PortableCampaign)).toEqual([]);
  });

  it("a scenario naming a missing map is listed with no grid; a placement of a missing definition has no footprint", () => {
    const document = layoutFixture();
    const scenario = (document.campaign.content as unknown as { scenarios: Record<string, unknown>[] }).scenarios[1] as Record<string, unknown>;
    scenario.mapId = "no-such-map";
    (scenario.buildingPlacements as Record<string, unknown>[])[0]!.definitionId = "no-such-building";
    const night = maps(document)[1];
    expect(night).toMatchObject({ mapId: "no-such-map", scenarioId: "harbour-night", at: `${SCENARIOS}/1/mapId`, width: 0, height: 0, terrain: [] });
    expect(night?.placements[0]).toMatchObject({ definitionId: "no-such-building", footprint: null });
    expect(maps(document)[0]?.sharedBy).toEqual(["harbour-day"]);
  });

  it("a placement turned 90 or 270 degrees covers its footprint with width and height swapped, as the engine places it", () => {
    const document = worldFixture();
    const content = document.campaign.content as unknown as { buildings: { id: string; footprint: { width: number; height: number } }[] };
    content.buildings.find((building) => building.id === "stall")!.footprint = { width: 2, height: 1 };
    const footprints = ([0, 90, 180, 270] as const).map((rotation) => {
      const campaign = opened(document);
      const placed = applied(campaign, placeItem(campaign.document, "opening", "building", "stall", { x: 3, y: 0 }, rotation, true));
      return maps(placed.document)[0]?.placements[1]?.footprint;
    });
    expect(footprints).toEqual([{ width: 2, height: 1 }, { width: 1, height: 2 }, { width: 2, height: 1 }, { width: 1, height: 2 }]);
  });
});

describe("S11.3: placing a building", () => {
  it("an open stall at (3,1) in the world fixture saves, reopens, passes the schema and the engine, and undoes", async () => {
    const folder = writeFiles({});
    const path = join(folder, "world.campaign.json");
    const campaign = opened(worldFixture());
    const placed = applied(campaign, placeItem(campaign.document, "opening", "building", "stall", { x: 3, y: 1 }, 0, true));
    const stall = { layer: "building", definitionId: "stall", cell: { x: 3, y: 1 }, rotation: 0, open: true, footprint: { width: 1, height: 1 } };
    expect(maps(placed.document)[0]?.placements[1]).toMatchObject(stall);

    expect((await saveCampaignFile(path, placed.document, null)).ok).toBe(true);
    const reopened = await openCampaignFile(path);
    if (!reopened.ok) throw new Error("the saved file did not open");
    const document = reopened.value.document as PortableCampaign;
    expect(maps(document)[0]?.placements[1]).toMatchObject(stall);
    expect(schema.validate(document)).toEqual([]);
    expect(engineErrors(document)).toEqual([]);

    const undone = undo(placed);
    expect(maps(undone.document)[0]?.placements).toHaveLength(1);
    expect(undone.document).toEqual(campaign.document);
    expect(maps(redo(undone).document)[0]?.placements[1]).toMatchObject(stall);
  });

  it("writes open only for a building", () => {
    const document = layoutFixture();
    const edit = placeItem(document, "harbour-night", "scenery", "palm", { x: 3, y: 0 }, 90, true);
    expect(edit.operations).toEqual([{ op: "add", path: `${SCENARIOS}/1/sceneryPlacements/-`, value: { definitionId: "palm", x: 3, y: 0, rotation: 90 } }]);
  });
});

describe("S11.4: each map edit changes only what it names, and undo restores the document", () => {
  const layout = () => opened(layoutFixture());
  const key = (entity: string, field: string) => `${LAYOUT_FIXTURE_ID}.${entity}.${field}`;
  const strings = (...keys: string[]) => keys.map((name) => `/strings/${name}`);

  const rows: { name: string; edit: (document: PortableCampaign) => Edit; changes: string[] }[] = [
    { name: "placeItem", edit: (d) => placeItem(d, "harbour-night", "scenery", "palm", { x: 3, y: 0 }, 0, false), changes: [`${SCENARIOS}/1/sceneryPlacements`] },
    { name: "moveItem", edit: (d) => moveItem(d, `${SCENARIOS}/0/buildingPlacements/0`, { x: 2, y: 0 }, 0), changes: [`${SCENARIOS}/0/buildingPlacements/0/x`, `${SCENARIOS}/0/buildingPlacements/0/y`] },
    { name: "moveItem (rotation)", edit: (d) => moveItem(d, `${SCENARIOS}/0/sceneryPlacements/0`, { x: 0, y: 2 }, 0), changes: [`${SCENARIOS}/0/sceneryPlacements/0/rotation`] },
    { name: "setItemOpen", edit: (d) => setItemOpen(d, `${SCENARIOS}/0/buildingPlacements/0`, false), changes: [`${SCENARIOS}/0/buildingPlacements/0/open`] },
    { name: "removeItem", edit: (d) => removeItem(d, `${SCENARIOS}/0/sceneryPlacements/0`), changes: [`${SCENARIOS}/0/sceneryPlacements`] },
    { name: "paintTerrain (new override)", edit: (d) => paintTerrain(d, "plaza", [{ x: 3, y: 2 }, { x: 3, y: 2 }], "stone"), changes: [`${PLAZA}/terrainOverrides`] },
    { name: "paintTerrain (in place)", edit: (d) => paintTerrain(d, "plaza", [{ x: 0, y: 0 }], "water"), changes: [`${PLAZA}/terrainOverrides/0/terrainId`] },
    { name: "paintTerrain (default)", edit: (d) => paintTerrain(d, "plaza", [{ x: 0, y: 0 }], "grass"), changes: [`${PLAZA}/terrainOverrides`] },
    { name: "toggleSpawn (off)", edit: (d) => toggleSpawn(d, "plaza", { x: 0, y: 1 }), changes: [`${PLAZA}/spawnPoints`] },
    { name: "toggleSpawn (on)", edit: (d) => toggleSpawn(d, "plaza", { x: 0, y: 2 }), changes: [`${PLAZA}/spawnPoints`] },
    { name: "toggleExit", edit: (d) => toggleExit(d, "plaza", { x: 3, y: 1 }), changes: [`${PLAZA}/exits`] },
    { name: "addZone", edit: (d) => addZone(d, "plaza", "pier", "Pier", [{ x: 3, y: 2 }]), changes: [`${PLAZA}/zones`, ...strings(key("pier", "name"), key("pier", "description"))] },
    { name: "setZone (cells)", edit: (d) => setZone(d, `${PLAZA}/zones/0`, { cells: [{ x: 3, y: 0 }] }), changes: [`${PLAZA}/zones/0/cells`] },
    { name: "setZone (radius)", edit: (d) => setZone(d, `${PLAZA}/zones/0`, { serviceRadius: 2 }), changes: [`${PLAZA}/zones/0/serviceRadius`] },
    { name: "setZone (no limit)", edit: (d) => setZone(d, `${PLAZA}/zones/0`, { maxOccupancy: null }), changes: [`${PLAZA}/zones/0/maxOccupancy`] },
    { name: "removeZone", edit: (d) => removeZone(opened(d), `${PLAZA}/zones/0`), changes: [`${PLAZA}/zones`] },
    { name: "addEdge", edit: (d) => addEdge(d, "plaza", { x: 3, y: 1 }, { x: 3, y: 2 }, 1, true), changes: [`${PLAZA}/topology/edges`] },
    { name: "setEdge", edit: (d) => setEdge(d, `${PLAZA}/topology/edges/1`, { edgeCost: 5, allowed: false }), changes: [`${PLAZA}/topology/edges/1/edgeCost`, `${PLAZA}/topology/edges/1/allowed`] },
    { name: "removeEdge", edit: (d) => removeEdge(d, `${PLAZA}/topology/edges/0`), changes: [`${PLAZA}/topology/edges`] },
    { name: "setTopology (orthogonal)", edit: (d) => setTopology(d, "plaza", "orthogonal_grid"), changes: [`${PLAZA}/topology/kind`, `${PLAZA}/topology/edges`] },
    { name: "setTopology (explicit)", edit: (d) => setTopology(d, "meadow", "explicit"), changes: [`${MEADOW}/topology/kind`, `${MEADOW}/topology/edges`] },
  ];

  for (const row of rows)
    it(row.name, () => {
      const before = layout();
      const after = applied(before, row.edit(before.document));
      expect(changedPaths(before.document, after.document).sort()).toEqual([...row.changes].sort());
      const undone = undo(after);
      expect(undone.document).toEqual(before.document);
      expect(JSON.stringify(undone.document)).toBe(JSON.stringify(before.document));
    });

  it("painting the default terrain removes the override, and the projection shows the default", () => {
    const campaign = layout();
    const painted = applied(campaign, paintTerrain(campaign.document, "plaza", [{ x: 0, y: 0 }], "grass"));
    expect((painted.document.campaign.content as unknown as { maps: { terrainOverrides: unknown[] }[] }).maps[0]?.terrainOverrides).toEqual([]);
    expect(maps(painted.document)[0]?.terrain[0]?.[0]).toBe("grass");
  });

  it("adding a zone allocates two keys and removing it frees them; removing a zone this window did not add keeps its keys", () => {
    const campaign = layout();
    const added = applied(campaign, addZone(campaign.document, "plaza", "pier", "Pier", [{ x: 3, y: 2 }]));
    const keys = [key("pier", "name"), key("pier", "description")];
    expect([...allocatedKeys(added)].sort()).toEqual([...keys].sort());
    expect(keys.map((name) => added.document.strings[name])).toEqual(["Pier", ""]);
    expect(maps(added.document)[0]?.zones[1]).toMatchObject({ id: "pier", name: "Pier", serviceRadius: 0, maxOccupancy: null });
    const removed = applied(added, removeZone(added, `${PLAZA}/zones/1`));
    expect(keys.filter((name) => Object.hasOwn(removed.document.strings, name))).toEqual([]);
    expect(removed.document).toEqual(campaign.document);

    const market = applied(campaign, removeZone(campaign, `${PLAZA}/zones/0`));
    expect(market.document.strings).toEqual(campaign.document.strings);
  });

  it("switching to an orthogonal grid and undoing restores the edges in order; explicit starts with none", () => {
    const campaign = layout();
    const edges = maps(campaign.document)[0]?.edges;
    const grid = applied(campaign, setTopology(campaign.document, "plaza", "orthogonal_grid"));
    expect(maps(grid.document)[0]).toMatchObject({ topology: "orthogonal_grid", edges: [] });
    expect(maps(undo(grid).document)[0]?.edges).toEqual(edges);
    const explicit = applied(grid, setTopology(grid.document, "plaza", "explicit"));
    expect(maps(explicit.document)[0]).toMatchObject({ topology: "explicit", edges: [] });
  });

  it("an edit naming a missing map, scenario or pointer is refused as path-not-found", () => {
    const campaign = layout();
    const edits = [
      placeItem(campaign.document, "no-such-scenario", "building", "kiosk", { x: 0, y: 0 }, 0, true),
      paintTerrain(campaign.document, "no-such-map", [{ x: 0, y: 0 }], "grass"),
      toggleSpawn(campaign.document, "no-such-map", { x: 0, y: 0 }),
      addZone(campaign.document, "no-such-map", "pier", "Pier", []),
      addEdge(campaign.document, "meadow", { x: 0, y: 0 }, { x: 1, y: 0 }, 1, true),
      moveItem(campaign.document, `${SCENARIOS}/0/buildingPlacements/9`, { x: 0, y: 0 }, 0),
      setZone(campaign.document, `${PLAZA}/zones/9`, { serviceRadius: 1 }),
      removeEdge(campaign.document, `${PLAZA}/topology/edges/9`),
      setTopology(campaign.document, "no-such-map", "explicit"),
    ];
    for (const edit of edits) {
      const result = applyEdit(campaign, edit);
      expect(result.ok ? null : result.error.kind, edit.label).toBe("path-not-found");
    }
  });
});

describe("S11.5: digests survive a save with no edit", () => {
  for (const [name, fixture] of [["world", worldFixture], ["layout", layoutFixture]] as const)
    it(`the ${name} fixture opens, saves and reopens with its digest`, async () => {
      const document = fixture();
      const digest = digestPortableCampaign(document);
      const folder = writeFiles({ "f.campaign.json": `${JSON.stringify(document, null, 2)}\n` });
      const path = join(folder, "f.campaign.json");
      const first = await openCampaignFile(path);
      if (!first.ok) throw new Error("did not open");
      expect(first.value.digest).toBe(digest);
      const campaign = openCampaign(path, first.value.document as PortableCampaign, digest);
      expect((await saveCampaignFile(path, campaign.document, digest)).ok).toBe(true);
      const second = await openCampaignFile(path);
      expect(second.ok && second.value.digest).toBe(digest);
      expect(digestPortableCampaign(JSON.parse(readFileSync(path, "utf8")))).toBe(digest);
    });

  it("editing one zone leaves the explicit edges deep-equal through a save", async () => {
    const campaign = opened(layoutFixture());
    const edges = (campaign.document.campaign.content as unknown as { maps: { topology: unknown }[] }).maps[0]?.topology;
    const edited = applied(campaign, setZone(campaign.document, `${PLAZA}/zones/0`, { serviceRadius: 3 }));
    const path = join(writeFiles({}), "f.campaign.json");
    expect((await saveCampaignFile(path, edited.document, null)).ok).toBe(true);
    const reopened = JSON.parse(readFileSync(path, "utf8")) as { campaign: { content: { maps: { topology: unknown }[] } } };
    expect(reopened.campaign.content.maps[0]?.topology).toEqual(edges);
  });

  it("the layout fixture passes the schema and the engine with no errors", () => {
    const document = layoutFixture();
    expect(schema.validate(document)).toEqual([]);
    expect(engineErrors(document)).toEqual([]);
  });
});

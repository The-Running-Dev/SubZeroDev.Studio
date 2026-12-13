// The map editor's pure helpers (src/ui/map-view.ts), on the layout fixture's projections.
import { describe, expect, it } from "vitest";
import { maps } from "../src/document/world.ts";
import {
  definitionIds,
  findingCell,
  initialView,
  newZoneId,
  otherScenarios,
  placementsAt,
  sameView,
  toggledCells,
  viewLabel,
  zonesAt,
} from "../src/ui/map-view.ts";
import { layoutFixture, worldFixture } from "./fixtures.ts";
import { readHollowMoon } from "./support.ts";
import type { MapProjection, PortableCampaign } from "../src/shared/contract.ts";

const layout = layoutFixture();
const views = maps(layout);
const PLAZA = "/campaign/content/maps/1";
const DAY = "/campaign/content/scenarios/0";
const NIGHT = "/campaign/content/scenarios/1";

function view(index: number): MapProjection {
  const found = views[index];
  if (found === undefined) throw new Error(`no view ${index}`);
  return found;
}

describe("the map editor's choices", () => {
  it("offers the ids the document defines, in document order, and nothing for a story", () => {
    expect(definitionIds(layout, "building")).toEqual(["kiosk"]);
    expect(definitionIds(layout, "scenery")).toEqual(["palm"]);
    expect(definitionIds(layout, "terrain")).toEqual(["grass", "stone", "water"]);
    expect(definitionIds(worldFixture(), "building")).toEqual(["hut", "kiosk", "stall"]);
    expect(definitionIds(readHollowMoon() as unknown as PortableCampaign, "terrain")).toEqual([]);
  });

  it("labels each view by its scenario, or by the map no scenario uses, or the map a scenario names but lacks", () => {
    expect(views.map(viewLabel)).toEqual(["harbour-day · map plaza", "harbour-night · map plaza", "Map meadow (no scenario)"]);
    const broken = structuredClone(layout);
    (broken.campaign.content as unknown as { scenarios: { mapId: string }[] }).scenarios[1]!.mapId = "gone";
    expect(viewLabel(maps(broken)[1]!)).toBe("harbour-night (map gone is missing)");
  });
});

describe("which view the window shows", () => {
  it("opens on the start scenario's view, else the first", () => {
    expect(initialView(views, layout)).toBe(0);
    const night = structuredClone(layout);
    (night.campaign.content as unknown as { startScenarioId: string }).startScenarioId = "harbour-night";
    expect(initialView(maps(night), night)).toBe(1);
    (night.campaign.content as unknown as { startScenarioId: string }).startScenarioId = "nowhere";
    expect(initialView(maps(night), night)).toBe(0);
  });

  it("keeps the same scenario, or the same unused map, across a new projection", () => {
    const reversed = [...views].reverse();
    expect(sameView(reversed, view(1))).toBe(1);
    expect(sameView(reversed, view(2))).toBe(0);
    expect(sameView(reversed, null)).toBe(0);
    expect(sameView(views.slice(0, 1), view(1))).toBe(0);
  });

  it("names the other scenarios a change to the map reaches", () => {
    expect(otherScenarios(view(0))).toEqual(["harbour-night"]);
    expect(otherScenarios(view(1))).toEqual(["harbour-day"]);
    expect(otherScenarios(view(2))).toEqual([]);
  });
});

describe("what stands on a cell", () => {
  it("finds placements by footprint and zones by cell", () => {
    expect(placementsAt(view(0), { x: 1, y: 1 }).map((placement) => placement.definitionId)).toEqual(["kiosk"]);
    expect(placementsAt(view(0), { x: 0, y: 2 }).map((placement) => placement.definitionId)).toEqual(["palm"]);
    expect(placementsAt(view(0), { x: 2, y: 2 })).toEqual([]);
    expect(zonesAt(view(0), { x: 2, y: 0 }).map((zone) => zone.id)).toEqual(["market"]);
    expect(zonesAt(view(0), { x: 3, y: 0 })).toEqual([]);
  });

  it("anchors a placement whose definition is missing at its own cell", () => {
    const unknown = structuredClone(layout);
    (unknown.campaign.content as unknown as { scenarios: { buildingPlacements: { definitionId: string }[] }[] }).scenarios[0]!.buildingPlacements[0]!.definitionId = "gone";
    const shown = maps(unknown)[0]!;
    expect(placementsAt(shown, { x: 1, y: 1 }).map((placement) => placement.footprint)).toEqual([null]);
    expect(placementsAt(shown, { x: 2, y: 1 })).toEqual([]);
  });

  it("names a new zone with an id the map does not use, and toggles a zone's cell", () => {
    expect(newZoneId(view(0))).toBe("zone-2");
    expect(newZoneId(view(2))).toBe("zone-1");
    const market = view(0).zones[0]!;
    expect(toggledCells(market, { x: 3, y: 0 })).toEqual([{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }]);
    expect(toggledCells(market, { x: 1, y: 0 })).toEqual([{ x: 2, y: 0 }]);
  });
});

describe("a finding's place on the map", () => {
  it("is the cell of the placement, edge, zone cell, spawn point or exit the pointer names", () => {
    expect(findingCell(views, `${DAY}/buildingPlacements/0/x`, 0)).toEqual({ view: 0, cell: { x: 1, y: 1 } });
    expect(findingCell(views, `${DAY}/sceneryPlacements/0`, 0)).toEqual({ view: 0, cell: { x: 0, y: 2 } });
    // An edge's finding is at the cell it leaves, whatever order the file keeps its edges in.
    const edge = view(0).edges[2]!;
    expect(edge.at).toBe(`${PLAZA}/topology/edges/2`);
    expect(findingCell(views, `${edge.at}/to`, 0)).toEqual({ view: 0, cell: edge.from });
    expect(findingCell(views, `${PLAZA}/zones/0/cells/1`, 0)).toEqual({ view: 0, cell: { x: 2, y: 0 } });
    expect(findingCell(views, `${PLAZA}/zones/0/serviceRadius`, 0)).toEqual({ view: 0, cell: { x: 1, y: 0 } });
    expect(findingCell(views, `${PLAZA}/spawnPoints/0`, 0)).toEqual({ view: 0, cell: { x: 0, y: 1 } });
    expect(findingCell(views, `${PLAZA}/exits/0/x`, 0)).toEqual({ view: 0, cell: { x: 3, y: 1 } });
  });

  it("keeps the current view when it shows the place, and otherwise opens the first that does", () => {
    expect(findingCell(views, `${PLAZA}/exits/0`, 1)).toEqual({ view: 1, cell: { x: 3, y: 1 } });
    expect(findingCell(views, `${NIGHT}/buildingPlacements/0`, 0)).toEqual({ view: 1, cell: { x: 2, y: 2 } });
    expect(findingCell(views, "/campaign/content/maps/0/exits/0", 0)).toEqual({ view: 2, cell: { x: 2, y: 1 } });
  });

  it("has no cell for the map or scenario as a whole, and no place for a pointer outside every map", () => {
    expect(findingCell(views, `${PLAZA}/terrainOverrides/0/terrainId`, 0)).toEqual({ view: 0, cell: null });
    expect(findingCell(views, `${NIGHT}/startingCashCents`, 0)).toEqual({ view: 1, cell: null });
    expect(findingCell(views, "/campaign/content/buildings/0", 0)).toBeNull();
    expect(findingCell(views, "/campaign/content/maps/10", 0)).toBeNull();
  });
});

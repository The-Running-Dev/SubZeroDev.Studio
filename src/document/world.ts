// World maps: a world-graph campaign's maps as each scenario lays them out, rebuilt from the document on
// every revision and never stored, and the edits that change them. Each edit is one undoable step and
// writes only the entries it names; Studio checks nothing about the layout, the engine does.
import type {
  Cell,
  Edit,
  MapEdgeView,
  MapProjection,
  OpenCampaign,
  PlacementLayer,
  PlacementView,
  PortableCampaign,
  Rotation,
  ZoneView,
} from "../shared/contract.js";
import { allocateKey } from "./index.js";
import { orphanedKeys, stringPointer } from "./keys.js";
import { valueAt } from "./patch.js";

export const MAPS_POINTER = "/campaign/content/maps";
export const SCENARIOS_POINTER = "/campaign/content/scenarios";

interface WorldMap {
  readonly id?: unknown;
  readonly width?: unknown;
  readonly height?: unknown;
  readonly defaultTerrainId?: unknown;
  readonly terrainOverrides?: readonly { readonly position?: Cell; readonly terrainId?: unknown }[];
  readonly topology?: { readonly kind?: unknown; readonly edges?: readonly { readonly from?: Cell; readonly to?: Cell; readonly edgeCost?: unknown; readonly allowed?: unknown }[] };
  readonly zones?: readonly { readonly id?: unknown; readonly text?: { readonly nameKey?: unknown }; readonly cells?: readonly Cell[]; readonly serviceRadius?: unknown; readonly maxOccupancy?: unknown }[];
  readonly spawnPoints?: readonly Cell[];
  readonly exits?: readonly Cell[];
}

interface Placement { readonly definitionId?: unknown; readonly x?: unknown; readonly y?: unknown; readonly rotation?: unknown; readonly open?: unknown }

interface Scenario {
  readonly id?: unknown;
  readonly mapId?: unknown;
  readonly buildingPlacements?: readonly Placement[];
  readonly sceneryPlacements?: readonly Placement[];
}

interface Definition { readonly id?: unknown; readonly footprint?: { readonly width?: unknown; readonly height?: unknown } }

/**
 * One projection per scenario in document order, each of the map it names with its own placements,
 * then one per map no scenario names, in document order. A scenario that names a missing map is
 * listed with no grid, `at` naming its `mapId`. Empty for every kind but world-graph.
 */
export function maps(document: PortableCampaign): readonly MapProjection[] {
  if (document.campaign.kindId !== "world-graph") return [];
  const worldMaps = listAt<WorldMap>(document, MAPS_POINTER);
  const scenarios = listAt<Scenario>(document, SCENARIOS_POINTER);
  const sharedBy = (mapId: unknown) => scenarios.filter((scenario) => scenario.mapId === mapId).map((scenario) => String(scenario.id));
  const projections: MapProjection[] = [];
  scenarios.forEach((scenario, index) => {
    const scenarioAt = `${SCENARIOS_POINTER}/${index}`;
    const mapIndex = worldMaps.findIndex((map) => map.id === scenario.mapId);
    const placements = placementsOf(document, scenario, scenarioAt);
    const map = worldMaps[mapIndex];
    if (map === undefined) projections.push(missingMap(scenario, scenarioAt, placements, sharedBy(scenario.mapId)));
    else projections.push(project(document, map, mapIndex, String(scenario.id), scenarioAt, placements, sharedBy(map.id)));
  });
  worldMaps.forEach((map, index) => {
    if (!scenarios.some((scenario) => scenario.mapId === map.id)) projections.push(project(document, map, index, null, null, [], []));
  });
  return projections;
}

/** A new placement at the end of the scenario's list for `layer`. `open` is written only for a building. */
export function placeItem(
  document: PortableCampaign,
  scenarioId: string,
  layer: PlacementLayer,
  definitionId: string,
  cell: Cell,
  rotation: Rotation,
  open: boolean,
): Edit {
  const value =
    layer === "building"
      ? { definitionId, x: cell.x, y: cell.y, rotation, open }
      : { definitionId, x: cell.x, y: cell.y, rotation };
  return {
    label: `Place ${definitionId} at ${cellName(cell)} in ${scenarioId}`,
    operations: [{ op: "add", path: `${scenarioPointer(document, scenarioId)}/${listOf(layer)}/-`, value }],
  };
}

export function moveItem(document: PortableCampaign, at: string, cell: Cell, rotation: Rotation): Edit {
  return {
    label: `Move ${definitionAt(document, at)} to ${cellName(cell)}, rotation ${rotation}`,
    operations: [
      { op: "replace", path: `${at}/x`, value: cell.x },
      { op: "replace", path: `${at}/y`, value: cell.y },
      { op: "replace", path: `${at}/rotation`, value: rotation },
    ],
  };
}

export function setItemOpen(document: PortableCampaign, at: string, open: boolean): Edit {
  return { label: `${open ? "Open" : "Close"} ${definitionAt(document, at)}`, operations: [{ op: "replace", path: `${at}/open`, value: open }] };
}

export function removeItem(document: PortableCampaign, at: string): Edit {
  return { label: `Remove ${definitionAt(document, at)}`, operations: [{ op: "remove", path: at }] };
}

/**
 * Paints `cells` with `terrainId`. Painting the map's default terrain removes the cells' overrides;
 * any other terrain replaces a cell's override in place or appends one.
 */
export function paintTerrain(document: PortableCampaign, mapId: string, cells: readonly Cell[], terrainId: string): Edit {
  const at = mapPointer(document, mapId);
  const map = valueAt(document, at) as WorldMap | undefined;
  const label = `Paint ${terrainId} on ${cells.length === 1 && cells[0] !== undefined ? cellName(cells[0]) : `${cells.length} cells`} of ${mapId}`;
  if (map === undefined) return { label, operations: [{ op: "add", path: `${at}/terrainOverrides/-`, value: null }] };
  const overrides = map.terrainOverrides ?? [];
  const indexOf = (cell: Cell) => overrides.findIndex((entry) => entry.position?.x === cell.x && entry.position?.y === cell.y);
  const unique = cells.filter((cell, index) => cells.findIndex((other) => sameCell(other, cell)) === index);
  if (terrainId === map.defaultTerrainId) {
    // Removed from the last index back, so each index still names the override it found.
    const indices = unique.map(indexOf).filter((index) => index >= 0).sort((a, b) => b - a);
    return { label, operations: indices.map((index) => ({ op: "remove" as const, path: `${at}/terrainOverrides/${index}` })) };
  }
  return {
    label,
    operations: unique.map((cell) => {
      const index = indexOf(cell);
      return index >= 0
        ? { op: "replace" as const, path: `${at}/terrainOverrides/${index}/terrainId`, value: terrainId }
        : { op: "add" as const, path: `${at}/terrainOverrides/-`, value: { position: { x: cell.x, y: cell.y }, terrainId } };
    }),
  };
}

export function toggleSpawn(document: PortableCampaign, mapId: string, cell: Cell): Edit {
  return toggleCell(document, mapId, "spawnPoints", "spawn point", cell);
}

export function toggleExit(document: PortableCampaign, mapId: string, cell: Cell): Edit {
  return toggleCell(document, mapId, "exits", "exit", cell);
}

/** A new zone, its name and description keys allocated as `<campaign id>.<zone id>.name` and `.description`. */
export function addZone(document: PortableCampaign, mapId: string, zoneId: string, name: string, cells: readonly Cell[]): Edit {
  const nameKey = allocateKey(document, zoneId, "name");
  const descriptionKey = allocateKey(document, zoneId, "description");
  return {
    label: `Add zone ${zoneId} to ${mapId}`,
    operations: [
      {
        op: "add",
        path: `${mapPointer(document, mapId)}/zones/-`,
        value: { id: zoneId, text: { nameKey, descriptionKey }, cells: cells.map(({ x, y }) => ({ x, y })), serviceRadius: 0, maxOccupancy: null },
      },
      { op: "add", path: stringPointer(nameKey), value: name },
      { op: "add", path: stringPointer(descriptionKey), value: "" },
    ],
  };
}

/**
 * Changes a zone's cells, service radius or occupancy limit. The zone is replaced whole, with only the
 * named fields changed, because an occupancy limit goes between a number and null.
 */
export function setZone(
  document: PortableCampaign,
  at: string,
  change: { readonly cells?: readonly Cell[]; readonly serviceRadius?: number; readonly maxOccupancy?: number | null },
): Edit {
  const zone = valueAt(document, at) as Record<string, unknown> | undefined;
  const next: Record<string, unknown> = { ...zone };
  if (change.cells !== undefined) next.cells = change.cells.map(({ x, y }) => ({ x, y }));
  if (change.serviceRadius !== undefined) next.serviceRadius = change.serviceRadius;
  if (change.maxOccupancy !== undefined) next.maxOccupancy = change.maxOccupancy;
  return { label: `Change zone ${String(zone?.id ?? at)}`, operations: [{ op: "replace", path: at, value: next }] };
}

/** Removes a zone, and with it the keys this window allocated for it that nothing else references. */
export function removeZone(campaign: OpenCampaign, at: string): Edit {
  const zone = valueAt(campaign.document, at) as { id?: unknown } | undefined;
  return { label: `Remove zone ${String(zone?.id ?? at)}`, operations: [{ op: "remove", path: at }, ...orphanedKeys(campaign, at)] };
}

export function addEdge(document: PortableCampaign, mapId: string, from: Cell, to: Cell, edgeCost: number, allowed: boolean): Edit {
  return {
    label: `Add edge ${cellName(from)} to ${cellName(to)} on ${mapId}`,
    operations: [
      {
        op: "add",
        path: `${mapPointer(document, mapId)}/topology/edges/-`,
        value: { from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y }, edgeCost, allowed },
      },
    ],
  };
}

export function setEdge(document: PortableCampaign, at: string, change: { readonly edgeCost?: number; readonly allowed?: boolean }): Edit {
  const operations: Edit["operations"][number][] = [];
  if (change.edgeCost !== undefined) operations.push({ op: "replace", path: `${at}/edgeCost`, value: change.edgeCost });
  if (change.allowed !== undefined) operations.push({ op: "replace", path: `${at}/allowed`, value: change.allowed });
  return { label: `Change edge ${edgeName(document, at)}`, operations };
}

export function removeEdge(document: PortableCampaign, at: string): Edit {
  return { label: `Remove edge ${edgeName(document, at)}`, operations: [{ op: "remove", path: at }] };
}

/** Explicit topology starts with no edges; an orthogonal grid drops them. One edit either way, so undo restores them. */
export function setTopology(document: PortableCampaign, mapId: string, kind: "orthogonal_grid" | "explicit"): Edit {
  const value = kind === "explicit" ? { kind, edges: [] } : { kind };
  return {
    label: `Make ${mapId} ${kind === "explicit" ? "explicit edges" : "an orthogonal grid"}`,
    operations: [{ op: "replace", path: `${mapPointer(document, mapId)}/topology`, value }],
  };
}

function project(
  document: PortableCampaign,
  map: WorldMap,
  index: number,
  scenarioId: string | null,
  scenarioAt: string | null,
  placements: readonly PlacementView[],
  sharedBy: readonly string[],
): MapProjection {
  const at = `${MAPS_POINTER}/${index}`;
  const width = count(map.width);
  const height = count(map.height);
  const defaultTerrainId = String(map.defaultTerrainId ?? "");
  const terrain = Array.from({ length: height }, () => Array.from({ length: width }, () => defaultTerrainId));
  for (const override of map.terrainOverrides ?? []) {
    const row = override.position === undefined ? undefined : terrain[override.position.y];
    if (row !== undefined && override.position !== undefined && override.position.x >= 0 && override.position.x < width)
      row[override.position.x] = String(override.terrainId);
  }
  const explicit = map.topology?.kind === "explicit";
  const edges: MapEdgeView[] = explicit
    ? (map.topology?.edges ?? []).map((edge, i) => ({
        from: cellOf(edge.from),
        to: cellOf(edge.to),
        edgeCost: Number(edge.edgeCost),
        allowed: edge.allowed === true,
        at: `${at}/topology/edges/${i}`,
      }))
    : [];
  const zones: ZoneView[] = (map.zones ?? []).map((zone, i) => ({
    id: String(zone.id),
    name: typeof zone.text?.nameKey === "string" ? (document.strings[zone.text.nameKey] ?? "") : "",
    cells: (zone.cells ?? []).map(cellOf),
    serviceRadius: Number(zone.serviceRadius),
    maxOccupancy: typeof zone.maxOccupancy === "number" ? zone.maxOccupancy : null,
    at: `${at}/zones/${i}`,
  }));
  return {
    mapId: String(map.id),
    scenarioId,
    at,
    scenarioAt,
    width,
    height,
    defaultTerrainId,
    terrain,
    topology: explicit ? "explicit" : "orthogonal_grid",
    edges,
    zones,
    spawnPoints: (map.spawnPoints ?? []).map(cellOf),
    exits: (map.exits ?? []).map(cellOf),
    placements,
    sharedBy,
  };
}

function missingMap(scenario: Scenario, scenarioAt: string, placements: readonly PlacementView[], sharedBy: readonly string[]): MapProjection {
  return {
    mapId: String(scenario.mapId),
    scenarioId: String(scenario.id),
    at: `${scenarioAt}/mapId`,
    scenarioAt,
    width: 0,
    height: 0,
    defaultTerrainId: "",
    terrain: [],
    topology: "orthogonal_grid",
    edges: [],
    zones: [],
    spawnPoints: [],
    exits: [],
    placements,
    sharedBy,
  };
}

function placementsOf(document: PortableCampaign, scenario: Scenario, scenarioAt: string): PlacementView[] {
  const footprints = (layer: PlacementLayer) => {
    const found = new Map<unknown, { width: number; height: number }>();
    for (const definition of listAt<Definition>(document, `/campaign/content/${layer === "building" ? "buildings" : "scenery"}`))
      found.set(definition.id, { width: count(definition.footprint?.width), height: count(definition.footprint?.height) });
    return found;
  };
  const view = (layer: PlacementLayer) => {
    const known = footprints(layer);
    return (layer === "building" ? scenario.buildingPlacements : scenario.sceneryPlacements)?.map(
      (placement, i): PlacementView => ({
        layer,
        definitionId: String(placement.definitionId),
        cell: { x: Number(placement.x), y: Number(placement.y) },
        rotation: Number(placement.rotation) as Rotation,
        open: layer === "building" ? placement.open === true : null,
        footprint: rotated(known.get(placement.definitionId), Number(placement.rotation)),
        at: `${scenarioAt}/${listOf(layer)}/${i}`,
      }),
    ) ?? [];
  };
  return [...view("building"), ...view("scenery")];
}

/** The cells a placement covers: the engine swaps a footprint's width and height at 90 and 270 degrees. */
function rotated(footprint: { width: number; height: number } | undefined, rotation: number): { width: number; height: number } | null {
  if (footprint === undefined) return null;
  return rotation === 90 || rotation === 270 ? { width: footprint.height, height: footprint.width } : footprint;
}

function toggleCell(document: PortableCampaign, mapId: string, list: "spawnPoints" | "exits", what: string, cell: Cell): Edit {
  const at = `${mapPointer(document, mapId)}/${list}`;
  const cells = valueAt(document, at);
  const index = Array.isArray(cells) ? (cells as Cell[]).findIndex((other) => sameCell(other, cell)) : -1;
  return index >= 0
    ? { label: `Remove the ${what} at ${cellName(cell)} of ${mapId}`, operations: [{ op: "remove", path: `${at}/${index}` }] }
    : { label: `Add a ${what} at ${cellName(cell)} of ${mapId}`, operations: [{ op: "add", path: `${at}/-`, value: { x: cell.x, y: cell.y } }] };
}

function listAt<T>(document: PortableCampaign, pointer: string): readonly T[] {
  const list = valueAt(document, pointer);
  return Array.isArray(list) ? (list as T[]) : [];
}

/** The map's pointer, or one past the end of the list when no map has `mapId`, so an edit there is refused as path-not-found. */
function mapPointer(document: PortableCampaign, mapId: string): string {
  return entryPointer(document, MAPS_POINTER, mapId);
}

function scenarioPointer(document: PortableCampaign, scenarioId: string): string {
  return entryPointer(document, SCENARIOS_POINTER, scenarioId);
}

function entryPointer(document: PortableCampaign, list: string, id: string): string {
  const entries = listAt<{ id?: unknown }>(document, list);
  const index = entries.findIndex((entry) => entry.id === id);
  return `${list}/${index >= 0 ? index : entries.length}`;
}

function listOf(layer: PlacementLayer): "buildingPlacements" | "sceneryPlacements" {
  return layer === "building" ? "buildingPlacements" : "sceneryPlacements";
}

function definitionAt(document: PortableCampaign, at: string): string {
  const placement = valueAt(document, at) as Placement | undefined;
  return typeof placement?.definitionId === "string" ? placement.definitionId : at;
}

function edgeName(document: PortableCampaign, at: string): string {
  const edge = valueAt(document, at) as { from?: Cell; to?: Cell } | undefined;
  return edge?.from !== undefined && edge.to !== undefined ? `${cellName(edge.from)} to ${cellName(edge.to)}` : at;
}

function cellOf(cell: Cell | undefined): Cell {
  return { x: Number(cell?.x), y: Number(cell?.y) };
}

function sameCell(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}

function cellName(cell: Cell): string {
  return `(${cell.x}, ${cell.y})`;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

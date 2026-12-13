// Pure helpers for the map editor: no DOM, so they are unit-tested under Node. The map editor offers
// only what the document defines (invariant 20), and choosing what it shows is never an edit (invariant 19).
import type { Cell, MapProjection, PlacementView, PortableCampaign, ZoneView } from "../shared/contract.js";

export type DefinitionKind = "building" | "scenery" | "terrain";

const LISTS: Readonly<Record<DefinitionKind, string>> = { building: "buildings", scenery: "scenery", terrain: "terrain" };

/** The ids the campaign defines for `kind`, in document order. The map editor offers nothing else. */
export function definitionIds(document: PortableCampaign, kind: DefinitionKind): readonly string[] {
  const list = (document.campaign.content as unknown as Record<string, unknown>)[LISTS[kind]];
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const id = (entry as { id?: unknown } | null)?.id;
    return typeof id === "string" ? [id] : [];
  });
}

/** What the selector shows for a view: its scenario, or the map no scenario uses. */
export function viewLabel(view: MapProjection): string {
  if (view.scenarioId === null) return `Map ${view.mapId} (no scenario)`;
  if (view.width === 0 && view.at.endsWith("/mapId")) return `${view.scenarioId} (map ${view.mapId} is missing)`;
  return `${view.scenarioId} · map ${view.mapId}`;
}

/** The view a window opens on: the start scenario's, else the first. */
export function initialView(views: readonly MapProjection[], document: PortableCampaign): number {
  const start = (document.campaign.content as { startScenarioId?: unknown }).startScenarioId;
  const index = views.findIndex((view) => view.scenarioId !== null && view.scenarioId === start);
  return Math.max(index, 0);
}

/** The same view in a new projection list: the same scenario, or the same unused map. Falls back to the first. */
export function sameView(views: readonly MapProjection[], previous: MapProjection | null): number {
  if (previous === null) return 0;
  const index = views.findIndex((view) =>
    previous.scenarioId !== null ? view.scenarioId === previous.scenarioId : view.scenarioId === null && view.mapId === previous.mapId,
  );
  return Math.max(index, 0);
}

/** The other scenarios a change to this view's map reaches, which the editor names before making it. */
export function otherScenarios(view: MapProjection): readonly string[] {
  return view.sharedBy.filter((scenarioId) => scenarioId !== view.scenarioId);
}

export function sameCell(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}

/** The placements standing on `cell`: those whose footprint covers it, or that are anchored there when their definition is missing. */
export function placementsAt(view: MapProjection, cell: Cell): readonly PlacementView[] {
  return view.placements.filter((placement) => {
    const { width, height } = placement.footprint ?? { width: 1, height: 1 };
    return cell.x >= placement.cell.x && cell.x < placement.cell.x + width && cell.y >= placement.cell.y && cell.y < placement.cell.y + height;
  });
}

export function zonesAt(view: MapProjection, cell: Cell): readonly ZoneView[] {
  return view.zones.filter((zone) => zone.cells.some((other) => sameCell(other, cell)));
}

/** A zone id the map does not use yet. */
export function newZoneId(view: MapProjection): string {
  const taken = new Set(view.zones.map((zone) => zone.id));
  let n = view.zones.length + 1;
  while (taken.has(`zone-${n}`)) n++;
  return `zone-${n}`;
}

/** A zone's cells with `cell` added when it is not one of them, removed when it is. */
export function toggledCells(zone: ZoneView, cell: Cell): readonly Cell[] {
  return zone.cells.some((other) => sameCell(other, cell)) ? zone.cells.filter((other) => !sameCell(other, cell)) : [...zone.cells, cell];
}

/**
 * The view and cell a finding at `pointer` is in: the current view if it shows that place, else the first
 * view in document order that does. The cell is null when the pointer names the map or scenario as a whole.
 * Null when the pointer is in no map or placement.
 */
export function findingCell(views: readonly MapProjection[], pointer: string, current: number): { readonly view: number; readonly cell: Cell | null } | null {
  const shows = (view: MapProjection) => within(pointer, view.at) || (view.scenarioAt !== null && within(pointer, view.scenarioAt));
  const preferred = views[current];
  const index = preferred !== undefined && shows(preferred) ? current : views.findIndex(shows);
  const view = views[index];
  if (view === undefined) return null;
  return { view: index, cell: cellAt(view, pointer) };
}

function cellAt(view: MapProjection, pointer: string): Cell | null {
  for (const placement of view.placements) if (within(pointer, placement.at)) return placement.cell;
  for (const edge of view.edges) if (within(pointer, edge.at)) return edge.from;
  for (const zone of view.zones) {
    if (!within(pointer, zone.at)) continue;
    const cell = new RegExp(`^${escape(zone.at)}/cells/(\\d+)`).exec(pointer);
    return (cell === null ? zone.cells[0] : zone.cells[Number(cell[1])]) ?? null;
  }
  for (const list of ["spawnPoints", "exits"] as const) {
    const match = new RegExp(`^${escape(view.at)}/${list}/(\\d+)`).exec(pointer);
    if (match !== null) return view[list][Number(match[1])] ?? null;
  }
  return null;
}

function within(pointer: string, at: string): boolean {
  return pointer === at || pointer.startsWith(`${at}/`);
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

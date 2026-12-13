// Table projections: a simulation or world campaign's definition tables and the rows in each, rebuilt
// from the document on every revision and never stored. The window's forms for them come from the
// vendored schema.
import type { PortableCampaign, TableProjection } from "../shared/contract.js";
import { escapeToken } from "./patch.js";

export const CONTENT_POINTER = "/campaign/content";

/**
 * The simulation's definition tables in schema order: every array property of `SimulationCampaign` whose
 * items require an `id`. `document` holds no schema, so the list is written here; a test holds it equal
 * to the vendored schema's.
 */
export const SIMULATION_TABLES: readonly string[] = [
  "jobs",
  "courses",
  "housing",
  "items",
  "events",
  "npcs",
  "goals",
  "scenarios",
  "difficulties",
  "opportunities",
  "achievements",
  "headlines",
  "employers",
  "locations",
  "backgrounds",
  "traits",
  "skills",
  "projects",
  "businesses",
  "startingEffects",
  "eventChains",
];

/**
 * A world's definition tables in schema order, its maps and scenarios included: every array property of
 * `WorldGraphCampaign` whose items require an `id` (S14.1). A test holds it equal to the vendored schema's.
 */
export const WORLD_TABLES: readonly string[] = [
  "maps",
  "terrain",
  "scenery",
  "needs",
  "guestConditions",
  "opinions",
  "preferences",
  "products",
  "buildings",
  "guestArchetypes",
  "staffRoles",
  "incidents",
  "objectives",
  "failures",
  "policies",
  "achievements",
  "scenarios",
];

/** The definition tables of a kind: empty for a kind that has none. */
export function kindTables(kindId: string): readonly string[] {
  return kindId === "simulation" ? SIMULATION_TABLES : kindId === "world-graph" ? WORLD_TABLES : [];
}

/** One projection per definition table, including the empty ones. A story graph has none. */
export function tables(document: PortableCampaign): readonly TableProjection[] {
  const content = document.campaign.content as unknown as Readonly<Record<string, unknown>>;
  return kindTables(document.campaign.kindId).map((tableId) => {
    const rows = content[tableId];
    return {
      tableId,
      at: `${CONTENT_POINTER}/${escapeToken(tableId)}`,
      rowIds: Array.isArray(rows)
        ? rows.map((row) => {
            const id = (row as { id?: unknown } | null)?.id;
            return typeof id === "string" ? id : "";
          })
        : [],
    };
  });
}

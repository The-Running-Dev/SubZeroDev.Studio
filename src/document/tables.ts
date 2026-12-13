// Table projections: a simulation campaign's definition tables and the rows in each, rebuilt from the
// document on every revision and never stored. The window's forms for them come from the vendored schema.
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

/** One projection per definition table, including the empty ones. Other kinds have none. */
export function tables(document: PortableCampaign): readonly TableProjection[] {
  if (document.campaign.kindId !== "simulation") return [];
  const content = document.campaign.content as unknown as Readonly<Record<string, unknown>>;
  return SIMULATION_TABLES.map((tableId) => {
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

// The reference map: each field of a simulation's rows that names a row of another table, copied from the
// engine's Tier 1 `dangling_reference` checks (`kinds/simulation/validate.js`, `validateReferences`). One
// test per entry shows the engine reports `dangling_reference` there, so a reference the engine adds is
// one line here. A reference field's form control offers the referenced table's ids (S16.2).
import { CONTENT_POINTER, tables } from "../document/tables.js";
import { valueAt } from "../document/patch.js";
import type { PortableCampaign } from "../shared/contract.js";

/** A field of `table`'s rows that names a row of `target`, or of the table its row's `by` field picks. */
export interface Reference {
  readonly table: string;
  /** The steps from a row to the field; `*` is each item of an array. */
  readonly path: readonly string[];
  readonly target: string | { readonly by: string; readonly tables: Readonly<Record<string, string>> };
}

export const SIMULATION_REFERENCES: readonly Reference[] = [
  { table: "jobs", path: ["promotionPaths", "*", "toJobId"], target: "jobs" },
  { table: "scenarios", path: ["startingBackgroundIds", "*"], target: "backgrounds" },
  { table: "scenarios", path: ["startingHousingId"], target: "housing" },
  { table: "scenarios", path: ["startingLocationId"], target: "locations" },
  { table: "scenarios", path: ["goalIds", "*"], target: "goals" },
  { table: "scenarios", path: ["startingInventory", "*", "definitionId"], target: "items" },
  { table: "scenarios", path: ["rivals", "*", "startingBackgroundId"], target: "backgrounds" },
  { table: "employers", path: ["jobIds", "*"], target: "jobs" },
  { table: "employers", path: ["npcIds", "*"], target: "npcs" },
  { table: "locations", path: ["connections", "*"], target: "locations" },
  {
    table: "opportunities",
    path: ["targetId"],
    target: { by: "kind", tables: { job_offer: "jobs", promotion: "jobs", course_place: "courses", housing: "housing", social: "npcs", business: "businesses" } },
  },
  { table: "events", path: ["chainId"], target: "eventChains" },
];

/** The entry and row the value at `pointer` belongs to, when it is a reference. */
function referenceAt(document: PortableCampaign, pointer: string): { readonly reference: Reference; readonly rowAt: string } | null {
  if (document.campaign.kindId !== "simulation" || !pointer.startsWith(`${CONTENT_POINTER}/`)) return null;
  const [table, row, ...steps] = pointer.slice(CONTENT_POINTER.length + 1).split("/");
  if (table === undefined || row === undefined || !/^(0|[1-9][0-9]*)$/.test(row)) return null;
  const reference = SIMULATION_REFERENCES.find(
    (entry) => entry.table === table && entry.path.length === steps.length && entry.path.every((step, index) => (step === "*" ? /^(0|[1-9][0-9]*)$/.test(steps[index] ?? "") : step === steps[index])),
  );
  return reference === undefined ? null : { reference, rowAt: `${CONTENT_POINTER}/${table}/${row}` };
}

/** The table the reference at `pointer` names, or null when it is not a reference or its row picks no table. */
export function referenceTable(document: PortableCampaign, pointer: string): string | null {
  const found = referenceAt(document, pointer);
  if (found === null) return null;
  const { target } = found.reference;
  if (typeof target === "string") return target;
  const by = valueAt(document, `${found.rowAt}/${target.by}`);
  return typeof by === "string" && Object.hasOwn(target.tables, by) ? (target.tables[by] ?? null) : null;
}

/**
 * The ids a reference field at `pointer` offers: those of the referenced table's rows, in its order. Empty
 * when its row picks no table; null when `pointer` is not a reference.
 */
export function referenceIds(document: PortableCampaign, pointer: string): readonly string[] | null {
  if (referenceAt(document, pointer) === null) return null;
  const table = referenceTable(document, pointer);
  const rows = tables(document).find((entry) => entry.tableId === table)?.rowIds ?? [];
  return [...new Set(rows.filter((id) => id !== ""))];
}

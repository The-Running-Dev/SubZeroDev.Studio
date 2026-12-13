// A simulation's or a world's definition tables: a list of them, the rows of the chosen one, a form for the
// chosen row generated from the vendored schema, and the campaign's settings in a form generated the
// same way (S15.4). Choosing a table or a row is never an edit; each change in a form is one (S12.5),
// and so are adding and removing a row (S15.3).
import { tables, CONTENT_POINTER } from "../document/tables.js";
import type { OpenCampaign, TableProjection } from "../shared/contract.js";
import { createSchemaForm, type FormEdits } from "./schema-form-view.js";
import { referenceIds } from "./references.js";
import { addRow, removeRow, rowForm, settingsForm } from "./table-form.js";

export interface TableElements {
  readonly section: HTMLElement;
  readonly tableList: HTMLSelectElement;
  readonly rowList: HTMLSelectElement;
  readonly addRow: HTMLButtonElement;
  readonly removeRow: HTMLButtonElement;
  readonly form: HTMLElement;
  readonly settings: HTMLDetailsElement;
  readonly settingsForm: HTMLElement;
}

export type TableEdits = FormEdits;

export interface TableView {
  /** Draws the tables of `open`, keeping the chosen table and row where they still exist. */
  readonly render: (open: OpenCampaign | null) => void;
  /** Forgets the chosen table and row, for a newly opened campaign. */
  readonly reset: () => void;
  /** Whether `pointer` is in a row or a setting this view shows. */
  readonly shows: (pointer: string) => boolean;
  /** Shows the row or setting `pointer` is in and focuses its control, or the nearest one above it. */
  readonly reveal: (pointer: string) => boolean;
}

export function createTableView(elements: TableElements, schema: unknown, edits: TableEdits): TableView {
  const { section, tableList, rowList, form, settings } = elements;
  let tableId: string | null = null;
  let rowIndex: number | null = null;
  let current: OpenCampaign | null = null;
  const rowView = createSchemaForm(form, schema, edits, referenceIds);
  const settingsView = createSchemaForm(elements.settingsForm, schema, edits);

  tableList.addEventListener("change", () => {
    tableId = tableList.value;
    rowIndex = null;
    render(current);
  });
  rowList.addEventListener("change", () => {
    rowIndex = rowList.value === "" ? null : Number(rowList.value);
    render(current);
  });
  elements.addRow.addEventListener("click", () => {
    const table = tableId;
    if (table === null) return;
    // The new row is the last, and is the one shown once it is added.
    edits.edit(
      (open) => addRow(schema, open.document, table),
      () => {
        const projection = current === null ? undefined : tables(current.document).find((entry) => entry.tableId === table);
        if (projection === undefined) return;
        tableId = table;
        rowIndex = projection.rowIds.length - 1;
        render(current);
      },
    );
  });
  elements.removeRow.addEventListener("click", () => {
    const table = tableId;
    const index = rowIndex;
    if (table === null || index === null) return;
    edits.edit((open) => removeRow(open, table, index));
  });

  function reset(): void {
    tableId = null;
    rowIndex = null;
  }

  function render(open: OpenCampaign | null): void {
    current = open;
    const projections = open === null ? [] : tables(open.document);
    section.hidden = projections.length === 0;
    if (open === null || projections.length === 0) {
      tableList.replaceChildren();
      rowList.replaceChildren();
      elements.removeRow.disabled = true;
      rowView.clear();
      settingsView.clear();
      return;
    }
    const table = projections.find((entry) => entry.tableId === tableId) ?? projections.find((entry) => entry.rowIds.length > 0) ?? projections[0];
    if (table === undefined) return;
    tableId = table.tableId;
    tableList.replaceChildren(...projections.map((entry) => new Option(`${entry.tableId} (${entry.rowIds.length})`, entry.tableId)));
    tableList.value = table.tableId;

    if (rowIndex === null || rowIndex >= table.rowIds.length) rowIndex = table.rowIds.length > 0 ? Math.min(rowIndex ?? 0, table.rowIds.length - 1) : null;
    rowList.replaceChildren(...table.rowIds.map((id, index) => new Option(id === "" ? `(row ${index + 1}, no id)` : id, String(index))));
    rowList.value = rowIndex === null ? "" : String(rowIndex);
    elements.removeRow.disabled = rowIndex === null;
    section.dataset.table = table.tableId;
    if (rowIndex === null) delete section.dataset.row;
    else section.dataset.row = table.rowIds[rowIndex] ?? "";

    const rowAt = rowIndex === null ? null : `${table.at}/${rowIndex}`;
    if (rowAt === null) rowView.clear();
    else rowView.render(open.document, rowAt, caption(table), rowForm(schema, open.document, table.tableId, rowAt));
    settingsView.render(open.document, CONTENT_POINTER, "settings", settingsForm(schema, open.document));
  }

  function caption(table: TableProjection): string {
    return rowIndex === null ? table.tableId : `${table.tableId}: ${table.rowIds[rowIndex] || `row ${rowIndex + 1}`}`;
  }

  /** The table and row `pointer` is in, or the settings when it is in content but no table. */
  function place(pointer: string): { readonly table: TableProjection; readonly row: number } | "settings" | null {
    if (current === null) return null;
    const projections = tables(current.document);
    if (projections.length === 0 || !pointer.startsWith(`${CONTENT_POINTER}/`)) return null;
    for (const table of projections) {
      const match = new RegExp(`^${escapeRegExp(table.at)}/(0|[1-9][0-9]*)(/|$)`).exec(pointer);
      if (match?.[1] !== undefined && Number(match[1]) < table.rowIds.length) return { table, row: Number(match[1]) };
      if (pointer === table.at || pointer.startsWith(`${table.at}/`)) return null;
    }
    return "settings";
  }

  function shows(pointer: string): boolean {
    return place(pointer) !== null;
  }

  function reveal(pointer: string): boolean {
    const found = place(pointer);
    if (found === null) return false;
    section.scrollIntoView({ block: "nearest" });
    if (found === "settings") {
      settings.open = true;
      return settingsView.focus(pointer);
    }
    tableId = found.table.tableId;
    rowIndex = found.row;
    render(current);
    return rowView.focus(pointer);
  }

  return { render, reset, shows, reveal };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

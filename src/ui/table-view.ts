// The simulation tables: a list of the definition tables, the rows of the chosen one, and a form for the
// chosen row generated from the vendored schema. Choosing a table or a row is never an edit; each change
// in the form is one (S12.5).
import { tables } from "../document/tables.js";
import { valueAt } from "../document/patch.js";
import type { Edit, OpenCampaign, PortableCampaign, TableProjection } from "../shared/contract.js";
import { textAt } from "./fields.js";
import { fieldAt, rowFields, setField, type FormField } from "./table-form.js";

export interface TableElements {
  readonly section: HTMLElement;
  readonly tableList: HTMLSelectElement;
  readonly rowList: HTMLSelectElement;
  readonly form: HTMLElement;
}

export interface TableEdits {
  /** A plain field changed: the edit is made from the campaign as it is when it applies. */
  readonly plain: (make: (document: PortableCampaign) => Edit) => void;
  /** A localized key's text changed, as in the story editor. */
  readonly text: (at: string, text: string) => void;
}

export interface TableView {
  /** Draws the tables of `open`, keeping the chosen table and row where they still exist. */
  readonly render: (open: OpenCampaign | null) => void;
  /** Forgets the chosen table and row, for a newly opened campaign. */
  readonly reset: () => void;
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export function createTableView(elements: TableElements, schema: unknown, edits: TableEdits): TableView {
  const { section, tableList, rowList, form } = elements;
  let tableId: string | null = null;
  let rowIndex: number | null = null;
  let current: OpenCampaign | null = null;
  /** The form's controls, by field, for the row the form was built for. */
  const controls = new Map<FormField, Control>();
  let formShape = "";

  tableList.addEventListener("change", () => {
    tableId = tableList.value;
    rowIndex = null;
    render(current);
  });
  rowList.addEventListener("change", () => {
    rowIndex = rowList.value === "" ? null : Number(rowList.value);
    render(current);
  });

  function reset(): void {
    tableId = null;
    rowIndex = null;
    formShape = "";
  }

  function render(open: OpenCampaign | null): void {
    current = open;
    const projections = open === null ? [] : tables(open.document);
    section.hidden = projections.length === 0;
    if (open === null || projections.length === 0) {
      tableList.replaceChildren();
      rowList.replaceChildren();
      form.replaceChildren();
      controls.clear();
      formShape = "";
      return;
    }
    const table = projections.find((entry) => entry.tableId === tableId) ?? projections.find((entry) => entry.rowIds.length > 0) ?? projections[0];
    if (table === undefined) return;
    tableId = table.tableId;
    tableList.replaceChildren(...projections.map((entry) => new Option(`${entry.tableId} (${entry.rowIds.length})`, entry.tableId)));
    tableList.value = table.tableId;

    if (rowIndex === null || rowIndex >= table.rowIds.length) rowIndex = table.rowIds.length > 0 ? 0 : null;
    rowList.replaceChildren(...table.rowIds.map((id, index) => new Option(id === "" ? `(row ${index + 1}, no id)` : id, String(index))));
    rowList.value = rowIndex === null ? "" : String(rowIndex);
    section.dataset.table = table.tableId;
    if (rowIndex === null) delete section.dataset.row;
    else section.dataset.row = table.rowIds[rowIndex] ?? "";

    renderForm(open.document, table);
  }

  function renderForm(document: PortableCampaign, table: TableProjection): void {
    const rowAt = rowIndex === null ? null : `${table.at}/${rowIndex}`;
    // The row's id is not in the shape: editing it must not rebuild the form under the author's cursor.
    const shape = JSON.stringify([table.tableId, rowAt]);
    if (shape === formShape && rowAt !== null) {
      const legend = form.querySelector("legend");
      if (legend !== null) legend.textContent = caption(table);
      for (const [field, control] of controls) show(document, rowAt, field, control);
      return;
    }
    formShape = shape;
    controls.clear();
    if (rowAt === null) {
      form.replaceChildren();
      return;
    }
    const set = window.document.createElement("fieldset");
    set.dataset.at = rowAt;
    const legend = window.document.createElement("legend");
    legend.textContent = caption(table);
    set.append(legend);
    for (const field of rowFields(schema, table.tableId)) {
      const control = build(rowAt, field);
      control.dataset.field = field.name;
      control.dataset.kind = field.kind;
      control.dataset.at = fieldAt(rowAt, field);
      controls.set(field, control);
      show(document, rowAt, field, control);
      const label = window.document.createElement("label");
      label.append(`${field.name}${field.required ? "" : " (optional)"} `, control);
      set.append(label);
    }
    form.replaceChildren(set);
  }

  function caption(table: TableProjection): string {
    return rowIndex === null ? table.tableId : `${table.tableId}: ${table.rowIds[rowIndex] || `row ${rowIndex + 1}`}`;
  }

  function build(rowAt: string, field: FormField): Control {
    const at = fieldAt(rowAt, field);
    const plain = (value: string | number | boolean | undefined) => edits.plain((document) => setField(document, rowAt, field, value));
    switch (field.kind) {
      case "key": {
        const input = window.document.createElement("input");
        // Every keystroke is an edit, as in the story editor.
        input.addEventListener("input", () => edits.text(at, input.value));
        return input;
      }
      case "text": {
        const input = window.document.createElement("input");
        input.addEventListener("input", () => plain(input.value === "" && !field.required ? undefined : input.value));
        return input;
      }
      case "number": {
        const input = window.document.createElement("input");
        input.type = "number";
        input.step = "any";
        input.addEventListener("change", () => {
          if (input.value === "") plain(undefined);
          else if (Number.isFinite(input.valueAsNumber)) plain(input.valueAsNumber);
        });
        return input;
      }
      case "boolean": {
        const input = window.document.createElement("input");
        input.type = "checkbox";
        input.addEventListener("change", () => plain(input.checked));
        return input;
      }
      case "enum": {
        const select = window.document.createElement("select");
        select.addEventListener("change", () => plain(select.value === "" ? undefined : select.value));
        return select;
      }
      case "nested": {
        const area = window.document.createElement("textarea");
        area.readOnly = true;
        return area;
      }
    }
  }

  /** Puts the document's value for `field` in its control. */
  function show(document: PortableCampaign, rowAt: string, field: FormField, control: Control): void {
    const at = fieldAt(rowAt, field);
    const value = valueAt(document, at);
    if (field.kind === "key") return set(control, textAt(document, at));
    if (field.kind === "boolean") {
      (control as HTMLInputElement).checked = value === true;
      return;
    }
    if (field.kind === "nested") return set(control, value === undefined ? "" : JSON.stringify(value, null, 2));
    if (field.kind === "enum") {
      const select = control as HTMLSelectElement;
      const text = typeof value === "string" ? value : "";
      const offered = [...(field.required ? [] : [""]), ...field.values];
      // A value the schema does not allow is shown as it is, so the form never reads as another value.
      if (text !== "" && !field.values.includes(text)) offered.push(text);
      if (JSON.stringify([...select.options].map((option) => option.value)) !== JSON.stringify(offered)) {
        select.replaceChildren(
          ...offered.map((option) => new Option(option === "" ? "(not set)" : field.values.includes(option) ? option : `${option} (not allowed)`, option)),
        );
      }
      select.value = text;
      return;
    }
    set(control, value === undefined ? "" : String(value));
  }

  function set(control: Control, text: string): void {
    if (control.value !== text) control.value = text;
  }

  return { render, reset };
}

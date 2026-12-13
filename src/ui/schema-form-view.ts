// A form drawn from `FormNode`s: one control per scalar, a fieldset per object, array, record and union,
// nested as deep as the value is (S15.1). Every change is one edit; adding and removing a value are one
// each (S15.3). The form is rebuilt only when its shape changes, and then keeps the author's cursor. A field
// that names another row is a list of that table's ids (S16.2).
import { valueAt } from "../document/patch.js";
import type { Edit, OpenCampaign, PortableCampaign } from "../shared/contract.js";
import { textAt } from "./fields.js";
import { addEntry, addItem, addValue, formShape, removeValue, setValue, switchVariant, type FormNode } from "./table-form.js";

export interface FormEdits {
  /** An edit made from the campaign as it is when it applies; `then` runs once it has. */
  readonly edit: (make: (open: OpenCampaign) => Edit, then?: () => void) => void;
  /** A localized key's text changed, as in the story editor. */
  readonly text: (at: string, text: string) => void;
}

export interface SchemaForm {
  /** Draws `nodes` under a fieldset for `rootAt` captioned `caption`. */
  readonly render: (document: PortableCampaign, rootAt: string, caption: string, nodes: readonly FormNode[]) => void;
  /** Empties the form. */
  readonly clear: () => void;
  /** Focuses the control of `pointer`, or of the nearest value above it the form shows. False when there is none. */
  readonly focus: (pointer: string) => boolean;
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const CONTAINERS = new Set(["object", "array", "record", "union"]);

/** The ids a reference field at `at` offers, or null when the value there names no row. */
export type ReferenceIds = (document: PortableCampaign, at: string) => readonly string[] | null;

export function createSchemaForm(container: HTMLElement, schema: unknown, edits: FormEdits, references: ReferenceIds = () => null): SchemaForm {
  let shape = "";
  let legend: HTMLLegendElement | null = null;
  /** The scalar controls, with the node each shows. */
  const bound: { node: FormNode; control: Control }[] = [];
  /** The document the form is being drawn from. */
  let drawing: PortableCampaign | null = null;

  function clear(): void {
    shape = "";
    legend = null;
    bound.length = 0;
    container.replaceChildren();
  }

  function render(document: PortableCampaign, rootAt: string, caption: string, nodes: readonly FormNode[]): void {
    const next = JSON.stringify([rootAt, formShape(nodes)]);
    if (next === shape && legend !== null) {
      legend.textContent = caption;
      // The same shape holds the same pointers, so each control takes the value now at its own.
      for (const entry of bound) show(document, entry.node, entry.control);
      return;
    }
    const cursor = focused();
    shape = next;
    bound.length = 0;
    drawing = document;
    const set = fieldset(rootAt);
    legend = window.document.createElement("legend");
    legend.textContent = caption;
    set.append(legend, ...nodes.map((node) => draw(node, { top: true, removable: !node.required })));
    container.replaceChildren(set);
    for (const entry of bound) show(document, entry.node, entry.control);
    if (cursor !== null) restore(cursor);
  }

  function draw(node: FormNode, place: { readonly top: boolean; readonly removable: boolean }): HTMLElement {
    if (CONTAINERS.has(node.kind)) return node.present ? group(node, place) : absent(node, place);
    const control = scalar(node);
    mark(control, node, place.top);
    bound.push({ node, control });
    const label = window.document.createElement("label");
    label.append(`${node.name}${node.required ? "" : " (optional)"} `, control);
    // A cleared text, number or choice removes an optional value; a checkbox has no empty state to clear to.
    if (place.removable && node.present && node.kind === "boolean") label.append(" ", remove(node));
    return label;
  }

  /** An object, array, record or union the document holds. */
  function group(node: FormNode, place: { readonly top: boolean; readonly removable: boolean }): HTMLElement {
    const set = fieldset(node.at);
    mark(set, node, place.top);
    const caption = window.document.createElement("legend");
    caption.append(`${node.name}${node.required ? "" : " (optional)"}`);
    if (place.removable) caption.append(" ", remove(node));
    set.append(caption);
    switch (node.kind) {
      case "object":
        set.append(...node.children.map((child) => draw(child, { top: false, removable: !child.required })));
        break;
      case "array":
        set.append(...node.children.map((child) => draw(child, { top: false, removable: true })));
        set.append(button("add-item", node.at, `Add to ${node.name}`, () => edits.edit((open) => addItem(schema, open.document, node))));
        break;
      case "record": {
        set.append(...node.children.map((child) => draw(child, { top: false, removable: true })));
        const name = window.document.createElement("input");
        name.dataset.entryFor = node.at;
        name.placeholder = "name";
        const add = button("add-entry", node.at, `Add to ${node.name}`, () => {
          const entry = name.value.trim();
          edits.edit((open) => addEntry(schema, open.document, node, entry));
        });
        set.append(name, add);
        break;
      }
      case "union": {
        const select = window.document.createElement("select");
        select.dataset.variantFor = node.at;
        select.append(...node.values.map((label, index) => new Option(label, String(index))));
        if (node.variant === -1) select.prepend(new Option("(not a variant)", "-1"));
        select.value = String(node.variant);
        select.addEventListener("change", () => {
          const index = Number(select.value);
          edits.edit((open) => switchVariant(schema, open, node, index));
        });
        const label = window.document.createElement("label");
        label.append("variant ", select);
        set.append(label);
        const inner = node.children[0];
        if (inner === undefined) set.append(draw({ ...node, kind: "unknown", children: [] }, { top: false, removable: false }));
        // An object variant's fields are the union's own: no second fieldset for the same value.
        else if (inner.kind === "object") set.append(...inner.children.map((child) => draw(child, { top: false, removable: !child.required })));
        else set.append(draw(inner, { top: false, removable: false }));
        break;
      }
    }
    return set;
  }

  /** An optional object, array, record or union the document does not hold: a button that adds its minimum value. */
  function absent(node: FormNode, place: { readonly top: boolean }): HTMLElement {
    const label = window.document.createElement("label");
    const add = button("add", node.at, `Add ${node.name}`, () => edits.edit((open) => addValue(schema, open.document, node)));
    mark(add, node, place.top);
    label.append(`${node.name} (optional) `, add);
    return label;
  }

  function scalar(node: FormNode): Control {
    const plain = (value: string | number | boolean | undefined) => edits.edit((open) => setValue(open.document, node.at, node, value));
    switch (node.kind) {
      case "key": {
        const input = window.document.createElement("input");
        // Every keystroke is an edit, as in the story editor.
        input.addEventListener("input", () => edits.text(node.at, input.value));
        return input;
      }
      case "text": {
        if (drawing !== null && references(drawing, node.at) !== null) {
          const select = window.document.createElement("select");
          select.dataset.reference = "true";
          select.addEventListener("change", () => plain(select.value === "" && !node.required ? undefined : select.value));
          return select;
        }
        const input = window.document.createElement("input");
        input.addEventListener("input", () => plain(input.value === "" && !node.required ? undefined : input.value));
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
      default: {
        // Null, and a value the schema does not describe: shown as it is.
        const area = window.document.createElement("textarea");
        area.readOnly = true;
        return area;
      }
    }
  }

  /** Puts the document's value for `node` in its control. */
  function show(document: PortableCampaign, node: FormNode, control: Control): void {
    const value = valueAt(document, node.at);
    if (node.kind === "key") return set(control, textAt(document, node.at));
    if (node.kind === "boolean") {
      (control as HTMLInputElement).checked = value === true;
      return;
    }
    if (node.kind === "enum") return choose(control as HTMLSelectElement, node, value, node.values, "not allowed");
    if (control instanceof HTMLSelectElement) return choose(control, node, value, references(document, node.at) ?? [], "no such row");

    if (node.kind === "text" || node.kind === "number") return set(control, value === undefined ? "" : String(value));
    set(control, value === undefined ? "" : JSON.stringify(value, null, 2));
  }

  /**
   * Offers `values` in `select` and selects the document's value. A value not among them is shown as it is,
   * marked `why`, so the form never reads as another value; an optional or empty one can be "(not set)".
   */
  function choose(select: HTMLSelectElement, node: FormNode, value: unknown, values: readonly string[], why: string): void {
    const text = typeof value === "string" ? value : "";
    const offered = [...(node.required && text !== "" ? [] : [""]), ...values];
    if (text !== "" && !values.includes(text)) offered.push(text);
    if (JSON.stringify([...select.options].map((option) => option.value)) !== JSON.stringify(offered)) {
      select.replaceChildren(...offered.map((option) => new Option(option === "" ? "(not set)" : values.includes(option) ? option : `${option} (${why})`, option)));
    }
    select.value = text;
  }

  function focus(pointer: string): boolean {
    for (let at = pointer; at !== ""; at = at.slice(0, at.lastIndexOf("/"))) {
      const found = container.querySelector<HTMLElement>(`[data-at="${CSS.escape(at)}"]`);
      if (found === null) continue;
      const target = found instanceof HTMLFieldSetElement ? (found.querySelector<HTMLElement>("input, select, textarea") ?? found.querySelector<HTMLElement>("button")) : found;
      (target ?? found).focus();
      (target ?? found).scrollIntoView({ block: "nearest" });
      return true;
    }
    return false;
  }

  function focused(): { at: string; start: number | null; end: number | null } | null {
    const active = window.document.activeElement;
    if (!(active instanceof HTMLElement) || !container.contains(active)) return null;
    const at = active.dataset.at ?? active.dataset.for ?? active.dataset.variantFor;
    if (at === undefined) return null;
    const text = active instanceof HTMLInputElement && (active.type === "text" || active.type === "") ? active : null;
    return { at, start: text?.selectionStart ?? null, end: text?.selectionEnd ?? null };
  }

  function restore(cursor: { at: string; start: number | null; end: number | null }): void {
    if (!focus(cursor.at)) return;
    const active = window.document.activeElement;
    if (active instanceof HTMLInputElement && cursor.start !== null && (active.type === "text" || active.type === "")) {
      active.setSelectionRange(Math.min(cursor.start, active.value.length), Math.min(cursor.end ?? cursor.start, active.value.length));
    }
  }

  function remove(node: FormNode): HTMLButtonElement {
    return button("remove", node.at, `Remove ${node.name}`, () => edits.edit((open) => removeValue(open, node.at, node.name)));
  }

  function button(action: string, at: string, text: string, click: () => void): HTMLButtonElement {
    const control = window.document.createElement("button");
    control.type = "button";
    control.textContent = text;
    control.dataset.action = action;
    control.dataset.for = at;
    control.addEventListener("click", click);
    return control;
  }

  function fieldset(at: string): HTMLFieldSetElement {
    const set = window.document.createElement("fieldset");
    set.dataset.at = at;
    return set;
  }

  /** Names an element for its value: `data-at` always, and `data-field` for a row's or the settings' own fields. */
  function mark(element: HTMLElement, node: FormNode, top: boolean): void {
    if (element instanceof HTMLButtonElement) element.dataset.kind = node.kind;
    else {
      element.dataset.at = node.at;
      element.dataset.kind = node.kind;
    }
    if (top) element.dataset.field = node.name;
  }

  function set(control: Control, text: string): void {
    if (control.value !== text) control.value = text;
  }

  return { render, clear, focus };
}

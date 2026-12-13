// The prompt a dirty window shows when it is closed: Discard or Cancel, with no Save (the author saves
// first if they want the work kept). Pure, so its wording and defaults are tested without a window.

const SUFFIX = " — SubZeroDev Studio";
const FAILING = " (does not pass)";
const DIRTY = "● ";

/** The file name the window title shows, or "the campaign" when the title names none. */
export function unsavedName(title: string): string {
  if (!title.endsWith(SUFFIX)) return "the campaign";
  let name = title.slice(0, -SUFFIX.length);
  if (name.startsWith(DIRTY)) name = name.slice(DIRTY.length);
  if (name.endsWith(FAILING)) name = name.slice(0, -FAILING.length);
  return name === "" ? "the campaign" : name;
}

export interface DiscardPrompt {
  readonly type: "warning";
  readonly title: string;
  readonly message: string;
  readonly buttons: readonly ["Discard", "Cancel"];
  readonly defaultId: 1;
  readonly cancelId: 1;
  readonly noLink: true;
}

/** Discard is button 0; Cancel, the default and what Escape picks, is button 1. */
export function discardPrompt(name: string): DiscardPrompt {
  return {
    type: "warning",
    title: "SubZeroDev Studio",
    message: `Discard unsaved changes to ${name}?`,
    buttons: ["Discard", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
}

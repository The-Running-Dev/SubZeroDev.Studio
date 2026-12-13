// The window's title: the file, whether it has unsaved edits, and whether its campaign passes.
import type { Finding } from "../shared/contract.js";

export interface TitleState {
  readonly path: string | null;
  readonly dirty: boolean;
  /** The findings for the revision the window holds, or null while they are not in yet. */
  readonly findings: readonly Finding[] | null;
}

export function windowTitle(state: TitleState): string {
  // No file and nothing unsaved is no campaign at all; no file with unsaved edits is a new one.
  if (state.path === null && !state.dirty) return "SubZeroDev Studio";
  const name = state.path === null ? "New campaign" : (state.path.split(/[\\/]/).pop() ?? state.path);
  const fails = state.findings?.some((finding) => finding.severity === "error") ?? false;
  return `${state.dirty ? "● " : ""}${name}${fails ? " (does not pass)" : ""} — SubZeroDev Studio`;
}

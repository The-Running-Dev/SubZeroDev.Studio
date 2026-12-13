// The campaign a launch names on its command line, as a file manager or a shortcut passes it.
import { resolve } from "node:path";

/** The last argument that names a `.json` file, resolved against the launch's folder; null when none does. */
export function pathFromArgs(argv: readonly string[], cwd: string): string | null {
  const named = argv.findLast((arg) => !arg.startsWith("-") && arg.toLowerCase().endsWith(".json"));
  return named === undefined ? null : resolve(cwd, named);
}

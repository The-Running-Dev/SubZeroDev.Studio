// One file, one path: the form Studio compares paths in, so a file is never open twice, listed twice
// among the recent files, or given two recovery copies because its name was typed in another case.
import { resolve } from "node:path";

/** The full path, lowercased where file names ignore case by default (Windows and macOS). */
export function normalPath(path: string, platform: NodeJS.Platform = process.platform): string {
  const full = resolve(path);
  return platform === "linux" ? full : full.toLowerCase();
}

/** Whether two paths name the same file. Null names none. */
export function samePath(a: string | null, b: string | null, platform: NodeJS.Platform = process.platform): boolean {
  return a !== null && b !== null && normalPath(a, platform) === normalPath(b, platform);
}

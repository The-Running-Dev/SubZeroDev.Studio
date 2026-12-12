import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);

/** The engine's own Hollow Moon, as the package ships it. */
export const HOLLOW_MOON_PATH: string = require.resolve("@the-running-dev/game-engine/campaigns/hollow-moon.campaign.json");

export function readHollowMoon(): Record<string, unknown> {
  return JSON.parse(readFileSync(HOLLOW_MOON_PATH, "utf8")) as Record<string, unknown>;
}

/** A fresh temporary folder holding the named files. Returns the folder. */
export function writeFiles(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "studio-test-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
}

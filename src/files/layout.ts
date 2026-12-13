// The layout sidecar, `<name>.studio.json` beside the campaign: where each graph node was placed.
// Written the way a campaign is saved (a temporary file, then a rename), so a failed write leaves the
// old sidecar whole. Nothing here is ever an error the author must act on; the shell turns each into
// a warning and lays the graph out automatically.
import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { FileError, Layout, Result } from "../shared/contract.js";
import { fileError, parsePosition } from "./open.js";
import type { SaveFileSystem } from "./save.js";

const nodeFileSystem: SaveFileSystem = {
  writeFile: (path, text) => fs.writeFile(path, text, { encoding: "utf8", flag: "wx" }),
  rename: (from, to) => fs.rename(from, to),
  rm: (path) => fs.rm(path, { force: true }),
};

/** `hollow-moon.campaign.json` → `hollow-moon.studio.json`; any other name has its last extension replaced. */
export function layoutPath(campaignPath: string): string {
  const name = basename(campaignPath);
  const stem = name.endsWith(".campaign.json") ? name.slice(0, -".campaign.json".length) : name.replace(/\.[^.]*$/, "");
  return join(dirname(campaignPath), `${stem}.studio.json`);
}

/**
 * Reads the sidecar. A file that parses but is not a version-1 layout is `io` with the code
 * `UNSUPPORTED_LAYOUT`, as a file that parses but is not a campaign is `NOT_A_CAMPAIGN` elsewhere.
 * Positions that are not two finite numbers are dropped, not refused.
 */
export async function readLayout(campaignPath: string): Promise<Result<Layout, FileError>> {
  const path = layoutPath(campaignPath);
  let text: string;
  try {
    text = await fs.readFile(path, "utf8");
  } catch (error) {
    return { ok: false, error: fileError(path, error) };
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: { kind: "not-json", path, ...parsePosition(text), message } };
  }
  const layout = asLayout(parsed);
  if (layout === null) return { ok: false, error: { kind: "io", path, code: "UNSUPPORTED_LAYOUT" } };
  return { ok: true, value: layout };
}

export async function writeLayout(campaignPath: string, layout: Layout, fileSystem: SaveFileSystem = nodeFileSystem): Promise<Result<void, FileError>> {
  const path = layoutPath(campaignPath);
  const temporary = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await fileSystem.writeFile(temporary, `${JSON.stringify(layout, null, 2)}\n`);
    await fileSystem.rename(temporary, path);
  } catch (error) {
    await fileSystem.rm(temporary).catch(() => undefined);
    return { ok: false, error: fileError(path, error) };
  }
  return { ok: true, value: undefined };
}

/** The value as a version-1 layout, its unusable positions dropped, or null when it is not one. */
export function asLayout(value: unknown): Layout | null {
  if (!isObject(value) || value.studioLayout !== 1 || typeof value.campaignId !== "string" || !isObject(value.graphs)) return null;
  // Built from entries, not by assignment: a node or graph named `__proto__` is an own key like any other.
  const graphs: [string, Record<string, { x: number; y: number }>][] = [];
  for (const [graphId, nodes] of Object.entries(value.graphs)) {
    if (!isObject(nodes)) continue;
    const positions: [string, { x: number; y: number }][] = [];
    for (const [nodeId, at] of Object.entries(nodes))
      if (isObject(at) && Number.isFinite(at.x) && Number.isFinite(at.y)) positions.push([nodeId, { x: at.x as number, y: at.y as number }]);
    graphs.push([graphId, Object.fromEntries(positions)]);
  }
  return { studioLayout: 1, campaignId: value.campaignId, graphs: Object.fromEntries(graphs) };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

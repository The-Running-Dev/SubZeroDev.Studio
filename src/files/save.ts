// Writes a campaign file the way the design's *Saving* says: canonical JSON into a temporary file
// beside the target, then a rename over it, so a failure at any point leaves the target as it was.
import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { digestPortableCampaign } from "@the-running-dev/game-engine";
import type { FileError, PortableCampaign, Result } from "../shared/contract.js";
import { fileError, openCampaignFile } from "./open.js";

/** The file-system calls a save makes. Tests replace one to make it fail. */
export interface SaveFileSystem {
  readonly writeFile: (path: string, text: string) => Promise<void>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly rm: (path: string) => Promise<void>;
}

export const nodeFileSystem: SaveFileSystem = {
  writeFile: (path, text) => fs.writeFile(path, text, { encoding: "utf8", flag: "wx" }),
  rename: (from, to) => fs.rename(from, to),
  rm: (path) => fs.rm(path, { force: true }),
};

/** UTF-8, two-space indent, keys in the order the document holds them, and a closing newline. */
export function serializeCampaign(document: PortableCampaign): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * Saves `document` to `path`. With an `expectedDigest`, the file must still hold that digest, or the
 * save is refused as `changed-on-disk`; with null it is written regardless.
 */
export async function saveCampaignFile(
  path: string,
  document: PortableCampaign,
  expectedDigest: string | null,
  fileSystem: SaveFileSystem = nodeFileSystem,
): Promise<Result<{ digest: string }, FileError>> {
  if (expectedDigest !== null) {
    const current = await readDigest(path);
    // A target that is gone has not changed under us in any way a save would lose.
    if (current.ok && current.value !== expectedDigest) return { ok: false, error: { kind: "changed-on-disk", path, diskDigest: current.value } };
    if (!current.ok && current.error.kind !== "not-found") return current;
  }
  const temporary = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await fileSystem.writeFile(temporary, serializeCampaign(document));
    await fileSystem.rename(temporary, path);
  } catch (error) {
    await fileSystem.rm(temporary).catch(() => undefined);
    return { ok: false, error: fileError(path, error) };
  }
  return { ok: true, value: { digest: digestPortableCampaign(document) } };
}

/** The engine's digest of the campaign the file holds now. */
export async function readDigest(path: string): Promise<Result<string, FileError>> {
  const opened = await openCampaignFile(path);
  if (!opened.ok) return opened;
  if (opened.value.digest === null) return { ok: false, error: { kind: "io", path, code: "NOT_A_CAMPAIGN" } };
  return { ok: true, value: opened.value.digest };
}

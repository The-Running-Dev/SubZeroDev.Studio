// A balance report: one file the author asked for, written and never read back.
import { randomBytes } from "node:crypto";
import { basename, dirname, join } from "node:path";
import type { BalanceReport, FileError, Result } from "../shared/contract.js";
import { fileError } from "./open.js";
import { nodeFileSystem, type SaveFileSystem } from "./save.js";

/** Writes through a temporary file and a rename, so a failed write leaves whatever `path` held. */
export async function writeReport(path: string, report: BalanceReport, fileSystem: SaveFileSystem = nodeFileSystem): Promise<Result<void, FileError>> {
  const temporary = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await fileSystem.writeFile(temporary, `${JSON.stringify(report, null, 2)}\n`);
    await fileSystem.rename(temporary, path);
  } catch (error) {
    await fileSystem.rm(temporary).catch(() => undefined);
    return { ok: false, error: fileError(path, error) };
  }
  return { ok: true, value: undefined };
}

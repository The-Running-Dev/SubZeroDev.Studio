// Recovery copies, user-data `recovery/<key>.json`: the document a dirty window holds, so a crash or a
// killed process loses at most the last 30 seconds of work. Written the way a campaign is saved (a
// temporary file, then a rename), so a copy is whole or absent. Nothing here is an error the author
// must act on: the shell shows a failed write as a warning, and an unreadable copy is skipped.
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { join, resolve } from "node:path";
import type { FileError, PortableCampaign, RecoveryEntry, Result } from "../shared/contract.js";
import { fileError } from "./open.js";
import type { SaveFileSystem } from "./save.js";

/** The contract's `files` recovery calls, bound to one folder. */
export interface RecoveryFiles {
  writeRecovery(key: string, campaignPath: string | null, document: PortableCampaign): Promise<Result<void, FileError>>;
  listRecovery(): Promise<readonly RecoveryEntry[]>;
  deleteRecovery(key: string): Promise<void>;
}

export interface RecoveryFileOptions {
  /** When a copy is written. Tests pin it. */
  readonly now?: () => Date;
  /** The file-system calls a write makes. Tests replace one to make it fail. */
  readonly fileSystem?: SaveFileSystem;
}

const nodeFileSystem: SaveFileSystem = {
  writeFile: (path, text) => fs.writeFile(path, text, { encoding: "utf8", flag: "wx" }),
  rename: (from, to) => fs.rename(from, to),
  rm: (path) => fs.rm(path, { force: true }),
};

/** A key is a file name: letters, digits and hyphens only, so no key names a file outside the folder. */
const KEY = /^[A-Za-z0-9-]+$/;

/** The key of a saved campaign's copy: a hash of its full path, the same for every window and every start. */
export function recoveryKey(campaignPath: string): string {
  const full = resolve(campaignPath);
  // Windows and macOS file names ignore case by default; one file must not get two keys.
  const normal = process.platform === "linux" ? full : full.toLowerCase();
  return createHash("sha256").update(normal, "utf8").digest("hex").slice(0, 32);
}

export function recoveryFiles(folder: string, options: RecoveryFileOptions = {}): RecoveryFiles {
  const now = options.now ?? (() => new Date());
  const fileSystem = options.fileSystem ?? nodeFileSystem;
  /** Each key's write or delete in progress; the next one for that key waits for it, so they land in the order asked. */
  const queues = new Map<string, Promise<unknown>>();
  const queued = <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const previous = queues.get(key) ?? Promise.resolve();
    const next = previous.then(run, run);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    queues.set(key, settled);
    void settled.then(() => {
      if (queues.get(key) === settled) queues.delete(key);
    });
    return next;
  };

  return {
    writeRecovery(key, campaignPath, document) {
      const path = join(folder, `${key}.json`);
      if (!KEY.test(key)) return Promise.resolve({ ok: false, error: { kind: "io", path, code: "BAD_RECOVERY_KEY" } });
      // A copy that could never be listed would never be offered, and only its window's save or close would delete it.
      if (!isRecoveryDocument(document)) return Promise.resolve({ ok: false, error: { kind: "io", path, code: "UNSUPPORTED_RECOVERY" } });
      const entry: RecoveryEntry = { studioRecovery: 1, key, campaignPath, writtenAt: now().toISOString(), document };
      return queued(key, async (): Promise<Result<void, FileError>> => {
        const temporary = join(folder, `.${key}.json.${randomBytes(6).toString("hex")}.tmp`);
        try {
          await fs.mkdir(folder, { recursive: true });
          await fileSystem.writeFile(temporary, `${JSON.stringify(entry)}\n`);
          await fileSystem.rename(temporary, path);
        } catch (error) {
          await fileSystem.rm(temporary).catch(() => undefined);
          return { ok: false, error: fileError(path, error) };
        }
        return { ok: true, value: undefined };
      });
    },

    async listRecovery() {
      let names: string[];
      try {
        names = await fs.readdir(folder);
      } catch {
        return [];
      }
      const entries: RecoveryEntry[] = [];
      for (const name of names.toSorted()) {
        if (name.startsWith(".") || !name.endsWith(".json")) continue;
        try {
          const entry = asRecoveryEntry(JSON.parse(await fs.readFile(join(folder, name), "utf8")));
          // A copy says which key it is; one whose name disagrees is not one this folder wrote.
          if (entry !== null && `${entry.key}.json` === name) entries.push(entry);
        } catch {
          // Unreadable or not JSON: never offered, never an error.
        }
      }
      return entries;
    },

    deleteRecovery(key) {
      if (!KEY.test(key)) return Promise.resolve();
      return queued(key, () => fs.rm(join(folder, `${key}.json`), { force: true }).catch((error: unknown) => console.error(error)));
    },
  };
}

/** The value as a version-1 recovery copy, or null when it is not one. The document is checked when it opens, as any campaign is. */
export function asRecoveryEntry(value: unknown): RecoveryEntry | null {
  if (!isObject(value) || value.studioRecovery !== 1) return null;
  const { key, campaignPath, writtenAt, document } = value;
  if (typeof key !== "string" || !KEY.test(key)) return null;
  if (campaignPath !== null && typeof campaignPath !== "string") return null;
  if (typeof writtenAt !== "string" || Number.isNaN(Date.parse(writtenAt))) return null;
  if (!isRecoveryDocument(document)) return null;
  return { studioRecovery: 1, key, campaignPath, writtenAt, document: document as unknown as PortableCampaign };
}

/** A document a copy can hold: an object with a `campaign` object. The rest is checked when it opens. */
function isRecoveryDocument(value: unknown): boolean {
  return isObject(value) && isObject(value.campaign);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

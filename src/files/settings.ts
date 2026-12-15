// User-data `settings.json`: the recent files and the window's bounds. Written the way a campaign is
// saved (a temporary file, then a rename), so the file is whole or as it was. A missing or unreadable
// file gives the defaults; nothing here is an error the author must act on.
import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { AssistantSettings, FileError, Result, Settings } from "../shared/contract.js";
import { fileError } from "./open.js";
import { samePath } from "./paths.js";
import type { SaveFileSystem } from "./save.js";

/** The contract's `files` settings calls, bound to one file. */
export interface SettingsFiles {
  readSettings(): Promise<Settings>;
  /**
   * The settings as the file holds them: null when there is no file, and "unreadable" when the file is
   * there but cannot be read or does not hold settings. A change made from the defaults would write over it.
   */
  readStoredSettings(): Promise<Settings | null | "unreadable">;
  writeSettings(settings: Settings): Promise<Result<void, FileError>>;
  /** Runs a read-then-write of the settings alone: no other `exclusive` run overlaps it, so neither loses the other's change. */
  exclusive<T>(run: () => Promise<T>): Promise<T>;
}

export interface SettingsFileOptions {
  /** The file-system calls a write makes. Tests replace one to make it fail. */
  readonly fileSystem?: SaveFileSystem;
}

export const DEFAULT_SETTINGS: Settings = { studioSettings: 1, recentFiles: [] };

/** How many recent files are kept. */
export const RECENT_LIMIT = 10;

const nodeFileSystem: SaveFileSystem = {
  writeFile: (path, text) => fs.writeFile(path, text, { encoding: "utf8", flag: "wx" }),
  rename: (from, to) => fs.rename(from, to),
  rm: (path) => fs.rm(path, { force: true }),
};

export function settingsFiles(path: string, options: SettingsFileOptions = {}): SettingsFiles {
  const fileSystem = options.fileSystem ?? nodeFileSystem;
  /** The write in progress; the next waits for it, so writes land in the order asked. */
  let queue: Promise<unknown> = Promise.resolve();
  /** The read-then-write in progress. */
  let exclusiveQueue: Promise<unknown> = Promise.resolve();

  async function readStoredSettings(): Promise<Settings | null | "unreadable"> {
    let text: string;
    try {
      text = await fs.readFile(path, "utf8");
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "unreadable";
    }
    try {
      return asSettings(JSON.parse(text)) ?? "unreadable";
    } catch {
      return "unreadable";
    }
  }

  return {
    async readSettings() {
      const stored = await readStoredSettings();
      return stored === null || stored === "unreadable" ? DEFAULT_SETTINGS : stored;
    },

    readStoredSettings,

    exclusive<T>(run: () => Promise<T>): Promise<T> {
      const next = exclusiveQueue.then(run, run);
      exclusiveQueue = next;
      return next;
    },

    writeSettings(settings) {
      const run = async (): Promise<Result<void, FileError>> => {
        const temporary = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
        try {
          await fs.mkdir(dirname(path), { recursive: true });
          await fileSystem.writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`);
          await fileSystem.rename(temporary, path);
        } catch (error) {
          await fileSystem.rm(temporary).catch(() => undefined);
          return { ok: false, error: fileError(path, error) };
        }
        return { ok: true, value: undefined };
      };
      const next = queue.then(run, run);
      queue = next;
      return next;
    },
  };
}

/** The value as version-1 settings, or null when it is not them. */
export function asSettings(value: unknown): Settings | null {
  if (!isObject(value) || value.studioSettings !== 1) return null;
  const { recentFiles, windowBounds } = value;
  if (!Array.isArray(recentFiles) || !recentFiles.every((path) => typeof path === "string")) return null;
  // The assistant choice is optional and kept only when whole; a wrong shape is ignored, not an error.
  const assistant = asAssistantSettings(value.assistant);
  const settings: Settings = { studioSettings: 1, recentFiles: recentFiles as string[], ...(assistant === null ? {} : { assistant }) };
  if (!("windowBounds" in value)) return settings;
  if (!isObject(windowBounds)) return null;
  const { x, y, width, height } = windowBounds;
  if (![x, y, width, height].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  return { ...settings, windowBounds: { x: x as number, y: y as number, width: width as number, height: height as number } };
}

/** The value as the assistant's settings, or null when it is not them. */
export function asAssistantSettings(value: unknown): AssistantSettings | null {
  if (!isObject(value) || typeof value.address !== "string") return null;
  if (value.model !== null && typeof value.model !== "string") return null;
  return { address: value.address, model: value.model };
}

/** The settings with `path` first among the recent files, listed once, and at most `RECENT_LIMIT` of them. */
export function withRecent(settings: Settings, path: string, platform: NodeJS.Platform = process.platform): Settings {
  const others = settings.recentFiles.filter((recent) => !samePath(recent, path, platform));
  return { ...settings, recentFiles: [path, ...others].slice(0, RECENT_LIMIT) };
}

/** The settings without `path` among the recent files. */
export function withoutRecent(settings: Settings, path: string, platform: NodeJS.Platform = process.platform): Settings {
  return { ...settings, recentFiles: settings.recentFiles.filter((recent) => !samePath(recent, path, platform)) };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

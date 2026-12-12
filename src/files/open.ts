import { readFile } from "node:fs/promises";
import { digestPortableCampaign } from "@the-running-dev/game-engine";
import type { FileError, LoadedFile, Result } from "../shared/contract.js";

/** Reads and parses a campaign file. Nothing here checks the schema; `engine-host` does. */
export async function openCampaignFile(path: string): Promise<Result<LoadedFile, FileError>> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    return { ok: false, error: fileError(path, error) };
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const { line, column } = parsePosition(text);
    return { ok: false, error: { kind: "not-json", path, line, column, message } };
  }
  return { ok: true, value: { path, document, digest: campaignDigest(document) } };
}

/** The engine's digest of a parsed document, or null when the value is not an object the engine can digest. */
function campaignDigest(document: unknown): string | null {
  if (typeof document !== "object" || document === null || Array.isArray(document)) return null;
  try {
    return digestPortableCampaign(document);
  } catch {
    return null;
  }
}

/** Maps a Node file-system error to the contract's `FileError`. */
export function fileError(path: string, error: unknown): FileError {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "UNKNOWN";
  switch (code) {
    case "ENOENT":
    case "ENOTDIR":
      return { kind: "not-found", path };
    case "EACCES":
    case "EPERM":
      return { kind: "access-denied", path };
    case "EBUSY":
      return { kind: "busy", path };
    case "ENOSPC":
      return { kind: "no-space", path };
    default:
      return { kind: "io", path, code };
  }
}

/** The 1-based line and column where `text` stops being JSON. */
export function parsePosition(text: string): { line: number; column: number } {
  const offset = jsonErrorOffset(text);
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    if (text[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: offset - lineStart + 1 };
}

/**
 * The offset of the first character that makes `text` invalid JSON (RFC 8259), or its length when
 * the text ends too early. `JSON.parse` gives the message but, for an unexpected token, no position.
 * Nesting deep enough to exhaust the stack also reports the end.
 */
export function jsonErrorOffset(text: string): number {
  let i = 0;
  const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  class Stop {
    constructor(readonly at: number) {}
  }
  const fail = (): never => {
    throw new Stop(Math.min(i, text.length));
  };
  const space = (): void => {
    while (i < text.length && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) i++;
  };
  const literal = (word: string): void => {
    for (const expected of word) {
      if (text[i] !== expected) fail();
      i++;
    }
  };
  const string = (): void => {
    i++;
    for (;;) {
      if (i >= text.length) fail();
      const code = text.charCodeAt(i);
      if (code === 0x22) {
        i++;
        return;
      }
      if (code < 0x20) fail();
      if (code === 0x5c) {
        i++;
        const escape = text[i];
        if (escape === "u") {
          for (let digit = 0; digit < 4; digit++) {
            i++;
            if (!/^[0-9a-fA-F]$/.test(text[i] ?? "")) fail();
          }
        } else if (escape === undefined || !'"\\/bfnrt'.includes(escape)) {
          fail();
        }
      }
      i++;
    }
  };
  const value = (): void => {
    space();
    const first = text[i];
    if (first === "{") {
      i++;
      space();
      if (text[i] === "}") {
        i++;
        return;
      }
      for (;;) {
        space();
        if (text[i] !== '"') fail();
        string();
        space();
        if (text[i] !== ":") fail();
        i++;
        value();
        space();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return;
        }
        fail();
      }
    }
    if (first === "[") {
      i++;
      space();
      if (text[i] === "]") {
        i++;
        return;
      }
      for (;;) {
        value();
        space();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return;
        }
        fail();
      }
    }
    if (first === '"') return string();
    if (first === "t") return literal("true");
    if (first === "f") return literal("false");
    if (first === "n") return literal("null");
    NUMBER.lastIndex = i;
    const number = NUMBER.exec(text);
    if (number === null) fail();
    i += number![0].length;
  };
  try {
    value();
    space();
    if (i < text.length) fail();
    return text.length;
  } catch (stop) {
    if (stop instanceof Stop) return stop.at;
    return text.length;
  }
}

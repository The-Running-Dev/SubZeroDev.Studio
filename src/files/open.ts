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
 * Iterative, so nesting deeper than the call stack is still placed.
 */
export function jsonErrorOffset(text: string): number {
  const length = text.length;
  let i = 0;
  const space = (): void => {
    while (i < length && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) i++;
  };
  const isDigit = (at: number): boolean => at < length && text.charCodeAt(at) >= 0x30 && text.charCodeAt(at) <= 0x39;
  /** Scans one string, number or literal at `i`; returns false with `i` on the offending character. */
  const scalar = (): boolean => {
    const first = text[i];
    if (first === '"') {
      i++;
      for (;;) {
        if (i >= length) return false;
        const code = text.charCodeAt(i);
        if (code === 0x22) {
          i++;
          return true;
        }
        if (code < 0x20) return false;
        if (code === 0x5c) {
          i++;
          const escape = text[i];
          if (escape === "u") {
            for (let digit = 0; digit < 4; digit++) {
              i++;
              if (!/^[0-9a-fA-F]$/.test(text[i] ?? "")) return false;
            }
          } else if (escape === undefined || !'"\\/bfnrt'.includes(escape)) {
            return false;
          }
        }
        i++;
      }
    }
    for (const word of ["true", "false", "null"]) {
      if (first !== word[0]) continue;
      for (const expected of word) {
        if (text[i] !== expected) return false;
        i++;
      }
      return true;
    }
    if (first === "-") i++;
    if (text[i] === "0") i++;
    else if (isDigit(i)) while (isDigit(i)) i++;
    else return false;
    if (text[i] === ".") {
      i++;
      if (!isDigit(i)) return false;
      while (isDigit(i)) i++;
    }
    if (text[i] === "e" || text[i] === "E") {
      i++;
      if (text[i] === "+" || text[i] === "-") i++;
      if (!isDigit(i)) return false;
      while (isDigit(i)) i++;
    }
    return true;
  };

  // Each open container is "{" or "["; after a value, the innermost one decides what may follow.
  const open: string[] = [];
  for (;;) {
    // A value is expected here.
    space();
    if (text[i] === "{" || text[i] === "[") {
      const container = text[i]!;
      i++;
      space();
      if (text[i] === (container === "{" ? "}" : "]")) {
        i++;
      } else {
        open.push(container);
        if (container === "{") {
          if (text[i] !== '"' || !scalar()) return Math.min(i, length);
          space();
          if (text[i] !== ":") return Math.min(i, length);
          i++;
        }
        continue;
      }
    } else if (!scalar()) {
      return Math.min(i, length);
    }
    // A value has ended; close containers until one expects another member.
    for (;;) {
      space();
      const container = open.at(-1);
      if (container === undefined) return i < length ? i : length;
      if (text[i] === ",") {
        i++;
        if (container === "{") {
          space();
          if (text[i] !== '"' || !scalar()) return Math.min(i, length);
          space();
          if (text[i] !== ":") return Math.min(i, length);
          i++;
        }
        break;
      }
      if (text[i] === (container === "{" ? "}" : "]")) {
        i++;
        open.pop();
        continue;
      }
      return Math.min(i, length);
    }
  }
}

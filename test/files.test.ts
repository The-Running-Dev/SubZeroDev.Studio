import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fileError, jsonErrorOffset, openCampaignFile, parsePosition } from "../src/files/open.ts";
import { HOLLOW_MOON_PATH, writeFiles } from "./support.ts";

describe("openCampaignFile", () => {
  it("S1.4: a file holding `{` is not-json, with its line and column", async () => {
    const folder = writeFiles({ "brace.json": "{" });
    const opened = await openCampaignFile(join(folder, "brace.json"));
    expect(opened.ok).toBe(false);
    if (opened.ok) return;
    expect(opened.error).toMatchObject({ kind: "not-json", path: join(folder, "brace.json"), line: 1, column: 2 });
  });

  it("S1.4: a missing path is not-found", async () => {
    const folder = writeFiles({});
    const missing = join(folder, "missing.json");
    expect(await openCampaignFile(missing)).toEqual({ ok: false, error: { kind: "not-found", path: missing } });
  });

  it("reports the line and column of an error past the first line", async () => {
    const folder = writeFiles({ "late.json": '{\n  "a": 1,\n  "b": ]\n}' });
    const opened = await openCampaignFile(join(folder, "late.json"));
    expect(opened.ok ? null : opened.error).toMatchObject({ kind: "not-json", line: 3, column: 8 });
  });

  it("digests a campaign and gives a non-object a null digest", async () => {
    const campaign = await openCampaignFile(HOLLOW_MOON_PATH);
    expect(campaign.ok && campaign.value.digest).toMatch(/^sha-256:[0-9a-f]{64}$/);
    const folder = writeFiles({ "number.json": "5", "array.json": "[]" });
    for (const name of ["number.json", "array.json"]) {
      const opened = await openCampaignFile(join(folder, name));
      expect(opened.ok && opened.value.digest).toBeNull();
    }
  });
});

describe("parsePosition", () => {
  it("finds where the text stops being JSON", () => {
    const cases: [string, number, number][] = [
      ["{", 1, 2],
      ["", 1, 1],
      ["{\n", 2, 1],
      ['{"a": 1,}', 1, 9],
      ["[1, 2", 1, 6],
      ['{"a": tru}', 1, 10],
      ['["\\x"]', 1, 4],
      ["01", 1, 2],
      ['{"a": 1} x', 1, 10],
      ['"\u0001"', 1, 2],
      ["1.", 1, 3],
      ["-", 1, 2],
      ["1e", 1, 3],
      ["[1e+]", 1, 5],
      ["-x", 1, 2],
    ];
    for (const [text, line, column] of cases) {
      expect(() => JSON.parse(text), text).toThrow();
      expect(parsePosition(text), text).toEqual({ line, column });
    }
  });
});

describe("jsonErrorOffset", () => {
  it("agrees with every position V8 gives", () => {
    const inputs = ["{", "1.", "-", "1e", "01", "[1,]", '{"a" 1}', '{"a":1,}', "[1 2]", "tru", "nul", '"abc', '"\\q"', "{,}", "[-]", '{"a":[1,{"b":}]}', "1 2"];
    let compared = 0;
    for (const text of inputs) {
      let message = "";
      try {
        JSON.parse(text);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, text).not.toBe("");
      const position = /position (\d+)/.exec(message);
      if (position === null) continue;
      compared++;
      expect(jsonErrorOffset(text), text).toBe(Number(position[1]));
    }
    expect(compared).toBeGreaterThanOrEqual(10);
  });

  it("places an error inside nesting deeper than the call stack", () => {
    expect(jsonErrorOffset("[".repeat(200_000) + "x")).toBe(200_000);
    expect(jsonErrorOffset("[".repeat(200_000))).toBe(200_000);
  });
});

describe("fileError", () => {
  it("maps Node error codes to the contract's kinds", () => {
    const kinds = ["ENOENT", "EACCES", "EPERM", "EBUSY", "ENOSPC", "EISDIR"].map((code) => fileError("p", { code }).kind);
    expect(kinds).toEqual(["not-found", "access-denied", "access-denied", "busy", "no-space", "io"]);
    expect(fileError("p", { code: "EISDIR" })).toEqual({ kind: "io", path: "p", code: "EISDIR" });
  });
});

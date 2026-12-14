// The report file: S24.4. What it holds is checked through the built application (test/e2e/balance).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeReport } from "../src/files/report.ts";
import { nodeFileSystem } from "../src/files/save.ts";
import type { BalanceReport } from "../src/shared/contract.ts";
import { writeFiles } from "./support.ts";

const report = { studioBalanceReport: 1, records: [] } as unknown as BalanceReport;

describe("writing a balance report", () => {
  it("writes the report as indented JSON with a closing newline", async () => {
    const path = join(writeFiles({}), "a.balance.json");
    expect(await writeReport(path, report)).toEqual({ ok: true, value: undefined });
    expect(readFileSync(path, "utf8")).toBe(`${JSON.stringify(report, null, 2)}\n`);
  });

  it("leaves no temporary file and keeps the old file when the write fails (S24.4)", async () => {
    const folder = writeFiles({ "a.balance.json": "old" });
    const path = join(folder, "a.balance.json");
    const full = Object.assign(new Error("full"), { code: "ENOSPC" });
    const written = await writeReport(path, report, { ...nodeFileSystem, rename: () => Promise.reject(full) });
    expect(written).toEqual({ ok: false, error: { kind: "no-space", path } });
    expect(readdirSync(folder)).toEqual(["a.balance.json"]);
    expect(readFileSync(path, "utf8")).toBe("old");
  });
});

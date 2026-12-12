import { describe, expect, it } from "vitest";
import type { Finding } from "../src/shared/contract.ts";
import { countBySeverity, describeFileError, describeStudioError, predatesFormat2 } from "../src/ui/findings.ts";

const versionFinding = (found: string, pointer = "/formatVersion"): Finding => ({
  stage: "schema",
  severity: "error",
  code: "const",
  message: `${pointer} must be equal to constant (found ${found})`,
  location: { pointer },
});

describe("predatesFormat2", () => {
  it("is true only for a schema const failure on /formatVersion below 2", () => {
    expect(predatesFormat2([versionFinding("1")])).toBe(true);
    expect(predatesFormat2([versionFinding("0")])).toBe(true);
    expect(predatesFormat2([versionFinding("3")])).toBe(false);
    expect(predatesFormat2([versionFinding('"1"')])).toBe(false);
    expect(predatesFormat2([versionFinding("1", "/campaign/formatVersion")])).toBe(false);
    expect(predatesFormat2([{ ...versionFinding("1"), stage: "engine" }])).toBe(false);
    expect(predatesFormat2([])).toBe(false);
  });
});

describe("describeStudioError", () => {
  it("names a format-1 file, and any other refused file generically", () => {
    expect(describeStudioError({ kind: "not-a-campaign", findings: [versionFinding("1")] })).toContain("predates campaign format 2");
    expect(describeStudioError({ kind: "not-a-campaign", findings: [versionFinding("3")] })).toBe("This file is not a campaign Studio can open.");
  });

  it("gives a not-json error's line and column", () => {
    const text = describeFileError({ kind: "not-json", path: "a.json", line: 3, column: 8, message: "Unexpected token" });
    expect(text).toBe("a.json is not JSON: line 3, column 8: Unexpected token");
  });
});

describe("countBySeverity", () => {
  it("counts errors and warnings", () => {
    const warning: Finding = { ...versionFinding("1"), severity: "warning" };
    expect(countBySeverity([versionFinding("1"), warning, warning])).toEqual({ errors: 1, warnings: 2 });
  });
});

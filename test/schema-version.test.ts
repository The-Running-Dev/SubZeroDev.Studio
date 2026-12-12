import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { pinnedEngineVersion, schemaEngineVersion } from "../src/engine-host/versions.ts";
import { writeFiles } from "./support.ts";

const packageText = readFileSync(new URL("../package.json", import.meta.url), "utf8");
const schemaText = readFileSync(new URL("../schemas/content-contract/v2/campaign.json", import.meta.url), "utf8");
const script = new URL("../scripts/check-schema-version.ts", import.meta.url);

function runCheck(packageJson: string, schema: string) {
  const folder = writeFiles({ "package.json": packageJson, "campaign.json": schema });
  return spawnSync(process.execPath, [fileURLToPath(script), "--package", join(folder, "package.json"), "--schema", join(folder, "campaign.json")], {
    encoding: "utf8",
  });
}

describe("S1.6: the schema names the pinned engine", () => {
  it("passes for this repository's package.json and schema", () => {
    expect(pinnedEngineVersion(JSON.parse(packageText))).toBe("0.19.0");
    expect(schemaEngineVersion(JSON.parse(schemaText))).toBe("0.19.0");
    const run = runCheck(packageText, schemaText);
    expect(run.status, run.stderr).toBe(0);
  });

  it("fails naming both versions when package.json pins another engine", () => {
    const run = runCheck(packageText.replace("game-engine-0.19.0.tgz", "game-engine-0.18.0.tgz"), schemaText);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("0.19.0");
    expect(run.stderr).toContain("0.18.0");
  });

  it("fails naming both versions when the schema names another engine", () => {
    const run = runCheck(packageText, schemaText.replace("game-engine 0.19.0", "game-engine 0.20.0"));
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("0.19.0");
    expect(run.stderr).toContain("0.20.0");
  });

  it("reads exact registry versions and refuses ranges", () => {
    expect(pinnedEngineVersion({ dependencies: { "@the-running-dev/game-engine": "0.19.0" } })).toBe("0.19.0");
    expect(pinnedEngineVersion({ dependencies: { "@the-running-dev/game-engine": "^0.19.0" } })).toBeNull();
    expect(pinnedEngineVersion({ dependencies: {} })).toBeNull();
    expect(schemaEngineVersion({ $comment: "hand written" })).toBeNull();
  });
});

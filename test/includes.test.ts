import { join } from "node:path";
import { rmSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildValidatedContentRegistry, fromPortable } from "@the-running-dev/game-engine";
import { graphs, includeTargets } from "../src/document/graph.ts";
import { checkDocument, describeEngineIssue, ENGINE_KINDS } from "../src/engine-host/check.ts";
import { Playtests } from "../src/engine-host/playtest.ts";
import { loadCampaignSchema } from "../src/engine-host/schema.ts";
import { findIncludedCampaigns } from "../src/files/includes.ts";
import { PlaytestGate } from "../src/shell/playtests.ts";
import type { CampaignRef, Finding, PortableCampaign } from "../src/shared/contract.ts";
import { includeFixtures, INCLUDE_HOST_ID, INCLUDE_MODULE_ID, INCLUDE_MODULE_START_KEY, INCLUDE_MODULE_VERSION } from "./fixtures.ts";
import { writeFiles } from "./support.ts";

const schema = loadCampaignSchema();
const MODULE_REF: CampaignRef = { id: INCLUDE_MODULE_ID, version: INCLUDE_MODULE_VERSION };

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** The include fixtures written into a fresh folder, with any extra files; returns the host's path. */
function folderWith(extra: Record<string, string> = {}, withModule = true): { folder: string; hostPath: string; host: PortableCampaign; module: PortableCampaign } {
  const { host, module } = includeFixtures();
  const folder = writeFiles({ "town.json": json(host), ...(withModule ? { "errand.json": json(module) } : {}), ...extra });
  return { folder, hostPath: join(folder, "town.json"), host, module };
}

/** The shell's own path through a check: find the includes beside the campaign, then check. */
async function checkBeside(hostPath: string, host: PortableCampaign) {
  return checkDocument(schema, 1, host, await findIncludedCampaigns(hostPath, [MODULE_REF]));
}

function stages(findings: readonly Finding[]): string[] {
  return findings.map((finding) => `${finding.stage} ${finding.severity}`);
}

describe("findIncludedCampaigns (invariant 16)", () => {
  it("finds the one file in the campaign's folder whose id and version match", async () => {
    const { hostPath, module, folder } = folderWith({ "notes.txt": "not a campaign", "broken.json": "{" });
    expect(await findIncludedCampaigns(hostPath, [MODULE_REF])).toEqual([
      { found: true, ref: MODULE_REF, path: join(folder, "errand.json"), document: module },
    ]);
  });

  it("does not match another version of the same campaign", async () => {
    const { host, module } = includeFixtures();
    const later = { ...module, campaign: { ...module.campaign, version: "2.0.0" } };
    const folder = writeFiles({ "town.json": json(host), "errand.json": json(later) });
    expect(await findIncludedCampaigns(join(folder, "town.json"), [MODULE_REF])).toEqual([{ found: false, ref: MODULE_REF, reason: "missing" }]);
  });

  it("never matches the campaign's own file", async () => {
    const { host } = includeFixtures();
    const folder = writeFiles({ "town.json": json(host) });
    const own = { id: host.campaign.id, version: host.campaign.version };
    expect(await findIncludedCampaigns(join(folder, "town.json"), [own])).toEqual([{ found: false, ref: own, reason: "missing" }]);
  });

  it("reports a folder it cannot read as a file error for every reference", async () => {
    const { folder, hostPath } = folderWith();
    rmSync(folder, { recursive: true });
    const resolved = await findIncludedCampaigns(hostPath, [MODULE_REF]);
    expect(resolved).toEqual([{ found: false, ref: MODULE_REF, reason: { kind: "not-found", path: folder } }]);
  });
});

describe("S7: a campaign that includes another", () => {
  it("S7.1: checking the including campaign gives the engine's own findings for both built campaigns", async () => {
    const { hostPath, host, module } = folderWith();
    const result = await checkBeside(hostPath, host);
    const oracle = buildValidatedContentRegistry([fromPortable(host).built, fromPortable(module).built], ENGINE_KINDS);
    const expected = [
      ...oracle.errors.map((issue) => `error ${describeEngineIssue(issue)}`),
      ...oracle.warnings.map((issue) => `warning ${describeEngineIssue(issue)}`),
    ];
    const engine = result.findings.filter((finding) => finding.stage === "engine").map((finding) => `${finding.severity} ${finding.message}`);
    expect(engine).toEqual(expected);
    expect(result.findings.filter((finding) => finding.severity === "error")).toEqual([]);
    // The including campaign is checked as composed, so reachability reports its endings.
    expect(result.reachability?.endings.map((ending) => `${ending.endingId} ${ending.status}`)).toEqual(["home reachable"]);
  });

  it("S7.1: without the module the engine would report it missing; that oracle is not empty", () => {
    const { host } = includeFixtures();
    const oracle = buildValidatedContentRegistry([fromPortable(host).built], ENGINE_KINDS);
    expect(oracle.errors.map((issue) => issue.code)).toEqual(["include_missing"]);
  });

  it("S7.2: a missing module is one include error naming it, and the playtest cannot start", async () => {
    const { hostPath, host } = folderWith({}, false);
    const result = await checkBeside(hostPath, host);
    expect(stages(result.findings)).toEqual(["include error"]);
    const [finding] = result.findings;
    expect(finding?.message).toContain(`"${INCLUDE_MODULE_ID}" ${INCLUDE_MODULE_VERSION}`);
    expect(finding?.message).toContain("missing");
    expect(finding?.location).toEqual({ pointer: "/campaign/includes/0" });
    expect(result.reachability).toBeNull();

    const gate = inProcessGate(hostPath);
    const started = await gate.gate.start(1, host, 1);
    expect(started.ok).toBe(false);
    expect(gate.started).toEqual([]);
  });

  it("S7.3: two files with the module's id and version are one include error with reason ambiguous", async () => {
    const { module } = includeFixtures();
    const { hostPath, host } = folderWith({ "errand-copy.json": json(module) });
    expect(await findIncludedCampaigns(hostPath, [MODULE_REF])).toEqual([{ found: false, ref: MODULE_REF, reason: "ambiguous" }]);
    const result = await checkBeside(hostPath, host);
    expect(stages(result.findings)).toEqual(["include error"]);
    expect(result.findings[0]?.message).toContain("more than one file");
  });

  it("S7.4: a module that fails the schema is an include error, and no schema finding for the including campaign", async () => {
    const { module } = includeFixtures();
    const { hostPath, host } = folderWith({ "errand.json": json({ ...module, unexpected: true }) });
    const result = await checkBeside(hostPath, host);
    expect(stages(result.findings)).toEqual(["include error"]);
    expect(result.findings[0]?.message).toContain(`"${INCLUDE_MODULE_ID}" ${INCLUDE_MODULE_VERSION}`);
    expect(result.findings[0]?.message).toContain("schema");
    expect(result.findings[0]?.message).toContain("unexpected");
  });

  it("a choice can go to an included campaign by its alias, which the graph draws as no node", () => {
    const { host } = includeFixtures();
    expect(includeTargets(host)).toEqual([{ alias: "errand", label: `errand (includes "${INCLUDE_MODULE_ID}" ${INCLUDE_MODULE_VERSION})` }]);
    expect(graphs(host)[0]?.nodes.map((node) => node.id)).toEqual(["square", "home"]);
  });

  it("a start after an include error looks for the files again, since they change without a new revision", async () => {
    const { folder, hostPath, host, module } = folderWith({}, false);
    const { gate } = inProcessGate(hostPath);
    expect(stages((await gate.check(1, 1, host)).findings)).toEqual(["include error"]);
    writeFileSync(join(folder, "errand.json"), json(module));
    expect((await gate.start(1, host, 1, "seed")).ok).toBe(true);
  });

  it("a campaign not saved yet has no folder, so its include is missing rather than left to the engine", async () => {
    const { host } = includeFixtures();
    const result = await inProcessGate(null).gate.check(1, 1, host);
    expect(stages(result.findings)).toEqual(["include error"]);
    expect(result.findings[0]?.message).toContain("missing");
  });

  it("S7.5: a playtest of the including campaign reaches a scene that comes from the module", async () => {
    const { hostPath, host } = folderWith();
    const gate = inProcessGate(hostPath);
    const started = await gate.gate.start(1, host, 1, "seed");
    expect(started.ok).toBe(true);
    expect(gate.started).toEqual([[INCLUDE_HOST_ID, INCLUDE_MODULE_ID]]);
    const acted = await gate.playtests.act(1, "run-errand");
    expect(acted.ok && acted.value.scene.body.textKey).toBe(INCLUDE_MODULE_START_KEY);
  });
});

/** The shell's gate over the engine host's own check and playtests, in this process. */
function inProcessGate(hostPath: string | null) {
  const playtests = new Playtests(() => "seed");
  const started: string[][] = [];
  const gate = new PlaytestGate(
    {
      check: async (_windowId, revision, document, included) => checkDocument(schema, revision, document, included),
      startPlaytest: async (windowId, revision, document, included, seed) => {
        started.push([document.campaign.id, ...included.map((campaign) => campaign.campaign.id)]);
        return playtests.start(windowId, revision, document, included, seed);
      },
      stopPlaytest: async (windowId) => playtests.stop(windowId),
    },
    (windowId) => (windowId === 1 ? hostPath : null),
  );
  return { gate, playtests, started };
}

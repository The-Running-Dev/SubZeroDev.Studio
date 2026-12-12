import { describe, expect, it } from "vitest";
import { checkDocument } from "../src/engine-host/check.ts";
import { loadCampaignSchema, type CampaignSchema } from "../src/engine-host/schema.ts";
import { openCampaign } from "../src/shell/open.ts";
import { describeStudioError, predatesFormat2 } from "../src/ui/findings.ts";
import { readHollowMoon, writeFiles } from "./support.ts";
import { join } from "node:path";

const schema = loadCampaignSchema();

describe("the schema stage", () => {
  it("accepts Hollow Moon", () => {
    expect(schema.validate(readHollowMoon())).toEqual([]);
  });

  it("S1.3: a format-1 file does not open, has schema findings, and is named as predating format 2", async () => {
    const folder = writeFiles({ "old.json": '{"formatVersion": 1}' });
    const opened = await openCampaign(join(folder, "old.json"), async (document) => checkDocument(schema, 0, document));
    expect(opened.ok).toBe(false);
    if (opened.ok) return;
    expect(opened.error.kind).toBe("not-a-campaign");
    if (opened.error.kind !== "not-a-campaign") return;
    expect(opened.error.findings.length).toBeGreaterThanOrEqual(1);
    expect(opened.error.findings.every((finding) => finding.stage === "schema" && finding.severity === "error")).toBe(true);
    expect(predatesFormat2(opened.error.findings)).toBe(true);
    expect(describeStudioError(opened.error)).toContain("predates campaign format 2");
  });

  it("reports each failure once though every anyOf branch repeats it", () => {
    const findings = schema.validate({ formatVersion: 1 });
    const keys = findings.map((finding) => `${finding.code} ${finding.message}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("names each unexpected property, so two on one object are two findings", () => {
    const findings = schema.validate({ ...readHollowMoon(), extraA: 1, extraB: 2 });
    const extra = findings.filter((finding) => finding.code === "additionalProperties" && finding.location?.pointer === "");
    expect(extra.map((finding) => finding.message)).toEqual([
      '/ must NOT have additional properties ("extraA")',
      '/ must NOT have additional properties ("extraB")',
    ]);
  });

  it("does not call a file without a format version, or with a later one, format 1", () => {
    for (const document of [{}, { formatVersion: 3 }, { formatVersion: "1" }, []]) {
      expect(predatesFormat2(schema.validate(document))).toBe(false);
    }
  });
});

describe("opening", () => {
  it("does not open a document the engine host could not check", async () => {
    const lost = { stage: "internal", severity: "error", code: null, message: "The engine host is not running.", location: null } as const;
    const folder = writeFiles({ "object.json": '{"hello": 1}' });
    const opened = await openCampaign(join(folder, "object.json"), async () => ({ revision: 0, findings: [lost], reachability: null }));
    expect(opened).toEqual({ ok: false, error: { kind: "not-a-campaign", findings: [lost] } });
    if (opened.ok) return;
    expect(describeStudioError(opened.error)).toBe("Studio could not check this file: The engine host is not running.");
  });
});

describe("the engine and reachability stages", () => {
  it("S1.5: a transition to a missing node gives an engine error and no reachability findings", () => {
    const campaign = readHollowMoon() as { campaign: { content: { nodes: Record<string, { choices?: { goto: string }[] }> } } };
    const start = campaign.campaign.content.nodes.start!;
    start.choices![0]!.goto = "nowhere";
    const result = checkDocument(schema, 3, campaign);
    expect(result.revision).toBe(3);
    expect(result.findings.filter((finding) => finding.stage === "schema")).toEqual([]);
    expect(result.findings.filter((finding) => finding.stage === "engine" && finding.severity === "error").length).toBeGreaterThanOrEqual(1);
    expect(result.findings.filter((finding) => finding.stage === "reachability")).toEqual([]);
    expect(result.reachability).toBeNull();
  });

  it("turns an exception in an engine function into an internal finding", () => {
    const permissive: CampaignSchema = { engineVersion: "0.0.0", validate: () => [] };
    const result = checkDocument(permissive, 1, {});
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({ stage: "internal", severity: "error", code: null, location: null });
    expect(result.findings[0]!.message.length).toBeGreaterThan(0);
  });
});

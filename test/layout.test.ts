import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { asLayout, layoutPath, readLayout, writeLayout } from "../src/files/layout.ts";
import { LAYOUT_WARNING } from "../src/document/graph.ts";
import { openLayout } from "../src/shell/layout.ts";
import { openCampaign } from "../src/shell/open.ts";
import type { CheckResult, Layout, PortableCampaign } from "../src/shared/contract.ts";
import { readHollowMoon, writeFiles } from "./support.ts";

const hollowMoon = () => readHollowMoon() as unknown as PortableCampaign;
const campaignText = `${JSON.stringify(readHollowMoon(), null, 2)}\n`;
const clean: (document: unknown) => Promise<CheckResult> = async () => ({ revision: 0, findings: [], reachability: null });

const layout = (graphs: Layout["graphs"], campaignId = "hollow-moon"): Layout => ({ studioLayout: 1, campaignId, graphs });

describe("layoutPath", () => {
  it("names the sidecar after the campaign's stem", () => {
    expect(layoutPath(join("games", "hollow-moon.campaign.json"))).toBe(join("games", "hollow-moon.studio.json"));
    expect(layoutPath(join("games", "tale.json"))).toBe(join("games", "tale.studio.json"));
  });
});

describe("S5.4: saving and reopening a layout", () => {
  it("writes studioLayout 1, the campaign id and each position, and reading it back gives the same", async () => {
    const folder = writeFiles({ "hollow-moon.campaign.json": campaignText });
    const campaignPath = join(folder, "hollow-moon.campaign.json");
    const written = layout({ story: { town: { x: 120, y: -40.5 }, start: { x: 0, y: 0 } } });
    expect(await writeLayout(campaignPath, written)).toEqual({ ok: true, value: undefined });

    const text = readFileSync(join(folder, "hollow-moon.studio.json"), "utf8");
    expect(JSON.parse(text)).toEqual({ studioLayout: 1, campaignId: "hollow-moon", graphs: { story: { town: { x: 120, y: -40.5 }, start: { x: 0, y: 0 } } } });
    expect(text.endsWith("}\n")).toBe(true);
    // The temporary file is renamed away, not left beside it.
    expect(readdirSync(folder).toSorted()).toEqual(["hollow-moon.campaign.json", "hollow-moon.studio.json"]);

    expect(await readLayout(campaignPath)).toEqual({ ok: true, value: written });
    const opened = await openCampaign(campaignPath, clean);
    if (!opened.ok) throw new Error(opened.error.kind);
    expect(opened.value.layout).toEqual(written);
    expect(opened.value.findings.findings).toEqual([]);
  });

  it("leaves the old sidecar whole when a write fails", async () => {
    const folder = writeFiles({ "hollow-moon.campaign.json": campaignText });
    const campaignPath = join(folder, "hollow-moon.campaign.json");
    await writeLayout(campaignPath, layout({ story: { town: { x: 1, y: 2 } } }));
    const before = readFileSync(layoutPath(campaignPath), "utf8");
    const failing = {
      writeFile: async () => undefined,
      rename: async () => {
        throw Object.assign(new Error("full"), { code: "ENOSPC" });
      },
      rm: async () => undefined,
    };
    const result = await writeLayout(campaignPath, layout({ story: { town: { x: 9, y: 9 } } }), failing);
    expect(result).toEqual({ ok: false, error: { kind: "no-space", path: layoutPath(campaignPath) } });
    expect(readFileSync(layoutPath(campaignPath), "utf8")).toBe(before);
  });

  it("a campaign with no sidecar opens with automatic layout and no warning", async () => {
    const folder = writeFiles({ "hollow-moon.campaign.json": campaignText });
    const opened = await openCampaign(join(folder, "hollow-moon.campaign.json"), clean);
    if (!opened.ok) throw new Error(opened.error.kind);
    expect(opened.value.layout).toBeNull();
    expect(opened.value.findings.findings).toEqual([]);
    expect(existsSync(join(folder, "hollow-moon.studio.json"))).toBe(false);
  });
});

describe("S5.5: a sidecar Studio cannot use", () => {
  const cases: [string, string, Layout | null][] = [
    ["does not parse", "{ \"studioLayout\": 1,", null],
    ["has studioLayout 2", JSON.stringify({ studioLayout: 2, campaignId: "hollow-moon", graphs: { story: { town: { x: 1, y: 2 } } } }), null],
    ["is for another campaign", JSON.stringify(layout({ story: { town: { x: 1, y: 2 } } }, "other-campaign")), null],
    [
      "names a node that no longer exists",
      JSON.stringify(layout({ story: { town: { x: 1, y: 2 }, "torn-down": { x: 3, y: 4 } } })),
      layout({ story: { town: { x: 1, y: 2 } } }),
    ],
  ];
  for (const [what, text, kept] of cases)
    it(`${what}: the campaign opens, with automatic layout and one warning`, async () => {
      const folder = writeFiles({ "hollow-moon.campaign.json": campaignText, "hollow-moon.studio.json": text });
      const opened = await openCampaign(join(folder, "hollow-moon.campaign.json"), clean);
      if (!opened.ok) throw new Error(opened.error.kind);
      expect(opened.value.document.campaign.id).toBe("hollow-moon");
      // Only the positions that still name a node survive; everything else is laid out automatically.
      expect(opened.value.layout).toEqual(kept);
      const warnings = opened.value.findings.findings.filter((finding) => finding.severity === "warning");
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({ stage: "internal", severity: "warning", code: LAYOUT_WARNING, location: null });
      expect(warnings[0]?.message).toContain("hollow-moon.studio.json");
      // Nothing about the sidecar is an error.
      expect(opened.value.findings.findings.filter((finding) => finding.severity === "error")).toEqual([]);
    });

  it("names the missing node in the warning", async () => {
    const folder = writeFiles({ "hollow-moon.campaign.json": campaignText, "hollow-moon.studio.json": JSON.stringify(layout({ story: { "torn-down": { x: 3, y: 4 } } })) });
    const opened = await openLayout(join(folder, "hollow-moon.campaign.json"), hollowMoon());
    expect(opened.warning?.message).toContain("torn-down");
  });

  it("drops positions that are not two finite numbers, and refuses what is not a layout", () => {
    expect(asLayout({ studioLayout: 1, campaignId: "c", graphs: { story: { a: { x: 1, y: 2 }, b: { x: "1", y: 2 }, c: null, d: { x: 1 } } } })).toEqual({
      studioLayout: 1,
      campaignId: "c",
      graphs: { story: { a: { x: 1, y: 2 } } },
    });
    for (const value of [null, [], { studioLayout: 1, campaignId: 3, graphs: {} }, { studioLayout: 1, campaignId: "c" }, { studioLayout: "1", campaignId: "c", graphs: {} }])
      expect(asLayout(value)).toBeNull();
  });

  it("keeps a node named __proto__ as a position, not as the object's prototype", () => {
    const read = asLayout(JSON.parse('{"studioLayout":1,"campaignId":"c","graphs":{"story":{"__proto__":{"x":1,"y":2}}}}'));
    const story = read?.graphs["story"] ?? {};
    expect(Object.getPrototypeOf(story)).toBe(Object.prototype);
    expect(Object.entries(story)).toEqual([["__proto__", { x: 1, y: 2 }]]);
  });
});

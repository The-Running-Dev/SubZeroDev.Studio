import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildValidatedContentRegistry, fromPortable } from "@the-running-dev/game-engine";
import { graphs } from "../src/document/graph.ts";
import { applyEdit, markSaved, newStoryGraphCampaign } from "../src/document/index.ts";
import { addEnding, newEndingId } from "../src/document/story.ts";
import { checkDocument, ENGINE_KINDS } from "../src/engine-host/check.ts";
import { loadCampaignSchema } from "../src/engine-host/schema.ts";
import { saveCampaignFile } from "../src/files/save.ts";
import { WindowFiles, type SaveFile } from "../src/shell/saves.ts";
import type { OpenCampaign, PortableCampaign } from "../src/shared/contract.ts";
import { windowTitle } from "../src/ui/title.ts";
import { writeFiles } from "./support.ts";

const schema = loadCampaignSchema();

function applied(campaign: OpenCampaign, edit: Parameters<typeof applyEdit>[1]): OpenCampaign {
  const result = applyEdit(campaign, edit);
  if (!result.ok) throw new Error(`the edit did not apply: ${JSON.stringify(result.error)}`);
  return result.value;
}

describe("S8.1: a new story-graph campaign", () => {
  it('newStoryGraphCampaign("first", "First") has no error finding at any stage, and none of any kind', () => {
    const campaign = newStoryGraphCampaign("first", "First");
    const result = checkDocument(schema, 0, campaign.document);
    expect(result.findings).toEqual([]);
    // The reachability stage ran: it is the last one, and it reports the one ending reachable.
    expect(result.reachability?.endings.map((ending) => [ending.endingId, ending.status])).toEqual([["end", "reachable"]]);
  });

  it("is one start scene and one ending, with the title in the catalog and its strings", () => {
    const { document } = newStoryGraphCampaign("first", "First");
    expect(document.campaign.id).toBe("first");
    expect(document.campaign.kindId).toBe("story-graph");
    expect(document.catalog.title).toBe("First");
    expect(document.strings[document.campaign.titleKey]).toBe("First");
    const content = document.campaign.content as { startNodeId: string; nodes: Record<string, { kind: string }> };
    expect(Object.values(content.nodes).map((node) => node.kind).sort()).toEqual(["choice", "ending"]);
    expect(content.nodes[content.startNodeId]?.kind).toBe("choice");
    expect(graphs(document)[0]?.edges.map((edge) => [edge.from, edge.to])).toEqual([[content.startNodeId, "end"]]);
  });

  it("passes fromPortable and buildValidatedContentRegistry under Node", () => {
    const { document } = newStoryGraphCampaign("first", "First");
    const registry = buildValidatedContentRegistry([fromPortable(document).built], ENGINE_KINDS);
    expect([...registry.errors, ...registry.warnings]).toEqual([]);
  });

  it("has no file and is unsaved, so the window shows it dirty", () => {
    const campaign = newStoryGraphCampaign("first", "First");
    expect(campaign).toMatchObject({ path: null, revision: 0, savedRevision: null, diskDigest: null, dirty: true, canUndo: false, canRedo: false });
    expect(windowTitle({ path: campaign.path, dirty: campaign.dirty, findings: null })).toBe("● New campaign — SubZeroDev Studio");
    const saved = markSaved(campaign, "/c/first.campaign.json", "digest");
    expect(saved).toMatchObject({ path: "/c/first.campaign.json", savedRevision: 0, diskDigest: "digest", dirty: false });
  });

  it("takes edits and undo like an opened campaign", () => {
    const campaign = newStoryGraphCampaign("first", "First");
    const edited = applied(campaign, addEnding(campaign.document, newEndingId(campaign.document)));
    expect(edited.revision).toBe(1);
    expect(edited.canUndo).toBe(true);
  });
});

describe("adding an ending", () => {
  it("adds an ending scene whose ending id is its node id, with its text key and string in the same edit", () => {
    const campaign = newStoryGraphCampaign("first", "First");
    const id = newEndingId(campaign.document);
    expect(id).toBe("ending");
    const added = applied(campaign, addEnding(campaign.document, id));
    const nodes = (added.document.campaign.content as { nodes: Record<string, unknown> }).nodes;
    expect(nodes[id]).toEqual({ id, kind: "ending", textKey: "first.ending.text", endingId: id });
    expect(added.document.strings["first.ending.text"]).toBe("");
    expect(newEndingId(added.document)).toBe("ending-2");
  });

  it("skips an id another ending already uses as its ending id, so no two endings share one", () => {
    const campaign = newStoryGraphCampaign("first", "First");
    const nodes = (campaign.document.campaign.content as unknown as { nodes: Record<string, Record<string, unknown>> }).nodes;
    const document = structuredClone(campaign.document);
    const copied = (document.campaign.content as unknown as { nodes: Record<string, Record<string, unknown>> }).nodes;
    copied["finale"] = { ...nodes["end"], id: "finale", endingId: "ending" };
    expect(newEndingId(document)).toBe("ending-2");
  });

  it("is an unreachable ending until a choice goes to it, which the reachability stage reports as an error", () => {
    const campaign = newStoryGraphCampaign("first", "First");
    const added = applied(campaign, addEnding(campaign.document, "ending"));
    const errors = checkDocument(schema, 1, added.document).findings.filter((finding) => finding.severity === "error");
    expect(errors.map((finding) => [finding.stage, finding.location?.nodeId])).toEqual([["reachability", "ending"]]);
  });
});

describe("S8.2: Save As", () => {
  const document = newStoryGraphCampaign("first", "First").document;

  it("a cancelled dialog writes nothing and leaves the window without a file", async () => {
    const calls: string[] = [];
    const files = new WindowFiles(async (path) => {
      calls.push(path);
      return { ok: true, value: { digest: "never" } };
    });
    expect(await files.saveAs(1, null, document, 0)).toEqual({ ok: true, value: null });
    expect(calls).toEqual([]);
    expect(files.pathOf(1)).toBeNull();
  });

  it("writes the chosen file whatever it held, and the window then has that file open", async () => {
    const folder = writeFiles({ "first.campaign.json": "not a campaign" });
    const path = join(folder, "first.campaign.json");
    const files = new WindowFiles(saveCampaignFile);
    const saved = await files.saveAs(1, path, document, 3);
    expect(saved.ok).toBe(true);
    if (!saved.ok || saved.value === null) return;
    expect(saved.value).toMatchObject({ path, revision: 3 });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(document);
    expect(files.pathOf(1)).toBe(path);
    // A plain save afterwards goes to the same file, and finds it as Save As left it.
    expect((await files.save(1, document, 4, false)).ok).toBe(true);
  });

  it("moves the window to the new file, so a later save does not touch the one it had open", async () => {
    const folder = writeFiles({});
    const written: string[] = [];
    const save: SaveFile = async (path) => {
      written.push(path);
      return { ok: true, value: { digest: `digest of ${path}` } };
    };
    const files = new WindowFiles(save);
    files.opened(1, join(folder, "old.json"), "old digest");
    await files.saveAs(1, join(folder, "new.json"), document, 1);
    await files.save(1, document, 2, false);
    expect(written).toEqual([join(folder, "new.json"), join(folder, "new.json")]);
  });

  it("a failed Save As keeps the file the window had", async () => {
    const files = new WindowFiles(async (path) => ({ ok: false, error: { kind: "access-denied", path } }));
    files.opened(1, "/c/old.json", "old digest");
    const saved = await files.saveAs(1, "/locked/new.json", document, 1);
    expect(saved).toEqual({ ok: false, error: { kind: "file", error: { kind: "access-denied", path: "/locked/new.json" } } });
    expect(files.pathOf(1)).toBe("/c/old.json");
  });

  it("waits for a save in flight from the same window", async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const files = new WindowFiles(async (path) => {
      order.push(`start ${path}`);
      if (path === "/c/old.json") await new Promise<void>((resolve) => (release = resolve));
      order.push(`end ${path}`);
      return { ok: true, value: { digest: path } };
    });
    files.opened(1, "/c/old.json", "old digest");
    const first = files.save(1, document, 1, false);
    const second = files.saveAs(1, "/c/new.json", document as PortableCampaign, 2);
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["start /c/old.json", "end /c/old.json", "start /c/new.json", "end /c/new.json"]);
  });
});

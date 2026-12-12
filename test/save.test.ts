import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { digestPortableCampaign } from "@the-running-dev/game-engine";
import { openCampaignFile } from "../src/files/open.ts";
import { readDigest, saveCampaignFile, serializeCampaign, type SaveFileSystem } from "../src/files/save.ts";
import { WindowFiles } from "../src/shell/saves.ts";
import type { PortableCampaign } from "../src/shared/contract.ts";
import { HOLLOW_MOON_PATH, readHollowMoon, writeFiles } from "./support.ts";

const hollowMoonText = () => readFileSync(HOLLOW_MOON_PATH, "utf8");

describe("saveCampaignFile", () => {
  it("S3.1: Hollow Moon opened and saved with no edit has the digest it had", async () => {
    const folder = writeFiles({ "hollow-moon.campaign.json": hollowMoonText() });
    const path = join(folder, "hollow-moon.campaign.json");
    const opened = await openCampaignFile(path);
    if (!opened.ok || opened.value.digest === null) throw new Error("Hollow Moon did not open");
    const saved = await saveCampaignFile(path, opened.value.document as PortableCampaign, opened.value.digest);
    expect(saved).toEqual({ ok: true, value: { digest: opened.value.digest } });
    expect(digestPortableCampaign(JSON.parse(readFileSync(path, "utf8")))).toBe(opened.value.digest);
    expect(await readDigest(path)).toEqual({ ok: true, value: opened.value.digest });
  });

  it("S3.5: writes two-space JSON with a closing newline, in the order the keys were read", async () => {
    const folder = writeFiles({});
    const path = join(folder, "out.campaign.json");
    const document = readHollowMoon() as unknown as PortableCampaign;
    expect((await saveCampaignFile(path, document, null)).ok).toBe(true);
    const text = readFileSync(path, "utf8");
    expect(text).toBe(`${JSON.stringify(document, null, 2)}\n`);
    expect(text.split("\n")[1]).toBe('  "formatVersion": 2,');
    expect(text.endsWith("}\n")).toBe(true);
    expect(Object.keys(JSON.parse(text))).toEqual(["formatVersion", "catalog", "campaign", "strings"]);
  });

  it("S3.5: when the rename fails, the target keeps its bytes and no temporary file is left", async () => {
    const folder = writeFiles({ "target.campaign.json": "old bytes" });
    const path = join(folder, "target.campaign.json");
    const real = await import("node:fs/promises");
    const failingRename: SaveFileSystem = {
      writeFile: (file, text) => real.writeFile(file, text, { encoding: "utf8", flag: "wx" }),
      rename: () => Promise.reject(Object.assign(new Error("EACCES: refused"), { code: "EACCES" })),
      rm: (file) => real.rm(file, { force: true }),
    };
    const saved = await saveCampaignFile(path, readHollowMoon() as unknown as PortableCampaign, null, failingRename);
    expect(saved).toEqual({ ok: false, error: { kind: "access-denied", path } });
    expect(readFileSync(path, "utf8")).toBe("old bytes");
    expect(readdirSync(folder)).toEqual(["target.campaign.json"]);
  });

  it("S3.5: a rename the OS refuses for real (the target is a folder) leaves no temporary file", async () => {
    const folder = writeFiles({});
    const path = join(folder, "taken.campaign.json");
    mkdirSync(join(path, "inside"), { recursive: true });
    const saved = await saveCampaignFile(path, readHollowMoon() as unknown as PortableCampaign, null);
    expect(saved.ok).toBe(false);
    expect(readdirSync(folder)).toEqual(["taken.campaign.json"]);
    expect(readdirSync(path)).toEqual(["inside"]);
  });

  it("refuses to save over a file that changed on disk unless told to overwrite", async () => {
    const folder = writeFiles({ "c.campaign.json": hollowMoonText() });
    const path = join(folder, "c.campaign.json");
    const document = readHollowMoon() as unknown as PortableCampaign;
    const disk = digestPortableCampaign(document);
    expect(await saveCampaignFile(path, document, "sha-256:stale")).toEqual({ ok: false, error: { kind: "changed-on-disk", path, diskDigest: disk } });
    expect((await saveCampaignFile(path, document, null)).ok).toBe(true);
  });

  it("S3.8: a campaign the engine rejects is still saved", async () => {
    const document = readHollowMoon() as unknown as PortableCampaign;
    const broken = { ...document, campaign: { ...document.campaign, content: { ...(document.campaign.content as object), startNodeId: "no-such-node" } } } as PortableCampaign;
    const folder = writeFiles({});
    const path = join(folder, "broken.campaign.json");
    expect((await saveCampaignFile(path, broken, null)).ok).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8")).campaign.content.startNodeId).toBe("no-such-node");
  });
});

describe("WindowFiles", () => {
  it("saves one window's file one save at a time, each against the digest the last one wrote", async () => {
    const calls: { expected: string | null; started: number }[] = [];
    let release: () => void = () => undefined;
    let count = 0;
    const files = new WindowFiles(async (_path, _document, expected) => {
      calls.push({ expected, started: ++count });
      if (count === 1) await new Promise<void>((resolve) => (release = resolve));
      return { ok: true, value: { digest: `digest-${count}` } };
    });
    files.opened(7, "a.campaign.json", "digest-0");
    const document = readHollowMoon() as unknown as PortableCampaign;
    const first = files.save(7, document, 1, false);
    const second = files.save(7, document, 2, false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls).toHaveLength(1);
    release();
    expect(await first).toEqual({ ok: true, value: { path: "a.campaign.json", digest: "digest-1", revision: 1 } });
    expect(await second).toEqual({ ok: true, value: { path: "a.campaign.json", digest: "digest-2", revision: 2 } });
    expect(calls.map((call) => call.expected)).toEqual(["digest-0", "digest-1"]);
    expect((await files.save(7, document, 3, true)).ok).toBe(true);
    expect(calls[2]?.expected).toBeNull();
  });

  it("refuses a save from a window with no file open", async () => {
    const files = new WindowFiles(() => Promise.reject(new Error("not called")));
    expect(await files.save(1, readHollowMoon() as unknown as PortableCampaign, 0, false)).toEqual({
      ok: false,
      error: { kind: "file", error: { kind: "not-found", path: "" } },
    });
  });

  it("serializeCampaign ends in exactly one newline", () => {
    expect(serializeCampaign({ formatVersion: 2 } as unknown as PortableCampaign)).toBe('{\n  "formatVersion": 2\n}\n');
  });
});

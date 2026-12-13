import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { KeyboardEvent, MenuItem, MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";
import { normalPath, samePath } from "../src/files/paths.ts";
import { asSettings, DEFAULT_SETTINGS, RECENT_LIMIT, settingsFiles, withoutRecent, withRecent } from "../src/files/settings.ts";
import { watchCampaignFile } from "../src/files/watch.ts";
import { pathFromArgs } from "../src/shell/launch.ts";
import { menuTemplate } from "../src/shell/menu.ts";
import { OutsideChanges } from "../src/shell/outside.ts";
import { RecentFiles } from "../src/shell/recent.ts";
import type { FileError, Result, Settings } from "../src/shared/contract.ts";
import { writeFiles } from "./support.ts";

describe("paths", () => {
  it("one file is one path, whatever its case, except on Linux", () => {
    expect(samePath("C:/Campaigns/Tale.json", "c:/campaigns/tale.JSON", "win32")).toBe(true);
    expect(samePath("/campaigns/Tale.json", "/campaigns/tale.json", "linux")).toBe(false);
    expect(samePath("/campaigns/tale.json", "/campaigns/./tale.json", "linux")).toBe(true);
    expect(samePath(null, "/campaigns/tale.json", "linux")).toBe(false);
    expect(normalPath("/a/B.json", "darwin")).toBe(normalPath("/a/b.json", "darwin"));
  });
});

describe("settings", () => {
  it("a missing or unreadable file gives the defaults", async () => {
    const folder = writeFiles({ "bad.json": "{ not json", "wrong.json": JSON.stringify({ studioSettings: 2, recentFiles: [] }) });
    for (const name of ["missing.json", "bad.json", "wrong.json"]) {
      expect(await settingsFiles(join(folder, name)).readSettings()).toEqual(DEFAULT_SETTINGS);
    }
  });

  it("reads back what it wrote, through a temporary file", async () => {
    const folder = writeFiles({});
    const path = join(folder, "nested", "settings.json");
    const settings: Settings = { studioSettings: 1, recentFiles: ["/a.json", "/b.json"], windowBounds: { x: 1, y: 2, width: 800, height: 600 } };
    const files = settingsFiles(path);
    expect(await files.writeSettings(settings)).toEqual({ ok: true, value: undefined });
    expect(await files.readSettings()).toEqual(settings);
  });

  it("a failed write is an error and leaves no temporary file", async () => {
    const folder = writeFiles({});
    const removed: string[] = [];
    const files = settingsFiles(join(folder, "settings.json"), {
      fileSystem: {
        writeFile: async () => {},
        rename: async () => {
          throw Object.assign(new Error("full"), { code: "ENOSPC" });
        },
        rm: async (path) => void removed.push(path),
      },
    });
    const written = await files.writeSettings(DEFAULT_SETTINGS);
    expect(written).toEqual({ ok: false, error: { kind: "no-space", path: join(folder, "settings.json") } });
    expect(removed).toHaveLength(1);
  });

  it("accepts version 1 settings and rejects anything else", () => {
    const accepted = [
      { studioSettings: 1, recentFiles: [] },
      { studioSettings: 1, recentFiles: ["/a.json"], windowBounds: { x: 0, y: 0, width: 10, height: 10 } },
    ];
    const rejected = [
      null,
      [],
      "settings",
      { recentFiles: [] },
      { studioSettings: 2, recentFiles: [] },
      { studioSettings: 1 },
      { studioSettings: 1, recentFiles: "/a.json" },
      { studioSettings: 1, recentFiles: [1] },
      { studioSettings: 1, recentFiles: [], windowBounds: { x: 0, y: 0, width: "10", height: 10 } },
      { studioSettings: 1, recentFiles: [], windowBounds: null },
    ];
    for (const value of accepted) expect(asSettings(value)).toEqual(value);
    for (const value of rejected) expect(asSettings(value)).toBeNull();
    expect(accepted).toHaveLength(2);
    expect(rejected).toHaveLength(10);
  });

  it("keeps the 10 most recent paths, most recent first, once each", () => {
    let settings: Settings = DEFAULT_SETTINGS;
    for (let i = 0; i < 11; i++) settings = withRecent(settings, `C:/campaigns/${i}.json`, "win32");
    expect(settings.recentFiles).toHaveLength(RECENT_LIMIT);
    expect(settings.recentFiles[0]).toBe("C:/campaigns/10.json");
    expect(settings.recentFiles).not.toContain("C:/campaigns/0.json");
    settings = withRecent(settings, "c:/CAMPAIGNS/5.json", "win32");
    expect(settings.recentFiles[0]).toBe("c:/CAMPAIGNS/5.json");
    expect(settings.recentFiles.filter((path) => samePath(path, "C:/campaigns/5.json", "win32"))).toHaveLength(1);
    expect(withoutRecent(settings, "C:/Campaigns/5.JSON", "win32").recentFiles).toHaveLength(RECENT_LIMIT - 1);
  });

  it("a recent-files change keeps the rest of the settings", async () => {
    const folder = writeFiles({});
    const files = settingsFiles(join(folder, "settings.json"));
    await files.writeSettings({ studioSettings: 1, recentFiles: [], windowBounds: { x: 1, y: 2, width: 3, height: 4 } });
    const seen: (readonly string[])[] = [];
    const recent = new RecentFiles(files, (paths) => seen.push(paths), "linux");
    await recent.load();
    await Promise.all([recent.add("/one.json"), recent.add("/two.json"), recent.remove("/one.json")]);
    expect(await files.readSettings()).toEqual({ studioSettings: 1, recentFiles: ["/two.json"], windowBounds: { x: 1, y: 2, width: 3, height: 4 } });
    expect(seen.at(-1)).toEqual(["/two.json"]);
    expect(recent.paths).toEqual(["/two.json"]);
  });

  it("a recent-files change leaves a settings file it cannot read as it is", async () => {
    const text = JSON.stringify({ studioSettings: 1, recentFiles: ["/a.json", "/b.json"], windowBounds: { x: "hand-edited" } });
    const folder = writeFiles({ "settings.json": text });
    const files = settingsFiles(join(folder, "settings.json"));
    expect(await files.readStoredSettings()).toBe("unreadable");
    expect(await settingsFiles(join(folder, "missing.json")).readStoredSettings()).toBeNull();
    const recent = new RecentFiles(files, () => undefined, "linux");
    await recent.load();
    await recent.add("/c.json");
    expect(readFileSync(join(folder, "settings.json"), "utf8")).toBe(text);
    expect(recent.paths).toEqual(["/c.json"]);
  });
});

describe("watchCampaignFile", () => {
  it("calls back once when the file is replaced, never for its neighbours, and not after dispose", async () => {
    const folder = writeFiles({ "tale.json": "{}" });
    const onChange = vi.fn();
    const watcher = watchCampaignFile(join(folder, "tale.json"), onChange, { delay: 50 });
    try {
      writeFileSync(join(folder, "other.json"), "{}");
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(onChange).not.toHaveBeenCalled();
      writeFileSync(join(folder, ".tale.json.tmp"), '{"changed":true}');
      renameSync(join(folder, ".tale.json.tmp"), join(folder, "tale.json"));
      await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1), { timeout: 3000 });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(onChange).toHaveBeenCalledTimes(1);
    } finally {
      watcher.dispose();
    }
    writeFileSync(join(folder, "tale.json"), '{"again":true}');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(readFileSync(join(folder, "tale.json"), "utf8")).toBe('{"again":true}');
  });
});

describe("OutsideChanges", () => {
  function setup(held: { digest: string | null }, disk: { result: Result<string, FileError> }) {
    const watched: { path: string; onChange: () => void; disposed: boolean }[] = [];
    let settling: Promise<void> = Promise.resolve();
    const notified: number[] = [];
    const outside = new OutsideChanges({
      watch: (path, onChange) => {
        const entry = { path, onChange, disposed: false };
        watched.push(entry);
        return { dispose: () => void (entry.disposed = true) };
      },
      readDigest: async () => disk.result,
      files: { digestOf: () => held.digest, settled: () => settling },
      notify: (windowId) => notified.push(windowId),
    });
    return { outside, watched, notified, settle: (promise: Promise<void>) => (settling = promise) };
  }

  it("tells the window once per change on disk, and never about its own save", async () => {
    const held = { digest: "a" as string | null };
    const disk = { result: { ok: true, value: "a" } as Result<string, FileError> };
    const { outside, watched, notified, settle } = setup(held, disk);
    outside.follow(7, "/tale.json");
    expect(watched.map((entry) => entry.path)).toEqual(["/tale.json"]);

    // Its own save: the digest on disk changes while the save runs, and the window holds it once it returns.
    let finish = () => {};
    settle(new Promise<void>((resolve) => (finish = resolve)));
    disk.result = { ok: true, value: "b" };
    const during = outside.check(7);
    held.digest = "b";
    finish();
    await during;
    expect(notified).toEqual([]);

    disk.result = { ok: true, value: "c" };
    await outside.check(7);
    await outside.check(7);
    expect(notified).toEqual([7]);

    // A file half written, or gone, is not yet a change: the write that finishes it is.
    disk.result = { ok: false, error: { kind: "not-json", path: "/tale.json", line: 1, column: 1, message: "bad" } };
    await outside.check(7);
    disk.result = { ok: false, error: { kind: "not-found", path: "/tale.json" } };
    await outside.check(7);
    expect(notified).toEqual([7]);
    disk.result = { ok: true, value: "d" };
    await outside.check(7);
    expect(notified).toEqual([7, 7]);
    // Back to what the window holds, then changed again: that is a new change.
    disk.result = { ok: true, value: "b" };
    await outside.check(7);
    disk.result = { ok: true, value: "d" };
    await outside.check(7);
    expect(notified).toEqual([7, 7, 7]);
  });

  it("follows the window's file and stops when it closes", async () => {
    const { outside, watched, notified } = setup({ digest: "a" }, { result: { ok: true, value: "z" } });
    outside.follow(1, "/one.json");
    outside.follow(1, "/one.json");
    outside.follow(1, "/two.json");
    expect(watched.map((entry) => [entry.path, entry.disposed])).toEqual([
      ["/one.json", true],
      ["/two.json", false],
    ]);
    outside.closed(1);
    expect(watched[1]?.disposed).toBe(true);
    await outside.check(1);
    expect(notified).toEqual([]);
  });
});

describe("pathFromArgs", () => {
  it("is the last campaign file named, resolved against the launch's folder", () => {
    expect(pathFromArgs(["studio.exe", "tale.json"], "/work")).toBe(resolve("/work", "tale.json"));
    expect(pathFromArgs(["electron", "/app", "--user-data-dir=/u", "/c/Tale.JSON", "--flag"], "/work")).toBe(resolve("/c/Tale.JSON"));
    expect(pathFromArgs(["electron", "/app", "--user-data-dir=/u"], "/work")).toBeNull();
    expect(pathFromArgs(["electron", "--data=/x.json"], "/work")).toBeNull();
  });
});

describe("Open Recent", () => {
  it("lists the recent files under File, most recent first, and opens the one chosen", () => {
    const opened: string[] = [];
    const template = menuTemplate(() => {}, "win32", { paths: ["C:/one.json", "C:/R&D/two.json"], open: (path) => opened.push(path) });
    const file = template.find((item) => item.label === "&File")?.submenu as MenuItemConstructorOptions[];
    const recent = file.find((item) => item.label === "Open &Recent");
    const items = recent?.submenu as MenuItemConstructorOptions[];
    expect(items.map((item) => [item.id, item.label])).toEqual([
      ["recent-0", "C:/one.json"],
      ["recent-1", "C:/R&&D/two.json"],
    ]);
    items[1]?.click?.({} as MenuItem, undefined, {} as KeyboardEvent);
    expect(opened).toEqual(["C:/R&D/two.json"]);

    const empty = menuTemplate(() => {}, "win32", { paths: [], open: () => {} });
    const none = (empty.find((item) => item.label === "&File")?.submenu as MenuItemConstructorOptions[]).find((item) => item.label === "Open &Recent");
    expect(none?.submenu).toEqual([{ label: "No Recent Files", enabled: false }]);
  });
});

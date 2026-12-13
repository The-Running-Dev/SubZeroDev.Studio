import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { recoveryFiles, recoveryKey } from "../src/files/recovery.ts";
import { discardPrompt, unsavedName } from "../src/shell/close.ts";
import { WindowRecovery } from "../src/shell/recovery.ts";
import type { PortableCampaign } from "../src/shared/contract.ts";
import { createRecoveryScheduler, RECOVERY_INTERVAL_MILLISECONDS, recoveryName } from "../src/ui/recovery.ts";
import { newStoryGraphCampaign } from "../src/document/index.ts";
import { writeFiles } from "./support.ts";

const story = (title = "Tale"): PortableCampaign => newStoryGraphCampaign("tale", title).document;
const at = (iso: string) => () => new Date(iso);

describe("recovery files", () => {
  it("writes recovery/<key>.json with the contract's fields, lists it, and deletes it", async () => {
    const folder = join(writeFiles({}), "recovery");
    const files = recoveryFiles(folder, { now: at("2026-12-13T10:00:00.000Z") });
    expect(await files.writeRecovery("abc", "/games/tale.campaign.json", story())).toEqual({ ok: true, value: undefined });

    const text = readFileSync(join(folder, "abc.json"), "utf8");
    expect(JSON.parse(text)).toEqual({ studioRecovery: 1, key: "abc", campaignPath: "/games/tale.campaign.json", writtenAt: "2026-12-13T10:00:00.000Z", document: story() });
    // The temporary file is renamed away.
    expect(readdirSync(folder)).toEqual(["abc.json"]);
    expect(await files.listRecovery()).toEqual([
      { studioRecovery: 1, key: "abc", campaignPath: "/games/tale.campaign.json", writtenAt: "2026-12-13T10:00:00.000Z", document: story() },
    ]);

    await files.deleteRecovery("abc");
    expect(readdirSync(folder)).toEqual([]);
    expect(await files.listRecovery()).toEqual([]);
    // Deleting what is not there is not an error.
    await files.deleteRecovery("abc");
  });

  it("lists nothing when the folder does not exist, and skips files that are not recovery copies", async () => {
    const parent = writeFiles({});
    expect(await recoveryFiles(join(parent, "recovery")).listRecovery()).toEqual([]);

    const folder = join(parent, "recovery");
    mkdirSync(folder);
    const entry = { studioRecovery: 1, key: "good", campaignPath: null, writtenAt: "2026-12-13T10:00:00.000Z", document: story() };
    writeFileSync(join(folder, "good.json"), JSON.stringify(entry));
    writeFileSync(join(folder, "broken.json"), "{");
    writeFileSync(join(folder, "version.json"), JSON.stringify({ ...entry, key: "version", studioRecovery: 2 }));
    writeFileSync(join(folder, "renamed.json"), JSON.stringify({ ...entry, key: "other" }));
    writeFileSync(join(folder, "nodate.json"), JSON.stringify({ ...entry, key: "nodate", writtenAt: "yesterday" }));
    writeFileSync(join(folder, "nopath.json"), JSON.stringify({ ...entry, key: "nopath", campaignPath: 7 }));
    writeFileSync(join(folder, "nodocument.json"), JSON.stringify({ ...entry, key: "nodocument", document: "text" }));
    writeFileSync(join(folder, ".good.json.0a1b.tmp"), JSON.stringify(entry));
    expect((await recoveryFiles(folder).listRecovery()).map((listed) => listed.key)).toEqual(["good"]);
  });

  it("S9.4: a write that fails is a FileError, not a throw", async () => {
    const parent = writeFiles({ recovery: "a file where the folder should be" });
    const written = await recoveryFiles(join(parent, "recovery")).writeRecovery("abc", null, story());
    expect(written.ok).toBe(false);

    const folder = join(writeFiles({}), "recovery");
    const full = await recoveryFiles(folder, {
      fileSystem: {
        writeFile: () => Promise.reject(Object.assign(new Error("full"), { code: "ENOSPC" })),
        rename: () => Promise.resolve(),
        rm: () => Promise.resolve(),
      },
    }).writeRecovery("abc", null, story());
    expect(full).toEqual({ ok: false, error: { kind: "no-space", path: join(folder, "abc.json") } });
  });

  it("refuses a document that could never be listed again", async () => {
    const folder = join(writeFiles({}), "recovery");
    const files = recoveryFiles(folder);
    const refused = [[], null, {}, { campaign: [] }, "story"];
    for (const document of refused) {
      expect(await files.writeRecovery("abc", null, document as unknown as PortableCampaign)).toEqual({
        ok: false,
        error: { kind: "io", path: join(folder, "abc.json"), code: "UNSUPPORTED_RECOVERY" },
      });
    }
    expect(existsSync(folder)).toBe(false);
    expect(await files.writeRecovery("abc", null, story())).toEqual({ ok: true, value: undefined });
  });

  it("refuses a key that is not a plain name", async () => {
    const parent = writeFiles({});
    const files = recoveryFiles(join(parent, "recovery"));
    const written = await files.writeRecovery("../escape", null, story());
    expect(written.ok).toBe(false);
    expect(existsSync(join(parent, "escape.json"))).toBe(false);
  });

  it("writes and deletes one key in the order they were asked for", async () => {
    const folder = join(writeFiles({}), "recovery");
    const files = recoveryFiles(folder);
    const write = files.writeRecovery("abc", null, story());
    const remove = files.deleteRecovery("abc");
    await Promise.all([write, remove]);
    expect(existsSync(join(folder, "abc.json"))).toBe(false);
  });

  it("keys a path by a hash: the same path the same key, another path another", () => {
    const key = recoveryKey(join("games", "tale.campaign.json"));
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(recoveryKey(join("games", "tale.campaign.json"))).toBe(key);
    expect(recoveryKey(join("games", "other.campaign.json"))).not.toBe(key);
  });
});

describe("WindowRecovery", () => {
  const setUp = (now = "2026-12-13T10:00:00.000Z") => {
    const parent = writeFiles({ "tale.campaign.json": "{}" });
    const folder = join(parent, "recovery");
    let clock = now;
    const files = recoveryFiles(folder, { now: () => new Date(clock) });
    let unsaved = 0;
    const recovery = new WindowRecovery(files, () => `unsaved-${++unsaved}`);
    return { parent, folder, files, recovery, campaignPath: join(parent, "tale.campaign.json"), setClock: (iso: string) => (clock = iso) };
  };

  it("writes a window's copy under its path's key, or one key per window for an unsaved campaign", async () => {
    const { folder, recovery, campaignPath } = setUp();
    expect(await recovery.write(1, campaignPath, story())).toEqual({ ok: true, value: undefined });
    expect(await recovery.write(2, null, story())).toEqual({ ok: true, value: undefined });
    expect(await recovery.write(2, null, story("Again"))).toEqual({ ok: true, value: undefined });
    expect(readdirSync(folder).toSorted()).toEqual([`${recoveryKey(campaignPath)}.json`, "unsaved-1.json"]);
  });

  it("S9.4: a failed write is a file StudioError", async () => {
    const parent = writeFiles({ recovery: "not a folder" });
    const recovery = new WindowRecovery(recoveryFiles(join(parent, "recovery")), () => "unsaved");
    const written = await recovery.write(1, null, story());
    expect(written.ok).toBe(false);
    if (!written.ok) expect(written.error.kind).toBe("file");
  });

  it("S9.3: saving deletes every copy the window wrote", async () => {
    const { folder, recovery, campaignPath } = setUp();
    await recovery.write(1, null, story());
    await recovery.write(1, campaignPath, story());
    await recovery.write(2, null, story());
    await recovery.saved(1);
    expect(readdirSync(folder)).toEqual(["unsaved-2.json"]);
  });

  it("S9.3: closing deletes every copy the window wrote", async () => {
    const { folder, recovery, campaignPath } = setUp();
    await recovery.write(1, campaignPath, story());
    await recovery.closed(1);
    expect(readdirSync(folder)).toEqual([]);
  });

  it("S9.2: offers a copy newer than its file, and an unsaved one, newest first", async () => {
    const { recovery, campaignPath, setClock } = setUp();
    utimesSync(campaignPath, new Date("2026-12-13T09:00:00.000Z"), new Date("2026-12-13T09:00:00.000Z"));
    setClock("2026-12-13T10:00:00.000Z");
    await recovery.write(1, campaignPath, story("From the file"));
    setClock("2026-12-13T11:00:00.000Z");
    await recovery.write(2, null, story("Unsaved"));

    // A new start: no window owns them.
    const restarted = setUpAgain(recovery);
    const first = await restarted.next(7);
    expect(first.ok && first.value?.campaignPath).toBe(null);
    if (!first.ok || first.value === null) throw new Error("no offer");
    const second = await restarted.next(7, { key: first.value.key, restore: false });
    expect(second.ok && second.value?.campaignPath).toBe(campaignPath);
    if (!second.ok || second.value === null) throw new Error("no offer");
    expect(second.value.document.catalog.title).toBe("From the file");
    // Discarding deleted the first; restoring hands the second to the window and offers nothing more.
    expect(await restarted.next(7, { key: second.value.key, restore: true })).toEqual({ ok: true, value: null });
    expect(await restarted.next(8)).toEqual({ ok: true, value: null });
  });

  it("S9.3: a copy older than its campaign file is not offered", async () => {
    const { folder, recovery, campaignPath } = setUp("2026-12-13T10:00:00.000Z");
    await recovery.write(1, campaignPath, story());
    utimesSync(campaignPath, new Date("2026-12-13T10:00:01.000Z"), new Date("2026-12-13T10:00:01.000Z"));
    expect(await setUpAgain(recovery).next(7)).toEqual({ ok: true, value: null });
    // Nothing will ever offer it, so it goes.
    expect(readdirSync(folder)).toEqual([]);
  });

  it("offers a copy whose campaign file is gone", async () => {
    const { parent, recovery } = setUp();
    const gone = join(parent, "gone.campaign.json");
    await recovery.write(1, gone, story());
    const offered = await setUpAgain(recovery).next(7);
    expect(offered.ok && offered.value?.campaignPath).toBe(gone);
  });

  it("does not offer a copy another open window is writing", async () => {
    const { recovery } = setUp();
    await recovery.write(1, null, story());
    expect(await recovery.next(2)).toEqual({ ok: true, value: null });
  });

  it("a restored unsaved copy goes on being written under its own key, and is deleted on save", async () => {
    const { folder, recovery } = setUp();
    await recovery.write(1, null, story());
    const restarted = setUpAgain(recovery);
    const offered = await restarted.next(9);
    if (!offered.ok || offered.value === null) throw new Error("no offer");
    await restarted.next(9, { key: offered.value.key, restore: true });
    await restarted.write(9, null, story("Edited"));
    expect(readdirSync(folder)).toEqual(["unsaved-1.json"]);
    expect((JSON.parse(readFileSync(join(folder, "unsaved-1.json"), "utf8")) as { document: PortableCampaign }).document.catalog.title).toBe("Edited");
    await restarted.saved(9);
    expect(readdirSync(folder)).toEqual([]);
  });

  it("a restored copy of a saved file keeps its key: the window's next new story writes a key of its own", async () => {
    // Written after the file, so the copy is not stale.
    const { folder, recovery, campaignPath } = setUp("2099-01-01T00:00:00.000Z");
    await recovery.write(1, campaignPath, story("Restored"));
    const restarted = setUpAgain(recovery);
    const offered = await restarted.next(9);
    if (!offered.ok || offered.value === null) throw new Error("no offer");
    expect(offered.value.key).toBe(recoveryKey(campaignPath));
    await restarted.next(9, { key: offered.value.key, restore: true });
    await restarted.write(9, null, story("A new story"));
    expect(readdirSync(folder).sort()).toEqual([`${recoveryKey(campaignPath)}.json`, "unsaved-1.json"].sort());
    const kept = JSON.parse(readFileSync(join(folder, `${recoveryKey(campaignPath)}.json`), "utf8")) as { document: PortableCampaign };
    expect(kept.document.catalog.title).toBe("Restored");
  });

  it("refuses an answer for a key it did not offer", async () => {
    const { folder, recovery, campaignPath } = setUp();
    await recovery.write(1, campaignPath, story());
    const answered = await recovery.next(2, { key: recoveryKey(campaignPath), restore: false });
    expect(answered).toEqual({ ok: true, value: null });
    expect(readdirSync(folder)).toEqual([`${recoveryKey(campaignPath)}.json`]);
  });

  /** The same files, as a fresh start of Studio sees them: no window has written anything yet. */
  function setUpAgain(previous: WindowRecovery): WindowRecovery {
    return previous.restarted();
  }
});

describe("S9.1: the recovery write schedule", () => {
  const scheduler = () => {
    vi.useFakeTimers();
    const write = vi.fn();
    const schedule = createRecoveryScheduler(write, { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: (handle) => clearTimeout(handle as number) }, () => Date.now());
    return { write, schedule };
  };

  it("writes within 30 s of the first unsaved edit, and at most once per 30 s", () => {
    const { write, schedule } = scheduler();
    try {
      schedule.edited();
      vi.advanceTimersByTime(RECOVERY_INTERVAL_MILLISECONDS);
      expect(write).toHaveBeenCalledTimes(1);

      // Edits every second for two minutes: one write per 30 s, never two inside one.
      const times: number[] = [];
      write.mockImplementation(() => times.push(Date.now()));
      for (let second = 0; second < 120; second++) {
        schedule.edited();
        vi.advanceTimersByTime(1_000);
      }
      vi.advanceTimersByTime(RECOVERY_INTERVAL_MILLISECONDS);
      expect(times.length).toBeGreaterThanOrEqual(4);
      for (let i = 1; i < times.length; i++) expect((times[i] as number) - (times[i - 1] as number)).toBeGreaterThanOrEqual(RECOVERY_INTERVAL_MILLISECONDS);
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes nothing without an edit, and a save cancels the write waiting", () => {
    const { write, schedule } = scheduler();
    try {
      vi.advanceTimersByTime(RECOVERY_INTERVAL_MILLISECONDS * 3);
      expect(write).not.toHaveBeenCalled();
      schedule.edited();
      schedule.saved();
      vi.advanceTimersByTime(RECOVERY_INTERVAL_MILLISECONDS * 3);
      expect(write).not.toHaveBeenCalled();
      // After the save, the next edit is written within 30 s again.
      schedule.edited();
      vi.advanceTimersByTime(RECOVERY_INTERVAL_MILLISECONDS);
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the offer to restore", () => {
  it("names the copy's file, or a new campaign", () => {
    expect(recoveryName(join("games", "tale.campaign.json"))).toBe("tale.campaign.json");
    expect(recoveryName("C:\\games\\tale.campaign.json")).toBe("tale.campaign.json");
    expect(recoveryName(null)).toBe("New campaign");
  });
});

describe("the close prompt", () => {
  it("names the file the window title names", () => {
    expect(unsavedName("● tale.campaign.json — SubZeroDev Studio")).toBe("tale.campaign.json");
    expect(unsavedName("● tale.campaign.json (does not pass) — SubZeroDev Studio")).toBe("tale.campaign.json");
    expect(unsavedName("● New campaign — SubZeroDev Studio")).toBe("New campaign");
    expect(unsavedName("SubZeroDev Studio")).toBe("the campaign");
  });

  it("asks Discard or Cancel, with Cancel the default", () => {
    const prompt = discardPrompt("tale.campaign.json");
    expect(prompt.message).toBe("Discard unsaved changes to tale.campaign.json?");
    expect(prompt.buttons).toEqual(["Discard", "Cancel"]);
    expect(prompt.defaultId).toBe(1);
    expect(prompt.cancelId).toBe(1);
  });
});

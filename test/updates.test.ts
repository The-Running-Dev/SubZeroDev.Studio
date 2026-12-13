// S13: the update check's choices, with a fake updater and host. The packaged builds themselves are
// checked by `scripts/smoke-update.ts` in the release workflow.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkForUpdates,
  isNewer,
  metadataVersion,
  RELEASES,
  releasePage,
  updateNotice,
  versionFile,
  type Updater,
  type UpdateHost,
} from "../src/shell/updates.ts";

interface Recorded {
  readonly lines: string[];
  readonly notices: [string, string][];
  readonly fetched: string[];
  readonly feeds: string[];
  updaterAsked: number;
  readonly updater: Updater & { listeners: Map<string, (info: { version: string }) => void> };
}

function fakeHost(
  overrides: Partial<UpdateHost> & { check?: () => Promise<{ downloadPromise?: Promise<unknown> | null } | null> } = {},
): { host: UpdateHost; seen: Recorded } {
  const listeners = new Map<string, (info: { version: string }) => void>();
  const seen: Recorded = {
    lines: [],
    notices: [],
    fetched: [],
    feeds: [],
    updaterAsked: 0,
    updater: {
      autoDownload: false,
      autoInstallOnAppQuit: false,
      disableDifferentialDownload: false,
      forceDevUpdateConfig: false,
      logger: null,
      listeners,
      setFeedURL: ({ url }) => void seen.feeds.push(url),
      on: (event, listener) => listeners.set(event, listener),
      checkForUpdates: overrides.check ?? (() => Promise.resolve(null)),
    },
  };
  const host: UpdateHost = {
    platform: "win32",
    version: "0.1.0",
    packaged: true,
    feed: undefined,
    updater: () => {
      seen.updaterAsked += 1;
      return seen.updater;
    },
    fetchText: (url) => {
      seen.fetched.push(url);
      return Promise.resolve("version: 0.2.0\nfiles: []\n");
    },
    notify: (version, page) => {
      seen.notices.push([version, page]);
      return Promise.resolve();
    },
    log: {
      info: (line) => void seen.lines.push(`info ${line}`),
      warn: (line) => void seen.lines.push(`warn ${line}`),
      error: (line) => void seen.lines.push(`error ${line}`),
    },
    ...overrides,
  };
  return { host, seen };
}

describe("versions", () => {
  it("orders semantic versions, pre-releases below their release", () => {
    expect(isNewer("0.1.1", "0.1.0")).toBe(true);
    expect(isNewer("0.2.0", "0.1.9")).toBe(true);
    expect(isNewer("1.0.0", "0.99.99")).toBe(true);
    expect(isNewer("0.10.0", "0.9.0")).toBe(true);
    expect(isNewer("0.1.0", "0.1.0")).toBe(false);
    expect(isNewer("0.1.0", "0.1.1")).toBe(false);
    expect(isNewer("0.2.0", "0.2.0-beta.1")).toBe(true);
    expect(isNewer("0.2.0-beta.1", "0.2.0")).toBe(false);
    expect(isNewer("0.2.0-beta.2", "0.2.0-beta.1")).toBe(true);
    expect(isNewer("0.2.0-beta.10", "0.2.0-beta.9")).toBe(true);
    expect(isNewer("0.2.0-beta", "0.2.0-alpha")).toBe(true);
    expect(isNewer("0.2.0-alpha.1", "0.2.0-alpha")).toBe(true);
    expect(isNewer("v0.2.0", "0.1.0")).toBe(true);
    expect(isNewer("0.2", "0.1.0")).toBe(false);
    expect(isNewer("latest", "0.1.0")).toBe(false);
  });

  it("reads the version update metadata names", () => {
    expect(metadataVersion("version: 0.2.0\nfiles:\n  - url: x.exe\n")).toBe("0.2.0");
    expect(metadataVersion("files: []\nversion: '0.3.0-beta.1'\n")).toBe("0.3.0-beta.1");
    expect(metadataVersion('version: "1.0.0"\r\n')).toBe("1.0.0");
    expect(metadataVersion("files:\n  - version: 9.9.9\n")).toBeNull();
    expect(metadataVersion("<html>Not Found</html>")).toBeNull();
  });

  it("links a version to its release, and reads the latest release's metadata", () => {
    expect(releasePage("0.2.0")).toBe("https://github.com/The-Running-Dev/SubZeroDev.Studio/releases/tag/v0.2.0");
    expect(versionFile(undefined)).toBe("https://github.com/The-Running-Dev/SubZeroDev.Studio/releases/latest/download/latest.yml");
    expect(versionFile("http://127.0.0.1:8080/feed/")).toBe("http://127.0.0.1:8080/feed/latest.yml");
  });

  it("names the releases electron-builder writes into the app", () => {
    const builder = readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8");
    const publish = /^publish:\n((?:[ \t]+.*\n)+)/m.exec(builder)?.[1] ?? "";
    expect(publish).toMatch(/^\s+provider: github$/m);
    expect(publish).toMatch(new RegExp(`^\\s+owner: ${RELEASES.owner}$`, "m"));
    expect(publish).toMatch(new RegExp(`^\\s+repo: ${RELEASES.repo.replace(".", "\\.")}$`, "m"));
  });

  it("gives the notice a way to the page and a way out", () => {
    const notice = updateNotice("0.2.0");
    expect(notice.message).toContain("0.2.0");
    expect(notice.buttons[notice.defaultId]).toBe("Open the release page");
    expect(notice.buttons[notice.cancelId]).toBe("Later");
  });
});

describe("S13.2: Windows and Linux download and install on quit", () => {
  for (const platform of ["win32", "linux"] as const) {
    it(`${platform}: downloads quietly, whole, and installs only when Studio quits`, async () => {
      const { host, seen } = fakeHost({ platform });
      await checkForUpdates(host);
      expect(seen.updaterAsked).toBe(1);
      expect(seen.updater.autoDownload).toBe(true);
      expect(seen.updater.autoInstallOnAppQuit).toBe(true);
      expect(seen.updater.disableDifferentialDownload).toBe(true);
      // The packaged app reads its own `app-update.yml`: no feed is set over it.
      expect(seen.feeds).toEqual([]);
      expect(seen.updater.forceDevUpdateConfig).toBe(false);
      expect(seen.fetched).toEqual([]);
      expect(seen.notices).toEqual([]);
      seen.updater.listeners.get("update-downloaded")?.({ version: "0.2.0" });
      expect(seen.lines).toContain("info Studio update: downloaded 0.2.0; it installs when Studio quits");
    });
  }

  it("reads a test feed when one is named, also in an unpackaged build", async () => {
    const packaged = fakeHost({ feed: "http://127.0.0.1:1/" });
    await checkForUpdates(packaged.host);
    expect(packaged.seen.feeds).toEqual(["http://127.0.0.1:1/"]);
    expect(packaged.seen.updater.forceDevUpdateConfig).toBe(false);
    const unpackaged = fakeHost({ feed: "http://127.0.0.1:1/", packaged: false });
    await checkForUpdates(unpackaged.host);
    expect(unpackaged.seen.feeds).toEqual(["http://127.0.0.1:1/"]);
    expect(unpackaged.seen.updater.forceDevUpdateConfig).toBe(true);
  });

  it("never checks from an unpackaged build without a feed", async () => {
    for (const platform of ["win32", "linux", "darwin"] as const) {
      const { host, seen } = fakeHost({ platform, packaged: false });
      await checkForUpdates(host);
      expect([seen.updaterAsked, seen.fetched.length, seen.lines.length]).toEqual([0, 0, 0]);
    }
  });
});

describe("S13.3: macOS shows where to download, and downloads nothing", () => {
  it("shows the release page of a higher version", async () => {
    const { host, seen } = fakeHost({ platform: "darwin" });
    await checkForUpdates(host);
    expect(seen.updaterAsked).toBe(0);
    expect(seen.fetched).toEqual(["https://github.com/The-Running-Dev/SubZeroDev.Studio/releases/latest/download/latest.yml"]);
    expect(seen.notices).toEqual([["0.2.0", "https://github.com/The-Running-Dev/SubZeroDev.Studio/releases/tag/v0.2.0"]]);
  });

  it("shows nothing for the same or a lower version", async () => {
    for (const version of ["0.2.0", "0.3.0"]) {
      const { host, seen } = fakeHost({ platform: "darwin", version });
      await checkForUpdates(host);
      expect(seen.notices).toEqual([]);
      expect(seen.lines.at(-1)).toBe(`info Studio update: ${version} is current; the latest release is 0.2.0`);
    }
  });

  it("reads a test feed's metadata when one is named", async () => {
    const { host, seen } = fakeHost({ platform: "darwin", packaged: false, feed: "http://127.0.0.1:1" });
    await checkForUpdates(host);
    expect(seen.fetched).toEqual(["http://127.0.0.1:1/latest.yml"]);
    expect(seen.notices).toHaveLength(1);
  });
});

describe("S13.4: a feed that cannot be reached is logged and shown to nobody", () => {
  it("macOS: a failed read", async () => {
    const { host, seen } = fakeHost({ platform: "darwin", fetchText: () => Promise.reject(new Error("net::ERR_CONNECTION_REFUSED")) });
    await expect(checkForUpdates(host)).resolves.toBeUndefined();
    expect(seen.notices).toEqual([]);
    expect(seen.lines.at(-1)).toBe("error Studio update: the check failed: net::ERR_CONNECTION_REFUSED");
  });

  it("macOS: metadata that names no version", async () => {
    const { host, seen } = fakeHost({ platform: "darwin", fetchText: () => Promise.resolve("<html>Not Found</html>") });
    await checkForUpdates(host);
    expect(seen.notices).toEqual([]);
    expect(seen.lines.at(-1)).toMatch(/^error Studio update: the check failed: .*names no version/);
  });

  it("Windows and Linux: a failed check", async () => {
    const { host, seen } = fakeHost({ check: () => Promise.reject(new Error("net::ERR_NAME_NOT_RESOLVED")) });
    await expect(checkForUpdates(host)).resolves.toBeUndefined();
    expect(seen.lines.at(-1)).toBe("error Studio update: the check failed: net::ERR_NAME_NOT_RESOLVED");
  });

  it("Windows and Linux: a failed download", async () => {
    let fail!: (error: Error) => void;
    const downloadPromise = new Promise<unknown>((_, reject) => (fail = reject));
    const { host, seen } = fakeHost({ check: () => Promise.resolve({ downloadPromise }) });
    await checkForUpdates(host);
    fail(new Error("sha512 checksum mismatch"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen.lines.at(-1)).toBe("error Studio update: the download failed: sha512 checksum mismatch");
  });

  it("a broken updater is logged, not thrown", async () => {
    const { host, seen } = fakeHost({
      updater: () => {
        throw new Error("no app-update.yml");
      },
    });
    await expect(checkForUpdates(host)).resolves.toBeUndefined();
    expect(seen.lines.at(-1)).toBe("error Studio update: the check failed: no app-update.yml");
  });
});

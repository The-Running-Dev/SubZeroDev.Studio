import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Finding, PortableCampaign } from "../src/shared/contract.ts";
import { CHECK_DELAY_MILLISECONDS, createCheckScheduler } from "../src/ui/checks.ts";
import { storyTextFields, textAt } from "../src/ui/fields.ts";
import { windowTitle } from "../src/ui/title.ts";
import { readHollowMoon } from "./support.ts";

/** The global timers, which vitest's fake timers replace while a test runs. */
const fakeTimers = {
  setTimeout: (run: () => void, milliseconds: number) => setTimeout(run, milliseconds),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

describe("checking while editing", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("S3.6: ten edits 50 ms apart start one check, for the last revision, 300 ms after it", () => {
    const started: number[] = [];
    const scheduler = createCheckScheduler((revision) => started.push(revision), fakeTimers);
    for (let revision = 1; revision <= 10; revision++) {
      scheduler.edited(revision);
      vi.advanceTimersByTime(50);
    }
    expect(started).toEqual([]);
    vi.advanceTimersByTime(CHECK_DELAY_MILLISECONDS - 50 - 1);
    expect(started).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(started).toEqual([10]);
    vi.advanceTimersByTime(10_000);
    expect(started).toEqual([10]);
  });

  it("S3.6: an answer for an older revision is not current", () => {
    const scheduler = createCheckScheduler(() => undefined, fakeTimers);
    scheduler.edited(4);
    vi.advanceTimersByTime(CHECK_DELAY_MILLISECONDS);
    scheduler.edited(5);
    expect(scheduler.isCurrent(4)).toBe(false);
    expect(scheduler.isCurrent(5)).toBe(true);
  });
});

describe("the window title", () => {
  const error: Finding = { stage: "engine", severity: "error", code: "INVALID_START_NODE", message: "", location: null };
  const warning: Finding = { ...error, severity: "warning" };

  it("S3.8: marks a campaign whose findings hold an error as not passing, saved or not", () => {
    expect(windowTitle({ path: "C:\\c\\broken.campaign.json", dirty: false, findings: [error] })).toBe("broken.campaign.json (does not pass) — SubZeroDev Studio");
    expect(windowTitle({ path: "/c/broken.campaign.json", dirty: true, findings: [error] })).toBe("● broken.campaign.json (does not pass) — SubZeroDev Studio");
  });

  it("does not mark warnings, or a revision not yet checked, as failing", () => {
    expect(windowTitle({ path: "/c/a.json", dirty: false, findings: [warning] })).toBe("a.json — SubZeroDev Studio");
    expect(windowTitle({ path: "/c/a.json", dirty: true, findings: null })).toBe("● a.json — SubZeroDev Studio");
    expect(windowTitle({ path: null, dirty: false, findings: null })).toBe("SubZeroDev Studio");
  });
});

describe("story text fields", () => {
  it("lists every node's text and every choice's label in Hollow Moon, with their current text", () => {
    const document = readHollowMoon() as unknown as PortableCampaign;
    const nodes = storyTextFields(document);
    expect(nodes).toHaveLength(85);
    expect(nodes.flatMap((node) => node.fields)).toHaveLength(85 + 442);
    const town = nodes.find((node) => node.nodeId === "town");
    expect(town?.fields[1]).toEqual({ at: "/campaign/content/nodes/town/choices/0/labelKey", label: "Choice travel-road", multiline: false });
    expect(textAt(document, "/campaign/content/nodes/town/textKey")).toBe(document.strings["hollow-moon.town.text"]);
    expect(textAt(document, "/campaign/content/nodes/missing/textKey")).toBe("");
  });
});

import { hostWaits, parseHostResults } from "../src/ui/balance.ts";
import { describe, expect, it } from "vitest";
import type { PortableCampaign } from "@the-running-dev/game-engine";
import { applyEdit, openCampaign, setText } from "../src/document/index.ts";
import type { Finding, PendingResult, PlaytestView } from "../src/shared/contract.ts";
import { countBySeverity, describeFileError, describeStudioError, predatesFormat2, storyNodeOf } from "../src/ui/findings.ts";
import { buildReport, canStartPlaytest, describePlaytestError, isStale, resolveKey } from "../src/ui/playtest.ts";
import { readHollowMoon } from "./support.ts";

const versionFinding = (found: string, pointer = "/formatVersion"): Finding => ({
  stage: "schema",
  severity: "error",
  code: "const",
  message: `${pointer} must be equal to constant (found ${found})`,
  location: { pointer },
});

describe("predatesFormat2", () => {
  it("is true only for a schema const failure on /formatVersion below 2", () => {
    expect(predatesFormat2([versionFinding("1")])).toBe(true);
    expect(predatesFormat2([versionFinding("0")])).toBe(true);
    expect(predatesFormat2([versionFinding("3")])).toBe(false);
    expect(predatesFormat2([versionFinding('"1"')])).toBe(false);
    expect(predatesFormat2([versionFinding("1", "/campaign/formatVersion")])).toBe(false);
    expect(predatesFormat2([{ ...versionFinding("1"), stage: "engine" }])).toBe(false);
    expect(predatesFormat2([])).toBe(false);
  });
});

describe("storyNodeOf", () => {
  const finding = (location: Finding["location"]): Finding => ({ stage: "engine", severity: "error", code: "x", message: "m", location });
  it("names the story node a finding's location is in, and nothing for any other location", () => {
    expect(storyNodeOf(finding({ pointer: "/campaign/content/nodes/start", graphId: "story", nodeId: "start" }))).toBe("start");
    expect(storyNodeOf(finding({ pointer: "/campaign/content/nodes/start", nodeId: "start" }))).toBeNull();
    expect(storyNodeOf(finding({ pointer: "/campaign/content/x", graphId: "other", nodeId: "start" }))).toBeNull();
    expect(storyNodeOf(finding({ pointer: "/campaign/id" }))).toBeNull();
    expect(storyNodeOf(finding(null))).toBeNull();
  });
});

describe("describeStudioError", () => {
  it("names a format-1 file, and any other refused file generically", () => {
    expect(describeStudioError({ kind: "not-a-campaign", findings: [versionFinding("1")] })).toContain("predates campaign format 2");
    expect(describeStudioError({ kind: "not-a-campaign", findings: [versionFinding("3")] })).toBe("This file is not a campaign Studio can open.");
  });

  it("gives a not-json error's line and column", () => {
    const text = describeFileError({ kind: "not-json", path: "a.json", line: 3, column: 8, message: "Unexpected token" });
    expect(text).toBe("a.json is not JSON: line 3, column 8: Unexpected token");
  });
});

describe("countBySeverity", () => {
  it("counts errors and warnings", () => {
    const warning: Finding = { ...versionFinding("1"), severity: "warning" };
    expect(countBySeverity([versionFinding("1"), warning, warning])).toEqual({ errors: 1, warnings: 2 });
  });
});

describe("the playtest pane's rules", () => {
  const document = readHollowMoon() as unknown as PortableCampaign;
  const opened = openCampaign("hollow-moon.json", document, "digest");
  const error: Finding = { stage: "engine", severity: "error", code: "BROKEN", message: "broken", location: null };
  const warning: Finding = { ...error, severity: "warning" };

  it("S4.3: starts only a checked revision with no error finding", () => {
    expect(canStartPlaytest(opened, [warning])).toBe(true);
    expect(canStartPlaytest(opened, [])).toBe(true);
    expect(canStartPlaytest(opened, [warning, error])).toBe(false);
    expect(canStartPlaytest(opened, null)).toBe(false);
    expect(canStartPlaytest(null, [])).toBe(false);
  });

  it("S4.4: a playtest of an earlier revision is stale", () => {
    const view = { revision: opened.revision } as PlaytestView;
    expect(isStale(view, opened)).toBe(false);
    const edited = applyEdit(opened, setText(opened.document, "/campaign/content/nodes/town/textKey", "Edited."));
    if (!edited.ok) throw new Error("the edit did not apply");
    expect(isStale(view, edited.value)).toBe(true);
    expect(isStale(view, null)).toBe(true);
  });

  it("labels an action from the started document's strings, or by its key", () => {
    expect(resolveKey({ "a.label": "Go" }, "a.label")).toBe("Go");
    expect(resolveKey({}, "a.label")).toBe("a.label");
  });

  it("builds a report from the form, in the result's terms", () => {
    const pending: PendingResult = {
      resultId: "wave",
      ticket: 7,
      values: { hp: { type: "int", min: 0, max: 110 }, won: { type: "bool" }, where: { type: "enum", values: ["road", "forest"] } },
    };
    expect(buildReport(pending, { hp: " 60 ", won: true, where: "forest" })).toEqual({ resultId: "wave", ticket: 7, values: { hp: 60, won: true, where: "forest" } });
    // A field the form lacks starts at its lowest; text that is not an integer goes as typed, for the engine to refuse.
    expect(buildReport(pending, { hp: "6.5" })).toEqual({ resultId: "wave", ticket: 7, values: { hp: "6.5", won: false, where: "road" } });
  });

  it("says what each playtest error means, and whether the playtest goes on", () => {
    const refused = describePlaytestError({ kind: "action-refused", result: { ok: false, errors: [{ code: "ACTION_UNKNOWN", messageKey: "k", path: "/x" }], warnings: [], changes: [], messages: [] } as never });
    expect(refused).toContain("ACTION_UNKNOWN at /x");
    expect(refused).toContain("continues");
    expect(describePlaytestError({ kind: "engine-failed", message: "boom" })).toContain("ended: boom");
    expect(describeStudioError({ kind: "playtest", error: { kind: "no-playtest" } })).toBe("No playtest is running. Start one.");
    expect(describePlaytestError({ kind: "not-valid", findings: [error] })).toBe("The campaign has errors, so it cannot be played. Fix them and start again.");
    const lost: Finding = { stage: "internal", severity: "error", code: null, message: "The engine host is not running.", location: null };
    expect(describePlaytestError({ kind: "not-valid", findings: [lost] })).toBe("The check could not finish, so the campaign cannot be played: The engine host is not running.");
  });
});

describe("the balancing setup's host results", () => {
  it("lists each result a story waits on once, with its value names", () => {
    const wait = { result: "wave", values: { hp: {} } };
    const document = { campaign: { content: { nodes: { a: { awaits: wait }, b: { awaits: wait }, c: {} } } } };
    expect(hostWaits(document as unknown as PortableCampaign)).toEqual(["wave (hp)"]);
  });

  it("reads an object of values for each result id, and nothing else", () => {
    expect(parseHostResults("  ")).toEqual({});
    expect(parseHostResults('{"wave":{"hp":60}}')).toEqual({ wave: { hp: 60 } });
    for (const text of ["{", "[]", "5", '{"wave":5}', '{"wave":null}']) expect(parseHostResults(text)).toBeNull();
  });
});

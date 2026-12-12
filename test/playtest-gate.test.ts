import { describe, expect, it } from "vitest";
import type { EngineHost } from "../src/engine-host/client.ts";
import { PlaytestGate } from "../src/shell/playtests.ts";
import type { CheckResult, Finding, PlaytestView, PortableCampaign } from "../src/shared/contract.ts";
import { readHollowMoon } from "./support.ts";

const error: Finding = { stage: "engine", severity: "error", code: "BROKEN", message: "broken", location: null };
const warning: Finding = { ...error, severity: "warning", code: "ODD", message: "odd" };

/** A host that answers every check with the findings given, and records what it was asked. */
function fakeHost(findings: readonly Finding[], checking: Promise<void> = Promise.resolve()) {
  const calls: string[] = [];
  const host: Pick<EngineHost, "check" | "startPlaytest" | "stopPlaytest"> = {
    check: async (_windowId, revision) => {
      await checking;
      calls.push(`check ${revision}`);
      return { revision, findings, reachability: null } satisfies CheckResult;
    },
    startPlaytest: async (_windowId, revision) => {
      calls.push(`start ${revision}`);
      return { ok: true, value: { revision } as PlaytestView };
    },
    stopPlaytest: async (windowId) => {
      calls.push(`stop window ${windowId}`);
    },
  };
  return { host, calls };
}

const document = readHollowMoon() as unknown as PortableCampaign;

describe("the shell's playtest gate (invariant 12)", () => {
  it("S4.3: a revision with an error finding never reaches startPlaytest", async () => {
    const { host, calls } = fakeHost([warning, error]);
    const gate = new PlaytestGate(host);
    const started = await gate.start(1, document, 2);
    expect(started).toEqual({ ok: false, error: { kind: "playtest", error: { kind: "not-valid", findings: [warning, error] } } });
    // The refusal ends the window's playtest, in the host as in the pane.
    expect(calls).toEqual(["check 2", "stop window 1"]);
  });

  it("starts a revision whose findings hold only warnings", async () => {
    const { host, calls } = fakeHost([warning]);
    const started = await new PlaytestGate(host).start(1, document, 0);
    expect(started.ok).toBe(true);
    expect(calls).toEqual(["check 0", "start 0"]);
  });

  it("reuses the window's last check of the same revision and document, and checks again otherwise", async () => {
    const { host, calls } = fakeHost([]);
    const gate = new PlaytestGate(host);
    await gate.check(1, 4, document);
    await gate.start(1, document, 4);
    expect(calls).toEqual(["check 4", "start 4"]);

    // The same revision number with other content (a reopened file starts again at 0) is checked again.
    const edited = { ...document, strings: { ...document.strings, extra: "text" } };
    await gate.start(1, edited, 4);
    // Another window's check is not this window's.
    await gate.start(2, edited, 4);
    // A closed window's check is forgotten.
    gate.closed(1);
    await gate.start(1, edited, 4);
    expect(calls).toEqual(["check 4", "start 4", "check 4", "start 4", "check 4", "start 4", "stop window 1", "check 4", "start 4"]);
  });

  it("an error from a reused check still refuses", async () => {
    const { host, calls } = fakeHost([error]);
    const gate = new PlaytestGate(host);
    await gate.check(1, 1, document);
    const started = await gate.start(1, document, 1);
    expect(started.ok).toBe(false);
    expect(calls).toEqual(["check 1", "stop window 1"]);
  });

  it("does not remember a check that could not finish, such as one a lost host answered", async () => {
    const lost: Finding = { stage: "internal", severity: "error", code: null, message: "The engine host is not running.", location: null };
    const { host, calls } = fakeHost([lost]);
    const gate = new PlaytestGate(host);
    await gate.check(1, 1, document);
    const started = await gate.start(1, document, 1);
    expect(started).toEqual({ ok: false, error: { kind: "playtest", error: { kind: "not-valid", findings: [lost] } } });
    expect(calls).toEqual(["check 1", "check 1", "stop window 1"]);
  });

  it("a stop sent while a start is being checked lands after the start", async () => {
    let finish = () => {};
    const checking = new Promise<void>((resolve) => (finish = resolve));
    const { host, calls } = fakeHost([], checking);
    const gate = new PlaytestGate(host);
    const started = gate.start(1, document, 0);
    const stopped = gate.stop(1);
    finish();
    await Promise.all([started, stopped]);
    expect(calls).toEqual(["check 0", "start 0", "stop window 1"]);
  });

  it("closing a window stops its playtest", async () => {
    const { host, calls } = fakeHost([]);
    await new PlaytestGate(host).closed(3);
    expect(calls).toEqual(["stop window 3"]);
  });
});

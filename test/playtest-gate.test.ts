import { describe, expect, it } from "vitest";
import type { EngineHost } from "../src/engine-host/client.ts";
import { PlaytestGate } from "../src/shell/playtests.ts";
import type { CheckResult, Finding, PlaytestView, PortableCampaign } from "../src/shared/contract.ts";
import { readHollowMoon } from "./support.ts";

const error: Finding = { stage: "engine", severity: "error", code: "BROKEN", message: "broken", location: null };
const warning: Finding = { ...error, severity: "warning", code: "ODD", message: "odd" };

/** A host that answers every check with the findings given, and records what it was asked. */
function fakeHost(findings: readonly Finding[]) {
  const calls: string[] = [];
  const host: Pick<EngineHost, "check" | "startPlaytest"> = {
    check: async (_windowId, revision) => {
      calls.push(`check ${revision}`);
      return { revision, findings, reachability: null } satisfies CheckResult;
    },
    startPlaytest: async (_windowId, revision) => {
      calls.push(`start ${revision}`);
      return { ok: true, value: { revision } as PlaytestView };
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
    expect(calls).toEqual(["check 2"]);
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
    expect(calls).toEqual(["check 4", "start 4", "check 4", "start 4", "check 4", "start 4", "check 4", "start 4"]);
  });

  it("an error from a reused check still refuses", async () => {
    const { host, calls } = fakeHost([error]);
    const gate = new PlaytestGate(host);
    await gate.check(1, 1, document);
    const started = await gate.start(1, document, 1);
    expect(started.ok).toBe(false);
    expect(calls).toEqual(["check 1"]);
  });
});

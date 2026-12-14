import { describe, expect, it } from "vitest";
import type { EngineHost } from "../src/engine-host/client.ts";
import { RESTART_WINDOW_MILLISECONDS, restartingEngineHost } from "../src/shell/engine.ts";
import type { CheckResult, PortableCampaign } from "../src/shared/contract.ts";

/** A host whose checks wait until the test answers or kills it. */
class FakeHost implements EngineHost {
  readonly engineVersion = "1.0.0";
  readonly schemaEngineVersion = "1.0.0";
  readonly checks: { revision: number; answer: (result: CheckResult) => void }[] = [];
  disposed = false;
  constructor(readonly onExit: () => void) {}

  check(_windowId: number, revision: number): Promise<CheckResult> {
    return new Promise((answer) => this.checks.push({ revision, answer }));
  }
  startPlaytest() {
    return Promise.resolve({ ok: false, error: { kind: "no-playtest" } } as const);
  }
  playtestAct() {
    return this.startPlaytest();
  }
  playtestReport() {
    return this.startPlaytest();
  }
  playtestScript() {
    return Promise.resolve({ ok: false, error: { kind: "no-playtest" } } as const);
  }
  stopPlaytest() {
    return Promise.resolve();
  }
  dispose() {
    this.disposed = true;
    this.kill();
  }
  /** As the real host does on exit: tell the shell first, then answer what was waiting as lost. */
  kill() {
    this.onExit();
    for (const { revision, answer } of this.checks.splice(0)) answer(lost(revision, "exited"));
  }
  answer(findings: number) {
    for (const { revision, answer } of this.checks.splice(0)) answer({ revision, findings: Array.from({ length: findings }, () => ({ stage: "engine", severity: "warning", code: "X", message: "x", location: null })), reachability: null });
  }
}

function lost(revision: number, message: string): CheckResult {
  return { revision, findings: [{ stage: "internal", severity: "error", code: null, message, location: null }], reachability: null };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const hosts: FakeHost[] = [];
  let time = 0;
  const host = restartingEngineHost(
    (onExit) => {
      const started = new FakeHost(onExit);
      hosts.push(started);
      return started;
    },
    () => time,
  );
  return { host, hosts, advance: (milliseconds: number) => (time += milliseconds) };
}

const document = {} as PortableCampaign;

describe("restartingEngineHost", () => {
  it("restarts a host that dies and sends it the check that was lost, once", async () => {
    const { host, hosts } = setup();
    const checked = host.check(1, 4, document, []);
    hosts[0]?.kill();
    await tick();
    expect(hosts).toHaveLength(2);
    expect(host.running).toBe(true);
    expect(hosts[1]?.checks.map((check) => check.revision)).toEqual([4]);
    hosts[1]?.answer(2);
    expect((await checked).findings).toHaveLength(2);
  });

  it("stops after a second death within a minute, and restart() starts it again", async () => {
    const { host, hosts, advance } = setup();
    hosts[0]?.kill();
    advance(RESTART_WINDOW_MILLISECONDS - 1);
    const checked = host.check(1, 5, document, []);
    hosts[1]?.kill();
    const result = await checked;
    expect(hosts).toHaveLength(2);
    expect(host.running).toBe(false);
    expect(result.findings[0]?.stage).toBe("internal");
    expect((await host.check(1, 6, document, [])).findings[0]?.message).toBe("The engine host is not running.");
    expect(await host.startPlaytest(1, 6, document, [])).toEqual({ ok: false, error: { kind: "host-unavailable" } });
    expect(await host.playtestAct(1, "go")).toEqual({ ok: false, error: { kind: "host-unavailable" } });
    await host.stopPlaytest(1);

    host.restart();
    expect(host.running).toBe(true);
    expect(hosts).toHaveLength(3);
    const again = host.check(1, 7, document, []);
    hosts[2]?.answer(0);
    expect((await again).findings).toEqual([]);
    // The minute starts again from the restart: one more death restarts.
    hosts[2]?.kill();
    expect(hosts).toHaveLength(4);
  });

  it("deaths a minute apart each restart", () => {
    const { host, hosts, advance } = setup();
    hosts[0]?.kill();
    advance(RESTART_WINDOW_MILLISECONDS);
    hosts[1]?.kill();
    expect(hosts).toHaveLength(3);
    expect(host.running).toBe(true);
  });

  it("restart() on a running host starts nothing, and dispose never restarts", () => {
    const { host, hosts } = setup();
    host.restart();
    expect(hosts).toHaveLength(1);
    host.dispose();
    expect(hosts[0]?.disposed).toBe(true);
    expect(hosts).toHaveLength(1);
    expect(host.running).toBe(false);
    host.restart();
    expect(hosts).toHaveLength(1);
  });
});

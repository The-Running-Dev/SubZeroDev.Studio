// Ending a batch's process (S20.1, S20.5).
import { describe, expect, it, vi } from "vitest";

const child = vi.hoisted(() => ({ pid: undefined as number | undefined, spawned: [] as (() => void)[], kills: 0 }));
vi.mock("electron", () => ({
  utilityProcess: {
    fork: () => ({
      get pid() {
        return child.pid;
      },
      on: () => {},
      once: (_event: "spawn", listener: () => void) => child.spawned.push(listener),
      postMessage: () => {},
      kill: () => (child.kills += 1),
    }),
  },
}));

const { startBatchProcess } = await import("../src/experiment/client.ts");

describe("a batch process", () => {
  it("is killed once it spawns when it is ended before that", () => {
    startBatchProcess({} as never, 0, () => {}, () => {}).kill();
    expect(child.kills).toBe(0);
    child.pid = 1;
    for (const listener of child.spawned) listener();
    expect(child.kills).toBe(1);
  });
});

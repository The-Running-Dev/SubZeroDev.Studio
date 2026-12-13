// A throw from the engine ends the playtest (engine-failed), where a refusal leaves it running.
// The real engine does not throw on Hollow Moon, so its client is wrapped to throw on request.
import { describe, expect, it, vi } from "vitest";
import type { PortableCampaign } from "@the-running-dev/game-engine";
import { readHollowMoon } from "./support.ts";

const throwOn = new Set<string>();

vi.mock("@the-running-dev/game-engine/authoring", async (importOriginal) => {
  const original = await importOriginal<typeof import("@the-running-dev/game-engine/authoring")>();
  return {
    ...original,
    createPlaytest: (...args: Parameters<typeof original.createPlaytest>) => {
      const created = original.createPlaytest(...args);
      if (!created.ok || !created.value) return created;
      const { client, sessions } = created.value;
      const failing = (name: string) => {
        if (throwOn.has(name)) throw new Error(`${name} broke`);
      };
      return {
        ...created,
        value: {
          ...created.value,
          client: new Proxy(client, {
            get: (target, key, receiver) => {
              const member = Reflect.get(target, key, receiver) as unknown;
              if (typeof member !== "function") return member;
              return (...callArgs: unknown[]) => {
                failing(String(key));
                return (member as (...a: unknown[]) => unknown).apply(target, callArgs);
              };
            },
          }),
          sessions: new Proxy(sessions, {
            get: (target, key, receiver) => {
              const member = Reflect.get(target, key, receiver) as unknown;
              if (typeof member !== "function") return member;
              return (...callArgs: unknown[]) => {
                failing(String(key));
                return (member as (...a: unknown[]) => unknown).apply(target, callArgs);
              };
            },
          }),
        },
      };
    },
  };
});

const { Playtests } = await import("../src/engine-host/playtest.ts");
const document = readHollowMoon() as unknown as PortableCampaign;

describe("an engine that throws", () => {
  it("ends the playtest on a throw from an action, with engine-failed", async () => {
    throwOn.clear();
    const playtests = new Playtests();
    expect((await playtests.start(1, 0, document, [], "studio-s4")).ok).toBe(true);
    throwOn.add("submitAction");
    expect(await playtests.act(1, "travel-road")).toEqual({ ok: false, error: { kind: "engine-failed", message: "submitAction broke" } });
    throwOn.clear();
    expect(await playtests.act(1, "travel-road")).toEqual({ ok: false, error: { kind: "no-playtest" } });
  });

  it("ends the playtest on a throw from a report, with engine-failed", async () => {
    throwOn.clear();
    const playtests = new Playtests();
    const started = await playtests.start(1, 0, document, [], "studio-s4");
    if (!started.ok || started.value.pending === null) throw new Error("Hollow Moon starts waiting on its import");
    const { resultId, ticket } = started.value.pending;
    throwOn.add("reportResult");
    expect(await playtests.report(1, { resultId, ticket, values: {} })).toEqual({ ok: false, error: { kind: "engine-failed", message: "reportResult broke" } });
    throwOn.clear();
    expect(await playtests.report(1, { resultId, ticket, values: {} })).toEqual({ ok: false, error: { kind: "no-playtest" } });
  });
});

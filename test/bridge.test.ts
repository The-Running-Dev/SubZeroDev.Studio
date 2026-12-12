import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHANNELS, EVENTS } from "../src/bridge/channels.ts";

const preload = readFileSync(new URL("../src/bridge/preload.cts", import.meta.url), "utf8");
const named = (pattern: RegExp) => [...new Set([...preload.matchAll(pattern)].map((match) => match[1]))].sort();

describe("bridge", () => {
  it("the preload names the same channels the main process answers", () => {
    expect(named(/ipcRenderer\.invoke\("([^"]+)"/g)).toEqual(Object.values(CHANNELS).sort());
  });

  it("the preload listens on the same events the main process sends", () => {
    expect(named(/ipcRenderer\.(?:on|removeListener)\("([^"]+)"/g)).toEqual(Object.values(EVENTS).sort());
  });
});

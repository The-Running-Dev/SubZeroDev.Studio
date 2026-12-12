import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHANNELS } from "../src/bridge/channels.ts";

describe("bridge", () => {
  it("the preload names the same channels the main process answers", () => {
    const preload = readFileSync(new URL("../src/bridge/preload.cts", import.meta.url), "utf8");
    const named = [...preload.matchAll(/ipcRenderer\.invoke\("([^"]+)"/g)].map((match) => match[1]).sort();
    expect(named).toEqual(Object.values(CHANNELS).sort());
  });
});

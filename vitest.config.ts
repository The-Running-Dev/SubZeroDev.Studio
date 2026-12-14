import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // The end-to-end tests launch Studio; it stays off screen. Set it to "0" to watch them.
    env: { STUDIO_HIDDEN_WINDOWS: process.env["STUDIO_HIDDEN_WINDOWS"] ?? "1" },
    // Hollow Moon's bounded reachability search takes tens of seconds; the slowest tests say so themselves.
    testTimeout: 30_000,
  },
});

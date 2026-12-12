import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Hollow Moon's bounded reachability search takes tens of seconds; the slowest tests say so themselves.
    testTimeout: 30_000,
  },
});

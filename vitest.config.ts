import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const rootDir = dirname(fileURLToPath(import.meta.url));

process.env.NODE_ENV = "test";

export default defineConfig({
  resolve: {
    alias: { "@": rootDir },
  },
  test: {
    name: "bb-plugin-alice-smart-home",
    setupFiles: ["./tests/setup.ts"],
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    testTimeout: 20_000,
  },
});

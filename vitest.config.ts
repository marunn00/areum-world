import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}", "worker/**/*.test.ts"],
    exclude: ["node_modules", "dist", "dist-desktop", "_external_refs", "_scaffold"],
  },
});

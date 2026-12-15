import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "packages/**/*.test.ts",
      "internal/**/*.test.ts",
      "services/**/*.test.ts",
      "apps/dashboard/**/*.test.ts"
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: [
        "packages/*/src/**/*.ts",
        "internal/*/src/**/*.ts",
        "services/*/src/**/*.ts"
      ]
    }
  }
});

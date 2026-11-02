import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    name: "sandbox",
    include: ["src/**/*.test.ts"],
    coverage: {
      enabled: true,
      provider: "istanbul",
      include: ["src/**"],
      exclude: ["**/*.test.ts", "**/*.fixtures.ts", "src/index.ts", "src/testing.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 }
    }
  }
})

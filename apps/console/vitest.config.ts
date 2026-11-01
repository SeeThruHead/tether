import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    name: "console",
    include: ["src/**/*.test.ts"],
    coverage: {
      enabled: true,
      provider: "istanbul",
      include: ["src/inspector/**", "src/lib/**"],
      exclude: ["**/*.test.ts", "src/inspector/model.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 }
    }
  }
})

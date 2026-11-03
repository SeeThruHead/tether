import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    alias: { "@stylexjs/stylex": fileURLToPath(new URL("../../packages/ui/src/testing/stylex.ts", import.meta.url)) }
  },
  test: {
    name: "console",
    include: ["src/**/*.test.ts"],
    coverage: {
      enabled: true,
      provider: "istanbul",
      include: ["src/inspector/**", "src/lib/**", "src/app/update.ts", "src/app/model.ts"],
      exclude: ["**/*.test.ts", "src/inspector/model.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 }
    }
  }
})

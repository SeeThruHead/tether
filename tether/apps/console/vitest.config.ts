import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"
import { coverageWarning } from "../../../tooling/lint/coverage.ts"

const bar = { lines: 100, branches: 100, functions: 100, statements: 100 }

export default defineConfig({
  resolve: {
    alias: {
      "@stylexjs/stylex": fileURLToPath(
        new URL("../../../workflow-ui/packages/ui/src/testing/stylex.ts", import.meta.url)
      )
    }
  },
  test: {
    name: "console",
    include: ["src/**/*.test.ts"],
    reporters: [
      "default",
      coverageWarning(bar, { root: resolve(import.meta.dirname, "../../.."), inCi: process.env["CI"] === "true" })
    ],
    coverage: {
      enabled: true,
      provider: "istanbul",
      include: ["src/inspector/**", "src/lib/**", "src/app/update.ts", "src/app/model.ts"],
      exclude: ["**/*.test.ts", "src/inspector/model.ts"],
      reporter: ["text-summary", "json-summary"]
    }
  }
})

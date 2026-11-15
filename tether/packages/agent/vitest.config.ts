import { resolve } from "node:path"
import { defineConfig } from "vitest/config"
import { coverageWarning } from "../../../tooling/lint/coverage.ts"

const bar = { lines: 100, branches: 100, functions: 100, statements: 100 }

export default defineConfig({
  test: {
    name: "agent",
    include: ["src/**/*.test.ts"],
    reporters: [
      "default",
      coverageWarning(bar, { root: resolve(import.meta.dirname, "../../.."), inCi: process.env["CI"] === "true" })
    ],
    coverage: {
      enabled: true,
      provider: "istanbul",
      include: ["src/**"],
      exclude: ["**/*.test.ts", "**/*.fixtures.ts", "**/fixtures/**", "src/index.ts", "src/pi/**"],
      reporter: ["text-summary", "json-summary"]
    }
  }
})

import stylex from "@stylexjs/unplugin/vite"
import { join } from "node:path"
import { defineConfig } from "vite"

export default defineConfig({
  publicDir: false,
  plugins: [stylex({ devMode: "off" })],
  build: {
    outDir: join(import.meta.dirname, "../workflow-design/static/examples"),
    emptyOutDir: true,
    cssCodeSplit: false,
    target: "es2022",
    lib: {
      entry: join(import.meta.dirname, "src/design/examples.ts"),
      formats: ["es"],
      fileName: () => "examples.js",
      cssFileName: "examples"
    }
  }
})

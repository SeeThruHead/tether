import { foldkit } from "@foldkit/vite-plugin"
import stylex from "@stylexjs/unplugin/vite"
import { defineConfig } from "vite"

export default defineConfig({
  base: "/console/",
  plugins: [foldkit(), stylex({ devMode: "full" })],
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
  server: {
    port: 5180,
    proxy: { "/console/rpc": { target: "ws://127.0.0.1:7700", ws: true } }
  }
})

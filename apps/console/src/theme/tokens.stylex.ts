import * as stylex from "@stylexjs/stylex"

export const colors = stylex.defineVars({
  bg: "#F6F4F0",
  surface: "#FFFFFF",
  sunken: "#EFECE6",
  ink: "#1D1A16",
  inkSoft: "#6A6359",
  inkFaint: "#A39B90",
  line: "#E6E1D9",
  accent: "#1D1A16",
  accentSoft: "#ECE8E1",
  accentInk: "#FFFFFF",
  nav: "#EFECE6",
  navInk: "#1D1A16",
  navInkSoft: "#6A6359",
  done: "#2E8B57",
  doneSoft: "#E3F2E8",
  running: "#5B4BDB",
  runningSoft: "#ECE9FD",
  runningPale: "#B7AEF3",
  waiting: "#C7850F",
  waitingSoft: "#FBF0D9",
  failed: "#D2453A",
  failedSoft: "#FBE7E4",
  accepted: "#5F6B0C",
  acceptedSoft: "#EEF2D6",
  interrupted: "#6D28D9",
  agent: "#2563EB",
  step: "#4A5563",
  code: "#FAF8F5",
  codeInk: "#2A251F"
})

export const shape = stylex.defineVars({
  font: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace',
  radius: "12px",
  radiusSmall: "7px",
  radiusPill: "999px",
  textSmall: "12px",
  text: "14px",
  textLarge: "26px",
  shadow: "0 1px 2px rgba(29, 26, 22, 0.05), 0 1px 1px rgba(29, 26, 22, 0.03)"
})

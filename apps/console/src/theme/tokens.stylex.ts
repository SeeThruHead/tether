import * as stylex from "@stylexjs/stylex"

export const colors = stylex.defineVars({
  bg: "#F5F6F8",
  surface: "#FFFFFF",
  sunken: "#F0F2F5",
  ink: "#151B26",
  inkSoft: "#566173",
  inkFaint: "#8A93A3",
  line: "#E1E5EB",
  accent: "#3F5BD8",
  accentSoft: "#EAEEFE",
  accentInk: "#FFFFFF",
  nav: "#121826",
  navInk: "#E8ECF3",
  navInkSoft: "#9AA4B6",
  done: "#2B9348",
  doneSoft: "#E7F6EC",
  running: "#6D4AE0",
  runningSoft: "#EFEAFE",
  runningPale: "#B9A6F5",
  waiting: "#C98A06",
  waitingSoft: "#FFF6DD",
  failed: "#D63B3B",
  failedSoft: "#FDECEC",
  agent: "#1E7BD6",
  code: "#F6F8FA",
  codeInk: "#1F2733"
})

export const shape = stylex.defineVars({
  font: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, monospace',
  radius: "8px",
  radiusSmall: "5px",
  radiusPill: "999px",
  textSmall: "12px",
  text: "14px",
  textLarge: "20px"
})

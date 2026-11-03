import type { Config } from "@docusaurus/types"
import type * as Preset from "@docusaurus/preset-classic"

const config: Config = {
  title: "tether workflow UI",
  tagline: "A design system for seeing everything an Effect workflow did",
  url: "http://localhost:3220",
  baseUrl: "/",
  onBrokenLinks: "throw",
  markdown: { hooks: { onBrokenMarkdownLinks: "throw" } },
  i18n: { defaultLocale: "en", locales: ["en"] },
  presets: [
    [
      "classic",
      {
        docs: { routeBasePath: "/", sidebarPath: "./sidebars.ts" },
        blog: false,
        theme: { customCss: "./src/css/tokens.css" }
      } satisfies Preset.Options
    ]
  ],
  themeConfig: {
    colorMode: { defaultMode: "light", disableSwitch: true, respectPrefersColorScheme: true },
    navbar: {
      title: "workflow UI",
      logo: { alt: "tether workflow UI", src: "img/mark.svg", srcDark: "img/mark-dark.svg" },
      items: [
        { to: "/", label: "Overview", position: "left", activeBaseRegex: "^/$" },
        { to: "/principles", label: "Principles", position: "left" },
        { to: "/foundations/colour", label: "Foundations", position: "left" },
        { to: "/model/execution", label: "Model", position: "left" },
        { to: "/components/status", label: "Components", position: "left" },
        { to: "/patterns/retries", label: "Patterns", position: "left" },
        { to: "/extensions/pi-durable", label: "Pi Durable", position: "left" }
      ]
    },
    docs: { sidebar: { hideable: false, autoCollapseCategories: false } },
    tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 }
  } satisfies Preset.ThemeConfig
}

export default config

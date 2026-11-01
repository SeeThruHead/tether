import type { Config } from "@docusaurus/types"
import type * as Preset from "@docusaurus/preset-classic"

const config: Config = {
  title: "tether design",
  tagline: "The design language and components of the tether console",
  url: "http://localhost:3210",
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
        theme: { customCss: "./src/css/custom.css" }
      } satisfies Preset.Options
    ]
  ],
  themeConfig: {
    colorMode: { defaultMode: "light", disableSwitch: true, respectPrefersColorScheme: false },
    navbar: {
      title: "tether",
      logo: { alt: "tether", src: "img/logo.svg" },
      items: [
        { to: "/", label: "Overview", position: "left", activeBaseRegex: "^/$" },
        { to: "/foundations/colour", label: "Foundations", position: "left" },
        { to: "/components/labels", label: "Components", position: "left" },
        { to: "/pages/runs", label: "Pages", position: "left" },
        { to: "/patterns/reading-a-run", label: "Patterns", position: "left" }
      ]
    },
    docs: { sidebar: { hideable: false, autoCollapseCategories: false } },
    tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 }
  } satisfies Preset.ThemeConfig
}

export default config

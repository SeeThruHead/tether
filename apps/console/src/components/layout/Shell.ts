import * as stylex from "@stylexjs/stylex"
import type { Html, HtmlBuilder } from "foldkit/html"
import { sx } from "../../theme/sx.ts"
import { colors, shape } from "../../theme/tokens.stylex.ts"

const styles = stylex.create({
  shell: { minHeight: "100vh", backgroundColor: colors.bg, fontFamily: shape.font, color: colors.ink },
  top: {
    display: "flex",
    alignItems: "center",
    gap: "28px",
    padding: "10px 24px",
    backgroundColor: colors.nav,
    position: "sticky",
    top: 0,
    zIndex: 5
  },
  brand: {
    color: colors.navInk,
    fontWeight: 750,
    fontSize: "16px",
    display: "flex",
    alignItems: "center",
    gap: "8px",
    textDecoration: "none"
  },
  mark: {
    width: "14px",
    height: "14px",
    borderRadius: "4px",
    backgroundImage: "linear-gradient(135deg, #6D4AE0, #1E7BD6)"
  },
  nav: { display: "flex", gap: "18px" },
  link: { color: colors.navInkSoft, textDecoration: "none", fontSize: shape.text },
  current: { color: colors.navInk, fontWeight: 650 },
  main: { padding: "20px 24px 64px", maxWidth: "1500px", marginInline: "auto" }
})

export type NavLink = {
  readonly label: string
  readonly href: string
  readonly current?: boolean
  readonly external?: boolean
}

export const Shell = <M>(
  h: HtmlBuilder<M>,
  props: { readonly links: ReadonlyArray<NavLink>; readonly children: ReadonlyArray<Html> }
): Html =>
  h.div(sx(h, styles.shell), [
    h.header(sx(h, styles.top), [
      h.a([...sx(h, styles.brand), h.Href("#/")], [h.span(sx(h, styles.mark), []), "tether"]),
      h.nav(
        sx(h, styles.nav),
        props.links.map((link) =>
          h.a(
            [
              ...sx(h, styles.link, link.current === true && styles.current),
              h.Href(link.href),
              ...(link.current === true ? [h.AriaCurrent("page")] : []),
              ...(link.external === true ? [h.Target("_blank")] : [])
            ],
            [link.label]
          )
        )
      )
    ]),
    h.main(sx(h, styles.main), props.children)
  ])

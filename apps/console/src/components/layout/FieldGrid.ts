import * as stylex from "@stylexjs/stylex"
import type { Html, HtmlBuilder } from "foldkit/html"
import { sx } from "../../theme/sx.ts"
import { colors, shape } from "../../theme/tokens.stylex.ts"

const styles = stylex.create({
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
    margin: 0,
    backgroundColor: colors.surface,
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: colors.line,
    borderRadius: shape.radius,
    overflow: "hidden"
  },
  field: {
    padding: "10px 14px",
    borderRightWidth: "1px",
    borderRightStyle: "solid",
    borderRightColor: colors.line,
    minWidth: 0
  },
  label: { fontSize: "11px", color: colors.inkFaint, textTransform: "uppercase", letterSpacing: "0.04em" },
  value: {
    margin: "2px 0 0",
    fontWeight: 550,
    color: colors.ink,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap"
  }
})

export type Field = { readonly label: string; readonly value: Html | string }

export const FieldGrid = <M>(h: HtmlBuilder<M>, props: { readonly fields: ReadonlyArray<Field> }): Html =>
  h.dl(
    sx(h, styles.grid),
    props.fields.map((field) =>
      h.div(sx(h, styles.field), [h.dt(sx(h, styles.label), [field.label]), h.dd(sx(h, styles.value), [field.value])])
    )
  )

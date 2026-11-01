import * as stylex from "@stylexjs/stylex"
import type { Html, HtmlBuilder } from "foldkit/html"
import { sx } from "../../theme/sx.ts"
import { colors, shape } from "../../theme/tokens.stylex.ts"

const styles = stylex.create({
  table: { width: "100%", borderCollapse: "collapse", backgroundColor: colors.surface, fontSize: "13.5px" },
  head: {
    textAlign: "left",
    padding: "8px 10px",
    backgroundColor: colors.sunken,
    fontSize: "11px",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    color: colors.inkSoft,
    fontWeight: 650,
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: colors.line
  },
  cell: {
    padding: "8px 10px",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: colors.line,
    verticalAlign: "top"
  },
  number: { textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" },
  clip: { maxWidth: "520px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  row: {
    cursor: { default: "default", ":hover": "pointer" },
    backgroundColor: { default: "transparent", ":hover": "#F7F8FF" }
  },
  tinted: { backgroundColor: "var(--tint)" },
  mono: { fontFamily: shape.mono, fontSize: "12px", color: colors.inkSoft, whiteSpace: "nowrap" }
})

export type Column = { readonly label: string; readonly align?: "number" | "clip" | "mono" }

export type Row<M> = {
  readonly key: string
  readonly cells: ReadonlyArray<Html | string>
  readonly onOpen?: M
  readonly tint?: string
}

export const Table = <M>(
  h: HtmlBuilder<M>,
  props: { readonly label: string; readonly columns: ReadonlyArray<Column>; readonly rows: ReadonlyArray<Row<M>> }
): Html =>
  h.table(
    [...sx(h, styles.table), h.AriaLabel(props.label)],
    [
      h.thead(
        [],
        [
          h.tr(
            [],
            props.columns.map((column) =>
              h.th(sx(h, styles.head, column.align === "number" && styles.number), [column.label])
            )
          )
        ]
      ),
      h.tbody(
        [],
        props.rows.map((row) =>
          h.tr(
            [
              ...(row.onOpen === undefined ? [] : [h.OnClick(row.onOpen)]),
              ...sx(h, row.onOpen !== undefined && styles.row),
              ...(row.tint === undefined ? [] : [h.Style({ backgroundColor: row.tint })])
            ],
            row.cells.map((cell, index) => {
              const align = props.columns[index]?.align
              return h.td(
                sx(
                  h,
                  styles.cell,
                  align === "number" && styles.number,
                  align === "clip" && styles.clip,
                  align === "mono" && styles.mono
                ),
                [cell]
              )
            })
          )
        )
      )
    ]
  )

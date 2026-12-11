import { Schema } from "effect"
import { Runtime } from "foldkit"
import type { Update } from "foldkit"
import type { Html, HtmlBuilder } from "foldkit/html"
import { defineMessageUnion } from "foldkit/message"

export type Story = { readonly name?: string; readonly render: () => HTMLElement }

export type Program<Model, Message, Encoded = Model> = {
  readonly Model: Schema.Codec<Model, Encoded>
  readonly model: Model
  readonly update: (model: Model, message: Message) => Update.Return<Model, Message>
  readonly view: (model: Model, h: HtmlBuilder<Message>) => Html
}

export const mount = <Model, Message extends { readonly _tag: string }, Encoded = Model>(
  program: Program<Model, Message, Encoded>,
  padded: boolean
): HTMLElement => {
  const frame = document.createElement("div")
  const container = document.createElement("div")
  container.setAttribute("id", `story-${document.querySelectorAll("[id^=story-]").length + 1}`)

  if (padded) frame.setAttribute("style", "padding: 24px; min-height: 100vh")
  frame.append(container)
  Runtime.embed(
    Runtime.makeElement({
      Model: program.Model,
      init: () => ({ model: program.model }),
      update: program.update,
      view: program.view,
      container
    })
  )

  return frame
}

export const Message = defineMessageUnion({ Pressed: { what: Schema.String } })

export type Message = typeof Message.Type

const Model = Schema.Struct({ pressed: Schema.String })

type Model = typeof Model.Type

export const gallery = (render: (h: HtmlBuilder<Message>) => Html) =>
  mount<Model, Message>(
    {
      Model,
      model: { pressed: "" },
      update: (model: Model, message: Message) => ({ model: { ...model, pressed: message.what }, commands: [] }),
      view: (_model, h) => render(h)
    },
    true
  )

export const press = (what: string) => Message.Pressed({ what })

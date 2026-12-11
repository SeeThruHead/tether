import { Shell } from "@effect-workflow/ui"
import type { Html, HtmlBuilder } from "foldkit/html"
import { RunPage } from "../pages/RunPage.ts"
import { RunsPage } from "../pages/RunsPage.ts"
import type { Message } from "./messages.ts"
import { type Model, Route } from "./model.ts"

export const view = (model: Model, h: HtmlBuilder<Message>): Html =>
  Shell(h, {
    brand: "tether",
    links: [
      { label: "Runs", href: "#/", current: Route.guards.Runs(model.route) },
      { label: "Fake world", href: "http://localhost:7800", external: true },
      { label: "Grafana", href: "http://localhost:3300/d/tether/tether", external: true }
    ],
    children: [Route.match(model.route, { Runs: () => RunsPage(model, h), Run: () => RunPage(model, h) })]
  })

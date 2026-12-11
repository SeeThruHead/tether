import { Array, Effect, Layer, Option, Schema, String } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { World } from "./World.ts"

export type Article = { readonly id: string; readonly title: string; readonly body: string }

export const articles: ReadonlyArray<Article> = [
  {
    id: "plans-and-pricing",
    title: "Plans and seat pricing",
    body: "Acme has three plans: Starter at $12 per seat per month (minimum 1 seat), Team at $29 per seat (minimum 3 seats) and Business at $49 per seat (minimum 10 seats). If you have fewer seats than your plan's minimum, you are billed for the minimum. Volume discounts: seats 11 to 50 are 10% off and seats 51 and up are 20% off. The discount only applies to the seats in each band; your first 10 seats are always full price."
  },
  {
    id: "changing-plans",
    title: "Upgrading, downgrading and proration",
    body: "When you upgrade mid-month, the change takes effect immediately. We credit the unused part of your old plan and charge for the rest of the month on the new plan, calculated using the exact number of days in your billing month. Downgrades take effect at the end of your current billing period, so you keep your current plan until then."
  },
  {
    id: "coupons",
    title: "Using coupon codes",
    body: "You can enter more than one coupon code, but only one applies to an invoice: we automatically use the one that saves you the most. Coupons apply to the plan price before tax. A fixed-amount coupon can never take your invoice below $0."
  },
  {
    id: "tax",
    title: "Sales tax, HST and VAT",
    body: "We charge tax based on your billing address. In Canada we charge HST or GST/QST at your province's rate (for example 13% in Ontario and 14.975% in Quebec). In the US we charge the state rate where we are registered. EU businesses with a valid VAT number are not charged VAT (reverse charge); add your VAT number in billing settings."
  },
  {
    id: "refunds",
    title: "Refund policy",
    body: "You can get a full refund within 14 days of a payment. After 14 days we refund the unused part of your billing period, minus a 5% processing fee. Refunds go back to the original payment method within 5 to 10 business days."
  },
  {
    id: "invoices",
    title: "Reading your invoice",
    body: "Each invoice shows your plan and seats, any coupon discount, tax and the total. Amounts are rounded to the nearest cent, with half a cent rounded up."
  }
]

const words = (text: string) => String.split(/[^a-z0-9%$]+/)(String.toLowerCase(text)).filter((word) => word.length > 2)

const score = (article: Article, query: string) => {
  const haystack = String.toLowerCase(`${article.title} ${article.body}`)

  return words(query).filter((word) => String.includes(word)(haystack)).length
}

const Query = Schema.Struct({ q: Schema.optionalKey(Schema.String) })
const Path = Schema.Struct({ id: Schema.String })

export const HelpCenter = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/helpcenter/search",
    Effect.gen(function* () {
      const query = (yield* HttpServerRequest.schemaSearchParams(Query)).q ?? ""

      const ranked = Array.filter(
        Array.map(articles, (article) => ({ article, score: score(article, query) })),
        (hit) => hit.score > 0
      ).toSorted((a, b) => b.score - a.score)

      yield* (yield* World).log({
        service: "world",
        direction: "world",
        summary: `help center searched for "${query}"`
      })

      return HttpServerResponse.jsonUnsafe(
        Array.map(ranked.slice(0, 5), ({ article }) => ({
          id: article.id,
          title: article.title,
          snippet: String.substring(0, 160)(article.body)
        }))
      )
    })
  ),
  HttpRouter.add(
    "GET",
    "/helpcenter/articles/:id",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(Path)

      return Option.match(
        Array.findFirst(articles, (article) => article.id === path.id),
        {
          onNone: () => HttpServerResponse.jsonUnsafe({ message: `no article ${path.id}` }, { status: 404 }),
          onSome: (article) => HttpServerResponse.jsonUnsafe(article)
        }
      )
    })
  )
)

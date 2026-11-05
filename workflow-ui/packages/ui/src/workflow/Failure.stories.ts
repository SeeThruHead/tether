import type { Meta, StoryObj } from "@storybook/html-vite"
import { defect, upstream502 } from "../stories/fixtures.ts"
import { story } from "../stories/harness.ts"
import { FailurePanel, Payload } from "./Basics.ts"

const meta: Meta = { title: "Workflow/Payload and failure" }
export default meta

export const PayloadWithCopy: StoryObj = {
  render: story(({ h, log }) =>
    Payload(h, {
      label: "Input",
      value: {
        amount: 1204,
        currency: "CAD",
        idempotencyKey: "fake-idempotency-key",
        card: { brand: "visa", last4: "4242" }
      },
      onCopy: (text) => log(`copied ${text.length} characters`)
    })
  )
}

export const TypedFailureWithCause: StoryObj = {
  render: story(({ h, log }) => FailurePanel(h, { failure: upstream502, onCopy: () => log("copied the detail") }))
}

export const Defect: StoryObj = {
  render: story(({ h }) => FailurePanel(h, { failure: defect }))
}

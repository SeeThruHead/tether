import { describe, expect, it } from "@effect/vitest"
import { Array, DateTime, Effect, Option, Schema } from "effect"
import { freeSubnet, orphans, parseNetworks, SubnetRange, subnetAt } from "./BoxNetworks.ts"

const range = SubnetRange.make("10.213")
const Slot = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4095 }))
const Minutes = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 60 }))
const now = DateTime.makeUnsafe("2026-12-11T15:00:00Z")
const minutesAgo = (minutes: number) => DateTime.subtract(now, { minutes })
const created = DateTime.makeUnsafe(1765465200 * 1000)

describe("BoxNetworks", () => {
  it("lays /28 subnets out across the range, sixteen to a third octet", () => {
    expect([
      subnetAt(range, 0),
      subnetAt(range, 1),
      subnetAt(range, 15),
      subnetAt(range, 16),
      subnetAt(range, 4095)
    ]).toEqual(["10.213.0.0/28", "10.213.0.16/28", "10.213.0.240/28", "10.213.1.0/28", "10.213.255.240/28"])
  })

  it("accepts only a 10.x prefix as a range", () => {
    expect(Array.map(["10.213", "10.0", "10.255", "10.256", "192.168", "10.213.0"], Schema.is(SubnetRange))).toEqual([
      true,
      true,
      true,
      false,
      false,
      false
    ])
  })

  it.effect.prop(
    "never hands out a subnet already taken, and finds one while any is left",
    { taken: Schema.Array(Slot) },
    ({ taken }) =>
      Effect.sync(() => {
        const subnets = Array.map(taken, (slot) => subnetAt(range, slot))
        const free = freeSubnet(range, subnets)
        expect(Option.isSome(free)).toBe(true)
        expect(Option.exists(free, (subnet) => Array.contains(subnets, subnet))).toBe(false)
      })
  )

  it("skips every block a taken network of another size covers, and a taken /28 written off its boundary", () => {
    expect([
      freeSubnet(range, ["10.213.0.0/24"]),
      freeSubnet(range, ["10.213.0.0/16"]),
      freeSubnet(range, ["10.0.0.0/8"]),
      freeSubnet(range, ["10.213.0.5/28"]),
      freeSubnet(range, ["10.213.0.0/29", "fd00::/64"])
    ]).toEqual([
      Option.some("10.213.1.0/28"),
      Option.none(),
      Option.none(),
      Option.some("10.213.0.16/28"),
      Option.some("10.213.0.16/28")
    ])
  })

  it("finds no subnet when the whole range is taken", () => {
    expect(
      freeSubnet(
        range,
        Array.makeBy(4096, (slot) => subnetAt(range, slot))
      )
    ).toEqual(Option.none())
  })

  it.effect.prop(
    "calls a network leftover only when no box holds it and it is ten minutes old",
    { age: Minutes, held: Schema.Boolean },
    ({ age, held }) =>
      Effect.sync(() => {
        const network = { name: "tether-boxes-abc", createdAt: minutesAgo(age), subnets: ["10.213.0.0/28"] }
        const leftover = orphans({ networks: [network], held: held ? [network.name] : [], now })
        expect(leftover.length === 1).toBe(!held && age >= 10)
      })
  )

  it("reads docker's inspect lines, a network with two subnets or none, and skips a line that is not one", () => {
    expect(
      parseNetworks(
        "tether-boxes-a|1765465200|10.213.0.0/28,\nboth|1765465200|10.9.0.0/24,fd00::/64,\nbridge|1765465200|\nhost|1765465200\njunk\n\n"
      )
    ).toEqual([
      { name: "tether-boxes-a", createdAt: created, subnets: ["10.213.0.0/28"] },
      { name: "both", createdAt: created, subnets: ["10.9.0.0/24", "fd00::/64"] },
      { name: "bridge", createdAt: created, subnets: [] },
      { name: "host", createdAt: created, subnets: [] }
    ])
  })
})

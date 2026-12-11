import { Array, DateTime, Duration, Option, Schema, String } from "effect"

export const SubnetRange = Schema.String.check(Schema.isPattern(/^10\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/)).pipe(
  Schema.brand("SubnetRange")
)

export type SubnetRange = typeof SubnetRange.Type

export type BoxNetwork = {
  readonly name: string
  readonly createdAt: DateTime.Utc
  readonly subnet: string
}

const slotsPerRange = 4096

const slotsPerOctet = 16

export const subnetAt = (range: SubnetRange, slot: number) =>
  `${range}.${Math.floor(slot / slotsPerOctet)}.${(slot % slotsPerOctet) * slotsPerOctet}/28`

export const freeSubnet = (range: SubnetRange, taken: ReadonlyArray<string>): Option.Option<string> =>
  Array.findFirst(
    Array.makeBy(slotsPerRange, (slot) => subnetAt(range, slot)),
    (subnet) => !Array.contains(taken, subnet)
  )

export const networkFormat = "{{.Name}}|{{.Created.Unix}}|{{range .IPAM.Config}}{{.Subnet}}{{end}}"

const parseNetwork = (line: string): Option.Option<BoxNetwork> => {
  const [name, seconds, subnet] = String.split("|")(line)

  if (name === undefined || seconds === undefined) return Option.none()

  return Option.some({ name, createdAt: DateTime.makeUnsafe(Number(seconds) * 1000), subnet: subnet ?? "" })
}

export const parseNetworks = (stdout: string): ReadonlyArray<BoxNetwork> =>
  Array.getSomes(Array.map(Array.filter(String.split("\n")(String.trim(stdout)), String.isNonEmpty), parseNetwork))

export const orphanAfter = Duration.minutes(10)

export const orphans = (found: {
  readonly networks: ReadonlyArray<BoxNetwork>
  readonly held: ReadonlyArray<string>
  readonly now: DateTime.Utc
}): ReadonlyArray<BoxNetwork> =>
  Array.filter(
    found.networks,
    (network) => !Array.contains(found.held, network.name) && isPastGrace(network, found.now)
  )

const isPastGrace = (network: BoxNetwork, now: DateTime.Utc) =>
  Duration.isGreaterThanOrEqualTo(DateTime.distance(network.createdAt, now), orphanAfter)

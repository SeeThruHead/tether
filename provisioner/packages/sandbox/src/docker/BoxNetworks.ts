import { Array, DateTime, Duration, Option, Schema, String } from "effect"

export const SubnetRange = Schema.String.check(Schema.isPattern(/^10\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/)).pipe(
  Schema.brand("SubnetRange")
)
export type SubnetRange = typeof SubnetRange.Type

export type BoxNetwork = {
  readonly name: string
  readonly createdAt: DateTime.Utc
  readonly subnets: ReadonlyArray<string>
}

type AddressBlock = { readonly first: number; readonly last: number }

const slotsPerRange = 4096

const slotsPerOctet = 16

const ipv4Cidr = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/

export const subnetAt = (range: SubnetRange, slot: number) =>
  `${range}.${Math.floor(slot / slotsPerOctet)}.${(slot % slotsPerOctet) * slotsPerOctet}/28`

const addressOf = (octets: ReadonlyArray<string>) =>
  Array.reduce(octets, 0, (address, octet) => address * 256 + Number(octet))

const blockOf = (subnet: string): Option.Option<AddressBlock> =>
  Option.map(Option.fromNullishOr(ipv4Cidr.exec(subnet)), (match) => {
    const size = 2 ** (32 - Number(match[5]))
    const first = Math.floor(addressOf(match.slice(1, 5)) / size) * size
    return { first, last: first + size - 1 }
  })

const overlaps = (block: AddressBlock, other: AddressBlock) => block.first <= other.last && other.first <= block.last

const isClear = (subnet: string, taken: ReadonlyArray<AddressBlock>) =>
  Option.exists(blockOf(subnet), (block) => !Array.some(taken, (other) => overlaps(block, other)))

export const freeSubnet = (range: SubnetRange, taken: ReadonlyArray<string>): Option.Option<string> => {
  const takenBlocks = Array.getSomes(Array.map(taken, blockOf))
  return Array.findFirst(
    Array.makeBy(slotsPerRange, (slot) => subnetAt(range, slot)),
    (subnet) => isClear(subnet, takenBlocks)
  )
}

export const networkFormat = "{{.Name}}|{{.Created.Unix}}|{{range .IPAM.Config}}{{.Subnet}},{{end}}"

const parseNetwork = (line: string): Option.Option<BoxNetwork> => {
  const [name, seconds, subnets] = String.split("|")(line)
  if (name === undefined || seconds === undefined) return Option.none()
  return Option.some({
    name,
    createdAt: DateTime.makeUnsafe(Number(seconds) * 1000),
    subnets: Array.filter(String.split(",")(subnets ?? ""), String.isNonEmpty)
  })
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

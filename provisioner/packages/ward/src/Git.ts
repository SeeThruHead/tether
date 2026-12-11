import { Array, Option, String } from "effect"
import { type Call, type CallMatch, type Match, type Message, render } from "./Policy.ts"

export type Push = {
  readonly refs: ReadonlyArray<string>
  readonly capabilities: ReadonlyArray<string>
}

const decoder = new TextDecoder()
const encoder = new TextEncoder()

const isReceivePack = (call: Call): boolean => call.method === "POST" && String.endsWith("/git-receive-pack")(call.path)

const isUploadPack = (call: Call): boolean => call.method === "POST" && String.endsWith("/git-upload-pack")(call.path)

const sizeAt = (bytes: Uint8Array, at: number): number =>
  Number.parseInt(decoder.decode(bytes.subarray(at, at + 4)), 16)

const pktLines = (bytes: Uint8Array, at: number): ReadonlyArray<string> => {
  const size = at + 4 > bytes.length ? 0 : sizeAt(bytes, at)

  if (!(size >= 4)) return []

  return [decoder.decode(bytes.subarray(at + 4, at + size)), ...pktLines(bytes, at + size)]
}

const refOf = (line: string): Option.Option<string> =>
  String.startsWith("shallow ")(line)
    ? Option.none()
    : Array.get(String.split(" ")(String.trim(Array.headNonEmpty(String.split("\0")(line)))), 2)

const capabilitiesOf = (lines: ReadonlyArray<string>): ReadonlyArray<string> =>
  Option.match(
    Option.flatMap(
      Array.findFirst(lines, (line) => String.includes("\0")(line)),
      (line) => Array.get(String.split("\0")(line), 1)
    ),
    { onNone: () => [], onSome: (caps) => String.split(" ")(String.trim(caps)) }
  )

export const pushOf = (call: Call): Option.Option<Push> => {
  if (!isReceivePack(call)) return Option.none()
  const lines = pktLines(call.body, 0)

  return Option.some({ refs: Array.getSomes(Array.map(lines, refOf)), capabilities: capabilitiesOf(lines) })
}

export const fetches: CallMatch = (call) => isUploadPack(call)

export const pushes =
  <C>(holds: (push: Push, context: C) => boolean): Match<C> =>
  (call, context) =>
    Option.match(pushOf(call), { onNone: () => false, onSome: (found) => holds(found, context) })

export const branch = (name: string): string => `refs/heads/${name}`

const pkt = (data: Uint8Array): Uint8Array =>
  Uint8Array.from([...encoder.encode(String.padStart(4, "0")((data.length + 4).toString(16))), ...data])

const line = (text: string): Uint8Array => pkt(encoder.encode(text))

const flush = encoder.encode("0000")

const band = (channel: number, data: Uint8Array): Uint8Array => pkt(Uint8Array.from([channel, ...data]))

const report = (refs: ReadonlyArray<string>): Uint8Array =>
  Uint8Array.from([
    ...line("unpack ok\n"),
    ...Array.flatMap(refs, (ref) => [...line(`ng ${ref} blocked by tether's ward\n`)]),
    ...flush
  ])

const usesSideband = (found: Push): boolean =>
  Array.some(found.capabilities, (capability) => String.startsWith("side-band")(capability))

export const refusal = (found: Push, message: Message): Uint8Array =>
  usesSideband(found)
    ? Uint8Array.from([...band(2, encoder.encode(`${render(message)}\n`)), ...band(1, report(found.refs)), ...flush])
    : report(found.refs)

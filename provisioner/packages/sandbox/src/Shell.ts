import { Array, Record, String } from "effect"
import type { Spec } from "./Spec.ts"

export const quote = (text: string): string => `'${String.replaceAll("'", "'\\''")(text)}'`

export const sshOptions = (key: string): ReadonlyArray<string> => [
  "-i",
  key,
  "-o",
  "StrictHostKeyChecking=no",
  "-o",
  "UserKnownHostsFile=/dev/null",
  "-o",
  "LogLevel=ERROR",
  "-o",
  "ConnectTimeout=5",
  "-o",
  "BatchMode=yes"
]

const heredoc = ([path, content]: readonly [string, string]) =>
  `mkdir -p "$(dirname ${quote(path)})" && cat > ${quote(path)} <<'TETHER_FILE'\n${content}\nTETHER_FILE`

const installs = (spec: Spec): ReadonlyArray<string> =>
  Array.isReadonlyArrayNonEmpty(spec.packages)
    ? [
        `apt-get -o DPkg::Lock::Timeout=300 update -q && apt-get -o DPkg::Lock::Timeout=300 install -y -q --no-install-recommends ${Array.join(spec.packages, " ")}`
      ]
    : []

export const specLines = (spec: Spec): ReadonlyArray<string> => [
  ...installs(spec),
  ...Array.map(Record.toEntries(spec.files), heredoc),
  ...spec.setup,
  ...Array.map(
    Record.toEntries(spec.env),
    ([name, value]) => `printf '%s\\n' ${quote(`${name}=${JSON.stringify(value)}`)} >> /etc/environment`
  )
]

const loopback = "localhost,127.0.0.1,0.0.0.0,::1,[::1],::,[::]"

export const bypassEnv: ReadonlyArray<string> = Array.map(["NO_PROXY", "no_proxy"], (name) => `${name}=${loopback}`)

export const proxyLines = (proxy: string, ward: { readonly host: string; readonly port: number }): string => {
  const parsed = new URL(proxy)
  const url = `${parsed.protocol}//${parsed.username}:${parsed.password}@${ward.host}:${ward.port}`

  return Array.join(
    [
      ...Array.map(["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"], (name) => `${name}=${url}`),
      ...bypassEnv,
      ""
    ],
    "\n"
  )
}

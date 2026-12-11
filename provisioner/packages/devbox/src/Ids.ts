import { Schema } from "effect"

export const BoxId = Schema.NonEmptyString.pipe(Schema.brand("BoxId"))

export type BoxId = typeof BoxId.Type

export const BoxName = Schema.NonEmptyString.pipe(Schema.brand("BoxName"))

export type BoxName = typeof BoxName.Type

export const SshPublicKey = Schema.String.check(
  Schema.isPattern(/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-[a-z0-9-]+) \S+/)
).pipe(Schema.brand("SshPublicKey"))

export type SshPublicKey = typeof SshPublicKey.Type

export const Host = Schema.NonEmptyString.pipe(Schema.brand("Host"))

export type Host = typeof Host.Type

export const SshUser = Schema.NonEmptyString.pipe(Schema.brand("SshUser"))

export type SshUser = typeof SshUser.Type

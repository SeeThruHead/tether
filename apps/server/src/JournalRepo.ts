import { PgClient } from "@effect/sql-pg"
import { Layer, type Redacted } from "effect"
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster"

export const database = (url: Redacted.Redacted) => Layer.orDie(PgClient.layer({ url }))

export const journal = ClusterWorkflowEngine.layer.pipe(
  Layer.provideMerge(SingleRunner.layer({ runnerStorage: "sql" })),
  Layer.orDie
)

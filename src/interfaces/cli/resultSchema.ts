import { Schema as S } from "effect";
import { appErrorKinds } from "@/core/errors.js";
import { commandResults, dependencyIssue } from "@/domain/models/results.js";

// Schema generation and tests only. Runtime output uses the corresponding
// TypeScript model, without a second encoding or a schema dependency at startup.
export function createResultJsonSchema() {
  const details = S.Union([
    S.Struct({ conflicts: S.Array(dependencyIssue) }),
    S.Struct({
      dependents: S.Array(
        S.Struct({
          name: S.String,
          source: S.NullOr(S.String),
          dependency: S.String,
        }),
      ),
    }),
  ]);
  const error = S.Struct({
    status: S.Literal("error"),
    error: S.Struct({
      code: S.Literals(appErrorKinds),
      message: S.String,
      details: S.optionalKey(details),
    }),
  });
  const help = S.Struct({ status: S.Literal("help"), usage: S.String });
  const responses = [...commandResults, error, help].map((model) =>
    S.Struct({ schemaVersion: S.Literal(1), ...model.fields }),
  );
  const { schema, definitions } = S.toJsonSchemaDocument(S.Union(responses), {
    onExcessProperty: "error",
  });
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "regpick CLI result v1",
    $defs: definitions,
    ...schema,
  };
}

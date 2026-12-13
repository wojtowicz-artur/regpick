import { Ajv } from "ajv";
import type { RegistryIssue, ValidationResult } from "@/domain/models/results.js";
import registry from "./schema/registry.json" with { type: "json" };
import item from "./schema/registry-item.json" with { type: "json" };

// Vendored verbatim from shadcn-ui/ui at a3ba5d44947e53034ac124f728e20b3b5b20e53f,
// apps/v4/public/schema. Only resolve the two bundled schemas. A document's
// $schema, includes and references never supply code or trigger network I/O.
const ajv = new Ajv({ strict: true, strictRequired: false, allErrors: true, ownProperties: true });
const draft = "http://json-schema.org/draft-07/schema#";
const itemSchema = ajv.compile({
  ...item,
  $schema: draft,
  $id: "https://ui.shadcn.com/schema/registry-item.json",
});
const registrySchema = ajv.compile({ ...registry, $schema: draft });

function isObject(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === "object" && !Array.isArray(input);
}

export function checkShadcnFormat(source: string, value: unknown): ValidationResult {
  const catalog =
    isObject(value) && (Object.hasOwn(value, "items") || Object.hasOwn(value, "include"));
  const validate = catalog ? registrySchema : itemSchema;
  const items: unknown[] = catalog
    ? Array.isArray(value.items)
      ? value.items
      : []
    : isObject(value)
      ? [value]
      : [];
  const fileCount = items.reduce<number>(
    (total, entry) =>
      total + (isObject(entry) && Array.isArray(entry.files) ? entry.files.length : 0),
    0,
  );
  const issues: RegistryIssue[] = [];
  if (!validate(value)) {
    for (const error of validate.errors ?? []) {
      if (error.keyword === "if") continue;
      // Nested keys can themselves contain selectors and environment names.
      const pointer = error.instancePath.replace(
        /\/(envVars|css|cssVars|meta|tailwind)\/.*/,
        "/$1",
      );
      issues.push({
        code: "schema_violation",
        path: pointer || "/",
        message: error.message ?? "invalid value",
      });
    }
  }
  return {
    command: "validate",
    status: issues.length ? "issues_found" : "ok",
    format: "shadcn",
    schema: catalog ? "registry" : "registry-item",
    source,
    componentCount: items.length,
    fileCount,
    issues,
  };
}

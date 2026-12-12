import registry from "../../../examples/simple-utils-registry/registry.json";

export function GET() {
  // The example's relative schema path only resolves within the source repository.
  return Response.json(
    { ...registry, $schema: undefined },
    {
      headers: { "Content-Disposition": 'attachment; filename="registry.json"' },
    },
  );
}

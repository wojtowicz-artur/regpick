import { buttonItem, revisions } from "../../../data/shadcn";

export function getStaticPaths() {
  return revisions.map((revision) => ({ params: { revision } }));
}

export function GET() {
  return Response.json({
    $schema: "https://ui.shadcn.com/schema/registry.json",
    name: "demo",
    homepage: "https://akariworks.dev/regpick/docs",
    items: [buttonItem],
  });
}

import type { APIRoute } from "astro";
import demo from "../../../data/demo.json";
import { buttonItem, revisions } from "../../../data/shadcn";

export function getStaticPaths() {
  return revisions.map((revision) => ({ params: { revision } }));
}

export const GET: APIRoute = ({ params }) => {
  const source = demo.items[0].files[0].content.replace(
    "function Button",
    "function RegpickButton",
  );
  const content =
    params.revision === "height" ? source.replace("minHeight: 40", "minHeight: 44") : source;
  return Response.json({
    $schema: "https://ui.shadcn.com/schema/registry-item.json",
    ...buttonItem,
    files: [{ ...buttonItem.files[0], content }],
  });
};

import type { APIRoute } from "astro";
import demo from "../../../data/demo.json";

export function getStaticPaths() {
  return ["original", "height"].map((revision) => ({ params: { revision } }));
}

export const GET: APIRoute = ({ params }) => {
  const name = "regpick-button";
  const type = "registry:ui";
  const source = demo.items[0].files[0].content.replace(
    "function Button",
    "function RegpickButton",
  );
  const content =
    params.revision === "height" ? source.replace("minHeight: 40", "minHeight: 44") : source;
  return Response.json({
    $schema: "https://ui.shadcn.com/schema/registry-item.json",
    name,
    type,
    files: [{ type, path: "ui/" + name + ".tsx", content }],
  });
};

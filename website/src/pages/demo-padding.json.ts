import demo from "../data/demo.json";

export function GET() {
  const update = structuredClone(demo);
  const [button] = update.items[0].files;
  button.content = button.content.replace("px-3", "px-4");
  return Response.json(update);
}

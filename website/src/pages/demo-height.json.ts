import demo from "../data/demo.json";

export function GET() {
  const update = structuredClone(demo);
  const [button] = update.items[0].files;
  button.content = button.content.replace("minHeight: 40", "minHeight: 44");
  return Response.json(update);
}

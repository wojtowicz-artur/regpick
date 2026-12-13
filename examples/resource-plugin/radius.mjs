import { defineResource } from "regpick/plugin";

export default defineResource({
  name: "acme:radius",
  version: "1",
  resolve({ value }) {
    if (!Number.isInteger(value) || value < 0 || value > 64) {
      throw new Error("Expected an integer radius between 0 and 64.");
    }
    return [
      { kind: "json-property", path: "tokens.json", pointer: "/theme/radius", value },
      {
        kind: "css-variable",
        path: "theme.css",
        selector: ":root",
        name: "--radius",
        value: value + "px",
      },
    ];
  },
});

// Report the CLI process peak in KiB separately from its JSON result.
const { writeSync } = require("node:fs");
process.on("exit", () =>
  writeSync(2, "\nREGPICK_MAX_RSS=" + process.resourceUsage().maxRSS + "\n"),
);

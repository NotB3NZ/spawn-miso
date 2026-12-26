#!/usr/bin/env node
const { existsSync } = require("node:fs");
const { join } = require("node:path");

const entry = join(__dirname, "../dist/cli/index.js");
if (!existsSync(entry)) {
  console.error("Miso's CLI has not been built. Run npm run build in the Miso Spawn project.");
  process.exitCode = 1;
} else {
  require(entry).main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

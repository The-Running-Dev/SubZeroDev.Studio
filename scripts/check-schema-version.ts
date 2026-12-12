// The build check behind S1.6: the vendored schema must be generated from the engine version
// package.json pins. Paths default to this repository's; tests pass altered copies.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { pinnedEngineVersion, schemaEngineVersion } from "../src/engine-host/versions.ts";

const { values } = parseArgs({
  options: {
    package: { type: "string", default: new URL("../package.json", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1") },
    schema: {
      type: "string",
      default: new URL("../schemas/content-contract/v2/campaign.json", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
    },
  },
});

const pinned = pinnedEngineVersion(JSON.parse(readFileSync(values.package, "utf8")));
const generated = schemaEngineVersion(JSON.parse(readFileSync(values.schema, "utf8")));

if (pinned === null || generated === null || pinned !== generated) {
  console.error(
    `The vendored schema names engine ${generated ?? "(none)"} in its $comment, but package.json pins engine ${pinned ?? "(none)"}. ` +
      "Vendor the schema generated from the pinned engine.",
  );
  process.exit(1);
}
console.log(`Schema and package.json both name engine ${pinned}.`);

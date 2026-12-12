import { readFileSync } from "node:fs";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import type { Finding } from "../shared/contract.js";
import { schemaEngineVersion } from "./versions.js";

/** The vendored ServiceContract campaign schema, two levels up from `src/engine-host/` and `dist/engine-host/`. */
export const CAMPAIGN_SCHEMA_URL = new URL("../../schemas/content-contract/v2/campaign.json", import.meta.url);

export interface CampaignSchema {
  /** The engine version the schema's `$comment` says it was generated from. */
  readonly engineVersion: string;
  validate(document: unknown): readonly Finding[];
}

/**
 * Compiles the schema once. Every error is collected, nothing is coerced, defaulted or removed,
 * and no remote schema is loaded: the document is checked exactly as parsed, as the engine's own
 * `mcp` command checks it.
 */
export function loadCampaignSchema(url: URL = CAMPAIGN_SCHEMA_URL): CampaignSchema {
  const schema: unknown = JSON.parse(readFileSync(url, "utf8"));
  const engineVersion = schemaEngineVersion(schema);
  if (engineVersion === null) throw new Error(`The schema at ${url.href} names no engine version in its $comment`);
  const ajv = new Ajv2020({ allErrors: true, strict: false, verbose: true, coerceTypes: false, useDefaults: false, removeAdditional: false });
  const check = ajv.compile(schema as object);
  return {
    engineVersion,
    validate(document) {
      if (check(document)) return [];
      // Each `anyOf` branch repeats the failures the branches share; one copy of each is kept.
      const seen = new Set<string>();
      return (check.errors ?? []).map(schemaFinding).filter((finding) => {
        const key = `${finding.code}\u0000${finding.message}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
  };
}

function schemaFinding(error: ErrorObject): Finding {
  const where = error.instancePath === "" ? "/" : error.instancePath;
  const found = error.keyword === "const" || error.keyword === "enum" ? ` (found ${JSON.stringify(error.data)})` : "";
  // ajv's message for these omits the property, so two of them on one object would read the same.
  const params = error.params as { additionalProperty?: unknown; unevaluatedProperty?: unknown };
  const property = params.additionalProperty ?? params.unevaluatedProperty;
  const named = typeof property === "string" ? ` (${JSON.stringify(property)})` : "";
  return {
    stage: "schema",
    severity: "error",
    code: error.keyword,
    message: `${where} ${error.message ?? error.keyword}${named}${found}`,
    location: { pointer: error.instancePath },
  };
}

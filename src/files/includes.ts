import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { CampaignRef, IncludeResolution } from "../shared/contract.js";
import { fileError } from "./open.js";

/**
 * Invariant 16: each reference resolves to the one `.json` file in the campaign's own folder whose
 * `campaign.id` and `campaign.version` equal it, other than the campaign's own. None is `missing`; more than one is `ambiguous`. A
 * file that cannot be read or is not JSON names no campaign, so it matches nothing. A folder that
 * cannot be listed is that file error for every reference.
 */
export async function findIncludedCampaigns(campaignPath: string, refs: readonly CampaignRef[]): Promise<readonly IncludeResolution[]> {
  const folder = dirname(campaignPath);
  let names: string[];
  try {
    names = (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".json")).map((entry) => entry.name);
  } catch (error) {
    const reason = fileError(folder, error);
    return refs.map((ref) => ({ found: false, ref, reason }));
  }
  const candidates: { path: string; document: unknown; ref: CampaignRef }[] = [];
  for (const name of names.sort()) {
    const path = join(folder, name);
    // The campaign is never its own include; naming itself is a cycle, not a match.
    if (resolve(path) === resolve(campaignPath)) continue;
    const document = await readJson(path);
    const ref = campaignRefOf(document);
    if (ref !== null) candidates.push({ path, document, ref });
  }
  return refs.map((ref): IncludeResolution => {
    const matches = candidates.filter((candidate) => candidate.ref.id === ref.id && candidate.ref.version === ref.version);
    const [match] = matches;
    if (match === undefined) return { found: false, ref, reason: "missing" };
    if (matches.length > 1) return { found: false, ref, reason: "ambiguous" };
    return { found: true, ref, path: match.path, document: match.document };
  });
}

async function readJson(path: string): Promise<unknown> {
  try {
    let text = await readFile(path, "utf8");
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The `campaign.id` and `campaign.version` a parsed document names, or null when it names none. */
function campaignRefOf(document: unknown): CampaignRef | null {
  if (typeof document !== "object" || document === null) return null;
  const campaign = (document as { campaign?: unknown }).campaign;
  if (typeof campaign !== "object" || campaign === null) return null;
  const { id, version } = campaign as { id?: unknown; version?: unknown };
  return typeof id === "string" && typeof version === "string" ? { id, version } : null;
}

import { openCampaignFile } from "../files/open.js";
import { openLayout } from "./layout.js";
import type { CheckResult, OpenedCampaign, PortableCampaign, Result, StudioError } from "../shared/contract.js";

/**
 * The open flow: `files` reads and parses, then the engine host checks. A document the parser or the
 * schema rejects does not open for editing; it comes back as `not-a-campaign` with its findings. So
 * does one with an `internal` error: the host may have been lost before the schema ran, and nothing
 * in the result says it did.
 * The layout sidecar is read beside it; anything in it that cannot be used becomes one warning.
 * Recovery copies arrive in a later slice, so that is null.
 */
export async function openCampaign(
  path: string,
  check: (document: unknown) => Promise<CheckResult>,
): Promise<Result<OpenedCampaign, StudioError>> {
  const loaded = await openCampaignFile(path);
  if (!loaded.ok) return { ok: false, error: { kind: "file", error: loaded.error } };
  const findings = await check(loaded.value.document);
  const rejected = findings.findings.some((finding) => finding.severity === "error" && (finding.stage === "parse" || finding.stage === "schema" || finding.stage === "internal"));
  if (rejected || loaded.value.digest === null) return { ok: false, error: { kind: "not-a-campaign", findings: findings.findings } };
  const document = loaded.value.document as PortableCampaign;
  const { layout, warning } = await openLayout(path, document);
  return {
    ok: true,
    value: {
      path: loaded.value.path,
      document,
      digest: loaded.value.digest,
      layout,
      recovery: null,
      findings: warning === null ? findings : { ...findings, findings: [...findings.findings, warning] },
    },
  };
}

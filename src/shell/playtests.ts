// Invariant 12: a playtest starts only for a revision whose findings hold no error. The shell
// enforces it itself rather than trusting the window: it keeps the last check each window ran, and
// checks again only when the document it is asked to play is not the one that check saw. It also
// orders a window's start and stop, so a stop sent while a start is still being checked lands after it.
// Before each check it finds the campaigns the document includes, beside the window's file
// (invariant 16); a playtest plays the included campaigns its check saw.
import type { EngineHost } from "../engine-host/client.js";
import { findIncludedCampaigns } from "../files/includes.js";
import type { CampaignRef, CheckResult, IncludeResolution, PlaytestError, PlaytestView, PortableCampaign, Result, Revision, StudioError } from "../shared/contract.js";

interface Checked {
  readonly revision: Revision;
  /** The checked document as JSON. A document that crossed the bridge is a copy, so it is compared by content. */
  readonly text: string;
  readonly result: CheckResult;
  /** The included campaigns the check found and passed. */
  readonly included: readonly PortableCampaign[];
}

type GateHost = Pick<EngineHost, "check" | "startPlaytest" | "stopPlaytest">;

export class PlaytestGate {
  readonly #host: GateHost;
  readonly #pathOf: (windowId: number) => string | null;
  readonly #checked = new Map<number, Checked>();
  /** Each window's last start or stop, which the next one waits for. */
  readonly #pending = new Map<number, Promise<unknown>>();

  /** `pathOf` names the file a window holds, whose folder its included campaigns come from. */
  constructor(host: GateHost, pathOf: (windowId: number) => string | null = () => null) {
    this.#host = host;
    this.#pathOf = pathOf;
  }

  /**
   * Checks a window's document and remembers the answer. A check that could not finish (an
   * `internal` finding, which is also what a lost engine host gives) is not remembered, so the
   * next start checks again. `path` is the document's file when the window does not hold it yet.
   */
  async check(windowId: number, revision: Revision, document: unknown, path: string | null = this.#pathOf(windowId)): Promise<CheckResult> {
    return (await this.#check(windowId, revision, document, path)).result;
  }

  /**
   * The document's findings and the included campaigns that passed with them, reusing the window's
   * last check when it saw this document. A playtest and a batch are both held to it (invariant 12).
   */
  async verdict(windowId: number, revision: Revision, document: unknown): Promise<{ readonly findings: CheckResult["findings"]; readonly included: readonly PortableCampaign[] }> {
    const text = JSON.stringify(document);
    const known = this.#checked.get(windowId);
    // An include finding is about files beside the campaign, which change without a new revision.
    const reusable = known !== undefined && known.revision === revision && known.text === text && !known.result.findings.some((finding) => finding.stage === "include");
    const checked = reusable ? known : await this.#check(windowId, revision, document, this.#pathOf(windowId));
    return { findings: checked.result.findings, included: checked.included };
  }

  async #check(windowId: number, revision: Revision, document: unknown, path: string | null): Promise<Checked> {
    const resolutions = await findIncluded(path, document);
    const result = await this.#host.check(windowId, revision, document, resolutions);
    const included = resolutions.flatMap((resolution) => (resolution.found ? [resolution.document as PortableCampaign] : []));
    const checked: Checked = { revision, text: JSON.stringify(document), result, included };
    if (result.findings.some((finding) => finding.stage === "internal")) this.#checked.delete(windowId);
    else this.#checked.set(windowId, checked);
    return checked;
  }

  start(windowId: number, document: PortableCampaign, revision: Revision, seed?: string): Promise<Result<PlaytestView, StudioError>> {
    return this.#inOrder(windowId, async () => {
      const checked = await this.verdict(windowId, revision, document);
      if (checked.findings.some((finding) => finding.severity === "error")) {
        // The window ends its playtest on a refusal, so the host's ends too.
        await this.#host.stopPlaytest(windowId);
        return { ok: false, error: { kind: "playtest", error: { kind: "not-valid", findings: checked.findings } } };
      }
      return asStudioResult(await this.#host.startPlaytest(windowId, revision, document, checked.included, seed));
    });
  }

  stop(windowId: number): Promise<void> {
    return this.#inOrder(windowId, () => this.#host.stopPlaytest(windowId));
  }

  closed(windowId: number): Promise<void> {
    this.#checked.delete(windowId);
    const stopped = this.stop(windowId);
    void stopped.finally(() => {
      if (this.#pending.get(windowId) === stopped) this.#pending.delete(windowId);
    });
    return stopped;
  }

  #inOrder<T>(windowId: number, run: () => Promise<T>): Promise<T> {
    const next = (this.#pending.get(windowId) ?? Promise.resolve()).catch(() => undefined).then(run);
    this.#pending.set(windowId, next);
    return next;
  }
}

export function asStudioResult(result: Result<PlaytestView, PlaytestError>): Result<PlaytestView, StudioError> {
  return result.ok ? result : { ok: false, error: { kind: "playtest", error: result.error } };
}

/**
 * The campaigns a story graph's `includes` name, looked for beside its file, each distinct reference
 * once. A campaign with no file yet has no folder to look in, so each one is missing.
 */
async function findIncluded(path: string | null, document: unknown): Promise<readonly IncludeResolution[]> {
  const refs = includeRefs(document);
  if (refs.length === 0) return [];
  if (path === null) return refs.map((ref) => ({ found: false, ref, reason: "missing" }));
  return findIncludedCampaigns(path, refs);
}

function includeRefs(document: unknown): CampaignRef[] {
  const campaign = typeof document === "object" && document !== null ? (document as { campaign?: unknown }).campaign : undefined;
  const includes = typeof campaign === "object" && campaign !== null ? (campaign as { includes?: unknown }).includes : undefined;
  if (!Array.isArray(includes)) return [];
  const refs: CampaignRef[] = [];
  for (const include of includes as unknown[]) {
    const ref = typeof include === "object" && include !== null ? (include as { ref?: unknown }).ref : undefined;
    if (typeof ref !== "object" || ref === null) continue;
    const { id, version } = ref as { id?: unknown; version?: unknown };
    if (typeof id !== "string" || typeof version !== "string") continue;
    if (!refs.some((seen) => seen.id === id && seen.version === version)) refs.push({ id, version });
  }
  return refs;
}

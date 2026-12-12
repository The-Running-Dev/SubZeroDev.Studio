// Invariant 12: a playtest starts only for a revision whose findings hold no error. The shell
// enforces it itself rather than trusting the window: it keeps the last check each window ran, and
// checks again only when the document it is asked to play is not the one that check saw.
import type { EngineHost } from "../engine-host/client.js";
import type { CheckResult, PlaytestError, PlaytestView, PortableCampaign, Result, Revision, StudioError } from "../shared/contract.js";

interface Checked {
  readonly revision: Revision;
  /** The checked document as JSON. A document that crossed the bridge is a copy, so it is compared by content. */
  readonly text: string;
  readonly result: CheckResult;
}

export class PlaytestGate {
  readonly #host: Pick<EngineHost, "check" | "startPlaytest">;
  readonly #checked = new Map<number, Checked>();

  constructor(host: Pick<EngineHost, "check" | "startPlaytest">) {
    this.#host = host;
  }

  /** Checks a window's document and remembers the answer. */
  async check(windowId: number, revision: Revision, document: unknown): Promise<CheckResult> {
    const result = await this.#host.check(windowId, revision, document);
    this.#checked.set(windowId, { revision, text: JSON.stringify(document), result });
    return result;
  }

  async start(windowId: number, document: PortableCampaign, revision: Revision, seed?: string): Promise<Result<PlaytestView, StudioError>> {
    const known = this.#checked.get(windowId);
    const text = JSON.stringify(document);
    const checked = known !== undefined && known.revision === revision && known.text === text ? known.result : await this.check(windowId, revision, document);
    if (checked.findings.some((finding) => finding.severity === "error")) {
      return { ok: false, error: { kind: "playtest", error: { kind: "not-valid", findings: checked.findings } } };
    }
    return asStudioResult(await this.#host.startPlaytest(windowId, revision, document, seed));
  }

  closed(windowId: number): void {
    this.#checked.delete(windowId);
  }
}

export function asStudioResult(result: Result<PlaytestView, PlaytestError>): Result<PlaytestView, StudioError> {
  return result.ok ? result : { ok: false, error: { kind: "playtest", error: result.error } };
}

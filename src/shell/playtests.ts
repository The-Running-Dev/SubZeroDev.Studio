// Invariant 12: a playtest starts only for a revision whose findings hold no error. The shell
// enforces it itself rather than trusting the window: it keeps the last check each window ran, and
// checks again only when the document it is asked to play is not the one that check saw. It also
// orders a window's start and stop, so a stop sent while a start is still being checked lands after it.
import type { EngineHost } from "../engine-host/client.js";
import type { CheckResult, PlaytestError, PlaytestView, PortableCampaign, Result, Revision, StudioError } from "../shared/contract.js";

interface Checked {
  readonly revision: Revision;
  /** The checked document as JSON. A document that crossed the bridge is a copy, so it is compared by content. */
  readonly text: string;
  readonly result: CheckResult;
}

type GateHost = Pick<EngineHost, "check" | "startPlaytest" | "stopPlaytest">;

export class PlaytestGate {
  readonly #host: GateHost;
  readonly #checked = new Map<number, Checked>();
  /** Each window's last start or stop, which the next one waits for. */
  readonly #pending = new Map<number, Promise<unknown>>();

  constructor(host: GateHost) {
    this.#host = host;
  }

  /**
   * Checks a window's document and remembers the answer. A check that could not finish (an
   * `internal` finding, which is also what a lost engine host gives) is not remembered, so the
   * next start checks again.
   */
  async check(windowId: number, revision: Revision, document: unknown): Promise<CheckResult> {
    const result = await this.#host.check(windowId, revision, document);
    if (result.findings.some((finding) => finding.stage === "internal")) this.#checked.delete(windowId);
    else this.#checked.set(windowId, { revision, text: JSON.stringify(document), result });
    return result;
  }

  start(windowId: number, document: PortableCampaign, revision: Revision, seed?: string): Promise<Result<PlaytestView, StudioError>> {
    return this.#inOrder(windowId, async () => {
      const known = this.#checked.get(windowId);
      const text = JSON.stringify(document);
      const checked = known !== undefined && known.revision === revision && known.text === text ? known.result : await this.check(windowId, revision, document);
      if (checked.findings.some((finding) => finding.severity === "error")) {
        // The window ends its playtest on a refusal, so the host's ends too.
        await this.#host.stopPlaytest(windowId);
        return { ok: false, error: { kind: "playtest", error: { kind: "not-valid", findings: checked.findings } } };
      }
      return asStudioResult(await this.#host.startPlaytest(windowId, revision, document, seed));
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

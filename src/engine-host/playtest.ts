// A window's playtest, in the engine host's process. One per window: starting another replaces it.
// Everything is in memory; nothing is persisted. Never throws: every failure is a `PlaytestError`.
import { randomUUID } from "node:crypto";
import { fromPortable, type ActionParams, type PortableCampaign, type ResultReport, type Scene, type SessionActionResult } from "@the-running-dev/game-engine";
import { createPlaytest, type Playtest } from "@the-running-dev/game-engine/authoring";
import type { PlaytestError, PlaytestView, Result, Revision, Script, ScriptStep } from "../shared/contract.js";
import { engineFinding, internalFinding } from "./check.js";

interface Running {
  readonly playtest: Playtest;
  readonly sessionId: string;
  readonly revision: Revision;
  readonly seed: string;
  /** What the engine has accepted, in order: the playtest's script. */
  readonly steps: ScriptStep[];
}

export class Playtests {
  readonly #running = new Map<number, Running>();
  readonly #newSeed: () => string;

  /** `newSeed` picks the seed when the caller gives none; tests replace it. */
  constructor(newSeed: () => string = randomUUID) {
    this.#newSeed = newSeed;
  }

  /**
   * Builds the campaign and the campaigns it includes, creates a playtest over them all and starts a
   * session of the campaign. Replaces the window's running playtest.
   */
  async start(
    windowId: number,
    revision: Revision,
    document: PortableCampaign,
    included: readonly PortableCampaign[] = [],
    seed?: string,
  ): Promise<Result<PlaytestView, PlaytestError>> {
    this.#running.delete(windowId);
    const chosen = seed ?? this.#newSeed();
    let created;
    try {
      created = createPlaytest([fromPortable(document).built, ...included.map((campaign) => fromPortable(campaign).built)]);
    } catch (error) {
      return { ok: false, error: { kind: "not-valid", findings: [internalFinding(error)] } };
    }
    if (!created.ok || !created.value) {
      const findings = [
        ...created.errors.map((issue) => engineFinding(issue, "error", document)),
        ...created.warnings.map((issue) => engineFinding(issue, "warning", document)),
      ];
      return { ok: false, error: { kind: "not-valid", findings } };
    }
    const playtest = created.value;
    try {
      const session = await playtest.client.createSession({ campaignId: document.campaign.id, seed: chosen });
      const running: Running = { playtest, sessionId: session.value.sessionId, revision, seed: chosen, steps: [] };
      this.#running.set(windowId, running);
      return { ok: true, value: await this.#view(running, session.value.scene, session.text, null) };
    } catch (error) {
      return failed(error);
    }
  }

  /** Submits one action. A refusal leaves the playtest running; a throw ends it. */
  async act(windowId: number, actionId: string, params?: ActionParams): Promise<Result<PlaytestView, PlaytestError>> {
    const running = this.#running.get(windowId);
    if (!running) return { ok: false, error: { kind: "no-playtest" } };
    try {
      const submitted = await running.playtest.client.submitAction(running.sessionId, actionId, params);
      if (submitted.value.ok) running.steps.push({ kind: "action", actionId, ...(params === undefined ? {} : { params }) });
      return await this.#after(running, submitted.value, submitted.text);
    } catch (error) {
      this.#running.delete(windowId);
      return failed(error);
    }
  }

  /** Reports the result the game waits on, as its host would. A refusal leaves the playtest running; a throw ends it. */
  async report(windowId: number, report: ResultReport): Promise<Result<PlaytestView, PlaytestError>> {
    const running = this.#running.get(windowId);
    if (!running) return { ok: false, error: { kind: "no-playtest" } };
    try {
      const reported = await running.playtest.sessions.reportResult(running.sessionId, report);
      if (!reported.ok) return { ok: false, error: { kind: "action-refused", result: reported } };
      running.steps.push({ kind: "result", report });
      // `TextClient` has no call for a report, so the text is its rendering of the new scene.
      const scene = await running.playtest.client.getScene(running.sessionId);
      return { ok: true, value: await this.#view(running, scene.value, scene.text, reported) };
    } catch (error) {
      this.#running.delete(windowId);
      return failed(error);
    }
  }

  /** The moves and reported results of the window's playtest so far. */
  script(windowId: number): Result<Script, PlaytestError> {
    const running = this.#running.get(windowId);
    if (!running) return { ok: false, error: { kind: "no-playtest" } };
    return { ok: true, value: { steps: [...running.steps] } };
  }

  stop(windowId: number): void {
    this.#running.delete(windowId);
  }

  async #after(running: Running, result: SessionActionResult, text: string): Promise<Result<PlaytestView, PlaytestError>> {
    if (!result.ok) return { ok: false, error: { kind: "action-refused", result } };
    const scene = result.scene ?? (await running.playtest.client.getScene(running.sessionId)).value;
    return { ok: true, value: await this.#view(running, scene, text, result) };
  }

  async #view(running: Running, scene: Scene, text: string, last: SessionActionResult | null): Promise<PlaytestView> {
    const pending = await running.playtest.sessions.pendingResult(running.sessionId);
    return { revision: running.revision, seed: running.seed, scene, text, last, pending };
  }
}

function failed(error: unknown): Result<PlaytestView, PlaytestError> {
  return { ok: false, error: { kind: "engine-failed", message: error instanceof Error ? error.message : String(error) } };
}

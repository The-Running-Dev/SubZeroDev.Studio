// Each window's assistant: one question at a time (invariant 36), cancelled when the window closes or opens
// another campaign. The model's choice lives in `settings.json`; nothing a question holds is kept after its
// answer is returned (invariant 34).
import { DEFAULT_ADDRESS, checkAddress } from "../assistant/index.js";
import { MAX_REQUEST_BYTES } from "../document/assistant.js";
import type { SettingsFiles } from "../files/settings.js";
import { DEFAULT_SETTINGS } from "../files/settings.js";
import type { AssistantError, AssistantReply, AssistantRequest, AssistantSettings, Result, StudioError } from "../shared/contract.js";

export interface AssistantCalls {
  listModels(address: string, signal: AbortSignal): Promise<Result<readonly string[], AssistantError>>;
  ask(settings: AssistantSettings, request: AssistantRequest, signal: AbortSignal): Promise<Result<AssistantReply, AssistantError>>;
}

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = { address: DEFAULT_ADDRESS, model: null };

export class Assistants {
  readonly #settings: SettingsFiles;
  readonly #calls: AssistantCalls;
  /** What each window is waiting on: a model list or a question. */
  readonly #running = new Map<number, AbortController>();

  constructor(settings: SettingsFiles, calls: AssistantCalls) {
    this.#settings = settings;
    this.#calls = calls;
  }

  /** The author's choice, or the default address with no model. */
  async settings(): Promise<Result<AssistantSettings, StudioError>> {
    return { ok: true, value: (await this.#settings.readSettings()).assistant ?? DEFAULT_ASSISTANT_SETTINGS };
  }

  /** Keeps the choice, with the rest of `settings.json` as it was. An address that is not on this machine is refused. */
  save(value: unknown): Promise<Result<AssistantSettings, StudioError>> {
    const chosen = asChoice(value);
    if (chosen === null) return Promise.resolve(failed({ kind: "not-local", what: "address" }));
    const checked = checkAddress(chosen.address);
    if (!checked.ok) return Promise.resolve(failed(checked.error));
    const next = { address: checked.value, model: chosen.model };
    const run = async (): Promise<Result<AssistantSettings, StudioError>> => {
      const stored = await this.#settings.readStoredSettings();
      if (stored === "unreadable") {
        // A file Studio cannot read is left as it is; the choice is not kept.
        return { ok: false, error: { kind: "file", error: { kind: "io", path: "settings.json", code: "UNREADABLE_SETTINGS" } } };
      }
      const written = await this.#settings.writeSettings({ ...(stored ?? DEFAULT_SETTINGS), assistant: next });
      return written.ok ? { ok: true, value: next } : { ok: false, error: { kind: "file", error: written.error } };
    };
    return this.#settings.exclusive(run);
  }

  /** The models the server at `address` offers. */
  async models(windowId: number, address: unknown): Promise<Result<readonly string[], StudioError>> {
    if (typeof address !== "string") return failed({ kind: "not-local", what: "address" });
    return this.#run(windowId, (signal) => this.#calls.listModels(address, signal));
  }

  /** One question. A window with one already waiting gets `busy`; nothing is sent for it. */
  async ask(windowId: number, request: unknown): Promise<Result<AssistantReply, StudioError>> {
    const asked = asRequest(request);
    if (asked === null) return failed({ kind: "bad-answer", reason: "not-in-form" });
    if (Buffer.byteLength(JSON.stringify(asked), "utf8") > MAX_REQUEST_BYTES) return failed({ kind: "too-large" });
    return this.#run(windowId, async (signal) => {
      const chosen = (await this.#settings.readSettings()).assistant ?? DEFAULT_ASSISTANT_SETTINGS;
      return signal.aborted ? { ok: false, error: { kind: "cancelled" } } : this.#calls.ask(chosen, asked, signal);
    });
  }

  /** Closes the window's connection; its question ends as `cancelled`. */
  cancel(windowId: number): void {
    this.#running.get(windowId)?.abort();
  }

  /** The window closed, or opened another campaign: what it was waiting on is given up. */
  stop(windowId: number): void {
    this.cancel(windowId);
  }

  async #run<T>(windowId: number, call: (signal: AbortSignal) => Promise<Result<T, AssistantError>>): Promise<Result<T, StudioError>> {
    if (this.#running.has(windowId)) return failed({ kind: "busy" });
    const controller = new AbortController();
    this.#running.set(windowId, controller);
    try {
      const result = await call(controller.signal);
      return result.ok ? result : failed(result.error);
    } finally {
      this.#running.delete(windowId);
    }
  }
}

function failed(error: AssistantError): Result<never, StudioError> {
  return { ok: false, error: { kind: "assistant", error } };
}

function asChoice(value: unknown): AssistantSettings | null {
  if (typeof value !== "object" || value === null) return null;
  const { address, model } = value as { address?: unknown; model?: unknown };
  if (typeof address !== "string" || (model !== null && typeof model !== "string")) return null;
  return { address, model };
}

function asRequest(value: unknown): AssistantRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const { context, turns, message } = value as { context?: unknown; turns?: unknown; message?: unknown };
  if (typeof message !== "string" || !Array.isArray(turns) || typeof context !== "object" || context === null) return null;
  const { targets, scene } = context as { targets?: unknown; scene?: unknown };
  if (!Array.isArray(targets) || !targets.every((target) => typeof target === "string") || typeof scene !== "object" || scene === null) return null;
  return value as AssistantRequest;
}

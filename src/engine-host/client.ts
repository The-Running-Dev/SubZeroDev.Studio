import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { utilityProcess, type UtilityProcess } from "electron";
import { ENGINE_VERSION } from "@the-running-dev/game-engine";
import type { Script, ActionParams, CheckResult, IncludeResolution, PlaytestError, PlaytestView, PortableCampaign, Result, ResultReport, Revision } from "../shared/contract.js";
import type { HostReply, HostRequest } from "./protocol.js";
import { CAMPAIGN_SCHEMA_URL } from "./schema.js";
import { schemaEngineVersion } from "./versions.js";

type PlaytestResult = Result<PlaytestView, PlaytestError>;

/** The contract's `EngineHost`, with window ids as the numbers Electron gives them and a `dispose` for the process. */
export interface EngineHost {
  readonly engineVersion: string;
  readonly schemaEngineVersion: string;
  check(windowId: number, revision: Revision, document: unknown, included: readonly IncludeResolution[]): Promise<CheckResult>;
  startPlaytest(windowId: number, revision: Revision, document: PortableCampaign, included: readonly PortableCampaign[], seed?: string): Promise<PlaytestResult>;
  playtestAct(windowId: number, actionId: string, params?: ActionParams): Promise<PlaytestResult>;
  playtestReport(windowId: number, report: ResultReport): Promise<PlaytestResult>;
  stopPlaytest(windowId: number): Promise<void>;
  playtestScript(windowId: number): Promise<Result<Script, PlaytestError>>;
  dispose(): void;
}

/** What a request resolves to when the process cannot answer it. */
type Lost = (message: string) => HostReply;

/**
 * Starts the engine host in its own OS process. No call rejects: a lost process becomes an
 * `internal` finding for `check` and `host-unavailable` for a playtest call. `onExit` is told the
 * process ended before any request waiting on it is answered as lost.
 */
export function startEngineHost(onExit?: () => void): EngineHost {
  const child: UtilityProcess = utilityProcess.fork(fileURLToPath(new URL("./process.js", import.meta.url)), [], {
    serviceName: "Studio engine host",
  });
  const pending = new Map<number, { lost: Lost; resolve: (reply: HostReply) => void }>();
  let nextId = 1;
  let exited = false;

  child.on("message", (reply: HostReply) => {
    const waiting = pending.get(reply.id);
    if (!waiting) return;
    pending.delete(reply.id);
    waiting.resolve(reply);
  });
  child.on("exit", (code) => {
    exited = true;
    onExit?.();
    for (const [id, waiting] of pending) {
      pending.delete(id);
      waiting.resolve(waiting.lost(`The engine host exited with code ${code} before it answered.`));
    }
  });

  const send = (request: HostRequest, lost: Lost): Promise<HostReply> => {
    if (exited) return Promise.resolve(lost("The engine host is not running."));
    return new Promise((resolve) => {
      pending.set(request.id, { lost, resolve });
      try {
        child.postMessage(request);
      } catch (error) {
        pending.delete(request.id);
        resolve(lost(`The engine host could not be sent the request: ${error instanceof Error ? error.message : String(error)}`));
      }
    });
  };
  const playtest = async (request: HostRequest): Promise<PlaytestResult> => {
    const reply = await send(request, () => ({ id: request.id, type: "playtest", result: { ok: false, error: { kind: "host-unavailable" } } }));
    return reply.type === "playtest" ? reply.result : { ok: false, error: { kind: "engine-failed", message: `Unexpected reply "${reply.type}".` } };
  };

  const schema: unknown = JSON.parse(readFileSync(CAMPAIGN_SCHEMA_URL, "utf8"));
  return {
    engineVersion: ENGINE_VERSION,
    schemaEngineVersion: schemaEngineVersion(schema) ?? "unknown",
    async check(windowId, revision, document, included) {
      const id = nextId++;
      const reply = await send({ id, type: "check", windowId, revision, document, included }, (message) => ({ id, type: "check", result: lost(revision, message) }));
      return reply.type === "check" ? reply.result : lost(revision, `Unexpected reply "${reply.type}".`);
    },
    startPlaytest(windowId, revision, document, included, seed) {
      return playtest({ id: nextId++, type: "start-playtest", windowId, revision, document, included, ...(seed === undefined ? {} : { seed }) });
    },
    playtestAct(windowId, actionId, params) {
      return playtest({ id: nextId++, type: "playtest-act", windowId, actionId, ...(params === undefined ? {} : { params }) });
    },
    playtestReport(windowId, report) {
      return playtest({ id: nextId++, type: "playtest-report", windowId, report });
    },
    async playtestScript(windowId) {
      const id = nextId++;
      const reply = await send({ id, type: "playtest-script", windowId }, () => ({ id, type: "script", result: { ok: false, error: { kind: "host-unavailable" } } }));
      return reply.type === "script" ? reply.result : { ok: false, error: { kind: "engine-failed", message: `Unexpected reply "${reply.type}".` } };
    },
    async stopPlaytest(windowId) {
      const id = nextId++;
      await send({ id, type: "stop-playtest", windowId }, () => ({ id, type: "stopped" }));
    },
    dispose() {
      child.kill();
    },
  };
}

export function lost(revision: Revision, message: string): CheckResult {
  return { revision, findings: [{ stage: "internal", severity: "error", code: null, message, location: null }], reachability: null };
}

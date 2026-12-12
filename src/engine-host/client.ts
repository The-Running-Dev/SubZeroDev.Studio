import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { utilityProcess, type UtilityProcess } from "electron";
import { ENGINE_VERSION } from "@the-running-dev/game-engine";
import type { CheckResult, Revision } from "../shared/contract.js";
import type { CheckReply, CheckRequest } from "./protocol.js";
import { CAMPAIGN_SCHEMA_URL } from "./schema.js";
import { schemaEngineVersion } from "./versions.js";

/** The part of the contract's `EngineHost` this slice lands. Includes and playtests arrive later. */
export interface EngineHost {
  readonly engineVersion: string;
  readonly schemaEngineVersion: string;
  check(windowId: number, revision: Revision, document: unknown): Promise<CheckResult>;
  dispose(): void;
}

/** Starts the engine host in its own OS process. `check` never rejects: a lost process becomes an `internal` finding. */
export function startEngineHost(): EngineHost {
  const child: UtilityProcess = utilityProcess.fork(fileURLToPath(new URL("./process.js", import.meta.url)), [], {
    serviceName: "Studio engine host",
  });
  const pending = new Map<number, { revision: Revision; resolve: (result: CheckResult) => void }>();
  let nextId = 1;
  let exited = false;

  child.on("message", (reply: CheckReply) => {
    const waiting = pending.get(reply.id);
    if (!waiting) return;
    pending.delete(reply.id);
    waiting.resolve(reply.result);
  });
  child.on("exit", (code) => {
    exited = true;
    for (const [id, waiting] of pending) {
      pending.delete(id);
      waiting.resolve(lost(waiting.revision, `The engine host exited with code ${code} before it answered.`));
    }
  });

  const schema: unknown = JSON.parse(readFileSync(CAMPAIGN_SCHEMA_URL, "utf8"));
  return {
    engineVersion: ENGINE_VERSION,
    schemaEngineVersion: schemaEngineVersion(schema) ?? "unknown",
    check(windowId, revision, document) {
      if (exited) return Promise.resolve(lost(revision, "The engine host is not running."));
      const id = nextId++;
      return new Promise((resolve) => {
        pending.set(id, { revision, resolve });
        const request: CheckRequest = { id, type: "check", windowId, revision, document };
        try {
          child.postMessage(request);
        } catch (error) {
          pending.delete(id);
          resolve(lost(revision, `The engine host could not be sent the document: ${error instanceof Error ? error.message : String(error)}`));
        }
      });
    },
    dispose() {
      child.kill();
    },
  };
}

function lost(revision: Revision, message: string): CheckResult {
  return { revision, findings: [{ stage: "internal", severity: "error", code: null, message, location: null }], reachability: null };
}

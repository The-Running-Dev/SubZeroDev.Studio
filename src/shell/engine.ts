// Keeps the engine host running. A host that dies is started again, and a check it lost is sent to the
// new one; a second death within a minute stops it, so a campaign that kills the host does not kill it
// forever in a loop. Stopped, every call answers at once as the host's loss does, until `restart`.
import type { EngineHost } from "../engine-host/client.js";
import { lost } from "../engine-host/client.js";

export const RESTART_WINDOW_MILLISECONDS = 60_000;

export interface RestartingEngineHost extends EngineHost {
  /** False once a second death within a minute stopped it, and after `dispose`. */
  readonly running: boolean;
  /** Starts a stopped host. A running one is left as it is. */
  restart(): void;
}

interface Generation {
  host: EngineHost;
  dead: boolean;
}

const NOT_RUNNING = "The engine host is not running.";
const UNAVAILABLE = { ok: false, error: { kind: "host-unavailable" } } as const;

export function restartingEngineHost(start: (onExit: () => void) => EngineHost, now: () => number): RestartingEngineHost {
  let current: Generation;
  let lastDeath: number | null = null;
  let stopped = false;
  let disposed = false;

  const launch = (): void => {
    const generation: Generation = { host: undefined as unknown as EngineHost, dead: false };
    current = generation;
    generation.host = start(() => died(generation));
  };
  const died = (generation: Generation): void => {
    generation.dead = true;
    if (disposed || generation !== current) return;
    const time = now();
    if (lastDeath !== null && time - lastDeath < RESTART_WINDOW_MILLISECONDS) {
      stopped = true;
      return;
    }
    lastDeath = time;
    launch();
  };
  launch();

  const running = (): boolean => !stopped && !disposed;
  return {
    get engineVersion() {
      return current.host.engineVersion;
    },
    get schemaEngineVersion() {
      return current.host.schemaEngineVersion;
    },
    get running() {
      return running();
    },
    async check(windowId, revision, document, included) {
      if (!running()) return lost(revision, NOT_RUNNING);
      const generation = current;
      const result = await generation.host.check(windowId, revision, document, included);
      // An answer that arrived before the host died resolved before its exit was seen: a dead
      // generation here means the answer is the loss. The new host gets it once.
      if (generation.dead && running() && current !== generation) return current.host.check(windowId, revision, document, included);
      return result;
    },
    startPlaytest(windowId, revision, document, included, seed) {
      return running() ? current.host.startPlaytest(windowId, revision, document, included, seed) : Promise.resolve(UNAVAILABLE);
    },
    playtestAct(windowId, actionId, params) {
      return running() ? current.host.playtestAct(windowId, actionId, params) : Promise.resolve(UNAVAILABLE);
    },
    playtestReport(windowId, report) {
      return running() ? current.host.playtestReport(windowId, report) : Promise.resolve(UNAVAILABLE);
    },
    playtestScript(windowId) {
      return running() ? current.host.playtestScript(windowId) : Promise.resolve(UNAVAILABLE);
    },
    stopPlaytest(windowId) {
      return running() ? current.host.stopPlaytest(windowId) : Promise.resolve();
    },
    restart() {
      if (disposed || !stopped) return;
      stopped = false;
      lastDeath = null;
      launch();
    },
    dispose() {
      disposed = true;
      current.host.dispose();
    },
  };
}

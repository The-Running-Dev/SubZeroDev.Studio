// The shell's side of a batch process: one process per batch, which it may kill at any time.
import { fileURLToPath } from "node:url";
import { utilityProcess } from "electron";
import type { BatchEvent, BatchRequest } from "../shared/contract.js";

export interface BatchProcess {
  kill(): void;
}

export type StartBatchProcess = (request: BatchRequest, skip: number, onEvent: (event: BatchEvent) => void, onExit: () => void) => BatchProcess;

export const startBatchProcess: StartBatchProcess = (request, skip, onEvent, onExit) => {
  const child = utilityProcess.fork(fileURLToPath(new URL("./process.js", import.meta.url)), [], { serviceName: "Studio experiment" });
  child.on("message", (event: BatchEvent) => onEvent(event));
  child.on("exit", () => onExit());
  child.postMessage({ request, skip });
  return {
    kill: () => {
      // Before it spawns, a process has nothing to kill yet and would go on to play the batch.
      if (child.pid === undefined) child.once("spawn", () => child.kill());
      else child.kill();
    },
  };
};

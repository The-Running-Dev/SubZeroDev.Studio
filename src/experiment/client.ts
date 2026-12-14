// The shell's side of a batch process: one process per batch, which it may kill at any time.
import { fileURLToPath } from "node:url";
import { utilityProcess } from "electron";
import type { BatchEvent, BatchRequest } from "../shared/contract.js";

export interface BatchProcess {
  kill(): void;
}

export type StartBatchProcess = (request: BatchRequest, onEvent: (event: BatchEvent) => void, onExit: () => void) => BatchProcess;

export const startBatchProcess: StartBatchProcess = (request, onEvent, onExit) => {
  const child = utilityProcess.fork(fileURLToPath(new URL("./process.js", import.meta.url)), [], { serviceName: "Studio experiment" });
  child.on("message", (event: BatchEvent) => onEvent(event));
  child.on("exit", () => onExit());
  child.postMessage(request);
  return {
    kill: () => {
      child.kill();
    },
  };
};

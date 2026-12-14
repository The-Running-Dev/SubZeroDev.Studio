// The batch's own process: it takes one request and posts the batch's events to the shell.
import type { BatchRequest } from "../shared/contract.js";
import { runBatch } from "./runner.js";

process.parentPort.once("message", (event) => {
  void runBatch(event.data as BatchRequest, (batchEvent) => process.parentPort.postMessage(batchEvent));
});

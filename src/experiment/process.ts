// The batch's own process: it takes one request, and how many of its runs to leave out, and posts the batch's events to the shell.
import type { BatchRequest } from "../shared/contract.js";
import { runBatch } from "./runner.js";

process.parentPort.once("message", (event) => {
  const { request, skip } = event.data as { request: BatchRequest; skip: number };
  void runBatch(request, (batchEvent) => process.parentPort.postMessage(batchEvent), skip);
});

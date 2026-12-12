// The engine host's own OS process, started by `utilityProcess.fork`. The schema is compiled once;
// requests are answered in the order they arrive, so one window's checks never overlap.
import { checkDocument, internalFinding } from "./check.js";
import type { CheckReply, CheckRequest } from "./protocol.js";
import { loadCampaignSchema } from "./schema.js";

const schema = loadCampaignSchema();

process.parentPort.on("message", (event) => {
  const request = event.data as CheckRequest;
  let reply: CheckReply;
  try {
    reply = { id: request.id, result: checkDocument(schema, request.revision, request.document) };
  } catch (error) {
    reply = { id: request.id, result: { revision: request.revision, findings: [internalFinding(error)], reachability: null } };
  }
  process.parentPort.postMessage(reply);
});

// The engine host's own OS process, started by `utilityProcess.fork`. The schema is compiled once.
// Requests are handled one at a time in the order they arrive, so one window's checks and playtest
// calls never overlap.
import { checkDocument, internalFinding } from "./check.js";
import { Playtests } from "./playtest.js";
import type { HostReply, HostRequest } from "./protocol.js";
import { loadCampaignSchema } from "./schema.js";

const schema = loadCampaignSchema();
const playtests = new Playtests();
let queue: Promise<void> = Promise.resolve();

process.parentPort.on("message", (event) => {
  const request = event.data as HostRequest;
  // A request that throws still gets a reply, and never stops the queue for the ones after it.
  queue = queue
    .then(() => answer(request))
    .catch((error: unknown) => failed(request, error))
    .then((reply) => process.parentPort.postMessage(reply));
});

function failed(request: HostRequest, error: unknown): HostReply {
  if (request.type === "check") {
    return { id: request.id, type: "check", result: { revision: request.revision, findings: [internalFinding(error)], reachability: null } };
  }
  if (request.type === "stop-playtest") return { id: request.id, type: "stopped" };
  const message = error instanceof Error ? error.message : String(error);
  return { id: request.id, type: "playtest", result: { ok: false, error: { kind: "engine-failed", message } } };
}

async function answer(request: HostRequest): Promise<HostReply> {
  switch (request.type) {
    case "check":
      return { id: request.id, type: "check", result: checkDocument(schema, request.revision, request.document, request.included) };
    case "start-playtest":
      return { id: request.id, type: "playtest", result: await playtests.start(request.windowId, request.revision, request.document, request.included, request.seed) };
    case "playtest-act":
      return { id: request.id, type: "playtest", result: await playtests.act(request.windowId, request.actionId, request.params) };
    case "playtest-report":
      return { id: request.id, type: "playtest", result: await playtests.report(request.windowId, request.report) };
    case "playtest-script":
      return { id: request.id, type: "script", result: playtests.script(request.windowId) };
    case "stop-playtest":
      playtests.stop(request.windowId);
      return { id: request.id, type: "stopped" };
  }
}

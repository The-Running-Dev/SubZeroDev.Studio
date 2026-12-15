// A model server for the tests: the OpenAI-compatible parts the assistant uses, on 127.0.0.1, answering as
// each test tells it to. CI has no model, so no automated test reaches a real one (S25.11 is by hand).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeAnswer =
  /** The answer text, streamed in pieces and finished with `stop` (or `finish`). */
  | { readonly content: string; readonly finish?: string; readonly done?: boolean }
  /** An answer that ends mid-way: the connection drops after the text. */
  | { readonly content: string; readonly drop: true }
  /** An HTTP error. */
  | { readonly status: number; readonly body: string }
  /** A redirect to somewhere else. */
  | { readonly redirectTo: string }
  /** Nothing is ever sent; the connection stays open until the client closes it. */
  | { readonly hang: true }
  /** The answer comes after a delay. */
  | { readonly after: number; readonly then: FakeAnswer };

export interface FakeRequest {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

export interface FakeModel {
  /** The address to give Studio: `http://127.0.0.1:<port>/v1`. */
  readonly address: string;
  readonly port: number;
  readonly requests: FakeRequest[];
  /** How many connections the client closed before the server finished answering. */
  readonly closedEarly: () => number;
  /** What the next question is answered with, and every one after it. */
  answer: FakeAnswer;
  models: string[];
  stop(): Promise<void>;
}

export interface FakeOptions {
  readonly models?: readonly string[];
  readonly answer?: FakeAnswer;
}

export async function startFakeModel(options: FakeOptions = {}): Promise<FakeModel> {
  const requests: FakeRequest[] = [];
  let early = 0;
  const sockets = new Set<import("node:net").Socket>();
  const model: FakeModel = {
    address: "",
    port: 0,
    requests,
    closedEarly: () => early,
    answer: options.answer ?? { content: JSON.stringify({ reply: "Done.", changes: [] }) },
    models: [...(options.models ?? ["fake-model:1b"])],
    stop: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
  const server: Server = createServer((request, response) => void handle(request, response));
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    requests.push({ method: request.method ?? "", url: request.url ?? "", body: text === "" ? null : (JSON.parse(text) as unknown) });
    let finished = false;
    response.on("finish", () => (finished = true));
    response.on("close", () => {
      if (!finished) early += 1;
    });
    if (request.method === "GET" && request.url === "/v1/models") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ object: "list", data: model.models.map((id) => ({ id, object: "model" })) }));
      return;
    }
    if (request.method === "POST" && request.url === "/v1/chat/completions") {
      await respond(model.answer, response);
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { message: "not found" } }));
  }

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return Object.assign(model, { address: `http://127.0.0.1:${port}/v1`, port });
}

async function respond(answer: FakeAnswer, response: ServerResponse): Promise<void> {
  if ("after" in answer) {
    await new Promise((resolve) => setTimeout(resolve, answer.after));
    if (response.destroyed) return;
    return respond(answer.then, response);
  }
  if ("hang" in answer) return;
  if ("redirectTo" in answer) {
    response.writeHead(307, { location: answer.redirectTo });
    response.end();
    return;
  }
  if ("status" in answer) {
    response.writeHead(answer.status, { "content-type": "application/json" });
    response.end(answer.body);
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  const pieces = answer.content.match(/[\s\S]{1,24}/g) ?? [];
  for (const piece of pieces) response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece }, finish_reason: null }] })}\n\n`);
  if ("drop" in answer) {
    // Long enough for the client to have the headers and the text before the connection goes.
    await new Promise((resolve) => setTimeout(resolve, 50));
    response.destroy();
    return;
  }
  response.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: answer.finish ?? "stop" }] })}\n\n`);
  if (answer.done !== false) response.write("data: [DONE]\n\n");
  response.end();
}

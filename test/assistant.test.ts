import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ask, checkAddress, listModels } from "../src/assistant/index.ts";
import type { AssistantNewScene, AssistantRequest } from "../src/shared/contract.ts";
import { startFakeModel, type FakeAnswer, type FakeModel } from "./fake-model.ts";

const request: AssistantRequest = {
  context: {
    campaignTitle: "Hollow Moon",
    scene: { id: "quarry-wave", text: "The wave comes.", choices: [{ id: "abandon", label: "Run", goto: "road" }] },
    targets: ["scene.text", "choice.abandon.label"],
    neighbours: [],
  },
  turns: [],
  message: "Make it darker",
};
const answerWith = (value: unknown): FakeAnswer => ({ content: JSON.stringify(value) });

const running: FakeModel[] = [];
const serve = async (...args: Parameters<typeof startFakeModel>): Promise<FakeModel> => {
  const model = await startFakeModel(...args);
  running.push(model);
  return model;
};
afterEach(async () => {
  await Promise.all(running.splice(0).map((model) => model.stop()));
});

describe("checkAddress", () => {
  it("S25.8: accepts http on 127.0.0.1, localhost and [::1], and refuses every other address", () => {
    for (const good of ["http://127.0.0.1:11434/v1", "http://localhost:1234/v1/", "http://[::1]:8080/v1", "http://127.0.0.1/v1"]) {
      expect(checkAddress(good).ok, good).toBe(true);
    }
    expect(checkAddress("http://localhost:1234/v1/")).toEqual({ ok: true, value: "http://localhost:1234/v1" });
    for (const bad of [
      "https://127.0.0.1:11434/v1",
      "http://192.168.1.5:11434/v1",
      "http://example.com/v1",
      "http://127.0.0.1.example.com/v1",
      "http://localhost.example.com/v1",
      "http://user:pass@127.0.0.1/v1",
      "http://0.0.0.0:11434/v1",
      "ftp://127.0.0.1/v1",
      "127.0.0.1:11434",
      "",
      "not an address",
    ]) {
      expect(checkAddress(bad), bad).toEqual({ ok: false, error: { kind: "not-local", what: "address" } });
    }
  });
});

describe("listModels", () => {
  it("S25.1: lists the models the server offers, leaving out cloud models", async () => {
    const server = await serve({ models: ["qwen2.5:7b", "gpt-oss:120b-cloud", "kimi:cloud", "llama3.2:3b"] });
    const listed = await listModels(server.address, new AbortController().signal);
    expect(listed).toEqual({ ok: true, value: ["qwen2.5:7b", "llama3.2:3b"] });
    expect(server.requests.map((each) => `${each.method} ${each.url}`)).toEqual(["GET /v1/models"]);
  });

  it("gives up on a server that accepts the connection and never answers", async () => {
    const silent = createServer();
    const sockets = new Set<import("node:net").Socket>();
    silent.on("connection", (socket) => sockets.add(socket));
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const address = `http://127.0.0.1:${(silent.address() as AddressInfo).port}/v1`;
    try {
      expect(await listModels(address, new AbortController().signal, { timeoutMs: 150 })).toEqual({ ok: false, error: { kind: "unreachable", address } });
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => silent.close(resolve));
    }
  });

  it("S25.10: names the address that did not answer", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));
    const address = `http://127.0.0.1:${port}/v1`;
    expect(await listModels(address, new AbortController().signal)).toEqual({ ok: false, error: { kind: "unreachable", address } });
  });

  it("S25.8: refuses a remote address without sending anything, and a redirect without following it", async () => {
    expect(await listModels("http://203.0.113.9:11434/v1", new AbortController().signal)).toEqual({ ok: false, error: { kind: "not-local", what: "address" } });
    const elsewhere = await serve();
    const refusing = createServer((_, response) => {
      response.writeHead(307, { location: `${elsewhere.address}/models` });
      response.end();
    });
    await new Promise<void>((resolve) => refusing.listen(0, "127.0.0.1", resolve));
    try {
      const address = `http://127.0.0.1:${(refusing.address() as AddressInfo).port}/v1`;
      expect(await listModels(address, new AbortController().signal)).toEqual({ ok: false, error: { kind: "not-local", what: "address" } });
      expect(elsewhere.requests).toEqual([]);
    } finally {
      await new Promise((resolve) => refusing.close(resolve));
    }
  });
});

describe("ask", () => {
  it("sends one streamed, schema-bound request of the context and message, and returns the reply", async () => {
    const reply = { reply: "Darker.", changes: [{ target: "scene.text", text: "The wave devours the quarry." }] };
    const server = await serve({ answer: answerWith(reply) });
    const asked = await ask({ address: server.address, model: "fake-model:1b" }, request, new AbortController().signal);
    expect(asked).toEqual({ ok: true, value: reply });
    expect(server.requests).toHaveLength(1);
    const sent = server.requests[0]!;
    expect(`${sent.method} ${sent.url}`).toBe("POST /v1/chat/completions");
    const body = sent.body as {
      model: string;
      stream: boolean;
      max_tokens: number;
      messages: { role: string; content: string }[];
      response_format: { type: string; json_schema: { schema: { properties: { changes: { items: { properties: { target: { enum: string[] } } } } } } } };
    };
    expect(body.model).toBe("fake-model:1b");
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBe(1024);
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.schema.properties.changes.items.properties.target.enum).toEqual(request.context.targets);
    expect(body.messages[0]!.role).toBe("system");
    expect(body.messages.at(-1)).toEqual({ role: "user", content: "Make it darker" });
    expect(JSON.stringify(body.messages)).toContain("The wave comes.");
  });

  it("S25.8: refuses a remote address, a cloud model and no model, sending nothing", async () => {
    const server = await serve();
    expect(await ask({ address: "http://203.0.113.9/v1", model: "m" }, request, new AbortController().signal)).toEqual({ ok: false, error: { kind: "not-local", what: "address" } });
    expect(await ask({ address: server.address, model: "gpt-oss:120b-cloud" }, request, new AbortController().signal)).toEqual({ ok: false, error: { kind: "not-local", what: "model" } });
    expect(await ask({ address: server.address, model: null }, request, new AbortController().signal)).toEqual({ ok: false, error: { kind: "no-model", model: null } });
    expect(server.requests).toEqual([]);
  });

  it("S25.8: does not follow a redirect", async () => {
    const elsewhere = await serve();
    const server = await serve({ answer: { redirectTo: `${elsewhere.address}/chat/completions` } });
    expect(await ask({ address: server.address, model: "m" }, request, new AbortController().signal)).toEqual({ ok: false, error: { kind: "not-local", what: "address" } });
    expect(elsewhere.requests).toEqual([]);
    expect(server.requests).toHaveLength(1);
  });

  it("S25.7: an answer cut short, not in the form, or naming an unlisted or repeated target proposes nothing", async () => {
    const server = await serve();
    const settings = { address: server.address, model: "m" };
    const cases: [FakeAnswer, string][] = [
      [{ content: '{"reply":"x","changes":[{"target":"scene.te', drop: true }, "cut-short"],
      [{ content: JSON.stringify({ reply: "x", changes: [] }), finish: "length" }, "cut-short"],
      [{ content: '{"reply":"x","changes":[', finish: "length" }, "cut-short"],
      [{ content: JSON.stringify({ reply: "x", changes: [] }), done: false, finish: "" }, "cut-short"],
      [{ content: "Sure! I made it darker." }, "not-in-form"],
      [answerWith(["a"]), "not-in-form"],
      [answerWith({ reply: 3, changes: [] }), "not-in-form"],
      [answerWith({ reply: "x" }), "not-in-form"],
      [answerWith({ reply: "x", changes: [{ target: "scene.text" }] }), "not-in-form"],
      [answerWith({ reply: "x", changes: [{ target: "scene.title", text: "y" }] }), "unknown-target"],
      [answerWith({ reply: "x", changes: [{ target: "scene.text", text: "a" }, { target: "scene.text", text: "b" }] }), "unknown-target"],
    ];
    for (const [answer, reason] of cases) {
      server.answer = answer;
      expect(await ask(settings, request, new AbortController().signal), JSON.stringify(answer)).toEqual({ ok: false, error: { kind: "bad-answer", reason } });
    }
  });

  it("names a model the server does not have, and passes on other server errors", async () => {
    const server = await serve({ answer: { status: 404, body: JSON.stringify({ error: { message: "model 'nope' not found", type: "not_found_error" } }) } });
    expect(await ask({ address: server.address, model: "nope" }, request, new AbortController().signal)).toEqual({ ok: false, error: { kind: "no-model", model: "nope" } });
    server.answer = { status: 500, body: JSON.stringify({ error: { message: "out of memory" } }) };
    expect(await ask({ address: server.address, model: "nope" }, request, new AbortController().signal)).toEqual({ ok: false, error: { kind: "server", status: 500, message: "out of memory" } });
  });

  it("S25.9: cancelling closes the connection and reports cancelled", async () => {
    const server = await serve({ answer: { hang: true } });
    const controller = new AbortController();
    const asked = ask({ address: server.address, model: "m" }, request, controller.signal);
    await expect.poll(() => server.requests.length).toBe(1);
    controller.abort();
    expect(await asked).toEqual({ ok: false, error: { kind: "cancelled" } });
    await expect.poll(() => server.closedEarly()).toBe(1);
  });

  it("gives up with timeout when nothing is received for the silence limit, and does not send again", async () => {
    const server = await serve({ answer: { hang: true } });
    const asked = await ask({ address: server.address, model: "m" }, request, new AbortController().signal, { silenceMs: 150 });
    expect(asked).toEqual({ ok: false, error: { kind: "timeout" } });
    expect(server.requests).toHaveLength(1);
  });

  it("S25.10: names the address that did not answer", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));
    const address = `http://127.0.0.1:${port}/v1`;
    expect(await ask({ address, model: "m" }, request, new AbortController().signal)).toEqual({ ok: false, error: { kind: "unreachable", address } });
  });
});

describe("ask with a new scene allowed (S28.2, S28.7, S28.8)", () => {
  const withPlaces: AssistantRequest = { ...request, context: { ...request.context, places: ["quarry-wave", "road", "start"] } };
  const scene = { label: "Search the well", text: "You lower the bucket.", next: [{ label: "Back", goto: "road" }] };
  interface Sent {
    messages: { role: string; content: string }[];
    response_format: { json_schema: { schema: { required: string[]; properties: Record<string, { type: string; maxItems?: number; items?: { properties: { next: { minItems: number; maxItems: number; items: { properties: { goto: { enum: string[] } } } } } } }> } } };
  }
  const lastBody = (server: FakeModel): Sent => server.requests.at(-1)!.body as Sent;

  it("S28.2: without places the format has no additions and the instructions are those of S27; with them the format requires at most one, whose gotos are the places", async () => {
    const server = await serve({ answer: answerWith({ reply: "Done.", changes: [] }) });
    const settings = { address: server.address, model: "m" };
    await ask(settings, request, new AbortController().signal);
    const off = lastBody(server);
    expect(Object.keys(off.response_format.json_schema.schema.properties)).toEqual(["reply", "changes"]);
    expect(off.response_format.json_schema.schema.required).toEqual(["reply", "changes"]);
    expect(JSON.stringify(off)).not.toContain("additions");
    expect(JSON.stringify(off)).not.toContain("places");

    server.answer = answerWith({ reply: "Done.", changes: [], additions: [] });
    await ask(settings, withPlaces, new AbortController().signal);
    const on = lastBody(server);
    expect(on.messages[0]!.content.startsWith(off.messages[0]!.content)).toBe(true);
    expect(on.messages[0]!.content.length).toBeGreaterThan(off.messages[0]!.content.length);
    const { properties, required } = on.response_format.json_schema.schema;
    expect(required).toEqual(["reply", "changes", "additions"]);
    expect(properties["additions"]?.maxItems).toBe(1);
    const next = properties["additions"]?.items?.properties.next;
    expect(next?.minItems).toBe(1);
    expect(next?.maxItems).toBe(3);
    expect(next?.items.properties.goto.enum).toEqual(["quarry-wave", "road", "start"]);
    expect(on.messages[1]!.content).toContain('"places":["quarry-wave","road","start"]');
  });

  it("S28.2: an answer with one addition is returned with it, and one with none or an empty list adds nothing", async () => {
    const server = await serve({ answer: answerWith({ reply: "Added.", changes: [], additions: [scene] }) });
    const settings = { address: server.address, model: "m" };
    expect(await ask(settings, withPlaces, new AbortController().signal)).toEqual({ ok: true, value: { reply: "Added.", changes: [], additions: [scene] } });
    server.answer = answerWith({ reply: "Nothing.", changes: [], additions: [] });
    expect(await ask(settings, withPlaces, new AbortController().signal)).toEqual({ ok: true, value: { reply: "Nothing.", changes: [] } });
    server.answer = answerWith({ reply: "Nothing.", changes: [] });
    expect(await ask(settings, withPlaces, new AbortController().signal)).toEqual({ ok: true, value: { reply: "Nothing.", changes: [] } });
  });

  it("S28.7: an addition when none was allowed, two, a goto that is not a place, no choices, four and an empty or blank text are not used", async () => {
    const server = await serve();
    const settings = { address: server.address, model: "m" };
    const one = { label: "On", goto: "road" };
    const cases: [unknown, AssistantRequest, string][] = [
      [scene, request, "unknown-target"],
      [[scene, scene], withPlaces, "not-in-form"],
      [{ ...scene, next: [{ label: "Away", goto: "cross" }] }, withPlaces, "unknown-target"],
      [{ ...scene, next: [] }, withPlaces, "not-in-form"],
      [{ ...scene, next: [one, one, one, one] }, withPlaces, "not-in-form"],
      [{ ...scene, text: "" }, withPlaces, "not-in-form"],
      [{ ...scene, text: "  \n" }, withPlaces, "not-in-form"],
      [{ ...scene, label: "" }, withPlaces, "not-in-form"],
      [{ ...scene, label: "   " }, withPlaces, "not-in-form"],
      [{ ...scene, next: [{ label: "", goto: "road" }] }, withPlaces, "not-in-form"],
      [{ ...scene, next: [{ label: " ", goto: "road" }] }, withPlaces, "not-in-form"],
      [{ label: "x", text: "y" }, withPlaces, "not-in-form"],
      [null, withPlaces, "not-in-form"],
      ["a scene", withPlaces, "not-in-form"],
    ];
    for (const [addition, asked, reason] of cases) {
      server.answer = answerWith({ reply: "x", changes: [], additions: Array.isArray(addition) && addition.length === 2 ? addition : [addition] });
      expect(await ask(settings, asked, new AbortController().signal), JSON.stringify(addition)).toEqual({ ok: false, error: { kind: "bad-answer", reason } });
    }
    server.answer = answerWith({ reply: "x", changes: [], additions: "a scene" });
    expect(await ask(settings, withPlaces, new AbortController().signal)).toEqual({ ok: false, error: { kind: "bad-answer", reason: "not-in-form" } });
  });

  it("S28.8: an earlier answer with an addition is sent whole, in the chat, whether or not this request lists places", async () => {
    const server = await serve({ answer: answerWith({ reply: "Shorter.", changes: [], additions: [scene] }) });
    const settings = { address: server.address, model: "m" };
    const earlier = { sceneId: "quarry-wave", message: "Add a scene.", answer: { reply: "Added.", changes: [], additions: [scene] } };
    for (const asked of [withPlaces, request]) {
      await ask(settings, { ...asked, turns: [earlier], message: "Make the new scene shorter." }, new AbortController().signal);
      const { messages } = lastBody(server);
      expect(messages.map((message) => message.role)).toEqual(["system", "user", "user", "assistant", "user"]);
      expect(JSON.parse(messages[3]!.content)).toEqual(earlier.answer);
      expect(messages[4]!.content).toBe("Make the new scene shorter.");
    }
  });
});

describe("ask with variables picked (S29.2, S29.7, S29.8)", () => {
  const variables = [
    { name: "gold", label: "Gold", type: "int" as const, min: 0 },
    { name: "weapon", type: "enum" as const, values: ["sword", "cleaver"] },
    { name: "cleared_road", type: "bool" as const },
  ];
  const withVariables: AssistantRequest = { ...request, context: { ...request.context, places: ["quarry-wave", "road"], variables } };
  const withPlaces: AssistantRequest = { ...request, context: { ...request.context, places: ["quarry-wave", "road"] } };
  const scene: AssistantNewScene = { label: "Pay for a drink", effects: [{ variable: "gold", change: "subtract", value: 15 }], text: "You pay.", next: [{ label: "Back", effects: [{ variable: "weapon", change: "set", value: "cleaver" }], goto: "road" }] };
  const bare = { label: "Search", text: "You look.", next: [{ label: "Back", goto: "road" }] };
  interface Form {
    anyOf?: { properties: Record<string, { enum?: unknown[]; type?: string; minimum?: number }> }[];
    maxItems?: number;
  }
  interface Sent {
    messages: { role: string; content: string }[];
    response_format: { json_schema: { schema: { properties: { additions: { items: { required: string[]; properties: Record<string, Form> & { next: { items: { required: string[]; properties: Record<string, Form> } } } } } } } } };
  }
  const lastBody = (server: FakeModel): Sent => server.requests.at(-1)!.body as Sent;

  it("S29.2: with variables the format allows three effects, in the forms of each variable's type, on the new choice and on each way on; the instructions say to give each once", async () => {
    const server = await serve({ answer: answerWith({ reply: "Nothing.", changes: [], additions: [] }) });
    const settings = { address: server.address, model: "m" };
    await ask(settings, withPlaces, new AbortController().signal);
    const off = lastBody(server);
    expect(JSON.stringify(off)).not.toContain("effects");
    await ask(settings, withVariables, new AbortController().signal);
    const on = lastBody(server);
    expect(on.messages[0]!.content.startsWith(off.messages[0]!.content)).toBe(true);
    expect(on.messages[0]!.content.length).toBeGreaterThan(off.messages[0]!.content.length);
    expect(on.messages[0]!.content).toMatch(/once/);
    const addition = on.response_format.json_schema.schema.properties.additions.items;
    expect(addition.required).toContain("effects");
    expect(addition.properties["effects"]?.maxItems).toBe(3);
    expect(addition.properties.next.items.required).toContain("effects");
    expect(addition.properties.next.items.properties["effects"]?.maxItems).toBe(3);
    const forms = (addition.properties["effects"] as unknown as { items: { anyOf: unknown } }).items.anyOf as { properties: Record<string, { enum?: unknown[]; type?: string; minimum?: number }> }[];
    expect(forms).toHaveLength(3);
    expect(forms[0]!.properties["variable"]!.enum).toEqual(["gold"]);
    expect(forms[0]!.properties["change"]!.enum).toEqual(["add", "subtract"]);
    expect(forms[0]!.properties["value"]).toMatchObject({ type: "integer", minimum: 1 });
    expect(forms[1]!.properties["change"]!.enum).toEqual(["set"]);
    expect(forms[1]!.properties["value"]!.enum).toEqual(["sword", "cleaver"]);
    expect(forms[2]!.properties["value"]!.type).toBe("boolean");
  });

  it("S29.2: an answer with effects is returned with them; with none, or an empty list, the addition has no effects field", async () => {
    const server = await serve({ answer: answerWith({ reply: "Added.", changes: [], additions: [scene] }) });
    const settings = { address: server.address, model: "m" };
    expect(await ask(settings, withVariables, new AbortController().signal)).toEqual({ ok: true, value: { reply: "Added.", changes: [], additions: [scene] } });
    server.answer = answerWith({ reply: "Added.", changes: [], additions: [{ ...bare, effects: [], next: [{ ...bare.next[0], effects: [] }] }] });
    expect(await ask(settings, withVariables, new AbortController().signal)).toEqual({ ok: true, value: { reply: "Added.", changes: [], additions: [bare] } });
  });

  it("S29.7: an effect with none picked, one on a variable not picked, four on a choice, and any wrong form or value, is not used", async () => {
    const server = await serve();
    const settings = { address: server.address, model: "m" };
    const gold = (value: unknown) => ({ variable: "gold", change: "add", value });
    const cases: [unknown[], AssistantRequest, string][] = [
      [[gold(1)], withPlaces, "unknown-target"],
      [[{ variable: "hp", change: "add", value: 1 }], withVariables, "unknown-target"],
      [[gold(1), gold(1), gold(1), gold(1)], withVariables, "not-in-form"],
      [[{ variable: "weapon", change: "add", value: 1 }], withVariables, "not-in-form"],
      [[{ variable: "gold", change: "set", value: 5 }], withVariables, "not-in-form"],
      [[gold(0)], withVariables, "not-in-form"],
      [[gold(-5)], withVariables, "not-in-form"],
      [[gold(2.5)], withVariables, "not-in-form"],
      [[gold(1e21)], withVariables, "not-in-form"],
      [[gold("15")], withVariables, "not-in-form"],
      [[{ variable: "weapon", change: "set", value: "banana" }], withVariables, "not-in-form"],
      [[{ variable: "cleared_road", change: "set", value: "true" }], withVariables, "not-in-form"],
    ];
    for (const [effects, asked, reason] of cases) {
      for (const where of ["own", "way"]) {
        const addition = where === "own" ? { ...bare, effects } : { ...bare, next: [{ ...bare.next[0], effects }] };
        server.answer = answerWith({ reply: "x", changes: [], additions: [addition] });
        expect(await ask(settings, asked, new AbortController().signal), `${where} ${JSON.stringify(effects)}`).toEqual({ ok: false, error: { kind: "bad-answer", reason } });
      }
    }
  });

  it("S29.8: an earlier answer with effects is sent whole in the chat, whether or not this request picks variables", async () => {
    const server = await serve({ answer: answerWith({ reply: "Shorter.", changes: [], additions: [scene] }) });
    const settings = { address: server.address, model: "m" };
    const earlier = { sceneId: "quarry-wave", message: "Add a scene.", answer: { reply: "Added.", changes: [], additions: [scene] } };
    for (const asked of [withVariables, withPlaces]) {
      await ask(settings, { ...asked, turns: [earlier], message: "Make it cost 20." }, new AbortController().signal);
      const { messages } = lastBody(server);
      expect(JSON.parse(messages[3]!.content)).toEqual(earlier.answer);
    }
  });
});

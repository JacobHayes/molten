// The native loop against a provider of our own for each wire API.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkConnection, createBackend, registerWire } from "./index.mjs";
import { bodyOf, fakeMcp, serve } from "./testing.mjs";

/** Write server-sent events. `events` are `[name, data]` or just data. */
function sse(response, events, { end = true } = {}) {
  if (!response.headersSent) response.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of events) {
    const [name, data] = Array.isArray(event) ? event : [null, event];
    response.write(`${name ? `event: ${name}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`);
  }
  if (end) response.end();
}

// What each wire API's provider sends for: some text, a call of `leave_note`, and an error in the stream.
const wires = {
  "anthropic-messages": {
    path: "/messages",
    signed: (request) => request.headers["x-api-key"] === "key-1",
    sawToolResult: (body) => body.messages.at(-1).content.find((c) => c.type === "tool_result")?.content,
    system: (body) => body.system,
    asked: (body) => body.messages.flatMap((m) => m.content).filter((c) => c.type === "text").map((c) => c.text),
    text: (words) => [
      ["message_start", { type: "message_start", message: { usage: { input_tokens: 5 } } }],
      ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
      ...words.map((w) => ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: w } }]),
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } }],
      ["message_stop", { type: "message_stop" }],
    ],
    call: [
      ["message_start", { type: "message_start", message: { usage: { input_tokens: 5 } } }],
      ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "call-1", name: "leave_note", input: {} } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{\"note\":" } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "\"hi\"}" } }],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      ["message_delta", { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 2 } }],
    ],
    error: [["error", { type: "error", error: { type: "overloaded_error", message: "too busy" } }]],
  },
  "openai-responses": {
    path: "/responses",
    signed: (request) => request.headers.authorization === "Bearer key-1",
    sawToolResult: (body) => body.input.find((i) => i.type === "function_call_output")?.output,
    system: (body) => body.instructions,
    asked: (body) => body.input.filter((i) => i.role).map((i) => i.content[0].text),
    text: (words) => [
      ...words.map((w) => ({ type: "response.output_text.delta", delta: w })),
      { type: "response.output_item.done", item: { type: "message", role: "assistant", content: [{ type: "output_text", text: words.join("") }] } },
      { type: "response.completed", response: { status: "completed", usage: { input_tokens: 5, output_tokens: 2 } } },
    ],
    call: [
      { type: "response.output_item.done", item: { type: "function_call", call_id: "call-1", name: "leave_note", arguments: "{\"note\":\"hi\"}" } },
      { type: "response.completed", response: { status: "completed", usage: { input_tokens: 5, output_tokens: 2 } } },
    ],
    error: [{ type: "response.failed", response: { error: { code: "server_error", message: "too busy" } } }],
  },
  "openai-completions": {
    path: "/chat/completions",
    signed: (request) => request.headers.authorization === "Bearer key-1",
    sawToolResult: (body) => body.messages.find((m) => m.role === "tool")?.content,
    system: (body) => body.messages.find((m) => m.role === "system")?.content,
    asked: (body) => body.messages.filter((m) => m.role !== "system" && m.role !== "tool" && m.content).map((m) => m.content),
    text: (words) => [
      ...words.map((w) => ({ choices: [{ index: 0, delta: { content: w } }] })),
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
      { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } },
      "[DONE]",
    ],
    call: [
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call-1", type: "function", function: { name: "leave_note", arguments: "{\"note\":" } }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: "\"hi\"}" } }] } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
      { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } },
      "[DONE]",
    ],
    error: [{ error: { message: "too busy" } }],
  },
};

/** A provider that answers each request with what `script(body, n, response)` gives, or lets it write the answer itself. */
async function provider(api, script) {
  const wire = wires[api];
  const bodies = [];
  const server = await serve(async (request, response) => {
    if (request.url === "/models") {
      if (!wire.signed(request)) { response.writeHead(401, { "Content-Type": "application/json" }); return response.end(JSON.stringify({ error: { message: "bad key" } })); }
      response.writeHead(200, { "Content-Type": "application/json" });
      return response.end(JSON.stringify({ data: [{ id: "model-a" }, { id: "model-b" }] }));
    }
    if (request.url !== wire.path) return response.writeHead(404).end();
    const body = await bodyOf(request);
    bodies.push(body);
    const events = await script(body, bodies.length, response);
    if (events) sse(response, events);
  });
  return { ...server, bodies, connection: { kind: "native", api, baseUrl: server.url, model: "model-a", secret: "key-1" } };
}

for (const [api, wire] of Object.entries(wires)) {
  test(`${api}: text comes in pieces and the run ends with all of it`, async () => {
    const p = await provider(api, () => wire.text(["Hel", "lo"]));
    const events = [];
    try {
      const result = await createBackend(p.connection).run({ system: "Be brief.", prompt: "hi", history: [{ role: "user", text: "before" }, { role: "assistant", text: "earlier" }], onEvent: (e) => events.push(e) });
      assert.equal(result.stopReason, "end_turn");
      assert.equal(result.text, "Hello");
      assert.deepEqual(result.usage, { inputTokens: 5, outputTokens: 2 });
      assert.deepEqual(events.filter((e) => e.type === "text").map((e) => e.text), ["Hel", "lo"]);
      assert.deepEqual(events.at(-1), { type: "stop", stopReason: "end_turn" });
      assert.equal(wire.system(p.bodies[0]), "Be brief.");
      assert.deepEqual(wire.asked(p.bodies[0]), ["before", "earlier", "hi"]);
      assert.equal(p.bodies[0].model, "model-a");
    } finally {
      await p.close();
    }
  });

  test(`${api}: a tool the model asks for is called and its answer goes back to the model`, async () => {
    const mcp = await fakeMcp({ receipt: "receipt-1" });
    const p = await provider(api, (body, n) => (n === 1 ? wire.call : wire.text(["done"])));
    const events = [];
    try {
      const result = await createBackend(p.connection).run({ prompt: "note it", mcpUrl: mcp.url, onEvent: (e) => events.push(e) });
      assert.equal(result.stopReason, "end_turn");
      assert.equal(result.text, "done");
      assert.deepEqual(mcp.calls, [{ name: "leave_note", arguments: { note: "hi" } }]);
      assert.equal(wire.sawToolResult(p.bodies[1]), "receipt-1");
      assert.equal(JSON.stringify(p.bodies[0]).includes("leave_note"), true);
      const call = events.find((e) => e.type === "tool_call");
      assert.deepEqual({ id: call.id, title: call.title, input: call.input }, { id: "call-1", title: "leave_note", input: { note: "hi" } });
      assert.deepEqual(events.find((e) => e.type === "tool_call_update"), { type: "tool_call_update", id: "call-1", status: "completed", output: "receipt-1" });
      assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 4 });
    } finally {
      await p.close();
      await mcp.close();
    }
  });

  test(`${api}: an error in the middle of the stream ends the run as an error with what came before`, async () => {
    const p = await provider(api, () => [...wire.text(["par", "tial"]).slice(0, api === "anthropic-messages" ? 4 : 2), ...wire.error]);
    try {
      const result = await createBackend(p.connection).run({ prompt: "hi" });
      assert.equal(result.stopReason, "error");
      assert.equal(result.text, "partial");
      assert.ok(result.error);
    } finally {
      await p.close();
    }
  });

  test(`${api}: a stream that breaks off, and a provider that refuses, are errors`, async () => {
    const p = await provider(api, (body, n, response) => {
      if (n === 1) return wire.text(["cut"]).slice(0, api === "anthropic-messages" ? 3 : 1);
      response.writeHead(429, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: { message: "slow down" } }));
      return null;
    });
    try {
      const backend = createBackend(p.connection);
      assert.equal((await backend.run({ prompt: "hi" })).stopReason, "error");
      const refused = await backend.run({ prompt: "hi" });
      assert.equal(refused.stopReason, "error");
      assert.ok(refused.error);
    } finally {
      await p.close();
    }
  });

  test(`${api}: aborting in the middle of an answer cancels the run`, async () => {
    const stop = new AbortController();
    const p = await provider(api, (body, n, response) => {
      sse(response, wire.text(["be", "gun"]).slice(0, api === "anthropic-messages" ? 3 : 1), { end: false });
      setTimeout(() => stop.abort(), 50);
      return null;
    });
    const events = [];
    try {
      const result = await createBackend(p.connection).run({ prompt: "hi", signal: stop.signal, onEvent: (e) => events.push(e) });
      assert.equal(result.stopReason, "cancelled");
      assert.deepEqual(events.at(-1), { type: "stop", stopReason: "cancelled" });
    } finally {
      await p.close();
    }
  });
}

test("a model that never stops asking for tools is stopped at the cap", async () => {
  const mcp = await fakeMcp();
  const p = await provider("openai-completions", () => wires["openai-completions"].call);
  try {
    const result = await createBackend({ ...p.connection, maxTurns: 3 }).run({ prompt: "loop", mcpUrl: mcp.url });
    assert.equal(result.stopReason, "max_turn_requests");
    assert.equal(p.bodies.length, 3);
  } finally {
    await p.close();
    await mcp.close();
  }
});

test("a tool that fails is told to the model, and the run goes on", async () => {
  const mcp = await fakeMcp();
  const wire = wires["openai-completions"];
  const other = JSON.parse(JSON.stringify(wire.call).replaceAll("leave_note", "no_such_tool"));
  const p = await provider("openai-completions", (body, n) => (n === 1 ? other : wire.text(["sorry"])));
  const events = [];
  try {
    const result = await createBackend(p.connection).run({ prompt: "x", mcpUrl: mcp.url, onEvent: (e) => events.push(e) });
    assert.equal(result.stopReason, "end_turn");
    assert.equal(events.find((e) => e.type === "tool_call_update").status, "failed");
  } finally {
    await p.close();
    await mcp.close();
  }
});

test("a turn's model overrides the connection's", async () => {
  const p = await provider("openai-responses", () => wires["openai-responses"].text(["ok"]));
  try {
    await createBackend(p.connection).run({ prompt: "hi", model: "model-b" });
    assert.equal(p.bodies[0].model, "model-b");
  } finally {
    await p.close();
  }
});

test("checking a native connection lists its models, and says when the key is not taken", async () => {
  const p = await provider("openai-completions", () => []);
  try {
    const good = await checkConnection(p.connection);
    assert.equal(good.ok, true);
    assert.deepEqual(good.models.map((m) => m.id), ["model-a", "model-b"]);
    const bad = await checkConnection({ ...p.connection, secret: "wrong" });
    assert.equal(bad.ok, false);
    assert.ok(bad.reason);
  } finally {
    await p.close();
  }
});

test("a wire API of one's own is one function", async () => {
  registerWire("test-echo", {
    stream: async ({ messages, onEvent }) => {
      const text = messages.at(-1).text.toUpperCase();
      onEvent({ type: "text", text });
      return { text, toolCalls: [], stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
  });
  const result = await createBackend({ kind: "native", api: "test-echo", baseUrl: "http://127.0.0.1:1", model: "m" }).run({ prompt: "hi" });
  assert.equal(result.text, "HI");
  assert.throws(() => createBackend({ kind: "native", api: "no-such-wire", model: "m" }));
});

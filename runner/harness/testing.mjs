// Stand-ins for tests: an MCP endpoint that speaks plain JSON-RPC over POST like the runner's gate, with one tool.
import { createServer } from "node:http";

/** Read a request's body as JSON. */
export async function bodyOf(request) {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  return raw ? JSON.parse(raw) : null;
}

/** Start `handler` on a port of its own on 127.0.0.1. Gives `{ url, close }`. */
export async function serve(handler) {
  const server = createServer(handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
  };
}

/**
 * An MCP endpoint with the tool `leave_note({ note })`, which answers with `receipt`. `calls` holds every
 * `tools/call` it got and `methods` every method.
 */
export async function fakeMcp({ receipt = "kept" } = {}) {
  const calls = [];
  const methods = [];
  const tools = [{ name: "leave_note", description: "Keep a short note. Answers with a receipt.", inputSchema: { type: "object", properties: { note: { type: "string" } }, required: ["note"] } }];
  const server = await serve(async (request, response) => {
    const answer = (status, body) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(body ? JSON.stringify(body) : ""); };
    if (request.method !== "POST") return answer(405, { error: "this path takes POST" });
    const message = await bodyOf(request);
    methods.push(message.method);
    const result = (value) => answer(200, { jsonrpc: "2.0", id: message.id, result: value });
    if (message.id === undefined) return answer(202);
    if (message.method === "initialize") return result({ protocolVersion: message.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } });
    if (message.method === "tools/list") return result({ tools });
    if (message.method === "tools/call") {
      calls.push(message.params);
      if (message.params.name !== "leave_note") return result({ content: [{ type: "text", text: "no such tool" }], isError: true });
      return result({ content: [{ type: "text", text: receipt }], isError: false });
    }
    answer(200, { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "no such method" } });
  });
  return { ...server, url: `${server.url}/t/secret`, calls, methods };
}

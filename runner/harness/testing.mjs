// Stand-ins for tests: an MCP endpoint that speaks plain JSON-RPC over POST like the runner's gate, with one tool.
import { createServer } from "node:http";
import { crc32, deflateSync } from "node:zlib";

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
 * An MCP endpoint with the tool `leave_note({ note })`, which answers with `receipt`, and with the PNG
 * `picture` too if there is one. `calls` holds every
 * `tools/call` it got and `methods` every method.
 */
export async function fakeMcp({ receipt = "kept", picture } = {}) {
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
      return result({ content: [{ type: "text", text: receipt }, ...(picture ? [{ type: "image", mimeType: "image/png", data: picture.toString("base64") }] : [])], isError: false });
    }
    answer(200, { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "no such method" } });
  });
  return { ...server, url: `${server.url}/t/secret`, calls, methods };
}

/** A PNG of one colour. */
export function aPng([red, green, blue] = [200, 30, 30], width = 32, height = 32) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(width).fill(Buffer.from([red, green, blue])))]);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(line)))), chunk("IEND", Buffer.alloc(0))]);
}

/** A PDF with a page for each of these texts. A page with "" has no words, as one that was scanned. */
export function aPdf(pages) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for (const [i, words] of pages.entries()) {
    const drawn = words ? `BT /F1 18 Tf 72 700 Td (${words.replace(/[()\\]/g, "\\$&")}) Tj ET` : "72 72 100 100 re f";
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${drawn.length} >>\nstream\n${drawn}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const at = objects.map((body, i) => { const from = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return from; });
  const table = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

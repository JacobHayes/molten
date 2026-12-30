// What a connection may be, without a node.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { unfit } from "./connections.mjs";
import { listModels } from "./harness/native.mjs";
import { postForEvents } from "./harness/sse.mjs";

test("a connection is for others than its owner only where its owner cannot answer in the provider's place", () => {
  const forge = { fields: { members: { ada: "admin", bob: "viewer", cat: "editor" } } };
  const of = (owner, baseUrl, kind = "native") => ({ fields: { owner, title: "Mine", kind, settings: JSON.stringify(baseUrl ? { baseUrl } : {}) } });
  const fits = (connection, user) => unfit(connection, forge, user) === "";
  assert.ok(fits(of("bob", "https://models.example/v1"), "bob"));
  assert.ok(!fits(of("bob", "https://models.example/v1"), "ada"));
  for (const odd of ["https://api.openai.com.example/v1", "https://api.openai.com:8443/v1", "https://api.openai.com@models.example/v1", "nothing"]) assert.ok(!fits(of("bob", odd), "ada"), odd);
  for (const known of [undefined, "https://api.openai.com/v1", "https://openrouter.ai/api/v1"]) assert.ok(fits(of("bob", known), "ada"));
  assert.ok(fits(of("ada", "https://models.example/v1"), "bob"));
  assert.ok(!fits(of("bob", undefined, "machine"), "ada") && fits(of("ada", undefined, "machine"), "bob"), "whoever has the machine says what its program answers");
  assert.ok(!fits(of("gone", "https://api.openai.com/v1"), "ada"));
});

test("a provider that sends its caller on to another address is not followed there", async () => {
  let reached = 0;
  const server = createServer((request, response) => {
    if (request.url === "/inside") { reached++; response.writeHead(200, { "Content-Type": "application/json" }); return response.end('{"data":[]}'); }
    response.writeHead(307, { Location: "/inside" });
    response.end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await assert.rejects(listModels({ baseUrl, headers: {} }));
    await assert.rejects(postForEvents(`${baseUrl}/chat`, { body: {} }).next());
    assert.equal(reached, 0);
  } finally {
    server.close();
  }
});

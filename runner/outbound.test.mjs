// Where requests to an address of a person's choosing go, with the kernel's own program and a stand-in for a provider.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { kernel } from "../cli/install.mjs";
import { open } from "./connections.mjs";
import { checkConnection, createBackend } from "./harness/index.mjs";
import { decide } from "./decide/index.mjs";
import { outbound } from "./outbound.mjs";

let dir, list, server, port, heard, answer;
const within = (forge = "home", program = join(kernel().bin, "temper-blood")) => outbound({ program, list }).within(forge);

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-outbound-"));
  list = join(dir, "list");
  server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    heard.push({ path: request.url, host: request.headers.host, body });
    answer(request, response);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  port = server.address().port;
});
beforeEach(() => { heard = []; writeFileSync(list, ""); answer = (_, response) => response.end('{"data":[{"id":"m-1"}]}'); });
after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });

test("a request goes to no address on this machine or its network, and carries a key only over TLS", async () => {
  for (const bad of [`http://127.0.0.1:${port}/v1`, `http://localhost:${port}/v1`, `http://2130706433:${port}/v1`, "https://127.0.0.1/v1", "https://10.10.10.6:8083/v1", "https://[::1]/v1", "https://[::ffff:10.0.0.1]/v1", "https://169.254.169.254/latest", "http://1.1.1.1/v1", "not an address"]) {
    await assert.rejects(within().judge(bad), bad);
    await assert.rejects(within().fetch(bad), bad);
  }
  await within().judge("https://1.1.1.1/v1");
  assert.deepEqual(heard, []);
});

test("what is listed is reached by the forge it is listed for, as soon as it is", async () => {
  writeFileSync(list, `127.0.0.1:${port} home\n`);
  const said = await within().fetch(`http://127.0.0.1:${port}/v1/models`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.deepEqual([said.status, await said.json(), heard[0].body], [200, { data: [{ id: "m-1" }] }, "{}"]);
  await assert.rejects(within("cabin").fetch(`http://127.0.0.1:${port}/v1/models`));
  assert.equal(heard.length, 1);
});

test("a request goes to the address that was judged, whatever the name says a moment later", async () => {
  // This name leads nowhere for whoever looks it up. Only the answer of the one who judged it says where it is.
  const judge = join(dir, "judge");
  writeFileSync(judge, `#!/bin/sh\necho '{"addresses":["127.0.0.1"],"listed":true}'\n`, { mode: 0o700 });
  const said = await within("home", judge).fetch(`http://turning.invalid:${port}/here`);
  assert.equal(said.status, 200);
  assert.deepEqual([heard[0].path, heard[0].host], ["/here", `turning.invalid:${port}`]);
});

test("an answer that sends its caller on is not followed", async () => {
  writeFileSync(list, `127.0.0.1:${port}\n`);
  answer = (_, response) => { response.writeHead(307, { Location: "/inside" }); response.end(); };
  await assert.rejects(within().fetch(`http://127.0.0.1:${port}/v1`));
  assert.deepEqual(heard.map((one) => one.path), ["/v1"]);
});

test("a request that is given up ends, also while its answer comes", async () => {
  writeFileSync(list, `127.0.0.1:${port}\n`);
  answer = (_, response) => { response.writeHead(200); response.write("a"); };
  const stop = new AbortController();
  const said = await within().fetch(`http://127.0.0.1:${port}/v1`, { signal: stop.signal });
  setTimeout(() => stop.abort(), 50);
  await assert.rejects(said.text());
  await assert.rejects(within().fetch(`http://127.0.0.1:${port}/v1`, { signal: stop.signal }));
  assert.equal(heard.length, 1);
});

test("everything that is asked of a person's provider goes that way", async () => {
  const row = (baseUrl, more = {}) => ({ id: "c-1", fields: { forge: "home", kind: "native", sealed: "x", settings: JSON.stringify({ api: "openai-completions", baseUrl, model: "m-1", ...more }) } });
  const opened = (one) => open(one, { sealing: { open: () => "a-key" }, allowed: new Set(["native"]), outbound: outbound({ program: join(kernel().bin, "temper-blood"), list }) });
  const at = `http://127.0.0.1:${port}/v1`;
  await assert.rejects(opened(row(at)));
  // One that was let when it was opened, and is not any more when it asks.
  writeFileSync(list, "127.0.0.1\n");
  const connection = await opened(row(at, { decide: "openrouter" }));
  assert.equal((await checkConnection(connection)).ok, true);
  const before = heard.length;
  assert.ok(before > 0);
  writeFileSync(list, "");
  assert.equal((await checkConnection(connection)).ok, false);
  assert.equal((await createBackend(connection).run({ prompt: "Hello", history: [] })).stopReason, "error");
  await assert.rejects(decide(connection, { state: "x", questions: { q: { type: "yes_no", ask: "Is it?" } } }));
  assert.equal(heard.length, before);
});

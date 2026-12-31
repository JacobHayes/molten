// A provider's key from the browser that seals it to the provider that is asked with it, on a real node and runner,
// with a stand-in for the provider: who has it on the way, and where it and the requests may go.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { root } from "../cli/install.mjs";
import { SYSTEM, startStack } from "../scripts/dev.mjs";
import { atNode } from "../system/address.mjs";
import { keyOf, pinOf, renewalOf, sealedFor } from "../system/keys.mjs";
import { seal } from "../system/sealing.mjs";
import { keeper, named } from "./keys.mjs";

const KEY = "sk-\"adas/own+key";
let dir, stack, server, at, heard, answer, keys;
const code = () => randomBytes(12).toString("hex");
const list = (...lines) => writeFileSync(join(dir, "outbound-allow"), lines.map((line) => `${line}\n`).join(""));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-keys-"));
  server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    heard.push({ path: request.url, key: request.headers.authorization, body });
    answer(request, response);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  at = `http://127.0.0.1:${server.address().port}`;
  list(new URL(at).host);
  stack = await startStack({ dataDir: dir, port: Number(process.env.QUICKSILVER_TEST_PORT ?? 18034), harness: join(root, "runner/harness/index.mjs") });
  keys = keeper({ node: stack.url.node, token: () => readFileSync(join(dir, "runner/own.token"), "utf8").trim() });
  await ask("POST", "Forge('home')/App.found", { title: "Home", name: "Ada" });
});
const speaks = (request, response) => {
  if (request.headers.authorization !== `Bearer ${KEY}`) { response.writeHead(401); return response.end("{}"); }
  if (request.url.endsWith("/models")) return response.end('{"data":[{"id":"m-1"}]}');
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  response.end('data: {"choices":[{"index":0,"delta":{"content":"Yes."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
};
beforeEach(() => { heard = []; answer = speaks; list(new URL(at).host); });
after(async () => {
  await stack?.stop();
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const ada = () => stack.token({ subject: "p-ada", roles: ["owner"], ttl: 3600 });
async function ask(method, path, body, token = ada()) {
  const said = await fetch(`${stack.url.node}${atNode("", SYSTEM)}/${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(method === "POST" ? { "Idempotency-Key": code() } : {}) }, body: body && JSON.stringify(body) });
  return { ...(await said.json().catch(() => ({}))), http: said.status };
}
const runnerToken = () => stack.token({ subject: "r", roles: ["runner"], ttl: 600 });
const vault = async () => (await ask("GET", "vault", undefined, runnerToken())).keys.map((key) => [key.handle, key.for]);
async function until(what, look, ms = 15_000) {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 50))) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
  }
}
/** Connect as a browser does, and answer with what the runner found. `sealedAs` is what the key is sealed for. */
async function connect(id, baseUrl, sealedAs = sealedFor(id, baseUrl)) {
  const to = await until("the node's key", async () => (await ask("GET", "Service('runner')")).fields?.sealing_key);
  const made = await ask("POST", `Connection('${id}')/App.add`, { forge: "home", title: id, settings: JSON.stringify({ api: "openai-completions", baseUrl, model: "m-1" }), sealed: seal(to, KEY, sealedAs) });
  assert.equal(made.http, 200, JSON.stringify(made));
  return JSON.parse(await until("the check", async () => (await ask("GET", `Connection('${id}')`)).fields.checked));
}

test("a key goes from the browser to the vault and from there to its provider, and nobody between has it", async () => {
  assert.equal((await connect("c1", `${at}/v1`)).ok, true);
  assert.deepEqual(await vault(), [[keyOf("c1"), at]]);
  const row = (await ask("GET", "Connection('c1')", undefined, runnerToken())).fields;
  assert.deepEqual([row.sealed, row.keyed], ["", true]);
  assert.ok(!JSON.stringify(row).includes("adas"));
  const id = code();
  await until("the Agent app", async () => (await ask("GET", "Forge('home')")).fields.apps.includes("agent"));
  await ask("POST", `Run('${id}')/App.start`, { forge: "home", app: "agent", thread: "t1", wide: false, text: "Well?", brief: "" });
  const run = await until("the run's end", async () => { const { fields } = await ask("GET", `Run('${id}')`); return ["Done", "Failed"].includes(fields.status) && fields; });
  assert.deepEqual([run.status, run.reply], ["Done", "Yes."]);
  // It is good for that address alone, whatever the settings say later, and a person writes and uses none.
  assert.equal((await keys.within("home")(`${at}/v1/models`, { headers: { Authorization: `Bearer ${named(keyOf("c1"))}` } })).status, 200);
  const before = heard.length;
  await assert.rejects(keys.within("home")(`${at.replace("127.0.0.1", "localhost")}/v1/models`, { headers: { Authorization: named(keyOf("c1")) } }));
  assert.equal((await fetch(`${stack.url.node}${atNode("", SYSTEM)}/send`, { method: "POST", headers: { Authorization: `Bearer ${ada()}`, "x-temper-send": JSON.stringify({ url: at }) } })).status, 403);
  assert.equal(heard.length, before);
  await ask("POST", "Connection('c1')/App.remove");
  await until("the key going too", async () => (await vault()).length === 0);
});

test("a key that was sealed for another connection or address is taken for none", async () => {
  for (const [id, sealedAs] of [["c2", sealedFor("c3", at)], ["c4", sealedFor("c4", "https://example.com")]]) {
    const said = await connect(id, `${at}/v1`, sealedAs);
    assert.equal(said.ok, false);
    assert.notEqual(said.reason, "");
  }
  assert.deepEqual([heard, await vault()], [[], []]);
  assert.notEqual(keyOf("a-b"), keyOf("a_b"));
  assert.notEqual(keyOf("a_renewal"), renewalOf("a"));
});

test("a request goes to no address on this machine or its network unless it is listed, for that forge", async () => {
  list(`${new URL(at).host} home`);
  assert.equal((await keys.within("home")(`${at}/v1`, { method: "POST", body: "é{}" })).status, 401);
  assert.equal(heard[0].body, "é{}");
  await assert.rejects(keys.within("cabin")(`${at}/v1`));
  for (const bad of ["https://127.0.0.1/v1", "https://10.10.10.6:8083/v1", "https://169.254.169.254/latest", "http://1.1.1.1/v1", "not an address"]) await assert.rejects(keys.within("home")(bad), bad);
  assert.equal(heard.length, 1);
});

test("an answer comes as it is written, is not followed elsewhere, and ends when it is given up", async () => {
  answer = (_, response) => { response.writeHead(307, { Location: "/inside" }); response.end(); };
  await assert.rejects(keys.within("home")(`${at}/v1`));
  assert.deepEqual(heard.map((one) => one.path), ["/v1"]);
  let gone = false;
  answer = (_, response) => { response.on("close", () => { gone = true; }); response.writeHead(200); response.write("first"); };
  const stop = new AbortController();
  const said = await keys.within("home")(`${at}/v1`, { signal: stop.signal });
  const reader = said.body.getReader();
  assert.equal(Buffer.from((await reader.read()).value).toString(), "first");
  stop.abort();
  await assert.rejects(reader.read());
  await until("the provider being hung up on", () => gone);
});

test("a key that the runner puts in itself goes over the one before it, and is written into a form where it is named", async () => {
  const handle = renewalOf("c9");
  for (const secret of ["one", "t&wo"]) await keys.put(handle, secret, at);
  answer = (_, response) => response.end("{}");
  await keys.within("home")(`${at}/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `a=1&t=${named(handle)}`, fill: true });
  assert.equal(new URLSearchParams(heard[0].body).get("t"), "t&wo");
  await keys.forget("c9");
  assert.deepEqual(await vault(), []);
});

test("a connection that is removed leaves no key, whoever put it there and whenever", async () => {
  // Another program puts one there that the runner did not hear of: `keys` is not the runner's own keeper.
  await connect("c10", `${at}/v1`);
  for (const handle of [keyOf("c10"), renewalOf("c10")]) await keys.put(handle, "moved here", at);
  await ask("POST", "Connection('c10')/App.remove");
  await until("both keys going", async () => (await vault()).length === 0);
  // One that is on its way there while its connection goes.
  const coming = keys.put(keyOf("c11"), "late", at);
  await new Promise((done) => setImmediate(done));
  await Promise.all([coming, keys.forget("c11")]);
  assert.deepEqual(await vault(), []);
  await assert.rejects(keys.put(renewalOf("c11"), "later", at));
  await assert.rejects(keys.take("c11", "sealed", at));
  assert.deepEqual(await vault(), []);
});

test("what cannot be sent says so before it is, and a node that is away is no refusal of the provider's", async () => {
  await assert.rejects(keys.within("home")(`${at}/v1`, { method: "POST", body: "x".repeat(32 * 1024 * 1024 + 1) }), /MB/);
  assert.deepEqual(heard, []);
  const away = await keeper({ node: "http://127.0.0.1:9", token: () => "t" }).within("home")(`${at}/v1`).then(() => null, (error) => error);
  assert.equal(away.code, undefined);
  for (const bad of ["localhost:11434/v1", "api.example.com/v1", ""]) assert.throws(() => pinOf(bad));
  assert.equal(pinOf("https://API.example.com:443/v1"), "https://api.example.com");
});

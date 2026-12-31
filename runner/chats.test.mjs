// Who reads the runs of a chat, and who pays, while things change and fail around the runner. The runner is in this
// process and reaches a real node through a stand-in for the gateway, which can hold a request or fail it.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import * as harness from "../e2e/stub-harness.mjs";
import { startStack } from "../scripts/dev.mjs";
import { atNode, SYSTEM } from "../system/address.mjs";
import { sealedFor } from "../system/keys.mjs";
import { seal } from "../system/sealing.mjs";
import { startRunner } from "./runner.mjs";

const PORT = Number(process.env.QUICKSILVER_TEST_PORT ?? 18034);
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let stack, dir, front, runner, ada, bob, asRunner;
/** Asked of each request of the runner's before it is passed on: a status that it answers is given instead. */
const lets = () => undefined;
let meddle = lets;
beforeEach(() => { meddle = lets; });

async function ask(token, method, path, body) {
  const headers = { Authorization: `Bearer ${token}`, ...(method === "POST" ? { "Idempotency-Key": code() } : {}) };
  const answer = await fetch(`${stack.url.node}${atNode("", SYSTEM)}/${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const read = (who, record, id) => ask(who, "GET", `${record}('${id}')`);
async function move(who, record, id, name, input = {}) {
  const said = await ask(who, "POST", `${record}('${id}')/App.${name}`, input);
  assert.equal(said.http, 200, JSON.stringify(said));
  return said;
}
async function until(what, look, ms = 10_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(25);
  }
}
const reads = async (who, id) => (await read(who, "Run", id)).http === 200;
const share = (id, users) => move(ada, "Chat", id, "share", { readers: [], users });
async function chat(users = []) {
  const id = code();
  await move(ada, "Chat", id, "open", { forge: "home", app: "chores" });
  if (users.length > 0) await share(id, users);
  return id;
}
/** Start a run in a chat and wait for how it ends: its id and its fields. */
async function run(who, thread) {
  const id = code();
  await move(who, "Run", id, "start", { forge: "home", app: "chores", thread, shared: who === bob, wide: false, brief: "", text: "Who pays?" });
  return until("the run's end", async () => {
    const { fields } = await read(asRunner, "Run", id);
    return fields.status === "Done" || fields.status === "Failed" ? { id, ...fields } : null;
  });
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-chats-"));
  stack = await startStack({ dataDir: dir, port: PORT, harness: "none", templates: dir, tender: false });
  front = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const instead = await meddle(request.method, decodeURIComponent(request.url));
    if (instead) return response.writeHead(instead, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "not now" }));
    const { host, connection, "content-length": _, ...headers } = request.headers;
    const answer = await fetch(`${stack.url.gateway}${request.url}`, { method: request.method, headers, body: body || undefined }).catch(() => null);
    if (!answer) return response.destroy();
    response.writeHead(answer.status, { "Content-Type": "application/json" }).end(await answer.text());
  });
  await new Promise((done) => front.listen(PORT + 4, "127.0.0.1", done));
  [ada, bob] = ["p-ada", "p-bob"].map((subject) => stack.token({ subject, ttl: 3600 }));
  asRunner = stack.token({ subject: "quicksilver-runner", roles: ["runner"], ttl: 3600 });
  await move(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  await move(ada, "Forge", "home", "found", { title: "Home", name: "Ada" });
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "participant" });
  await move(bob, "Forge", "home", "join", { code: invite, name: "Bob" });
  const built = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken("home")}`, "Idempotency-Key": code() }, body: readFileSync(resolve(import.meta.dirname, "../apps/chores/chores.blood"), "utf8") });
  assert.equal(built.status, 200);
  await until("the app coming in", async () => (await read(ada, "Forge", "home")).fields.apps.includes("chores"));
  runner = await startRunner({ gateway: `http://127.0.0.1:${PORT + 4}`, node: stack.url.node, mcp: stack.url.mcp, port: PORT + 3, tokens: { own: () => asRunner, agents: () => "" }, harness });
  const key = await until("the runner saying what it offers", async () => (await read(ada, "Service", "runner")).fields?.sealing_key);
  for (const [who, id] of [[ada, "ka"], [bob, "kb"]]) await move(who, "Connection", id, "add", { forge: "home", title: id, settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://example.com/v1", model: "stub-1" }), sealed: seal(key, "secret", sealedFor(id, "https://example.com")) });
});
after(async () => {
  await runner?.stop();
  front?.closeAllConnections();
  front?.close();
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

test("who is taken off a chat while a run of it starts does not read that run, and who is let in does", async () => {
  for (const [first, then] of [[["p-bob"], []], [[], ["p-bob"]]]) {
    const thread = await chat(first);
    let changing = null;
    meddle = async (method, url) => { if (url.endsWith("/App.take")) await (changing ??= share(thread, then).then(() => sleep(200))); };
    const { id, status } = await run(ada, thread);
    assert.equal(status, "Done");
    assert.ok(changing);
    await until("the run being shown to who is in the chat now", async () => (await reads(bob, id)) === then.length > 0);
    await sleep(300);
    assert.equal(await reads(bob, id), then.length > 0, "and it stays so");
  }
});

test("a chat that cannot be read for a moment is read again, and one that cannot be read at all sends nothing to a model", async () => {
  const thread = await chat(["p-bob"]);
  let failed = 0;
  const away = (times) => { failed = 0; meddle = (method, url) => (method === "GET" && url.includes(`Chat('${thread}')`) && failed++ < times ? 503 : undefined); };
  away(2);
  const answered = await run(bob, thread);
  assert.deepEqual([answered.status, answered.payer, failed > 2], ["Done", "p-ada", true], "it is the chat's still, and not one that its user pays for");
  away(Infinity);
  const not = await run(bob, thread);
  assert.deepEqual([not.status, not.connection, not.payer], ["Failed", "", ""]);
});

test("a run is answered though who reads it could not be written, and that is written a moment later", async () => {
  const thread = await chat(["p-bob"]);
  let failed = 0;
  meddle = (method, url) => (url.endsWith("/App.show") && failed++ < 2 ? 503 : undefined);
  const { id, status } = await run(ada, thread);
  assert.equal(status, "Done");
  await until("the run being shown", () => reads(bob, id));
  assert.ok(failed > 2);
});

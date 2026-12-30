// Runs from asking to answer on a real kernel, gateway and connector, with the Blood runner in place of the JavaScript
// one: `node --test runner-blood/`. The models are the fake agent program and a provider of our own, and the data is
// in a folder that goes at the end.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { bodyOf, serve } from "../runner/harness/testing.mjs";
import { sealingKey } from "../runner/sealing.mjs";
import { SYSTEM, startStack } from "../scripts/dev.mjs";
import { atNode } from "../system/address.mjs";
import { program } from "./testing.mjs";

const code = () => randomBytes(12).toString("hex");
const agent = resolve(import.meta.dirname, "../runner/harness/fake-agent.mjs");
let dir, stack, runner, provider, key, ada, bob;
/** What the provider was sent as the caller's key, last. */
let authorized;
let log = "";
/** What the provider does with a request: its messages and the response. */
let model = () => {};

const person = (subject) => ({ own: stack.token({ subject, ttl: 3600 }), home: stack.token({ subject, tenant: "home", ttl: 3600 }) });
async function call(who, method, path, body, app = SYSTEM) {
  const headers = { Authorization: `Bearer ${app === SYSTEM ? who.own : who.home}` };
  if (method === "POST") headers["Idempotency-Key"] = code();
  const answer = await fetch(`${stack.url.node}${atNode(app === SYSTEM ? "" : "home", app)}/${path}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
async function move(who, record, id, name, input = {}) {
  const said = await call(who, "POST", `${record}('${id}')/App.${name}`, input);
  assert.equal(said.http, 200, JSON.stringify(said));
  return said;
}
const read = async (who, record, id) => (await call(who, "GET", `${record}('${id}')`)).fields;
async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen:\n${log}`);
    await sleep(50);
  }
}
async function ask(who, text, more = {}) {
  const id = code();
  await move(who, "Run", id, "start", { forge: "home", app: "chores", thread: "main", wide: false, text, brief: "", ...more });
  return id;
}
const over = (who, id) => until("the run's end", async () => { const now = await read(who, "Run", id); return ["Done", "Failed"].includes(now.status) && now; });

const say = (response, delta, finish_reason = null) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
const answer = (response, words) => { say(response, { content: words }, "stop"); response.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 11, completion_tokens: 2 } })}\n\n`); };
const tool = (response, name, args) => { say(response, { tool_calls: [{ index: 0, id: code(), function: { name, arguments: JSON.stringify(args) } }] }, "tool_calls"); response.end(); };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-runner-blood-"));
  stack = await startStack({ dataDir: dir, port: Number(process.env.MOLTEN_TEST_PORT ?? 18080), harness: "none", tender: false });
  provider = await serve(async (request, response) => {
    authorized = request.headers.authorization;
    const { messages } = await bodyOf(request);
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    await model(messages, response);
  });
  key = sealingKey(join(dir, "runner/sealing.seed"));
  runner = spawn(program(), ["serve"], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, MOLTEN_GATEWAY: stack.url.gateway, MOLTEN_MCP: stack.url.mcp, MOLTEN_RUNNER_TOKENS: join(dir, "runner"), MOLTEN_RUNNER_KEY: join(dir, "runner/sealing.seed"), MOLTEN_ALLOW_LOCAL_PROVIDERS: "1" } });
  runner.stderr.on("data", (said) => { log += said; });

  [ada, bob] = [person("p-ada"), person("p-bob")];
  await move(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  await until("the owner's grant", async () => (await call(ada, "POST", "Forge('home')/App.found", { title: "Home", name: "Ada" })).http === 200);
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "viewer" });
  await move(bob, "Forge", "home", "join", { code: invite, name: "Bob" });
  const built = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken("home")}`, "Idempotency-Key": code() }, body: readFileSync(resolve(import.meta.dirname, "../apps/chores/chores.blood"), "utf8") });
  assert.equal(built.status, 200);
  await until("the forge's list reaching the app", async () => (await call(ada, "POST", "Chore('c1')/App.add", { title: "Bins" }, "chores")).http === 200);
});
after(async () => {
  if (runner && runner.exitCode === null) { runner.kill("SIGKILL"); }
  await provider?.close();
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

test("a run without a connection is taken up and ended with why", async () => {
  const said = await over(ada, await ask(ada, "Hello?"));
  assert.equal(said.status, "Failed");
  assert.notEqual(said.reply, "");
  await move(ada, "Connection", "ka", "add", { forge: "home", title: "Ours", settings: JSON.stringify({ api: "openai-completions", baseUrl: provider.url, model: "m-1" }), sealed: key.seal("sk-ours", "ka") });
});

test("what a model writes shows in the run while it writes, and is its answer at the end", async () => {
  model = async (_, response) => { for (const piece of ["One. ", "Two. ", "Three. "]) { say(response, { content: piece }); await sleep(900); } answer(response, "Four."); };
  const id = await ask(ada, "Count");
  await until("the first words in the run", async () => { const now = await read(ada, "Run", id); return now.status === "Running" && now.reply.startsWith("One."); });
  const said = await over(ada, id);
  assert.deepEqual([said.status, said.reply, said.connection, said.model, said.tokens_in, said.tokens_out], ["Done", "One. Two. Three. Four.", "ka", "m-1", 11, 2]);
  assert.equal(authorized, "Bearer sk-ours", "the key that was sealed in a browser goes to the provider");
  assert.ok((await until("the tally", async () => (await read(ada, "Forge", "home")).used.chores)) >= 13);
});

test("a tool call acts as whoever asked, is a step of the run, and is held to the run's app", async () => {
  model = (messages, response) => {
    const last = messages.at(-1);
    if (last.role === "tool") return answer(response, "Did it.");
    say(response, { content: "Let me add it." });
    tool(response, "use_app", { app: last.content === "elsewhere" ? "ledger" : "chores", thing: "Chore", move: "add", id: code(), input: { title: last.content } });
  };
  const said = await over(ada, await ask(ada, "Dishes"));
  assert.deepEqual([said.status, said.reply], ["Done", "Did it."], said.reply);
  assert.deepEqual(said.steps.map((s) => [s.tool, s.app, s.outcome]), [["", "", "ok"], ["use_app", "chores", "ok"]]);
  const chores = await call(ada, "GET", "Chore?$top=50", undefined, "chores");
  assert.ok(chores.rows.some((row) => row.fields.title === "Dishes"));
  assert.equal((await over(ada, await ask(ada, "elsewhere"))).steps.at(-1).outcome, "refused");
  await move(ada, "Connection", "ka", "lend", { lent: true });
  await move(ada, "Forge", "home", "use_connection", { connection: "ka" });
  assert.equal((await over(bob, await ask(bob, "Windows"))).steps.at(-1).outcome, "refused", "a viewer's agent adds nothing");
});

test("an agent program answers a run over ACP, with the tools of the run", async () => {
  await move(ada, "Connection", "kp", "add_on_host", { forge: "home", kind: "acp", title: "Program", settings: JSON.stringify({ command: process.execPath, args: [agent], env: { FAKE_AGENT: "{\"http\":true}" } }), sealed: "" });
  await move(ada, "Forge", "home", "prefer", { connection: "kp" });
  const said = await over(ada, await ask(ada, "Hello", { thread: "program" }));
  await move(ada, "Forge", "home", "prefer", { connection: "ka" });
  assert.equal(said.status, "Done", said.reply);
  const report = JSON.parse(said.reply);
  assert.deepEqual([report.moltenTool, report.ownTool, report.transport], ["yes", "no", "http"]);
});

test("runs of different chats go on side by side, and one chat's take turns and remember", async () => {
  let now = 0, most = 0;
  const heard = [];
  model = async (messages, response) => { most = Math.max(most, ++now); heard.push(messages.filter((m) => m.role !== "system").map((m) => m.content)); await sleep(700); now--; answer(response, `re ${messages.at(-1).content}`); };
  const ids = [await ask(ada, "a", { thread: "t1" }), await ask(ada, "b", { thread: "t2" }), await ask(ada, "c", { thread: "t1" })];
  const all = await Promise.all(ids.map((id) => over(ada, id)));
  assert.deepEqual(all.map((run) => run.reply), ["re a", "re b", "re c"]);
  assert.equal(most, 2);
  assert.deepEqual(heard.at(-1), ["a", "re a", "c"]);
});

test("a run that its user stops hangs up on the model, and the runner goes when it is told to", async () => {
  let hungUp = false;
  model = (_, response) => { response.on("close", () => { hungUp = true; }); say(response, { content: "Well" }); };
  const id = await ask(ada, "Think");
  await until("the run going on", async () => (await read(ada, "Run", id)).status === "Running" && !hungUp);
  await move(ada, "Run", id, "stop");
  await until("the runner hanging up", () => hungUp, 5000);
  model = (_, response) => answer(response, "Still here.");
  assert.equal((await over(ada, await ask(ada, "And now?"))).reply, "Still here.");
  const from = Date.now();
  runner.kill("SIGTERM");
  await until("the runner's end", () => runner.exitCode !== null);
  assert.equal(runner.exitCode, 0, log);
  assert.ok(Date.now() - from < 3000, "it did not wait for its long request to come back");
});

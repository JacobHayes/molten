// Model runs from asking to answer, on a real node, gateway and steward, with a harness that stands in for a model.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { SYSTEM, startStack } from "../scripts/dev.mjs";
import { pick, reachable } from "./connections.mjs";
import { seal, sealingKey } from "./sealing.mjs";

let stack, dir;
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-runs-"));
  stack = await startStack({ dataDir: dir, port: Number(process.env.MOLTEN_TEST_PORT ?? 18033), harness: resolve(import.meta.dirname, "../e2e/stub-harness.mjs") });
});
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

const person = (subject) => stack.token({ subject });
async function ask(token, method, path, body, app = SYSTEM) {
  const headers = { Authorization: `Bearer ${token}` };
  if (method === "POST") headers["Idempotency-Key"] = code();
  const answer = await fetch(`${stack.url.node}/automatons/${app}/${path}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const move = (token, record, id, name, input = {}) => ask(token, "POST", `${record}('${id}')/App.${name}`, input);
const read = (token, record, id) => ask(token, "GET", `${record}('${id}')`);

async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

/** Ask a run as somebody and wait for how it ends. */
async function run(who, input) {
  const id = code();
  const asked = await move(who, "Run", id, "ask", { forge: "home", app: "chores", thread: "main", wide: true, brief: "", ...input });
  assert.equal(asked.http, 200, JSON.stringify(asked));
  return until("the run's end", async () => {
    const now = await read(who, "Run", id);
    return now.fields.status === "Done" || now.fields.status === "Failed" ? now.fields : null;
  });
}

/** A connection of somebody's own, with its secret sealed as a browser seals it. */
async function connect(who, id, secret, model = "stub-1") {
  const service = await until("the runner saying what it offers", async () => (await read(who, "Service", "runner")).fields?.sealing_key && (await read(who, "Service", "runner")).fields);
  const sealed = await seal(JSON.parse(service.sealing_key), secret, id);
  assert.ok(!sealed.includes(secret));
  const made = await move(who, "Connection", id, "add", { forge: "home", title: `${id}`, settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://example.com/v1", model }), sealed });
  assert.equal(made.http, 200, JSON.stringify(made));
}

let ada, bob;

test("a forge's people are the people of an app that an agent builds in it, with the roles they have there", async () => {
  ada = person("p-ada");
  bob = person("p-bob");
  await move(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  await until("the owner's grant", async () => (await move(ada, "Forge", "home", "found", { title: "Home", name: "Ada" })).http === 200);
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "viewer" });
  await move(bob, "Forge", "home", "join", { code: invite, name: "Bob" });

  const refusedRun = await run(ada, { text: "Build me a chores app" });
  assert.equal(refusedRun.status, "Failed", "an app that is not in the forge asks for nothing");

  // The first app comes in from outside, as the install's owner may have it: built by an agent of their own.
  const built = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken()}`, "Idempotency-Key": code() }, body: (await import("node:fs")).readFileSync(resolve(import.meta.dirname, "../apps/chores/chores.blood"), "utf8") });
  assert.equal(built.status, 200);
  await move(ada, "Forge", "home", "offer", { app: "chores" });
  await move(ada, "Forge", "home", "add_app", { app: "chores" });
  // Tokens say who somebody is and nothing of their role: the node reads it from the forge's list.
  const asAda = stack.token({ subject: "p-ada" });
  await until("the forge's list reaching the app", async () => (await ask(asAda, "POST", `Chore('c1')/App.add`, { title: "Bins" }, "chores")).http === 200);
  assert.equal((await ask(bob, "GET", "Chore('c1')", undefined, "chores")).fields.title, "Bins", "a viewer reads");
  assert.notEqual((await ask(bob, "POST", `Chore('c2')/App.add`, { title: "Mine" }, "chores")).http, 200, "and adds nothing");
  assert.notEqual((await ask(person("p-eve"), "GET", "Chore('c1')", undefined, "chores")).http, 200, "somebody outside the forge reads nothing");
  await move(ada, "Forge", "home", "set_role", { who: "p-bob", role: "editor" });
  assert.equal((await ask(bob, "POST", `Chore('c2')/App.add`, { title: "Mine" }, "chores")).http, 200, "a new role counts at the next request");
  await move(ada, "Forge", "home", "set_role", { who: "p-bob", role: "viewer" });
});

test("a run is refused without a provider, uses its asker's own connection, and a lent one only once an admin says so", async () => {
  assert.match((await run(ada, { text: "Who pays?", wide: false })).reply, /No provider connected/);

  await connect(ada, "ka", "adas-secret", "stub-1");
  const mine = await run(ada, { text: "Who pays?", wide: false });
  assert.equal(mine.status, "Done");
  assert.match(mine.reply, /stub-1, key adas-secret/, "the runner unsealed what the browser sealed");
  assert.equal(mine.connection, "ka");
  assert.ok(mine.tokens_in > 0 && mine.tokens_out > 0);
  assert.ok((await read(ada, "Forge", "home")).fields.used.chores > 0, "what a run used is counted for its app in the forge");

  assert.match((await run(bob, { text: "Who pays?", wide: false })).reply, /No provider connected/, "nobody's connection pays for somebody else");
  await move(ada, "Connection", "ka", "lend", { lent: true });
  assert.match((await run(bob, { text: "Who pays?", wide: false })).reply, /No provider connected/, "lending alone shares nothing: an admin picks it for the forge");
  await move(ada, "Forge", "home", "use_connection", { connection: "ka" });
  assert.match((await run(bob, { text: "Who pays?", wide: false })).reply, /key adas-secret/);

  await connect(bob, "kb", "bobs-secret", "stub-2");
  assert.match((await run(bob, { text: "Who pays?", wide: false })).reply, /stub-2, key bobs-secret/, "their own comes before the forge's");
  assert.match((await run(ada, { text: "Who pays?", wide: false })).reply, /key adas-secret/);
  const checked = await until("the runner trying the connection", async () => (await read(bob, "Connection", "kb")).fields.checked);
  assert.deepEqual(JSON.parse(checked).models.map((m) => m.id), ["stub-1", "stub-2"]);
});

test("an agent acts in the forge's other apps only for an app that an admin trusted, and as whoever asked", async () => {
  const narrow = await run(ada, { text: 'Add "Dishes"', wide: true });
  assert.equal(narrow.status, "Failed", "wide is refused until an admin lets the app");
  await move(ada, "Forge", "home", "trust", { app: "chores", wide: true });

  const added = await run(ada, { text: 'Add "Dishes"' });
  assert.equal(added.reply, 'Added "Dishes".');
  assert.equal(added.steps[0].outcome, "ok");
  const asBob = await run(bob, { text: 'Add "Windows"' });
  assert.equal(asBob.steps[0].outcome, "refused", "the node refuses the agent what it refuses the viewer who asked");

  const built = await run(ada, { text: "Build an app called ledger" });
  assert.equal(built.reply, "I built ledger.");
  assert.ok((await read(ada, "Forge", "home")).fields.apps.includes("ledger"));
  await until("the forge's list reaching what the agent built", async () => (await ask(bob, "GET", "Chore", undefined, "ledger")).http === 200);
  const byViewer = await run(bob, { text: "Build an app called mine" });
  assert.match(byViewer.steps[0].said, /editor or an admin/);
  assert.ok(!(await read(ada, "Forge", "home")).fields.apps.includes("mine"));

  const inOne = await run(ada, { text: "Look into ledger", wide: false });
  assert.match(inOne.reply, /cannot reach ledger/, "a run that is not wide touches the app that asked and no other");
});

test("what a model says before its tools is kept as steps in order, and what it says after the last one is the answer", async () => {
  const told = await run(ada, { text: 'Think aloud and add "Plants"' });
  assert.equal(told.status, "Done");
  assert.deepEqual(told.steps.map((s) => s.tool), ["", "", "use_app"], "each thing it said is a step with no tool, before the tool it led to");
  const said = told.steps.filter((s) => s.tool === "").map((s) => s.said);
  assert.ok(said.every((words) => words.length > 0 && !told.reply.includes(words)), "and none of it is in the answer");
  assert.ok(told.reply.includes("Plants"), "the answer is what came after the last tool");

  const quiet = await run(ada, { text: 'Think aloud and add "Ferns" and say no more' });
  assert.equal(quiet.status, "Done");
  assert.equal(quiet.reply, quiet.steps.filter((s) => s.tool === "").at(-1).said, "a model that says nothing after its last tool answered before it");
  assert.equal((await run(ada, { text: 'Add "Moss"' })).steps.length, 1, "a model that only answers has no such steps");
});

test("a thread that somebody keeps is paid for by its owner, whoever asks, and each asker's agent does what that asker may", async () => {
  await move(ada, "Thread", "t9", "open", { forge: "home", app: "chores" });
  await run(ada, { text: "Remember the heron", thread: "t9" });
  const shut = await run(bob, { text: "Who pays?", thread: "t9", wide: false });
  assert.equal(shut.status, "Failed", "nobody asks in a thread they were not let into");
  assert.deepEqual(shut.readers, [], "and what they tried is not shown in it");

  await move(ada, "Thread", "t9", "share", { readers: ["p-bob"], askers: [] });
  await until("the earlier run being shown", async () => (await ask(bob, "GET", "Run")).rows.some((r) => r.fields.text === "Remember the heron"));
  assert.equal((await run(bob, { text: "Who pays?", thread: "t9", wide: false })).status, "Failed", "reading is not asking");

  await move(ada, "Thread", "t9", "share", { readers: [], askers: ["p-bob"] });
  const paid = await run(bob, { text: "Who pays?", thread: "t9", wide: false });
  assert.match(paid.reply, /key adas-secret/, "the owner's connection pays, though the asker has one of their own");
  assert.equal(paid.payer, "p-ada");
  assert.equal(paid.asker, "p-bob", "and the run says who asked");
  assert.ok((await read(ada, "Run", (await ask(ada, "GET", "Run")).rows.find((r) => r.fields.asker === "p-bob" && r.fields.thread === "t9" && r.fields.status === "Done").id)).fields.reply, "the owner reads what was asked in their thread");
  const told = await run(bob, { text: "What did they ask?", thread: "t9", wide: false });
  assert.match(told.reply, /heron/, "the model is told what went before in the thread");
  const tried = await run(bob, { text: 'Add "Windows"', thread: "t9" });
  assert.equal(tried.steps[0].outcome, "refused", "a viewer's agent adds nothing, though the owner could");

  await move(ada, "Thread", "t9", "share", { readers: [], askers: [] });
  await until("the runs being taken from view", async () => !(await ask(bob, "GET", "Run")).rows.some((r) => r.fields.text === "Remember the heron"));

  await run(ada, { text: "Remember the secret", thread: "loose" });
  assert.doesNotMatch((await run(bob, { text: "What did they ask?", thread: "loose", wide: false })).reply, /secret/, "a thread that nobody keeps is each asker's own");
});

test("of the connections there are, the one that pays is the asker's own or the one lent to their forge", () => {
  const c = (id, owner, more = {}) => ({ id, fields: { status: "Live", forge: "f", owner, lent: false, created: 1, ...more } });
  const forge = (fields) => ({ id: "f", fields: { connection: "", prefers: {}, ...fields } });
  assert.equal(pick([c("a", "ada")], forge({}), "bob"), null);
  assert.equal(pick([c("a", "ada", { lent: true })], forge({}), "bob"), null);
  assert.equal(pick([c("a", "ada")], forge({ connection: "a" }), "bob"), null, "an admin cannot share what its owner did not lend");
  assert.equal(pick([c("a", "ada", { lent: true })], forge({ connection: "a" }), "bob").id, "a");
  assert.equal(pick([c("a", "ada", { lent: true }), c("b", "bob", { created: 2 }), c("b0", "bob", { created: 1 })], forge({ connection: "a" }), "bob").id, "b0");
  assert.equal(pick([c("a", "ada", { lent: true }), c("b", "bob", { created: 2 }), c("b0", "bob")], forge({ connection: "a", prefers: { bob: "b" } }), "bob").id, "b");
  assert.equal(pick([c("a", "ada", { lent: true }), c("b", "bob")], forge({ connection: "a", prefers: { bob: "a" } }), "bob").id, "a", "somebody may rather use the forge's");
  assert.equal(pick([c("a", "ada"), c("b", "bob")], forge({ prefers: { bob: "a" } }), "bob").id, "b", "preferring somebody else's does not get it");
  assert.equal(pick([c("b", "bob", { status: "Removed" })], forge({}), "bob"), null);
  assert.equal(pick([c("b", "bob", { forge: "other" })], forge({}), "bob"), null);
});

test("a person's connection names no address on this machine or its network", async () => {
  for (const bad of ["http://api.example.com/v1", "https://127.0.0.1/v1", "https://10.10.10.6:8083/v1", "https://[::1]/v1", "https://169.254.169.254/latest", "https://localhost/v1", "not an address"]) {
    await assert.rejects(reachable(bad), bad);
  }
  await reachable("https://127.0.0.1/v1", { local: true });
  await reachable("https://1.1.1.1/v1");
});

test("what is sealed opens only with the runner's key and for the connection it was sealed for", async () => {
  const key = sealingKey(join(dir, "test-sealing.key"));
  const sealed = await seal(key.publicJwk, "sk-something", "conn-1");
  assert.equal(key.unseal(sealed, "conn-1"), "sk-something");
  assert.throws(() => key.unseal(sealed, "conn-2"));
  assert.throws(() => sealingKey(join(dir, "another.key")).unseal(sealed, "conn-1"));
  assert.equal(key.unseal("", "conn-1"), "");
});

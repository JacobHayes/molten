// Model runs from message to answer, on a real node, gateway and steward, with a harness that stands in for a model.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { SYSTEM, startStack } from "../scripts/dev.mjs";
import { atNode, OWN_AT_NODE } from "../system/address.mjs";
import { pick } from "./connections.mjs";
import { aPdf, aPng } from "./harness/testing.mjs";
import { followJobs } from "./jobs.mjs";
import { limitsOf } from "./limits.mjs";
import { aboutApp, aboutApps, plainly, titleOf } from "./runner.mjs";
import { publicOf, seal } from "../system/sealing.mjs";
import { keyOf, sealedFor } from "../system/keys.mjs";

let stack, dir;
/** As little room as there can be for two people side by side, so that a few runs fill it. */
const limits = limitsOf({ QUICKSILVER_RUNS: "4", QUICKSILVER_RUNS_PER_FORGE: "3", QUICKSILVER_RUNS_PER_PERSON: "2" });
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-runs-"));
  // A provider of decide calls that asks nobody, for the runner that the stack starts.
  process.env.QUICKSILVER_DECIDE_PROVIDERS = resolve(import.meta.dirname, "../e2e/decide-provider.mjs");
  Object.assign(process.env, { QUICKSILVER_RUNS: String(limits.runs), QUICKSILVER_RUNS_PER_FORGE: String(limits.forge), QUICKSILVER_RUNS_PER_PERSON: String(limits.person) });
  stack = await startStack({ dataDir: dir, port: Number(process.env.QUICKSILVER_TEST_PORT ?? 18034), harness: resolve(import.meta.dirname, "../e2e/stub-harness.mjs") });
});
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** Somebody, by a token for Quicksilver's own records and one for the apps of the forge that all of this is in. */
const person = (subject) => ({ own: stack.token({ subject, ttl: 3600 }), home: stack.token({ subject, tenant: "home", ttl: 3600 }) });
/** The runner, as the tender starts runs with its role. */
const asRunner = () => ({ own: stack.token({ subject: "quicksilver-runner", roles: ["runner"] }) });
async function ask(who, method, path, body, app = SYSTEM) {
  const headers = { Authorization: `Bearer ${app === SYSTEM ? who.own : who.home}` };
  if (method === "POST") headers["Idempotency-Key"] = code();
  const answer = await fetch(`${stack.url.node}${atNode(app === SYSTEM ? "" : "home", app)}/${path}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const move = (who, record, id, name, input = {}) => ask(who, "POST", `${record}('${id}')/App.${name}`, input);
const read = (who, record, id) => ask(who, "GET", `${record}('${id}')`);

async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

/** Start a run as somebody and wait for how it ends. */
async function run(who, input) {
  const id = code();
  const started = await move(who, "Run", id, "start", { forge: "home", app: "chores", thread: "main", wide: true, brief: "", ...input });
  assert.equal(started.http, 200, JSON.stringify(started));
  return until("the run's end", async () => {
    const now = await read(who, "Run", id);
    return now.fields.status === "Done" || now.fields.status === "Failed" ? now.fields : null;
  });
}

/** A connection of somebody's own, with its secret sealed as a browser seals it. */
async function connect(who, id, secret, model = "stub-1") {
  const service = await until("the runner saying what it offers", async () => (await read(who, "Service", "runner")).fields?.sealing_key && (await read(who, "Service", "runner")).fields);
  const sealed = seal(service.sealing_key, secret, sealedFor(id, "https://example.com"));
  assert.ok(!sealed.includes(secret));
  const made = await move(who, "Connection", id, "add", { forge: "home", title: `${id}`, settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://example.com/v1", model }), sealed });
  assert.equal(made.http, 200, JSON.stringify(made));
}

let ada, bob;

test("a forge's people are the people of an app that an agent builds in it, with the roles they have there", async () => {
  ada = person("p-ada");
  bob = person("p-bob");
  await move(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  assert.equal((await move(ada, "Forge", "home", "found", { title: "Home", name: "Ada" })).http, 200);
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "viewer" });
  await move(bob, "Forge", "home", "join", { code: invite, name: "Bob" });

  const refusedRun = await run(ada, { text: "Build me a chores app" });
  assert.equal(refusedRun.status, "Failed", "an app that is not in the forge asks for nothing");

  // The first app comes in from outside, built by an agent of somebody's own.
  const built = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken("home")}`, "Idempotency-Key": code() }, body: readFileSync(resolve(import.meta.dirname, "../templates/chores/chores.blood"), "utf8") });
  assert.equal(built.status, 200);
  // Tokens say who somebody is and nothing of their role: the node reads it from the forge's list.
  await until("the forge's list reaching the app", async () => (await ask(ada, "POST", `Chore('c1')/App.add`, { title: "Bins" }, "chores")).http === 200);
  assert.equal((await ask(bob, "GET", "Chore('c1')", undefined, "chores")).fields.title, "Bins", "a viewer reads");
  assert.notEqual((await ask(bob, "POST", `Chore('c2')/App.add`, { title: "Mine" }, "chores")).http, 200, "and adds nothing");
  assert.notEqual((await ask(person("p-eve"), "GET", "Chore('c1')", undefined, "chores")).http, 200, "somebody outside the forge reads nothing");
  await move(ada, "Forge", "home", "set_role", { who: "p-bob", role: "editor" });
  assert.equal((await ask(bob, "POST", `Chore('c2')/App.add`, { title: "Mine" }, "chores")).http, 200, "a new role counts at the next request");
  await move(ada, "Forge", "home", "set_role", { who: "p-bob", role: "viewer" });
});

test("a run is refused without a provider, uses its user's own connection, and a lent one only once an admin says so", async () => {
  assert.equal((await run(ada, { text: "Who pays?", wide: false })).status, "Failed");

  await connect(ada, "ka", "adas-secret", "stub-1");
  const mine = await run(ada, { text: "Who pays?", wide: false });
  assert.equal(mine.status, "Done");
  assert.match(mine.reply, new RegExp(`stub-1, key .*${keyOf("ka")}`), "the runner names the key and does not have it");
  assert.equal(mine.connection, "ka");
  assert.ok(mine.tokens_in > 0 && mine.tokens_out > 0);
  await until("what the run used being counted for its app in the forge", async () => (await read(ada, "Forge", "home")).fields.used.chores > 0);

  assert.equal((await run(bob, { text: "Who pays?", wide: false })).status, "Failed", "nobody's connection pays for somebody else");
  await move(ada, "Connection", "ka", "lend", { lent: true });
  assert.equal((await run(bob, { text: "Who pays?", wide: false })).status, "Failed", "lending alone shares nothing: an admin picks it for the forge");
  await move(ada, "Forge", "home", "use_connection", { connection: "ka" });
  assert.match((await run(bob, { text: "Who pays?", wide: false })).reply, new RegExp(keyOf("ka")));

  await connect(bob, "kb", "bobs-secret", "stub-2");
  assert.match((await run(bob, { text: "Who pays?", wide: false })).reply, new RegExp(`stub-2, key .*${keyOf("kb")}`), "their own comes before the forge's");
  assert.match((await run(ada, { text: "Who pays?", wide: false })).reply, new RegExp(keyOf("ka")));
  const checked = await until("the runner trying the connection", async () => (await read(bob, "Connection", "kb")).fields.checked);
  assert.deepEqual(JSON.parse(checked).models.map((m) => m.id), ["stub-1", "stub-2"]);
});

test("nobody but its owner has a run go to an address of a viewer's choosing, or to a connection of somebody who left", async () => {
  await move(bob, "Connection", "kb", "lend", { lent: true });
  await move(ada, "Forge", "home", "use_connection", { connection: "kb" });
  const cat = person("p-cat");
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "viewer" });
  await move(cat, "Forge", "home", "join", { code: invite, name: "Cat" });
  const refused = await run(cat, { text: "Who pays?", wide: false });
  assert.deepEqual([refused.status, refused.payer], ["Failed", ""]);
  assert.equal((await run(cat, { text: JSON.stringify({ "quicksilver.decide": 1, state: "s", questions: { q: { type: "yes_no", ask: "?" } }, provider: "fixed" }), wide: false })).status, "Failed", "nor a decide call");
  assert.match((await run(bob, { text: "Who pays?", wide: false })).reply, new RegExp(keyOf("kb")), "its owner's own go there");
  await move(ada, "Forge", "home", "set_role", { who: "p-bob", role: "admin" });
  assert.match((await run(cat, { text: "Who pays?", wide: false })).reply, new RegExp(keyOf("kb")), "an admin's address is as good as the forge");
  await move(ada, "Forge", "home", "set_role", { who: "p-bob", role: "viewer" });
  await move(bob, "Connection", "kb", "lend", { lent: false });
  await move(ada, "Forge", "home", "use_connection", { connection: "ka" });
});

test("an agent acts in the forge's other apps only for an app that an admin trusted, and as its user", async () => {
  const narrow = await run(ada, { text: 'Add "Dishes"', wide: true });
  assert.equal(narrow.status, "Failed", "wide is refused until an admin lets the app");
  await move(ada, "Forge", "home", "trust", { app: "chores", wide: true });

  const added = await run(ada, { text: 'Add "Dishes"' });
  assert.equal(added.reply, 'Added "Dishes".');
  assert.equal(added.steps[0].outcome, "ok");
  const asBob = await run(bob, { text: 'Add "Windows"' });
  assert.equal(asBob.steps[0].outcome, "refused", "the node refuses the agent what it refuses the viewer whose run it is");

  const built = await run(ada, { text: "Build an app called ledger" });
  assert.equal(built.reply, "I built ledger.");
  assert.ok((await read(ada, "Forge", "home")).fields.apps.includes("ledger"));
  await until("the forge's list reaching what the agent built", async () => (await ask(bob, "GET", "Chore", undefined, "ledger")).http === 200);
  const byViewer = await run(bob, { text: "Build an app called mine" });
  assert.match(byViewer.steps[0].said, /editor or an admin/);
  assert.ok(!(await read(ada, "Forge", "home")).fields.apps.includes("mine"));

  const inOne = await run(ada, { text: "Look into ledger", wide: false });
  assert.match(inOne.reply, /cannot reach ledger/, "a run that is not wide touches the app that started it and no other");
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

test("a chat that somebody keeps is paid for by its owner, whoever writes, and each user's agent does what that user may", async () => {
  await move(ada, "Chat", "t9", "open", { forge: "home", app: "chores" });
  await run(ada, { text: "Remember the heron", thread: "t9" });
  const shut = await run(bob, { text: "Who pays?", thread: "t9", shared: true, wide: false });
  assert.equal(shut.status, "Failed", "nobody writes in a chat they were not let into");
  assert.equal(shut.chat, null, "and what they tried is not shown in it");

  await move(ada, "Chat", "t9", "share", { readers: ["p-bob"], users: [] });
  await until("the earlier run being shown", async () => (await ask(bob, "GET", "Run")).rows.some((r) => r.fields.text === "Remember the heron"));
  assert.equal((await run(bob, { text: "Who pays?", thread: "t9", shared: true, wide: false })).status, "Failed", "reading is not writing");

  await move(ada, "Chat", "t9", "share", { readers: [], users: ["p-bob"] });
  const paid = await run(bob, { text: "Who pays?", thread: "t9", shared: true, wide: false });
  assert.match(paid.reply, new RegExp(keyOf("ka")), "the owner's connection pays, though the user has one of their own");
  assert.equal(paid.payer, "p-ada");
  assert.equal(paid.user, "p-bob", "and the run says whose it is");
  assert.ok((await read(ada, "Run", (await ask(ada, "GET", "Run")).rows.find((r) => r.fields.user === "p-bob" && r.fields.thread === "t9" && r.fields.status === "Done").id)).fields.reply, "the owner reads what was written in their chat");
  const told = await run(bob, { text: "What did they ask?", thread: "t9", shared: true, wide: false });
  assert.match(told.reply, /heron/, "the model is told what went before in the chat");
  const tried = await run(bob, { text: 'Add "Windows"', thread: "t9", shared: true });
  assert.equal(tried.steps[0].outcome, "refused", "a viewer's agent adds nothing, though the owner could");

  // A chat under a name that others use for a thread of their own takes nothing of theirs in.
  await move(bob, "Chat", "their-own", "open", { forge: "home", app: "chores" });
  await move(bob, "Chat", "their-own", "share", { readers: [], users: ["p-ada"] });
  const own = await run(ada, { text: "Who pays?", thread: "their-own", wide: false });
  assert.match(own.reply, new RegExp(keyOf("ka")), "whose it is pays for it");
  assert.deepEqual([own.payer, own.chat], ["p-ada", null], "and nobody else reads it");

  // Whoever leaves the forge reads the chat's runs no more, and does again once they are back.
  const shown = async () => (await ask(bob, "GET", "Run")).rows.some((r) => r.fields.text === "Remember the heron");
  assert.ok(await shown());
  await move(ada, "Forge", "home", "remove", { who: "p-bob" });
  await until("the runs being taken from whoever left", async () => !(await shown()));
  const back = code();
  await move(ada, "Forge", "home", "invite", { code: back, role: "viewer" });
  assert.equal((await move(bob, "Forge", "home", "join", { code: back, name: "Bob" })).http, 200);
  await until("the runs being shown to them again", shown);

  await move(ada, "Chat", "t9", "share", { readers: [], users: [] });
  await until("the runs being taken from view", async () => !(await ask(bob, "GET", "Run")).rows.some((r) => r.fields.text === "Remember the heron"));

  // What is meant for a chat never becomes a run of the user's own, which they would pay for: not in one that was closed, and not in none.
  await move(ada, "Chat", "t9", "share", { readers: [], users: ["p-bob"] });
  await move(ada, "Chat", "t9", "close");
  for (const thread of ["t9", "t-none"]) {
    const late = await run(bob, { text: "Who pays?", thread, shared: true, wide: false });
    assert.deepEqual([late.status, late.connection, late.payer], ["Failed", "", ""], thread);
  }

  // Whoever keeps a chat sees what failed in it, too, for want of a model of theirs.
  const dee = person("p-dee");
  const door = code();
  await move(ada, "Forge", "home", "use_connection", { connection: "" });
  await move(ada, "Forge", "home", "invite", { code: door, role: "participant" });
  assert.equal((await move(dee, "Forge", "home", "join", { code: door, name: "Dee" })).http, 200);
  await move(dee, "Chat", "t-dee", "open", { forge: "home", app: "chores" });
  await move(dee, "Chat", "t-dee", "share", { readers: [], users: ["p-bob"] });
  assert.equal((await run(bob, { text: "Who pays?", thread: "t-dee", shared: true, wide: false })).status, "Failed");
  await until("its owner reading it", async () => (await ask(dee, "GET", "Run")).rows.some((r) => r.fields.thread === "t-dee"));
  await move(ada, "Forge", "home", "use_connection", { connection: "ka" });

  await run(ada, { text: "Remember the secret", thread: "loose" });
  assert.doesNotMatch((await run(bob, { text: "What did they ask?", thread: "loose", wide: false })).reply, /secret/, "a thread that nobody keeps is each user's own");
});

test("a decide call is answered apart from the runs: by no agent, and while runs wait their turn", async () => {
  const call = (over = {}) => JSON.stringify({ "quicksilver.decide": 1, state: "The bins are full", questions: { heads: { type: "yes_no", ask: "Heads?" } }, provider: "fixed", ...over });
  // More slow runs than one person has going at once, so that some wait.
  const slow = [];
  for (let i = 0; i < limits.person + 2; i++) {
    slow.push(code());
    assert.equal((await move(ada, "Run", slow[i], "start", { forge: "home", app: "chores", thread: `slow-${i}`, wide: false, text: "Slowly show me markdown", brief: "" })).http, 200);
  }
  const decided = await run(ada, { text: call(), thread: "quicksilver.decide", wide: false });
  const waiting = (await Promise.all(slow.map((id) => read(ada, "Run", id)))).filter((r) => r.fields.status === "Queued").length;
  assert.equal(decided.status, "Done", decided.reply);
  assert.ok(waiting > 0, "it was answered while runs that were started before it still waited");
  const said = JSON.parse(decided.reply);
  assert.deepEqual(said.answers.heads, { answer: "yes", probability: 0.5 });
  assert.equal(said.provider, "fixed");
  assert.deepEqual(decided.steps, [], "nothing of an agent's is in it");
  assert.equal(decided.connection, "ka", "the user's connection pays, as for a run");
  assert.equal(decided.payer, "p-ada");
  assert.equal(decided.tokens_in, 7, "and what it used is counted");

  const none = await run(person("p-eve"), { text: call(), thread: "quicksilver.decide", wide: false });
  assert.equal(none.status, "Failed", "somebody outside the forge decides nothing in it");
  const wrong = await run(ada, { text: call({ questions: {} }), thread: "quicksilver.decide", wide: false });
  assert.equal(wrong.status, "Failed", "a call that is not well formed fails and says why");
  assert.ok(wrong.reply.length > 0);
  await until("the slow runs ending", async () => (await Promise.all(slow.map((id) => read(ada, "Run", id)))).every((r) => r.fields.status === "Done"), 40_000);
});

test("the runner's role starts a run for somebody who is not there, and it is that person's in every way", async () => {
  const runner = asRunner();
  const starts = (user, text, only = []) => ({ user, forge: "home", app: "chores", thread: "auto", wide: true, text, brief: "", only, moves: [] });
  const ended = (who, id) => until("the run's end", async () => {
    const now = await read(who, "Run", id);
    return now.fields?.status === "Done" || now.fields?.status === "Failed" ? now.fields : null;
  });
  assert.notEqual((await move(bob, "Run", code(), "start_for", starts("p-ada", 'Add "Not mine to start"'))).http, 200, "a person starts runs in nobody else's name");

  const forAda = code();
  assert.equal((await move(runner, "Run", forAda, "start_for", starts("p-ada", 'Add "Gutters"'))).http, 200);
  const done = await ended(ada, forAda);
  assert.equal(done.reply, 'Added "Gutters".');
  assert.equal(done.user, "p-ada", "they read it as their own");
  assert.equal(done.connection, "ka", "and their own connection pays");

  const forBob = code();
  assert.equal((await move(runner, "Run", forBob, "start_for", starts("p-bob", 'Add "Windows"'))).http, 200);
  const refused = await ended(bob, forBob);
  assert.equal(refused.steps[0].outcome, "refused", "the agent does what that person may, which for a viewer is not this");
  assert.equal(refused.connection, "kb");

  const held = code();
  assert.equal((await move(runner, "Run", held, "start_for", starts("p-ada", "Look into ledger", ["chores"]))).http, 200);
  assert.match((await ended(ada, held)).reply, /cannot reach ledger/, "a run that is held to some apps reaches no other, though it is wide");
  const builds = code();
  assert.equal((await move(runner, "Run", builds, "start_for", starts("p-ada", "Build an app called shed", ["chores"]))).http, 200);
  await ended(ada, builds);
  assert.ok(!(await read(ada, "Forge", "home")).fields.apps.includes("shed"), "and builds none");
  const free = code();
  assert.equal((await move(runner, "Run", free, "start_for", starts("p-ada", "Look into ledger"))).http, 200);
  assert.equal((await ended(ada, free)).reply, "Here is ledger.", "one that is held to none reaches every app of the forge");
});

test("a run that its user or its chat's owner stops ends at once, and the agent writes no more to it", async () => {
  const going = async (who, input) => {
    const id = code();
    assert.equal((await move(who, "Run", id, "start", { forge: "home", app: "chores", thread: "main", wide: false, brief: "", text: "Slowly show me markdown", ...input })).http, 200);
    await until("the run being taken up", async () => (await read(who, "Run", id)).fields.status === "Running");
    return id;
  };
  const mine = await going(ada);
  assert.notEqual((await move(bob, "Run", mine, "stop")).http, 200, "nobody stops somebody else's run");
  assert.equal((await move(ada, "Run", mine, "stop")).http, 200);
  const stopped = (await read(ada, "Run", mine)).fields;
  assert.deepEqual([stopped.status, stopped.reply], ["Failed", "Stopped."]);
  assert.ok(stopped.ended >= stopped.created, "a run says when it ended");
  assert.notEqual((await move(ada, "Run", mine, "stop")).http, 200, "a run that has ended is not stopped again");
  await sleep(1500);
  assert.equal((await read(ada, "Run", mine)).fields.reply, "Stopped.", "the agent was stopped, and wrote no more");

  await move(ada, "Chat", "t-stop", "open", { forge: "home", app: "chores" });
  await move(ada, "Chat", "t-stop", "share", { readers: [], users: ["p-bob"] });
  const theirs = await going(bob, { thread: "t-stop", shared: true });
  assert.equal((await move(ada, "Run", theirs, "stop")).http, 200, "whoever keeps the chat, and pays, stops a run in it");
  const done = await run(ada, { text: "Who pays?", wide: false });
  assert.ok(done.status === "Done" && done.ended >= done.created, "a run that was answered says when, too");
});

test("the runs of one chat are answered one at a time in the order written, and one that waits takes up no room", async () => {
  await move(ada, "Chat", "t-turns", "open", { forge: "home", app: "chores" });
  await move(ada, "Chat", "t-turns", "share", { readers: [], users: ["p-bob"] });
  const starts = async (who, text, thread = "t-turns") => {
    const id = code();
    assert.equal((await move(who, "Run", id, "start", { forge: "home", app: "chores", thread, shared: thread === "t-turns", wide: false, brief: "", text })).http, 200);
    return id;
  };
  const fields = async (who, id) => (await read(who, "Run", id)).fields;
  const ended = (who, id) => until("the run's end", async () => { const f = await fields(who, id); return f.status === "Done" || f.status === "Failed" ? f : null; }, 40_000);

  const first = await starts(ada, "Slowly show me markdown about the heron");
  await until("the first being taken up", async () => (await fields(ada, first)).status === "Running");
  const second = await starts(bob, "What did they ask?");
  const third = await starts(ada, "What did they ask?");
  await until("the second waiting behind the first", async () => (await fields(bob, second)).behind === first);
  await until("the third waiting behind the second", async () => (await fields(ada, third)).behind === second);
  assert.deepEqual([(await fields(bob, second)).status, (await fields(ada, third)).status], ["Queued", "Queued"]);
  // Two wait, and the forge still has its room for what is written elsewhere.
  const elsewhere = await ended(ada, await starts(ada, "Who pays?", "t-elsewhere"));
  assert.equal(elsewhere.status, "Done");
  assert.equal((await fields(ada, first)).status, "Running", "it was answered while the first still went on and two waited");
  assert.equal((await fields(bob, second)).status, "Queued");

  const answered = await ended(bob, second);
  assert.match(answered.reply, /heron/, "the second is told what the first was asked, and so was taken up after it ended");
  assert.equal((await fields(ada, first)).status, "Done");
  assert.match((await ended(ada, third)).reply, /Bob wrote: What did they ask/, "and the third what the second was");

  // One that is stopped or fails lets the next go, and one that is taken back while it waits is passed over.
  const slow = await starts(ada, "Slowly show me markdown");
  await until("the slow one being taken up", async () => (await fields(ada, slow)).status === "Running");
  const back = await starts(bob, "Who pays?");
  const next = await starts(ada, "Who pays?");
  await until("the next waiting behind the one before it", async () => (await fields(ada, next)).behind === back);
  assert.equal((await move(bob, "Run", back, "stop")).http, 200, "a question that waits is taken back");
  await until("the next waiting behind the slow one", async () => (await fields(ada, next)).behind === slow);
  assert.equal((await move(ada, "Run", slow, "stop")).http, 200);
  assert.equal((await ended(ada, next)).status, "Done", "the next goes once the one ahead was stopped");
  assert.equal((await fields(bob, back)).reply, "Stopped.", "and what was taken back was never answered");

  // What one person writes under a name that nobody keeps waits for their own, and for nobody else's.
  const mine = await starts(ada, "Slowly show me markdown", "loose-turns");
  await until("it being taken up", async () => (await fields(ada, mine)).status === "Running");
  const theirs = await ended(bob, await starts(bob, "Who pays?", "loose-turns"));
  assert.equal(theirs.status, "Done");
  assert.equal((await fields(ada, mine)).status, "Running", "somebody else's thread of the same name does not wait for it");
  const after = await starts(ada, "What did they ask?", "loose-turns");
  assert.match((await ended(ada, after)).reply, /Slowly show me markdown/);
});

test("one person's runs leave room for somebody else's, and a run that waits for room says whose it waits for", async () => {
  const starts = async (who, thread, text = "Go on until you are stopped") => {
    const id = code();
    assert.equal((await move(who, "Run", id, "start", { forge: "home", app: "chores", thread, wide: false, brief: "", text })).http, 200);
    return id;
  };
  const is = (who, id, status, waits_for = "nothing") => until(`a run being ${status}, waiting for ${waits_for}`, async () => {
    const now = (await read(who, "Run", id)).fields;
    return now.status === status && now.waits_for === waits_for;
  });
  const adas = [];
  for (let i = 0; i <= limits.person; i++) adas.push(await starts(ada, `room-${i}`));
  const last = adas.at(-1);
  for (const id of adas.slice(0, -1)) await is(ada, id, "Running");
  await is(ada, last, "Queued", "own");
  const bobs = [];
  for (let i = limits.person; i < limits.forge; i++) bobs.push(await starts(bob, `room-b${i}`));
  for (const id of bobs) await is(bob, id, "Running");
  await is(ada, last, "Queued", "own");
  // The forge is full now, and the next waits for anybody's.
  const late = await starts(bob, "room-late");
  await is(bob, late, "Queued", "others");
  await move(ada, "Run", adas[0], "stop");
  await is(ada, last, "Running");
  for (const id of adas.slice(1)) await move(ada, "Run", id, "stop");
  await is(bob, late, "Running");
  for (const id of [...bobs, late]) await move(bob, "Run", id, "stop");
});

test("what a provider says in its own words never becomes a run's reply, and a run that was cut off is not done", async () => {
  const { RAW } = await import("../e2e/stub-harness.mjs");
  const broke = await run(ada, { text: "This will be out of credit", wide: false });
  assert.equal(broke.status, "Failed");
  assert.ok(broke.reply.includes("ka"), "the reply names the connection by its title");
  const declined = await run(ada, { text: "Ask for something the model declines", wide: false });
  assert.equal(declined.status, "Failed", "an agent program's own error is no answer");
  for (const [said, raw] of [[broke.reply, RAW.credit], [declined.reply, RAW.declined]]) {
    assert.ok(!/https?:|req_|\b40\d\b/.test(said) && !said.includes(raw.slice(20, 60)), `the raw words are kept out: ${said}`);
    assert.ok(said.length < 120 && !said.includes("\n"), "it is one short line");
  }
  const cut = await run(ada, { text: "Go on for ever", wide: false });
  assert.equal(cut.status, "Failed", "a run that used up its turns did not finish");
  assert.ok(!cut.reply.includes("the third of the"), "and its last half sentence is not its answer");
});

test("the agent is told what each app is called and has to show, and an app it builds carries the title it gave", async () => {
  const built = await run(ada, { text: 'Build an app called pantry titled "Our pantry" that an admin may delete' });
  assert.equal(built.status, "Done", built.reply);
  assert.equal((await read(ada, "Forge", "home")).fields.titles.pantry, "Our pantry");
  const told = (await run(ada, { text: "Which apps do you know?" })).reply.split("\n");
  const pantry = told.find((line) => line.includes("`pantry`"));
  assert.ok(pantry.includes('"Our pantry"') && pantry.includes("a main page") && !pantry.includes("no main page"), pantry);
  assert.ok(told.find((line) => line.includes("`ledger`")).includes("no main page"), "an app without a page is said to have none");
  assert.ok(told.some((line) => line.includes("`chores`")), "every app of the forge is named as the tools take it");
  const inspected = await run(ada, { text: "Look into ledger" });
  assert.deepEqual(inspected.steps.map((s) => [s.tool, s.app, s.outcome]), [["inspect_app", "ledger", "ok"]], "what the agent reads is a step too");
});

test("rows of one call that the user may not make are each put to the forge as a request", async () => {
  const tried = await run(bob, { text: 'Add these: "Sweep", "Mop"' });
  const requests = Object.entries((await read(ada, "Forge", "home")).fields.requests).filter(([, a]) => a.turn !== "" && ["Sweep", "Mop"].includes(JSON.parse(a.input).title));
  assert.deepEqual(requests.map(([, a]) => [a.by, a.app, a.thing, a.move_name, a.state, JSON.parse(a.input).title]).sort(), [["p-bob", "chores", "Chore", "add", "Waiting", "Mop"], ["p-bob", "chores", "Chore", "add", "Waiting", "Sweep"]]);
  assert.deepEqual(tried.steps.filter((s) => s.outcome === "refused").map((s) => s.ask).sort(), requests.map(([id]) => id).sort(), "and each refused step says which request it became");
  // Each is put to those who could do it themselves, and nobody else closes it.
  const cyd = person("p-cyd"), invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "participant" });
  await move(cyd, "Forge", "home", "join", { code: invite, name: "Cyd" });
  await run(bob, { text: 'Add these: "Rake", "Weed"' });
  const { requests: all, put_to } = (await read(ada, "Forge", "home")).fields;
  const raked = Object.keys(all).find((id) => JSON.parse(all[id].input).title === "Rake");
  assert.deepEqual(["p-ada", "p-bob", "p-cyd"].filter((who) => put_to[raked].includes(who)), ["p-ada", "p-cyd"]);
  assert.notEqual((await move(bob, "Forge", "home", "answer", { id: raked, approve: true })).http, 200, "whoever could not do it does not say that it was done");
  assert.equal((await move(cyd, "Forge", "home", "answer", { id: raked, approve: true })).http, 200);
  await move(ada, "Forge", "home", "remove", { who: "p-cyd" });
  const mine = await run(ada, { text: 'Add these: "Dust", "Air"' });
  assert.ok(mine.steps.every((s) => s.outcome === "ok"), "somebody who may make them just makes them");
});

test("an app is deleted only after the person was asked about it and said yes, and then leaves the forge", async () => {
  const asked = await run(ada, { text: "Delete pantry", thread: "del" });
  assert.equal(asked.steps[0].outcome, "refused", "the first try deletes nothing");
  assert.ok((await read(ada, "Forge", "home")).fields.apps.includes("pantry"));
  assert.equal((await ask(ada, "GET", "Chore", undefined, "pantry")).http, 200, "the app is still there");
  const other = await run(ada, { text: "Delete ledger", thread: "del" });
  assert.equal(other.steps[0].outcome, "refused", "a yes is for the app that was asked about");
  const again = await run(ada, { text: "Delete pantry", thread: "del" });
  assert.equal(again.steps[0].outcome, "refused", "and for the turn right after the question");
  const yes = await run(ada, { text: "Yes, delete pantry", thread: "del" });
  assert.equal(yes.steps[0].outcome, "ok", yes.reply);
  const forge = await until("the app leaving the forge", async () => { const now = (await read(ada, "Forge", "home")).fields; return now.apps.includes("pantry") ? null : now; });
  assert.equal(forge.titles.pantry, undefined, "nothing of it stays");
  assert.ok(!(await run(ada, { text: "Which apps do you know?" })).reply.includes("pantry"));
});

test("a run that is held to some moves makes those and no other", async () => {
  const runner = asRunner();
  const held = async (text, moves) => {
    const id = code();
    assert.equal((await move(runner, "Run", id, "start_for", { user: "p-ada", forge: "home", app: "chores", thread: "held", wide: true, text, brief: "", only: ["chores"], moves })).http, 200);
    return until("the run's end", async () => { const now = await read(ada, "Run", id); return now.fields?.status === "Done" || now.fields?.status === "Failed" ? now.fields : null; });
  };
  assert.equal((await held('Add "Held to finish"', ["chores/Chore.finish"])).steps[0].outcome, "refused", "a move that is not among them is refused, though its user may make it");
  assert.equal((await held('Add "Held to add"', ["chores/Chore.add"])).steps[0].outcome, "ok");
  assert.equal((await held('Add "Held to every move"', ["chores/Chore.*"])).steps[0].outcome, "ok");
});

test("of the connections there are, the one that pays is the user's own or the one lent to their forge", () => {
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

test("an agent is told about Files and Machines where its run reaches them, and nowhere else", () => {
  const used = (providers) => (what) => providers[what] ?? "";
  assert.equal(aboutApps(used({})), "");
  assert.ok(aboutApps(used({ files: "drawer" })).includes("`drawer/File/<id>`"), "by the name that it has in this forge");
  assert.equal(aboutApps(used({ files: "drawer", machines: "boxes" })).split("\n").length, 2);
  assert.ok(aboutApps(used({ requests: "asks" }), true).includes("temper.cron") && !aboutApps(used({ automations: "clock", requests: "asks" }), true).includes("temper.cron"), "an agent that builds is told how an app keeps time only where the forge has no app for that");
});

test("an app is called what its forge says, else its name in words", () => {
  assert.equal(titleOf("meals", { meals: "Dinner plans" }), "Dinner plans");
  assert.equal(titleOf("shopping_list", { meals: "Dinner plans" }), "Shopping list");
  const line = aboutApp("chores", "Our chores", { surface_version: 2, pages: [{ name: "glance", kind: "widget", title: "Chores to do" }] });
  assert.ok(line.includes("`chores`") && line.includes("`glance`") && line.includes('"Our chores"'));
});

test("a job that has ended on a machine wakes the run that asked for it, in its own forge, and jobs with one id in two forges are two", async () => {
  const over = { status: "Done", user: "p-ada", app: "chores", thread: "t", brief: "", wide: true, reply: "" };
  const runs = { r1: { id: "r1", fields: { ...over, forge: "home" } }, r2: { id: "r2", fields: { ...over, forge: "cabin" } } };
  const job = (turn) => ({ id: "j", fields: { status: "Done", kind: "Exec", what: "ls", exit: 0, requester: "p-ada", agent: "chores-agent", turn, ended: Date.now() } });
  // The third forge's job names a run of the first.
  const jobs = { home: job("r1"), cabin: job("r2"), barn: job("r1") };
  const woken = [], stop = new AbortController();
  const quicksilver = async (method, path, body, where) => {
    if (method === "POST") return void woken.push([body.forge, path]);
    if (path.startsWith("Forge(")) return { fields: { members: { "p-ada": "admin" }, apps: ["boxes"], providers: { machines: "boxes" } } };
    if (where && !where.endsWith("/boxes")) throw new Error(`${where} is not the app with the machines`);
    if (path.startsWith("$events") && path.endsWith("timeout_ms=0")) return { after: 1, rows: [] };
    if (path.startsWith("$events")) { await sleep(200); return { after: 2, rows: [] }; }
    throw Object.assign(new Error(`nothing at ${where} ${path}`), { status: 404 });
  };
  const every = async (record, where) => Object.keys(jobs).filter((forge) => where.includes(`/${forge}/`)).map((forge) => jobs[forge]);
  const following = followJobs({ quicksilver, every, runs: (id) => runs[id], inThread: () => [], signal: stop.signal, log: () => {} });
  following.forges([...Object.keys(jobs), "shed"].map((id) => ({ id, fields: id === "shed" ? { apps: ["chores"], providers: {} } : { apps: ["chores", "boxes"], providers: { machines: "boxes" } } })));
  await until("both runs being woken", () => woken.length === 2);
  await sleep(100);
  stop.abort();
  assert.deepEqual(woken.map(([forge]) => forge).sort(), ["cabin", "home"]);
  assert.notEqual(woken[0][1], woken[1][1]);
});

test("whatever a provider says, people get one line without its addresses and ids", () => {
  const raws = [
    "the provider answered 401: Incorrect API key provided: sk-abc. You can find your API key at https://platform.openai.com/account/api-keys. (invalid_api_key)",
    "the provider answered 429: Rate limit reached for requests (rate_limit_error) request_id: req_0123456789abcdef",
    "the provider answered 500: {\"error\":{\"type\":\"api_error\",\"trace\":\"trace-0123456789abcdef\"}}",
    "the provider answered 404: The model `nope` does not exist (model_not_found)",
    "fetch failed",
    "something odd happened at https://example.com/x?y=1 with request req_0123456789abcdef {\"a\":1}",
    "",
  ];
  const lines = raws.map((raw) => plainly(raw, "Mine"));
  for (const line of lines) assert.ok(line.startsWith('The model connection "Mine"') && !/https?:|req_|sk-|[{}]|\n/.test(line) && line.length < 200, line);
  assert.equal(new Set(lines.slice(0, 5)).size, 5, "each kind of trouble has its own line");
});

/** Put a file in as a page does, and answer with its id: the node gives an address for it, and the bytes go there. */
async function put(who, record, input, bytes, app = SYSTEM) {
  const id = code();
  const path = `${record}('${id}')/$value`;
  const pass = await ask(who, "POST", path, { input }, app);
  assert.equal(pass.http, 200, JSON.stringify(pass));
  const answer = await fetch(`${stack.url.node}${atNode(app === SYSTEM ? "" : "home", app)}/${path}`, { method: "PUT", headers: { Authorization: pass.headers.authorization, "Idempotency-Key": pass.headers["idempotency-key"], "Content-Type": "application/octet-stream" }, body: bytes });
  assert.equal(answer.status, 200);
  return id;
}
/** Attach a file to what somebody is about to send from Chores, and answer with what the run says of it. */
async function attach(who, name, bytes, kind = "text/plain") {
  return { app: "", thing: "", id: await put(who, "Attachment", { forge: "home", app: "chores", name, kind }, bytes), name, kind, size: bytes.length };
}
const attachmentAs = async (who, { id }) => { const answer = await fetch(`${stack.url.node}${OWN_AT_NODE}/Attachment('${id}')/$value`, { headers: { Authorization: `Bearer ${who.own}` } }); return answer.ok ? answer.text() : null; };

test("a model is handed the files that came with a message, and reads them again later in that chat and in no other", async () => {
  const list = await attach(ada, "list.txt", Buffer.from("Buy a heron"));
  const picture = await attach(ada, "hall.png", aPng(), "image/png");
  const seen = await run(ada, { text: "What came with this?", thread: "with-files", files: [list, picture] });
  assert.match(seen.reply, /list\.txt: text, 11 bytes, \w+, "Buy a heron"/);
  assert.ok(seen.reply.includes(`hall.png: image, ${aPng().length} bytes, ${createHash("sha256").update(aPng()).digest("hex").slice(0, 12)}`));

  assert.match((await run(ada, { text: "What did they ask?", thread: "with-files" })).reply, new RegExp(`attachment/${list.id}`), "the model is told what came with an earlier message");
  const again = await run(ada, { text: `Read the file attachment/${list.id}`, thread: "with-files" });
  assert.match(again.reply, /Buy a heron/);
  assert.deepEqual(again.steps.map((s) => [s.tool, s.outcome, s.said]), [["read_file", "ok", "list.txt"]]);
  const elsewhere = await run(ada, { text: `Read the file attachment/${list.id}`, thread: "another" });
  assert.equal(elsewhere.steps[0].outcome, "failed");
  assert.doesNotMatch(elsewhere.reply, /heron/);
});

test("nobody hands a model a file that somebody else attached", async () => {
  const hers = await attach(ada, "diary.txt", Buffer.from("Dear diary"));
  const tried = await run(bob, { text: "What came with this?", wide: false, files: [hers] });
  assert.equal(tried.status, "Failed");
  assert.ok(!tried.reply.includes("Dear diary"));
  assert.equal(await attachmentAs(bob, hers), null);
});

test("the files of a kept chat are read by the people who read it, and by them only", async () => {
  await move(ada, "Chat", "t-files", "open", { forge: "home", app: "chores" });
  const file = await attach(ada, "plan.txt", Buffer.from("Paint it green"));
  await run(ada, { text: "What came with this?", thread: "t-files", files: [file] });
  assert.equal(await attachmentAs(bob, file), null);
  await move(ada, "Chat", "t-files", "share", { readers: [], users: ["p-bob"] });
  await until("Bob being let read the file", async () => (await attachmentAs(bob, file)) === "Paint it green");
  assert.match((await run(bob, { text: `Read the file attachment/${file.id}`, thread: "t-files", shared: true, wide: false })).reply, /Paint it green/);
  const his = await attach(bob, "answer.txt", Buffer.from("Rather blue"));
  await run(bob, { text: "What came with this?", thread: "t-files", shared: true, wide: false, files: [his] });
  assert.equal(await attachmentAs(ada, his), "Rather blue", "whoever keeps the chat reads what is attached in it");
  await move(ada, "Chat", "t-files", "share", { readers: [], users: [] });
  await until("Bob being let read it no more", async () => (await attachmentAs(bob, file)) === null);
});

test("an agent reads the files that an app's records keep, where its run reaches that app", async () => {
  const built = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken("home")}`, "Idempotency-Key": code() }, body: readFileSync(resolve(import.meta.dirname, "../templates/files/files.blood"), "utf8") });
  assert.equal(built.status, 200);
  await until("the forge's list reaching Files", async () => (await ask(ada, "POST", "File('note')/App.write", { name: "note.md", folder: "", kind: "text/markdown", text: "Bins on Tuesday" }, "files")).http === 200);
  const pdf = aPdf(["The boiler is in the cellar"]);
  const id = await put(ada, "File", { name: "boiler.pdf", folder: "", kind: "application/pdf", size: pdf.length }, pdf, "files");
  const picture = await put(ada, "File", { name: "hall.png", folder: "", kind: "image/png", size: aPng().length }, aPng(), "files");

  assert.match((await run(ada, { text: "Read the file files/File/note" })).reply, /Bins on Tuesday/);
  assert.match((await run(ada, { text: `Read the file files/File/${id}` })).reply, /The boiler is in the cellar/);
  assert.match((await run(ada, { text: `Read the file files/File/${picture}` })).reply, /\[image, image\/png, \d+\]/);
  assert.match((await run(ada, { text: "What came with this?", files: [{ app: "files", thing: "File", id, name: "boiler.pdf", kind: "application/pdf", size: pdf.length }] })).reply, /boiler\.pdf: pdf/, "a question may point at one as well");

  const narrow = await run(ada, { text: "Read the file files/File/note", wide: false });
  assert.equal(narrow.steps[0].outcome, "failed");
  assert.doesNotMatch(narrow.reply, /Bins on Tuesday/);
  assert.equal((await run(ada, { text: "Read the file files/File/nothing" })).steps[0].outcome, "failed");
});

test("a connection whose key was sealed to another key is found not to work, with why", async () => {
  const made = await move(ada, "Connection", "k-elsewhere", "add", { forge: "home", title: "Moved here", settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://example.com/v1", model: "stub-1" }), sealed: seal(publicOf(randomBytes(32)), "sk-something", sealedFor("k-elsewhere", "https://example.com")) });
  assert.equal(made.http, 200, JSON.stringify(made));
  const checked = await until("the check of it", async () => (await read(ada, "Connection", "k-elsewhere")).fields.checked);
  assert.equal(JSON.parse(checked).ok, false);
  assert.notEqual(JSON.parse(checked).reason, "");
});

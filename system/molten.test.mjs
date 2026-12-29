// What the system automaton lets happen and what it refuses, asked of a real node.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { startStack } from "../scripts/dev.mjs";

let stack, dir, setupCode;
const code = () => randomBytes(12).toString("hex");

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-test-"));
  stack = await startStack({ dataDir: dir, port: Number(process.env.MOLTEN_TEST_PORT ?? 18034), harness: "none", templates: dir, steward: false, tender: false });
  setupCode = new URL(stack.ownerLink).hash.split("=")[1];
});

after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

const person = (subject) => stack.token({ subject });
const system = () => stack.token({ subject: "temper-gateway", roles: ["system"] });
const runner = () => stack.token({ subject: "molten-runner", roles: ["runner"] });
const steward = () => stack.token({ subject: "molten-steward", roles: ["steward"] });

async function ask(token, method, path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (method === "POST") headers["Idempotency-Key"] = code();
  const answer = await fetch(`${stack.url.node}/automatons/molten_system/${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { ...(await answer.json()), http: answer.status };
}
const move = (token, record, id, name, input = {}) => ask(token, "POST", `${record}('${id}')/App.${name}`, input);
const read = (token, record, id) => ask(token, "GET", `${record}('${id}')`);

/** The move was refused, and the record is as it was. */
async function refused(answer, reader, record, id) {
  const was = await read(reader, record, id);
  assert.notEqual((await answer).http, 200);
  assert.deepEqual((await read(reader, record, id)).fields, was.fields);
}

/** A person who can read a forge settles after its messages to App records have come back. */
async function settled(token, forge) {
  for (let i = 0; i < 100; i++) {
    const now = await read(token, "Forge", forge);
    if (now.fields.adding === null && !(await read(runner(), "Forge", forge)).fields.dropping) return now.fields;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("the forge never heard back about its app");
}

let ada, bob, cat;

test("the setup code makes one person the owner, once", async () => {
  ada = person("p-ada");
  bob = person("p-bob");
  cat = person("p-cat");
  assert.notEqual((await move(ada, "Forge", "early", "found", { title: "Early", name: "Ada" })).http, 200, "nobody founds a forge before the install has an owner");
  assert.notEqual((await move(bob, "Install", "main", "claim", { setup_code: "not the code at all" })).http, 200);
  assert.equal((await read(bob, "Install", "main")).fields.setup_code, undefined, "the code is not for people to read");

  assert.equal((await move(ada, "Install", "main", "claim", { setup_code: setupCode })).http, 200);
  assert.notEqual((await move(bob, "Install", "main", "claim", { setup_code: setupCode })).http, 200);
  assert.equal((await read(system(), "Install", "main")).fields.owner, "p-ada");

  assert.equal((await move(ada, "Forge", "home", "found", { title: "Home", name: "Ada" })).http, 200);
  assert.notEqual((await move(bob, "Forge", "bobs", "found", { title: "Bob's", name: "Bob" })).http, 200, "only the owner founds forges");
});

test("an invite lets one person in, with its role, and only an admin makes one", async () => {
  assert.equal((await read(bob, "Forge", "home")).http, 403, "a forge is closed to those outside it");
  const invite = code();
  assert.equal((await move(ada, "Forge", "home", "invite", { code: invite, role: "viewer" })).http, 200);

  const joined = await move(bob, "Forge", "home", "join", { code: invite, name: "Bob" });
  assert.equal(joined.http, 200);
  assert.equal(joined.fields.members["p-bob"], "viewer");
  assert.equal(joined.fields.names["p-bob"], "Bob");
  assert.equal(joined.fields.invites, undefined, "a viewer does not see the open invites");

  await refused(move(cat, "Forge", "home", "join", { code: invite, name: "Cat" }), ada, "Forge", "home");
  await refused(move(bob, "Forge", "home", "invite", { code: code(), role: "admin" }), ada, "Forge", "home");
  await refused(move(cat, "Forge", "home", "join", { code: "a code nobody made", name: "Cat" }), ada, "Forge", "home");

  // A member may follow the forge over the gateway's socket. Whatever comes down it, an invite's code does not.
  const heard = [];
  const socket = new WebSocket(`${stack.url.gateway.replace("http", "ws")}/apps/molten_system/ws/Forge/home?token=${bob}`);
  socket.onmessage = ({ data }) => heard.push(String(data));
  for (let i = 0; i < 100 && !heard.some((said) => said.includes("SNAPSHOT")); i++) await new Promise((r) => setTimeout(r, 20));
  const second = code();
  await move(ada, "Forge", "home", "invite", { code: second, role: "editor" });
  await new Promise((r) => setTimeout(r, 300));
  socket.close();
  assert.ok(heard.some((said) => said.includes("p-bob")), "a member is shown the forge");
  assert.ok(!heard.some((said) => said.includes(second) || said.includes(invite)), "but no invite's code");
  assert.equal((await move(ada, "Forge", "home", "revoke", { code: second })).http, 200);
  await refused(move(cat, "Forge", "home", "join", { code: second, name: "Cat" }), ada, "Forge", "home");
});

test("a forge keeps an admin, and whoever is removed is out", async () => {
  await refused(move(ada, "Forge", "home", "set_role", { who: "p-ada", role: "viewer" }), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "leave"), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "remove", { who: "p-ada" }), ada, "Forge", "home");
  await refused(move(bob, "Forge", "home", "set_role", { who: "p-bob", role: "admin" }), ada, "Forge", "home");

  assert.equal((await move(ada, "Forge", "home", "set_role", { who: "p-bob", role: "participant" })).fields.members["p-bob"], "participant");
  assert.equal((await move(bob, "Forge", "home", "rename", { name: "Robert" })).fields.names["p-bob"], "Robert");

  const gone = await move(ada, "Forge", "home", "remove", { who: "p-bob" });
  assert.deepEqual(gone.fields.members, { "p-ada": "admin" });
  assert.deepEqual(gone.fields.names, { "p-ada": "Ada" });
  assert.deepEqual(Object.keys((await read(bob, "Forge", "home")).fields).filter((f) => !["created", "updated"].includes(f)), ["status"], "whoever is out sees that the forge is there and nothing in it");
  assert.equal((await read(cat, "Forge", "home")).http, 403, "and whoever was never in it sees nothing");
});

test("an app is in one forge at a time, and only one that was offered is added", async () => {
  assert.equal((await move(ada, "Forge", "second", "found", { title: "Second", name: "Ada" })).http, 200);
  await refused(move(ada, "Forge", "home", "add_app", { app: "lists" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "offer", { app: "lists" })).http, 200);
  assert.equal((await move(ada, "Forge", "second", "offer", { app: "lists" })).http, 200);
  await move(ada, "Forge", "home", "add_app", { app: "lists" });
  assert.deepEqual((await settled(ada, "home")).apps, ["lists"]);
  assert.deepEqual((await settled(ada, "home")).offered, [], "an app that is in the forge is no longer on offer");
  assert.equal((await read(system(), "App", "lists")).fields.forge, "home");
  assert.equal((await read(ada, "App", "lists")).http, 403, "people read where an app is from their forge, not from the app");

  await move(ada, "Forge", "second", "add_app", { app: "lists" });
  const turned_away = await settled(ada, "second");
  assert.deepEqual(turned_away.apps, []);
  assert.equal(turned_away.refused, "lists");
  assert.equal((await read(system(), "App", "lists")).fields.forge, "home");

  assert.equal((await move(ada, "Forge", "home", "remove_app", { app: "lists" })).http, 200);
  assert.deepEqual((await settled(ada, "home")).offered, ["lists"], "an app that was taken out can be added again");
  await move(ada, "Forge", "second", "add_app", { app: "lists" });
  assert.deepEqual((await settled(ada, "second")).apps, ["lists"]);
  assert.equal((await read(system(), "App", "lists")).fields.forge, "second");
});

test("an admin who does not own the install offers nothing, and the runner puts what an agent built in its forge", async () => {
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "admin" });
  assert.equal((await move(bob, "Forge", "home", "join", { code: invite, name: "Bob" })).http, 200);
  await refused(move(bob, "Forge", "home", "offer", { app: "ledger" }), ada, "Forge", "home");
  await refused(move(bob, "Forge", "home", "add_app", { app: "ledger" }), ada, "Forge", "home");
  await refused(move(bob, "Forge", "home", "built", { app: "ledger" }), ada, "Forge", "home");

  assert.equal((await move(runner(), "Forge", "home", "built", { app: "ledger" })).http, 200);
  assert.deepEqual((await settled(ada, "home")).apps, ["ledger"]);
  assert.equal((await read(runner(), "Forge", "home")).fields.invites, undefined, "the runner reads no invites");
  assert.notEqual((await move(runner(), "Forge", "home", "invite", { code: code(), role: "admin" })).http, 200);
});

test("the runner takes for an agent only a name that no forge has had, and lets go of one that was not built", async () => {
  // `lists` was an app of a forge before, and `molten` is the system's own.
  await move(runner(), "Forge", "home", "built", { app: "lists" });
  const turned_away = await settled(ada, "home");
  assert.equal(turned_away.refused, "lists");
  assert.ok(!turned_away.apps.includes("lists"));
  await refused(move(runner(), "Forge", "home", "built", { app: "molten" }), ada, "Forge", "home");

  await move(runner(), "Forge", "home", "built", { app: "notes" });
  assert.ok((await settled(ada, "home")).apps.includes("notes"));
  assert.equal((await read(system(), "App", "notes")).fields.building, true, "the gateway is told that there is no app of this name yet");
  await refused(move(bob, "Forge", "home", "unbuilt", { app: "notes" }), ada, "Forge", "home");
  assert.equal((await move(runner(), "Forge", "home", "unbuilt", { app: "notes" })).http, 200);
  assert.ok(!(await settled(ada, "home")).apps.includes("notes"));
  // The name is as free as it was, for this forge or another.
  await move(runner(), "Forge", "second", "built", { app: "notes" });
  assert.ok((await settled(ada, "second")).apps.includes("notes"));

  // Once the app is built, the forge says so, and from then on the name is not let go of this way.
  await refused(move(bob, "Forge", "second", "settled", { app: "notes" }), ada, "Forge", "second");
  assert.equal((await move(runner(), "Forge", "second", "settled", { app: "notes" })).http, 200);
  for (let i = 0; i < 100 && (await read(system(), "App", "notes")).fields.building; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await read(system(), "App", "notes")).fields.building, false);
  await move(runner(), "Forge", "second", "unbuilt", { app: "notes" });
  assert.ok((await settled(ada, "second")).apps.includes("notes"), "an app that was built stays in its forge");
  assert.equal((await read(system(), "App", "notes")).fields.forge, "second");
});

test("a key for an agent is its maker's to read and to take back, and the gateway reads whose it is", async () => {
  assert.equal((await move(bob, "AgentKey", "k1", "make", { name: "Bob's laptop", forge: "home" })).http, 200);
  assert.equal((await read(system(), "AgentKey", "k1")).fields.who, "p-bob");
  assert.equal((await read(ada, "AgentKey", "k1")).http, 403);
  assert.equal((await ask(ada, "GET", "AgentKey")).rows.length, 0);
  await refused(move(ada, "AgentKey", "k1", "revoke"), bob, "AgentKey", "k1");
  assert.equal((await move(bob, "AgentKey", "k1", "revoke")).http, 200);
  assert.equal((await read(system(), "AgentKey", "k1")).fields.who, null, "a key that was taken back is nobody's");
  assert.notEqual((await move(bob, "AgentKey", "k1", "revoke")).http, 200);
});

test("a key for a whole forge counts only while an admin's approval of it stands", async () => {
  const kim = person("p-kim");
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "editor" });
  assert.equal((await move(kim, "Forge", "home", "join", { code: invite, name: "Kim" })).http, 200);
  const key = async (id) => (await read(system(), "AgentKey", id)).fields;
  const until = async (what, look) => { for (let i = 0; i < 100; i++) { if (await look()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`${what} did not happen`); };

  const made = await move(kim, "AgentKey", "w1", "make_wide", { name: "Kim's builder", forge: "home" });
  assert.equal(made.fields.wide, true);
  assert.equal(made.fields.approved_by, null, "nobody has approved a key that was only just made");
  await refused(move(ada, "Forge", "home", "approve_key", { key: "w1" }), ada, "Forge", "home");
  await refused(move(cat, "Forge", "home", "want_key", { key: "w1", name: "Cat's" }), ada, "Forge", "home");
  assert.equal((await move(kim, "Forge", "home", "want_key", { key: "w1", name: "Kim's builder" })).fields.keys.w1.who, "p-kim");
  await refused(move(kim, "Forge", "home", "approve_key", { key: "w1" }), ada, "Forge", "home");
  assert.notEqual((await move(kim, "AgentKey", "w1", "approve", { who: "p-kim", by: "p-kim" })).http, 200, "nobody approves a key but its forge");
  assert.equal((await key("w1")).approved_by, null);

  assert.equal((await move(ada, "Forge", "home", "approve_key", { key: "w1" })).fields.keys.w1.approved_by, "p-ada");
  await until("the key hearing of its approval", async () => (await key("w1")).approved_by === "p-ada");
  assert.equal((await key("w1")).who, "p-kim");

  // An admin takes the approval back, and the key is nobody's.
  assert.equal((await move(ada, "Forge", "home", "end_key", { key: "w1" })).fields.keys.w1, undefined);
  await until("the key ending", async () => (await key("w1")).who === null);
  assert.equal((await key("w1")).approved_by, null);

  // Its own person gives a key up, and nobody else who is no admin does.
  await move(ada, "AgentKey", "w2", "make_wide", { name: "Ada's builder", forge: "home" });
  await move(ada, "Forge", "home", "want_key", { key: "w2", name: "Ada's builder" });
  await move(ada, "Forge", "home", "approve_key", { key: "w2" });
  await until("the key hearing of its approval", async () => (await key("w2")).approved_by === "p-ada");
  await refused(move(kim, "Forge", "home", "end_key", { key: "w2" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "end_key", { key: "w2" })).http, 200);
  await until("the key ending", async () => (await key("w2")).who === null);

  // An approval reaches only a key of whoever asked for it in the forge, and only a key of that forge.
  await move(kim, "AgentKey", "w3", "make_wide", { name: "Kim's other", forge: "home" });
  await move(ada, "Forge", "home", "want_key", { key: "w3", name: "Not mine" });
  await move(ada, "Forge", "home", "approve_key", { key: "w3" });
  await move(kim, "AgentKey", "w4", "make_wide", { name: "For elsewhere", forge: "second" });
  await move(kim, "Forge", "home", "want_key", { key: "w4", name: "For elsewhere" });
  await move(ada, "Forge", "home", "approve_key", { key: "w4" });
  await move(kim, "AgentKey", "n1", "make", { name: "For some apps", forge: "home" });
  await move(kim, "Forge", "home", "want_key", { key: "n1", name: "For some apps" });
  await move(ada, "Forge", "home", "approve_key", { key: "n1" });
  await new Promise((r) => setTimeout(r, 400));
  for (const id of ["w3", "w4", "n1"]) assert.equal((await key(id)).approved_by, null, `${id} is approved by nobody`);
  for (const id of ["w3", "w4", "n1"]) await move(ada, "Forge", "home", "end_key", { key: id });
});

test("an agent with a key for a whole forge takes a name there if its person may build, and does nothing else of Molten's own", async () => {
  // As the node sees an agent that came with such a key: its person, and that it is an agent that builds.
  const agentOf = (subject) => stack.token({ subject, agent: "outside", agentKind: "builder" });
  const cy = person("p-cy");
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "participant" });
  await move(cy, "Forge", "home", "join", { code: invite, name: "Cy" });

  await refused(move(agentOf("p-cy"), "Forge", "home", "begin_app", { app: "errands" }), ada, "Forge", "home");
  await refused(move(agentOf("p-cat"), "Forge", "home", "begin_app", { app: "errands" }), ada, "Forge", "home");
  assert.equal((await move(agentOf("p-kim"), "Forge", "home", "begin_app", { app: "errands" })).http, 200, "an editor's agent takes a name");
  assert.ok((await settled(ada, "home")).apps.includes("errands"));
  assert.equal((await read(system(), "App", "errands")).fields.building, true);
  await refused(move(agentOf("p-kim"), "Forge", "home", "settled", { app: "errands" }), ada, "Forge", "home");
  await move(runner(), "Forge", "home", "unbuilt", { app: "errands" });
  await settled(ada, "home");

  assert.equal((await read(agentOf("p-kim"), "Forge", "home")).fields.members, undefined, "such an agent reads what the forge is called and its apps, and not its people");
  assert.notEqual((await move(agentOf("p-ada"), "Forge", "agents", "found", { title: "Agent's", name: "Ada" })).http, 200, "the owner's agent founds no forge");
  await refused(move(agentOf("p-ada"), "Forge", "home", "invite", { code: code(), role: "admin" }), ada, "Forge", "home");
  await refused(move(agentOf("p-ada"), "Forge", "home", "approve_key", { key: "w1" }), ada, "Forge", "home");
  assert.notEqual((await move(agentOf("p-ada"), "AgentKey", "a1", "make_wide", { name: "More", forge: "home" })).http, 200, "and makes no key");
  assert.notEqual((await move(agentOf("p-ada"), "Connection", "c-agent", "add_on_host", { forge: "home", kind: "claude-code", title: "Host", settings: "{}", sealed: "" })).http, 200);
});

test("a move that an agent was refused waits for one answer, from somebody in the forge", async () => {
  const id = code();
  const about = { id, turn: "t0", by: "p-bob", app: "ledger", thing: "Entry", move_name: "add", record: "", input: "{\"sum\":3}" };
  await refused(move(bob, "Forge", "home", "refer", about), ada, "Forge", "home");
  await refused(move(runner(), "Forge", "home", "refer", { ...about, by: "p-cat" }), ada, "Forge", "home");
  await refused(move(runner(), "Forge", "home", "refer", { ...about, app: "elsewhere" }), ada, "Forge", "home");
  assert.equal((await move(runner(), "Forge", "home", "refer", about)).http, 200);
  assert.equal((await read(bob, "Forge", "home")).fields.asks[id].state, "Waiting", "everyone in the forge sees what waits");

  await refused(move(cat, "Forge", "home", "answer", { id, approve: true }), ada, "Forge", "home");
  await refused(move(runner(), "Forge", "home", "answer", { id, approve: true }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "answer", { id, approve: true })).http, 200);
  const answered = (await read(bob, "Forge", "home")).fields.asks[id];
  assert.equal(answered.state, "Approved");
  assert.equal(answered.answered_by, "p-ada");
  await refused(move(bob, "Forge", "home", "answer", { id, approve: false }), ada, "Forge", "home");
});

test("a run is its asker's to read and the runner's to answer, and ends once", async () => {
  const asked = await move(bob, "Run", "t1", "ask", { forge: "home", app: "chores", thread: "c1", wide: false, text: "What needs doing?", brief: "" });
  assert.equal(asked.http, 200);
  assert.equal(asked.fields.asker, "p-bob", "who asks is whoever made the record");
  assert.equal((await read(ada, "Run", "t1")).http, 403, "nobody else reads what somebody asked");
  assert.equal((await ask(ada, "GET", "Run")).rows.length, 0);

  await refused(move(bob, "Run", "t1", "start", { connection: "", model: "", payer: "" }), bob, "Run", "t1");
  await refused(move(runner(), "Run", "t1", "finish", { reply: "Too soon.", tokens_in: 0, tokens_out: 0 }), bob, "Run", "t1");
  assert.equal((await move(runner(), "Run", "t1", "start", { connection: "k1", model: "m", payer: "p-bob" })).http, 200);
  await refused(move(runner(), "Run", "t1", "start", { connection: "k1", model: "m", payer: "p-bob" }), bob, "Run", "t1");
  assert.equal((await move(runner(), "Run", "t1", "note", { tool: "use_app", app: "chores", outcome: "refused", said: "Not for a viewer.", ask: "" })).http, 200);
  assert.equal((await move(runner(), "Run", "t1", "stream", { reply: "The b" })).fields.reply, "The b");
  await refused(move(bob, "Run", "t1", "finish", { reply: "I answer myself.", tokens_in: 0, tokens_out: 0 }), bob, "Run", "t1");
  await refused(move(bob, "Run", "t1", "stream", { reply: "I write myself." }), bob, "Run", "t1");
  await refused(move(bob, "Run", "t1", "stall"), bob, "Run", "t1");

  const done = await move(runner(), "Run", "t1", "finish", { reply: "The bins.", tokens_in: 12, tokens_out: 3 });
  assert.equal(done.fields.status, "Done");
  const mine = (await read(bob, "Run", "t1")).fields;
  assert.equal(mine.reply, "The bins.");
  assert.equal(mine.steps.length, 1);
  await refused(move(runner(), "Run", "t1", "abandon", { why: "Changed my mind." }), bob, "Run", "t1");
  await refused(move(runner(), "Run", "t1", "note", { tool: "x", app: "", outcome: "ok", said: "", ask: "" }), bob, "Run", "t1");
});

test("a run is read by whoever the runner shows it to, and a thread is its owner's to share", async () => {
  await move(bob, "Run", "s1", "ask", { forge: "home", app: "chores", thread: "c2", wide: false, text: "Ours.", brief: "" });
  await refused(move(bob, "Run", "s1", "show", { readers: ["p-ada"] }), bob, "Run", "s1");
  assert.equal((await read(ada, "Run", "s1")).http, 403);
  assert.equal((await move(runner(), "Run", "s1", "show", { readers: ["p-ada"] })).http, 200);
  assert.equal((await read(ada, "Run", "s1")).fields.text, "Ours.", "a reader reads all of it");
  assert.deepEqual((await ask(ada, "GET", "Run")).rows.map((r) => r.id), ["s1"], "and finds it among the runs, without the ones not shown to them");
  assert.equal((await read(cat, "Run", "s1")).http, 403);
  assert.equal((await ask(cat, "GET", "Run")).rows.length, 0);
  await move(runner(), "Run", "s1", "show", { readers: [] });
  assert.equal((await read(ada, "Run", "s1")).http, 403, "whoever is taken off reads it no more");
  assert.equal((await read(bob, "Run", "s1")).fields.asker, "p-bob", "the asker reads it whoever else does");

  const opened = await move(bob, "Thread", "th1", "open", { forge: "home", app: "chores" });
  assert.equal(opened.fields.owner, "p-bob");
  assert.equal((await read(ada, "Thread", "th1")).http, 403, "a thread is nobody else's to read until it is shared");
  await refused(move(ada, "Thread", "th1", "share", { readers: ["p-ada"], askers: ["p-ada"] }), bob, "Thread", "th1");
  assert.equal((await move(bob, "Thread", "th1", "share", { readers: ["p-ada"], askers: [] })).http, 200);
  assert.deepEqual((await read(ada, "Thread", "th1")).fields.readers, ["p-ada"]);
  assert.deepEqual((await ask(ada, "GET", "Thread")).rows.map((r) => r.id), ["th1"]);
  assert.equal((await read(cat, "Thread", "th1")).http, 403);
  await refused(move(ada, "Thread", "th1", "close"), bob, "Thread", "th1");
  await move(bob, "Thread", "th1", "share", { readers: [], askers: [] });
  assert.equal((await read(ada, "Thread", "th1")).http, 403);
});

test("a connection is its owner's, its secret is nobody's to read but the runner's, and only the install's owner makes one on the host", async () => {
  const made = await move(bob, "Connection", "k1", "add", { forge: "home", title: "Bob's key", settings: "{\"api\":\"openai-completions\",\"model\":\"m\"}", sealed: "v1.a.b.c" });
  assert.equal(made.http, 200);
  assert.equal(made.fields.kind, "native");
  assert.equal(made.fields.owner, "p-bob");
  assert.equal(made.fields.sealed, undefined, "not even its owner reads the sealed secret back");
  assert.equal((await read(runner(), "Connection", "k1")).fields.sealed, "v1.a.b.c");
  assert.equal((await read(ada, "Connection", "k1")).http, 403, "an admin of the forge reads nothing of a connection that is not lent");
  assert.equal((await ask(ada, "GET", "Connection")).rows.length, 0);

  await refused(move(bob, "Connection", "k2", "add_on_host", { forge: "home", kind: "claude-code", title: "The host's", settings: "{}", sealed: "" }), runner(), "Connection", "k2");
  assert.equal((await move(ada, "Connection", "k2", "add_on_host", { forge: "home", kind: "claude-code", title: "Ada's Claude", settings: "{}", sealed: "" })).http, 200);

  await refused(move(ada, "Connection", "k1", "lend", { lent: true }), bob, "Connection", "k1");
  await refused(move(bob, "Connection", "k1", "checked", { result: "{}" }), bob, "Connection", "k1");
  assert.equal((await move(runner(), "Connection", "k1", "checked", { result: "{\"ok\":true}" })).http, 200);
  assert.equal((await move(bob, "Connection", "k1", "lend", { lent: true })).http, 200);
  const seen = (await read(ada, "Connection", "k1")).fields;
  assert.equal(seen.title, "Bob's key", "once lent, others see that it is there");
  assert.equal(seen.settings, undefined);
  assert.equal(seen.sealed, undefined);
  await refused(move(ada, "Connection", "k1", "remove"), bob, "Connection", "k1");

  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "participant" });
  await move(person("p-dee"), "Forge", "home", "join", { code: invite, name: "Dee" });
  await refused(move(person("p-dee"), "Forge", "home", "use_connection", { connection: "k1" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "use_connection", { connection: "k1" })).fields.connection, "k1");
  assert.equal((await move(bob, "Forge", "home", "prefer", { connection: "k1" })).fields.prefers["p-bob"], "k1");
  assert.equal((await move(bob, "Connection", "k1", "remove")).fields.status, "Removed");
  assert.equal((await read(runner(), "Connection", "k1")).fields.sealed, "", "a connection that was removed keeps no secret");
});

test("only an admin says which app's agent acts in the whole forge, what fills a slot, and which templates come in", async () => {
  for (const [name, input] of [["trust", { app: "chores", wide: true }], ["fill", { slot: "ask", with: "chores/ask" }], ["install", { template: "agent", wide: true }]]) {
    await refused(move(person("p-dee"), "Forge", "home", name, input), ada, "Forge", "home");
  }
  assert.deepEqual((await move(ada, "Forge", "home", "trust", { app: "chores", wide: true })).fields.wide, ["chores"]);
  assert.equal((await move(ada, "Forge", "home", "fill", { slot: "ask", with: "chores/ask" })).fields.slots.ask, "chores/ask");
  assert.deepEqual((await move(ada, "Forge", "home", "trust", { app: "chores", wide: false })).fields.wide, []);
  assert.equal((await move(ada, "Forge", "home", "fill", { slot: "ask", with: "" })).fields.slots.ask, undefined);
});

test("a device link is used once, by the gateway alone, with its code", async () => {
  const secret = code();
  assert.equal((await move(ada, "DeviceLink", "d1", "offer", { code: secret })).http, 200);
  assert.equal((await read(ada, "DeviceLink", "d1")).http, 403, "nobody reads a link back");
  assert.notEqual((await move(ada, "DeviceLink", "d1", "redeem", { code: secret })).http, 200, "a person does not redeem");
  assert.notEqual((await move(system(), "DeviceLink", "d1", "redeem", { code: "another code entirely" })).http, 200);

  const used = await move(system(), "DeviceLink", "d1", "redeem", { code: secret });
  assert.equal(used.http, 200);
  assert.equal(used.fields.who, "p-ada");
  assert.notEqual((await move(system(), "DeviceLink", "d1", "redeem", { code: secret })).http, 200);
});

test("an admin says what a forge looks like and keeps themes for it, which only its people read, and anyone in it says how it looks for themselves", async () => {
  const invite = code();
  const dan = person("p-dan");
  await move(ada, "Forge", "home", "invite", { code: invite, role: "viewer" });
  assert.equal((await move(cat, "Forge", "home", "join", { code: invite, name: "Cat" })).http, 200);

  const dusk = JSON.stringify({ tokens: { "color-accent": "#aa3300" } });
  await refused(move(cat, "Forge", "home", "keep_theme", { id: "t1", title: "Dusk", tokens: dusk }), ada, "Forge", "home");
  await refused(move(dan, "Forge", "home", "keep_theme", { id: "t1", title: "Dusk", tokens: dusk }), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "keep_theme", { id: "t1", title: "Dusk", tokens: "x".repeat(4001) }), ada, "Forge", "home");
  const kept = await move(ada, "Forge", "home", "keep_theme", { id: "t1", title: "Dusk", tokens: dusk });
  assert.deepEqual(kept.fields.themes, { t1: { title: "Dusk", tokens: dusk, by: "p-ada" } });
  assert.equal((await read(cat, "Forge", "home")).fields.themes.t1.title, "Dusk", "whoever is in the forge reads its themes");
  assert.equal((await read(dan, "Forge", "home")).http, 403, "and nobody outside it does");
  assert.notEqual((await move(dan, "Theme", "t2", "keep", { forge: "home", title: "Stray", tokens: dusk })).http, 200, "nobody keeps a theme anywhere else in Molten's own records");
  assert.equal((await move(ada, "Forge", "home", "keep_theme", { id: "t1", title: "Dusk", tokens: "{}" })).fields.themes.t1.tokens, "{}", "keeping one again writes it anew");
  for (let i = 2; i <= 8; i++) assert.equal((await move(ada, "Forge", "home", "keep_theme", { id: `t${i}`, title: "More", tokens: "{}" })).http, 200);
  await refused(move(ada, "Forge", "home", "keep_theme", { id: "t9", title: "One too many", tokens: "{}" }), ada, "Forge", "home");

  await refused(move(cat, "Forge", "home", "set_theme", { theme: "molten_system/t1" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "set_theme", { theme: "molten_system/t1" })).fields.theme, "molten_system/t1");
  await refused(move(dan, "Forge", "home", "look", { theme: "ember", mode: "dark" }), ada, "Forge", "home");
  await refused(move(cat, "Forge", "home", "look", { theme: "ember", mode: "sideways" }), ada, "Forge", "home");
  const looked = await move(cat, "Forge", "home", "look", { theme: "ember", mode: "dark" });
  assert.deepEqual(looked.fields.looks, { "p-cat": { theme: "ember", mode: "dark" } });
  assert.equal(looked.fields.theme, "molten_system/t1", "their own look leaves the forge's as it was");

  await refused(move(cat, "Forge", "home", "drop_theme", { id: "t1" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "drop_theme", { id: "t1" })).fields.themes.t1, undefined);
  await refused(move(ada, "Forge", "home", "drop_theme", { id: "t1" }), ada, "Forge", "home");
  assert.deepEqual((await move(ada, "Forge", "home", "remove", { who: "p-cat" })).fields.looks, {}, "whoever is out leaves no look behind");
});

test("an admin says what a forge and its apps are called, and takes an offered name back", async () => {
  // Cat is a viewer of `home`, Ada its admin.
  await refused(move(cat, "Forge", "home", "retitle", { title: "Cat's" }), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "retitle", { title: "" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "retitle", { title: "The house" })).fields.title, "The house");

  const app = (await read(ada, "Forge", "home")).fields.apps[0];
  await refused(move(cat, "Forge", "home", "entitle", { app, title: "Mine" }), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "entitle", { app: "not_here", title: "Stray" }), ada, "Forge", "home");
  assert.deepEqual((await move(ada, "Forge", "home", "entitle", { app, title: "Money" })).fields.titles, { [app]: "Money" });
  assert.deepEqual((await move(runner(), "Forge", "home", "entitle", { app, title: "" })).fields.titles, {}, "an app with no title goes by its name");

  assert.equal((await move(ada, "Forge", "home", "offer", { app: "typo" })).http, 200);
  await refused(move(cat, "Forge", "home", "withdraw", { app: "typo" }), ada, "Forge", "home");
  assert.ok(!(await move(ada, "Forge", "home", "withdraw", { app: "typo" })).fields.offered.includes("typo"));
  await refused(move(ada, "Forge", "home", "withdraw", { app: "typo" }), ada, "Forge", "home");
});

test("a name that no app has is offered no longer once the steward says so, and the forge says why", async () => {
  await move(ada, "Forge", "home", "offer", { app: "mistyped" });
  await refused(move(ada, "Forge", "home", "not_there", { app: "mistyped" }), ada, "Forge", "home");
  await refused(move(steward(), "Forge", "home", "not_there", { app: "never_offered" }), ada, "Forge", "home");
  assert.equal((await move(steward(), "Forge", "home", "not_there", { app: "mistyped" })).http, 200);
  const now = (await read(ada, "Forge", "home")).fields;
  assert.ok(!now.offered.includes("mistyped") && now.refused === "mistyped" && now.refused_why.length > 0);
  assert.equal((await move(ada, "Forge", "home", "offer", { app: "another" })).fields.refused_why, "", "the next offer starts clean");
  await move(ada, "Forge", "home", "withdraw", { app: "another" });
});

test("an app that was deleted leaves its forge for good, and one that is still being built does not", async () => {
  await move(runner(), "Forge", "home", "built", { app: "doomed" });
  await settled(ada, "home");
  assert.equal((await move(steward(), "Forge", "home", "lost", { app: "doomed" })).http, 200);
  assert.ok((await settled(ada, "home")).apps.includes("doomed"), "a name whose app is not built yet is not lost");
  await move(runner(), "Forge", "home", "settled", { app: "doomed" });
  await until(async () => (await read(system(), "App", "doomed")).fields.building === false);
  await move(ada, "Forge", "home", "trust", { app: "doomed", wide: true });
  await move(ada, "Forge", "home", "entitle", { app: "doomed", title: "Doomed" });
  await refused(move(ada, "Forge", "home", "lost", { app: "doomed" }), ada, "Forge", "home");
  assert.equal((await move(runner(), "Forge", "home", "lost", { app: "doomed" })).http, 200);
  const now = await settled(ada, "home");
  assert.ok(!now.apps.includes("doomed") && !now.offered.includes("doomed") && !now.wide.includes("doomed") && now.titles.doomed === undefined);
  assert.equal((await read(system(), "App", "doomed")).fields.status, "Free");
  await move(runner(), "Forge", "home", "built", { app: "doomed" });
  assert.ok(!(await settled(ada, "home")).apps.includes("doomed"), "the node gives a deleted app's name to no other, so no forge takes it again");
});

test("a run is stopped by its asker or by whoever pays for it, once, and says when it ended", async () => {
  await move(bob, "Run", "st1", "ask", { forge: "home", app: "chores", thread: "c1", wide: false, text: "Long.", brief: "" });
  await refused(move(ada, "Run", "st1", "stop"), bob, "Run", "st1");
  await refused(move(runner(), "Run", "st1", "stop"), bob, "Run", "st1");
  const stopped = (await move(bob, "Run", "st1", "stop")).fields;
  assert.deepEqual([stopped.status, stopped.reply], ["Failed", "Stopped."]);
  assert.ok(stopped.ended >= stopped.created);
  await refused(move(bob, "Run", "st1", "stop"), bob, "Run", "st1");
  await refused(move(runner(), "Run", "st1", "start", { connection: "", model: "", payer: "" }), bob, "Run", "st1");

  await move(bob, "Run", "st2", "ask", { forge: "home", app: "chores", thread: "c1", wide: false, text: "Long.", brief: "" });
  assert.equal((await read(bob, "Run", "st2")).fields.ended, null, "a run that goes on has not ended");
  await move(runner(), "Run", "st2", "start", { connection: "k", model: "m", payer: "p-ada" });
  await move(runner(), "Run", "st2", "show", { readers: ["p-ada"] });
  assert.equal((await move(ada, "Run", "st2", "stop")).fields.status, "Failed", "the payer of a run in their thread stops it");
  await refused(move(runner(), "Run", "st2", "finish", { reply: "Late.", tokens_in: 0, tokens_out: 0 }), bob, "Run", "st2");

  for (const [id, end] of [["st3", ["finish", { reply: "Done.", tokens_in: 0, tokens_out: 0 }]], ["st4", ["abandon", { why: "No." }]]]) {
    await move(bob, "Run", id, "ask", { forge: "home", app: "chores", thread: "c1", wide: false, text: "Short.", brief: "" });
    await move(runner(), "Run", id, "start", { connection: "k", model: "m", payer: "p-bob" });
    const ended = (await move(runner(), "Run", id, ...end)).fields;
    assert.ok(ended.ended >= ended.created, `${end[0]} says when`);
  }
});

test("a run that waits its turn says behind which run, as only the runner tells it, and is still its asker's to stop", async () => {
  await move(bob, "Run", "w1", "ask", { forge: "home", app: "chores", thread: "c1", wide: false, text: "Second.", brief: "" });
  assert.equal((await read(bob, "Run", "w1")).fields.behind, "", "a run waits behind none until the runner says so");
  await refused(move(bob, "Run", "w1", "wait", { behind: "st3" }), bob, "Run", "w1");
  const waits = (await move(runner(), "Run", "w1", "wait", { behind: "st3" })).fields;
  assert.deepEqual([waits.status, waits.behind], ["Asked", "st3"]);
  assert.equal((await move(runner(), "Run", "w1", "wait", { behind: "" })).fields.behind, "", "what it waits behind changes as those ahead end");
  await move(runner(), "Run", "w1", "wait", { behind: "st3" });
  const started = (await move(runner(), "Run", "w1", "start", { connection: "k", model: "m", payer: "p-bob" })).fields;
  assert.deepEqual([started.status, started.behind], ["Running", ""], "a run that was taken up waits no more");
  await refused(move(runner(), "Run", "w1", "wait", { behind: "st3" }), bob, "Run", "w1");

  await move(bob, "Run", "w2", "ask", { forge: "home", app: "chores", thread: "c1", wide: false, text: "Third.", brief: "" });
  await move(runner(), "Run", "w2", "wait", { behind: "w1" });
  assert.equal((await move(bob, "Run", "w2", "stop")).fields.status, "Failed", "whoever asked takes a waiting question back");
  await refused(move(runner(), "Run", "w2", "wait", { behind: "w1" }), bob, "Run", "w2");
});

test("a closed thread is its owner's to reopen, as theirs alone until it is shared anew", async () => {
  await move(bob, "Thread", "th2", "open", { forge: "home", app: "chores" });
  await move(bob, "Thread", "th2", "share", { readers: ["p-ada"], askers: ["p-ada"] });
  await refused(move(bob, "Thread", "th2", "reopen"), bob, "Thread", "th2");
  await move(bob, "Thread", "th2", "close");
  assert.equal((await read(ada, "Thread", "th2")).http, 403);
  assert.notEqual((await move(ada, "Thread", "th2", "reopen")).http, 200, "nobody else reopens it");
  const again = (await move(bob, "Thread", "th2", "reopen")).fields;
  assert.deepEqual([again.status, again.owner, again.readers, again.askers], ["Open", "p-bob", [], []]);
  assert.equal((await read(ada, "Thread", "th2")).http, 403, "reopening lets nobody back in by itself");
  assert.equal((await move(bob, "Thread", "th2", "share", { readers: ["p-ada"], askers: [] })).http, 200);
  assert.deepEqual((await read(ada, "Thread", "th2")).fields.readers, ["p-ada"]);
});

test("a run for somebody who is not there may be held to some moves, and only the service offers a link for somebody", async () => {
  const asks = { asker: "p-bob", forge: "home", app: "chores", thread: "auto", wide: true, text: "Do it.", brief: "", only: ["chores"] };
  assert.deepEqual((await move(runner(), "Run", "h1", "ask_for", asks)).fields.moves, [], "said without moves, it is held to none");
  assert.deepEqual((await move(runner(), "Run", "h2", "ask_for", { ...asks, moves: ["chores/Chore.add"] })).fields.moves, ["chores/Chore.add"]);
  assert.notEqual((await move(runner(), "Run", "h3", "ask_for", { ...asks, moves: Array.from({ length: 33 }, (_, i) => `chores/Chore.m${i}`) })).http, 200);

  const secret = code() + code();
  assert.notEqual((await move(ada, "DeviceLink", "o1", "offer_for", { who: "p-bob", code: secret })).http, 200, "nobody offers a link in somebody else's name");
  assert.equal((await move(system(), "DeviceLink", "o1", "offer_for", { who: "p-ada", code: secret })).http, 200);
  assert.equal((await move(system(), "DeviceLink", "o1", "redeem", { code: secret })).fields.who, "p-ada");

  await refused(move(ada, "Template", "t1", "list", { title: "Mine", summary: "", wide: false, fills: "" }), ada, "Template", "t1");
  assert.equal((await move(steward(), "Template", "t1", "list", { title: "One", summary: "", wide: false, fills: "", agent: true })).fields.agent, true);
  assert.equal((await move(steward(), "Template", "t1", "list", { title: "One", summary: "", wide: false, fills: "" })).fields.agent, false);
});

test("feedback is read by its author, the install's owner and the forge's admins, and nobody else", async () => {
  const seen = { forge_title: "Second", screen: "app", app: "chores", app_title: "Chores", page: "", at: "c1", about: "", element: "", browser: "a browser", page_version: 3, shell: "shell-x", width: 390, height: 844, device: "phone", theme: "molten", mode: "dark" };
  const send = (who, id, input = {}) => move(who, "Feedback", id, "send", { forge: "home", name: "Dee", text: "The list jumps when I add one.", seen, ...input });
  const dee = person("p-dee");
  const eve = person("p-eve");
  const sent = (await send(dee, "f1")).fields;
  assert.deepEqual([sent.status, sent.author, sent.text, sent.seen, sent.readers, sent.notes], ["Open", "p-dee", "The list jumps when I add one.", seen, [], []]);
  assert.notEqual((await send(dee, "f2", { text: "" })).http, 200);
  assert.notEqual((await send(dee, "f2", { seen: { ...seen, at: "x".repeat(201) } })).http, 200);

  // Ada owns the install, and eve is let read it as an admin of its forge once the steward says that she is one.
  assert.equal((await read(ada, "Feedback", "f1")).fields.text, sent.text);
  assert.equal((await read(eve, "Feedback", "f1")).http, 403);
  assert.equal((await ask(eve, "GET", "Feedback")).rows.length, 0);
  await refused(move(eve, "Feedback", "f1", "take", { readers: ["p-eve"], molten: "", kernel: "" }), dee, "Feedback", "f1");
  assert.equal((await read(steward(), "Feedback", "f1")).fields.text, undefined, "the steward reads whose it is and not what it says");
  assert.equal((await move(steward(), "Feedback", "f1", "take", { readers: ["p-eve"], molten: "aaa", kernel: "bbb" })).http, 200);
  assert.equal((await read(eve, "Feedback", "f1")).fields.text, sent.text);
  await move(steward(), "Feedback", "f1", "take", { readers: ["p-eve"], molten: "ccc", kernel: "ddd" });
  const kept = (await read(eve, "Feedback", "f1")).fields;
  assert.deepEqual([kept.molten, kept.kernel], ["aaa", "bbb"], "what ran when it came in stays as it was said");

  // Its author adds to it, and those it is for say what came of it.
  assert.equal((await move(dee, "Feedback", "f1", "note", { text: "Only on the phone." })).http, 200);
  await refused(move(dee, "Feedback", "f1", "done", {}), dee, "Feedback", "f1");
  const agent = stack.token({ subject: "p-eve", agent: "Claude Code", agentKind: "builder" });
  assert.equal((await ask(agent, "GET", "tdata/Feedback?$filter=status eq 'Open'")).rows.length, 1);
  const done = (await move(agent, "Feedback", "f1", "done", { note: "It keeps its place now." })).fields;
  assert.equal(done.status, "Done");
  assert.deepEqual(done.notes.map((n) => [n.by, n.agent, n.text]), [["p-dee", "", "Only on the phone."], ["p-eve", "Claude Code", "It keeps its place now."]]);
  await refused(move(eve, "Feedback", "f1", "done", {}), dee, "Feedback", "f1");
  const owners = stack.token({ subject: "p-ada", agent: "Claude Code", agentKind: "builder" });
  assert.equal((await move(owners, "Feedback", "f1", "reopen")).fields.status, "Open", "an agent of the install's owner acts on all of it");
  assert.equal((await move(system(), "Feedback", "f1", "done")).fields.status, "Done", "and so does the service, for the command on the machine");

  await move(steward(), "Feedback", "f1", "take", { readers: [], molten: "", kernel: "" });
  assert.equal((await read(eve, "Feedback", "f1")).http, 403, "whoever is no admin any more reads it no more");
});

async function until(look) {
  for (let i = 0; i < 200; i++) {
    if (await look()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("it never happened");
}

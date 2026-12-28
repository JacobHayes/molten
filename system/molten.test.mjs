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
  stack = await startStack({ dataDir: dir, port: Number(process.env.MOLTEN_TEST_PORT ?? 18033), backend: "none" });
  setupCode = new URL(stack.ownerLink).hash.split("=")[1];
});

after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

const person = (subject) => stack.token({ subject });
const system = () => stack.token({ subject: "temper-gateway", roles: ["system"] });
const runner = () => stack.token({ subject: "molten-runner", roles: ["runner"] });

async function ask(token, method, path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (method === "POST") headers["Idempotency-Key"] = code();
  const answer = await fetch(`${stack.url.node}/automatons/molten/${path}`, { method, headers, body: body && JSON.stringify(body) });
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

/** A person who can read a place settles after its messages to App records have come back. */
async function settled(token, place) {
  for (let i = 0; i < 100; i++) {
    const now = await read(token, "Place", place);
    if (now.fields.adding === null && !(await read(runner(), "Place", place)).fields.dropping) return now.fields;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("the place never heard back about its app");
}

let ada, bob, cat;

test("the setup code makes one person the owner, once", async () => {
  ada = person("p-ada");
  bob = person("p-bob");
  cat = person("p-cat");
  assert.notEqual((await move(ada, "Place", "early", "found", { title: "Early", name: "Ada" })).http, 200, "nobody founds a place before the install has an owner");
  assert.notEqual((await move(bob, "Install", "main", "claim", { setup_code: "not the code at all" })).http, 200);
  assert.equal((await read(bob, "Install", "main")).fields.setup_code, undefined, "the code is not for people to read");

  assert.equal((await move(ada, "Install", "main", "claim", { setup_code: setupCode })).http, 200);
  assert.notEqual((await move(bob, "Install", "main", "claim", { setup_code: setupCode })).http, 200);
  assert.equal((await read(system(), "Install", "main")).fields.owner, "p-ada");

  assert.equal((await move(ada, "Place", "home", "found", { title: "Home", name: "Ada" })).http, 200);
  assert.notEqual((await move(bob, "Place", "bobs", "found", { title: "Bob's", name: "Bob" })).http, 200, "only the owner founds places");
});

test("an invite lets one person in, with its role, and only an admin makes one", async () => {
  assert.equal((await read(bob, "Place", "home")).http, 403, "a place is closed to those outside it");
  const invite = code();
  assert.equal((await move(ada, "Place", "home", "invite", { code: invite, role: "viewer" })).http, 200);

  const joined = await move(bob, "Place", "home", "join", { code: invite, name: "Bob" });
  assert.equal(joined.http, 200);
  assert.equal(joined.fields.members["p-bob"], "viewer");
  assert.equal(joined.fields.names["p-bob"], "Bob");
  assert.equal(joined.fields.invites, undefined, "a viewer does not see the open invites");

  await refused(move(cat, "Place", "home", "join", { code: invite, name: "Cat" }), ada, "Place", "home");
  await refused(move(bob, "Place", "home", "invite", { code: code(), role: "admin" }), ada, "Place", "home");
  await refused(move(cat, "Place", "home", "join", { code: "a code nobody made", name: "Cat" }), ada, "Place", "home");

  // A member may follow the place over the gateway's socket. Whatever comes down it, an invite's code does not.
  const heard = [];
  const socket = new WebSocket(`${stack.url.gateway.replace("http", "ws")}/apps/molten/ws/Place/home?token=${bob}`);
  socket.onmessage = ({ data }) => heard.push(String(data));
  for (let i = 0; i < 100 && !heard.some((said) => said.includes("SNAPSHOT")); i++) await new Promise((r) => setTimeout(r, 20));
  const second = code();
  await move(ada, "Place", "home", "invite", { code: second, role: "editor" });
  await new Promise((r) => setTimeout(r, 300));
  socket.close();
  assert.ok(heard.some((said) => said.includes("p-bob")), "a member is shown the place");
  assert.ok(!heard.some((said) => said.includes(second) || said.includes(invite)), "but no invite's code");
  assert.equal((await move(ada, "Place", "home", "revoke", { code: second })).http, 200);
  await refused(move(cat, "Place", "home", "join", { code: second, name: "Cat" }), ada, "Place", "home");
});

test("a place keeps an admin, and whoever is removed is out", async () => {
  await refused(move(ada, "Place", "home", "set_role", { who: "p-ada", role: "viewer" }), ada, "Place", "home");
  await refused(move(ada, "Place", "home", "leave"), ada, "Place", "home");
  await refused(move(ada, "Place", "home", "remove", { who: "p-ada" }), ada, "Place", "home");
  await refused(move(bob, "Place", "home", "set_role", { who: "p-bob", role: "admin" }), ada, "Place", "home");

  assert.equal((await move(ada, "Place", "home", "set_role", { who: "p-bob", role: "participant" })).fields.members["p-bob"], "participant");
  assert.equal((await move(bob, "Place", "home", "rename", { name: "Robert" })).fields.names["p-bob"], "Robert");

  const gone = await move(ada, "Place", "home", "remove", { who: "p-bob" });
  assert.deepEqual(gone.fields.members, { "p-ada": "admin" });
  assert.deepEqual(gone.fields.names, { "p-ada": "Ada" });
  assert.deepEqual(Object.keys((await read(bob, "Place", "home")).fields).filter((f) => !["created", "updated"].includes(f)), ["status"], "whoever is out sees that the place is there and nothing in it");
  assert.equal((await read(cat, "Place", "home")).http, 403, "and whoever was never in it sees nothing");
});

test("an app is in one place at a time, and only one that was offered is added", async () => {
  assert.equal((await move(ada, "Place", "second", "found", { title: "Second", name: "Ada" })).http, 200);
  await refused(move(ada, "Place", "home", "add_app", { app: "lists" }), ada, "Place", "home");
  assert.equal((await move(ada, "Place", "home", "offer", { app: "lists" })).http, 200);
  assert.equal((await move(ada, "Place", "second", "offer", { app: "lists" })).http, 200);
  await move(ada, "Place", "home", "add_app", { app: "lists" });
  assert.deepEqual((await settled(ada, "home")).apps, ["lists"]);
  assert.deepEqual((await settled(ada, "home")).offered, [], "an app that is in the place is no longer on offer");
  assert.equal((await read(system(), "App", "lists")).fields.place, "home");
  assert.equal((await read(ada, "App", "lists")).http, 403, "people read where an app is from their place, not from the app");

  await move(ada, "Place", "second", "add_app", { app: "lists" });
  const turned_away = await settled(ada, "second");
  assert.deepEqual(turned_away.apps, []);
  assert.equal(turned_away.refused, "lists");
  assert.equal((await read(system(), "App", "lists")).fields.place, "home");

  assert.equal((await move(ada, "Place", "home", "remove_app", { app: "lists" })).http, 200);
  assert.deepEqual((await settled(ada, "home")).offered, ["lists"], "an app that was taken out can be added again");
  await move(ada, "Place", "second", "add_app", { app: "lists" });
  assert.deepEqual((await settled(ada, "second")).apps, ["lists"]);
  assert.equal((await read(system(), "App", "lists")).fields.place, "second");
});

test("an admin who does not own the install offers nothing, and the runner puts what an agent built in its place", async () => {
  const invite = code();
  await move(ada, "Place", "home", "invite", { code: invite, role: "admin" });
  assert.equal((await move(bob, "Place", "home", "join", { code: invite, name: "Bob" })).http, 200);
  await refused(move(bob, "Place", "home", "offer", { app: "ledger" }), ada, "Place", "home");
  await refused(move(bob, "Place", "home", "add_app", { app: "ledger" }), ada, "Place", "home");
  await refused(move(bob, "Place", "home", "built", { app: "ledger" }), ada, "Place", "home");

  assert.equal((await move(runner(), "Place", "home", "built", { app: "ledger" })).http, 200);
  assert.deepEqual((await settled(ada, "home")).apps, ["ledger"]);
  assert.equal((await read(runner(), "Place", "home")).fields.invites, undefined, "the runner reads no invites");
  assert.notEqual((await move(runner(), "Place", "home", "invite", { code: code(), role: "admin" })).http, 200);
});

test("the runner takes for an agent only a name that no place has had, and lets go of one that was not built", async () => {
  // `lists` was an app of a place before, and `molten` is the system's own.
  await move(runner(), "Place", "home", "built", { app: "lists" });
  const turned_away = await settled(ada, "home");
  assert.equal(turned_away.refused, "lists");
  assert.ok(!turned_away.apps.includes("lists"));
  await refused(move(runner(), "Place", "home", "built", { app: "molten" }), ada, "Place", "home");

  await move(runner(), "Place", "home", "built", { app: "notes" });
  assert.ok((await settled(ada, "home")).apps.includes("notes"));
  assert.equal((await read(system(), "App", "notes")).fields.building, true, "the gateway is told that there is no app of this name yet");
  await refused(move(bob, "Place", "home", "unbuilt", { app: "notes" }), ada, "Place", "home");
  assert.equal((await move(runner(), "Place", "home", "unbuilt", { app: "notes" })).http, 200);
  assert.ok(!(await settled(ada, "home")).apps.includes("notes"));
  // The name is as free as it was, for this place or another.
  await move(runner(), "Place", "second", "built", { app: "notes" });
  assert.ok((await settled(ada, "second")).apps.includes("notes"));

  // Once the app is built, the place says so, and from then on the name is not let go of this way.
  await refused(move(bob, "Place", "second", "settled", { app: "notes" }), ada, "Place", "second");
  assert.equal((await move(runner(), "Place", "second", "settled", { app: "notes" })).http, 200);
  for (let i = 0; i < 100 && (await read(system(), "App", "notes")).fields.building; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await read(system(), "App", "notes")).fields.building, false);
  await move(runner(), "Place", "second", "unbuilt", { app: "notes" });
  assert.ok((await settled(ada, "second")).apps.includes("notes"), "an app that was built stays in its place");
  assert.equal((await read(system(), "App", "notes")).fields.place, "second");
});

test("a key for an agent is its maker's to read and to take back, and the gateway reads whose it is", async () => {
  assert.equal((await move(bob, "AgentKey", "k1", "make", { name: "Bob's laptop", place: "home" })).http, 200);
  assert.equal((await read(system(), "AgentKey", "k1")).fields.who, "p-bob");
  assert.equal((await read(ada, "AgentKey", "k1")).http, 403);
  assert.equal((await ask(ada, "GET", "AgentKey")).rows.length, 0);
  await refused(move(ada, "AgentKey", "k1", "revoke"), bob, "AgentKey", "k1");
  assert.equal((await move(bob, "AgentKey", "k1", "revoke")).http, 200);
  assert.equal((await read(system(), "AgentKey", "k1")).fields.who, null, "a key that was taken back is nobody's");
  assert.notEqual((await move(bob, "AgentKey", "k1", "revoke")).http, 200);
});

test("a move that an agent was refused waits for one answer, from somebody in the place", async () => {
  const id = code();
  const about = { id, turn: "t0", by: "p-bob", app: "ledger", thing: "Entry", move_name: "add", record: "", input: "{\"sum\":3}" };
  await refused(move(bob, "Place", "home", "refer", about), ada, "Place", "home");
  await refused(move(runner(), "Place", "home", "refer", { ...about, by: "p-cat" }), ada, "Place", "home");
  await refused(move(runner(), "Place", "home", "refer", { ...about, app: "elsewhere" }), ada, "Place", "home");
  assert.equal((await move(runner(), "Place", "home", "refer", about)).http, 200);
  assert.equal((await read(bob, "Place", "home")).fields.asks[id].state, "Waiting", "everyone in the place sees what waits");

  await refused(move(cat, "Place", "home", "answer", { id, approve: true }), ada, "Place", "home");
  await refused(move(runner(), "Place", "home", "answer", { id, approve: true }), ada, "Place", "home");
  assert.equal((await move(ada, "Place", "home", "answer", { id, approve: true })).http, 200);
  const answered = (await read(bob, "Place", "home")).fields.asks[id];
  assert.equal(answered.state, "Approved");
  assert.equal(answered.answered_by, "p-ada");
  await refused(move(bob, "Place", "home", "answer", { id, approve: false }), ada, "Place", "home");
});

test("a turn is its asker's to read and the runner's to answer, and ends once", async () => {
  const asked = await move(bob, "Turn", "t1", "ask", { place: "home", chat: "c1", app: "", text: "What needs doing?" });
  assert.equal(asked.http, 200);
  assert.equal(asked.fields.asker, "p-bob");
  assert.equal((await read(ada, "Turn", "t1")).http, 403, "nobody else reads what somebody asked");
  assert.equal((await ask(ada, "GET", "Turn")).rows.length, 0);

  await refused(move(bob, "Turn", "t1", "start"), bob, "Turn", "t1");
  await refused(move(runner(), "Turn", "t1", "finish", { reply: "Too soon." }), bob, "Turn", "t1");
  assert.equal((await move(runner(), "Turn", "t1", "start")).http, 200);
  await refused(move(runner(), "Turn", "t1", "start"), bob, "Turn", "t1");
  assert.equal((await move(runner(), "Turn", "t1", "note", { tool: "use_app", app: "chores", outcome: "refused", said: "Not for a viewer.", ask: "" })).http, 200);
  await refused(move(bob, "Turn", "t1", "finish", { reply: "I answer myself." }), bob, "Turn", "t1");
  await refused(move(bob, "Turn", "t1", "stall"), bob, "Turn", "t1");

  const done = await move(runner(), "Turn", "t1", "finish", { reply: "The bins." });
  assert.equal(done.fields.status, "Done");
  const mine = (await read(bob, "Turn", "t1")).fields;
  assert.deepEqual(mine.steps, [{ tool: "use_app", app: "chores", outcome: "refused", said: "Not for a viewer.", ask: "" }]);
  assert.equal(mine.reply, "The bins.");
  await refused(move(runner(), "Turn", "t1", "abandon", { why: "Changed my mind." }), bob, "Turn", "t1");
  await refused(move(runner(), "Turn", "t1", "note", { tool: "x", app: "", outcome: "ok", said: "", ask: "" }), bob, "Turn", "t1");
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

test("an admin says what a place looks like, anyone in it says so for themselves, and a theme is its author's to change", async () => {
  const invite = code();
  const dan = person("p-dan");
  await move(ada, "Place", "home", "invite", { code: invite, role: "viewer" });
  assert.equal((await move(cat, "Place", "home", "join", { code: invite, name: "Cat" })).http, 200);

  const kept = await move(cat, "Theme", "t1", "keep", { place: "home", title: "Dusk", tokens: JSON.stringify({ tokens: { "color-accent": "#aa3300" } }) });
  assert.equal(kept.http, 200);
  assert.equal(kept.fields.by, "p-cat");
  assert.equal((await read(dan, "Theme", "t1")).fields.title, "Dusk", "a theme is anyone's to read");
  await refused(move(ada, "Theme", "t1", "revise", { title: "Mine", tokens: "{}" }), ada, "Theme", "t1");
  await refused(move(cat, "Theme", "t1", "revise", { title: "Dusk", tokens: "x".repeat(8001) }), ada, "Theme", "t1");
  assert.equal((await move(cat, "Theme", "t1", "revise", { title: "Dusk", tokens: "{}" })).fields.tokens, "{}");

  await refused(move(cat, "Place", "home", "set_theme", { theme: "molten/t1" }), ada, "Place", "home");
  assert.equal((await move(ada, "Place", "home", "set_theme", { theme: "molten/t1" })).fields.theme, "molten/t1");
  await refused(move(dan, "Place", "home", "look", { theme: "ember", mode: "dark" }), ada, "Place", "home");
  await refused(move(cat, "Place", "home", "look", { theme: "ember", mode: "sideways" }), ada, "Place", "home");
  const looked = await move(cat, "Place", "home", "look", { theme: "ember", mode: "dark" });
  assert.deepEqual(looked.fields.looks, { "p-cat": { theme: "ember", mode: "dark" } });
  assert.equal(looked.fields.theme, "molten/t1", "their own look leaves the place's as it was");

  assert.equal((await move(cat, "Theme", "t1", "retire")).fields.status, "Retired");
  await refused(move(cat, "Theme", "t1", "revise", { title: "Back", tokens: "{}" }), ada, "Theme", "t1");
  assert.deepEqual((await move(ada, "Place", "home", "remove", { who: "p-cat" })).fields.looks, {}, "whoever is out leaves no look behind");
});

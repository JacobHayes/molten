// The chores of a forge on a real node: who may put a chore on the list, change what it says, plan it, take it
// off and put it back, and a chore that comes back.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { startStack } from "../../scripts/dev.mjs";
import { atNode, SYSTEM, tenantOf } from "../../system/address.mjs";

const port = Number(process.env.MOLTEN_TEST_PORT ?? 18034);
const code = () => randomBytes(12).toString("hex");
const APP = "chores";
const [ada, bob] = ["p-ada", "p-bob"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let stack, dir;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-chores-"));
  stack = await startStack({ dataDir: dir, port, harness: resolve(import.meta.dirname, "../../e2e/stub-harness.mjs") });
  // An admin and a participant of one forge, which has the app.
  await system(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  await until("the owner's grant", async () => (await system(ada, "Forge", "home", "found", { title: "Home", name: "Ada" })).http === 200);
  const invite = code();
  await system(ada, "Forge", "home", "invite", { code: invite, role: "participant" });
  await system(bob, "Forge", "home", "join", { code: invite, name: "Bob" });
  assert.equal((await system(ada, "Forge", "home", "install", { template: "chores", wide: false })).http, 200);
  await until("the app coming into the forge", async () => (await ask(ada, SYSTEM, "GET", "Forge('home')")).fields.apps.includes(APP));
  await until("the forge's people being the app's", async () => (await ask(bob, APP, "GET", "Chore")).http === 200);
});
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** One request to an app of the forge, or to Molten's own automaton, as somebody. */
async function ask(who, app, method, path, body) {
  const headers = { Authorization: `Bearer ${stack.token({ subject: who, tenant: tenantOf(app === SYSTEM ? "" : "home") })}` };
  if (method === "POST") headers["Idempotency-Key"] = code();
  const answer = await fetch(`${stack.url.node}${atNode(app === SYSTEM ? "" : "home", app)}/${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const system = (who, record, id, name, input = {}) => ask(who, SYSTEM, "POST", `${record}('${id}')/App.${name}`, input);
const move = (who, id, name, input = {}) => ask(who, APP, "POST", `Chore('${id}')/App.${name}`, input);
const read = async (who, id) => (await ask(who, APP, "GET", `Chore('${id}')`)).fields;

async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

test("a participant ticks a chore off, and an admin rewords it", async () => {
  const id = code();
  assert.equal((await move(ada, id, "add", { title: "Bins" })).http, 200);
  assert.notEqual((await move(bob, id, "reword", { title: "Mine now" })).http, 200, "what a chore says is an editor's to change");
  assert.equal((await move(bob, id, "finish")).http, 200);
  const reworded = await move(ada, id, "reword", { title: "Bins and recycling" });
  assert.equal(reworded.http, 200, JSON.stringify(reworded));
  const now = await read(ada, id);
  assert.equal(now.title, "Bins and recycling");
  assert.equal(now.status, "Done", "a chore that is reworded stays done");
  assert.ok(now.done_by, "by whoever did it");
});

test("a chore that was taken off comes back to do", async () => {
  const id = code();
  await move(ada, id, "add", { title: "Hoover" });
  await move(bob, id, "finish");
  assert.notEqual((await move(bob, id, "drop")).http, 200, "a participant takes nothing off the list");
  assert.equal((await move(ada, id, "drop")).http, 200);
  assert.notEqual((await move(ada, id, "reword", { title: "Gone" })).http, 200, "what is off the list is not reworded");
  assert.notEqual((await move(bob, id, "restore")).http, 200);
  assert.equal((await move(ada, id, "restore")).http, 200);
  const back = await read(bob, id);
  assert.equal(back.status, "Open");
  assert.equal(back.done_by, null);
  assert.notEqual((await move(ada, id, "restore")).http, 200, "and only what is off comes back");
});

const DAY = 86_400_000;

test("a chore that comes back is due again a week on, and it is the next one's turn", async () => {
  const id = code();
  const people = Object.keys((await ask(ada, SYSTEM, "GET", "Forge('home')")).fields.members);
  const [first, second] = people;
  const due = Date.now() - 2 * DAY; // two days late
  assert.equal((await move(ada, id, "add", { title: "Bins", due })).http, 200);
  assert.notEqual((await move(bob, id, "repeat", { every: 7 })).http, 200, "how often it comes back is an editor's to say");
  assert.notEqual((await move(bob, id, "share", { rota: people })).http, 200, "and so is who takes turns");
  assert.equal((await move(ada, id, "repeat", { every: 7 })).http, 200);
  assert.equal((await move(ada, id, "share", { rota: people })).http, 200);
  assert.equal((await move(bob, id, "finish")).http, 200);
  let now = await read(ada, id);
  assert.equal(now.status, "Open", "it is not done for good");
  assert.equal(now.due, due + 7 * DAY, "the day of the week stays, however late it was done");
  assert.equal(now.rota[now.turn % now.rota.length], second);
  assert.ok(now.last_by);
  // Ticked by mistake: back to the day and the turn it had.
  assert.equal((await move(bob, id, "reopen")).http, 200);
  now = await read(ada, id);
  assert.equal(now.due, due);
  assert.equal(now.rota[now.turn % now.rota.length], first);
  assert.notEqual((await move(bob, id, "reopen")).http, 200, "and only once");
});

test("an editor says when a chore is due, and a chore with no plan is done once", async () => {
  const id = code();
  await move(ada, id, "add", { title: "Windows" });
  assert.notEqual((await move(bob, id, "plan", { due: Date.now() })).http, 200, "the plan is an editor's");
  const due = Date.now() + 3 * DAY;
  assert.equal((await move(ada, id, "plan", { due })).http, 200);
  assert.equal((await read(bob, id)).due, due);
  assert.notEqual((await move(ada, id, "repeat", { every: 1000 })).http, 200);
  await move(bob, id, "finish");
  assert.equal((await read(bob, id)).status, "Done");
});

test("a participant puts a chore on the list, and what it says stays an editor's to change", async () => {
  const id = code();
  const added = await move(bob, id, "add", { title: "Water the plants" });
  assert.equal(added.http, 200, JSON.stringify(added));
  assert.equal((await read(ada, id)).title, "Water the plants");
  assert.notEqual((await move(bob, id, "reword", { title: "Water my plants" })).http, 200);
  assert.notEqual((await move(bob, id, "drop")).http, 200);
  assert.equal((await move(bob, id, "finish")).http, 200);
});

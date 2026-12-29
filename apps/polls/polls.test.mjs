// The polls of a forge on a real node: a poll that was closed is opened again by whoever asked it or an editor,
// and takes picks again with the ones it has.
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
const APP = "polls";
const [ada, bob, cat] = ["p-ada", "p-bob", "p-cat"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let stack, dir;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-polls-"));
  stack = await startStack({ dataDir: dir, port, harness: resolve(import.meta.dirname, "../../e2e/stub-harness.mjs") });
  // An admin and two participants of one forge, which has the app.
  await system(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  await until("the owner's grant", async () => (await system(ada, "Forge", "home", "found", { title: "Home", name: "Ada" })).http === 200);
  const invite = code();
  await system(ada, "Forge", "home", "invite", { code: invite, role: "participant" });
  await system(bob, "Forge", "home", "join", { code: invite, name: "Bob" });
  const second = code();
  await system(ada, "Forge", "home", "invite", { code: second, role: "participant" });
  await system(cat, "Forge", "home", "join", { code: second, name: "Cat" });
  assert.equal((await system(ada, "Forge", "home", "install", { template: "polls", wide: false })).http, 200);
  await until("the app coming into the forge", async () => (await ask(ada, SYSTEM, "GET", "Forge('home')")).fields.apps.includes(APP));
  await until("the forge's people being the app's", async () => (await ask(bob, APP, "GET", "Poll")).http === 200 && (await ask(cat, APP, "GET", "Poll")).http === 200);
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
const move = (who, id, name, input = {}) => ask(who, APP, "POST", `Poll('${id}')/App.${name}`, input);
const read = async (who, id) => (await ask(who, APP, "GET", `Poll('${id}')`)).fields;

async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

test("a poll that was closed too soon is opened again by whoever asked, with its picks", async () => {
  const id = code();
  assert.equal((await move(bob, id, "ask", { question: "Where to?", options: ["Sea", "Hills"] })).http, 200);
  assert.equal((await move(cat, id, "vote", { choice: 1 })).http, 200);
  assert.notEqual((await move(bob, id, "reopen")).http, 200, "a poll that is open is not opened again");
  assert.equal((await move(bob, id, "close")).http, 200);
  assert.notEqual((await move(ada, id, "vote", { choice: 0 })).http, 200, "a closed poll takes no pick");
  assert.notEqual((await move(cat, id, "reopen")).http, 200, "somebody else's poll is not a participant's to open again");
  const opened = await move(bob, id, "reopen");
  assert.equal(opened.http, 200, JSON.stringify(opened));
  assert.equal((await move(ada, id, "vote", { choice: 0 })).http, 200);
  const now = await read(cat, id);
  assert.equal(now.status, "Open");
  assert.equal(Object.keys(now.votes).length, 2, "the pick from before it was closed is still there");
});

test("an admin opens anybody's closed poll again", async () => {
  const id = code();
  await move(cat, id, "ask", { question: "When?", options: ["Now", "Later"] });
  await move(cat, id, "close");
  assert.equal((await move(ada, id, "reopen")).http, 200);
  assert.equal((await read(bob, id)).status, "Open");
});

test("a poll takes no blank answer and no answer twice", async () => {
  assert.notEqual((await move(bob, code(), "ask", { question: "Which?", options: ["Sea", ""] })).http, 200);
  assert.notEqual((await move(bob, code(), "ask", { question: "Which?", options: ["Sea", "Hills", "Sea"] })).http, 200);
  const asked = await move(bob, code(), "ask", { question: "Which?", options: ["Sea", "Hills", "Town"] });
  assert.equal(asked.http, 200, JSON.stringify(asked));
});

test("a poll that takes several picks keeps each person's, and gives one back at a time", async () => {
  const id = code();
  const asked = await move(bob, id, "ask", { question: "Which days?", options: ["Mon", "Tue", "Wed"], many: true });
  assert.equal(asked.http, 200, JSON.stringify(asked));
  assert.equal((await move(cat, id, "vote", { choice: 0 })).http, 200);
  assert.equal((await move(cat, id, "vote", { choice: 2 })).http, 200);
  assert.equal((await move(cat, id, "vote", { choice: 2 })).http, 200, "the same pick twice is one pick");
  assert.equal((await move(ada, id, "vote", { choice: 2 })).http, 200);
  const picks = async () => Object.fromEntries(Object.entries((await read(bob, id)).picks).map(([who, mine]) => [who, [...mine].sort()]));
  assert.deepEqual(Object.values(await picks()).sort(), [[0, 2], [2]]);
  assert.equal((await move(cat, id, "unvote", { choice: 0 })).http, 200);
  assert.deepEqual(Object.values(await picks()).sort(), [[2], [2]]);
  assert.equal((await move(cat, id, "unvote", { choice: 2 })).http, 200);
  assert.deepEqual(Object.values(await picks()), [[2]], "somebody with no pick left is not in the poll");
  assert.equal((await move(ada, id, "unvote")).http, 200, "and without saying which, all of one's picks go");
  assert.deepEqual(await picks(), {});
});

test("a poll that takes one pick each still moves the pick", async () => {
  const id = code();
  await move(bob, id, "ask", { question: "Which day?", options: ["Mon", "Tue"] });
  await move(cat, id, "vote", { choice: 0 });
  await move(cat, id, "vote", { choice: 1 });
  const now = await read(bob, id);
  assert.equal(now.many, false);
  assert.deepEqual(Object.values(now.votes), [1]);
  assert.equal((await move(cat, id, "unvote")).http, 200);
  assert.deepEqual((await read(bob, id)).votes, {});
});

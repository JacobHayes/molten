// The task board of a forge on a real node: the day a task is due, and whose a task is to reword.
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
const APP = "tasks";
const [ada, bob] = ["p-ada", "p-bob"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let stack, dir;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-tasks-"));
  stack = await startStack({ dataDir: dir, port, harness: resolve(import.meta.dirname, "../../e2e/stub-harness.mjs") });
  // An admin and a participant of one forge, which has the app.
  await system(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  await until("the owner's grant", async () => (await system(ada, "Forge", "home", "found", { title: "Home", name: "Ada" })).http === 200);
  const invite = code();
  await system(ada, "Forge", "home", "invite", { code: invite, role: "participant" });
  await system(bob, "Forge", "home", "join", { code: invite, name: "Bob" });
  assert.equal((await system(ada, "Forge", "home", "install", { template: "tasks", wide: false })).http, 200);
  await until("the app coming into the forge", async () => (await ask(ada, SYSTEM, "GET", "Forge('home')")).fields.apps.includes(APP));
  await until("the forge's people being the app's", async () => (await ask(bob, APP, "GET", "Task")).http === 200);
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
const move = (who, id, name, input = {}) => ask(who, APP, "POST", `Task('${id}')/App.${name}`, input);
const read = async (who, id) => (await ask(who, APP, "GET", `Task('${id}')`)).fields;

async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

test("anybody who takes part says when a task is due, and takes the day away again", async () => {
  const id = code();
  const due = Date.now() + 86_400_000;
  assert.equal((await move(bob, id, "add", { title: "Book the van", due })).http, 200);
  assert.equal((await read(ada, id)).due, due);
  assert.equal((await move(bob, id, "plan", {})).http, 200);
  assert.equal((await read(ada, id)).due, null);
  assert.equal((await move(ada, id, "plan", { due })).http, 200);
  assert.equal((await read(bob, id)).due, due);
});

test("a participant rewords the task they added, and nobody else's", async () => {
  const mine = code();
  const hers = code();
  await move(bob, mine, "add", { title: "Buy mlik" });
  await move(ada, hers, "add", { title: "Call the plumber" });
  const fixed = await move(bob, mine, "reword", { title: "Buy milk" });
  assert.equal(fixed.http, 200, JSON.stringify(fixed));
  assert.equal((await read(ada, mine)).title, "Buy milk");
  assert.notEqual((await move(bob, hers, "reword", { title: "Mine now" })).http, 200);
  assert.equal((await move(ada, mine, "reword", { title: "Buy oat milk" })).http, 200, "an admin rewords any of them");
});

test("a task says what it is about, in its adder's words or an editor's", async () => {
  const mine = code();
  const hers = code();
  assert.equal((await move(bob, mine, "add", { title: "Book the van", about: "The big one, for Saturday." })).http, 200);
  assert.equal((await read(ada, mine)).about, "The big one, for Saturday.");
  await move(ada, hers, "add", { title: "Call the plumber" });
  assert.equal((await read(bob, hers)).about, "", "a task without one has none");
  assert.equal((await move(bob, mine, "describe", { about: "The small one will do." })).http, 200);
  assert.equal((await read(ada, mine)).about, "The small one will do.");
  assert.notEqual((await move(bob, hers, "describe", { about: "Mine now" })).http, 200, "somebody else's task is not a participant's to describe");
  assert.equal((await move(ada, mine, "describe", { about: "" })).http, 200, "an admin describes any of them, and takes the words away");
  assert.equal((await read(bob, mine)).about, "");
  assert.notEqual((await move(ada, mine, "describe", { about: "x".repeat(501) })).http, 200);
});

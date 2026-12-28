// Two people writing in one note, on a real node: a change says which count of changes it was written from, and
// the node refuses one that was written from an older count, so that the page can put the two texts together
// (`apps/notes/page.html`) and nobody's writing is replaced unseen.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { SYSTEM, startStack } from "../../scripts/dev.mjs";

const port = Number(process.env.MOLTEN_TEST_PORT ?? 18034);
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let stack, dir, app, ada, bob;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-notes-"));
  stack = await startStack({ dataDir: dir, port, harness: resolve(import.meta.dirname, "../../e2e/stub-harness.mjs") });
  // An admin and a participant of one forge, and the forge's own copy of the app.
  ada = stack.token({ subject: "p-ada" });
  bob = stack.token({ subject: "p-bob" });
  await system(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  await until("the owner's grant", async () => (await system(ada, "Forge", "home", "found", { title: "Home", name: "Ada" })).http === 200);
  const invite = code();
  await system(ada, "Forge", "home", "invite", { code: invite, role: "participant" });
  await system(bob, "Forge", "home", "join", { code: invite, name: "Bob" });
  assert.equal((await system(ada, "Forge", "home", "install", { template: "notes", wide: false })).http, 200);
  app = await until("the copy of the template", async () => (await ask(ada, "GET", `/automatons/${SYSTEM}/Forge('home')`)).fields.apps.find((name) => name.startsWith("notes")));
  await until("the forge's people being the app's", async () => (await ask(bob, "GET", `/automatons/${app}/Note`)).http === 200);
});
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

async function ask(token, method, path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (method === "POST") headers["Idempotency-Key"] = code();
  const answer = await fetch(`${stack.url.node}${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const system = (token, record, id, name, input = {}) => ask(token, "POST", `/automatons/${SYSTEM}/${record}('${id}')/App.${name}`, input);
const move = (token, id, name, input = {}) => ask(token, "POST", `/automatons/${app}/Note('${id}')/App.${name}`, input);
const read = async (token, id) => (await ask(token, "GET", `/automatons/${app}/Note('${id}')`)).fields;

async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

test("a change written from the note as it is now is taken, and counted", async () => {
  const id = code();
  const written = await move(ada, id, "write", { title: "Trip", body: "one" });
  assert.equal(written.http, 200, JSON.stringify(written));
  const revised = await move(bob, id, "revise", { title: "Trip", body: "one\ntwo", rev: written.fields.rev });
  assert.equal(revised.http, 200, JSON.stringify(revised));
  assert.ok(revised.fields.rev > written.fields.rev, "every change moves the count on");
  assert.equal((await read(ada, id)).body, "one\ntwo");
});

test("a change written from an older text is refused, and what the other wrote stays", async () => {
  const id = code();
  const { fields: first } = await move(ada, id, "write", { title: "List", body: "milk" });
  // Both read the note at the same count. Bob saves first.
  const bobs = await move(bob, id, "revise", { title: "List", body: "milk\nbread", rev: first.rev });
  assert.equal(bobs.http, 200);
  const adas = await move(ada, id, "revise", { title: "List", body: "milk\neggs", rev: first.rev });
  assert.notEqual(adas.http, 200, "the later save does not replace the earlier one");
  assert.ok(adas.why, "and the refusal says why");
  const now = await read(ada, id);
  assert.equal(now.body, "milk\nbread");
  // Ada's page puts the two together and saves from the count that is there now.
  const joined = await move(ada, id, "revise", { title: "List", body: "milk\nbread\neggs", rev: now.rev });
  assert.equal(joined.http, 200);
  assert.equal((await read(bob, id)).body, "milk\nbread\neggs");
});

test("a change that names no count replaces whatever is there", async () => {
  const id = code();
  await move(ada, id, "write", { title: "Plan", body: "a" });
  await move(bob, id, "revise", { title: "Plan", body: "b", rev: null });
  const blind = await move(ada, id, "revise", { title: "Plan", body: "c" });
  assert.equal(blind.http, 200, JSON.stringify(blind));
  assert.equal((await read(bob, id)).body, "c");
});

test("a note that was taken away is put back as it was, by whoever may take one away", async () => {
  const id = code();
  await move(ada, id, "write", { title: "Recipe", body: "flour" });
  assert.equal((await move(ada, id, "drop")).http, 200);
  assert.notEqual((await move(bob, id, "restore")).http, 200, "a participant takes no note away and puts none back");
  const back = await move(ada, id, "restore");
  assert.equal(back.http, 200, JSON.stringify(back));
  assert.equal((await read(bob, id)).body, "flour");
  // It is written in again like any other.
  assert.equal((await move(bob, id, "revise", { title: "Recipe", body: "flour\neggs", rev: back.fields.rev })).http, 200);
  assert.notEqual((await move(ada, id, "restore")).http, 200, "a note that is there is not put back");
});

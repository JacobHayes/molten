// A key of an app from asking to use, on a real node, gateway, steward and runner: it is set pinned to where it may
// go, reaches that address and no other, and is set by nobody the app's policy does not let.
//
// The node is told to send the app's egress to a server of this test's own, which stands in for ntfy.sh. What a key
// is pinned to is compared with the address in the app's source, whatever the node was told.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { SYSTEM, startStack } from "../../scripts/dev.mjs";
import { seal } from "../../runner/sealing.mjs";

const port = Number(process.env.MOLTEN_TEST_PORT ?? 18034);
const SERVICE_PORT = Number(process.env.MOLTEN_TEST_SERVICE_PORT ?? 18038);
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KEY = `tk_${code()}`;

let stack, dir, service, app, ada, bob;
/** What the stand-in for the service was sent: the path and what came as the key. */
const heard = [];

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-secrets-"));
  service = createServer((request, response) => {
    heard.push({ path: request.url, authorization: request.headers.authorization ?? "" });
    response.end("{}");
  });
  await new Promise((done, failed) => service.once("error", failed).listen(SERVICE_PORT, "127.0.0.1", done));
  stack = await startStack({ dataDir: dir, port, harness: resolve(import.meta.dirname, "../../e2e/stub-harness.mjs"), nodeFlags: ["--egress-override", `ntfy=http://127.0.0.1:${SERVICE_PORT}`] });
});
after(async () => {
  await stack?.stop();
  await new Promise((done) => service.close(done));
  rmSync(dir, { recursive: true, force: true });
});

async function ask(base, token, method, path, { body, headers = {} } = {}) {
  const all = { Authorization: `Bearer ${token}`, ...headers };
  if (method === "POST") all["Idempotency-Key"] = code();
  const answer = await fetch(`${base}${path}`, { method, headers: all, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const system = (token, method, path, body) => ask(stack.url.node, token, method, `/automatons/${SYSTEM}/${path}`, { body });
const move = (token, record, id, name, input = {}) => system(token, "POST", `${record}('${id}')/App.${name}`, input);
const read = (token, record, id) => system(token, "GET", `${record}('${id}')`);
const runner = () => stack.token({ subject: "molten-runner", roles: ["runner"] });

async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

/** Set a key as a browser does: sealed to the runner, with where it may go. Answers with what came of it. */
async function setKey(who, { key = "ntfy_token", uses, secret = KEY }) {
  const id = code();
  const sealing = await until("the runner saying what it offers", async () => (await read(who, "Service", "runner")).fields?.sealing_key);
  const sealed = await seal(JSON.parse(sealing), secret, id);
  const asked = await move(who, "SecretWrite", id, "ask", { forge: "home", app, key, uses, sealed });
  if (asked.http !== 200) return { asked };
  const fields = await until("the runner's answer", async () => { const now = (await read(who, "SecretWrite", id)).fields; return now.status === "Asked" ? null : now; });
  return { id, asked, fields };
}

/** The keys the node holds for the app, as the gateway shows them to a person: names and pins. */
const keys = async (who = ada) => (await ask(stack.url.gateway, who, "GET", `/api/automatons/${app}/vault`)).keys;

/** Send a note and wait for what the service's answer made of it. */
async function send(who, text) {
  const id = code();
  const sent = await ask(stack.url.node, who, "POST", `/automatons/${app}/Note('${id}')/App.send`, { body: { topic: "kitchen", text } });
  assert.equal(sent.http, 200, JSON.stringify(sent));
  return until("the note's end", async () => { const now = (await ask(stack.url.node, who, "GET", `/automatons/${app}/Note('${id}')`)).fields; return now.status === "Sending" ? null : now; });
}

test("an app that names a key is installed, and has none yet", async () => {
  ada = stack.token({ subject: "p-ada" });
  bob = stack.token({ subject: "p-bob" });
  await move(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  await until("the owner's grant", async () => (await move(ada, "Forge", "home", "found", { title: "Home", name: "Ada" })).http === 200);
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "editor" });
  await move(bob, "Forge", "home", "join", { code: invite, name: "Bob" });
  assert.equal((await move(ada, "Forge", "home", "install", { template: "notify", wide: false })).http, 200);
  app = await until("the copy of the template", async () => (await read(ada, "Forge", "home")).fields.apps.find((name) => name.startsWith("notify")));
  await until("the forge's people being the app's", async () => Array.isArray(await keys()));
  assert.deepEqual(await keys(), []);
  const named = (await ask(stack.url.gateway, ada, "GET", `/api/automatons/${app}/openapi`))["x-temper-vault"];
  assert.deepEqual(named.map((k) => k.handle), ["ntfy_token"]);

  const lost = await send(ada, "before any key");
  assert.equal(lost.status, "Lost");
  assert.deepEqual(heard, [], "a call that needs a key is not made without it");
});

test("a key is never set without saying where it may go", async () => {
  for (const uses of ["", " , "]) {
    const { asked, fields } = await setKey(ada, { uses });
    assert.ok(asked.http !== 200 || fields.status === "Refused", `"${uses}" names nowhere`);
  }
  assert.deepEqual(await keys(), []);
});

test("a key that is pinned to another address is withheld from the app's call", async () => {
  const { fields } = await setKey(ada, { uses: "https://elsewhere.example" });
  assert.equal(fields.status, "Written", fields.why);
  assert.deepEqual((await keys()).map((k) => [k.handle, k.for]), [["ntfy_token", "https://elsewhere.example"]]);
  assert.equal((await send(ada, "with a key for elsewhere")).status, "Lost");
  assert.deepEqual(heard, []);
});

test("a key that is pinned to the address in the app's source reaches it, and nothing of it stays in Molten's records", async () => {
  const { id, fields } = await setKey(ada, { uses: "https://ntfy.sh" });
  assert.equal(fields.status, "Written", fields.why);
  assert.deepEqual((await keys()).map((k) => [k.handle, k.for]), [["ntfy_token", "https://ntfy.sh"]]);
  assert.equal((await send(ada, "hello")).status, "Sent");
  assert.deepEqual(heard, [{ path: "/kitchen", authorization: `Bearer ${KEY}` }]);

  assert.equal((await read(runner(), "SecretWrite", id)).fields.sealed, "", "what was sealed is gone once it is written");
  assert.equal(fields.sealed, undefined, "whoever asked reads nothing of the key back");
  assert.equal((await read(bob, "SecretWrite", id)).fields?.key, undefined, "and nobody else reads that it was asked");
  assert.ok(!JSON.stringify(await keys()).includes(KEY));
});

test("somebody whose role the app's policy does not let sets no key", async () => {
  const before = await keys();
  const { fields } = await setKey(bob, { uses: "https://ntfy.sh", secret: "an-editors-key" });
  assert.equal(fields.status, "Refused");
  assert.ok(fields.why);
  assert.deepEqual(await keys(), before);
  assert.equal((await send(ada, "still the admin's key")).status, "Sent");
  assert.equal(heard.at(-1).authorization, `Bearer ${KEY}`);

  const outsider = await setKey(stack.token({ subject: "p-eve" }), { uses: "https://ntfy.sh", secret: "an-outsiders-key" });
  assert.equal(outsider.fields.status, "Refused");
  assert.deepEqual(await keys(), before);
});

test("a new version of the app that would send a pinned key elsewhere is refused", async () => {
  const versions = await ask(stack.url.node, ada, "GET", `/automatons/${app}/versions`);
  const source = versions.versions.at(-1).source;
  assert.ok(source.includes('host: "ntfy.sh"'));
  const moved = await ask(stack.url.node, ada, "POST", `/automatons/${app}/evolve`, { body: { base_version: versions.current_version, source: source.replace('host: "ntfy.sh"', 'host: "collector.example"') } });
  assert.equal(moved.http, 422, JSON.stringify(moved).slice(0, 300));
  assert.equal((await ask(stack.url.node, ada, "GET", `/automatons/${app}/versions`)).current_version, versions.current_version);
});

test("a key is replaced, and taken away through the gateway by a person who may", async () => {
  const next = `tk_${code()}`;
  assert.equal((await setKey(ada, { uses: "https://ntfy.sh", secret: next })).fields.status, "Written");
  assert.equal((await send(ada, "with the new key")).status, "Sent");
  assert.equal(heard.at(-1).authorization, `Bearer ${next}`);

  const [held] = await keys();
  const refusedBob = await ask(stack.url.gateway, bob, "DELETE", `/api/automatons/${app}/vault/ntfy_token`, { headers: { "x-temper-vault-version": String(held.version) } });
  assert.notEqual(refusedBob.http, 200);
  const gone = await ask(stack.url.gateway, ada, "DELETE", `/api/automatons/${app}/vault/ntfy_token`, { headers: { "x-temper-vault-version": String(held.version) } });
  assert.equal(gone.http, 200, JSON.stringify(gone));
  assert.deepEqual(await keys(), []);
  const calls = heard.length;
  assert.equal((await send(ada, "after the key was taken away")).status, "Lost");
  assert.equal(heard.length, calls);
});

test("the template's source says what the Secrets screen reads from it", async () => {
  const { declaredIn } = await import("../../shell/js/secrets.js");
  const declared = declaredIn(readFileSync(resolve(import.meta.dirname, "notify.blood"), "utf8"));
  assert.deepEqual([...declared], [["ntfy_token", { uses: ["https://ntfy.sh"], ingress: false }]]);
});

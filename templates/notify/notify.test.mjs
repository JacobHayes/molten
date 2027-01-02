// A key of an app from setting to use, on a real node, gateway, steward and runner: it is set through the gateway
// as the Secrets screen sets it (`shell/js/secrets.js`), pinned to where it may go, reaches that address and no other, and is set by nobody the app's policy does not let.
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
import { startStack } from "../../scripts/dev.mjs";
import { declaredIn, setKey as write } from "../../shell/js/secrets.js";
import { publicOf } from "../../system/sealing.mjs";
import { atGateway, atNode, OWN_AT_NODE } from "../../system/address.mjs";

const port = Number(process.env.QUICKSILVER_TEST_PORT ?? 18034);
const SERVICE_PORT = Number(process.env.QUICKSILVER_TEST_SERVICE_PORT ?? 18038);
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [NODE, GATEWAY] = [atNode("home", "notify"), atGateway("home", "notify")];
const KEY = `tk_${code()}`;

// Two people of the forge, by the token each has for its apps.
let stack, dir, service, ada, bob;
/** What the stand-in for the service was sent: the path and what came as the key. */
const heard = [];

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-secrets-"));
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
/** A move on one of Quicksilver's own records, by somebody's id. */
const system = (subject, record, id, name, input = {}) => ask(stack.url.node, stack.token({ subject }), "POST", `${OWN_AT_NODE}/${record}('${id}')/App.${name}`, { body: input });

async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

/** Set a key as the screen does: through the gateway as that person, with where it may go. Answers why not, or "". */
async function setKey(who, { key = "ntfy_token", uses, secret = KEY }) {
  const call = async (method, path, headers, body) => {
    const said = await ask(stack.url.gateway, who, method, `${GATEWAY}/${path}`, { headers, body });
    if (said.http !== 200) throw { status: said.http, why: said.why, current: said.current };
    return said;
  };
  return write(call, "home/notify", key, uses, secret).then(() => "", (refused) => { assert.ok(refused.why, "a refusal says why"); return refused.why; });
}

/** The keys the node holds for the app, as the gateway shows them to a person: names and pins. */
const keys = async (who = ada) => (await ask(stack.url.gateway, who, "GET", `${GATEWAY}/vault`)).keys;

/** Send a note and wait for what the service's answer made of it. */
async function send(who, text) {
  const id = code();
  const sent = await ask(stack.url.node, who, "POST", `${NODE}/Note('${id}')/App.send`, { body: { topic: "kitchen", text } });
  assert.equal(sent.http, 200, JSON.stringify(sent));
  return until("the note's end", async () => { const now = (await ask(stack.url.node, who, "GET", `${NODE}/Note('${id}')`)).fields; return now.status === "Sending" ? null : now; });
}

test("an app that names a key is installed, and has none yet", async () => {
  [ada, bob] = ["p-ada", "p-bob"].map((subject) => stack.token({ subject, tenant: "home" }));
  await system("p-ada", "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  assert.equal((await system("p-ada", "Forge", "home", "found", { title: "Home", name: "Ada" })).http, 200);
  const invite = code();
  await system("p-ada", "Forge", "home", "invite", { code: invite, role: "editor" });
  await system("p-bob", "Forge", "home", "join", { code: invite, name: "Bob" });
  assert.equal((await system("p-ada", "Forge", "home", "install", { template: "notify", wide: false })).http, 200);
  await until("the app coming into the forge with its people", async () => Array.isArray(await keys()));
  assert.deepEqual(await keys(), []);
  const named = (await ask(stack.url.gateway, ada, "GET", `${GATEWAY}/openapi`))["x-temper-vault"];
  assert.deepEqual(named.map((k) => k.handle), ["ntfy_token"]);

  const lost = await send(ada, "before any key");
  assert.equal(lost.status, "Lost");
  assert.deepEqual(heard, [], "a call that needs a key is not made without it");
});

test("a key is never set without saying where it may go", async () => {
  for (const uses of ["", " , "]) {
    assert.notEqual(await setKey(ada, { uses }), "", `"${uses}" names nowhere`);
  }
  assert.deepEqual(await keys(), []);
});

test("a key that is pinned to another address is withheld from the app's call", async () => {
  assert.equal(await setKey(ada, { uses: "https://elsewhere.example" }), "");
  assert.deepEqual((await keys()).map((k) => [k.handle, k.for]), [["ntfy_token", "https://elsewhere.example"]]);
  assert.equal((await send(ada, "with a key for elsewhere")).status, "Lost");
  assert.deepEqual(heard, []);
});

test("a key that is pinned to the address in the app's source reaches it, and nothing reads it back", async () => {
  assert.equal(await setKey(ada, { uses: "https://ntfy.sh" }), "");
  assert.deepEqual((await keys()).map((k) => [k.handle, k.for]), [["ntfy_token", "https://ntfy.sh"]]);
  assert.equal((await send(ada, "hello")).status, "Sent");
  assert.deepEqual(heard, [{ path: "/kitchen", authorization: `Bearer ${KEY}` }]);

  assert.ok(!JSON.stringify(await keys()).includes(KEY));
});

test("somebody whose role the app's policy does not let sets no key", async () => {
  const before = await keys();
  assert.notEqual(await setKey(bob, { uses: "https://ntfy.sh", secret: "an-editors-key" }), "");
  assert.deepEqual(await keys(), before);
  assert.equal((await send(ada, "still the admin's key")).status, "Sent");
  assert.equal(heard.at(-1).authorization, `Bearer ${KEY}`);

  assert.notEqual(await setKey(stack.token({ subject: "p-eve", tenant: "home" }), { uses: "https://ntfy.sh", secret: "an-outsiders-key" }), "");
  assert.deepEqual(await keys(), before);
});

test("a new version of the app that would send a pinned key elsewhere is refused", async () => {
  const versions = await ask(stack.url.node, ada, "GET", `${NODE}/versions`);
  const source = versions.versions.at(-1).source;
  assert.ok(source.includes('host: "ntfy.sh"'));
  const moved = await ask(stack.url.node, ada, "POST", `${NODE}/evolve`, { body: { base_version: versions.current_version, source: source.replace('host: "ntfy.sh"', 'host: "collector.example"') } });
  assert.equal(moved.http, 422, JSON.stringify(moved).slice(0, 300));
  assert.equal((await ask(stack.url.node, ada, "GET", `${NODE}/versions`)).current_version, versions.current_version);
});

test("a key is replaced, and taken away through the gateway by a person who may", async () => {
  const next = `tk_${code()}`;
  assert.equal(await setKey(ada, { uses: "https://ntfy.sh", secret: next }), "");
  assert.equal((await send(ada, "with the new key")).status, "Sent");
  assert.equal(heard.at(-1).authorization, `Bearer ${next}`);

  const [held] = await keys();
  const refusedBob = await ask(stack.url.gateway, bob, "DELETE", `${GATEWAY}/vault/ntfy_token`, { headers: { "x-temper-vault-version": String(held.version) } });
  assert.notEqual(refusedBob.http, 200);
  const gone = await ask(stack.url.gateway, ada, "DELETE", `${GATEWAY}/vault/ntfy_token`, { headers: { "x-temper-vault-version": String(held.version) } });
  assert.equal(gone.http, 200, JSON.stringify(gone));
  assert.deepEqual(await keys(), []);
  const calls = heard.length;
  assert.equal((await send(ada, "after the key was taken away")).status, "Lost");
  assert.equal(heard.length, calls);
  assert.equal(await setKey(ada, { uses: "https://ntfy.sh" }), "", "one that was taken away can be set again");
  assert.equal((await send(ada, "with a key again")).status, "Sent");
});

test("the template's source says what the Secrets screen reads from it", async () => {
  const declared = declaredIn(readFileSync(resolve(import.meta.dirname, "notify.blood"), "utf8"));
  assert.deepEqual([...declared], [["ntfy_token", { uses: ["https://ntfy.sh"], checks: [] }]]);
});

test("a key that the node does not hold pinned as asked is taken away again", async () => {
  // A node that keeps a key without its pin.
  const held = new Map();
  const loose = async (method, path, headers) => {
    const handle = path.split("/")[1];
    if (method === "POST") held.set(handle, { handle, version: 1, for: "" });
    if (method === "DELETE") held.delete(handle);
    assert.ok(method !== "POST" || headers["x-temper-vault-for"], "no write goes without a pin");
    return { keys: [...held.values()], seal_to: publicOf(new Uint8Array(32)) };
  };
  await assert.rejects(write(loose, "home/notify", "ntfy_token", "https://ntfy.sh", KEY));
  assert.equal(held.size, 0);
});

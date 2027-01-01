// Signing in at OpenAI over a connection's record, on a real node and runner, with an OpenAI of our own.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { SYSTEM, startStack } from "../scripts/dev.mjs";
import { atNode } from "../system/address.mjs";
import { keyOf, renewalOf } from "../system/keys.mjs";
import { fakeOpenAI } from "./harness/fake-openai.mjs";
import { callbackOf, followSignIns } from "./signins.mjs";

let stack, dir, provider;
const code = () => randomBytes(12).toString("hex");
const port = Number(process.env.QUICKSILVER_TEST_PORT ?? 18034);
const back = Number(process.env.QUICKSILVER_TEST_SERVICE_PORT ?? 18038);

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-signins-"));
  // Tokens that are due for renewal as soon as they are given.
  provider = await fakeOpenAI({ lasts: 300 });
  process.env.QUICKSILVER_OPENAI_AT = provider.url;
  process.env.QUICKSILVER_SIGN_IN_PORT = String(back);
  writeFileSync(join(dir, "outbound-allow"), `${new URL(provider.url).host}\n`);
  stack = await startStack({ dataDir: dir, port });
  await ask(owner(), "POST", "Forge('home')/App.found", { title: "Home", name: "Ada" });
});
after(async () => {
  await stack?.stop();
  await provider?.close();
  rmSync(dir, { recursive: true, force: true });
});

const owner = () => ({ own: stack.token({ subject: "p-ada", roles: ["owner"], ttl: 3600 }), home: stack.token({ subject: "p-ada", tenant: "home", ttl: 3600 }) });
const bob = () => ({ own: stack.token({ subject: "p-bob", ttl: 3600 }) });
async function ask(who, method, path, body, app = SYSTEM) {
  const headers = { Authorization: `Bearer ${app === SYSTEM ? who.own : who.home}`, ...(method === "POST" ? { "Idempotency-Key": code() } : {}) };
  const answer = await fetch(`${stack.url.node}${atNode(app === SYSTEM ? "" : "home", app)}/tdata/${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { ...(await answer.json().catch(() => ({}))), http: answer.status };
}
const move = async (id, name, input = {}) => {
  const said = await ask(owner(), "POST", `Connection('${id}')/App.${name}`, input);
  assert.equal(said.http, 200, JSON.stringify(said));
  return said;
};
const read = async (id) => (await ask(owner(), "GET", `Connection('${id}')`)).fields;
async function until(what, look, ms = 15_000) {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 50))) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
  }
}

/** Ask to sign in to a new connection. Answers with the address at the provider. */
async function begun(id) {
  await move(id, "add_signing_in", { forge: "home", title: "ChatGPT", settings: JSON.stringify({ api: "openai-responses", auth: "openai-chatgpt", baseUrl: "https://example.com/v1" }) });
  return offered(id);
}
async function again(id) {
  await move(id, "sign_in");
  return offered(id);
}
async function offered(id) {
  return until("the address to sign in at", async () => { const now = await read(id); return now.signing === "open" && now.signing_says; });
}
/** What the person's browser is sent back to once they said yes. */
const sentBack = async (url) => (await fetch(url, { redirect: "manual" })).headers.get("location");
async function handOn(id, text) {
  await move(id, "came_back", { answer: text });
}
const ended = (id) => until("the sign-in's end", async () => { const now = await read(id); return (now.signing === "failed" || (now.signing === "settled" && now.checked)) && now; });

test("a browser on another machine: the address that did not open is handed on, and the plan pays from then on", async () => {
  const url = await begun("c1");
  assert.equal((await read("c1")).checked, "", "and one that nobody signed in to is not tried");
  const address = await sentBack(url);
  assert.equal(new URL(address).hostname, "127.0.0.1");
  await handOn("c1", `  ${address.replace("http://", "")}\n`);
  const now = await ended("c1");
  const checked = JSON.parse(now.checked);
  assert.equal(checked.ok, true, now.checked);
  assert.deepEqual(checked.models.map((m) => m.id), ["plan-large", "plan-small"]);
  assert.equal(checked.account, "p@example.com");
  assert.equal(now.signing_says, "");
  // Its token goes to the provider and not to an address in the settings, and every use renews one that is due.
  provider.seen.responses.length = 0;
  await until("the Agent app", async () => (await ask(owner(), "GET", "Forge('home')")).fields.apps.includes("agent"));
  const runs = [code(), code()];
  for (const id of runs) assert.equal((await ask(owner(), "POST", `Run('${id}')/App.start`, { forge: "home", app: "agent", thread: id, wide: false, text: "hi", brief: "" })).http, 200);
  for (const id of runs) assert.equal((await until("the run's end", async () => { const { fields } = await ask(owner(), "GET", `Run('${id}')`); return ["Done", "Failed"].includes(fields.status) && fields; })).reply, "ok");
  assert.deepEqual(provider.seen.responses.map((r) => r.body.model), ["plan-large", "plan-large"]);
});

test("a browser on this machine ends it by itself, and signing in again keeps the registration", async () => {
  const url = await again("c1");
  assert.equal(new URL(url).searchParams.get("client_id"), "oaiapp_1");
  const answer = await fetch(url);
  assert.equal(answer.status, 200, await answer.text());
  const now = await ended("c1");
  assert.equal(JSON.parse(now.checked).ok, true, now.checked);
  await until("the end of listening for a browser", () => fetch(`http://127.0.0.1:${back}/auth/callback`).then(() => false, () => true));
});

test("what is no answer to the sign-in ends it with why, and it can be begun again", async () => {
  const url = await begun("c2");
  await handOn("c2", "https://auth.openai.com/some/page");
  assert.equal((await ended("c2")).signing, "failed");
  const address = await sentBack(await again("c2"));
  await handOn("c2", address.replace(/state=[^&]+/, "state=another"));
  assert.equal((await ended("c2")).signing, "failed");
  await handOn("c2", await sentBack(await again("c2")));
  assert.equal(JSON.parse((await ended("c2")).checked).ok, true);
  assert.notEqual(url, address);
});

test("what is copied from a browser's address line is read however much of it came along", () => {
  for (const said of ["http://127.0.0.1:1455/auth/callback?code=c&state=s", "127.0.0.1:1455/auth/callback?code=c&state=s", " ?code=c&state=s "]) assert.equal(new URL(callbackOf(said)).searchParams.get("code"), "c");
  assert.equal(new URL(callbackOf("http://127.0.0.1:1455/auth/callback?error=access_denied&state=s")).searchParams.get("error"), "access_denied");
  for (const said of ["", "127.0.0.1", "https://auth.openai.com/authorize?client_id=x&state=s", "code=c state=s"]) assert.equal(callbackOf(said), null);
});

test("a browser that is back before the runner hears that the sign-in is open ends it, and nothing waits for another", async () => {
  const openai = await fakeOpenAI();
  const moves = [];
  const stopping = new AbortController();
  const { heard } = followSignIns({
    quicksilver: async (method, path, body) => { moves.push({ name: path.split("App.")[1], body }); return {}; },
    keys: { sealTo: async () => "a key", put: async () => {} }, openai: { endpoints: openai.endpoints, baseUrl: openai.url }, port: back, signal: stopping.signal, log: () => {},
  });
  const row = (position, fields) => ({ id: "c8", position, fields: { status: "Live", kind: "native", settings: JSON.stringify({ auth: "openai-chatgpt" }), account: "", ...fields } });
  try {
    heard(row(1, { signing: "asked", signing_says: "" }));
    const { url } = (await until("the address to sign in at", () => moves.find(({ name }) => name === "sign_in_at"))).body;
    assert.equal((await fetch(url)).status, 200);
    heard(row(2, { signing: "open", signing_says: url }));
    await new Promise((done) => setImmediate(done));
    await assert.rejects(fetch(`http://127.0.0.1:${back}/auth/callback`), "nobody listens for a browser any more");
    assert.deepEqual(moves.map(({ name }) => name), ["sign_in_at", "signed_in"]);
  } finally { stopping.abort(); await openai.close(); }
});

test("a renewal that the vault does not take is not lost, and a node that is away does not end the sign-in", async () => {
  const openai = await fakeOpenAI();
  const vault = new Map([[renewalOf("c9"), "refresh-0"], [keyOf("c9"), "access-0"]]);
  let takes = false, answers = false;
  const keys = {
    within: () => async (url, { body, ...rest }) => { if (!answers) throw new Error("the node is away"); return fetch(url, { ...rest, body: body.replace(/\{\{(\w+)\}\}/g, (_, name) => vault.get(name)) }); },
    put: async (handle, secret) => { if (!takes) throw new Error("the vault takes nothing"); vault.set(handle, secret); },
  };
  const { ready } = followSignIns({ quicksilver: async () => ({}), keys, openai: { endpoints: openai.endpoints, baseUrl: openai.url }, again: 5, signal: new AbortController().signal, log: () => {} });
  const row = { id: "c9", fields: { forge: "home", account: JSON.stringify({ clientId: "oaiapp_1", email: "p@example.com", expiresAt: 0, scopes: [] }) } };
  try {
    await assert.rejects(ready(row, {}), (error) => !/ended/.test(error.message));
    answers = true;
    await assert.rejects(ready(row, {}));
    assert.deepEqual([...vault.values()], ["refresh-0", "access-0"]);
    takes = true;
    assert.equal((await ready(row, {})).account, "p@example.com");
    assert.deepEqual([...vault.values()], ["refresh-1", "access-1"]);
    assert.equal(openai.seen.tokenForms.length, 1, "it was renewed once, since a renewal spends what it was renewed with");
  } finally { await openai.close(); }
});

// The ways of signing webhooks, on a real node behind a real gateway: those that come with Quicksilver, and Slack's and
// Discord's as a forge adds them. All are modules of the same kind, and an app names the one or the other the same way.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { kernel, root } from "../cli/install.mjs";
import { startStack } from "../scripts/dev.mjs";
import { atGateway, atNode, atPages, OWN_AT_NODE } from "./address.mjs";

const port = Number(process.env.QUICKSILVER_TEST_PORT ?? 18034);
const examples = join(root, "system/webhooks/examples");
const code = () => randomBytes(12).toString("hex");
const hmac = (key, text, kind = "sha256", as = "hex") => createHmac(kind, key).update(text).digest(as);
const now = () => Math.floor(Date.now() / 1000);

/** An app with one hook, whose sender is checked by `verifier`. A note is kept of the event `id`. */
const hearer = (name, verifier, { params = "", own = "", id = 'body("/id")', what = 'body("/what")' } = {}) => `
@temper.automaton(name: "${name}", roles: ["viewer", "admin"])
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on automaton write_vault_key")
@temper.statement("permit hook on Note moves [came]")
@temper.statement("permit role(admin) on Note read *")
@temper.secret("shared")
${own}
@temper.ingress(name: "in", path: "/in", verifier: "${verifier}", secrets: ["shared"], ${params} event_id: ${id})
@temper.ingress_route(ingress: "in", record: Note, move: came, when: [], id: ${id}, inputs: { what: ${what} })

pub enum Place { Here }

@derive(temper.Entity)
pub struct Note { pub place: Place, pub what: String }

@derive(temper.Transitions)
impl Note {
    @temper.action
    pub fn came(what: String) -> Note { Note { place: Place.Here, what: what } }
}
`;

let stack, dir, home;
async function ask(token, method, path, body, headers = {}, base = stack.url.node) {
  const answer = await fetch(`${base}${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(token && method === "POST" ? { "Idempotency-Key": code() } : {}), ...headers }, body: body === undefined || typeof body === "string" ? body : JSON.stringify(body) });
  const text = await answer.text();
  let said = {};
  try { said = JSON.parse(text); } catch { /* plain text */ }
  return { http: answer.status, text, said, kind: answer.headers.get("content-type") };
}
const fine = (answer) => { assert.equal(answer.http, 200, answer.text); return answer; };
const deploy = (temper) => ask(home, "POST", "/tenants/home/automatons", temper);
const setKey = (app, key, pin) => ask(home, "POST", `${atNode("home", app)}/vault/shared`, key, { "x-temper-vault-version": "0", ...(pin ? { "x-temper-vault-for": pin } : {}) });
/** As the service outside sends it, with no token, to the gateway. */
const send = (app, body, headers, method = "POST", query = "") => ask(null, method, `${atPages("home", app)}/hooks/in${query}`, body, { "Content-Type": "application/json", ...headers }, stack.url.gateway);
const note = async (app, id) => (await ask(home, "GET", `${atNode("home", app)}/tdata/Note('${id}')`)).said.fields;
/** The modules of examples/, built as whoever adds one builds it. */
const built = (...names) => Object.fromEntries(names.map((name) => [`${name}.wasm`, readFileSync(join(dir, "built", `${name}.wasm`)).toString("base64")]));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-webhooks-"));
  execFileSync(join(kernel().bin, "temper-blood"), ["build-modules", join(examples, "signatures.blood"), "--out", join(dir, "built")], { env: { ...process.env, ...(process.env.QUICKSILVER_BLOOD ? { BLOOD_BIN: process.env.QUICKSILVER_BLOOD } : {}) } });
  stack = await startStack({ dataDir: dir, port, harness: "none", templates: dir, tender: false, steward: false });
  const ada = stack.token({ subject: "p-ada" });
  fine(await ask(ada, "POST", `${OWN_AT_NODE}/Install('main')/App.claim`, { setup_code: new URL(stack.ownerLink).hash.split("=")[1] }));
  fine(await ask(ada, "POST", `${OWN_AT_NODE}/Forge('home')/App.found`, { title: "Home", name: "Ada" }));
  home = stack.builderToken("home");
});
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

test("what comes with Quicksilver believes who signs as that service does, and nobody else", async () => {
  const [key, body] = [code(), JSON.stringify({ id: "e1", what: "It came" })];
  const standard = Buffer.from(key);
  const at = now();
  const ways = {
    github: { right: (k = key) => ({ "X-Hub-Signature-256": `sha256=${hmac(k, body)}` }) },
    stripe: { right: (k = key, t = at) => ({ "Stripe-Signature": `t=${t},v1=${hmac("an older key", `${t}.${body}`)},v1=${hmac(k, `${t}.${body}`)}` }), timed: true },
    standard: { secret: `whsec_${standard.toString("base64")}`, right: (k = standard, t = at) => ({ "webhook-id": "m1", "webhook-timestamp": `${t}`, "webhook-signature": `v1,${hmac("another", "x", "sha256", "base64")} v1,${hmac(k, `m1.${t}.${body}`, "sha256", "base64")}` }), timed: true },
    hmac: { params: '{ header: "X-Shop-Hmac", encoding: "base64", digest: "sha1" }', right: (k = key) => ({ "X-Shop-Hmac": hmac(k, body, "sha1", "base64") }) },
  };
  for (const [name, { right, params, secret = key, timed }] of Object.entries(ways)) {
    fine(await deploy(hearer(name, `system/webhooks.${name}`, { params: params ? `params: ${params},` : "" })));
    assert.equal((await send(name, body, right())).http, 404, `${name}: with no key set nobody is believed`);
    fine(await setKey(name, secret, `ingress:in#system/webhooks.${name}`));
    for (const [why, headers] of [["another key", right("a guess")], ["no signature", {}], ...(timed ? [["long ago", right(undefined, at - 3600)]] : [])]) assert.equal((await send(name, body, headers)).http, 404, `${name}: ${why}`);
    assert.equal((await send(name, body.replace("came", "went"), right())).http, 404, `${name}: another body`);
    assert.equal(await note(name, "e1"), undefined);
    assert.equal(fine(await send(name, body, right())).said.outcome, "done", name);
    assert.equal(fine(await send(name, body, right())).said.outcome, "repeated", name);
    assert.equal((await note(name, "e1")).what, "It came");
  }
});

test("GitHub's other content type, a form, is read as well", async () => {
  const key = code();
  fine(await deploy(hearer("forms", "system/webhooks.github")));
  fine(await setKey("forms", key));
  const body = new URLSearchParams({ payload: JSON.stringify({ id: "f1", what: "Käse & more" }) }).toString();
  fine(await send("forms", body, { "Content-Type": "application/x-www-form-urlencoded", "X-Hub-Signature-256": `sha256=${hmac(key, body)}` }));
  assert.equal((await note("forms", "f1")).what, "Käse & more");
});

test("a forge adds Slack for all its apps: its question is answered, and events and commands arrive", async () => {
  fine(await deploy({ source: readFileSync(join(examples, "signatures.blood"), "utf8"), modules: built("slack", "discord") }));
  const key = code();
  fine(await deploy(hearer("chat", "signatures.slack", { id: 'body("/event_id")', what: 'body("/event/text")' })));
  fine(await deploy(hearer("commands", "signatures.slack", { id: 'body("/trigger_id")', what: 'body("/text")' })));
  for (const app of ["chat", "commands"]) fine(await setKey(app, key, "ingress:in#signatures.slack"));
  const signed = (body, k = key, at = now()) => ({ "X-Slack-Request-Timestamp": `${at}`, "X-Slack-Signature": `v0=${hmac(k, `v0:${at}:${body}`)}` });

  const question = JSON.stringify({ type: "url_verification", challenge: "3eZbrw1aBm2rZgRN" });
  const answered = fine(await send("chat", question, signed(question)));
  assert.deepEqual([answered.text, answered.kind.split(";")[0]], ["3eZbrw1aBm2rZgRN", "text/plain"]);
  for (const headers of [signed(question, "a guess"), signed(question, key, now() - 3600)]) assert.equal((await send("chat", question, headers)).http, 404, "and only Slack is answered");

  const event = JSON.stringify({ type: "event_callback", event_id: "Ev1", event: { text: "hello" } });
  assert.equal(fine(await send("chat", event, signed(event))).said.outcome, "done");
  assert.equal((await note("chat", "Ev1")).what, "hello");
  const command = new URLSearchParams({ command: "/note", text: "buy milk & eggs", trigger_id: "13345224609.738474920.8088930838d88f008e0" }).toString();
  fine(await send("commands", command, { ...signed(command), "Content-Type": "application/x-www-form-urlencoded" }));
  assert.equal((await note("commands", "13345224609.738474920.8088930838d88f008e0")).what, "buy milk & eggs");
  const { hooks } = fine(await ask(home, "GET", `${atNode("home", "chat")}/hooks`)).said;
  assert.deepEqual(hooks[0].deliveries.map((one) => one.outcome).sort(), ["answered", "done", "refused", "refused"]);
});

test("Discord, which signs with a key pair and wants an answer of its own, works from a module of the app itself", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const own = '@temper.module(name: "discord", source_hash: "@discord.wasm", form: Verifying)';
  fine(await deploy({ source: hearer("bot", "discord", { own, what: 'body("/data/name")' }), modules: built("discord") }));
  fine(await setKey("bot", publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex")));
  const signed = (body, key = privateKey, at = `${now()}`) => ({ "X-Signature-Timestamp": at, "X-Signature-Ed25519": sign(null, Buffer.from(at + body), key).toString("hex") });
  const ping = JSON.stringify({ id: "i0", type: 1 });
  assert.deepEqual(fine(await send("bot", ping, signed(ping))).said, { type: 1 });
  assert.equal((await send("bot", ping, signed(ping, generateKeyPairSync("ed25519").privateKey))).http, 401);
  assert.equal(await note("bot", "i0"), undefined);
  const command = JSON.stringify({ id: "i1", type: 2, data: { name: "milk" } });
  assert.equal(fine(await send("bot", command, signed(command))).said.type, 4);
  assert.equal((await note("bot", "i1")).what, "milk");
});

test("a service that asks with a GET is answered, and a GET makes no move", async () => {
  // As the services of Meta ask. The module is sent as its source, which a server that has Blood builds.
  const asks = `namespace module

pub fn call(input: temper.Input) -> Option<temper.Answer> {
    if input.request.method != "GET" || input.request.path.ends_with("?read") { return .Some(.Reads("{\\"id\\":\\"g1\\",\\"what\\":\\"x\\"}")) }
    let told = input.request.path.split("hub.verify_token=")
    if told.len() != 2 || !input.secrets.any({ s => std.text.from_utf8_lossy(s.1) == told[1] }) { return .Some(.Refused) }
    let asked = told[0].split("hub.challenge=")
    if asked.len() != 2 { return .Some(.Refused) }
    .Some(.Replies(temper.Reply { status: 200, is_json: false, body: asked[1].split("&")[0].clone() }))
}
`;
  fine(await deploy({ source: hearer("asked", "asks", { own: '@temper.module(name: "asks", source_hash: "@asks.blood", form: Verifying)' }), modules: { "asks.blood": asks } }));
  fine(await setKey("asked", "a-word"));
  assert.equal(fine(await send("asked", undefined, {}, "GET", "?hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=a-word")).text, "1158201444");
  assert.equal((await send("asked", undefined, {}, "GET", "?hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=a-guess")).http, 404);
  assert.notEqual((await send("asked", undefined, {}, "GET", "?read")).http, 200);
  assert.equal(await note("asked", "g1"), undefined);
});

test("an app that names a way of signing that is nowhere is refused, and one of another forge is nowhere", async () => {
  for (const verifier of ["system/webhooks.none", "nowhere.github", "cabin/signatures.slack"]) {
    const said = await deploy(hearer("lost", verifier));
    assert.equal(said.http, 422, `${verifier}: ${said.text}`);
  }
});

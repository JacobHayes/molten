// What an app can reach outside itself, and what of an app can be reached from outside, on a real node and gateway with
// two forges: Home, whose app calls addresses, and Cabin, whose app has a page and hears a hook.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { AUDIENCE, OUTBOUND } from "../cli/install.mjs";
import { startStack } from "../scripts/dev.mjs";
import { atGateway, atNode, atPages, OWN_AT_NODE } from "./address.mjs";

const port = Number(process.env.MOLTEN_TEST_PORT ?? 18034);
const SERVICE = Number(process.env.MOLTEN_TEST_SERVICE_PORT ?? 18038);
const KEY = randomBytes(12).toString("hex");
/** An address that other machines know this one by, or none where it is alone. */
const own = Object.values(networkInterfaces()).flat().find((one) => one.family === "IPv4" && !one.internal)?.address;
const code = () => randomBytes(12).toString("hex");
/** Every kind of token that somebody of Home, or somebody passing by, can hold. */
const strangers = {};
let stack, dir, service, heard = [];

/** An app that asks one address, and keeps what came of it. */
const caller = (name, host, at) => `
@temper.automaton(name: "${name}", summary: "Asks one address.", roles: ["viewer", "admin"])
@temper.egress(name: "there", scheme: "http", host: "${host}", port: ${at}, path_prefix: "", deadline_ms: 5000, idempotent: true, at_most_once: false)
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on Ask moves [ask]")
@temper.statement("permit itself on Ask moves [got, lost]")
@temper.statement("permit role(admin) on Ask read *")
pub enum Came { Asked, Got, Lost }
@derive(temper.Entity)
pub struct Ask { pub came: Came, pub code: String, pub why: String, pub answered: i64 }
@derive(temper.Transitions)
impl Ask {
    @temper.action
    pub fn ask(method: String, path: String, body: String) -> Ask {
        temper.call_egress("there", { method: method, path: path, body: body }, applied: ["got"], failed: ["lost"], unknown: ["lost"], refused: ["lost"])
        Ask { came: Came.Asked, code: "", why: "", answered: 0 }
    }
    @temper.action
    pub fn got(mut self) {
        if self.came != Came.Asked { fail "It is over." }
        self.came = Came.Got
    }
    @temper.action
    pub fn lost(mut self, code: Option<String>, why: Option<String>, http_status: Option<i64>) {
        if self.came != Came.Asked { fail "It is over." }
        self.came = Came.Lost
        self.code = code ?? ""
        self.why = why ?? ""
        self.answered = http_status ?? 0
    }
}
`;

/** An app that a service outside tells things, and that does not say of itself that it is private. */
const hearer = `
@temper.automaton(name: "post", summary: "Letters that come in.", roles: ["viewer", "admin"])
@temper.module(name: "check", source_hash: "dd44", form: Verifying)
@temper.secret("hook_key")
@temper.ingress(name: "letters", path: "/letters", verifier: "check", secrets: ["hook_key"], target_record: "Letter", target_move: "come")
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on automaton write_vault_key")
@temper.statement("permit role(admin) on Letter moves [open]")
@temper.statement("permit hook on Letter moves [come]")
@temper.statement("permit role(admin) on Letter read *")
pub enum Place { Waiting, Here }
@derive(temper.Entity)
pub struct Letter { pub place: Place, pub text: String }
@derive(temper.Transitions)
impl Letter {
    @temper.action
    pub fn open() -> Letter { Letter { place: Place.Waiting, text: "" } }
    @temper.action
    pub fn come(mut self, text: String) {
        if self.place != Place.Waiting { fail "It is here." }
        self.place = Place.Here
        self.text = text
    }
}
`;

async function ask(base, token, method, path, body, headers = {}) {
  const answer = await fetch(`${base}${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(method === "POST" ? { "Idempotency-Key": code() } : {}), ...headers }, body: body === undefined || typeof body === "string" ? body : JSON.stringify(body) });
  const text = await answer.text();
  let said = {};
  try { said = JSON.parse(text); } catch { /* a page */ }
  return { http: answer.status, text, ...said };
}
const node = (...asked) => ask(stack.url.node, ...asked);
const fine = (answer) => { assert.equal(answer.http, 200, answer.text); return answer; };
async function until(what, look) {
  for (const end = Date.now() + 20_000; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** What an app of Home is told when it asks `path` at an address. Each address has an app of its own, since it is in the source. */
const made = new Map();
async function told(host, at, path = "/", { method = "GET", body = "" } = {}) {
  const home = stack.builderToken("home");
  let name = made.get(`${host}:${at}`);
  if (!name) {
    made.set(`${host}:${at}`, name = `caller_${made.size}`);
    fine(await node(home, "POST", "/tenants/home/automatons", caller(name, host, at)));
  }
  const id = code();
  fine(await node(home, "POST", `${atNode("home", name)}/tdata/Ask('${id}')/App.ask`, { method, path, body }));
  return until("the end of the call", async () => { const { fields } = await node(home, "GET", `${atNode("home", name)}/tdata/Ask('${id}')`); return fields?.came !== "Asked" && fields; });
}
const letter = async () => fine(await node(stack.builderToken("cabin"), "GET", `${atNode("cabin", "post")}/tdata/Letter('one')`)).fields;
const LETTER = JSON.stringify({ id: "one", text: "Hello" });

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-outside-"));
  service = createServer((request, response) => { heard.push(request.url); response.end("{}"); });
  await new Promise((done, failed) => service.once("error", failed).listen(SERVICE, "127.0.0.1", done));
  stack = await startStack({ dataDir: dir, port, harness: "none", templates: dir, tender: false });
  const ada = stack.token({ subject: "p-ada" });
  const move = (record, id, name, input) => node(ada, "POST", `${OWN_AT_NODE}/${record}('${id}')/App.${name}`, input);
  fine(await move("Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] }));
  assert.equal((await move("Forge", "home", "found", { title: "Home", name: "Ada" })).http, 200);
  fine(await move("Forge", "cabin", "found", { title: "Cabin", name: "Ada" }));
  const cabin = stack.builderToken("cabin");
  fine(await node(cabin, "POST", "/tenants/cabin/automatons", hearer));
  fine(await node(cabin, "POST", `${atNode("cabin", "post")}/surface`, "<h1>The post of the cabin</h1>", { "Content-Type": "text/html; charset=utf-8" }));
  fine(await node(cabin, "POST", `${atNode("cabin", "post")}/vault/hook_key`, KEY, { "x-temper-vault-version": "0", "x-temper-vault-for": "ingress:letters#dd44" }));
  fine(await node(cabin, "POST", `${atNode("cabin", "post")}/tdata/Letter('one')/App.open`, {}));

  // Bo is in Home alone, with a key of his own for one app of it.
  const bo = stack.token({ subject: "p-bo" });
  const invite = code();
  fine(await move("Forge", "home", "invite", { code: invite, role: "editor" }));
  fine(await node(bo, "POST", `${OWN_AT_NODE}/Forge('home')/App.join`, { code: invite, name: "Bo" }));
  await told("127.0.0.1", SERVICE);
  fine(await node(bo, "POST", `${OWN_AT_NODE}/AgentKey('bos')/App.make`, { name: "Laptop", forge: "home" }));
  const session = stack.token({ subject: "p-bo", audience: `${AUDIENCE}/session` });
  const key = fine(await ask(stack.url.gateway, null, "POST", "/auth/key", { key: "bos", tenant: "home", apps: [made.values().next().value], agent: "laptop" }, { Cookie: `temper_session=${session}`, Origin: stack.url.gateway, "Content-Type": "application/json" })).key;
  // A guest is somebody whom a public app of Home let in without a sign-in.
  fine(await node(stack.builderToken("home"), "POST", "/tenants/home/automatons", readFileSync(join(import.meta.dirname, "../e2e/fixtures/guestbook/guestbook.blood"), "utf8")));
  fine(await move("Install", "main", "set_public", { on: true }));
  fine(await move("Forge", "home", "set_public", { rule: "open" }));
  const { token: guest } = await until("a token for a guest", async () => { const said = await ask(stack.url.gateway, null, "POST", `${atPages("home", "guestbook")}/auth/guest`, {}, { Origin: stack.url.gateway, "Content-Type": "application/json" }); return said.http === 200 && said; });
  assert.ok(key && guest);
  Object.assign(strangers, {
    "nobody": null, "a guest of an app of another forge": guest, "a person of another forge": stack.token({ subject: "p-bo", tenant: "home" }),
    "a person of another forge, at Molten itself": bo, "a key for an agent of another forge": key,
    "an agent that builds in another forge": stack.builderToken("home"), "something that is no token": "x.y.z",
  });
});
after(async () => {
  await stack?.stop();
  await new Promise((done) => { service.closeAllConnections(); service.close(done); });
  rmSync(dir, { recursive: true, force: true });
});

test("an app reaches nothing on the server or its network, by any name of it, and is told so", async () => {
  for (const host of ["127.0.0.1", "localhost", "[::1]", "[::ffff:127.0.0.1]", "10.0.0.1", "169.254.169.254", "100.100.100.100", ...(own ? [own] : [])]) {
    const said = await told(host, SERVICE);
    assert.deepEqual([said.came, said.code], ["Lost", "address_not_allowed"], host);
    assert.notEqual(said.why, "");
  }
  assert.deepEqual(heard, []);
});

test("what the owner of the server lists is reached at once, by the forge it is listed for", async () => {
  writeFileSync(join(dir, OUTBOUND), `# the stand-in\n127.0.0.1:${SERVICE} home\n`);
  assert.equal((await told("127.0.0.1", SERVICE, "/listed")).came, "Got");
  writeFileSync(join(dir, OUTBOUND), `127.0.0.1:${SERVICE} cabin\n`);
  assert.equal((await told("127.0.0.1", SERVICE, "/not-listed")).code, "address_not_allowed");
  writeFileSync(join(dir, OUTBOUND), "");
  assert.deepEqual(heard, ["/listed"]);
});

test("nobody without a way into a forge can tell its apps from ones that are not there", async () => {
  const asks = (base, at) => [["GET", "/tdata/Letter('one')"], ["GET", "/tdata/Letter"], ["GET", "/surface"], ["GET", "/surfaces"], ["GET", "/sheet"], ["GET", "/versions"], ["GET", "/webhooks"], ["GET", "/hooks"], ["GET", "/vault"], ["GET", "/openapi.json"], ["POST", "/hooks/letters", LETTER], ["POST", "/webhooks", { url: "https://example.com/in", events: ["Letter"], secret: "hook_key" }]].map(([method, path, body]) => [base, method, (app) => `${at("cabin", app)}${path}`, body]);
  const all = [...asks(stack.url.node, atNode), ...asks(stack.url.gateway, atGateway), [stack.url.gateway, "GET", (app) => `${atPages("cabin", app)}/ui/`], [stack.url.gateway, "GET", (app) => `${atPages("cabin", app)}/pages/main`],
    ...["letters", "none"].map((hook) => [stack.url.gateway, "POST", (app) => `${atPages("cabin", app)}/hooks/${hook}`, LETTER])];
  for (const [who, token] of Object.entries(strangers)) {
    for (const [base, method, at, body] of all) {
      const [there, absent] = [await ask(base, token, method, at("post"), body), await ask(base, token, method, at("gone"), body)];
      assert.ok(there.http >= 400, `${who}: ${method} ${at("post")}`);
      assert.deepEqual([there.http, there.text.replaceAll("post", "gone")], [absent.http, absent.text], `${who}: ${method} ${at("post")}`);
    }
    for (const [base, path] of [[stack.url.node, "/status"], [stack.url.gateway, "/api/automatons"]]) assert.ok(!(await ask(base, token, "GET", path)).automatons?.some((one) => one.tenant === "cabin"), `${who}: ${path}`);
  }
  assert.equal((await letter()).place, "Waiting");
});

test("an app that is let reach the server's own address is a stranger there", async () => {
  // As it would be where the server's public address is one that this machine does not know for its own.
  writeFileSync(join(dir, OUTBOUND), "127.0.0.1 home\n");
  for (const [at, path] of [[port, `${atPages("cabin", "post")}/ui/`], [port, `${atGateway("cabin", "post")}/tdata/Letter('one')`], [port + 1, `${atNode("cabin", "post")}/surface`]]) {
    const said = await told("127.0.0.1", at, path);
    assert.ok(said.came === "Lost" && said.answered >= 400, `${path}: ${JSON.stringify(said)}`);
  }
  for (const [at, path] of [[port, atPages("cabin", "post")], [port + 1, atNode("cabin", "post")]]) assert.equal((await told("127.0.0.1", at, `${path}/hooks/letters`, { method: "POST", body: LETTER })).came, "Lost");
  assert.equal((await letter()).place, "Waiting");
  writeFileSync(join(dir, OUTBOUND), "");
});

test("a hook is heard from whoever signs with the key that its app was given, whatever token comes along", async () => {
  const signed = (key) => ({ "X-Signature-256": `sha256=${createHmac("sha256", key).update(LETTER).digest("hex")}` });
  const to = `${atPages("cabin", "post")}/hooks/letters`;
  const knock = (token, key, path = to) => ask(stack.url.gateway, token, "POST", path, LETTER, signed(key));
  const wrong = await knock(null, "another key");
  assert.notEqual(wrong.http, 200);
  // An app of a forge that is in Cabin's place, a token of Cabin itself, and any other token are worth as little.
  for (const [who, token] of Object.entries({ ...strangers, "an agent of the forge itself": stack.builderToken("cabin") })) {
    const said = await knock(token, "another key");
    assert.deepEqual([said.http, said.text], [wrong.http, wrong.text], who);
  }
  assert.equal((await letter()).place, "Waiting");
  // The key opens that hook of that app in that forge, and nothing else at the gateway.
  for (const path of [to.replace("cabin", "home"), to.replace("post", "gone"), `${to}/more`, to.replace("letters", "none"), to.replace("hooks/letters", "tdata/Letter('one')/App.come"), to.replace("hooks/letters", "hooks/../vault/hook_key")]) assert.notEqual((await knock(null, KEY, path)).http, 200, path);
  assert.equal((await letter()).place, "Waiting");
  const taken = fine(await knock(strangers["a person of another forge"], KEY));
  assert.ok(!taken.text.includes("Hello"), "and the sender is told nothing of the record");
  const { place, text } = await letter();
  assert.deepEqual([place, text], ["Here", "Hello"]);

  // Whoever may change the app sees where the hook is and what came to it.
  const { hooks } = fine(await ask(stack.url.gateway, stack.builderToken("cabin"), "GET", `${atGateway("cabin", "post")}/hooks`));
  assert.deepEqual([hooks.length, hooks[0].path, hooks[0].keys], [1, to, [{ handle: "hook_key", is_set: true }]]);
  assert.deepEqual([hooks[0].deliveries[0].outcome, hooks[0].deliveries[1].outcome], ["done", "refused"]);
});

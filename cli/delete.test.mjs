// `quicksilver forge delete` and `person delete`, as an operator runs them against a Quicksilver that people use.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { AUDIENCE, call, keyOf, mint, root } from "./install.mjs";
import { ownRecords, reading } from "./apps.mjs";
import { loginAt } from "./sign-in.mjs";
import { atGateway, atNode, atPages, OWN_AT_NODE } from "../system/address.mjs";
import { keyOf as modelKeyOf } from "../system/keys.mjs";

const PORT = Number(process.env.QUICKSILVER_TEST_PORT ?? 18034);
const NODE = `http://127.0.0.1:${PORT + 1}`, GATEWAY = `http://127.0.0.1:${PORT}`;
const LIST = join(root, ".quicksilver/running.json");
let dir, data, started, was;

const env = { ...process.env };
for (const name of Object.keys(env)) if (/^QUICKSILVER_(DATA|PORT|URL|LISTEN|LOGS|MCP_URL|HARNESS)$/.test(name)) delete env[name];

const about = (...args) => new Promise((done) => {
  const child = execFile(process.execPath, [join(root, "bin/quicksilver"), ...args, "--data", data], { env, encoding: "utf8", timeout: 120_000 }, (error, out, err) => done({ code: error ? error.code : 0, out, err }));
  child.stdin.end();
});
const deletes = async (...args) => { const { code, out, err } = await about(...args, "--yes", "--json"); assert.equal(code, 0, err); return JSON.parse(out); };
const refuses = async (...args) => { const { code, err } = await about(...args, "--yes"); assert.equal(code, 1); return err; };

async function start() {
  const child = spawn(process.execPath, [join(root, "bin/quicksilver"), "serve", "--data", data, "--port", String(PORT)], { env, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  await new Promise((up, failed) => {
    const hear = (chunk) => { said += chunk; if (said.includes(NODE)) up(); };
    child.stdout.on("data", hear);
    child.stderr.on("data", hear);
    child.once("exit", (code) => failed(new Error(`the start ended (${code}): ${said}`)));
  });
  started = child;
}
async function stop() {
  if (!started || started.exitCode !== null) return;
  await new Promise((done) => { started.once("exit", done); started.kill("SIGTERM"); });
}

const as = (subject, ...roles) => mint(keyOf({ data }), { subject, roles });
const gateway = () => as("temper-gateway", "system"), runner = () => as("quicksilver-runner", "runner");
const fine = (answer) => { assert.equal(answer.status, 200, JSON.stringify(answer.body)); return answer.body; };
const until = async (what, look) => { for (const end = Date.now() + 60_000; ;) { if (await look()) return; if (Date.now() > end) throw new Error(`${what} did not happen`); await new Promise((r) => setTimeout(r, 100)); } };
const move = async (who, record, id, name, input) => fine(await call(NODE, typeof who === "string" && who.startsWith("p-") ? as(who) : who, "POST", `${OWN_AT_NODE}/${record}('${id}')/App.${name}`, input));
const read = (who, record, id) => call(NODE, who, "GET", `${OWN_AT_NODE}/${record}('${id}')`);
const forge = async (id, who = "p-ada") => (await read(as(who), "Forge", id)).body?.fields;
const build = async (id, source) => fine(await call(NODE, mint(keyOf({ data }), { subject: "builder", tenant: id, agent: "builder", agentKind: "builder", roles: ["admin"] }), "POST", `/tenants/${id}/automatons`, source));
const fixture = (path) => readFileSync(join(root, path), "utf8");
const running = async () => fine(await call(NODE, gateway(), "GET", "/status")).automatons.map((one) => `${one.tenant}/${one.name}`);

/** The types of Quicksilver's own that have a record which says this anywhere. */
const saying = (what) => reading(ownRecords({ data }), (all) => all("SELECT \"name\" FROM sqlite_master WHERE type = 'table'").map(({ name }) => name).filter((name) => !/^(__|sqlite_)/.test(name))
  .filter((name) => all(`SELECT * FROM "${name}"`).some((row) => JSON.stringify(row).includes(what))).sort());

/** What a browser is at the gateway, by its login at Tailscale or its cookie. */
async function arrives(headers) {
  const answer = await fetch(`${GATEWAY}/auth/session`, { method: "POST", headers: { Origin: GATEWAY, ...headers } });
  return { subject: (await answer.json()).subject, cookie: answer.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ") };
}
const join_ = async (id, who, name, role, code) => { await move("p-ada", "Forge", id, "invite", { code, role }); await move(who, "Forge", id, "join", { code, name }); };
const places = async () => fine(await read(gateway(), "Install", "main")).fields.places;
const signsUp = async (id) => {
  await move("p-dee", "Install", "main", "sign_up", { forge: id, title: "Dee's own", name: "Dee", way: loginAt("dee@example.test") });
  await until("the forge", async () => (await forge(id, "p-dee"))?.apps?.includes("agent"));
};
const clean = async () => assert.deepEqual(JSON.parse((await about("server", "doctor", "--json")).out).filter((one) => one.state === "fail"), []);

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-delete-"));
  data = join(dir, "data");
  was = existsSync(LIST) ? readFileSync(LIST) : null;
  await start();
  const { setup_code } = fine(await read(gateway(), "Install", "main")).fields;
  await move("p-ada", "Install", "main", "claim", { setup_code });
  await move("p-ada", "Forge", "home", "found", { title: "Home", name: "Ada" });
  await move("p-ada", "Forge", "cabin", "found", { title: "Cabin", name: "Ada" });
  await until("the apps of the forges", async () => (await forge("home")).apps.length > 0 && (await forge("cabin")).apps.length > 0);
  assert.equal((await about("sign-in", "tailscale", "on", "--proxy", "127.0.0.1")).code, 0);
  await move(gateway(), "WayIn", loginAt("dee@example.test"), "link", { who: "p-dee", provider: "tailscale", subject: "dee@example.test", title: "dee@example.test", key: "", host: "" });
  await move("p-ada", "Install", "main", "set_places", { places: 1 });
  await signsUp("dees");
});
after(async () => {
  await stop();
  if (was) writeFileSync(LIST, was); else rmSync(LIST, { force: true });
  rmSync(dir, { recursive: true, force: true });
});

test("a forge goes with all that is in it, for everybody, and every other stays as it was", async () => {
  await build("dees", fixture("apps/chores/chores.blood"));
  await until("the app", async () => (await forge("dees", "p-dee")).apps.includes("chores"));
  const inForge = mint(keyOf({ data }), { subject: "p-dee", tenant: "dees" });
  const chore = `${atNode("dees", "chores")}/Chore('dishes')`;
  fine(await call(NODE, inForge, "POST", `${chore}/App.add`, { title: "Dishes" }));
  for (const [id, who] of [["dees", "p-dee"], ["home", "p-ada"]]) {
    await move(who, "Chat", `chat-${id}`, "open", { forge: id, app: "agent" });
    await move(who, "AgentKey", `key-${id}`, "make", { name: "Laptop", forge: id });
    await move(who, "Connection", `model-${id}`, "add", { forge: id, title: "Mine", settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://models.example.test/v1", model: "m" }), sealed: "nothing" });
    fine(await keeps(modelKeyOf(`model-${id}`)));
  }
  assert.equal((await about("outbound", "add", "10.0.0.9", "--forge", "dees")).code, 0);
  assert.equal((await about("outbound", "add", "10.0.0.8", "--forge", "home")).code, 0);
  const home = await forge("home"), others = (await running()).filter((one) => !one.startsWith("dees/"));
  // Somebody has the forge open.
  const socket = new WebSocket(`${GATEWAY.replace("http", "ws")}${atPages("dees", "chores")}/ws/Chore/dishes?token=${inForge}`);
  const over = new Promise((done) => { socket.onclose = done; });
  await new Promise((up) => { socket.onmessage = up; });

  assert.ok((await refuses("forge", "delete", "nowhere")).includes("nowhere"));
  const asked = await about("forge", "delete", "dees");
  assert.equal(asked.code, 1, "nobody said yes");
  assert.ok((await forge("dees", "p-dee")).members["p-dee"], "and nothing was deleted");
  const { counts, apps } = await deletes("forge", "delete", "dees");
  assert.deepEqual([counts.people, counts.apps, counts.chats, counts.agent_keys, counts.connections], [1, 2, 1, 1, 1]);
  assert.equal(apps.find((one) => one.name === "chores").records, 1);

  await over;
  assert.equal((await read(gateway(), "Forge", "dees")).status, 404);
  assert.notEqual((await call(NODE, inForge, "GET", chore)).status, 200);
  assert.deepEqual(await running(), others);
  assert.ok(!existsSync(join(data, "sql/dees")) || reading(join(data, "sql/_registry.db"), (all) => all("SELECT 1 FROM \"__temper_automatons\" WHERE \"tenant\" = 'dees'")).length === 0);
  assert.ok(!existsSync(join(data, "sql/dees/chores.db")));
  // What was asked for names it, and nothing else does.
  await until("the runner's word on what may be reached", async () => !saying("dees").includes("Service"));
  assert.deepEqual(saying("dees"), ["Removal"]);
  assert.deepEqual(fine(await call(NODE, runner(), "GET", `${OWN_AT_NODE}/vault`)).keys.map((key) => key.handle), [modelKeyOf("model-home")]);
  assert.equal(readFileSync(join(data, "outbound-allow"), "utf8").trim(), "10.0.0.8 home");
  assert.deepEqual(await forge("home"), home);
  for (const [record, id] of [["Chat", "chat-home"], ["AgentKey", "key-home"], ["Connection", "model-home"]]) fine(await read(as("p-ada"), record, id));
  assert.ok(!JSON.parse((await about("app", "list", "--json")).out).some((one) => one.id === "dees"));
  // Dee is still somebody here, and the place is free for her or the next.
  assert.equal((await arrives({ "Tailscale-User-Login": "dee@example.test" })).subject, "p-dee");
  assert.equal(await places(), 1);
  await clean();
});

/** Put something into the vault as the runner does. */
const keeps = async (handle) => {
  const answer = await fetch(`${NODE}${OWN_AT_NODE}/vault/${handle}`, { method: "POST", headers: { Authorization: `Bearer ${runner()}`, "Content-Type": "text/plain", "x-temper-vault-version": "0", "x-temper-vault-for": "https://models.example.test", "Idempotency-Key": handle }, body: "a key" });
  return { status: answer.status, body: await answer.json() };
};

test("nobody is deleted whom the server or a forge cannot do without", async () => {
  await join_("home", "p-dee", "Dee", "viewer", "an invite for dee that is long");
  assert.ok((await refuses("person", "delete", "p-nobody")).includes("p-nobody"));
  await refuses("person", "delete", "p-ada"); // the only owner
  await move("p-ada", "Install", "main", "add_owner", { who: "p-dee" });
  assert.ok((await refuses("person", "delete", "p-ada", "--with-forges")).includes("home"), "it says which forge has no other admin");
  await move("p-ada", "Install", "main", "remove_owner", { who: "p-dee" });
  await signsUp("dees-next");
  assert.ok((await refuses("person", "delete", "p-dee")).includes("dees-next"), "it says which forge would be nobody's");
  assert.equal((await forge("home")).members["p-dee"], "viewer");
  assert.equal(await places(), 0);
});

test("a person goes from everywhere, no way in of theirs works again, and what others have stays", async () => {
  // A guest of an app, with a passkey, a link, a key for an agent, and a browser that is signed in.
  await build("cabin", fixture("e2e/fixtures/topics/topics.blood"));
  await until("the app that knows guests", async () => (await forge("cabin")).for_guests.includes("topics"));
  await move("p-ada", "Forge", "cabin", "share_app", { app: "topics" });
  await until("the share", async () => (await read(as("p-ada"), "Share", "cabin.topics")).status === 200);
  for (const [who, name] of [["p-dee", "Dee"], ["p-mia", "Mia"]]) {
    await move("p-ada", "Share", "cabin.topics", "offer", { code: `a link for ${name} that is long`, whom: "" });
    await move(who, "Share", "cabin.topics", "accept", { code: `a link for ${name} that is long`, name });
  }
  await move(gateway(), "WayIn", "dees-passkey", "link", { who: "p-dee", provider: "passkey", subject: "dees-passkey", title: "Phone", key: "04", host: "127.0.0.1" });
  await move("p-dee", "DeviceLink", "dees-link", "offer", { code: "a code that is long enough" });
  await move("p-dee", "Person", "p-dee", "call_me", { name: "Dee" });
  const { subject, cookie } = await arrives({ "Tailscale-User-Login": "dee@example.test" });
  assert.equal(subject, "p-dee");
  assert.equal((await arrives({ Cookie: cookie })).subject, "p-dee");
  await move("p-dee", "AgentKey", "dees-agent", "make", { name: "Laptop", forge: "home" });
  const session = mint(keyOf({ data }), { subject: "p-dee", audience: `${AUDIENCE}/session` });
  const made = await fetch(`${GATEWAY}/auth/key`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: `temper_session=${session}`, Origin: GATEWAY }, body: JSON.stringify({ key: "dees-agent", tenant: "home", apps: ["agent"], agent: "laptop" }) });
  const { key } = await made.json();
  const agent = async () => (await fetch(`${GATEWAY}${atGateway("home", "agent")}/tdata/$metadata`, { headers: { Authorization: `Bearer ${key}` } })).status;
  assert.equal(await agent(), 200);
  // Of her chats in Home, one is hers alone and Ada reads the other.
  for (const id of ["alone", "read"]) await move("p-dee", "Chat", id, "open", { forge: "home", app: "agent" });
  await move("p-dee", "Chat", "read", "share", { readers: ["p-ada"], users: [] });
  await move("p-dee", "Connection", "dees-model", "add", { forge: "home", title: "Mine", settings: JSON.stringify({ api: "openai-completions", baseUrl: "https://models.example.test/v1", model: "m" }), sealed: "nothing" });
  fine(await keeps(modelKeyOf("dees-model")));

  const { forges, counts } = await deletes("person", "delete", "p-dee", "--with-forges");
  assert.deepEqual(Object.keys(forges), ["dees-next"]);
  assert.deepEqual([counts.passkeys, counts.logins, counts.links, counts.memberships, counts.guest_of, counts.agent_keys, counts.chats, counts.connections], [1, 1, 1, 1, 1, 1, 1, 1]);

  const gone = async () => {
    for (const headers of [{ Cookie: cookie }, { Cookie: `temper_session=${session}` }, { "Tailscale-User-Login": "dee@example.test" }]) assert.notEqual((await arrives(headers)).subject, "p-dee", Object.keys(headers)[0]);
    assert.equal(await agent(), 401);
    assert.notEqual((await call(NODE, gateway(), "POST", `${OWN_AT_NODE}/DeviceLink('dees-link')/App.redeem`, { code: "a code that is long enough" })).status, 200);
    assert.equal((await read(gateway(), "Forge", "dees-next")).status, 404);
    assert.deepEqual(Object.keys((await forge("home")).members), ["p-ada"]);
    assert.deepEqual(Object.keys(fine(await read(as("p-ada"), "Share", "cabin.topics")).fields.people), ["p-mia"]);
    fine(await read(as("p-ada"), "Chat", "read"));
    assert.deepEqual(saying("dees-"), ["Removal"]);
    // Her id is left where it says who is gone, who was let out of the app, and whose the chat was that Ada reads.
    assert.deepEqual(saying("p-dee"), ["Chat", "Person", "Removal", "Share"]);
    assert.deepEqual(saying('"Dee"'), []);
    assert.deepEqual(fine(await call(NODE, runner(), "GET", `${OWN_AT_NODE}/vault`)).keys.map((one) => one.handle), [modelKeyOf("model-home")]);
    const people = JSON.parse((await about("person", "list", "--json")).out).map((one) => one.id);
    assert.ok(people.includes("p-mia") && !people.includes("p-dee"), people.join());
    assert.deepEqual(JSON.parse((await about("app", "list", "--json")).out).map((one) => one.id).sort(), ["cabin", "home"]);
    await clean();
  };
  await gone();
  assert.equal(await places(), 1);
  await refuses("person", "delete", "p-dee"); // there is nobody any more
  await stop();
  await start();
  await gone();
});

test("what was agreed to is done after a stop in the middle of it", async () => {
  await move("p-ada", "Forge", "spare", "found", { title: "Spare", name: "Ada" });
  await until("its app", async () => (await forge("spare")).apps.length > 0);
  await move(as("quicksilver-setup", "system"), "Removal", "one", "ask", { forge: "spare", person: null, with_forges: false });
  await until("the count", async () => fine(await read(gateway(), "Removal", "one")).fields.status === "Counted");
  // The forge's own record goes a second after it is closed, at the least, and the stop comes before that.
  await move(gateway(), "Removal", "one", "agree", {});
  await until("the start of it", async () => (await read(as("quicksilver-steward", "steward"), "Forge", "spare")).body?.fields?.status !== "Open");
  await stop();
  await start();
  await until("the end of it", async () => fine(await read(gateway(), "Removal", "one")).fields.status === "Done");
  assert.equal((await read(gateway(), "Forge", "spare")).status, 404);
  assert.ok(!(await running()).some((one) => one.startsWith("spare/")));
});

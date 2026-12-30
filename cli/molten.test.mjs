// The `molten` command as an operator runs it, against a Molten of its own.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readTemplates } from "../steward/steward.mjs";
import { atNode, OWN_AT_NODE } from "../system/address.mjs";
import { databases } from "./backup.mjs";
import { call, keyOf, mint, root } from "./install.mjs";
import { loginAt } from "./sign-in.mjs";

const PORT = Number(process.env.MOLTEN_TEST_PORT ?? 18034);
const NODE = `http://127.0.0.1:${PORT + 1}`;
const LIST = join(root, ".molten/running.json");
let dir, data, started, was;

const env = { ...process.env };
for (const name of Object.keys(env)) if (/^MOLTEN_(DATA|PORT|URL|LISTEN|LOGS|MCP_URL|HARNESS)$/.test(name)) delete env[name];

/** Run one command to its end. */
const molten = (...args) => new Promise((done) => {
  execFile(process.execPath, [join(root, "bin/molten"), ...args], { env, encoding: "utf8", timeout: 240_000 }, (error, out, err) => done({ code: error ? error.code : 0, out, err }));
});
const about = (...args) => molten(...args, "--data", data);

async function start(folder = data) {
  const child = spawn(process.execPath, [join(root, "bin/molten"), "start", "--data", folder, "--port", String(PORT)], { env, stdio: ["ignore", "pipe", "pipe"] });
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
  started = null;
}

const as = (subject, ...roles) => mint(keyOf({ data }), { subject, roles });
const forge = async (id = "home") => (await call(NODE, as("p-ada"), "GET", `${OWN_AT_NODE}/Forge('${id}')`)).body.fields;
const fine = (answer) => { assert.equal(answer.status, 200, JSON.stringify(answer.body)); return answer.body; };
const until = async (what, look) => { for (const end = Date.now() + 60_000; ;) { if (await look()) return; if (Date.now() > end) throw new Error(`${what} did not happen`); await new Promise((r) => setTimeout(r, 100)); } };
const catalog = async () => (await call(NODE, as("molten-steward", "steward"), "GET", `${OWN_AT_NODE}/tdata/Template?$top=100`)).body?.rows ?? [];
const offered = () => readdirSync(join(root, "apps")).filter((name) => existsSync(join(root, "apps", name, "app.json")));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-cli-"));
  data = join(dir, "data");
  was = existsSync(LIST) ? readFileSync(LIST) : null;
  await start();
  await until("the catalog", async () => (await catalog()).length >= offered().length);
});
after(async () => {
  await stop();
  if (was) writeFileSync(LIST, was); else rmSync(LIST, { force: true });
  rmSync(dir, { recursive: true, force: true });
});

test("status says where it runs and that every process answers, and who owns it once somebody does", async () => {
  const first = await about("status", "--json");
  assert.equal(first.code, 0, first.err);
  const said = JSON.parse(first.out);
  assert.equal(said.data, data);
  assert.deepEqual(said.owners, []);
  assert.ok(said.processes.length > 0);
  for (const { name, pid, answers } of said.processes) { assert.ok(answers, `${name} did not answer`); process.kill(pid, 0); }

  // The link that is printed for an install that nobody owns makes an owner.
  const link = new URL((await about("owner-link")).out.match(/https?:\S+/)[0]);
  const [, setup_code] = link.hash.split("=");
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Install('main')/App.claim`, { setup_code }));
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Forge('home')/App.found`, { title: "Home", name: "Ada" }));
  await until("the forge's first app", async () => (await forge()).apps.length > 0);
  assert.deepEqual(JSON.parse((await about("status", "--json")).out).owners, [{ id: "p-ada", name: "Ada" }]);
});

test("the owner's link signs in as the owner, once", async () => {
  const { out } = await about("owner-link");
  const code = new URL(out.match(/https?:\S+/)[0]).hash.split("=")[1];
  const [id, secret] = code.split(".");
  const gateway = as("temper-gateway", "system");
  const redeem = () => call(NODE, gateway, "POST", `${OWN_AT_NODE}/DeviceLink('${id}')/App.redeem`, { code: secret });
  fine(await redeem());
  assert.equal((await call(NODE, gateway, "GET", `${OWN_AT_NODE}/DeviceLink('${id}')`)).body.fields.who, "p-ada");
  assert.notEqual((await redeem()).status, 200);
});

test("a Tailscale login that is said to be the owner's signs in as them, through the proxy that is trusted and while it is on", async () => {
  const arrives = async (login) => (await (await fetch(`http://127.0.0.1:${PORT}/auth/session`, { method: "POST", headers: { "Tailscale-User-Login": login } })).json()).subject;
  assert.notEqual(await arrives("Ada@example.test"), "p-ada");
  for (const wrong of [["tailscale", "on"], ["tailscale", "on", "--proxy", "localhost"], ["tailscale", "off", "--direct"], ["passkeys"], ["passwords", "on"]]) assert.notEqual((await about("sign-in", ...wrong)).code, 0, wrong.join(" "));
  const on = await about("sign-in", "tailscale", "on", "--proxy", "127.0.0.1", "--owner", "Ada@example.test");
  assert.equal(on.code, 0, on.err);
  assert.equal(await arrives("ada@example.test"), "p-ada");
  assert.notEqual(await arrives("bo@example.test"), "p-ada");
  assert.equal((await about("sign-in", "tailscale", "on", "--owner", "ada@example.test")).code, 0, "saying it twice changes nothing");
  assert.equal((await about("sign-in", "tailscale", "off")).code, 0);
  assert.notEqual(await arrives("ada@example.test"), "p-ada");
});

test("with several owners a link is for the one that is named, and a login that is somebody's makes them an owner", async () => {
  const code = "an invite code that is long enough";
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Forge('home')/App.invite`, { code, role: "viewer" }));
  fine(await call(NODE, as("p-bo"), "POST", `${OWN_AT_NODE}/Forge('home')/App.join`, { code, name: "Bo" }));
  const system = as("temper-gateway", "system");
  fine(await call(NODE, system, "POST", `${OWN_AT_NODE}/WayIn('${loginAt("bo@example.test")}')/App.link`, { who: "p-bo", provider: "tailscale", subject: "bo@example.test", title: "bo@example.test", key: "", host: "" }));
  assert.notEqual((await about("owner-link", "Bo")).code, 0, "no link for somebody who is no owner");
  const made = await about("sign-in", "tailscale", "on", "--proxy", "127.0.0.1", "--owner", "bo@example.test");
  assert.equal(made.code, 0, made.err);
  const owners = async () => JSON.parse((await about("status", "--json")).out).owners.map((one) => one.name).sort();
  assert.deepEqual(await owners(), ["Ada", "Bo"]);
  // Whose a link is, or a login that nobody has yet, is not guessed.
  assert.notEqual((await about("owner-link")).code, 0);
  assert.notEqual((await about("sign-in", "tailscale", "on", "--owner", "cy@example.test")).code, 0);
  const [id] = new URL((await about("owner-link", "bo")).out.match(/https?:\S+/)[0]).hash.split("=")[1].split(".");
  assert.equal((await call(NODE, system, "GET", `${OWN_AT_NODE}/DeviceLink('${id}')`)).body.fields.who, "p-bo");
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Install('main')/App.remove_owner`, { who: "p-bo" }));
  assert.deepEqual(await owners(), ["Ada"]);
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Forge('home')/App.remove`, { who: "p-bo" }));
  assert.equal((await about("sign-in", "tailscale", "off")).code, 0);
});

test("doctor finds nothing wrong with what works", async () => {
  const { code, out } = await about("doctor", "--json");
  assert.deepEqual(JSON.parse(out).filter((one) => one.state === "fail"), []);
  assert.equal(code, 0);
});

test("a token of the operator's builds in the forge that is named, and in no other", async () => {
  const mine = readFileSync(join(root, "apps/chores/chores.blood"), "utf8").replace('name: "chores"', 'name: "mine"');
  const none = await about("token");
  assert.notEqual(none.code, 0);
  assert.ok(none.err.includes("--forge home"), none.err);
  assert.notEqual((await about("token", "--forge", "nowhere")).code, 0);
  const token = (await about("token", "--forge", "home")).out.trim();
  assert.notEqual((await call(NODE, token, "POST", "/tenants/other/automatons", mine)).status, 200);
  fine(await call(NODE, token, "POST", "/tenants/home/automatons", mine));
  await until("its arrival in the forge", async () => (await forge()).apps.includes("mine"));
});

test("a private address is listed and taken off by the command, for one forge or all, and the owner reads it in Molten", async () => {
  const listed = async () => JSON.parse((await about("outbound", "--json")).out);
  const file = join(data, "outbound-allow");
  assert.deepEqual(await listed(), []);
  writeFileSync(file, "# the heating\n10.1.0.0/16   # all of it\n");
  for (const more of [["192.168.1.20:8123"], ["home.lan", "--forge", "home"]]) assert.equal((await about("outbound", "add", ...more)).code, 0);
  for (const bad of [["http://192.168.1.20/"], ["10.0.0.0/99"], ["192.168.1.20 home"], ["home.lan", "--forge", "nobody"]]) assert.notEqual((await about("outbound", "add", ...bad)).code, 0, bad[0]);
  const all = [{ address: "10.1.0.0/16", forge: "" }, { address: "192.168.1.20:8123", forge: "" }, { address: "home.lan", forge: "home" }];
  assert.deepEqual(await listed(), all);
  const shown = async (who) => (await call(NODE, as(who), "GET", `${OWN_AT_NODE}/Service('runner')`)).body?.fields?.reaches;
  await until("the list on the runner's record", async () => (await shown("p-ada"))?.split("\n").length === 3);
  assert.equal(await shown("p-bob"), undefined);

  assert.notEqual((await about("outbound", "remove", "home.lan")).code, 0, "that one is listed for a forge");
  assert.equal((await about("outbound", "remove", "home.lan", "--forge", "home")).code, 0);
  assert.equal((await about("outbound", "remove", "192.168.1.20:8123")).code, 0);
  assert.equal(readFileSync(file, "utf8"), "# the heating\n10.1.0.0/16   # all of it\n", "what somebody wrote by hand stays as it is");

  // What nobody can read is found before a start trips over it.
  writeFileSync(file, "http://10.1.0.1/\n");
  assert.equal(JSON.parse((await about("doctor", "--json")).out).find((one) => one.what === "outbound").state, "fail");
  writeFileSync(file, "");
});

test("logs are of the process that is named, and none that is not there", async () => {
  const { code, out } = await about("logs", "node");
  assert.equal(code, 0);
  assert.ok(out.includes(String(PORT + 1)));
  assert.notEqual((await about("logs", "nobody")).code, 0);
});

test("a copy taken while people write has whole moves in it, and what they write is not refused", async () => {
  const ada = as("p-ada");
  const there = databases(join(data, "sql"));
  const answers = [];
  let writing = true;
  const writers = [1, 2, 3].map(async (w) => { for (let i = 0; writing; i++) answers.push((await call(NODE, ada, "POST", `${OWN_AT_NODE}/Forge('w${w}-${i}')/App.found`, { title: `Forge ${i}`, name: "Ada" })).status); });
  const copies = ["a", "b", "c"].map((name) => join(dir, `copy-${name}`));
  try { for (const to of copies) { const made = await about("backup", to); assert.equal(made.code, 0, made.err); } } finally { writing = false; await Promise.all(writers); }
  assert.deepEqual(answers.filter((status) => status !== 200), []);
  for (const to of copies) {
    assert.equal(readFileSync(join(to, "gateway.key"), "utf8"), readFileSync(join(data, "gateway.key"), "utf8"));
    const files = databases(join(to, "sql"));
    assert.deepEqual(there.filter((name) => !files.includes(name)), []);
    for (const file of files) {
      const db = new DatabaseSync(join(to, "sql", file), { readOnly: true });
      assert.equal(Object.values(db.prepare("PRAGMA integrity_check").get())[0], "ok");
      db.close();
    }
  }
  assert.notEqual((await about("backup", copies[0])).code, 0, "a copy was written over another");
  assert.notEqual((await about("backup", join(data, "inside"))).code, 0, "a copy was put into the data itself");
});

test("a second start on the same ports leaves the first alone", async () => {
  const second = await molten("start", "--data", join(dir, "second"), "--port", String(PORT));
  assert.notEqual(second.code, 0);
  assert.equal((await about("status")).code, 0);
});

test("a second start on the same records is refused on any port, and also when the first was killed", async () => {
  const again = () => molten("start", "--data", data, "--port", String(PORT + 10));
  assert.notEqual((await again()).code, 0);
  assert.equal(JSON.parse((await about("status", "--json")).out).processes.find((one) => one.name === "node").port, PORT + 1, "the first is still the one that is found");

  const { processes } = JSON.parse(readFileSync(join(data, "running.json"), "utf8"));
  await new Promise((done) => { started.once("exit", done); started.kill("SIGKILL"); });
  assert.notEqual((await again()).code, 0);
  assert.equal(JSON.parse((await about("doctor", "--json")).out).find((one) => one.what === "molten").state, "fail");
  for (const pid of Object.values(processes)) try { process.kill(pid); } catch { /* it ended with the others */ }
  await until("the end of what was left", async () => Object.values(processes).every((pid) => { try { process.kill(pid, 0); return false; } catch { return true; } }));
  await start();
});

test("a rehearsal says what the node refuses, and changes nothing in the install", async () => {
  // The forge has its copy from a template that had a record more than this checkout's has, and it is in use.
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Forge('home')/App.install`, { template: "chores", wide: false }));
  await until("the install", async () => (await forge()).apps.includes("chores"));
  const steward = as("molten-steward", "steward", "admin");
  const chores = atNode("home", "chores");
  const earlier = join(dir, "templates/chores");
  mkdirSync(dirname(earlier));
  cpSync(join(root, "apps/chores"), earlier, { recursive: true });
  writeFileSync(join(earlier, "chores.blood"), grown(readFileSync(join(earlier, "chores.blood"), "utf8")));
  const template = readTemplates(dirname(earlier)).get("chores");
  const now = fine(await call(NODE, steward, "GET", `${chores}/versions`));
  fine(await call(NODE, steward, "POST", `${chores}/evolve`, { base_version: now.current_version, source: template.source }));
  fine(await call(NODE, steward, "POST", `${chores}/Extra('one')/App.make`, { note: "kept" }));
  fine(await call(NODE, steward, "POST", `${OWN_AT_NODE}/Forge('home')/App.renewed`, { app: "chores", made: template.made, left: [], slot: "", page: "" }));
  // Its Agent app is from a template that read otherwise, and nothing stands in the way of that one.
  const agent = atNode("home", "agent"), reworded = join(dir, "templates/agent");
  cpSync(join(root, "apps/agent"), reworded, { recursive: true });
  writeFileSync(join(reworded, "agent.blood"), `${readFileSync(join(reworded, "agent.blood"), "utf8")}\n// As it was.\n`);
  const older = readTemplates(dirname(reworded)).get("agent");
  fine(await call(NODE, steward, "POST", `${agent}/evolve`, { base_version: fine(await call(NODE, steward, "GET", `${agent}/versions`)).current_version, source: older.source }));
  fine(await call(NODE, steward, "POST", `${OWN_AT_NODE}/Forge('home')/App.renewed`, { app: "agent", made: older.made, left: [], slot: "", page: "" }));
  await stop();
  assert.notEqual((await about("status")).code, 0);
  const files = () => databases(join(data, "sql")).map((name) => [name, readFileSync(join(data, "sql", name)).toString("base64").length, lstatSync(join(data, "sql", name)).mtimeMs]);
  const were = files();

  const { code, out } = await molten("rehearse", "--json", "--data", data, "--port", String(PORT));
  const said = JSON.parse(out);
  assert.equal(code, 1);
  assert.ok(said.trouble.some((line) => line.includes("chores")), said.trouble.join("\n"));
  assert.deepEqual(said.moved.map((one) => one.app), ["home/agent"], "and it says which apps got another version");
  assert.deepEqual(files(), were);

  // The copy from before that is one that the same code takes without a word.
  const fineOne = await molten("rehearse", "--json", "--data", join(dir, "copy-c"), "--port", String(PORT));
  assert.deepEqual(JSON.parse(fineOne.out).trouble, []);
  assert.equal(fineOne.code, 0);
});

test("Molten runs from a copy, with the same owner", async () => {
  data = join(dir, "copy-c");
  await start(data);
  assert.equal(JSON.parse((await about("status", "--json")).out).owners[0].id, "p-ada");
});

test("records from before forges had their apps to themselves are named as such, and left as they are", async () => {
  const old = join(dir, "old");
  mkdirSync(join(old, "sql"), { recursive: true });
  const db = new DatabaseSync(join(old, "sql/_registry.db"));
  db.exec(`CREATE TABLE "__temper_automatons" ("name" TEXT PRIMARY KEY, "version" BIGINT NOT NULL, "deleted" INTEGER NOT NULL, "tenant" TEXT NOT NULL DEFAULT '')`);
  db.close();
  for (const command of [["start", "--port", String(PORT)], ["rehearse"]]) assert.equal((await molten(...command, "--data", old)).code, 1);
  assert.equal(JSON.parse((await molten("doctor", "--json", "--data", old)).out).find((one) => one.what === "records")?.state, "fail");
  assert.deepEqual(readdirSync(old), ["sql"]);
});

test("the service is this checkout's, and what somebody else put there is left alone", async () => {
  const home = join(dir, "home");
  mkdirSync(home);
  const service = (...args) => new Promise((done) => execFile(process.execPath, [join(root, "bin/molten"), "service", ...args], { env: { ...env, HOME: home }, encoding: "utf8" }, (error, out) => done({ code: error ? error.code : 0, out })));
  assert.equal((await service()).code, 0);
  assert.equal(realpathSync(join(home, ".local/bin/molten")), realpathSync(join(root, "bin/molten")));
  const unit = join(home, ".config/systemd/user/molten.service");
  assert.ok(readFileSync(unit, "utf8").includes(`ExecStart=${root}/bin/molten serve`));
  assert.equal((await service()).code, 0, "a second time is no trouble");
  writeFileSync(unit, "[Unit]\n");
  assert.notEqual((await service()).code, 0);
  assert.equal(readFileSync(unit, "utf8"), "[Unit]\n");
});

/** A source with one more record type in it. */
const grown = (source) => `${source.replace("@temper.statement(", '@temper.statement("permit role(admin) on Extra moves [make]")\n@temper.statement(')}
pub enum ExtraStatus { Kept }

@derive(temper.Entity)
pub struct Extra { pub status: ExtraStatus, pub note: String }

@derive(temper.Transitions)
impl Extra {
    @temper.action
    pub fn make(note: String) -> Extra { Extra { status: ExtraStatus.Kept, note: note } }
}
`;

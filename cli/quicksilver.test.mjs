// The `quicksilver` command as an operator runs it, against a Quicksilver of its own.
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

const PORT = Number(process.env.QUICKSILVER_TEST_PORT ?? 18034);
const NODE = `http://127.0.0.1:${PORT + 1}`;
const LIST = join(root, ".quicksilver/running.json");
let dir, data, started, was;

const env = { ...process.env };
for (const name of Object.keys(env)) if (/^QUICKSILVER_(DATA|PORT|URL|LISTEN|LOGS|MCP_URL|HARNESS)$/.test(name)) delete env[name];

/** Run one command to its end. */
const quicksilver = (...args) => new Promise((done) => {
  execFile(process.execPath, [join(root, "bin/quicksilver"), ...args], { env, encoding: "utf8", timeout: 240_000 }, (error, out, err) => done({ code: error ? error.code : 0, out, err }));
});
const about = (...args) => quicksilver(...args, "--data", data);

async function start(folder = data) {
  const child = spawn(process.execPath, [join(root, "bin/quicksilver"), "serve", "--data", folder, "--port", String(PORT)], { env, stdio: ["ignore", "pipe", "pipe"] });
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
const catalog = async () => (await call(NODE, as("quicksilver-steward", "steward"), "GET", `${OWN_AT_NODE}/tdata/Template?$top=100`)).body?.rows ?? [];
const offered = () => readdirSync(join(root, "templates")).filter((name) => existsSync(join(root, "templates", name, "app.json")));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-cli-"));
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
  const first = await about("server", "status", "--json");
  assert.equal(first.code, 0, first.err);
  const said = JSON.parse(first.out);
  assert.equal(said.data, data);
  assert.deepEqual(said.owners, []);
  assert.ok(said.processes.length > 0);
  for (const { name, pid, answers } of said.processes) { assert.ok(answers, `${name} did not answer`); process.kill(pid, 0); }

  // The link that is printed for an install that nobody owns makes an owner.
  const link = new URL((await about("sign-in", "owner-link")).out.match(/https?:\S+/)[0]);
  const [, setup_code] = link.hash.split("=");
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Install('main')/App.claim`, { setup_code }));
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Forge('home')/App.found`, { title: "Home", name: "Ada" }));
  await until("the forge's first app", async () => (await forge()).apps.length > 0);
  assert.deepEqual(JSON.parse((await about("server", "status", "--json")).out).owners, [{ id: "p-ada", name: "Ada" }]);
});

test("the owner's link signs in as the owner, once", async () => {
  const { out } = await about("sign-in", "owner-link");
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
  assert.notEqual((await about("sign-in", "owner-link", "Bo")).code, 0, "no link for somebody who is no owner");
  const made = await about("sign-in", "tailscale", "on", "--proxy", "127.0.0.1", "--owner", "bo@example.test");
  assert.equal(made.code, 0, made.err);
  const owners = async () => JSON.parse((await about("server", "status", "--json")).out).owners.map((one) => one.name).sort();
  assert.deepEqual(await owners(), ["Ada", "Bo"]);
  // Whose a link is, or a login that nobody has yet, is not guessed.
  assert.notEqual((await about("sign-in", "owner-link")).code, 0);
  assert.notEqual((await about("sign-in", "tailscale", "on", "--owner", "cy@example.test")).code, 0);
  const [id] = new URL((await about("sign-in", "owner-link", "bo")).out.match(/https?:\S+/)[0]).hash.split("=")[1].split(".");
  assert.equal((await call(NODE, system, "GET", `${OWN_AT_NODE}/DeviceLink('${id}')`)).body.fields.who, "p-bo");
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Install('main')/App.remove_owner`, { who: "p-bo" }));
  assert.deepEqual(await owners(), ["Ada"]);
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Forge('home')/App.remove`, { who: "p-bo" }));
  assert.equal((await about("sign-in", "tailscale", "off")).code, 0);
});

test("doctor finds nothing wrong with what works", async () => {
  const { code, out } = await about("server", "doctor", "--json");
  assert.deepEqual(JSON.parse(out).filter((one) => one.state === "fail"), []);
  assert.equal(code, 0);
});

test("a token of the operator's builds in the forge that is named, and in no other", async () => {
  const mine = readFileSync(join(root, "templates/chores/chores.blood"), "utf8").replace('name: "chores"', 'name: "mine"');
  const none = await about("forge", "token");
  assert.notEqual(none.code, 0);
  assert.ok(none.err.includes("forge token home"), none.err);
  assert.notEqual((await about("forge", "token", "nowhere")).code, 0);
  const token = (await about("forge", "token", "home")).out.trim();
  assert.notEqual((await call(NODE, token, "POST", "/tenants/other/automatons", mine)).status, 200);
  fine(await call(NODE, token, "POST", "/tenants/home/automatons", mine));
  await until("its arrival in the forge", async () => (await forge()).apps.includes("mine"));
});

test("apps says what each app was made from, who it is open to and whether its rules are read the newest way, running or not", async () => {
  const ada = as("p-ada"), mia = as("p-mia");
  const own = async (who, record, id, move, input) => fine(await call(NODE, who, "POST", `${OWN_AT_NODE}/${record}('${id}')/App.${move}`, input));
  const builder = (await about("forge", "token", "home")).out.trim();
  fine(await call(NODE, builder, "POST", "/tenants/home/automatons", readFileSync(join(root, "e2e/fixtures/topics/topics.blood"), "utf8")));
  await until("the app that knows guests", async () => (await forge()).for_guests.includes("topics"));
  await own(ada, "Forge", "home", "share_app", { app: "topics" });
  const code = "a link that is long enough";
  await until("the share", async () => (await call(NODE, ada, "POST", `${OWN_AT_NODE}/Share('home.topics')/App.offer`, { code, whom: "" })).status === 200);
  await own(mia, "Share", "home.topics", "accept", { code, name: "Mia" });
  const listed = async (what, folder = data) => { const { code, out, err } = await quicksilver("app", what, "--json", "--data", folder); assert.equal(code, 0, err); return JSON.parse(out).find((one) => one.id === "home"); };
  const home = await listed("list"), openTo = (name, { apps } = home) => { const { open, guests } = apps.find((one) => one.name === name); return [open, guests]; };
  assert.deepEqual([home.name, home.people], ["Home", 1]);
  assert.deepEqual([openTo("agent"), openTo("mine"), openTo("topics")], [["members", 0], ["members", 0], ["shared", 1]]);
  for (const [does, is] of [["put-away", "away"], ["bring-back", "members"]]) {
    assert.equal((await about("app", does, "home/mine")).code, 0);
    assert.equal(openTo("mine", await listed("list"))[0], is);
  }
  const now = await listed("rules");
  const app = (name, of = now) => { const { version, from, rules } = of.apps.find((one) => one.name === name); return [version, from, rules]; };
  assert.deepEqual([app("agent"), app("mine"), app("topics")], [[1, "template", "newest"], [1, "forge", "newest"], [1, "forge", "newest"]]);

  // The same from a copy that nothing runs on, where the forge changed the template's page, one app was read otherwise when it was
  // deployed, and another has a rule that only an older reading passed over.
  const copy = join(dir, "apps-copy");
  assert.equal((await about("server", "backup", copy)).code, 0);
  const db = new DatabaseSync(join(copy, "sql/_registry.db"));
  db.exec(`UPDATE "__temper_automatons" SET "surface" = '<p>ours</p>' WHERE "name" = 'agent'`);
  db.exec(`UPDATE "__temper_automatons" SET "bundle_hash" = '${"0".repeat(32)}' WHERE "name" = 'mine'`);
  db.exec(`UPDATE "__temper_automatons" SET "spec_source" = "spec_source" || '\n@temper.nothing_known\npub enum Left { Over }\n', "bundle_hash" = '${"0".repeat(32)}' WHERE "name" = 'topics'`);
  db.close();
  const then = await listed("rules", copy);
  assert.equal(app("agent", then)[1], "changed template");
  assert.equal(app("mine", then)[2], "older");
  assert.equal(app("topics", then)[2], "older");
  assert.ok(then.apps.find((one) => one.name === "topics").refused);
  assert.equal(then.apps.find((one) => one.name === "mine").refused, undefined);

  // Public is what the forge opened, while the owner allows it on the server.
  const open = `${readFileSync(join(root, "templates/chores/chores.blood"), "utf8").replace('name: "chores"', 'name: "board"').replace("@temper.statement(", '@temper.statement("permit anonymous on Chore read [title]")\n@temper.statement(')}`;
  fine(await call(NODE, builder, "POST", "/tenants/home/automatons", open));
  await until("the app that asks for the public", async () => (await forge()).for_public.includes("board"));
  await own(ada, "Forge", "home", "set_public", { rule: "open" });
  assert.equal(openTo("board", await listed("list"))[0], "members");
  await own(ada, "Install", "main", "set_public", { on: true });
  assert.equal(openTo("board", await listed("list"))[0], "public");
  await own(ada, "Install", "main", "set_public", { on: false });
  await own(ada, "Forge", "home", "put_away", { app: "board" });
  assert.equal(openTo("board", await listed("list"))[0], "away");
});

test("a group alone lists what it has and does nothing, and forges are listed with what is in them", async () => {
  for (const group of ["server", "forge", "app", "person", "sign-in", "outbound", "feedback", "machine", "kernel", "forge member", "person owner"]) { const { code, out, err } = await quicksilver(...group.split(" ")); assert.equal(code, 0, `${group}: ${err}`); assert.ok(out); }
  for (const none of [["apps"], ["server", "nothing"], ["forge", "destroy", "home"], ["forge", "member", "destroy"]]) assert.notEqual((await quicksilver(...none)).code, 0, none.join(" "));
  const listed = JSON.parse((await about("forge", "list", "--json")).out), { members, apps, away } = await forge();
  assert.deepEqual(listed, [{ id: "home", name: "Home", people: Object.keys(members).length, apps: apps.length, away: away.length }]);
  assert.equal((await about("forge", "list")).code, 0);
});

test("people says who is in which forge as what, who is a guest or an owner, and who can sign in again", async () => {
  const system = as("temper-gateway", "system");
  const own = async (who, record, id, move, input) => fine(await call(NODE, who, "POST", `${OWN_AT_NODE}/${record}('${id}')/App.${move}`, input));
  const code = "an invite for somebody who stays";
  await own(as("p-ada"), "Forge", "home", "invite", { code, role: "viewer" });
  await own(as("p-dee"), "Forge", "home", "join", { code, name: "Dee" });
  const key = "the-public-half-of-a-passkey";
  for (const n of [1, 2]) await own(system, "WayIn", `dees-${n}`, "link", { who: "p-dee", provider: "passkey", subject: `dees-${n}`, title: "Phone", key, host: "quicksilver.test" });
  await own(system, "WayIn", "dees-old", "link", { who: "p-dee", provider: "passkey", subject: "dees-old", title: "Lost", key, host: "quicksilver.test" });
  await own(system, "WayIn", "dees-old", "end");
  const listed = async () => {
    const { code, out, err } = await about("person", "list", "--json");
    assert.equal(code, 0, err);
    for (const secret of [key, "ada@example.test"]) assert.ok(!out.includes(secret));
    return Object.fromEntries(JSON.parse(out).map(({ id, ...person }) => [id, person]));
  };
  const home = (role) => [{ id: "home", name: "Home", role }];
  const off = { on: false, linked: true }, none = { on: false, linked: false };
  const passkeys = (count, on = true) => ({ on, count, hosts: count ? ["quicksilver.test"] : [] });
  const all = await listed();
  // Ada's login and Bo's are still theirs, and no way in while Tailscale is off. Bo was taken out of the forge.
  assert.deepEqual(all["p-ada"], { name: "Ada", names: ["Ada"], owner: true, forges: home("admin"), guest_of: [], passkeys: passkeys(0), tailscale: off, can_sign_in: false });
  assert.deepEqual(all["p-bo"], { name: null, names: [], owner: false, forges: [], guest_of: [], passkeys: passkeys(0), tailscale: off, can_sign_in: false });
  assert.deepEqual(all["p-dee"], { name: "Dee", names: ["Dee"], owner: false, forges: home("viewer"), guest_of: [], passkeys: passkeys(2), tailscale: none, can_sign_in: true });
  assert.deepEqual(all["p-mia"], { name: "Mia", names: ["Mia"], owner: false, forges: [], guest_of: [{ forge: "home", app: "topics" }], passkeys: passkeys(0), tailscale: none, can_sign_in: false });

  assert.equal((await about("sign-in", "tailscale", "on", "--proxy", "127.0.0.1")).code, 0);
  assert.equal((await about("sign-in", "passkeys", "off")).code, 0);
  const then = await listed();
  assert.deepEqual([then["p-ada"].can_sign_in, then["p-dee"].can_sign_in, then["p-dee"].passkeys], [true, false, passkeys(2, false)]);
  assert.equal((await about("person", "list")).code, 0);
  assert.equal((await about("sign-in", "tailscale", "off")).code, 0);
  assert.equal((await about("sign-in", "passkeys", "on")).code, 0);
});

test("whoever runs the server does with the command what an owner or an admin does on a screen, by the same rules", async () => {
  const does = async (...args) => { const { code, out, err } = await about(...args); assert.equal(code, 0, err); return out; };
  const fails = async (...args) => assert.notEqual((await about(...args)).code, 0, args.join(" "));
  const members = async () => Object.fromEntries(JSON.parse(await does("forge", "member", "list", "home", "--json")).map(({ id, role }) => [id, role]));
  await does("forge", "member", "role", "home", "p-dee", "editor");
  assert.deepEqual(await members(), { "p-ada": "admin", "p-dee": "editor" });
  await fails("forge", "member", "role", "home", "p-ada", "viewer"); // it keeps an admin
  await fails("forge", "member", "remove", "home", "p-ada");
  await fails("forge", "member", "role", "home", "p-dee", "king");
  await does("forge", "member", "remove", "home", "p-dee");
  assert.deepEqual(await members(), { "p-ada": "admin" });
  const code = /#join=home\.(\w+)/.exec(await does("forge", "invite", "home", "--role", "viewer"))[1];
  fine(await call(NODE, as("p-dee"), "POST", `${OWN_AT_NODE}/Forge('home')/App.join`, { code, name: "Dee" }));
  assert.equal((await members())["p-dee"], "viewer");
  await does("forge", "rename", "home", "Our", "house");
  assert.equal((await forge()).title, "Our house");
  await does("forge", "rename", "home", "Home");

  const owners = async () => JSON.parse(await does("person", "list", "--json")).filter((one) => one.owner).map((one) => one.id);
  await fails("person", "owner", "add", "p-nobody");
  await fails("person", "owner", "remove", "p-ada");
  await does("person", "owner", "add", "p-dee");
  assert.deepEqual((await owners()).sort(), ["p-ada", "p-dee"]);
  await does("person", "owner", "remove", "p-dee");
  assert.deepEqual(await owners(), ["p-ada"]);
  await fails("person", "link", "p-nobody");
  const [, id, key] = /#device=(\w+)\.(\w+)/.exec(await does("person", "link", "p-dee"));
  assert.equal(fine(await call(NODE, as("temper-gateway", "system"), "POST", `${OWN_AT_NODE}/DeviceLink('${id}')/App.redeem`, { code: key })).fields.who, "p-dee");
  await does("person", "sign-out", "p-dee");
  assert.equal(fine(await call(NODE, as("temper-gateway", "system"), "GET", `${OWN_AT_NODE}/Person('p-dee')`)).fields.epoch, 1);
  await does("app", "public", "on");
  assert.equal(fine(await call(NODE, as("p-ada"), "GET", `${OWN_AT_NODE}/Install('main')`)).fields.public_apps, true);
  await does("app", "public", "off");
});

test("a private address is listed and taken off by the command, for one forge or all, and the owner reads it in Quicksilver", async () => {
  const listed = async () => JSON.parse((await about("outbound", "list", "--json")).out);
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
  assert.equal(JSON.parse((await about("server", "doctor", "--json")).out).find((one) => one.what === "outbound").state, "fail");
  writeFileSync(file, "");
});

test("logs are of the process that is named, and none that is not there", async () => {
  const { code, out } = await about("server", "logs", "node");
  assert.equal(code, 0);
  assert.ok(out.includes(String(PORT + 1)));
  assert.notEqual((await about("server", "logs", "nobody")).code, 0);
});

test("a copy taken while people write has whole moves in it, and what they write is not refused", async () => {
  const ada = as("p-ada");
  const there = databases(join(data, "sql"));
  const answers = [];
  let writing = true;
  const writers = [1, 2, 3].map(async (w) => { for (let i = 0; writing; i++) answers.push((await call(NODE, ada, "POST", `${OWN_AT_NODE}/Forge('w${w}-${i}')/App.found`, { title: `Forge ${i}`, name: "Ada" })).status); });
  const copies = ["a", "b", "c"].map((name) => join(dir, `copy-${name}`));
  try { for (const to of copies) { const made = await about("server", "backup", to); assert.equal(made.code, 0, made.err); } } finally { writing = false; await Promise.all(writers); }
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
  assert.notEqual((await about("server", "backup", copies[0])).code, 0, "a copy was written over another");
  assert.notEqual((await about("server", "backup", join(data, "inside"))).code, 0, "a copy was put into the data itself");
});

test("a second start on the same ports leaves the first alone", async () => {
  // Whether each of them answers in time is not asked: the node may still be busy with the forges that were just made.
  const first = async () => { const { running, processes } = JSON.parse((await about("server", "status", "--json")).out); return { running, pids: processes.map(({ pid }) => pid) }; };
  const before = await first();
  const second = await quicksilver("serve", "--data", join(dir, "second"), "--port", String(PORT));
  assert.notEqual(second.code, 0);
  assert.deepEqual(await first(), before);
  assert.ok(before.running);
  for (const pid of before.pids) process.kill(pid, 0);
});

test("a second start on the same records is refused on any port, and also when the first was killed", async () => {
  const again = () => quicksilver("serve", "--data", data, "--port", String(PORT + 10));
  assert.notEqual((await again()).code, 0);
  assert.equal(JSON.parse((await about("server", "status", "--json")).out).processes.find((one) => one.name === "node").port, PORT + 1, "the first is still the one that is found");

  const { processes } = JSON.parse(readFileSync(join(data, "running.json"), "utf8"));
  await new Promise((done) => { started.once("exit", done); started.kill("SIGKILL"); });
  assert.notEqual((await again()).code, 0);
  assert.equal(JSON.parse((await about("server", "doctor", "--json")).out).find((one) => one.what === "quicksilver").state, "fail");
  for (const pid of Object.values(processes)) try { process.kill(pid); } catch { /* it ended with the others */ }
  await until("the end of what was left", async () => Object.values(processes).every((pid) => { try { process.kill(pid, 0); return false; } catch { return true; } }));
  await start();
});

test("a rehearsal says what the node refuses, and changes nothing in the install", async () => {
  // The forge has its copy from a template that had a record more than this checkout's has, and it is in use.
  fine(await call(NODE, as("p-ada"), "POST", `${OWN_AT_NODE}/Forge('home')/App.install`, { template: "chores", wide: false }));
  await until("the install", async () => (await forge()).apps.includes("chores"));
  const steward = as("quicksilver-steward", "steward", "admin");
  const chores = atNode("home", "chores");
  const earlier = join(dir, "templates/chores");
  mkdirSync(dirname(earlier));
  cpSync(join(root, "templates/chores"), earlier, { recursive: true });
  writeFileSync(join(earlier, "chores.blood"), grown(readFileSync(join(earlier, "chores.blood"), "utf8")));
  const template = readTemplates(dirname(earlier)).get("chores");
  const now = fine(await call(NODE, steward, "GET", `${chores}/versions`));
  fine(await call(NODE, steward, "POST", `${chores}/evolve`, { base_version: now.current_version, source: template.source }));
  fine(await call(NODE, steward, "POST", `${chores}/Extra('one')/App.make`, { note: "kept" }));
  fine(await call(NODE, steward, "POST", `${OWN_AT_NODE}/Forge('home')/App.renewed`, { app: "chores", made: template.made, left: [], slot: "", page: "" }));
  // Its Agent app is from a template that read otherwise, and nothing stands in the way of that one.
  const agent = atNode("home", "agent"), reworded = join(dir, "templates/agent");
  cpSync(join(root, "templates/agent"), reworded, { recursive: true });
  writeFileSync(join(reworded, "agent.blood"), `${readFileSync(join(reworded, "agent.blood"), "utf8")}\n// As it was.\n`);
  const older = readTemplates(dirname(reworded)).get("agent");
  fine(await call(NODE, steward, "POST", `${agent}/evolve`, { base_version: fine(await call(NODE, steward, "GET", `${agent}/versions`)).current_version, source: older.source }));
  fine(await call(NODE, steward, "POST", `${OWN_AT_NODE}/Forge('home')/App.renewed`, { app: "agent", made: older.made, left: [], slot: "", page: "" }));
  await stop();
  assert.notEqual((await about("server", "status")).code, 0);
  const files = () => databases(join(data, "sql")).map((name) => [name, readFileSync(join(data, "sql", name)).toString("base64").length, lstatSync(join(data, "sql", name)).mtimeMs]);
  const were = files();

  const { code, out } = await quicksilver("server", "rehearse", "--json", "--data", data, "--port", String(PORT));
  const said = JSON.parse(out);
  assert.equal(code, 1);
  assert.ok(said.trouble.some((line) => line.includes("chores")), said.trouble.join("\n"));
  assert.deepEqual(said.moved.map((one) => one.app), ["home/agent"], "and it says which apps got another version");
  assert.deepEqual(files(), were);
});

test("a start goes on with an app that is refused its next version, and says so until it takes one", async () => {
  await start(); // on what the rehearsal was refused
  let said;
  await until("the refusal", async () => (said = JSON.parse((await about("server", "status", "--json")).out)).behind.length > 0);
  assert.deepEqual(said.behind.map((one) => one.app), ["home/chores"]);
  assert.ok(said.behind[0].why);
  const doctor = JSON.parse((await about("server", "doctor", "--json")).out);
  assert.ok(doctor.some((one) => one.state === "fail" && one.lines?.some((line) => line.includes("home/chores"))));
  const install = async (who) => fine(await call(NODE, as(who), "GET", `${OWN_AT_NODE}/Install('main')`)).fields;
  assert.deepEqual(Object.keys((await install("p-ada")).behind), ["home/chores"], "its owner sees it");
  assert.equal((await install("p-cat")).behind, undefined, "and nobody else");

  // Somebody gives it another version by hand, and it is that forge's own from then on.
  const steward = as("quicksilver-steward", "steward", "admin"), at = atNode("home", "chores");
  const { versions, current_version } = fine(await call(NODE, steward, "GET", `${at}/versions`));
  fine(await call(NODE, steward, "POST", `${at}/evolve`, { base_version: current_version, source: versions.at(-1).source.replace("@temper.statement(", '@temper.statement("permit role(admin) on automaton delete")\n@temper.statement(') }));
  await until("the end of it", async () => JSON.parse((await about("server", "status", "--json")).out).behind.length === 0);
});

test("a start that Quicksilver's own automaton ends says why afterwards, and the records are as they were", async () => {
  const system = as("quicksilver-setup", "system");
  const own = fine(await call(NODE, system, "GET", `${OWN_AT_NODE}/versions`));
  fine(await call(NODE, system, "POST", `${OWN_AT_NODE}/evolve`, { base_version: own.current_version, source: grown(own.versions.at(-1).source, "system") }));
  await stop();
  await assert.rejects(start());
  const said = JSON.parse((await about("server", "status", "--json")).out);
  assert.equal(said.running, false);
  assert.ok(said.stopped.why.includes("Extra"), said.stopped.why);
  const doctor = JSON.parse((await about("server", "doctor", "--json")).out);
  assert.ok(doctor.some((one) => one.state === "fail" && one.say.includes(said.stopped.why)));
});

test("Quicksilver runs from a copy, with the same owner", async () => {
  data = join(dir, "copy-c");
  await start(data);
  assert.equal(JSON.parse((await about("server", "status", "--json")).out).owners[0].id, "p-ada");
});

test("the service is this checkout's, and what somebody else put there is left alone", async () => {
  const home = join(dir, "home");
  mkdirSync(home);
  const service = (...args) => new Promise((done) => execFile(process.execPath, [join(root, "bin/quicksilver"), "server", "service", ...args], { env: { ...env, HOME: home }, encoding: "utf8" }, (error, out) => done({ code: error ? error.code : 0, out })));
  assert.equal((await service()).code, 0);
  assert.equal(realpathSync(join(home, ".local/bin/quicksilver")), realpathSync(join(root, "bin/quicksilver")));
  const unit = join(home, ".config/systemd/user/quicksilver.service");
  assert.ok(readFileSync(unit, "utf8").includes(`ExecStart=${root}/bin/quicksilver serve`));
  assert.equal((await service()).code, 0, "a second time is no trouble");
  writeFileSync(unit, "[Unit]\n");
  assert.notEqual((await service()).code, 0);
  assert.equal(readFileSync(unit, "utf8"), "[Unit]\n");
});

/** A source with one more record type in it. */
const grown = (source, role = "admin") => `${source.replace("@temper.statement(", `@temper.statement("permit role(${role}) on Extra moves [make]")\n@temper.statement(`)}
pub enum ExtraStatus { Kept }

@derive(temper.Entity)
pub struct Extra { pub status: ExtraStatus, pub note: String }

@derive(temper.Transitions)
impl Extra {
    @temper.action
    pub fn make(note: String) -> Extra { Extra { status: ExtraStatus.Kept, note: note } }
}
`;

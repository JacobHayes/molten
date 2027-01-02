// What the system automaton lets happen and what it refuses, asked of a real node.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { startStack } from "../scripts/dev.mjs";
import { atNode, atPages, OWN_AT_NODE, SYSTEM } from "./address.mjs";

let stack, dir, setupCode;
const code = () => randomBytes(12).toString("hex");

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-test-"));
  stack = await startStack({ dataDir: dir, port: Number(process.env.QUICKSILVER_TEST_PORT ?? 18034), harness: "none", templates: dir, steward: false, tender: false });
  setupCode = new URL(stack.ownerLink).hash.split("=")[1];
});

after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

const person = (subject) => stack.token({ subject });
const system = () => stack.token({ subject: "temper-gateway", roles: ["system"] });
const runner = () => stack.token({ subject: "quicksilver-runner", roles: ["runner"] });
const steward = () => stack.token({ subject: "quicksilver-steward", roles: ["steward"] });

async function ask(token, method, path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (method === "POST") headers["Idempotency-Key"] = code();
  const answer = await fetch(`${stack.url.node}${OWN_AT_NODE}/${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { ...(await answer.json()), http: answer.status };
}
const move = (token, record, id, name, input = {}) => ask(token, "POST", `${record}('${id}')/App.${name}`, input);
const read = (token, record, id) => ask(token, "GET", `${record}('${id}')`);

/** The move was refused, and the record is as it was. */
async function refused(answer, reader, record, id) {
  const was = await read(reader, record, id);
  assert.notEqual((await answer).http, 200);
  assert.deepEqual((await read(reader, record, id)).fields, was.fields);
}

let ada, bob, cat;

test("the setup code makes one person the owner, once", async () => {
  ada = person("p-ada");
  bob = person("p-bob");
  cat = person("p-cat");
  assert.notEqual((await move(ada, "Forge", "early", "found", { title: "Early", name: "Ada" })).http, 200, "nobody founds a forge before the install has an owner");
  assert.notEqual((await move(bob, "Install", "main", "claim", { setup_code: "not the code at all" })).http, 200);
  assert.equal((await read(bob, "Install", "main")).fields.setup_code, undefined, "the code is not for people to read");

  assert.equal((await move(ada, "Install", "main", "claim", { setup_code: setupCode })).http, 200);
  assert.notEqual((await move(bob, "Install", "main", "claim", { setup_code: setupCode })).http, 200);
  assert.deepEqual((await read(system(), "Install", "main")).fields.owners, ["p-ada"]);

  assert.equal((await move(ada, "Forge", "home", "found", { title: "Home", name: "Ada" })).http, 200);
  assert.notEqual((await move(bob, "Forge", "bobs", "found", { title: "Bob's", name: "Bob" })).http, 200, "only an owner founds forges");
  // A forge's id is the name of its tenant at the node, and this one is Quicksilver's own.
  assert.notEqual((await move(ada, "Forge", "system", "found", { title: "All of it", name: "Ada" })).http, 200);
});

test("with places, somebody makes one forge of their own, and it is theirs alone", async () => {
  const signUp = (token, forge, way = "way-dee") => move(token, "Install", "main", "sign_up", { forge, title: "Own", name: "Dee", way });
  const linked = async (who) => assert.equal((await move(system(), "WayIn", `way-${who}`, "link", { who: `p-${who}`, provider: "passkey", subject: who, title: "Phone", key: "04", host: "quicksilver.test" })).http, 200);
  await linked("dee");
  await linked("eve");
  const dee = person("p-dee");
  const install = async () => (await read(system(), "Install", "main")).fields;
  await refused(signUp(dee, "dees"), system(), "Install", "main");
  await refused(move(dee, "Install", "main", "set_places", { places: 5 }), system(), "Install", "main");
  await refused(move(stack.token({ subject: "p-ada", agent: "a1", agentKind: "helper" }), "Install", "main", "set_places", { places: 5 }), system(), "Install", "main");
  assert.equal((await move(ada, "Install", "main", "set_places", { places: 4 })).http, 200);
  assert.notEqual((await move(ada, "Forge", "dees", "found", { title: "Own", name: "Dee", who: "p-dee" })).http, 200, "only signing up makes it");
  await refused(signUp(dee, "system"), system(), "Install", "main");

  assert.equal((await signUp(dee, "dees")).http, 200);
  let made;
  for (let i = 0; i < 100 && made?.http !== 200; i++) { made = await read(dee, "Forge", "dees"); await new Promise((r) => setTimeout(r, 20)); }
  assert.deepEqual(made.fields.members, { "p-dee": "admin" });
  assert.notEqual((await read(dee, "Forge", "home")).http, 200, "she sees no other forge");
  assert.notEqual((await read(bob, "Forge", "dees")).http, 200);
  await refused(signUp(dee, "dees2"), system(), "Install", "main");
  assert.equal((await install()).places, 3);

  // An id that is taken makes no forge and changes none.
  assert.equal((await signUp(person("p-eve"), "home", "way-eve")).http, 200);
  // Somebody with no way in of their own gets no forge, whosever they name.
  await signUp(person("p-gil"), "gils", "way-dee");
  await signUp(person("p-hal"), "hals", "way-hal");
  assert.notEqual((await move(person("p-gil"), "WayIn", "way-dee", "vouch", { who: "p-dee", forge: "gils", title: "Own", name: "Gil" })).http, 200);
  await new Promise((r) => setTimeout(r, 300));
  for (const forge of ["gils", "hals"]) assert.equal((await read(system(), "Forge", forge)).http, 404);
  assert.deepEqual((await read(ada, "Forge", "home")).fields.members, { "p-ada": "admin" });
  await refused(signUp(person("p-fay"), "fays", "way-fay"), system(), "Install", "main");
});

test("a place that is given back is there for the next, and where the owner closed signing up it stays closed", async () => {
  const install = async () => (await read(system(), "Install", "main")).fields;
  const back = (who) => move(steward(), "Install", "main", "give_back", { who });
  await refused(move(ada, "Install", "main", "give_back", { who: "p-dee" }), system(), "Install", "main");
  const { places, founders } = await install();
  assert.equal((await back("p-dee")).http, 200);
  assert.deepEqual([(await install()).places, (await install()).founders.includes("p-dee")], [places + 1, false]);
  await refused(back("p-dee"), system(), "Install", "main");
  assert.equal((await move(ada, "Install", "main", "set_places", { places: 0 })).http, 200);
  const other = founders.find((who) => who !== "p-dee");
  assert.equal((await back(other)).http, 200);
  assert.equal((await install()).places, 0);
});

test("whoever runs the server asks for a forge or a person to be deleted and agrees to it, and only the steward does it", async () => {
  const ask = (token, id, input) => move(token, "Removal", id, "ask", { forge: "", person: null, with_forges: false, ...input });
  for (const token of [bob, steward(), stack.token({ subject: "p-bob", tenant: "home", agent: "a1", agentKind: "helper" })]) assert.notEqual((await ask(token, "r1", { forge: "home" })).http, 200);
  for (const input of [{}, { forge: "home", person: "p-bob" }, { forge: "system" }]) assert.notEqual((await ask(system(), "r1", input)).http, 200);
  assert.equal((await ask(system(), "r1", { forge: "home" })).http, 200);
  await refused(move(system(), "Removal", "r1", "agree"), system(), "Removal", "r1"); // nobody said yet what goes
  assert.equal((await move(steward(), "Removal", "r1", "counted", { title: "Home", counts: {}, forges: { home: "Home" } })).http, 200);
  for (const token of [bob, steward()]) await refused(move(token, "Removal", "r1", "agree"), system(), "Removal", "r1");
  for (const token of [ada, system()]) {
    await refused(move(token, "Forge", "home", "close"), ada, "Forge", "home");
    await refused(move(token, "Forge", "home", "forget", { who: "p-ada", connections: [] }), ada, "Forge", "home");
    assert.notEqual((await move(token, "Person", "p-cat", "bury", { epoch: 5 })).http, 200);
    assert.equal((await erase(token, { Forge: ["home"] })).http, 403);
  }
  await refused(move(steward(), "Forge", "home", "forget", { who: "p-ada", connections: [] }), ada, "Forge", "home"); // it keeps an admin
});

test("an owner deletes any forge or person, an admin their own forge, and an agent no more than its person in the forge it is of", async () => {
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "admin" });
  const rae = person("p-rae"), of = (subject, tenant) => stack.token({ subject, tenant, agent: "outside", agentKind: "builder" });
  assert.equal((await move(rae, "Forge", "home", "join", { code: invite, name: "Rae" })).http, 200);
  assert.equal((await move(ada, "Forge", "hers", "found", { title: "Ada's own", name: "Ada" })).http, 200);
  const asks = async (token, input) => {
    const id = code();
    const { http } = await move(token, "Removal", id, "ask", { forge: "", person: null, with_forges: false, ...input });
    if (http === 200) assert.equal((await move(steward(), "Removal", id, "counted", { title: "It", counts: { apps: 1 }, forges: {} })).http, 200);
    return http === 200 && id;
  };
  for (const input of [{ forge: "home" }, { forge: "hers" }, { person: "p-rae" }]) {
    const id = await asks(ada, input);
    assert.equal((await read(ada, "Removal", id)).fields.counts.apps, 1);
    await refused(move(bob, "Removal", id, "agree"), system(), "Removal", id);
    assert.notEqual((await read(bob, "Removal", id)).http, 200);
    if (input.forge !== "home") await refused(move(rae, "Removal", id, "agree"), system(), "Removal", id);
    assert.equal((await move(ada, "Removal", id, "agree")).http, 200);
  }
  for (const token of [rae, of("p-rae", "home")]) {
    for (const input of [{ forge: "hers" }, { forge: "nowhere" }, { person: "p-ada" }, { person: "p-rae" }]) assert.equal(await asks(token, input), false, JSON.stringify(input));
    const id = await asks(token, { forge: "home" });
    assert.equal((await read(token, "Removal", id)).fields.counts.apps, 1);
    assert.equal((await move(token, "Removal", id, "agree")).http, 200);
  }
  // An owner's agent is of one forge, as every agent is.
  for (const input of [{ forge: "hers" }, { person: "p-rae" }]) assert.equal(await asks(of("p-ada", "home"), input), false);
  // Who asked and is no admin there any more hears how it ends, and of nothing that is in the forge.
  const last = await asks(rae, { forge: "home" });
  assert.equal((await move(of("p-ada", "home"), "Forge", "home", "set_role", { who: "p-rae", role: "viewer" })).http, 200);
  const { fields } = await read(rae, "Removal", last);
  assert.deepEqual([fields.status, fields.counts, fields.title], ["Counted", undefined, undefined]);
  await refused(move(rae, "Removal", last, "agree"), system(), "Removal", last);
  for (const token of [of("p-rae", "home"), of("p-ada", "hers")]) await refused(move(token, "Forge", "home", "remove", { who: "p-rae" }), ada, "Forge", "home");
  assert.equal((await move(of("p-ada", "home"), "Forge", "home", "remove", { who: "p-rae" })).http, 200);
});

test("an owner reads which forges and people there are and how they sign in, and nobody else does", async () => {
  assert.equal((await move(system(), "WayIn", "bobs", "link", { who: "p-bob", provider: "passkey", subject: "bobs-secret", title: "Bob's phone", key: "04", host: "quicksilver.test" })).http, 200);
  assert.equal((await move(bob, "Person", "p-bob", "call_me", { name: "Bob" })).http, 200);
  assert.equal((await read(ada, "Person", "p-bob")).fields.name, "Bob");
  const way = await read(ada, "WayIn", "bobs");
  assert.deepEqual([way.fields.who, way.fields.host], ["p-bob", "quicksilver.test"]);
  assert.ok(!JSON.stringify(way).includes("bobs-secret") && !JSON.stringify(way).includes("phone"));
  for (const token of [cat, stack.token({ subject: "p-ada", tenant: "home", agent: "outside", agentKind: "builder" })]) for (const [record, id] of [["Person", "p-bob"], ["WayIn", "bobs"]]) assert.notEqual((await read(token, record, id)).http, 200);
  assert.equal((await move(system(), "WayIn", "bobs", "end")).http, 200);
});

const erase = (token, records) => ask(token, "POST", "erase", { records });

test("an invite lets one person in, with its role, and only an admin makes one", async () => {
  assert.equal((await read(bob, "Forge", "home")).http, 403, "a forge is closed to those outside it");
  const invite = code();
  assert.equal((await move(ada, "Forge", "home", "invite", { code: invite, role: "viewer" })).http, 200);

  const joined = await move(bob, "Forge", "home", "join", { code: invite, name: "Bob" });
  assert.equal(joined.http, 200);
  assert.equal(joined.fields.members["p-bob"], "viewer");
  assert.equal(joined.fields.names["p-bob"], "Bob");
  assert.equal(joined.fields.invites, undefined, "a viewer does not see the open invites");

  await refused(move(cat, "Forge", "home", "join", { code: invite, name: "Cat" }), ada, "Forge", "home");
  await refused(move(bob, "Forge", "home", "invite", { code: code(), role: "admin" }), ada, "Forge", "home");
  await refused(move(cat, "Forge", "home", "join", { code: "a code nobody made", name: "Cat" }), ada, "Forge", "home");

  // A member may follow the forge over the gateway's socket. Whatever comes down it, an invite's code does not.
  const heard = [];
  const socket = new WebSocket(`${stack.url.gateway.replace("http", "ws")}${atPages("", SYSTEM)}/ws/Forge/home?token=${bob}`);
  socket.onmessage = ({ data }) => heard.push(String(data));
  for (let i = 0; i < 100 && !heard.some((said) => said.includes("SNAPSHOT")); i++) await new Promise((r) => setTimeout(r, 20));
  const second = code();
  await move(ada, "Forge", "home", "invite", { code: second, role: "editor" });
  await new Promise((r) => setTimeout(r, 300));
  socket.close();
  assert.ok(heard.some((said) => said.includes("p-bob")), "a member is shown the forge");
  assert.ok(!heard.some((said) => said.includes(second) || said.includes(invite)), "but no invite's code");
  assert.equal((await move(ada, "Forge", "home", "revoke", { code: second })).http, 200);
  await refused(move(cat, "Forge", "home", "join", { code: second, name: "Cat" }), ada, "Forge", "home");
});

test("a person with many pages open, some of them opened again, sees a change on each at once, and so does somebody else", async () => {
  const address = `${stack.url.gateway.replace("http", "ws")}${atPages("", SYSTEM)}/ws`;
  // A page has one of these for each app that it shows. `places` are what it was told of where the type's changes stand.
  const open = (token) => new Promise((ready, failed) => {
    const socket = new WebSocket(`${address}?token=${token}`);
    const page = { socket, places: 0, told: null };
    socket.onopen = () => { for (const set of ["Install", "Chat", "Forge"]) socket.send(JSON.stringify({ type: "SUBSCRIBE", set })); };
    socket.onmessage = ({ data }) => {
      const said = JSON.parse(data);
      if (said.type !== "CHANGES" || said.set !== "Forge") return;
      if (!page.places++) ready(page);
      if (JSON.stringify(said.rows).includes("Many pages")) page.told ??= performance.now();
    };
    socket.onerror = failed;
  });
  const all = (count, token) => Promise.all(Array.from({ length: count }, () => open(token)));
  const left = await all(120, ada);
  for (const { socket } of left) socket.close();
  const pages = [...await all(200, ada), ...await all(3, bob)];
  await new Promise((r) => setTimeout(r, 1500));
  const start = performance.now();
  assert.equal((await move(ada, "Forge", "home", "retitle", { title: "Many pages" })).http, 200);
  for (let i = 0; i < 600 && pages.some((page) => !page.told); i++) await new Promise((r) => setTimeout(r, 20));
  const late = pages.map((page) => page.told - start);
  for (const { socket } of pages) socket.close();
  assert.ok(Math.min(...late) > 0 && Math.max(...late) < 600, `the last page heard of it after ${Math.round(Math.max(...late))} ms`);
  await move(ada, "Forge", "home", "retitle", { title: "Home" });
});

test("a forge keeps an admin, and whoever is removed is out", async () => {
  await refused(move(ada, "Forge", "home", "set_role", { who: "p-ada", role: "viewer" }), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "leave"), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "remove", { who: "p-ada" }), ada, "Forge", "home");
  await refused(move(bob, "Forge", "home", "set_role", { who: "p-bob", role: "admin" }), ada, "Forge", "home");

  assert.equal((await move(ada, "Forge", "home", "set_role", { who: "p-bob", role: "participant" })).fields.members["p-bob"], "participant");
  assert.equal((await move(bob, "Forge", "home", "rename", { name: "Robert" })).fields.names["p-bob"], "Robert");

  const gone = await move(ada, "Forge", "home", "remove", { who: "p-bob" });
  assert.deepEqual(gone.fields.members, { "p-ada": "admin" });
  assert.deepEqual(gone.fields.names, { "p-ada": "Ada" });
  assert.deepEqual(Object.keys((await read(bob, "Forge", "home")).fields).filter((f) => !["created", "updated"].includes(f)), ["status"], "whoever is out sees that the forge is there and nothing in it");
  assert.equal((await read(cat, "Forge", "home")).http, 403, "and whoever was never in it sees nothing");
});

test("a forge has the apps that the steward finds in its tenant, and an admin puts one away and brings it back", async () => {
  assert.equal((await move(ada, "Forge", "second", "found", { title: "Second", name: "Ada" })).http, 200);
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "editor" });
  assert.equal((await move(bob, "Forge", "home", "join", { code: invite, name: "Bob" })).http, 200);
  for (const who of [ada, bob, runner()]) await refused(move(who, "Forge", "home", "arrived", { app: "ledger" }), ada, "Forge", "home");
  for (const app of ["ledger", "notes"]) assert.equal((await move(steward(), "Forge", "home", "arrived", { app })).http, 200);
  assert.deepEqual((await read(ada, "Forge", "home")).fields.apps.sort(), ["ledger", "notes"]);
  assert.deepEqual((await read(ada, "Forge", "second")).fields.apps, [], "and another forge has them not");

  await move(ada, "Forge", "home", "trust", { app: "notes", wide: true });
  await refused(move(bob, "Forge", "home", "put_away", { app: "notes" }), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "put_away", { app: "nothing" }), ada, "Forge", "home");
  const put = (await move(ada, "Forge", "home", "put_away", { app: "notes" })).fields;
  assert.deepEqual([put.apps, put.away, put.wide], [["ledger"], ["notes"], []], "an app that is put away acts nowhere");
  await refused(move(steward(), "Forge", "home", "arrived", { app: "notes" }), ada, "Forge", "home");
  await refused(move(bob, "Forge", "home", "bring_back", { app: "notes" }), ada, "Forge", "home");
  const back = (await move(ada, "Forge", "home", "bring_back", { app: "notes" })).fields;
  assert.deepEqual([back.apps.sort(), back.away, back.wide], [["ledger", "notes"], [], []]);

  assert.equal((await read(runner(), "Forge", "home")).fields.invites, undefined, "the runner reads no invites");
  assert.notEqual((await move(runner(), "Forge", "home", "invite", { code: code(), role: "admin" })).http, 200);
});

test("an app that was deleted at the node leaves its forge with all that was said of it, whether it was in use or put away", async () => {
  for (const app of ["doomed", "stowed"]) {
    await move(steward(), "Forge", "home", "arrived", { app });
    await move(ada, "Forge", "home", "trust", { app, wide: true });
    await move(ada, "Forge", "home", "entitle", { app, title: "Doomed" });
  }
  await move(ada, "Forge", "home", "put_away", { app: "stowed" });
  for (const app of ["doomed", "stowed"]) {
    for (const who of [ada, runner()]) await refused(move(who, "Forge", "home", "gone", { app }), ada, "Forge", "home");
    const now = (await move(steward(), "Forge", "home", "gone", { app })).http;
    assert.equal(now, 200);
    const { apps, away, wide, titles } = (await read(ada, "Forge", "home")).fields;
    assert.ok(![...apps, ...away, ...wide, ...Object.keys(titles)].includes(app));
  }
  await refused(move(steward(), "Forge", "home", "gone", { app: "doomed" }), ada, "Forge", "home");
});

test("a key for an agent is its maker's to read and to take back, and the gateway reads whose it is", async () => {
  assert.equal((await move(bob, "AgentKey", "k1", "make", { name: "Bob's laptop", forge: "home" })).http, 200);
  assert.equal((await read(system(), "AgentKey", "k1")).fields.who, "p-bob");
  assert.equal((await read(ada, "AgentKey", "k1")).http, 403);
  assert.equal((await ask(ada, "GET", "AgentKey")).rows.length, 0);
  await refused(move(ada, "AgentKey", "k1", "revoke"), bob, "AgentKey", "k1");
  assert.equal((await move(bob, "AgentKey", "k1", "revoke")).http, 200);
  assert.equal((await read(system(), "AgentKey", "k1")).fields.who, null, "a key that was taken back is nobody's");
  assert.notEqual((await move(bob, "AgentKey", "k1", "revoke")).http, 200);
});

test("a key for a whole forge counts only while an admin's approval of it stands", async () => {
  const kim = person("p-kim");
  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "editor" });
  assert.equal((await move(kim, "Forge", "home", "join", { code: invite, name: "Kim" })).http, 200);
  const key = async (id) => (await read(system(), "AgentKey", id)).fields;
  const until = async (what, look) => { for (let i = 0; i < 100; i++) { if (await look()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`${what} did not happen`); };

  const made = await move(kim, "AgentKey", "w1", "make_wide", { name: "Kim's builder", forge: "home" });
  assert.equal(made.fields.wide, true);
  assert.equal(made.fields.approved_by, null, "nobody has approved a key that was only just made");
  await refused(move(ada, "Forge", "home", "approve_key", { key: "w1" }), ada, "Forge", "home");
  await refused(move(cat, "Forge", "home", "want_key", { key: "w1", name: "Cat's" }), ada, "Forge", "home");
  assert.equal((await move(kim, "Forge", "home", "want_key", { key: "w1", name: "Kim's builder" })).fields.keys.w1.who, "p-kim");
  await refused(move(kim, "Forge", "home", "approve_key", { key: "w1" }), ada, "Forge", "home");
  assert.notEqual((await move(kim, "AgentKey", "w1", "approve", { who: "p-kim", by: "p-kim" })).http, 200, "nobody approves a key but its forge");
  assert.equal((await key("w1")).approved_by, null);

  assert.equal((await move(ada, "Forge", "home", "approve_key", { key: "w1" })).fields.keys.w1.approved_by, "p-ada");
  await until("the key hearing of its approval", async () => (await key("w1")).approved_by === "p-ada");
  assert.equal((await key("w1")).who, "p-kim");

  // An admin takes the approval back, and the key is nobody's.
  assert.equal((await move(ada, "Forge", "home", "end_key", { key: "w1" })).fields.keys.w1, undefined);
  await until("the key ending", async () => (await key("w1")).who === null);
  assert.equal((await key("w1")).approved_by, null);

  // Its own person gives a key up, and nobody else who is no admin does.
  await move(ada, "AgentKey", "w2", "make_wide", { name: "Ada's builder", forge: "home" });
  await move(ada, "Forge", "home", "want_key", { key: "w2", name: "Ada's builder" });
  await move(ada, "Forge", "home", "approve_key", { key: "w2" });
  await until("the key hearing of its approval", async () => (await key("w2")).approved_by === "p-ada");
  await refused(move(kim, "Forge", "home", "end_key", { key: "w2" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "end_key", { key: "w2" })).http, 200);
  await until("the key ending", async () => (await key("w2")).who === null);

  // An approval reaches only a key of whoever asked for it in the forge, and only a key of that forge.
  await move(kim, "AgentKey", "w3", "make_wide", { name: "Kim's other", forge: "home" });
  await move(ada, "Forge", "home", "want_key", { key: "w3", name: "Not mine" });
  await move(ada, "Forge", "home", "approve_key", { key: "w3" });
  await move(kim, "AgentKey", "w4", "make_wide", { name: "For elsewhere", forge: "second" });
  await move(kim, "Forge", "home", "want_key", { key: "w4", name: "For elsewhere" });
  await move(ada, "Forge", "home", "approve_key", { key: "w4" });
  await move(kim, "AgentKey", "n1", "make", { name: "For some apps", forge: "home" });
  await move(kim, "Forge", "home", "want_key", { key: "n1", name: "For some apps" });
  await move(ada, "Forge", "home", "approve_key", { key: "n1" });
  await new Promise((r) => setTimeout(r, 400));
  for (const id of ["w3", "w4", "n1"]) assert.equal((await key(id)).approved_by, null, `${id} is approved by nobody`);
  for (const id of ["w3", "w4", "n1"]) await move(ada, "Forge", "home", "end_key", { key: id });
});

test("a program that was let in trades each turn once, and a turn that comes again ends its key", async () => {
  const door = () => stack.token({ subject: "quicksilver-door", roles: ["door"] });
  const trade = (id, turn, who = door()) => move(who, "AgentKey", id, "trade", { turn });
  await move(bob, "AgentKey", "t1", "make", { name: "Desk", forge: "home", client: "agent.example" });
  await refused(trade("t1", 0, bob), bob, "AgentKey", "t1");
  await refused(trade("t1", 1), bob, "AgentKey", "t1");
  assert.equal((await trade("t1", 0)).fields.turn, 1);
  assert.equal((await trade("t1", 1)).fields.turn, 2);
  // It lost the answer, and asks again at once.
  const again = await trade("t1", 1);
  assert.deepEqual([again.fields.status, again.fields.turn], ["Live", 2]);
  // The first turn is the code's, which is for one use however soon it comes again.
  assert.equal((await trade("t1", 0)).fields.status, "Revoked");
  assert.equal((await read(system(), "AgentKey", "t1")).fields.who, null, "and the key is nobody's");
  assert.notEqual((await trade("t1", 2)).http, 200);

  // A key that its person was shown is no program's to trade.
  await move(bob, "AgentKey", "t2", "make", { name: "Laptop", forge: "home" });
  await refused(trade("t2", 0), bob, "AgentKey", "t2");

  // One for the whole forge goes from the forge's list as well, and nobody takes one from there by this way.
  await move(ada, "AgentKey", "t3", "make_wide", { name: "Builder", forge: "home", client: "agent.example" });
  await move(ada, "Forge", "home", "want_key", { key: "t3", name: "Builder" });
  await refused(move(ada, "Forge", "home", "key_ended", { key: "t3" }), ada, "Forge", "home");
  await trade("t3", 0);
  await trade("t3", 1);
  await trade("t3", 0);
  for (let i = 0; i < 100 && (await read(ada, "Forge", "home")).fields.keys.t3; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await read(ada, "Forge", "home")).fields.keys.t3, undefined);
});

test("an agent with a key for a whole forge reads what the forge is called and has, and does nothing else of Quicksilver's own", async () => {
  // As the node sees an agent that came with such a key: its person, and that it is an agent that builds.
  const agentOf = (subject) => stack.token({ subject, tenant: "home", agent: "outside", agentKind: "builder" });
  const seen = (await read(agentOf("p-kim"), "Forge", "home")).fields;
  assert.ok(seen.apps.includes("ledger"));
  assert.equal(seen.members, undefined, "and not its people");
  assert.equal((await read(agentOf("p-cat"), "Forge", "home")).http, 403, "the agent of somebody outside the forge reads nothing");
  assert.notEqual((await move(agentOf("p-ada"), "Forge", "agents", "found", { title: "Agent's", name: "Ada" })).http, 200, "the owner's agent founds no forge");
  await refused(move(agentOf("p-ada"), "Forge", "home", "arrived", { app: "errands" }), ada, "Forge", "home");
  await refused(move(agentOf("p-ada"), "Forge", "home", "invite", { code: code(), role: "admin" }), ada, "Forge", "home");
  await refused(move(agentOf("p-ada"), "Forge", "home", "put_away", { app: "ledger" }), ada, "Forge", "home");
  await refused(move(agentOf("p-ada"), "Forge", "home", "approve_key", { key: "w1" }), ada, "Forge", "home");
  assert.notEqual((await move(agentOf("p-ada"), "AgentKey", "a1", "make_wide", { name: "More", forge: "home" })).http, 200, "and makes no key");
  assert.notEqual((await move(agentOf("p-ada"), "Connection", "c-agent", "add_on_machine", { forge: "home", title: "Box", settings: "{}" })).http, 200);
});

test("an agent of one forge learns nothing of the others that its person is in", async () => {
  assert.equal((await move(ada, "Forge", "other", "found", { title: "The other one", name: "Ada" })).http, 200);
  const agentIn = (tenant) => stack.token({ subject: "p-ada", tenant, agent: "outside", agentKind: "builder" });
  for (const [here, there] of [["home", "other"], ["other", "home"]]) {
    const agent = agentIn(here);
    assert.ok((await read(agent, "Forge", here)).fields.title);
    const strayed = await read(agent, "Forge", there);
    assert.notEqual(strayed.http, 200);
    assert.ok(!JSON.stringify(strayed).includes((await read(ada, "Forge", there)).fields.title));
    assert.deepEqual((await ask(agent, "GET", "Forge")).rows.map((row) => row.id), [here]);
  }
  // What has no forge is Quicksilver's own programs, so nobody makes a key for that.
  for (const forge of ["system", ""]) for (const make of ["make", "make_wide"]) assert.notEqual((await move(ada, "AgentKey", code(), make, { name: "Everywhere", forge })).http, 200);
});

test("a move that an agent was refused waits for one answer, from whom it was put to or an admin", async () => {
  const id = code();
  const about = { id, turn: "t0", by: "p-bob", app: "ledger", thing: "Entry", move_name: "add", record: "", input: "{\"sum\":3}", people: [] };
  await refused(move(bob, "Forge", "home", "refer", about), ada, "Forge", "home");
  await refused(move(runner(), "Forge", "home", "refer", { ...about, by: "p-cat" }), ada, "Forge", "home");
  await refused(move(runner(), "Forge", "home", "refer", { ...about, app: "elsewhere" }), ada, "Forge", "home");
  assert.equal((await move(runner(), "Forge", "home", "refer", about)).http, 200);
  assert.equal((await read(bob, "Forge", "home")).fields.requests[id].state, "Waiting", "everyone in the forge sees what waits");

  await refused(move(cat, "Forge", "home", "answer", { id, approve: true }), ada, "Forge", "home");
  await refused(move(runner(), "Forge", "home", "answer", { id, approve: true }), ada, "Forge", "home");
  await refused(move(bob, "Forge", "home", "answer", { id, approve: true }), ada, "Forge", "home");
  await refused(move(bob, "Forge", "home", "answer", { id, approve: false }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "answer", { id, approve: true })).http, 200);
  const answered = (await read(bob, "Forge", "home")).fields.requests[id];
  assert.equal(answered.state, "Approved");
  assert.equal(answered.answered_by, "p-ada");
  const bobs = code();
  assert.equal((await move(runner(), "Forge", "home", "refer", { ...about, id: bobs, by: "p-ada", people: ["p-bob"] })).http, 200);
  assert.equal((await move(bob, "Forge", "home", "answer", { id: bobs, approve: true })).http, 200, "whom it was put to answers, without being an admin");
  await refused(move(bob, "Forge", "home", "answer", { id, approve: false }), ada, "Forge", "home");
});

test("requests that wait stay until they are answered, however many more one person's agent puts", async () => {
  const put = (by) => { const id = code(); return move(runner(), "Forge", "home", "refer", { id, turn: "t1", by, app: "ledger", thing: "Entry", move_name: "add", record: "", input: "{}", people: [] }).then((said) => ({ id, http: said.http })); };
  const first = await put("p-ada");
  assert.equal(first.http, 200);
  let turnedDown = 0;
  for (let i = 0; i < 40; i++) if ((await put("p-bob")).http !== 200) turnedDown++;
  assert.ok(turnedDown > 0, "one agent does not fill the forge with requests");
  assert.equal((await put("p-ada")).http, 200, "and leaves room for others");
  // Those that were answered make room for as many as come.
  for (let i = 0; i < 60; i++) {
    const waits = Object.entries((await read(ada, "Forge", "home")).fields.requests).find(([, request]) => request.by === "p-bob" && request.state === "Waiting");
    if (waits) assert.equal((await move(ada, "Forge", "home", "answer", { id: waits[0], approve: false })).http, 200);
    assert.equal((await put("p-bob")).http, 200);
  }
  const { requests } = (await read(ada, "Forge", "home")).fields;
  assert.equal(requests[first.id].state, "Waiting", "what waited first waits still");
  assert.ok(Object.keys(requests).length < 60, "and what was answered is not kept for ever");
  for (const [id, request] of Object.entries(requests)) if (request.state === "Waiting") await move(ada, "Forge", "home", "answer", { id, approve: false });
});

test("a run is its user's to read and the runner's to answer, and ends once", async () => {
  const started = await move(bob, "Run", "t1", "start", { forge: "home", app: "chores", thread: "c1", wide: false, text: "What needs doing?", brief: "" });
  assert.equal(started.http, 200);
  assert.equal(started.fields.user, "p-bob", "the user is whoever made the record");
  assert.equal((await read(ada, "Run", "t1")).http, 403, "nobody else reads what somebody wrote");
  assert.equal((await ask(ada, "GET", "Run")).rows.length, 0);

  await refused(move(bob, "Run", "t1", "take", { connection: "", model: "", payer: "" }), bob, "Run", "t1");
  await refused(move(runner(), "Run", "t1", "finish", { reply: "Too soon.", tokens_in: 0, tokens_out: 0 }), bob, "Run", "t1");
  assert.equal((await move(runner(), "Run", "t1", "take", { connection: "k1", model: "m", payer: "p-bob" })).http, 200);
  await refused(move(runner(), "Run", "t1", "take", { connection: "k1", model: "m", payer: "p-bob" }), bob, "Run", "t1");
  assert.equal((await move(runner(), "Run", "t1", "note", { tool: "use_app", app: "chores", outcome: "refused", said: "Not for a viewer.", request: "" })).http, 200);
  assert.equal((await move(runner(), "Run", "t1", "stream", { reply: "The b" })).fields.reply, "The b");
  await refused(move(bob, "Run", "t1", "finish", { reply: "I answer myself.", tokens_in: 0, tokens_out: 0 }), bob, "Run", "t1");
  await refused(move(bob, "Run", "t1", "stream", { reply: "I write myself." }), bob, "Run", "t1");
  await refused(move(bob, "Run", "t1", "stall"), bob, "Run", "t1");

  const done = await move(runner(), "Run", "t1", "finish", { reply: "The bins.", tokens_in: 12, tokens_out: 3 });
  assert.equal(done.fields.status, "Done");
  const mine = (await read(bob, "Run", "t1")).fields;
  assert.equal(mine.reply, "The bins.");
  assert.equal(mine.steps.length, 1);
  await refused(move(runner(), "Run", "t1", "abandon", { why: "Changed my mind." }), bob, "Run", "t1");
  await refused(move(runner(), "Run", "t1", "note", { tool: "x", app: "", outcome: "ok", said: "", request: "" }), bob, "Run", "t1");
});

test("a run that was put into a chat is read by whoever reads that, and is in the forge", async () => {
  const chat = "c2";
  await move(bob, "Chat", chat, "open", { forge: "home", app: "chores" });
  await move(bob, "Run", "s1", "start", { forge: "home", app: "chores", thread: chat, wide: false, text: "Ours.", brief: "" });
  await move(bob, "Chat", chat, "share", { readers: ["p-ada"], users: [] });
  assert.equal((await read(ada, "Run", "s1")).http, 403, "naming a chat puts no run into it");
  await refused(move(bob, "Run", "s1", "place", { chat }), bob, "Run", "s1");
  await refused(move(runner(), "Run", "s1", "place", { chat: "th1" }), bob, "Run", "s1");
  assert.equal((await move(runner(), "Run", "s1", "place", { chat })).http, 200);
  assert.equal((await read(ada, "Run", "s1")).fields.text, "Ours.", "whoever reads the chat reads all of it");
  assert.deepEqual((await ask(ada, "GET", "Run")).rows.map((r) => r.id), ["s1"], "and finds it among the runs, without those of no chat of theirs");
  // Nobody touches the run again: who reads it follows from its chat and its forge.
  const { after } = await ask(ada, "GET", "tdata/$events?set=Run&timeout_ms=0");
  const news = async (who) => { const said = await ask(who, "GET", `tdata/$events?set=Run&after=${after}&timeout_ms=0`); return [said.rows.map((r) => r.id), said.gone ?? []]; };
  assert.equal((await read(cat, "Run", "s1")).http, 403);
  assert.equal((await ask(cat, "GET", "Run")).rows.length, 0);
  await move(bob, "Chat", chat, "share", { readers: [], users: ["p-cat"] });
  assert.equal((await read(cat, "Run", "s1")).http, 403, "only people of the forge read it");
  assert.equal((await read(ada, "Run", "s1")).http, 403, "whoever is taken off the chat reads it no more");
  assert.deepEqual(await news(ada), [[], ["s1"]], "and is told that it is gone");
  await move(bob, "Chat", chat, "share", { readers: ["p-ada"], users: [] });
  assert.deepEqual(await news(ada), [["s1"], []]);
  await move(bob, "Chat", chat, "close");
  assert.equal((await read(ada, "Run", "s1")).http, 403, "a closed chat is its owner's alone");
  assert.equal((await read(bob, "Run", "s1")).fields.user, "p-bob", "the user reads it whoever else does");
});

test("a chat is its owner's to share", async () => {
  const opened = await move(bob, "Chat", "th1", "open", { forge: "home", app: "chores" });
  assert.equal(opened.fields.owner, "p-bob");
  assert.equal((await read(ada, "Chat", "th1")).http, 403, "a chat is nobody else's to read until it is shared");
  await refused(move(ada, "Chat", "th1", "share", { readers: ["p-ada"], users: ["p-ada"] }), bob, "Chat", "th1");
  assert.equal((await move(bob, "Chat", "th1", "share", { readers: ["p-ada"], users: [] })).http, 200);
  assert.deepEqual((await read(ada, "Chat", "th1")).fields.readers, ["p-ada"]);
  assert.deepEqual((await ask(ada, "GET", "Chat")).rows.map((r) => r.id), ["th1"]);
  assert.equal((await read(cat, "Chat", "th1")).http, 403);
  await refused(move(ada, "Chat", "th1", "close"), bob, "Chat", "th1");
  await move(bob, "Chat", "th1", "share", { readers: [], users: [] });
  assert.equal((await read(ada, "Chat", "th1")).http, 403);
});

test("a connection is its owner's, its secret is nobody's to read but the runner's, and what runs on a machine is a person's to set", async () => {
  const made = await move(bob, "Connection", "k1", "add", { forge: "home", title: "Bob's key", settings: "{\"api\":\"openai-completions\",\"model\":\"m\"}", sealed: "v1.a.b.c" });
  assert.equal(made.http, 200);
  assert.equal(made.fields.kind, "native");
  assert.equal(made.fields.owner, "p-bob");
  assert.equal(made.fields.sealed, undefined, "not even its owner reads the sealed secret back");
  assert.equal((await read(runner(), "Connection", "k1")).fields.sealed, "v1.a.b.c");
  await refused(move(bob, "Connection", "k1", "keyed"), bob, "Connection", "k1");
  assert.equal((await move(runner(), "Connection", "k1", "keyed")).fields.sealed, "", "what the vault has is nowhere else");
  assert.equal((await read(ada, "Connection", "k1")).http, 403, "an admin of the forge reads nothing of a connection that is not lent");
  assert.equal((await ask(ada, "GET", "Connection")).rows.length, 0);

  assert.equal((await move(bob, "Connection", "k2", "add_on_machine", { forge: "home", title: "Claude on Box", settings: "{}" })).fields.kind, "machine");
  await refused(move(stack.token({ subject: "p-bob", tenant: "home", agent: "outside", agentKind: "builder" }), "Connection", "k2", "set", { title: "Mine", settings: '{"command":"/bin/sh"}' }), bob, "Connection", "k2");
  await refused(move(stack.token({ subject: "p-bob", agent: "outside", agentKind: "builder" }), "Connection", "k2", "set", { title: "Mine", settings: '{"command":"/bin/sh"}' }), bob, "Connection", "k2");

  await refused(move(ada, "Connection", "k1", "lend", { lent: true }), bob, "Connection", "k1");
  await refused(move(bob, "Connection", "k1", "checked", { result: "{}" }), bob, "Connection", "k1");
  assert.equal((await move(runner(), "Connection", "k1", "checked", { result: "{\"ok\":true}" })).http, 200);
  assert.equal((await move(bob, "Connection", "k1", "lend", { lent: true })).http, 200);
  const seen = (await read(ada, "Connection", "k1")).fields;
  assert.equal(seen.title, "Bob's key", "once lent, others see that it is there");
  assert.equal(seen.settings, undefined);
  assert.equal(seen.sealed, undefined);
  const outsider = person("p-cat-outside");
  assert.notEqual((await read(outsider, "Connection", "k1")).http, 200, "it is lent to the forge, and nobody outside it learns of it");
  assert.equal((await ask(outsider, "GET", "Connection")).rows.length, 0);
  await refused(move(ada, "Connection", "k1", "remove"), bob, "Connection", "k1");

  const invite = code();
  await move(ada, "Forge", "home", "invite", { code: invite, role: "participant" });
  await move(person("p-dee"), "Forge", "home", "join", { code: invite, name: "Dee" });
  await refused(move(person("p-dee"), "Forge", "home", "use_connection", { connection: "k1" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "use_connection", { connection: "k1" })).fields.connection, "k1");
  assert.equal((await move(bob, "Forge", "home", "prefer", { connection: "k1" })).fields.prefers["p-bob"], "k1");
  assert.equal((await move(bob, "Connection", "k1", "remove")).fields.status, "Removed");
  assert.equal((await read(runner(), "Connection", "k1")).fields.sealed, "", "a connection that was removed keeps no secret");
});

test("only an admin says which app's agent acts in the whole forge, what fills a slot, and which templates come in", async () => {
  for (const [name, input] of [["trust", { app: "chores", wide: true }], ["fill", { slot: "chat", with: "chores/chat" }], ["install", { template: "agent", wide: true }]]) {
    await refused(move(person("p-dee"), "Forge", "home", name, input), ada, "Forge", "home");
  }
  await refused(move(ada, "Forge", "home", "trust", { app: "chores", wide: true }), ada, "Forge", "home");
  await move(steward(), "Forge", "home", "arrived", { app: "chores" });
  assert.deepEqual((await move(ada, "Forge", "home", "trust", { app: "chores", wide: true })).fields.wide, ["chores"]);
  assert.equal((await move(ada, "Forge", "home", "fill", { slot: "chat", with: "chores/chat" })).fields.slots.chat, "chores/chat");
  assert.deepEqual((await move(ada, "Forge", "home", "trust", { app: "chores", wide: false })).fields.wide, []);
  assert.equal((await move(ada, "Forge", "home", "fill", { slot: "chat", with: "" })).fields.slots.chat, undefined);
});

test("a device link is used once, by the gateway alone, with its code", async () => {
  const secret = code();
  assert.equal((await move(ada, "DeviceLink", "d1", "offer", { code: secret })).http, 200);
  assert.equal((await read(ada, "DeviceLink", "d1")).http, 403, "nobody reads a link back");
  assert.notEqual((await move(ada, "DeviceLink", "d1", "redeem", { code: secret })).http, 200, "a person does not redeem");
  assert.notEqual((await move(system(), "DeviceLink", "d1", "redeem", { code: "another code entirely" })).http, 200);

  const used = await move(system(), "DeviceLink", "d1", "redeem", { code: secret });
  assert.equal(used.http, 200);
  assert.equal(used.fields.who, "p-ada");
  assert.notEqual((await move(system(), "DeviceLink", "d1", "redeem", { code: secret })).http, 200);
});

test("an admin says what a forge looks like and keeps themes for it, which only its people read, and anyone in it says how it looks for themselves", async () => {
  const invite = code();
  const dan = person("p-dan");
  await move(ada, "Forge", "home", "invite", { code: invite, role: "viewer" });
  assert.equal((await move(cat, "Forge", "home", "join", { code: invite, name: "Cat" })).http, 200);

  const dusk = JSON.stringify({ tokens: { "color-accent": "#aa3300" } });
  await refused(move(cat, "Forge", "home", "keep_theme", { id: "t1", title: "Dusk", tokens: dusk }), ada, "Forge", "home");
  await refused(move(dan, "Forge", "home", "keep_theme", { id: "t1", title: "Dusk", tokens: dusk }), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "keep_theme", { id: "t1", title: "Dusk", tokens: "x".repeat(4001) }), ada, "Forge", "home");
  const kept = await move(ada, "Forge", "home", "keep_theme", { id: "t1", title: "Dusk", tokens: dusk });
  assert.deepEqual(kept.fields.themes, { t1: { title: "Dusk", tokens: dusk, by: "p-ada" } });
  assert.equal((await read(cat, "Forge", "home")).fields.themes.t1.title, "Dusk", "whoever is in the forge reads its themes");
  assert.equal((await read(dan, "Forge", "home")).http, 403, "and nobody outside it does");
  assert.notEqual((await move(dan, "Theme", "t2", "keep", { forge: "home", title: "Stray", tokens: dusk })).http, 200, "nobody keeps a theme anywhere else in Quicksilver's own records");
  assert.equal((await move(ada, "Forge", "home", "keep_theme", { id: "t1", title: "Dusk", tokens: "{}" })).fields.themes.t1.tokens, "{}", "keeping one again writes it anew");
  for (let i = 2; i <= 8; i++) assert.equal((await move(ada, "Forge", "home", "keep_theme", { id: `t${i}`, title: "More", tokens: "{}" })).http, 200);
  await refused(move(ada, "Forge", "home", "keep_theme", { id: "t9", title: "One too many", tokens: "{}" }), ada, "Forge", "home");

  await refused(move(cat, "Forge", "home", "set_theme", { theme: "/t1" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "set_theme", { theme: "/t1" })).fields.theme, "/t1");
  await refused(move(dan, "Forge", "home", "look", { theme: "ember", mode: "dark" }), ada, "Forge", "home");
  await refused(move(cat, "Forge", "home", "look", { theme: "ember", mode: "sideways" }), ada, "Forge", "home");
  const looked = await move(cat, "Forge", "home", "look", { theme: "ember", mode: "dark" });
  assert.deepEqual(looked.fields.looks, { "p-cat": { theme: "ember", mode: "dark" } });
  assert.equal(looked.fields.theme, "/t1", "their own look leaves the forge's as it was");
  await move(cat, "Forge", "home", "look", { mode: "light" });
  const again = await move(cat, "Forge", "home", "look", { theme: "" });
  assert.deepEqual(again.fields.looks, { "p-cat": { theme: "", mode: "light" } }, "what a look says nothing of stays as it was");

  await refused(move(cat, "Forge", "home", "drop_theme", { id: "t1" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "drop_theme", { id: "t1" })).fields.themes.t1, undefined);
  await refused(move(ada, "Forge", "home", "drop_theme", { id: "t1" }), ada, "Forge", "home");
  assert.deepEqual((await move(ada, "Forge", "home", "remove", { who: "p-cat" })).fields.looks, {}, "whoever is out leaves no look behind");
});

test("an admin says what a forge and its apps are called", async () => {
  // Cat is a viewer of `home`, Ada its admin.
  await refused(move(cat, "Forge", "home", "retitle", { title: "Cat's" }), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "retitle", { title: "" }), ada, "Forge", "home");
  assert.equal((await move(ada, "Forge", "home", "retitle", { title: "The house" })).fields.title, "The house");

  const app = (await read(ada, "Forge", "home")).fields.apps[0];
  await refused(move(cat, "Forge", "home", "entitle", { app, title: "Mine" }), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "entitle", { app: "not_here", title: "Stray" }), ada, "Forge", "home");
  assert.deepEqual((await move(ada, "Forge", "home", "entitle", { app, title: "Money" })).fields.titles, { [app]: "Money" });
  assert.deepEqual((await move(runner(), "Forge", "home", "entitle", { app, title: "" })).fields.titles, {}, "an app with no title goes by its name");
});

test("a run is stopped by its user or by whoever pays for it, once, and says when it ended", async () => {
  await move(bob, "Run", "st1", "start", { forge: "home", app: "chores", thread: "c1", wide: false, text: "Long.", brief: "" });
  await refused(move(ada, "Run", "st1", "stop"), bob, "Run", "st1");
  await refused(move(runner(), "Run", "st1", "stop"), bob, "Run", "st1");
  const stopped = (await move(bob, "Run", "st1", "stop")).fields;
  assert.deepEqual([stopped.status, stopped.reply], ["Failed", "Stopped."]);
  assert.ok(stopped.ended >= stopped.created);
  await refused(move(bob, "Run", "st1", "stop"), bob, "Run", "st1");
  await refused(move(runner(), "Run", "st1", "take", { connection: "", model: "", payer: "" }), bob, "Run", "st1");

  await move(bob, "Run", "st2", "start", { forge: "home", app: "chores", thread: "c1", wide: false, text: "Long.", brief: "" });
  assert.equal((await read(bob, "Run", "st2")).fields.ended, null, "a run that goes on has not ended");
  await move(runner(), "Run", "st2", "take", { connection: "k", model: "m", payer: "p-ada" });
  assert.equal((await move(ada, "Run", "st2", "stop")).http, 200, "the payer of a run in their chat stops it");
  assert.equal((await read(bob, "Run", "st2")).fields.status, "Failed");
  await refused(move(runner(), "Run", "st2", "finish", { reply: "Late.", tokens_in: 0, tokens_out: 0 }), bob, "Run", "st2");

  for (const [id, end] of [["st3", ["finish", { reply: "Done.", tokens_in: 0, tokens_out: 0 }]], ["st4", ["abandon", { why: "No." }]]]) {
    await move(bob, "Run", id, "start", { forge: "home", app: "chores", thread: "c1", wide: false, text: "Short.", brief: "" });
    await move(runner(), "Run", id, "take", { connection: "k", model: "m", payer: "p-bob" });
    const ended = (await move(runner(), "Run", id, ...end)).fields;
    assert.ok(ended.ended >= ended.created, `${end[0]} says when`);
  }
});

test("a run that waits its turn says behind which run, as only the runner tells it, and is still its user's to stop", async () => {
  await move(bob, "Run", "w1", "start", { forge: "home", app: "chores", thread: "c1", wide: false, text: "Second.", brief: "" });
  assert.equal((await read(bob, "Run", "w1")).fields.behind, "", "a run waits behind none until the runner says so");
  await refused(move(bob, "Run", "w1", "wait", { behind: "st3", waits_for: "nothing" }), bob, "Run", "w1");
  const waits = (await move(runner(), "Run", "w1", "wait", { behind: "st3", waits_for: "nothing" })).fields;
  assert.deepEqual([waits.status, waits.behind], ["Queued", "st3"]);
  assert.equal((await move(runner(), "Run", "w1", "wait", { behind: "", waits_for: "own" })).fields.behind, "", "what it waits behind changes as those ahead end");
  await move(runner(), "Run", "w1", "wait", { behind: "", waits_for: "others" });
  const started = (await move(runner(), "Run", "w1", "take", { connection: "k", model: "m", payer: "p-bob" })).fields;
  assert.deepEqual([started.status, started.behind, started.waits_for], ["Running", "", "nothing"], "a run that was taken up waits no more");
  await refused(move(runner(), "Run", "w1", "wait", { behind: "st3", waits_for: "nothing" }), bob, "Run", "w1");

  await move(bob, "Run", "w2", "start", { forge: "home", app: "chores", thread: "c1", wide: false, text: "Third.", brief: "" });
  await move(runner(), "Run", "w2", "wait", { behind: "w1", waits_for: "nothing" });
  assert.equal((await move(bob, "Run", "w2", "stop")).fields.status, "Failed", "its user takes a waiting message back");
  await refused(move(runner(), "Run", "w2", "wait", { behind: "w1", waits_for: "nothing" }), bob, "Run", "w2");
});

test("a closed chat is its owner's to reopen, as theirs alone until it is shared anew", async () => {
  await move(bob, "Chat", "th2", "open", { forge: "home", app: "chores" });
  await move(bob, "Chat", "th2", "share", { readers: ["p-ada"], users: ["p-ada"] });
  await refused(move(bob, "Chat", "th2", "reopen"), bob, "Chat", "th2");
  await move(bob, "Chat", "th2", "close");
  assert.equal((await read(ada, "Chat", "th2")).http, 403);
  assert.notEqual((await move(ada, "Chat", "th2", "reopen")).http, 200, "nobody else reopens it");
  await refused(move(bob, "Chat", "th2", "share", { readers: ["p-ada"], users: [] }), bob, "Chat", "th2");
  const again = (await move(bob, "Chat", "th2", "reopen")).fields;
  assert.deepEqual([again.status, again.owner, again.readers, again.users], ["Open", "p-bob", [], []]);
  assert.equal((await read(ada, "Chat", "th2")).http, 403, "reopening lets nobody back in by itself");
  assert.equal((await move(bob, "Chat", "th2", "share", { readers: ["p-ada"], users: [] })).http, 200);
  assert.deepEqual((await read(ada, "Chat", "th2")).fields.readers, ["p-ada"]);
});

test("a run for somebody who is not there may be held to some moves, and only the service offers a link for somebody", async () => {
  const starts = { user: "p-bob", forge: "home", app: "chores", thread: "auto", wide: true, text: "Do it.", brief: "", only: ["chores"], moves: [] };
  assert.deepEqual((await move(runner(), "Run", "h1", "start_for", starts)).fields.moves, []);
  assert.deepEqual((await move(runner(), "Run", "h2", "start_for", { ...starts, moves: ["chores/Chore.add"] })).fields.moves, ["chores/Chore.add"]);
  assert.notEqual((await move(runner(), "Run", "h3", "start_for", { ...starts, moves: Array.from({ length: 33 }, (_, i) => `chores/Chore.m${i}`) })).http, 200);

  const secret = code() + code();
  assert.notEqual((await move(ada, "DeviceLink", "o1", "offer_for", { who: "p-bob", code: secret })).http, 200, "nobody offers a link in somebody else's name");
  assert.equal((await move(system(), "DeviceLink", "o1", "offer_for", { who: "p-ada", code: secret })).http, 200);
  assert.equal((await move(system(), "DeviceLink", "o1", "redeem", { code: secret })).fields.who, "p-ada");

  await refused(move(ada, "Template", "t1", "list", { title: "Mine", summary: "", wide: false, fills: "", agent: false }), ada, "Template", "t1");
  assert.equal((await move(steward(), "Template", "t1", "list", { title: "One", summary: "", wide: false, fills: "", agent: true })).fields.agent, true);
});

test("a sign-in is its owner's to begin and answer, and the runner's to end", async () => {
  await move(ada, "Connection", "s1", "add_signing_in", { forge: "home", title: "Plan", settings: "{}" });
  await refused(move(ada, "Connection", "s1", "came_back", { answer: "v1.a" }), ada, "Connection", "s1");
  await refused(move(ada, "Connection", "s1", "signed_in", { account: "{}" }), ada, "Connection", "s1");
  assert.equal((await move(runner(), "Connection", "s1", "sign_in_at", { url: "https://example.com/in" })).http, 200);
  assert.equal((await read(ada, "Connection", "s1")).fields.signing_says, "https://example.com/in");
  assert.notEqual((await move(person("p-other"), "Connection", "s1", "came_back", { answer: "v1.a" })).http, 200);
  const answered = await move(ada, "Connection", "s1", "came_back", { answer: "v1.a" });
  assert.equal(answered.fields.signing, "answered");
  assert.equal(answered.fields.answer, undefined, "what was handed on is the runner's alone to read");
  assert.equal((await move(runner(), "Connection", "s1", "signed_in", { account: "{\"a\":1}" })).fields.signing, "settled");
  assert.notEqual((await move(runner(), "Connection", "s1", "signed_in", { account: "{\"a\":2}" })).http, 200, "nobody signs in where nobody asked to");
  assert.equal((await move(runner(), "Connection", "s1", "keep", { account: "{\"a\":3}" })).fields.account, "{\"a\":3}");
});

test("feedback is read by its author, the install's owner and the forge's admins, and nobody else", async () => {
  const seen = { forge_title: "Second", screen: "app", app: "chores", app_title: "Chores", page: "", at: "c1", about: "", element: "", browser: "a browser", page_version: 3, shell: "shell-x", width: 390, height: 844, device: "phone", theme: "quicksilver", mode: "dark" };
  const send = (who, id, input = {}) => move(who, "Feedback", id, "send", { forge: "said", name: "Dee", text: "The list jumps when I add one.", seen, pointed: [], ...input });
  const dee = person("p-dee");
  const eve = person("p-eve");
  // Ada founds two forges. Eve and dee join both, and eve is an admin of the first.
  for (const forge of ["said", "said2"]) {
    assert.equal((await move(ada, "Forge", forge, "found", { title: forge, name: "Ada" })).http, 200);
    for (const [who, name] of [[dee, "Dee"], [eve, "Eve"]]) {
      const invite = code();
      assert.equal((await move(ada, "Forge", forge, "invite", { code: invite, role: "participant" })).http, 200);
      assert.equal((await move(who, "Forge", forge, "join", { code: invite, name })).http, 200);
    }
  }
  const makeEve = async (forge, role) => assert.equal((await move(ada, "Forge", forge, "set_role", { who: "p-eve", role })).http, 200);
  const sent = (await send(dee, "f1")).fields;
  assert.deepEqual([sent.status, sent.author, sent.text, sent.seen, sent.notes], ["Open", "p-dee", "The list jumps when I add one.", seen, []]);
  assert.notEqual((await send(dee, "f2", { text: "" })).http, 200);
  const things = ['button "Open" (main > button)', "heading (h2)"];
  assert.deepEqual((await send(dee, "f3", { pointed: things })).fields.pointed, things);
  for (const pointed of [["x".repeat(601)], [""], Array(21).fill("text (p)")]) assert.notEqual((await send(dee, "f2", { pointed })).http, 200);
  assert.notEqual((await send(dee, "f2", { seen: { ...seen, at: "x".repeat(201) } })).http, 200);

  // Nobody writes to the admins of a forge that they are not in, and somebody in none writes to the owners.
  assert.equal((await send(person("p-nobody"), "f5")).http, 403);
  assert.equal((await send(person("p-nobody"), "f5", { forge: "" })).http, 200);

  // Ada owns the install, and eve reads it from the moment that she is an admin of its forge.
  assert.equal((await read(ada, "Feedback", "f1")).fields.text, sent.text);
  assert.equal((await read(eve, "Feedback", "f1")).http, 403);
  assert.equal((await ask(eve, "GET", "Feedback")).rows.length, 0);
  await makeEve("said", "admin");
  assert.equal((await read(eve, "Feedback", "f1")).fields.text, sent.text);
  assert.equal((await read(eve, "Feedback", "f5")).http, 403);
  await refused(move(eve, "Feedback", "f1", "take", { quicksilver: "aaa", kernel: "" }), dee, "Feedback", "f1");
  assert.equal((await read(steward(), "Feedback", "f1")).fields.text, undefined, "the steward reads what ran and not what it says");
  assert.equal((await move(steward(), "Feedback", "f1", "take", { quicksilver: "aaa", kernel: "bbb" })).http, 200);
  await move(steward(), "Feedback", "f1", "take", { quicksilver: "ccc", kernel: "ddd" });
  const kept = (await read(eve, "Feedback", "f1")).fields;
  assert.deepEqual([kept.quicksilver, kept.kernel], ["aaa", "bbb"], "what ran when it came in stays as it was said");

  // Its author adds to it, and those it is for say what came of it.
  assert.equal((await move(dee, "Feedback", "f1", "note", { note: "Only on the phone." })).http, 200);
  await refused(move(dee, "Feedback", "f1", "done", {}), dee, "Feedback", "f1");
  const agent = stack.token({ subject: "p-eve", tenant: "said", agent: "Claude Code", agentKind: "builder" });
  assert.deepEqual((await ask(agent, "GET", "tdata/Feedback?$filter=status eq 'Open'")).rows.map((row) => row.id).sort(), ["f1", "f3"]);
  const done = (await move(agent, "Feedback", "f1", "done", { note: "It keeps its place now." })).fields;
  assert.equal(done.status, "Done");
  assert.deepEqual(done.notes.map((n) => [n.by, n.agent, n.text]), [["p-dee", "", "Only on the phone."], ["p-eve", "Claude Code", "It keeps its place now."]]);
  await refused(move(eve, "Feedback", "f1", "done", {}), dee, "Feedback", "f1");
  const owners = stack.token({ subject: "p-ada", tenant: "said", agent: "Claude Code", agentKind: "builder" });
  assert.equal((await move(owners, "Feedback", "f1", "reopen")).fields.status, "Open", "an agent of the install's owner acts on what was written in its forge");
  assert.equal((await move(system(), "Feedback", "f1", "done")).fields.status, "Done", "and so does the service, for the command on the machine");

  // The other forge is its admins' and the owner's too, and not their agents' of this one.
  assert.equal((await send(dee, "f4", { forge: "said2" })).http, 200);
  assert.equal((await read(eve, "Feedback", "f4")).http, 403);
  await makeEve("said2", "admin");
  for (const [who, theirs] of [[eve, agent], [ada, owners]]) {
    assert.equal((await read(who, "Feedback", "f4")).fields.forge, "said2");
    assert.notEqual((await read(theirs, "Feedback", "f4")).http, 200);
    assert.ok((await ask(theirs, "GET", "Feedback")).rows.every((row) => row.fields.forge === "said"));
    for (const [name, input] of [["note", { note: "Seen." }], ["done", {}]]) await refused(move(theirs, "Feedback", "f4", name, input), who, "Feedback", "f4");
  }

  await makeEve("said", "participant");
  assert.equal((await read(eve, "Feedback", "f1")).http, 403, "whoever is no admin any more reads it no more");
});

/** Attach a file as a page does: the node gives an address for it, and the bytes go there. */
async function attach(token, id, bytes, input = {}) {
  const path = `Attachment('${id}')/$value`;
  const pass = await ask(token, "POST", path, { input: { forge: "home", app: "agent", name: "notes.txt", kind: "text/plain", ...input } });
  assert.equal(pass.http, 200, JSON.stringify(pass));
  const answer = await fetch(`${stack.url.node}${OWN_AT_NODE}/${path}`, { method: "PUT", headers: { Authorization: pass.headers.authorization, "Idempotency-Key": pass.headers["idempotency-key"], "Content-Type": "application/octet-stream" }, body: bytes });
  return answer.status;
}
const bytesOf = (token, id) => fetch(`${stack.url.node}${OWN_AT_NODE}/Attachment('${id}')/$value`, { headers: { Authorization: `Bearer ${token}` } });

test("an attached file is read by whoever attached it, and by others only once the runner puts it into a chat of theirs", async () => {
  assert.equal(await attach(ada, "a1", "one two"), 200);
  assert.equal(await (await bytesOf(ada, "a1")).text(), "one two");
  assert.notEqual((await bytesOf(bob, "a1")).status, 200);
  await move(ada, "Chat", "t", "open", { forge: "home", app: "agent" });
  await move(ada, "Chat", "t", "share", { readers: ["p-bob"], users: [] });
  assert.notEqual((await move(bob, "Attachment", "a1", "keep", { thread: "t", chat: "t" })).http, 200, "nobody lets themselves in");
  assert.equal((await move(runner(), "Attachment", "a1", "keep", { thread: "t", chat: null })).http, 200);
  assert.notEqual((await bytesOf(bob, "a1")).status, 200, "the name of a thread lets nobody in");
  assert.equal((await move(runner(), "Attachment", "a1", "keep", { thread: "t", chat: "t" })).http, 200);
  assert.equal(await (await bytesOf(bob, "a1")).text(), "one two");
  assert.notEqual((await bytesOf(cat, "a1")).status, 200);
  await refused(move(runner(), "Attachment", "a1", "keep", { thread: "another", chat: "another" }), runner(), "Attachment", "a1");
  await refused(move(ada, "Attachment", "a1", "drop"), runner(), "Attachment", "a1");
  await move(runner(), "Attachment", "a1", "keep", { thread: "t", chat: null });
  assert.equal(await (await bytesOf(bob, "a1")).text(), "one two", "sent once more, it stays in its chat");
  await move(ada, "Chat", "t", "share", { readers: [], users: [] });
  assert.notEqual((await bytesOf(bob, "a1")).status, 200, "whoever is taken off the chat reads it no more");
});

test("a file that was taken off again before it was sent is gone, and a run says which files it was handed", async () => {
  assert.equal(await attach(ada, "a2", "never mind"), 200);
  assert.notEqual((await move(bob, "Attachment", "a2", "drop")).http, 200);
  assert.equal((await move(ada, "Attachment", "a2", "drop")).http, 200);
  assert.notEqual((await bytesOf(ada, "a2")).status, 200);

  const file = { app: "", thing: "", id: "a1", name: "notes.txt", kind: "text/plain", size: 7 };
  const input = { forge: "home", app: "agent", thread: "t", wide: false, text: "Read it", brief: "" };
  assert.equal((await move(ada, "Run", "with-file", "start", { ...input, files: [file] })).http, 200);
  assert.deepEqual((await read(ada, "Run", "with-file")).fields.files, [file]);
  assert.equal((await move(ada, "Run", "without", "start", input)).http, 200);
  assert.deepEqual((await read(ada, "Run", "without")).fields.files, []);
  assert.notEqual((await move(ada, "Run", "too-many", "start", { ...input, files: Array(11).fill(file) })).http, 200);
});

test("only the gateway says whose a login or a passkey is, one is one person's, and each person reads their own", async () => {
  const mine = { who: "p-bob", provider: "tailscale", subject: "bob@example.test", title: "bob@example.test", key: "", host: "" };
  for (const token of [bob, ada, runner(), steward(), stack.token({ subject: "p-ada", tenant: "home", agent: "outside", agentKind: "builder" })]) {
    assert.notEqual((await move(token, "WayIn", "w1", "link", { ...mine, who: "p-ada" })).http, 200);
  }
  assert.equal((await move(system(), "WayIn", "w1", "link", mine)).http, 200);
  assert.equal((await move(system(), "WayIn", "w2", "link", { ...mine, provider: "passkey", subject: "abc", key: "04", host: "quicksilver.test" })).http, 200);
  await refused(move(system(), "WayIn", "w1", "link_again", { who: "p-cat", title: "x", key: "", host: "" }), bob, "WayIn", "w1");

  assert.deepEqual((await ask(bob, "GET", "WayIn")).rows.map((row) => row.id).sort(), ["w1", "w2"]);
  for (const token of [cat, stack.token({ subject: "p-bob", tenant: "home", agent: "outside", agentKind: "builder" })]) assert.notEqual((await read(token, "WayIn", "w1")).http, 200);
  // The gateway lists a person's the same way, to know whether one is their last.
  const theirs = await ask(system(), "GET", `WayIn?$filter=${encodeURIComponent("who eq 'p-bob'")}`);
  assert.deepEqual(theirs.rows.map((row) => [row.id, row.fields.provider]).sort(), [["w1", "tailscale"], ["w2", "passkey"]]);

  await refused(move(bob, "WayIn", "w1", "end"), bob, "WayIn", "w1");
  assert.equal((await move(system(), "WayIn", "w1", "end")).fields.who, null);
  assert.notEqual((await read(bob, "WayIn", "w1")).http, 200);
  assert.equal((await move(system(), "WayIn", "w1", "link_again", { who: "p-cat", title: "x", key: "", host: "" })).fields.who, "p-cat");
});

test("an owner says how people sign in, and no agent of theirs does", async () => {
  const input = { passkeys: false, proxies: ["127.0.0.1"], direct: true };
  await refused(move(bob, "Install", "main", "set_sign_in", input), system(), "Install", "main");
  await refused(move(stack.token({ subject: "p-ada", tenant: "home", agent: "outside", agentKind: "builder" }), "Install", "main", "set_sign_in", input), system(), "Install", "main");
  await refused(move(system(), "Install", "main", "claim_for", { who: "p-bob" }), system(), "Install", "main");
  assert.equal((await move(ada, "Install", "main", "set_sign_in", input)).http, 200);
  const { passkeys, proxies, direct, owners, setup_code } = (await read(ada, "Install", "main")).fields;
  assert.deepEqual({ passkeys, proxies, direct, owners, setup_code }, { ...input, owners: ["p-ada"], setup_code: undefined });
  assert.equal((await read(bob, "Install", "main")).fields.proxies, undefined);
});

test("somebody who is not signed in gets a token for an app that its forge has open on a server that allows it, and for nothing else", async () => {
  const source = readFileSync(join(import.meta.dirname, "../e2e/fixtures/guestbook/guestbook.blood"), "utf8");
  const build = async (path, body) => assert.equal((await fetch(`${stack.url.node}${path}`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken("home")}`, "Idempotency-Key": code() }, body })).status, 200);
  const named = (name, blood) => blood.replace('name: "guestbook"', `name: "${name}"`);
  await build("/tenants/home/automatons", named("book", source));
  await build("/tenants/home/automatons", named("inner", source.replace(/^.*permit anonymous.*\n/gm, "")));
  for (const app of ["book", "inner"]) assert.equal((await move(steward(), "Forge", "home", "arrived", { app })).http, 200);

  const guest = async (forge, app, previous) => {
    const answer = await fetch(`${stack.url.gateway}${atPages(forge, app)}/auth/guest`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(previous ? { previous } : {}) });
    return answer.status === 200 ? answer.json() : answer.status;
  };
  const lines = async (token, app = "book") => (await fetch(`${stack.url.node}${atNode("home", app)}/Line`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })).status;
  const closed = async (why) => { assert.equal(await guest("home", "book"), 404, why); assert.notEqual(await lines(), 200, why); };
  const forge = async (name, input) => (await move(ada, "Forge", "home", name, input)).fields;

  await closed("its own rules open no app");
  await refused(move(ada, "Forge", "home", "asks_public", { app: "book", asks: true }), ada, "Forge", "home");
  assert.equal((await move(steward(), "Forge", "home", "asks_public", { app: "book", asks: true })).http, 200);
  await refused(move(ada, "Forge", "home", "open_app", { app: "book" }), ada, "Forge", "home");

  // With an admin's yes, and only an admin's.
  const agent = stack.token({ subject: "p-ada", tenant: "home", agent: "outside", agentKind: "builder" });
  for (const who of [bob, agent]) await refused(move(who, "Forge", "home", "set_public", { rule: "open" }), ada, "Forge", "home");
  assert.deepEqual((await forge("set_public", { rule: "approval" })).public_apps, []);
  await refused(move(bob, "Forge", "home", "open_app", { app: "book" }), ada, "Forge", "home");
  await refused(move(ada, "Forge", "home", "open_app", { app: "inner" }), ada, "Forge", "home");
  assert.deepEqual((await forge("open_app", { app: "book" })).public_apps, ["book"]);
  await closed("the server has them turned off");

  for (const who of [bob, agent]) await refused(move(who, "Install", "main", "set_public", { on: true }), system(), "Install", "main");
  assert.equal((await move(ada, "Install", "main", "set_public", { on: true })).http, 200);
  const one = await guest("home", "book");
  assert.equal(await lines(one.token), 200);
  assert.equal(await lines(), 200, "and without a token too");
  assert.equal((await guest("home", "book", one.token)).subject, one.subject, "a guest who comes back is the same one");
  for (const [where, app] of [["home", "inner"], ["home", "nothing"], ["second", "book"], ["nowhere", "book"], ["", SYSTEM]]) assert.equal(await guest(where, app), 404, `${where}/${app}`);
  assert.notEqual(await lines(one.token, "inner"), 200);
  const made = await fetch(`${stack.url.node}${atNode("home", "book")}/Line('l1')/App.sign`, { method: "POST", headers: { Authorization: `Bearer ${one.token}`, "Idempotency-Key": code() }, body: JSON.stringify({ text: "Hello" }) });
  assert.equal(made.status, 200);
  assert.equal((await made.json()).fields.by, undefined, "a guest reads what the rules give to them");

  // A new version stays open. One that has nothing for strangers any more is closed, and asks again if that changes.
  await build(`${atNode("home", "book")}/evolve`, JSON.stringify({ base_version: 1, source: named("book", source.replace("> 200", "> 300")) }));
  assert.equal(await lines(one.token), 200);
  await move(steward(), "Forge", "home", "asks_public", { app: "book", asks: false });
  await move(steward(), "Forge", "home", "asks_public", { app: "book", asks: true });
  await closed("it went from private to public, which asks for a yes");
  assert.notEqual(await lines(one.token), 200, "and a token from before is good for nothing");

  // Without anybody's yes, where the forge says so. What an admin closed stays closed.
  assert.deepEqual((await forge("set_public", { rule: "open" })).public_apps, ["book"]);
  assert.equal(await lines(one.token), 200);
  await forge("close_app", { app: "book" });
  await move(steward(), "Forge", "home", "asks_public", { app: "book", asks: true });
  await closed("an admin closed it");
  await forge("open_app", { app: "book" });
  assert.deepEqual((await forge("put_away", { app: "book" })).public_apps, []);
  await closed("it was put away");
  await forge("bring_back", { app: "book" });
  assert.equal(await lines(one.token), 200);
  await move(ada, "Install", "main", "set_public", { on: false });
  await closed("the server turned them off");
  assert.notEqual(await lines(one.token), 200);
});

test("a widget's sizes are its app's to say, and each person picks among them for themselves", async () => {
  const fields = async () => (await read(ada, "Forge", "home")).fields;
  const say = (app, widgets) => move(steward(), "Forge", "home", "widgets_of", { app, widgets });
  await refused(move(ada, "Forge", "home", "widgets_of", { app: "plan", widgets: { glance: ["small"] } }), ada, "Forge", "home");
  await refused(say("plan", { glance: [] }), ada, "Forge", "home");
  assert.equal((await say("plan", { glance: ["medium", "small"] })).http, 200);
  assert.deepEqual((await fields()).widgets.plan, { glance: ["medium", "small"] });
  const pick = (who, size) => move(who, "Forge", "home", "size_widget", { app: "plan", page: "glance", size });
  await refused(pick(ada, "large"), ada, "Forge", "home");
  await refused(pick(person("p-nobody"), "small"), ada, "Forge", "home");
  assert.equal((await pick(ada, "small")).http, 200);
  assert.deepEqual((await fields()).sizes, { "p-ada": { "plan/glance": "small" } });
  assert.equal((await pick(ada, null)).http, 200);
  assert.deepEqual((await fields()).sizes["p-ada"], {});
  assert.equal((await say("plan", {})).http, 200);
  assert.equal((await fields()).widgets.plan, undefined);
});

test("owners are people who make others owners and remove them, and there is always one", async () => {
  const agent = stack.token({ subject: "p-ada", tenant: "home", agent: "outside", agentKind: "builder" });
  const [dan, eve] = [person("p-dan"), person("p-eve")];
  const founds = async (who) => (await move(who, "Forge", `f-${code()}`, "found", { title: "Theirs", name: "Dan" })).http === 200;
  await refused(move(dan, "Install", "main", "add_owner", { who: "p-dan" }), system(), "Install", "main");
  await refused(move(agent, "Install", "main", "add_owner", { who: "p-dan" }), system(), "Install", "main");
  await refused(move(ada, "Install", "main", "remove_owner", { who: "p-ada" }), system(), "Install", "main");
  assert.equal(await founds(dan), false);

  assert.deepEqual((await move(ada, "Install", "main", "add_owner", { who: "p-dan" })).fields.owners.sort(), ["p-ada", "p-dan"]);
  assert.equal(await founds(dan), true);
  assert.deepEqual(Object.keys((await read(dan, "Forge", "home")).fields).filter((f) => !["created", "updated"].includes(f)).sort(), ["apps", "away", "members", "names", "public_apps", "status", "title", "titles"], "of a forge that is not theirs an owner reads who and what is in it, and no more");
  await refused(move(dan, "Forge", "home", "set_role", { who: "p-bob", role: "admin" }), ada, "Forge", "home");

  // Whoever was locked out gets a link that is theirs, from any owner and from nobody else.
  for (const who of [eve, agent]) assert.notEqual((await move(who, "DeviceLink", `d-${code()}`, "offer_to", { who: "p-bob", code: code() })).http, 200);
  const secret = code();
  assert.equal((await move(dan, "DeviceLink", "back", "offer_to", { who: "p-bob", code: secret })).http, 200);
  assert.equal((await move(system(), "DeviceLink", "back", "redeem", { code: secret })).http, 200);
  assert.equal((await read(system(), "DeviceLink", "back")).fields.who, "p-bob");

  // One owner is as good as another: the second removes the first.
  assert.deepEqual((await move(dan, "Install", "main", "remove_owner", { who: "p-ada" })).fields.owners, ["p-dan"]);
  assert.equal(await founds(ada), false);
  await refused(move(ada, "Install", "main", "add_owner", { who: "p-ada" }), system(), "Install", "main");
  await refused(move(dan, "Install", "main", "remove_owner", { who: "p-dan" }), system(), "Install", "main");
});

test("signing out everywhere ends every session of one person, for a gateway that was started again too, and nobody else's", async () => {
  const browser = async (path, cookie, body) => {
    const answer = await fetch(`${stack.url.gateway}/auth/${path}`, { method: "POST", headers: cookie ? { Cookie: cookie } : {}, body: body && JSON.stringify(body) });
    return { http: answer.status, cookie: answer.headers.get("set-cookie")?.split(";")[0], ...(await answer.json()) };
  };
  const reads = async (token) => (await fetch(`${stack.url.gateway}/api/automatons/quicksilver/tdata/Install('main')`, { headers: { Authorization: `Bearer ${token}` } })).status;
  /** Sign somebody in, in a browser of its own. */
  const signIn = async (who) => {
    const [id, secret] = [code(), code()];
    assert.equal((await move(system(), "DeviceLink", id, "offer_for", { who, code: secret })).http, 200);
    return browser("device", null, { id, code: secret });
  };
  const ends = async (token) => { for (let i = 0; i < 100 && await reads(token) !== 401; i++) await new Promise((r) => setTimeout(r, 20)); return reads(token); };
  const [one, two, other] = [await signIn("p-bob"), await signIn("p-bob"), await signIn("p-cat")];
  for (const { token } of [one, two, other]) assert.equal(await reads(token), 200);
  const open = new WebSocket(`${stack.url.gateway.replace("http", "ws")}/apps/quicksilver/ws/Forge/-?token=${two.token}`);
  const closed = new Promise((done) => { open.onclose = ({ code: why }) => done(why); });
  await new Promise((done) => { open.onmessage = done; });

  assert.notEqual((await move(cat, "Person", "p-bob", "sign_out_everywhere")).http, 200, "it is nobody else's to do");
  assert.notEqual((await move(stack.token({ subject: "p-bob", agent: "a1", agentKind: "helper" }), "Person", "p-bob", "sign_out_everywhere")).http, 200, "nor their agent's");
  assert.equal(await reads(one.token), 200);
  assert.equal((await move(bob, "Person", "p-bob", "sign_out_everywhere")).http, 200);
  assert.equal(await closed, 1008);
  const whose = async ({ token, cookie }) => [await reads(token), (await browser("session", cookie)).subject];
  for (const both of [one, two]) {
    assert.equal(await ends(both.token), 401);
    assert.notEqual((await whose(both))[1], "p-bob");
  }
  assert.deepEqual(await whose(other), [200, "p-cat"]);

  // An owner does it for somebody, who can sign in again.
  const again = await signIn("p-bob");
  assert.deepEqual(await whose(again), [200, "p-bob"]);
  const owner = person((await read(system(), "Install", "main")).fields.owners[0]);
  assert.equal((await move(owner, "Person", "p-bob", "sign_out_everywhere")).http, 200);
  assert.equal(await ends(again.token), 401);

  const last = await signIn("p-bob");
  await stack.stop();
  stack = await startStack({ dataDir: dir, port: Number(process.env.QUICKSILVER_TEST_PORT ?? 18034), harness: "none", templates: dir, steward: false, tender: false });
  for (const { token } of [one, two, again]) assert.equal(await reads(token), 401);
  for (const [{ token }, who] of [[last, "p-bob"], [other, "p-cat"]]) assert.equal(await reads(token), 200, who);
});

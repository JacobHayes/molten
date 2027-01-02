// An app that is shared with people outside its forge (docs/sharing.md), on a real node and steward: who gets in, as what,
// and what is left of it when they are taken off, the app is put away, or its rules know no guests.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { startStack } from "../scripts/dev.mjs";
import { atNode, OWN_AT_NODE, peopleOf, shareOf } from "../system/address.mjs";

const source = readFileSync(resolve(import.meta.dirname, "../e2e/fixtures/topics/topics.blood"), "utf8");
const port = Number(process.env.QUICKSILVER_TEST_PORT ?? 18034);
const code = () => randomBytes(12).toString("hex");
const SHARE = shareOf("a1", "topics");
let stack, dir;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-sharing-"));
  stack = await startStack({ dataDir: join(dir, "data"), port, harness: "none" });
});
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

async function ask(token, method, path, body) {
  const headers = { Authorization: `Bearer ${token}`, ...(method === "GET" ? {} : { "Idempotency-Key": code() }) };
  const answer = await fetch(`${stack.url.node}${path}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  const text = await answer.text();
  let said = {};
  try { said = JSON.parse(text); } catch { /* a page */ }
  return { ...said, http: answer.status };
}
const own = (who, more) => stack.token({ subject: `p-${who}`, ...more });
const move = (token, record, id, name, input = {}) => ask(token, "POST", `${OWN_AT_NODE}/${record}('${id}')/App.${name}`, input);
const read = async (token, record, id) => ask(token, "GET", `${OWN_AT_NODE}/${record}('${id}')`);
const fine = (said) => { assert.equal(said.http, 200, JSON.stringify(said)); return said; };
/** The same of the app, as somebody with a token of the forge's tenant. */
const inApp = (who, method, path, body) => ask(stack.token({ subject: `p-${who}`, tenant: "a1" }), method, `${atNode("a1", "topics")}/${path}`, body);
const ids = async (who, record) => { const said = await inApp(who, "GET", `tdata/${record}`); return said.http === 200 ? said.rows.map((row) => row.id).sort() : "shut out"; };

async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
const ready = (is) => until(`its guests being ${is ? "let in" : "shut out"}`, async () => (await read(own("ada"), "Share", SHARE)).fields.ready === is);

test("only an admin shares an app, acting themselves, and only one whose rules know guests", async () => {
  fine(await move(own("ada"), "Install", "main", "claim", { setup_code: stack.ownerLink.split("#claim=")[1] }));
  fine(await move(own("ada"), "Forge", "a1", "found", { title: "Hayes house", name: "Ada" }));
  const invite = code();
  fine(await move(own("ada"), "Forge", "a1", "invite", { code: invite, role: "editor" }));
  fine(await move(own("bob"), "Forge", "a1", "join", { code: invite, name: "Bob" }));
  const deploy = (version) => ask(stack.builderToken("a1"), "POST", version ? `${atNode("a1", "topics")}/evolve` : "/tenants/a1/automatons", version ? { base_version: version, source } : source.replace(/^.*role\(guest\).*\n/gm, ""));
  fine(await deploy());
  await until("the app arriving", async () => (await read(own("ada"), "Forge", "a1")).fields.apps.includes("topics"));
  assert.notEqual((await move(own("ada"), "Forge", "a1", "share_app", { app: "topics" })).http, 200);
  fine(await deploy(1));
  await until("the forge knowing it has rules for guests", async () => (await read(own("ada"), "Forge", "a1")).fields.for_guests.includes("topics"));
  for (const token of [own("bob"), own("cat"), own("ada", { tenant: "a1", agent: "outside", agentKind: "builder" })]) assert.notEqual((await move(token, "Forge", "a1", "share_app", { app: "topics" })).http, 200);
  assert.notEqual((await move(own("ada"), "Share", SHARE, "open", { forge: "a1", app: "topics", title: "", by: "Ada" })).http, 200, "the forge alone opens one");
  fine(await move(own("ada"), "Forge", "a1", "share_app", { app: "topics" }));
  await ready(true);
});

test("a link lets one person in, once, and tells them of the app and who shared it alone", async () => {
  const link = code();
  for (const token of [own("bob"), own("cat"), own("ada", { tenant: "a1", agent: "outside", agentKind: "builder" })]) assert.notEqual((await move(token, "Share", SHARE, "offer", { code: link, whom: "" })).http, 200);
  fine(await move(own("ada"), "Share", SHARE, "offer", { code: link, whom: "Mia" }));
  assert.notEqual((await move(own("bob"), "Share", SHARE, "accept", { code: link, name: "Bob" })).http, 200, "who is in the forge has no use for it");
  assert.notEqual((await move(own("mia"), "Share", SHARE, "accept", { code: code(), name: "Mia" })).http, 200);
  fine(await move(own("mia"), "Share", SHARE, "accept", { code: link, name: "Mia" }));
  assert.notEqual((await move(own("cat"), "Share", SHARE, "accept", { code: link, name: "Cat" })).http, 200);
  const back = code();
  fine(await move(own("ada"), "Share", SHARE, "offer", { code: back, whom: "" }));
  fine(await move(own("ada"), "Share", SHARE, "take_back", { code: back }));
  assert.notEqual((await move(own("cat"), "Share", SHARE, "accept", { code: back, name: "Cat" })).http, 200);

  const mine = fine(await read(own("mia"), "Share", SHARE)).fields;
  assert.deepEqual([mine.app, mine.by, mine.people, mine.names, mine.links], ["topics", "Ada", undefined, undefined, undefined]);
  assert.deepEqual(fine(await read(own("bob"), "Share", SHARE)).fields.names, { "p-mia": "Mia" });
  assert.equal((await read(own("bob"), "Share", SHARE)).fields.links, undefined);
  for (const [record, id] of [["Share", SHARE], ["Forge", "a1"]]) assert.notEqual((await read(own("cat"), record, id)).http, 200);
  assert.notEqual((await read(own("mia"), "Forge", "a1")).http, 200, "a guest learns nothing of the forge");
});

test("a guest has the rows that the app's rules give them, by a topic that names them or a group that they are in", async () => {
  const put = async (who, record, id, name, input) => fine(await inApp(who, "POST", `${record}('${id}')/App.${name}`, input));
  for (const id of ["t1", "t2", "t3"]) {
    await put("ada", "Topic", id, "begin", { title: id });
    await put("ada", "Post", `in-${id}`, "write", { topic: id, text: id });
  }
  await put("ada", "Notice", "n1", "put_up", { text: "For whoever is in the app" });
  assert.deepEqual([await ids("mia", "Topic"), await ids("mia", "Post"), await ids("mia", "Notice")], [[], [], ["n1"]]);
  await put("ada", "Topic", "t1", "share", { people: ["p-mia"], group: null });
  await put("ada", "Group", "g1", "form", { people: ["p-mia"] });
  await put("ada", "Topic", "t2", "share", { people: [], group: "g1" });
  assert.deepEqual([await ids("mia", "Topic"), await ids("mia", "Post")], [["t1", "t2"], ["in-t1", "in-t2"]]);
  await put("mia", "Post", "hers", "write", { topic: "t2", text: "Hello" });
  assert.notEqual((await inApp("mia", "POST", "Post('no')/App.write", { topic: "t3", text: "Hello" })).http, 200);
  await put("ada", "Group", "g1", "form", { people: [] });
  assert.deepEqual(await ids("mia", "Post"), ["in-t1"]);
  assert.equal((await inApp("mia", "GET", "tdata/Group")).rows?.length ?? 0, 0);
  assert.equal(await ids("cat", "Notice"), "shut out", "whoever is on no list is not in the app, whatever its rules say of every person");
});

test("who was taken off, or whose app was put away, is out at their next request", async () => {
  fine(await move(own("ada"), "Forge", "a1", "put_away", { app: "topics" }));
  await until("the app closing", async () => (await ids("mia", "Notice")) === "shut out");
  await ready(false);
  fine(await move(own("ada"), "Forge", "a1", "bring_back", { app: "topics" }));
  await ready(true);
  assert.deepEqual(await ids("mia", "Notice"), ["n1"]);
  assert.notEqual((await move(own("bob"), "Share", SHARE, "remove", { who: "p-mia" })).http, 200);
  fine(await move(own("ada"), "Share", SHARE, "remove", { who: "p-mia" }));
  assert.equal(await ids("mia", "Notice"), "shut out");
  assert.deepEqual(Object.keys((await read(own("mia"), "Share", SHARE)).fields).filter((name) => ["app", "title", "by", "people"].includes(name)), [], "only that it changed is theirs to hear");
  fine(await move(own("ada"), "Share", SHARE, "let_in", { who: "p-mia", name: "Mia" }));
  assert.deepEqual(await ids("mia", "Topic"), ["t1"]);
  fine(await move(own("mia"), "Share", SHARE, "leave"));
  assert.equal(await ids("mia", "Notice"), "shut out");
});

test("what an app had as its people before it was shut to everybody else is its people still, and Quicksilver's own programs are let in", async () => {
  const steward = stack.token({ subject: "quicksilver-steward", roles: ["steward", "admin"] });
  const { grants } = fine(await ask(steward, "GET", `${atNode("a1", "topics")}/grants`));
  assert.ok(grants.some((grant) => grant.kind === "members" && grant.value === peopleOf("a1")));
  assert.deepEqual(await ids("bob", "Topic"), ["t1", "t2", "t3"]);
});

// Whether what the last release wrote is taken over by this code: a server of that release, as people downloaded it, gets
// two forges that have every stock app, and then this code starts on its records. The node holds the source that comes next
// against the one it has, so a template or Quicksilver's own automaton that would be refused on somebody's server is
// refused here. What the records hold is read again after it.
//
// The binary is got once for each release and kept with what else checkouts share. Without a network the newest that is kept does.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { gunzipSync } from "node:zlib";
import { newer } from "../cli/service.mjs";
import { call, kernelOf, keyOf, mint, root, SHARED } from "../cli/install.mjs";
import { startStack } from "../scripts/dev.mjs";
import { readTemplates } from "../steward/steward.mjs";
import { atNode, OWN_AT_NODE, shareOf } from "../system/address.mjs";

const RELEASES = "https://github.com/JacobHayes/quicksilver/releases";
const port = Number(process.env.QUICKSILVER_TEST_PORT ?? 18034);
const NODE = `http://127.0.0.1:${port + 1}`;
const FORGES = ["a1", "b2"];
const templates = readTemplates(join(root, "templates"));
const code = () => randomBytes(12).toString("hex");
let dir, data, old, stack;

/** The binary of a release, or null if that has none for this system (yet). */
async function binaryOf(tag) {
  const at = join(SHARED, "releases", tag);
  const file = join(at, "quicksilver");
  if (existsSync(file)) return file;
  const answer = await fetch(`${RELEASES}/download/${tag}/quicksilver-${process.platform}-${process.arch}.gz`);
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error(`the release ${tag} was not got: ${answer.status}`);
  mkdirSync(at, { recursive: true });
  const made = `${file}.${process.pid}`;
  writeFileSync(made, gunzipSync(Buffer.from(await answer.arrayBuffer())));
  chmodSync(made, 0o755);
  renameSync(made, file);
  for (const name of readdirSync(join(SHARED, "releases"))) { // another checkout may be at one a little older right now
    const other = join(SHARED, "releases", name);
    if (Date.now() - statSync(other).mtimeMs > 3 * 86_400_000) rmSync(other, { recursive: true, force: true });
  }
  return file;
}

/** The release before this code: the last tag behind it, or the last one published where the clone has no tags or that one is being built. */
async function releaseBefore() {
  try {
    const tag = execFileSync("git", ["-C", root, "describe", "--tags", "--abbrev=0", "--match", "v[0-9]*"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const file = await binaryOf(tag);
    if (file) return file;
  } catch { /* no tags, or no network */ }
  try {
    const { headers } = await fetch(`${RELEASES}/latest`, { redirect: "manual" });
    return await binaryOf(headers.get("location").split("/").at(-1));
  } catch (error) {
    const kept = existsSync(join(SHARED, "releases")) ? readdirSync(join(SHARED, "releases")).sort((a, b) => (newer(a.slice(1), b.slice(1)) ? -1 : 1)) : [];
    if (kept.length) return join(SHARED, "releases", kept[0], "quicksilver");
    throw error;
  }
}

async function until(what, look, ms = 60_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
const as = (who, tenant) => mint(keyOf({ data }), { subject: `p-${who}`, ...(tenant ? { tenant } : {}) });
const steward = () => mint(keyOf({ data }), { subject: "quicksilver-steward", roles: ["steward"] });
const fine = (said) => { assert.equal(said.status, 200, JSON.stringify(said.body)); return said.body; };
const own = async (token, record, id, name, input = {}) => fine(await call(NODE, token, "POST", `${OWN_AT_NODE}/${record}('${id}')/App.${name}`, input));
const forge = async (id) => fine(await call(NODE, steward(), "GET", `${OWN_AT_NODE}/Forge('${id}')`)).fields;

/** Something of each app that somebody can make by themselves: `[app, record, move, input]`. */
const THINGS = [
  ["agent", "Chat", "open", { title: "First" }],
  ["chores", "Chore", "add", { title: "Water the plants" }],
  ["files", "Folder", "add", { name: "Plans", parent: "" }],
  ["files", "File", "write", { name: "plan.md", folder: "", kind: "text/markdown", text: "# A plan" }],
  ["lunch", "Poll", "start", { question: "Where?", places: ["Here", "There"], voters: ["p-ada"], within: 3600 }],
  ["machines", "Host", "attach", { title: "Box", key: "a key that is long enough" }],
  ["notes", "Note", "write", { title: "One", body: "A note" }],
  ["notify", "Note", "send", { topic: "news", text: "Hello" }],
  ["polls", "Poll", "ask", { question: "Which?", options: ["This", "That"] }],
  ["tasks", "Task", "add", { title: "One more" }],
  ["triage", "Note", "add", { text: "It does not open" }],
];
const everything = async () => Object.fromEntries(await Promise.all(FORGES.flatMap((id) => [...new Set(THINGS.map(([app, record]) => `${app}/${record}`))].map(async (what) => {
  const [app, record] = what.split("/");
  return [`${id}/${what}`, fine(await call(NODE, as("ada", id), "GET", `${atNode(id, app)}/tdata/${record}`)).rows.map((row) => row.id).sort()];
}))));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-upgrade-"));
  data = join(dir, "data");
  const binary = await releaseBefore();
  const env = { HOME: join(dir, "home"), XDG_CACHE_HOME: join(binary, "../cache"), PATH: process.env.PATH };
  mkdirSync(env.HOME);
  old = spawn(binary, ["serve", "--data", data, "--port", String(port)], { env, stdio: ["ignore", "pipe", "pipe"] });
  const setup = await new Promise((done, failed) => {
    let said = "";
    for (const from of [old.stdout, old.stderr]) from.on("data", (chunk) => { said += chunk; const link = /#claim=(\w+)/.exec(said); if (link) done(link[1]); });
    old.once("exit", (status) => failed(new Error(`the release before ended (${status}): ${said}`)));
  });
  await own(as("ada"), "Install", "main", "claim", { setup_code: setup });
});
after(async () => {
  await stack?.stop();
  old?.kill("SIGTERM");
  if (old && old.exitCode === null) await new Promise((done) => old.once("exit", done));
  rmSync(dir, { recursive: true, force: true });
});

test("this code takes over what the last release wrote, with every app of every forge at its newest and nothing lost", async () => {
  await Promise.all(FORGES.map(async (id) => {
    await own(as("ada"), "Forge", id, "found", { title: id, name: "Ada" });
    await until(`the first apps of ${id}`, async () => (await forge(id)).apps.includes("agent"));
  }));
  // The steward lists the whole catalog before it gives a forge anything, so all that the release offers is in it now.
  const offered = fine(await call(NODE, steward(), "GET", `${OWN_AT_NODE}/tdata/Template?$top=100`)).rows.map((row) => row.id);
  await Promise.all(FORGES.map(async (id) => {
    // Those that work with no other first. A forge asks for a few at a time.
    for (const app of offered.toSorted((a, b) => (templates.get(a)?.needs.length ?? 0) - (templates.get(b)?.needs.length ?? 0))) {
      if (app in (await forge(id)).made) continue;
      await own(as("ada"), "Forge", id, "install", { template: app, wide: false });
      await until(`${app} in ${id}`, async () => app in (await forge(id)).made);
    }
    for (const [app, record, name, input] of THINGS) fine(await call(NODE, as("ada", id), "POST", `${atNode(id, app)}/${record}('one')/App.${name}`, input));
  }));
  // An app of a forge's own that somebody outside it is let into.
  const source = readFileSync(join(root, "e2e/fixtures/topics/topics.blood"), "utf8");
  fine(await call(NODE, mint(keyOf({ data }), { subject: "builder", tenant: "a1", agent: "builder", agentKind: "builder", roles: ["admin"] }), "POST", "/tenants/a1/automatons", source));
  await until("the app arriving", async () => (await forge("a1")).for_guests.includes("topics"));
  await own(as("ada"), "Forge", "a1", "share_app", { app: "topics" });
  const share = shareOf("a1", "topics"), link = code();
  await until("its guests being let in", async () => (await call(NODE, as("ada"), "GET", `${OWN_AT_NODE}/Share('${share}')`)).body.fields?.ready);
  await own(as("ada"), "Share", share, "offer", { code: link, whom: "Mia" });
  await own(as("mia"), "Share", share, "accept", { code: link, name: "Mia" });
  const guest = async () => (await call(NODE, as("mia", "a1"), "GET", `${atNode("a1", "topics")}/tdata/Topic`)).status;
  assert.equal(await guest(), 200);
  const had = await everything(), were = await forge("a1");
  old.kill("SIGTERM");
  await new Promise((done) => old.once("exit", done));

  stack = await startStack({ dataDir: data, port, harness: "none", tender: false }); // which is not through if Quicksilver's own automaton is refused
  const noted = join(data, "steward/kernel"), { built } = kernelOf();
  const behind = async () => fine(await call(NODE, steward(), "GET", `${OWN_AT_NODE}/Install('main')`)).fields.behind;
  const isNew = async () => (await Promise.all(FORGES.map(forge))).every(({ made }) => Object.entries(made).every(([app, is]) => !templates.has(app) || is === templates.get(app).made));
  // Another kernel reads every copy again after that, and then notes itself.
  await until("the steward going through every copy", async () => Object.keys(await behind()).length > 0 || ((await isNew()) && readFileSync(noted, "utf8").trim() === built));
  assert.deepEqual(await behind(), {}, "nothing was refused");
  assert.deepEqual(await everything(), had);
  assert.deepEqual((await forge("a1")).members, were.members);
  assert.equal(await guest(), 200);
});

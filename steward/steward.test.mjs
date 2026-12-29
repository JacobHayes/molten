// The catalog from a forge's asking to its own copy, on a real node, gateway and steward.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { SYSTEM, startStack } from "../scripts/dev.mjs";
import { outsideGuide } from "./steward.mjs";

const apps = resolve(import.meta.dirname, "../apps");
const port = Number(process.env.MOLTEN_TEST_PORT ?? 18034);
let stack, dir, templates;
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const start = async () => { stack = await startStack({ dataDir: join(dir, "data"), port, harness: "none", templates }); };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "molten-steward-"));
  // The templates of this test: two that come with Molten, and one that wants what those do not.
  templates = join(dir, "templates");
  for (const name of ["chores", "palette"]) cpSync(join(apps, name), join(templates, name), { recursive: true });
  mkdirSync(join(templates, "helper"));
  writeFileSync(join(templates, "helper/helper.blood"), readFileSync(join(apps, "chores/chores.blood"), "utf8").replace('name: "chores"', 'name: "helper"'));
  writeFileSync(join(templates, "helper/page.html"), "<!doctype html><title>Helper</title><p>helper, first</p>");
  writeFileSync(join(templates, "helper/ask.html"), "<!doctype html><title>Ask</title><p>ask, first</p>");
  writeFileSync(join(templates, "helper/app.json"), JSON.stringify({
    template: true, title: "Helper", summary: "Answers what a forge asks.", wide: true, fills: { slot: "ask", page: "ask" }, source: "helper.blood",
    pages: [{ name: null, file: "page.html" }, { name: "ask", title: "Ask", kind: "page", file: "ask.html" }],
  }));
  // A folder that says it is no template, and one that says nothing.
  mkdirSync(join(templates, "draft"));
  writeFileSync(join(templates, "draft/draft.blood"), readFileSync(join(apps, "chores/chores.blood"), "utf8").replace('name: "chores"', 'name: "draft"'));
  writeFileSync(join(templates, "draft/app.json"), JSON.stringify({ template: false, title: "Draft", source: "draft.blood", pages: [] }));
  mkdirSync(join(templates, "notes"));
  await start();
});
after(async () => {
  await stack?.stop();
  rmSync(dir, { recursive: true, force: true });
});

const person = (subject) => stack.token({ subject });
/** Somebody who may deploy an app, as an agent that works for an admin of its forge. */
const deployer = () => stack.token({ subject: "p-ada", roles: ["admin"] });
async function ask(token, method, path, body, app = SYSTEM, type) {
  const headers = { Authorization: `Bearer ${token}` };
  if (method !== "GET") headers["Idempotency-Key"] = code();
  if (type) headers["Content-Type"] = type;
  const answer = await fetch(`${stack.url.node}/automatons/${app}/${path}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  const text = await answer.text();
  let said = {};
  try { said = JSON.parse(text); } catch { /* a page */ }
  return { ...said, text, http: answer.status };
}
const move = (token, record, id, name, input = {}) => ask(token, "POST", `${record}('${id}')/App.${name}`, input);
const read = (token, record, id) => ask(token, "GET", `${record}('${id}')`);
const forge = async (id) => (await read(person("p-ada"), "Forge", id)).fields;

async function until(what, look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(50);
  }
}

/** Ask a forge for a template and wait for the steward's answer. */
async function install(id, template, wide = false) {
  const asked = await move(person("p-ada"), "Forge", id, "install", { template, wide });
  assert.equal(asked.http, 200, JSON.stringify(asked));
  return until(`the answer about ${template}`, async () => {
    const now = await forge(id);
    return template in now.wanted ? null : now;
  });
}

/** Every automaton on the node, with the version of its source and of each of its pages. */
async function automatons() {
  const status = await fetch(`${stack.url.node}/status`, { headers: { Authorization: `Bearer ${stack.token({ subject: "test", roles: ["system", "admin"] })}` } });
  assert.equal(status.status, 200);
  return Object.fromEntries((await status.json()).automatons.map((a) => [a.name, { version: a.version, surface: a.surface_version, pages: a.pages }]));
}
const pageOf = async (app, name) => (await ask(deployer(), "GET", name ? `surfaces/${name}` : "surface", undefined, app)).text;
const file = (path) => readFileSync(join(templates, path), "utf8");

let ada, bob;

test("a forge that is founded wants a template that is not there, and the want is answered with nothing", async () => {
  ada = person("p-ada");
  bob = person("p-bob");
  await move(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  await until("the owner's grant", async () => (await move(ada, "Forge", "a1", "found", { title: "Home", name: "Ada" })).http === 200);
  const invite = code();
  await move(ada, "Forge", "a1", "invite", { code: invite, role: "viewer" });
  await move(bob, "Forge", "a1", "join", { code: invite, name: "Bob" });
  const now = await until("the answer", async () => { const f = await forge("a1"); return Object.keys(f.wanted).length === 0 ? f : null; });
  assert.deepEqual(now.apps, []);
  assert.deepEqual(now.wide, []);
  assert.deepEqual(now.slots, {});
});

test("the catalog lists what is a template, with what it wants, and nothing else", async () => {
  const listed = await until("the catalog", async () => { const t = await read(ada, "Template", "helper"); return t.http === 200 && t.fields.title ? t.fields : null; });
  assert.equal(listed.title, "Helper");
  assert.equal(listed.wide, true);
  assert.equal(listed.fills, "ask=ask");
  assert.equal(listed.agent, true, "a template whose agent acts forge-wide has an agent");
  assert.equal((await read(ada, "Template", "chores")).fields.agent, false, "and one whose pages ask for no model run has none");
  assert.equal((await read(ada, "Template", "chores")).fields.fills, "");
  assert.ok(!(await read(ada, "Template", "draft")).fields?.title);
  const there = await automatons();
  assert.ok("helper" in there && "chores" in there && "palette" in there);
  assert.ok(!("draft" in there));
});

test("a forge gets what it wants as a copy of its own, with the template's pages, and its people are the copy's", async () => {
  const now = await install("a1", "chores");
  assert.deepEqual(now.apps, ["chores_a1"]);
  assert.equal(await pageOf("chores_a1", null), file("chores/page.html"));
  assert.equal(await pageOf("chores_a1", "glance"), file("chores/widget.html"));
  const glance = (await ask(deployer(), "GET", "surfaces", undefined, "chores_a1")).pages.find((p) => p.name === "glance");
  assert.equal(glance.kind, "widget");
  assert.equal(glance.title, JSON.parse(file("chores/app.json")).pages[1].title);

  await until("the forge's list reaching the copy", async () => (await ask(ada, "POST", "Chore('c1')/App.add", { title: "Bins" }, "chores_a1")).http === 200);
  assert.equal((await ask(bob, "GET", "Chore('c1')", undefined, "chores_a1")).fields.title, "Bins", "a viewer reads");
  assert.notEqual((await ask(bob, "POST", "Chore('c2')/App.add", { title: "Mine" }, "chores_a1")).http, 200, "and adds nothing");
  assert.notEqual((await ask(person("p-eve"), "GET", "Chore('c1')", undefined, "chores_a1")).http, 200, "somebody outside the forge reads nothing");
  for (const who of [ada, bob]) assert.notEqual((await ask(who, "GET", "Chore", undefined, "chores")).http, 200, "nobody has a role in the template itself");
});

test("two forges have a copy each, and what one keeps the other does not", async () => {
  await until("a second forge", async () => (await move(ada, "Forge", "b2", "found", { title: "Work", name: "Ada" })).http === 200);
  const now = await install("b2", "chores");
  assert.deepEqual(now.apps, ["chores_b2"]);
  assert.deepEqual((await forge("a1")).apps, ["chores_a1"]);
  await until("the forge's list reaching the copy", async () => (await ask(ada, "POST", "Chore('w1')/App.add", { title: "Report" }, "chores_b2")).http === 200);
  assert.equal((await ask(ada, "GET", "Chore('c1')", undefined, "chores_b2")).http, 404);
  assert.equal((await ask(ada, "GET", "Chore('w1')", undefined, "chores_a1")).http, 404);
  assert.notEqual((await ask(bob, "GET", "Chore('w1')", undefined, "chores_b2")).http, 200, "somebody of the other forge reads nothing here");
});

test("a copy's agent acts in every app only where the admin agreed, and it fills its slot only where nothing is there", async () => {
  const first = await install("a1", "helper", true);
  assert.ok(first.apps.includes("helper_a1"));
  assert.deepEqual(first.wide, ["helper_a1"]);
  assert.deepEqual(first.slots, { ask: "helper_a1/ask" });
  assert.equal(await pageOf("helper_a1", "ask"), file("helper/ask.html"));

  await move(ada, "Forge", "b2", "fill", { slot: "ask", with: "chores_b2/glance" });
  const second = await install("b2", "helper", false);
  assert.ok(second.apps.includes("helper_b2"));
  assert.deepEqual(second.wide, []);
  assert.deepEqual(second.slots, { ask: "chores_b2/glance" });
});

test("a want for what is no template is answered with nothing", async () => {
  const before = await automatons();
  for (const name of ["nope", "draft", "notes"]) {
    const now = await install("a1", name, true);
    assert.deepEqual(now.apps.sort(), ["chores_a1", "helper_a1"]);
    assert.deepEqual(now.wide, ["helper_a1"]);
  }
  assert.deepEqual(await automatons(), before);
});

test("asking again for what the forge has makes no other copy and changes nothing in the one it has", async () => {
  const before = await automatons();
  const now = await install("a1", "chores");
  assert.deepEqual(now.apps.sort(), ["chores_a1", "helper_a1"]);
  assert.deepEqual(await automatons(), before);
  assert.equal((await ask(ada, "GET", "Chore('c1')", undefined, "chores_a1")).fields.title, "Bins");
});

test("a name that was taken and never built, as after a fall in the middle, becomes the copy", async () => {
  const steward = stack.token({ subject: "molten-steward", roles: ["steward", "admin"] });
  assert.equal((await move(steward, "Forge", "a1", "built", { app: "palette_a1" })).http, 200);
  await until("the name being the forge's", async () => (await forge("a1")).apps.includes("palette_a1"));
  const now = await install("a1", "palette");
  assert.deepEqual(now.apps.sort(), ["chores_a1", "helper_a1", "palette_a1"]);
  assert.equal(await pageOf("palette_a1", null), file("palette/page.html"));
  await until("the forge's list reaching the copy", async () => (await ask(ada, "POST", "Theme('t1')/App.add", { title: "Moss", tokens: "{}" }, "palette_a1")).http === 200);
});

test("an app of the copy's name that somebody built is not taken for the copy", async () => {
  // Built outside any forge, under the name a copy for b2 would have.
  const built = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken()}`, "Idempotency-Key": code() }, body: file("chores/chores.blood").replace('name: "chores"', 'name: "palette_b2"') });
  assert.equal(built.status, 200);
  const before = await automatons();
  const now = await install("b2", "palette");
  assert.ok(!now.apps.includes("palette_b2"));
  assert.equal(now.adding, null);
  assert.deepEqual(await automatons(), before);
});

test("a name that an agent from outside took is the forge's app once the agent has built it, with the forge's people", async () => {
  // As the node sees an agent that came with a key for the whole forge: its person, and that it is an agent that builds.
  const agent = stack.token({ subject: "p-ada", agent: "outside", agentKind: "builder" });
  assert.equal((await move(agent, "Forge", "a1", "begin_app", { app: "errands" })).http, 200);
  await until("the name being the forge's", async () => (await forge("a1")).apps.includes("errands"));
  assert.notEqual((await ask(ada, "GET", "Chore", undefined, "errands")).http, 200, "there is no app of the name yet");
  const built = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${agent}`, "Idempotency-Key": code() }, body: file("chores/chores.blood").replace('name: "chores"', 'name: "errands"') });
  assert.equal(built.status, 200);
  await until("the forge's list reaching what the agent built", async () => (await ask(ada, "POST", "Chore('e1')/App.add", { title: "Post office" }, "errands")).http === 200);
  assert.equal((await ask(bob, "GET", "Chore('e1')", undefined, "errands")).fields.title, "Post office", "a viewer of the forge reads it");
  assert.equal((await ask(agent, "GET", "Guide('building')")).fields.text, outsideGuide(), "and such an agent reads how apps are built here");
  assert.equal((await move(ada, "Forge", "a1", "remove_app", { app: "errands" })).http, 200);
});

test("a name that no app on the node has is offered no longer, and an app that was deleted there leaves its forge", async () => {
  assert.equal((await move(ada, "Forge", "a1", "offer", { app: "no_such_app" })).http, 200);
  const told = await until("the forge saying that there is no such app", async () => { const now = await forge("a1"); return now.offered.includes("no_such_app") ? null : now; });
  assert.equal(told.refused, "no_such_app");
  assert.ok(told.refused_why.length > 0, "and it says why");
  assert.ok(told.offered.includes("errands"), "an app that is there stays on offer");

  const agent = stack.token({ subject: "p-ada", agent: "outside", agentKind: "builder" });
  await move(agent, "Forge", "a1", "begin_app", { app: "scrap" });
  await until("the name being the forge's", async () => (await forge("a1")).apps.includes("scrap"));
  const source = file("chores/chores.blood").replace('name: "chores"', 'name: "scrap"').replace("@temper.statement(", '@temper.statement("permit role(admin) on automaton delete")\n@temper.statement(');
  assert.equal((await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${agent}`, "Idempotency-Key": code() }, body: source })).status, 200);
  await until("the forge's list reaching it", async () => (await ask(ada, "GET", "Chore", undefined, "scrap")).http === 200);
  assert.equal((await fetch(`${stack.url.node}/automatons/scrap`, { method: "DELETE", headers: { Authorization: `Bearer ${deployer()}`, "Idempotency-Key": code() } })).status, 200);
  // The steward looks at a forge's lists when the forge changes.
  await move(ada, "Forge", "a1", "prefer", { connection: "" });
  const after = await until("the deleted app leaving the forge", async () => { const now = await forge("a1"); return now.apps.includes("scrap") ? null : now; });
  assert.ok(!after.offered.includes("scrap"));
  assert.ok(after.apps.includes("chores_a1"), "and every other app stays");
});

test("a start on what is there already makes and changes nothing", async () => {
  const before = { automatons: await automatons(), a1: await forge("a1"), b2: await forge("b2"), listed: (await read(ada, "Template", "helper")).fields };
  await stack.stop();
  await start();
  // The steward answers a want only after it has been through the catalog.
  await install("a1", "nope");
  assert.deepEqual(await automatons(), before.automatons);
  // Under another kernel every app is sent its source again, once. All of these read the same.
  const noted = join(dir, "data/steward/kernel");
  const kernel = await until("the kernel being noted", async () => existsSync(noted) && readFileSync(noted, "utf8"));
  await stack.stop();
  writeFileSync(noted, "another\n");
  await start();
  await until("the kernel being noted anew", async () => readFileSync(noted, "utf8") === kernel);
  assert.deepEqual(await automatons(), before.automatons);
  assert.deepEqual((await forge("a1")).apps, before.a1.apps);
  assert.deepEqual((await forge("b2")).apps, before.b2.apps);
  assert.deepEqual((await forge("a1")).slots, before.a1.slots);
  assert.deepEqual((await read(person("p-ada"), "Template", "helper")).fields, before.listed);
  assert.equal((await ask(person("p-ada"), "GET", "Chore('c1')", undefined, "chores_a1")).fields.title, "Bins");
  assert.notEqual((await ask(person("p-bob"), "POST", "Chore('c3')/App.add", { title: "Mine" }, "chores_a1")).http, 200);
});

test("when a template changes, a copy that is still the template's is brought along, and one that its forge changed is left", async () => {
  // In b2 somebody gave the copy a page of their own.
  const theirs = "<!doctype html><title>Ours</title><p>ours</p>";
  assert.equal((await ask(deployer(), "POST", "surface", theirs, "helper_b2", "text/html; charset=utf-8")).http, 200);
  await stack.stop();
  writeFileSync(join(templates, "helper/helper.blood"), file("helper/helper.blood").replace('summary: "', 'summary: "Second. '));
  writeFileSync(join(templates, "helper/ask.html"), "<!doctype html><title>Ask</title><p>ask, second</p>");
  const said = JSON.parse(file("helper/app.json"));
  writeFileSync(join(templates, "helper/app.json"), JSON.stringify({ ...said, summary: "Answers more." }));
  const before = await (async () => { await start(); await install("a1", "nope"); return automatons(); })();

  assert.equal((await read(person("p-ada"), "Template", "helper")).fields.summary, "Answers more.");
  assert.equal(await pageOf("helper", "ask"), file("helper/ask.html"));
  assert.equal(await pageOf("helper_a1", "ask"), file("helper/ask.html"));
  assert.equal(await pageOf("helper_a1", null), file("helper/page.html"));
  const sourceOf = async (app) => (await ask(deployer(), "GET", "versions", undefined, app)).versions.at(-1).source;
  assert.ok((await sourceOf("helper")).includes('summary: "Second. ') && (await sourceOf("helper_a1")).includes('summary: "Second. '), "the copy has the template's new source");
  assert.equal(before.helper_a1.version, before.helper.version);

  assert.equal(await pageOf("helper_b2", null), theirs);
  assert.notEqual(await pageOf("helper_b2", "ask"), file("helper/ask.html"));
  assert.equal(before.helper_b2.version, 1);
  // What a forge gets from now on is the template as it is now.
  assert.equal(before.chores_a1.version, 1, "a template that did not change moves no copy");
});

test("a template that works with another one works, in a forge's copy, with that forge's copy of it, and is still brought along", async () => {
  await stack.stop();
  for (const name of ["requests", "lunch"]) cpSync(join(apps, name), join(templates, name), { recursive: true });
  await start();
  await install("a1", "requests");
  await install("a1", "lunch");
  const sourceOf = async (app) => (await ask(deployer(), "GET", "versions", undefined, app)).versions.at(-1).source;
  assert.match(await sourceOf("lunch_a1"), /automaton: "requests_a1"/, "the copy sends to the forge's own Requests");
  assert.match(await sourceOf("lunch"), /automaton: "requests"/, "and the template to the template");

  await stack.stop();
  writeFileSync(join(templates, "lunch/lunch.blood"), file("lunch/lunch.blood").replace("2 to 8 places", "two to eight places"));
  await start();
  await install("a1", "nope");
  const now = await sourceOf("lunch_a1");
  assert.match(now, /two to eight places/, "the copy has the template's new source");
  assert.match(now, /automaton: "requests_a1"/, "and still sends to its forge's Requests");
});

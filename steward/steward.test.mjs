// The catalog from a forge's asking to its own copy, on a real node, gateway and steward.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { startStack } from "../scripts/dev.mjs";
import { atNode, providerOf, SYSTEM } from "../system/address.mjs";
import { outsideGuide } from "./outside.mjs";

const apps = resolve(import.meta.dirname, "../templates");
const port = Number(process.env.QUICKSILVER_TEST_PORT ?? 18034);
let stack, dir, templates;
const code = () => randomBytes(12).toString("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const start = async (more = {}) => { stack = await startStack({ dataDir: join(dir, "data"), port, harness: "none", templates, ...more }); };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "quicksilver-steward-"));
  // The templates of this test: two that come with Quicksilver, and one that wants what those do not.
  templates = join(dir, "templates");
  for (const name of ["chores", "palette"]) cpSync(join(apps, name), join(templates, name), { recursive: true });
  mkdirSync(join(templates, "helper"));
  writeFileSync(join(templates, "helper/helper.blood"), readFileSync(join(apps, "chores/chores.blood"), "utf8").replace('name: "chores"', 'name: "helper"'));
  writeFileSync(join(templates, "helper/page.html"), "<!doctype html><title>Helper</title><p>helper, first</p>");
  writeFileSync(join(templates, "helper/chat.html"), "<!doctype html><title>Chat</title><p>chat, first</p>");
  writeFileSync(join(templates, "helper/app.json"), JSON.stringify({
    template: true, title: "Helper", summary: "Answers what a forge asks.", wide: true, fills: { slot: "chat", page: "chat" }, source: "helper.blood",
    pages: [{ name: null, file: "page.html" }, { name: "chat", title: "Chat", kind: "page", file: "chat.html" }],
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

/** Somebody, by a token for Quicksilver's own records and one for the apps of each of the two forges. */
const person = (subject) => ({ "": stack.token({ subject }), a1: stack.token({ subject, tenant: "a1" }), b2: stack.token({ subject, tenant: "b2" }) });
/** An agent that builds in each forge, as `quicksilver forge token` makes one. */
const deployer = () => ({ a1: stack.builderToken("a1"), b2: stack.builderToken("b2") });
/** Ask an app as somebody. An app is said as `<forge>/<app>`, and Quicksilver's own automaton by its name. */
async function ask(who, method, path, body, app = SYSTEM, type) {
  const [forge, name] = app === SYSTEM ? ["", app] : app.split("/");
  const headers = { Authorization: `Bearer ${who[forge]}` };
  if (method !== "GET") headers["Idempotency-Key"] = code();
  if (type) headers["Content-Type"] = type;
  const answer = await fetch(`${stack.url.node}${atNode(forge, name)}${path && `/${path}`}`, { method, headers, body: typeof body === "string" ? body : body && JSON.stringify(body) });
  const text = await answer.text();
  let said = {};
  try { said = JSON.parse(text); } catch { /* a page */ }
  return { ...said, text, http: answer.status };
}
/** Deploy an app in a forge as an agent of somebody's, under another name than its source has. */
async function build(forge, source, name) {
  const answer = await fetch(`${stack.url.node}/tenants/${forge}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${deployer()[forge]}`, "Idempotency-Key": code() }, body: source.replace(/name: "[a-z]+"/, `name: "${name}"`) });
  return answer.status;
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
// (as the steward, whom every app lets in)
async function automatons() {
  const status = await fetch(`${stack.url.node}/status`, { headers: { Authorization: `Bearer ${stack.token({ subject: "quicksilver-steward", roles: ["system", "admin"] })}` } });
  assert.equal(status.status, 200);
  return Object.fromEntries((await status.json()).automatons.map((a) => [`${a.tenant}/${a.name}`, { version: a.version, surface: a.surface_version, pages: a.pages }]));
}
const pageOf = async (app, name) => (await ask(deployer(), "GET", name ? `surfaces/${name}` : "surface", undefined, app)).text;
const file = (path) => readFileSync(join(templates, path), "utf8");

let ada, bob;

test("a forge that is founded starts with the templates that say so, which here are none, and what is not in the catalog does not come", async () => {
  ada = person("p-ada");
  bob = person("p-bob");
  await move(ada, "Install", "main", "claim", { setup_code: new URL(stack.ownerLink).hash.split("=")[1] });
  assert.equal((await move(ada, "Forge", "a1", "found", { title: "Home", name: "Ada" })).http, 200);
  const invite = code();
  await move(ada, "Forge", "a1", "invite", { code: invite, role: "viewer" });
  await move(bob, "Forge", "a1", "join", { code: invite, name: "Bob" });
  const now = await install("a1", "nothing");
  assert.deepEqual(now.apps, []);
  assert.deepEqual(now.wide, []);
  assert.deepEqual(now.slots, {});
  assert.ok(now.trouble.length > 0, "and the forge is told why");
});

test("the catalog lists what is a template, with what it wants, and nothing else", async () => {
  const listed = await until("the catalog", async () => { const t = await read(ada, "Template", "helper"); return t.http === 200 && t.fields.title ? t.fields : null; });
  assert.equal(listed.title, "Helper");
  assert.equal(listed.wide, true);
  assert.equal(listed.fills, "chat=chat");
  assert.equal(listed.agent, true, "a template whose agent acts forge-wide has an agent");
  assert.equal((await read(ada, "Template", "chores")).fields.agent, false, "and one whose pages ask for no model run has none");
  assert.equal((await read(ada, "Template", "chores")).fields.fills, "");
  assert.ok(!(await read(ada, "Template", "draft")).fields?.title);
  assert.deepEqual(Object.keys(await automatons()).filter((name) => !name.startsWith("system/")), [], "and the node runs none of them before a forge wants one");
});

test("a forge gets what it wants as a copy of its own, with the template's pages, and its people are the copy's", async () => {
  const now = await install("a1", "chores");
  assert.deepEqual(now.apps, ["chores"]);
  assert.equal(await pageOf("a1/chores", null), file("chores/page.html"));
  assert.equal(await pageOf("a1/chores", "glance"), file("chores/widget.html"));
  const glance = (await ask(deployer(), "GET", "surfaces", undefined, "a1/chores")).pages.find((p) => p.name === "glance");
  assert.equal(glance.kind, "widget");
  assert.equal(glance.title, JSON.parse(file("chores/app.json")).pages[1].title);

  await until("the forge's list reaching the copy", async () => (await ask(ada, "POST", "Chore('c1')/App.add", { title: "Bins" }, "a1/chores")).http === 200);
  assert.equal((await ask(bob, "GET", "Chore('c1')", undefined, "a1/chores")).fields.title, "Bins", "a viewer reads");
  assert.notEqual((await ask(bob, "POST", "Chore('c2')/App.add", { title: "Mine" }, "a1/chores")).http, 200, "and adds nothing");
  assert.notEqual((await ask(person("p-eve"), "GET", "Chore('c1')", undefined, "a1/chores")).http, 200, "somebody outside the forge reads nothing");
});

test("two forges have a copy each, and what one keeps the other does not", async () => {
  await until("a second forge", async () => (await move(ada, "Forge", "b2", "found", { title: "Work", name: "Ada" })).http === 200);
  const now = await install("b2", "chores");
  assert.deepEqual(now.apps, ["chores"]);
  assert.deepEqual((await forge("a1")).apps, ["chores"]);
  await until("the forge's list reaching the copy", async () => (await ask(ada, "POST", "Chore('w1')/App.add", { title: "Report" }, "b2/chores")).http === 200);
  assert.equal((await ask(ada, "GET", "Chore('c1')", undefined, "b2/chores")).http, 404);
  assert.equal((await ask(ada, "GET", "Chore('w1')", undefined, "a1/chores")).http, 404);
  assert.notEqual((await ask(bob, "GET", "Chore('w1')", undefined, "b2/chores")).http, 200, "somebody of the other forge reads nothing here");
});

test("a copy's agent acts in every app only where the admin agreed, and it fills its slot only where nothing is there", async () => {
  const first = await install("a1", "helper", true);
  assert.ok(first.apps.includes("helper"));
  assert.deepEqual(first.wide, ["helper"]);
  assert.deepEqual(first.slots, { chat: "helper/chat" });
  assert.equal(await pageOf("a1/helper", "chat"), file("helper/chat.html"));

  await move(ada, "Forge", "b2", "fill", { slot: "chat", with: "chores/glance" });
  const second = await install("b2", "helper", false);
  assert.ok(second.apps.includes("helper"));
  assert.deepEqual(second.wide, []);
  assert.deepEqual(second.slots, { chat: "chores/glance" });
});

test("a want for what is no template is answered with nothing", async () => {
  const before = await automatons();
  for (const name of ["nope", "draft", "notes"]) {
    const now = await install("a1", name, true);
    assert.deepEqual(now.apps.sort(), ["chores", "helper"]);
    assert.deepEqual(now.wide, ["helper"]);
  }
  assert.deepEqual(await automatons(), before);
});

test("asking again for what the forge has makes no other copy and changes nothing in the one it has", async () => {
  const before = await automatons();
  const now = await install("a1", "chores");
  assert.deepEqual(now.apps.sort(), ["chores", "helper"]);
  assert.deepEqual(await automatons(), before);
  assert.equal((await ask(ada, "GET", "Chore('c1')", undefined, "a1/chores")).fields.title, "Bins");
});

test("a copy that is on the node and that its forge does not know of, as after a fall in the middle, becomes the copy", async () => {
  await stack.stop();
  await start({ steward: false });
  assert.equal(await build("a1", file("palette/palette.blood"), "palette"), 200);
  await move(ada, "Forge", "a1", "install", { template: "palette", wide: false });
  await stack.stop();
  await start();
  const now = await until("the answer", async () => { const f = await forge("a1"); return "palette" in f.wanted ? null : f; });
  assert.equal(now.trouble, "");
  assert.deepEqual(now.apps.sort(), ["chores", "helper", "palette"]);
  assert.equal(await pageOf("a1/palette", null), file("palette/page.html"));
  await until("the forge's list reaching the copy", async () => (await ask(ada, "POST", "Theme('t1')/App.add", { title: "Moss", tokens: "{}" }, "a1/palette")).http === 200);
});

test("an app of the copy's name that somebody built is not taken for the copy", async () => {
  assert.equal(await build("b2", file("chores/chores.blood"), "palette"), 200);
  await until("the app arriving", async () => (await forge("b2")).apps.includes("palette"));
  const before = await automatons();
  const now = await install("b2", "palette");
  assert.ok(now.trouble.length > 0);
  assert.deepEqual(await automatons(), before);
});

test("what an agent builds in a forge is the forge's app by itself, with the forge's people, and of no other forge", async () => {
  assert.equal(await build("a1", file("chores/chores.blood"), "errands"), 200);
  await until("the forge having it", async () => (await forge("a1")).apps.includes("errands"));
  assert.equal((await ask(ada, "POST", "Chore('e1')/App.add", { title: "Post office" }, "a1/errands")).http, 200, "once the forge says that it has the app, its people are in it");
  assert.equal((await ask(bob, "GET", "Chore('e1')", undefined, "a1/errands")).fields.title, "Post office", "a viewer of the forge reads it");
  assert.ok(!(await forge("b2")).apps.includes("errands"));
  // As the node sees an agent that came with a key for the whole forge: its person, and that it is an agent that
  // builds.
  const agent = { "": stack.token({ subject: "p-ada", tenant: "a1", agent: "outside", agentKind: "builder" }) };
  assert.equal((await ask(agent, "GET", "Guide('building')")).fields.text, outsideGuide(), "and such an agent reads how apps are built here");
});

test("a forge knows which sizes its apps' widgets are made for, as each page says it now", async () => {
  const sizes = async (app) => (await forge("a1")).widgets[app];
  assert.ok((await sizes("chores")).glance.length > 0, "a copy's as soon as it has the copy");
  const glance = (content, kind = "widget") => ask(deployer(), "POST", `surfaces/glance?title=Errands&kind=${kind}`, `<!doctype html><html><head><meta content="${content}" name="quicksilver-widget"></head></html>`, "a1/errands", "text/html; charset=utf-8");
  for (const [content, is] of [["small, large", ["small", "large"]], ["Medium huge medium", ["medium"]], ["huge", undefined]]) {
    assert.equal((await glance(content)).http, 200);
    await until(`the sizes "${content}"`, async () => String((await sizes("errands"))?.glance) === String(is));
  }
  await glance("large");
  await until("one size", async () => (await sizes("errands"))?.glance);
  await glance("large", "page");
  await until("a page that is no widget having none", async () => !(await sizes("errands")));
});

test("an app may have any name that the node takes, that of Quicksilver's own automaton too, and gives its people nothing of Quicksilver's", async () => {
  for (const name of [SYSTEM, "quicksilver", "system", "constructor"]) {
    assert.equal(await build("a1", file("chores/chores.blood"), name), 200, name);
    await until(`${name} arriving`, async () => (await forge("a1")).apps.includes(name));
    assert.equal((await ask(ada, "POST", "Chore('n1')/App.add", { title: name }, `a1/${name}`)).http, 200);
    assert.equal((await ask(bob, "GET", "Chore('n1')", undefined, `a1/${name}`)).fields.title, name, "the forge's people are in it");
  }
  const grants = await ask({ "": stack.token({ subject: "test", roles: ["system", "admin"] }) }, "GET", "grants");
  assert.equal(grants.http, 200);
  assert.ok(!grants.text.includes("Forge/a1"), "the forge's list was given to nothing of Quicksilver's own");
  for (const name of ["Lunch", "_lunch", "2lunch", "lunch-club", "l".repeat(65)]) assert.notEqual(await build("a1", file("chores/chores.blood"), name), 200, `${name} is no name, and whoever builds it hears so`);
});

test("an app that an admin puts away is closed to the forge's people until it is brought back, with what it had", async () => {
  const seen = async (who = bob) => (await ask(who, "GET", "Chore('e1')", undefined, "a1/errands")).http;
  assert.equal((await move(ada, "Forge", "a1", "put_away", { app: "errands" })).http, 200);
  await until("the app closing", async () => (await seen()) !== 200 && (await seen(ada)) !== 200);
  await sleep(1000);
  assert.ok(!(await forge("a1")).apps.includes("errands"), "it does not arrive again");
  assert.equal((await move(ada, "Forge", "a1", "bring_back", { app: "errands" })).http, 200);
  await until("the app opening", async () => (await seen()) === 200);
});

test("an app is used for what its source says that it provides once an admin picks it, and no longer when it is put away or its next version says so no more", async () => {
  const says = (...what) => file("chores/chores.blood").replace("\n@temper.automaton(", `\n// @quicksilver.provides("nothing")\n@quicksilver.provides(${what.map((one) => `"${one}"`).join(", ")})\n@temper.automaton(`);
  const used = async () => { const { providers, offers } = await forge("a1"); return { providers, offers }; };
  assert.equal(await build("a1", says("files", "letters"), "cabinet"), 200);
  await until("the cabinet being used", async () => (await forge("a1")).apps.includes("cabinet"));
  assert.deepEqual(await used(), { providers: {}, offers: { cabinet: ["files", "letters"] } }, "that it was built has it used for nothing, though nothing else is");
  for (const what of ["files", "letters"]) assert.equal((await move(ada, "Forge", "a1", "provide", { what, app: "cabinet" })).http, 200);
  assert.equal(await build("a1", says("files"), "drawer"), 200);
  await until("the drawer arriving", async () => (await forge("a1")).apps.includes("drawer"));
  assert.equal((await used()).providers.files, "cabinet", "what is used stays so");
  assert.notEqual((await move(bob, "Forge", "a1", "provide", { what: "files", app: "drawer" })).http, 200);
  assert.notEqual((await move(ada, "Forge", "a1", "provide", { what: "letters", app: "drawer" })).http, 200, "and nothing is used for what it does not say");
  assert.equal((await move(ada, "Forge", "a1", "provide", { what: "files", app: "drawer" })).http, 200);
  assert.deepEqual((await used()).providers, { files: "drawer", letters: "cabinet" });
  await move(ada, "Forge", "a1", "put_away", { app: "drawer" });
  assert.equal(providerOf(await forge("a1"), "files"), "", "one that is put away is used for nothing, and no other takes its place by itself");
  await move(ada, "Forge", "a1", "bring_back", { app: "drawer" });
  assert.equal(providerOf(await forge("a1"), "files"), "drawer");
  const plain = file("chores/chores.blood").replace('name: "chores"', 'name: "cabinet"');
  assert.equal((await ask(deployer(), "POST", "evolve", { base_version: 1, source: plain }, "a1/cabinet")).http, 200);
  await until("the cabinet being used for nothing", async () => !("letters" in (await used()).providers));
  await move(ada, "Forge", "a1", "put_away", { app: "drawer" });
});

test("an app that was deleted at the node leaves its forge", async () => {
  assert.equal(await build("a1", file("chores/chores.blood").replace("@temper.statement(", '@temper.statement("permit role(admin) on automaton delete")\n@temper.statement('), "scrap"), 200);
  await until("the forge having it", async () => (await forge("a1")).apps.includes("scrap"));
  assert.equal((await ask(deployer(), "DELETE", "", undefined, "a1/scrap")).http, 200);
  const after = await until("the deleted app leaving the forge", async () => { const now = await forge("a1"); return now.apps.includes("scrap") ? null : now; });
  assert.ok(after.apps.includes("chores"), "and every other app stays");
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
  assert.equal((await ask(person("p-ada"), "GET", "Chore('c1')", undefined, "a1/chores")).fields.title, "Bins");
  assert.notEqual((await ask(person("p-bob"), "POST", "Chore('c3')/App.add", { title: "Mine" }, "a1/chores")).http, 200);
});

test("when a template changes, a copy that is still the template's is brought along, and one that its forge changed is left", async () => {
  // In b2 somebody gave the copy a page of their own.
  const theirs = "<!doctype html><title>Ours</title><p>ours</p>";
  assert.equal((await ask(deployer(), "POST", "surface", theirs, "b2/helper", "text/html; charset=utf-8")).http, 200);
  await stack.stop();
  writeFileSync(join(templates, "helper/helper.blood"), file("helper/helper.blood").replace('summary: "', 'summary: "Second. '));
  writeFileSync(join(templates, "helper/talk.html"), "<!doctype html><title>Talk</title><p>talk, second</p>");
  const said = JSON.parse(file("helper/app.json"));
  writeFileSync(join(templates, "helper/app.json"), JSON.stringify({ ...said, summary: "Answers more.", fills: { slot: "talk", page: "talk" }, pages: said.pages.map((p) => (p.name === "chat" ? { name: "talk", title: "Talk", kind: "page", file: "talk.html" } : p)) }));
  const before = await (async () => { await start(); await install("a1", "nope"); return automatons(); })();

  assert.equal((await read(person("p-ada"), "Template", "helper")).fields.summary, "Answers more.");
  assert.equal(await pageOf("a1/helper", "talk"), file("helper/talk.html"));
  assert.deepEqual((await forge("a1")).slots, { talk: "helper/talk" }, "a slot that showed a page which is no more shows what the template fills now");
  assert.deepEqual((await forge("b2")).slots, { chat: "chores/glance" });
  assert.equal(await pageOf("a1/helper", null), file("helper/page.html"));
  const sourceOf = async (app) => (await ask(deployer(), "GET", "versions", undefined, app)).versions.at(-1).source;
  assert.equal(await sourceOf("a1/helper"), file("helper/helper.blood"), "the copy has the template's new source");
  assert.equal(before["a1/helper"].version, 2);

  assert.equal(await pageOf("b2/helper", null), theirs);
  assert.equal(await pageOf("b2/helper", "chat"), file("helper/chat.html"));
  assert.equal(before["b2/helper"].version, 1);
  // What a forge gets from now on is the template as it is now.
  assert.equal(before["a1/chores"].version, 1, "a template that did not change moves no copy");
});

test("a template that works with another one is made once the forge has that one, and is still brought along", async () => {
  await stack.stop();
  for (const name of ["requests", "lunch"]) cpSync(join(apps, name), join(templates, name), { recursive: true });
  await start();
  const without = await install("a1", "lunch");
  assert.ok(without.trouble.length > 0 && !without.apps.includes("lunch"), "the forge is told what is missing");
  await install("a1", "requests");
  const now = await install("a1", "lunch");
  assert.ok(now.trouble === "" && now.apps.includes("lunch"));

  await stack.stop();
  writeFileSync(join(templates, "lunch/lunch.blood"), file("lunch/lunch.blood").replace("2 to 8 places", "two to eight places"));
  await start();
  await install("a1", "nope");
  assert.equal((await ask(deployer(), "GET", "versions", undefined, "a1/lunch")).versions.at(-1).source, file("lunch/lunch.blood"), "the copy has the template's new source");
});

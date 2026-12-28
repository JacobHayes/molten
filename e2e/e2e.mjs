// The whole of Molten, from a fresh install, in real browsers without a head. The model is stood in for by
// `stub-harness.mjs`, which uses the agent's real tools, so each run does the same. The agent app and the installer
// of templates are stood in for too: `fixtures/helper` is the least an app needs to fill the ask slot, put on the
// node from outside as the owner's own agent would, and the check says what the installer would say.
//
//   An owner claims the install and makes a forge. Nothing answers questions there until an app fills the ask slot
//   and somebody has connected a model: the key is sealed in the browser, and the runner alone opens it. A second
//   person joins by invite with only a name, has no provider until the owner lends hers and an admin picks it, and
//   then asks too. The agent builds an app, which appears as it is built. Each sees the other's moves and that they
//   are here. What a role does not allow is refused, for a person and for the agent acting for them, and the
//   agent's refused move waits for somebody who may make it. A role that changes counts at the next request, with
//   the same token. People leave and are removed, forges are made, an app is taken out and put back, a page fills
//   the home slot, a template is asked for with its agent's reach agreed to, and a phone signs in by a device
//   link. Agents from outside come with a key that their person gave them.
//
// Screenshots go to MOLTEN_SHOTS, or `.molten/e2e/`.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BUILT_IN, compile } from "../shell/js/theme.js";
import { ask, asked, asking, connectModel, file, invite, menu, open, root, start } from "./lib.mjs";

const shots = process.env.MOLTEN_SHOTS ?? join(root, ".molten/e2e");
mkdirSync(shots, { recursive: true });
const { stack, stop, node, deploy, asSteward, person, record } = await start(Number(process.env.MOLTEN_E2E_PORT ?? 18044));
const step = (text) => console.log(`ok  ${text}`);

const pageOf = (page) => page.frameLocator("main.stage iframe");
const widget = (page) => page.frameLocator('[data-widget="chores/glance"] iframe');
const hereNow = (page) => page.locator(".person[data-here]");
const openApp = async (page, app = "chores") => {
  await open(page);
  await page.locator(`[data-app="${app}"]`).getByRole("link", { name: "Open" }).click();
};
/** The frame of the app's own page that a person has open, to run something in as that page. */
const stage = async (page) => (await page.locator("main.stage iframe").elementHandle()).contentFrame();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, look, ms = 15_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`${what} did not happen`);
    await sleep(100);
  }
}
async function joins(link, name) {
  const page = await person();
  await page.goto(link);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await page.locator(".person", { hasText: `${name} (you)` }).waitFor();
  return page;
}
/** A person's own token for an app, as their browser gets it, and what the gateway says of it. */
const tokenOf = async (page, app) => {
  const answer = await page.context().request.post(`${stack.url.gateway}/auth/token`, { data: { app } });
  return { status: answer.status(), ...(await answer.json().catch(() => ({}))) };
};
/** Have a person give an agent of their own a key, and read from the settings they are shown how it is used. */
async function agentOf(page, name) {
  await open(page, "settings");
  await page.getByLabel("What the agent is called").fill(name);
  await page.getByRole("button", { name: "Make a key" }).click();
  const { url, headers } = JSON.parse(await page.getByLabel("MCP settings").inputValue()).mcpServers.molten;
  let calls = 0;
  /** One tool call of that agent, from outside. Answers the HTTP status, and whether the tool did what was asked. */
  return async (tool, args) => {
    const answer = await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++calls, method: "tools/call", params: { name: tool, arguments: args } }) });
    const said = await answer.json().catch(() => null);
    return { status: answer.status, ok: answer.ok && said?.result?.isError !== true, text: said?.result?.content?.map((c) => c.text).join("\n") ?? JSON.stringify(said) };
  };
}
/** The colour a theme has for something, as a browser says a colour. */
const shade = (theme, scheme, name) => {
  const hex = compile(theme)[scheme][name];
  return `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
};
/** Wait until a page's frame, or the shell around it, is drawn with what a theme says. */
async function wears(what, where, theme, scheme) {
  const read = () => where.locator("body").evaluate((body) => `${getComputedStyle(body).color} ${getComputedStyle(body).fontFamily.split(",")[0].replaceAll('"', "")}`);
  const want = `${shade(theme, scheme, "color-text")} ${compile(theme)[scheme]["font-body"].split(",")[0].replaceAll('"', "")}`;
  for (let i = 0; i < 100 && (await read()) !== want; i++) await sleep(50);
  assert.equal(await read(), want, what);
}
const checkAdmin = () => stack.token({ subject: "p-check", roles: ["admin"] });

try {
  // ---- The owner
  assert.ok(stack.ownerLink, "a fresh install prints its owner link");
  const ada = await person();
  // What the shell asks the node for and is told is not there. No app is asked for records it does not keep.
  const strays = [];
  ada.on("response", (answer) => { if (answer.status() === 404 && /\/tdata\/Theme\b/.test(answer.url())) strays.push(answer.url()); });
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Hayes house");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator(".person", { hasText: "Ada" }).waitFor();
  const forge = new URL(ada.url()).hash.split("/")[2];
  step("the owner link makes its opener the owner, who makes a forge");

  const late = await person();
  await late.goto(stack.ownerLink);
  await late.getByLabel("Your name").fill("Mallory");
  await late.getByRole("button", { name: "Set up" }).click();
  await late.getByRole("alert").waitFor();
  await late.context().close();
  step("the owner link works once");

  // ---- Nothing fills the ask slot yet
  await ada.locator("[data-ask-hint]").waitFor();
  assert.equal(await ada.locator("[data-slot-ask]").count(), 0, "the shell has no agent of its own");
  await ada.locator("[data-ask-hint]").getByRole("link").click();
  await ada.locator('main[data-screen="manage"]').waitFor();
  // A new forge wants the agent app. With no installer here it stays wanted, and that is shown.
  await ada.locator('[data-template="agent"][data-state="wanted"]').waitFor();
  await asSteward("Template", "agent", "list", { title: "Agent", summary: "Ask for things, and have apps built.", wide: true, fills: "ask=ask" });
  await asSteward("Template", "notes", "list", { title: "Field notes", summary: "Notes that an agent files for you.", wide: true, fills: "" });
  await ada.locator('[data-template="agent"][data-state="wanted"]', { hasText: "Agent" }).waitFor();
  step("an admin with nothing in the ask slot is pointed to Manage, where the forge's wanted app shows as on its way");

  // The app that fills the slot comes in from outside, as the install's owner may have it, under the name that a
  // forge's copy of a template has.
  const agentApp = await deploy({
    source: file("e2e/fixtures/helper/helper.blood"), name: `agent_${forge}`,
    pages: [{ name: "ask", title: "Ask", kind: "widget", html: file("e2e/fixtures/helper/ask.html") }, { name: "front", title: "Front", kind: "page", html: file("e2e/fixtures/helper/front.html") }],
  });
  await ada.getByLabel("An app deployed from outside, by name").fill(agentApp);
  await ada.getByRole("button", { name: "Offer" }).click();
  await ada.getByRole("button", { name: "Add Agent" }).click();
  const agentRow = ada.locator(`[data-app-row="${agentApp}"]`);
  await agentRow.waitFor();
  assert.match(await agentRow.innerText(), /^Agent\b/, "a forge's copy of a template is called as the template is");
  await ada.locator(`[data-slot-pick="ask"] option[value="${agentApp}/ask"]`).waitFor({ state: "attached" });
  await ada.locator('[data-slot-pick="ask"]').selectOption(`${agentApp}/ask`);
  await asking(ada).getByLabel("Ask the agent").waitFor();
  await asSteward("Forge", forge, "installed", { template: "agent", app: "", fills: "", with: "" });
  await ada.locator('[data-template="agent"][data-state="installed"]').waitFor();
  await open(ada);
  assert.equal(await ada.locator("[data-ask-hint]").count(), 0);
  await ada.locator(`[data-app="${agentApp}"]`, { hasText: "Agent" }).getByRole("link", { name: "Front" }).waitFor();
  assert.equal(await ada.locator(`[data-widget="${agentApp}/ask"]`).count(), 0, "the page in the ask slot is not a tile on the home screen as well");
  step("an admin puts a page of one of the forge's apps in the ask slot, and it is at the foot of the screen");

  // ---- A provider connection
  const unpaid = await ask(ada, "Who pays?");
  assert.equal(await unpaid.getAttribute("data-status"), "Failed", "a run without a provider fails");
  await asking(ada).locator("body[data-connected=false]").waitFor();
  await asking(ada).getByRole("button", { name: "Connect one" }).click();
  await ada.locator('main[data-screen="settings"]').waitFor();
  assert.equal(await ada.locator("[data-pays]").getAttribute("data-pays"), "");
  const add = ada.locator('[data-models="add"]');
  await add.getByLabel("Provider").selectOption({ label: "OpenRouter" });
  assert.equal(await add.getByLabel("Base address").inputValue(), "https://openrouter.ai/api/v1", "a provider that is picked says where it is");
  // The stand-in calls no provider, so it is given no address to look up.
  await add.getByLabel("Base address").fill("");
  const adasKey = await connectModel(ada, { title: "Ada's key", model: "stub-1", key: "adas-secret" });
  assert.equal(await adasKey.getAttribute("data-checked"), "ok", "the runner tried the connection, and says that it works");
  const connection = await adasKey.getAttribute("data-connection");
  assert.equal(await ada.locator("[data-pays]").getAttribute("data-pays"), connection, "and it is what pays for her next run");
  assert.equal(await add.getByLabel("Key").inputValue(), "", "the key is gone from the field");
  const kept = await ada.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML]));
  assert.ok(!kept.includes("adas-secret"), "and from everything the page keeps");
  const record = await ada.evaluate(async (id) => {
    const { token } = await (await fetch("/auth/session", { method: "POST" })).json();
    return (await fetch(`/api/automatons/molten_system/tdata/Connection('${id}')`, { headers: { Authorization: `Bearer ${token}` } })).text();
  }, connection);
  assert.ok(record.includes("Ada's key") && !record.includes("adas-secret") && !JSON.parse(record).fields.sealed, "its owner reads the connection back, without the key and without the sealed text");
  await ask(ada, "Remember for later that the heron stands in the reeds by the old mill pond until the evening comes, and that the boat is moored on the far side");
  const paid = await ask(ada, "Who pays?");
  assert.match(await paid.locator(".reply").innerText(), /stub-1.*adas-secret/, "the runner opened what the browser sealed");
  await ada.screenshot({ path: join(shots, "settings.png"), fullPage: true });

  await ada.getByLabel("Model of Ada's key").selectOption("stub-2");
  await adasKey.locator('option[value="stub-2"][selected]').waitFor({ state: "attached" });
  await adasKey.and(ada.locator('[data-checked="ok"]')).waitFor();
  assert.match(await (await ask(ada, "Who pays?")).locator(".reply").innerText(), /stub-2/, "the model that is picked from those the provider lists is the one that answers");
  const wrong = await connectModel(ada, { title: "Mistyped", model: "stub-1", key: "a key that is wrong" });
  assert.equal(await wrong.getAttribute("data-checked"), "no", "a connection that does not work says so");
  await ada.getByRole("button", { name: "Remove Mistyped" }).click();
  await wrong.waitFor({ state: "detached" });
  assert.equal(await ada.locator("[data-host-note]").count(), 0);
  await ada.locator('[data-models="add"]').getByRole("button", { name: "Claude Code" }).click();
  await ada.locator('[data-host-note="claude-code"]').waitFor();
  assert.equal(await ada.locator('[data-models="add"]').getByLabel("Key").count(), 0, "a kind that runs on the host takes no key, and says whose sign-in it uses");
  step("a model is connected in the shell's settings: the key is sealed in the browser, the runner opens it, and its models are picked from");

  const told = await asked(ada, "Slowly now: what did I ask before?");
  await told.and(asking(ada).locator('[data-status="Running"]')).locator(".reply:not(:empty)").waitFor();
  const partial = await told.locator(".reply").innerText();
  await told.and(asking(ada).locator('[data-status="Done"]')).waitFor();
  const whole = await told.locator(".reply").innerText();
  assert.ok(whole.length > partial.length && whole.startsWith(partial.slice(0, 20)), "an answer is shown while it is written");
  assert.deepEqual(JSON.parse(await asking(ada).locator("body").getAttribute("data-looking")), { app: null, page: null });
  step("what is asked through the slot is answered in it, as the model writes");

  // ---- The agent builds an app
  await open(ada);
  const narrow = await ask(ada, "Build us a chores app");
  assert.equal(await narrow.getAttribute("data-status"), "Done");
  assert.equal(await ada.locator('[data-app="chores"]').count(), 0, "an app's agent builds nothing until an admin lets it act in the forge");
  await open(ada, "manage");
  await ada.getByLabel("Let the agent of Agent act in every app of this forge").check();
  await ada.locator(`[data-app-row="${agentApp}"][data-wide]`).waitFor();
  assert.ok(Number(await agentRow.locator("[data-used]").getAttribute("data-used")) > 0, "what an app's runs used is counted for it");
  await open(ada);
  const built = await ask(ada, "Build us a chores app");
  assert.equal(await built.locator('.steps li[data-outcome="ok"]').count(), 3, `the run says what the agent did: ${await built.innerText()}`);
  await ada.locator('[data-app="chores"]').waitFor();
  await widget(ada).getByText("chores to do").waitFor();
  assert.equal((await fetch(`${stack.url.gateway}/apps/chores/ui/`)).status, 404, "a private app has no page for a stranger");
  step("once an admin lets its agent act forge-wide, the owner asks for an app, and it is on the home screen with its widget, for the forge alone");

  // ---- A second person
  const bo = await joins(await invite(ada, "viewer"), "Bo");
  await bo.locator('[data-app="chores"]').waitFor();
  await widget(bo).getByText("chores to do").waitFor();
  step("a second browser joins by the invite link with only a name, and sees the app");

  assert.equal(await ada.locator('[data-manage="invites"] .link input').count(), 0, "an invite that was used is no longer on offer");
  await open(ada);
  for (const page of [ada, bo]) {
    await hereNow(page).filter({ hasText: "Ada" }).waitFor();
    await hereNow(page).filter({ hasText: "Bo" }).waitFor();
  }
  step("each sees that both are here");

  // ---- Whose connection pays
  assert.equal(await (await ask(bo, "Who pays?")).getAttribute("data-status"), "Failed", "nobody's connection pays for somebody else");
  await open(bo, "settings");
  assert.equal(await bo.locator("[data-pays]").getAttribute("data-pays"), "");
  assert.equal(await bo.locator("[data-share-pick]").count(), 0, "only an admin picks what the forge shares");
  assert.equal(await bo.locator('[data-models="add"]').getByRole("button", { name: "Claude Code" }).count(), 0, "and only the install's owner is offered a kind that runs on the host");
  await open(ada, "settings");
  await ada.getByLabel("Let this forge use Ada's key").check();
  await ada.locator(`[data-share-pick] option[value="${connection}"]`).waitFor({ state: "attached" });
  assert.equal(await bo.locator("[data-pays]").getAttribute("data-pays"), "", "lending alone shares nothing");
  await ada.locator("[data-share-pick]").selectOption(connection);
  await bo.locator(`[data-pays="${connection}"]:not([data-pays-own])`).waitFor();
  assert.match(await (await ask(bo, "Who pays?")).locator(".reply").innerText(), /adas-secret/, "once an admin picks a lent connection, it pays for whoever has none");
  assert.equal(await bo.locator("[data-connection]").count(), 0, "which does not make it theirs to change");
  step("somebody without a provider is refused, until the owner of a connection lends it and an admin picks it for the forge");

  // ---- What the forge looks like
  const { graticule, ember } = BUILT_IN;
  await open(bo);
  await wears("a forge starts in the default theme", widget(bo), graticule, "light");
  await open(ada, "manage");
  await ada.getByLabel("Theme of this forge").selectOption({ label: ember.title });
  await wears("somebody else who is there sees the forge's new theme in a widget, without a reload", widget(bo), ember, "light");
  await wears("and in the shell around it", bo, ember, "light");
  await wears("and in what fills the ask slot", asking(bo), ember, "light");
  await menu(bo);
  assert.equal(await bo.getByLabel("Theme of this forge").count(), 0, "a viewer is not offered the forge's theme");
  assert.equal(await bo.getByRole("link", { name: "Manage this forge" }).count(), 0, "nor a way to manage it");
  await bo.getByRole("button", { name: "Dark" }).click();
  await wears("somebody who wants it dark has it dark", widget(bo), ember, "dark");
  await bo.getByLabel("Theme for you").selectOption({ label: graticule.title });
  await wears("and in a theme of their own", widget(bo), graticule, "dark");
  await open(ada);
  await wears("which is theirs alone", widget(ada), ember, "light");
  step("an admin picks a theme for the forge and every open frame changes with the shell; one person picks their own");

  assert.equal(await (await ask(ada, "Build us a palette app")).getAttribute("data-status"), "Done");
  await openApp(ada, "palette");
  // One value is fine and one is an address, which no theme may hold.
  const moss = { tokens: { "color-text": "#12301f", "font-body": "Georgia, serif", "color-ground": "url(https://example.invalid/x)" } };
  await pageOf(ada).getByLabel("What it is called").fill("Moss");
  await pageOf(ada).getByLabel("Its values, as JSON").fill(JSON.stringify(moss));
  await pageOf(ada).getByRole("button", { name: "Keep it" }).click();
  await pageOf(ada).locator('li[data-theme="Moss"]:not([data-pending])').waitFor();
  await open(ada, "manage");
  await ada.locator('[data-theme-pick] option', { hasText: "Moss (Palette)" }).first().waitFor({ state: "attached" });
  await ada.getByLabel("Theme of this forge").selectOption({ label: "Moss (Palette)" });
  await wears("a theme that an app keeps is the forge's once an admin picks it", asking(ada), moss, "light");
  assert.equal(await ada.evaluate(() => getComputedStyle(document.body).backgroundColor), shade(graticule, "light", "color-ground"), "what is not a plain value never reaches the screen");
  await ada.locator('[data-manage="look"] [data-theme-left-out]').waitFor();
  await ada.getByRole("button", { name: "Remove Palette" }).click();
  await wears("and when the app leaves the forge, so does its theme", asking(ada), graticule, "light");

  // A theme that the forge keeps for itself, in its own record.
  const dusk = { tokens: { "color-text": "#2a1d3c", "font-body": "Georgia, serif" } };
  await ada.locator('[data-manage="look"] details.more > summary').click();
  await ada.locator('[data-manage="look"]').getByLabel("What it is called").fill("Dusk");
  await ada.locator('[data-manage="look"]').getByLabel("Its values, as JSON").fill(JSON.stringify(dusk));
  await ada.locator('[data-manage="look"]').getByRole("button", { name: "Keep it" }).click();
  await ada.locator('[data-manage="look"] li[data-theme]', { hasText: "Dusk" }).waitFor();
  await ada.getByLabel("Theme of this forge").selectOption({ label: "Dusk" });
  await wears("a theme that an admin wrote for the forge is the forge's", asking(ada), dusk, "light");
  await bo.getByLabel("Theme for you").selectOption({ index: 0 });
  await bo.getByRole("button", { name: "As my device" }).click();
  await wears("and everyone's in it", widget(bo), dusk, "light");
  const stranger = await person();
  await stranger.goto(`${stack.url.gateway}/apps/molten/ui/`);
  await stranger.getByText("Nothing here yet").waitFor();
  const outside = await stranger.evaluate(async (id) => {
    const { token } = await (await fetch("/auth/session", { method: "POST" })).json();
    const get = (path) => fetch(`/api/automatons/molten_system/tdata/${path}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.status);
    return { forge: await get(`Forge('${id}')`), themes: await get("Theme") };
  }, forge);
  await stranger.context().close();
  assert.ok(outside.forge !== 200 && outside.themes !== 200, `nobody outside the forge reads the themes it keeps: ${JSON.stringify(outside)}`);
  await ada.getByRole("button", { name: "Let go of Dusk" }).click();
  await wears("until it is let go, and the default is back", widget(bo), graticule, "light");
  await menu(bo);
  await bo.getByLabel("You", { exact: true }).click();
  assert.deepEqual(strays, [], "no app was asked for themes that it does not keep");
  step("an app offers themes as records and a forge keeps its own, an admin picks one, and only its plain values are used");

  // ---- Moves, by hand and through the agent
  await openApp(ada);
  await (await ask(ada, 'Add "Take out the bins"')).locator('.steps li[data-outcome="ok"]').waitFor();
  assert.deepEqual(JSON.parse(await asking(ada).locator("body").getAttribute("data-looking")), { app: "chores", page: null }, "the page in the slot is told what the person has open");
  await pageOf(ada).locator('li[data-chore="Take out the bins"]').waitFor();
  await widget(bo).locator('li[data-chore="Take out the bins"]').waitFor();
  step("a chore that the owner has the agent add shows in her page and in the viewer's widget, without a reload");

  await openApp(bo);
  await pageOf(bo).locator('li[data-chore="Take out the bins"]').waitFor();
  assert.equal(await pageOf(bo).getByLabel("A new chore").isVisible(), false, "a viewer is offered no way to add");
  const tried = await (await stage(bo)).evaluate(() => molten.move("Chore", molten.newId(), "add", { title: "Sneaked in" }).then(() => "made", (error) => error.status));
  assert.equal(tried, 403, "the node refuses a viewer the move that an admin just made");
  const denied = await ask(bo, 'Add "Feed the cat"');
  await denied.locator('.steps li[data-outcome="refused"][data-ask]').waitFor();
  const strayed = await ask(bo, "Look into molten_system");
  await strayed.locator('.steps li[data-outcome="refused"]').waitFor();
  const reached = await (await stage(bo)).evaluate(async () => {
    const outcome = async (work) => { try { return await work(); } catch { return "blocked"; } };
    return {
      session: await outcome(async () => (await fetch("/auth/session", { method: "POST" })).ok),
      shell: await outcome(() => parent.document.title),
      storage: await outcome(() => localStorage.length),
    };
  });
  assert.deepEqual(reached, { session: "blocked", shell: "blocked", storage: "blocked" }, "a page reaches neither the sign-in nor the shell");
  assert.equal(await pageOf(ada).locator("li").count(), 1, "and nothing was added");
  const bos = (await tokenOf(bo, "chores")).token;
  const asBo = (path, init = {}) => fetch(`${stack.url.node}${path}`, { ...init, headers: { Authorization: `Bearer ${bos}`, ...init.headers } }).then((r) => r.status);
  assert.equal(await asBo("/automatons/chores/Chore"), 200);
  assert.notEqual(await asBo("/automatons/molten_system/Forge"), 200, "the node itself has a token for one app find no other, whoever asks it");
  step("a viewer is refused a move, and so is the agent acting for them, which is shown; no agent or token reaches beyond its app");

  // ---- What the agent was refused, put to somebody who may
  await open(bo);
  assert.equal(await bo.locator("[data-asks]").count(), 0);
  await open(ada);
  const waits = ada.locator("[data-asks] li", { hasText: "Bo" });
  await waits.waitFor();
  await ada.screenshot({ path: join(shots, "approval.png") });
  await waits.getByRole("button", { name: "Do it" }).click();
  await ada.locator("[data-asks]").waitFor({ state: "detached" });
  await widget(bo).locator('li[data-chore="Feed the cat"]').waitFor();
  const log = (await node(checkAdmin(), "GET", "/automatons/chores/Chore")).body;
  assert.equal(log.rows.filter((r) => r.fields.title === "Feed the cat").length, 1, "and it was done once");
  step("the move the agent was refused waits for somebody in the forge who may make it, and is made as them when they say yes");

  // ---- Roles, given and taken away
  await openApp(bo);
  await pageOf(bo).getByRole("button", { name: "Finish Take out the bins" }).and(pageOf(bo).locator(":disabled")).waitFor();
  const finish = (id) => asBo(`/automatons/chores/Chore('${id}')/App.finish`, { method: "POST", headers: { "Idempotency-Key": `k${Date.now()}` } });
  const cat = log.rows.find((r) => r.fields.title === "Feed the cat").id;
  assert.equal(await finish(cat), 403);
  await open(ada, "manage");
  await ada.getByLabel("Role of Bo").selectOption("participant");
  await pageOf(bo).getByRole("button", { name: "Finish Take out the bins" }).and(pageOf(bo).locator(":enabled")).click();
  await openApp(ada);
  await pageOf(ada).locator('li[data-status="Done"]', { hasText: "Bo" }).waitFor();
  assert.equal(await finish(cat), 200, "a token says nothing of a role: the same one does what its holder's new role lets them");
  step("promoted to participant, the second person finishes a chore in the page they had open, and the owner sees who did it");

  await open(ada, "manage");
  await ada.getByLabel("Role of Bo").selectOption("viewer");
  await pageOf(bo).getByRole("button", { name: "Reopen Take out the bins" }).and(pageOf(bo).locator(":disabled")).waitFor();
  assert.equal(await asBo(`/automatons/chores/Chore('${cat}')/App.reopen`, { method: "POST", headers: { "Idempotency-Key": `k${Date.now()}` } }), 403, "and a role that is taken away is gone with the next request");
  assert.equal((await tokenOf(bo, "chores")).role, "viewer", "the gateway still says the role, for showing it");
  step("a role that is taken away is gone with the next request, and the open page shows it within moments");

  // ---- Leaving and being removed
  await open(bo);
  await menu(bo);
  await bo.getByRole("button", { name: "Leave Hayes house" }).click();
  await bo.getByText("Nothing here yet").waitFor();
  await ada.locator('[data-manage="people"] li', { hasText: "Bo" }).waitFor({ state: "detached" });
  assert.equal((await tokenOf(bo, "chores")).status, 403, "whoever left gets no token for the forge's apps");
  assert.notEqual(await asBo("/automatons/chores/Chore"), 200, "and the one they hold reads nothing more");
  step("somebody leaves a forge, and is out of it on both screens and at the node");

  const cy = await joins(await invite(ada, "editor"), "Cy");
  await widget(cy).locator("body").waitFor();

  // ---- Agents from outside, each with a key that its person gave it
  const cys = await agentOf(cy, "Cy's laptop");
  const stamped = await cys("use_app", { app: "chores", thing: "Chore", move: "add", input: { title: "Buy stamps" }, why: "Cy asked for it." });
  assert.ok(stamped.ok, `an editor's agent adds a chore: ${stamped.text}`);
  await open(ada);
  await widget(ada).locator('li[data-chore="Buy stamps"]').waitFor();
  const repaged = await cys("set_app_interface", { app: "chores", files: { "index.html": "<p>Mine now</p>" }, why: "Trying." });
  assert.equal(repaged.ok, false, "an editor's agent changes no more of the app than an editor may");
  assert.equal((await cys("inspect_app", { app: "molten_system" })).ok, false, "and reaches nothing but the apps its key is for");

  const adas = await agentOf(ada, "Ada's desktop");
  const surface = async () => (await node(checkAdmin(), "GET", "/automatons/chores/surfaces")).body.surface_version;
  const before = await surface();
  const paged = await adas("set_app_interface", { app: "chores", files: { "index.html": file("apps/chores/page.html") }, why: "The same page, put there from outside." });
  assert.ok(paged.ok, `an admin's agent changes the app: ${paged.text}`);
  assert.ok(await surface() > before, "and the app has a new version of its page");
  step("agents from outside use and change an app over the gateway's /mcp, each with its person's role and for that forge's apps alone");

  await ada.locator("[data-connect] li", { hasText: "Ada's desktop" }).getByRole("button", { name: "Take back" }).click();
  await ada.locator("[data-connect] li", { hasText: "Ada's desktop" }).waitFor({ state: "detached" });
  assert.equal((await adas("inspect_app", { app: "chores" })).status, 401, "a key that was taken back is good no more");

  await open(cy);
  await open(ada, "manage");
  await ada.getByRole("button", { name: "Remove Cy" }).click();
  await cy.getByText("Nothing here yet").waitFor();
  const gone = await cys("use_app", { app: "chores", thing: "Chore", move: "add", input: { title: "Left behind" }, why: "Trying after removal." });
  assert.equal(gone.ok, false, `the key of somebody who was removed does nothing with its very next call: ${gone.text}`);
  const stamps = (await node(checkAdmin(), "GET", "/automatons/chores/Chore")).body.rows.map((r) => r.fields.title);
  assert.ok(stamps.includes("Buy stamps") && !stamps.includes("Left behind"));
  await cy.context().close();
  step("somebody who is removed loses the forge without a reload, and their agent's key with it; a key that is taken back is refused");

  // ---- A name that an app outside the forge has already
  await deploy({ source: file("apps/palette/palette.blood"), name: "ledger" });
  await open(ada);
  const squat = await ask(ada, "Build an app called ledger");
  assert.equal(await squat.locator('.steps li[data-outcome="ok"]').count(), 0, `the agent built nothing: ${await squat.innerText()}`);
  assert.equal(await ada.locator('[data-app="ledger"]').count(), 0, "the forge does not get an app that was somebody's already");
  assert.equal((await tokenOf(ada, "ledger")).status, 403, "and nobody in it gets a token for it");
  const fresh = await ask(ada, "Build an app called errands");
  await fresh.locator('.steps li[data-outcome="ok"]').waitFor();
  assert.equal((await tokenOf(ada, "errands")).status, 200, "an app that the agent built is the forge's once it is built");
  await ada.locator('[data-app="errands"]').waitFor();
  await open(ada, "manage");
  await ada.getByRole("button", { name: "Remove Errands" }).click();
  await ada.locator('[data-app-row="errands"]').waitFor({ state: "detached" });
  step("an agent builds under no name that an app outside the forge has, and what it builds is the forge's from then on");

  // ---- Apps, slots and the catalog
  await ada.getByRole("button", { name: "Remove Chores" }).click();
  await ada.locator('[data-app-row="chores"]').waitFor({ state: "detached" });
  await ada.getByRole("button", { name: "Add Chores" }).click();
  await ada.locator('[data-app-row="chores"]').waitFor();
  await open(ada);
  await widget(ada).locator('li[data-chore="Buy stamps"]').waitFor();
  step("an app that is taken out of a forge is offered back to it, and added again");

  await open(ada, "manage");
  await ada.locator('[data-slot-pick="home"]').selectOption(`${agentApp}/front`);
  await open(ada);
  const front = ada.frameLocator("[data-slot-home] iframe");
  await front.locator('body[data-kind="home"]').getByRole("heading", { name: "Hayes house" }).waitFor();
  assert.equal(await ada.locator("[data-people], [data-widgets], [data-app]").count(), 0, "a page in the home slot is there in place of the shell's people, widgets and apps");
  await ada.getByLabel("You", { exact: true }).waitFor();
  await asking(ada).getByLabel("Ask the agent").waitFor();
  await ada.screenshot({ path: join(shots, "home-slot.png") });
  await open(ada, "manage");
  await ada.locator('[data-slot-pick="home"]').selectOption("");
  await ada.locator('[data-slot-pick="ask"]').selectOption("");
  await open(ada);
  await ada.locator("[data-people]").waitFor();
  await ada.locator("[data-ask-hint]").waitFor();
  assert.equal(await ada.locator("[data-slot-ask]").count(), 0, "and a slot that is emptied is empty");
  await ada.locator(`[data-widget="${agentApp}/ask"]`).waitFor();
  const dee = await joins(await invite(ada, "viewer"), "Dee");
  await dee.locator('[data-app="chores"]').waitFor();
  assert.equal(await dee.locator("[data-ask-hint], [data-slot-ask]").count(), 0, "somebody who could put nothing in the ask slot is told nothing about it");
  await dee.context().close();
  await open(ada, "manage");
  await ada.locator('[data-slot-pick="ask"]').selectOption(`${agentApp}/ask`);
  await asking(ada).getByLabel("Ask the agent").waitFor();
  step("a page of one of the forge's apps fills the home slot while the bar and the ask slot stay, and a slot is emptied again");

  const notes = ada.locator('[data-template="notes"]');
  await notes.getByRole("button", { name: "Install Field notes" }).click();
  await sleep(300);
  assert.equal(await notes.getAttribute("data-state"), "offered", "a template whose agent would act forge-wide is not asked for without the admin's yes to that");
  await notes.getByRole("checkbox").check();
  await notes.getByRole("button", { name: "Install Field notes" }).click();
  await ada.locator('[data-template="notes"][data-state="wanted"]').waitFor();
  const wanted = (await node(stack.token({ subject: "molten-steward", roles: ["steward"] }), "GET", `/automatons/molten_system/Forge('${forge}')`)).body.fields.wanted;
  assert.deepEqual(wanted, { notes: true }, "the forge wants the template, with its agent's reach agreed to");
  await ada.screenshot({ path: join(shots, "manage.png"), fullPage: true });
  step("an admin asks for a copy of a template from the catalog, and says yes to its agent's reach in so many words");

  // ---- Pictures, and the owner's phone
  await openApp(ada);
  for (const title of ["Water the plants", "Fold the laundry"]) {
    await pageOf(ada).getByLabel("A new chore").fill(title);
    await pageOf(ada).getByRole("button", { name: "Add" }).click();
    await pageOf(ada).locator(`li[data-chore="${title}"]:not([data-pending])`).waitFor();
  }
  await ada.screenshot({ path: join(shots, "app-page.png") });
  await open(ada);
  await widget(ada).locator('li[data-chore="Fold the laundry"]').waitFor();
  await ada.screenshot({ path: join(shots, "home.png") });

  await menu(ada);
  await ada.getByRole("button", { name: "Sign in another device" }).click();
  const link = await ada.locator(".menu .link input").inputValue();
  const phone = await person({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
  await phone.goto(link);
  await phone.locator(".person", { hasText: "Ada (you)" }).waitFor();
  await widget(phone).locator('li[data-chore="Fold the laundry"]').waitFor();
  await asking(phone).locator("li[data-run]").first().waitFor();
  await phone.screenshot({ path: join(shots, "phone-home.png") });
  await openApp(phone);
  await pageOf(phone).locator('li[data-chore="Fold the laundry"]').waitFor();
  await phone.screenshot({ path: join(shots, "phone-app-page.png") });
  await open(phone, "settings");
  await phone.locator(`[data-pays="${connection}"]`).waitFor();
  await phone.screenshot({ path: join(shots, "phone-settings.png"), fullPage: true });
  const other = await person();
  await other.goto(link);
  await other.getByText("Nothing here yet").waitFor();
  await other.context().close();
  step("a device link signs a phone in as the same person, once, with her connection and what she asked the agent");

  await menu(ada);
  await ada.getByLabel("A new forge").fill("Trip to Lisbon");
  await ada.getByRole("button", { name: "Make it" }).click();
  await ada.getByRole("combobox", { name: "Forge" }).waitFor();
  assert.equal(await ada.getByRole("combobox", { name: "Forge" }).locator("option:checked").textContent(), "Trip to Lisbon");
  assert.equal(await ada.locator('[data-app="chores"]').count(), 0, "a new forge starts with no apps");
  await open(ada, "settings");
  assert.equal(await ada.locator("[data-pays]").getAttribute("data-pays"), "", "and with no connection: one is set up for one forge");
  step("the owner makes a second forge and is in it");

  for (const page of [ada, phone]) assert.deepEqual(page.failures.map(String), [], "no page threw anything");
  console.log(`\nAll of it works. Screenshots are in ${shots}`);
} catch (error) {
  console.error(`\nIt failed. What each page showed is in ${await record(shots, error).catch(() => "nothing: it could not be written")}`);
  throw error;
} finally {
  await stop();
}

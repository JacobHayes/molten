// The whole of Molten, from a fresh install, in real browsers without a head. The model is stood in for by
// `stub-harness.mjs`, which uses the agent's real tools, so each run does the same. Everything else is what runs
// for real: the steward installs the Agent app into each new forge, and that app's page is what is written to.
//
//   An owner claims the install and makes a forge, which has the Agent app at the foot of its screens a moment
//   later. It says that no provider is connected until somebody connects one: the key is sealed in the browser,
//   and the runner alone opens it. A second person joins by invite with only a name, has no provider until the
//   owner lends hers and an admin picks it, and then writes too. The agent builds an app, which appears as it is
//   built. Each sees the other's moves and that they are here. What a role does not allow is refused, for a person
//   and for the agent acting for them, and the agent's refused move waits for somebody who may make it. A role
//   that changes counts at the next request, with the same token. People leave and are removed, forges are made,
//   an app is put away and brought back, an admin installs another app from the catalog with its agent's reach agreed
//   to and has its pages fill the chat slot and the home slot instead, and a phone signs in by a device link. Agents
//   from outside come with a key that their person gave them. Two forges have an app of the same name, and neither
//   its records nor an agent's key for one of them reach the other. And what the shell does for every page: a place in
//   the address that Back, a reload and another page's link all find, what a page keeps for the tab, a count on
//   its tile and on the bar's inbox, the clipboard and a download, and a page put up again where it was.
//
// What the Agent app does inside its own page (chats, sharing, rich replies) is `apps/agent/e2e.mjs`'s.
// `fixtures/helper` is a second, small app that can fill the slots, offered by the catalog of this stack alone.
//
// Pictures of a failure go to MOLTEN_SHOTS, or `.molten/e2e/`. Nothing is written elsewhere.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OUTBOUND } from "../cli/install.mjs";
import { BUILT_IN, compile } from "../shell/js/theme.js";
import { atGateway, atNode, atPages, OWN_AT_GATEWAY, OWN_AT_NODE } from "../system/address.mjs";
import { chat, chatBox, sent, chatBar, askForgeKey, connectModel, file, forgeAgent, forgeIn, inView, invite, menu, noForge, noProvider, open, outsideAgent, root, start, steps, wayToConnect } from "./lib.mjs";

const shots = process.env.MOLTEN_SHOTS ?? join(root, ".molten/e2e");
mkdirSync(shots, { recursive: true });
const { stack, stop, node, deploy, person, record, data } = await start(Number(process.env.MOLTEN_E2E_PORT ?? 18050), { templates: [join(root, "e2e/fixtures/helper")] });
const step = (text) => console.log(`ok  ${text}`);

const pageOf = (page) => page.frameLocator("main.stage iframe");
const widget = (page) => page.frameLocator('[data-widget="chores/glance"] iframe');
const hereNow = (page) => page.locator(".person[data-here]");
const openApp = async (page, app = "chores") => {
  await open(page);
  await page.locator(`[data-app="${app}"]`).getByRole("link", { name: "Open" }).click();
};
/** The frame of a page that a person has on screen, to run something in as that page. */
const frameOf = async (page, selector) => (await page.locator(selector).elementHandle()).contentFrame();
const stage = (page) => frameOf(page, "main.stage iframe");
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
/** A person's own token for an app of a forge, as their browser gets it, and what the gateway says of it. */
const tokenOf = async (page, tenant, app) => {
  const answer = await page.context().request.post(`${stack.url.gateway}/auth/token`, { data: { tenant, app } });
  return { status: answer.status(), ...(await answer.json().catch(() => ({}))) };
};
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
/** Read one of Molten's own records with the sign-in of a page's browser, or make a move on it with `input`. */
const own = (page, path, input) => page.evaluate(async ([url, input]) => {
  const { token } = await (await fetch("/auth/session", { method: "POST" })).json();
  const answer = await fetch(url, { method: input ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, ...(input ? { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() } : {}) }, body: input && JSON.stringify(input) });
  return { status: answer.status, text: await answer.text() };
}, [`${OWN_AT_GATEWAY}/tdata/${path}`, input]);
/** A forge as somebody in it reads it. */
const forgeOf = async (page, id) => JSON.parse((await own(page, `Forge('${id}')`)).text).fields;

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
  const forge = forgeIn(ada);
  /** Somebody who is an admin of every app of the forge, and in none of its lists. */
  const checkAdmin = () => stack.token({ subject: "p-check", roles: ["admin"], tenant: forge });
  step("the owner link makes its opener the owner, who makes a forge");

  const late = await person();
  await late.goto(stack.ownerLink);
  await late.getByLabel("Your name").fill("Mallory");
  await late.getByRole("button", { name: "Set up" }).click();
  await late.getByRole("alert").waitFor();
  await late.context().close();
  step("the owner link works once");

  // ---- The Agent app, which a new forge has without anybody asking
  await ada.locator(`[data-slot-chat="agent"]`).waitFor();
  assert.equal(await ada.locator("[data-chat-hint]").count(), 0, "nobody is pointed to Manage for an agent that is there");
  assert.equal(await ada.locator(`[data-widget^="agent/"]`).count(), 0, "the page in the chat slot is not a tile on the home screen as well");
  await ada.locator(`[data-app="agent"]`, { hasText: "Agent" }).getByRole("link", { name: "Open" }).waitFor();
  // Manage by its bare address, as the menu leads to it, is its first part and not all of them.
  await (await menu(ada)).getByRole("link", { name: "Manage this forge" }).click();
  await ada.locator('main[data-screen="manage"][data-section="people"] [data-manage="people"]').waitFor();
  assert.equal(await ada.locator('[data-manage="apps"], [data-manage="look"], [data-manage="secrets"]').count(), 0, "the other parts are a tab away, and not under this one");
  assert.deepEqual(await ada.locator('nav.parts [aria-current="page"]').evaluateAll((all) => all.map((a) => a.dataset.part)), ["people"], "the tab of the part that is shown is the current one");
  await ada.locator('nav.parts [data-part="all"]').click();
  await ada.locator('main[data-screen="manage"][data-section=""] [data-manage="secrets"]').waitFor();
  await open(ada, "manage", "apps");
  await ada.locator('[data-template="agent"][data-state="installed"]').waitFor();
  const agentRow = ada.locator(`[data-app-row="agent"]`);
  assert.match(await agentRow.innerText(), /^Agent\b/, "an app that came from the catalog is called as it is there");
  await ada.locator(`[data-app-row="agent"][data-wide]`).waitFor();
  assert.equal(await ada.locator('[data-slot-pick="chat"]').inputValue(), `agent/chat`);
  step("a new forge has the Agent app at the foot of its screens, installed by the steward and trusted to act forge-wide");

  // ---- A provider connection
  await open(ada);
  await noProvider(ada).waitFor();
  assert.equal(await chatBox(ada).count(), 0, "nothing is written where nothing would pay for it");
  await noProvider(ada).locator("[data-connect]").click();
  await ada.locator('main[data-screen="settings"]').waitFor();
  assert.equal(await ada.locator("[data-pays]").getAttribute("data-pays"), "");
  // What the browser sends while the key is typed and kept: the key itself is in none of it.
  const wire = [];
  ada.on("request", (request) => wire.push(`${request.url()} ${request.postData() ?? ""}`));
  ada.on("websocket", (socket) => socket.on("framesent", (frame) => wire.push(String(frame.payload))));
  const adasKey = await connectModel(ada, { title: "Ada's key", model: "stub-1", key: "adas-secret" });
  assert.equal(await adasKey.getAttribute("data-checked"), "ok", "the runner tried the connection, and says that it works");
  const connection = await adasKey.getAttribute("data-connection");
  assert.equal(await ada.locator("[data-pays]").getAttribute("data-pays"), connection, "and it is what pays for her next run");
  assert.equal(await ada.getByLabel("Key", { exact: true }).evaluateAll((all) => all.map((el) => el.value).join("")), "", "the key is gone from the field");
  const kept = await ada.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML]));
  assert.ok(!kept.includes("adas-secret"), "and from everything the page keeps");
  assert.ok(wire.some((said) => said.includes(connection)) && !wire.some((said) => said.includes("adas-secret")), "what left the browser was sealed");
  const stored = (await own(ada, `Connection('${connection}')`)).text;
  assert.ok(stored.includes("Ada's key") && !stored.includes("adas-secret") && !JSON.parse(stored).fields.sealed, "its owner reads the connection back, without the key and without the sealed text");
  // The page in the slot finds out by itself that there is a provider now.
  await chatBox(ada).waitFor();
  await chat(ada, "Remember for later that the heron stands in the reeds by the old mill pond until the evening comes, and that the boat is moored on the far side");
  const paid = await chat(ada, "Who pays?");
  assert.match(await paid.innerText(), /stub-1[\s\S]*adas-secret/, "the runner opened what the browser sealed");

  await ada.getByLabel("Model of Ada's key").selectOption("stub-2");
  await adasKey.locator('option[value="stub-2"][selected]').waitFor({ state: "attached" });
  await adasKey.and(ada.locator('[data-checked="ok"]')).waitFor();
  assert.match(await (await chat(ada, "Who pays?")).innerText(), /stub-2/, "the model that is picked from those the provider lists is the one that answers");
  const wrong = await connectModel(ada, { title: "Mistyped", model: "stub-1", key: "a key that is wrong" });
  assert.equal(await wrong.getAttribute("data-checked"), "no", "a connection that does not work says so");
  await ada.getByRole("button", { name: "Remove Mistyped" }).click();
  await wrong.waitFor({ state: "detached" });
  assert.equal(await ada.locator("[data-host-note]").count(), 0);
  await (await wayToConnect(ada, "program")).locator('[data-program="claude-code"]').click();
  await ada.locator('[data-host-note="claude-code"]').waitFor();
  assert.equal(await ada.locator('[data-models="add"]').getByLabel("Key", { exact: true }).count(), 0, "a kind that runs on the host takes no key, and says whose sign-in it uses");
  step("a model is connected in the shell's settings: the key is sealed in the browser, the runner opens it, and its models are picked from");

  const told = await sent(ada, "Slowly now: what did I ask before?");
  const lengths = [];
  while (lengths.length < 600 && (await told.getAttribute("data-status")) !== "Done") {
    lengths.push((await told.innerText()).length);
    await sleep(100);
  }
  assert.ok(new Set(lengths).size >= 3, `an answer is shown while it is written: ${lengths}`);
  assert.match(await told.innerText(), /heron stands in the reeds/, "and the agent was told what was written before in the chat");
  step("what is written in the slot is answered in it, as the model writes");

  // ---- The agent builds an app
  await open(ada, "manage", "apps");
  await ada.getByLabel("Let the agent of Agent act in every app of this forge").uncheck();
  await ada.locator(`[data-app-row="agent"]:not([data-wide])`).waitFor();
  assert.ok(Number(await agentRow.locator("[data-used]").getAttribute("data-used")) > 0, "what an app's runs used is counted for it");
  // A page reads whether its agent may act forge-wide when it loads.
  await ada.reload();
  await open(ada);
  await chatBox(ada).waitFor();
  await chat(ada, "Build us a chores app");
  await sleep(500);
  assert.equal(await ada.locator('[data-app="chores"]').count(), 0, "an app's agent builds nothing unless an admin lets it act in the forge");
  await open(ada, "manage", "apps");
  await ada.getByLabel("Let the agent of Agent act in every app of this forge").check();
  await ada.locator(`[data-app-row="agent"][data-wide]`).waitFor();
  await ada.reload();
  await open(ada);
  await chatBox(ada).waitFor();
  const built = await chat(ada, "Build us a chores app");
  assert.equal(await steps(built, "ok").count(), 3, `the run says what the agent did: ${await built.innerText()}`);
  await ada.locator('[data-app="chores"]').waitFor();
  await widget(ada).getByText("chores to do").waitFor();
  assert.equal((await fetch(`${stack.url.gateway}${atPages(forge, "chores")}/ui/`)).status, 404, "a private app has no page for a stranger");
  step("the owner asks for an app, and it is on the home screen with its widget, for the forge alone; not while the agent is held to its own app");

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
  await noProvider(bo).waitFor();
  assert.equal(await chatBox(bo).count(), 0, "nobody's connection pays for somebody else");
  await noProvider(bo).locator("[data-connect]").click();
  await bo.locator('main[data-screen="settings"]').waitFor();
  assert.equal(await bo.locator("[data-pays]").getAttribute("data-pays"), "");
  assert.equal(await bo.locator("[data-share-pick]").count(), 0, "only an admin picks what the forge shares");
  await (await wayToConnect(bo, "program")).locator("[data-host-why]").waitFor();
  assert.equal(await bo.locator("[data-program]").count(), 0, "and only the install's owner connects a program on the host: anybody else is told so");
  await open(ada, "settings");
  await ada.getByLabel("Let this forge use Ada's key").check();
  await ada.locator(`[data-share-pick] option[value="${connection}"]`).waitFor({ state: "attached" });
  assert.equal(await bo.locator("[data-pays]").getAttribute("data-pays"), "", "lending alone shares nothing");
  await ada.locator("[data-share-pick]").selectOption(connection);
  // The page in the slot is told the moment the forge's connection is picked: sooner than anything could ask again.
  await chatBox(bo).waitFor({ timeout: 3000 });
  await bo.locator(`[data-pays="${connection}"]:not([data-pays-own])`).waitFor();
  assert.match(await (await chat(bo, "Who pays?")).innerText(), /adas-secret/, "once an admin picks a lent connection, it pays for whoever has none");
  assert.equal(await bo.locator("[data-connection]").count(), 0, "which does not make it theirs to change");
  step("somebody without a provider is told so and sends nothing, until the owner of a connection lends it and an admin picks it for the forge");

  // ---- What the forge looks like
  const { graticule, ember } = BUILT_IN;
  await open(bo);
  await wears("a forge starts in the default theme", widget(bo), graticule, "light");
  await open(ada, "manage", "look");
  await ada.getByLabel("Theme of this forge").selectOption({ label: ember.title });
  await wears("somebody else who is there sees the forge's new theme in a widget, without a reload", widget(bo), ember, "light");
  await wears("and in the shell around it", bo, ember, "light");
  await wears("and in what fills the chat slot", chatBar(bo), ember, "light");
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

  assert.equal(await (await chat(ada, "Build us a palette app")).getAttribute("data-status"), "Done");
  await openApp(ada, "palette");
  // One value is fine and one is an address, which no theme may hold.
  const moss = { tokens: { "color-text": "#12301f", "font-body": "Georgia, serif", "color-ground": "url(https://example.invalid/x)" } };
  await pageOf(ada).getByLabel("What it is called").fill("Moss");
  await pageOf(ada).getByLabel("Its values, as JSON").fill(JSON.stringify(moss));
  await pageOf(ada).getByRole("button", { name: "Keep it" }).click();
  await pageOf(ada).locator('li[data-theme="Moss"]:not([data-pending])').waitFor();
  await open(ada, "manage", "look");
  await ada.locator('[data-theme-pick] option', { hasText: "Moss (Palette)" }).first().waitFor({ state: "attached" });
  await ada.getByLabel("Theme of this forge").selectOption({ label: "Moss (Palette)" });
  await wears("a theme that an app keeps is the forge's once an admin picks it", chatBar(ada), moss, "light");
  assert.equal(await ada.evaluate(() => getComputedStyle(document.body).backgroundColor), shade(graticule, "light", "color-ground"), "what is not a plain value never reaches the screen");
  await ada.locator('[data-manage="look"] [data-theme-left-out]').waitFor();
  await open(ada, "manage", "apps");
  await ada.getByRole("button", { name: "Put away Palette" }).click();
  await ada.locator('[data-away="palette"]').waitFor();
  await open(ada, "manage", "look");
  await wears("and when the app is put away, so is its theme", chatBar(ada), graticule, "light");

  // A theme that the forge keeps for itself, in its own record.
  const dusk = { tokens: { "color-text": "#2a1d3c", "font-body": "Georgia, serif" } };
  await ada.locator('[data-manage="look"] details.more > summary').click();
  await ada.locator('[data-manage="look"]').getByLabel("What it is called").fill("Dusk");
  await ada.locator('[data-manage="look"]').getByLabel("Its values, as JSON").fill(JSON.stringify(dusk));
  await ada.locator('[data-manage="look"]').getByRole("button", { name: "Keep it" }).click();
  await ada.locator('[data-manage="look"] li[data-theme]', { hasText: "Dusk" }).waitFor();
  await ada.getByLabel("Theme of this forge").selectOption({ label: "Dusk" });
  await wears("a theme that an admin wrote for the forge is the forge's", chatBar(ada), dusk, "light");
  await bo.getByLabel("Theme for you").selectOption({ index: 0 });
  await bo.getByRole("button", { name: "As my device" }).click();
  await wears("and everyone's in it", widget(bo), dusk, "light");
  assert.equal(await ada.locator("[data-theme-hard]").count(), 0, "a theme that reads well has no warning");

  // A theme whose quiet text is nearly the colour of its paper is the forge's all the same, and the picker says
  // which pairs are hard to read.
  const faint = { tokens: { "color-muted": "#e9eef3" } };
  const look = ada.locator('[data-manage="look"]');
  await look.getByLabel("What it is called").fill("Faint");
  await look.getByLabel("Its values, as JSON").fill(JSON.stringify(faint));
  await look.getByRole("button", { name: "Keep it" }).click();
  await look.locator("li[data-theme]", { hasText: "Faint" }).waitFor();
  await ada.getByLabel("Theme of this forge").selectOption({ label: "Faint" });
  await look.locator("[data-theme-hard]").waitFor();
  assert.equal(Number(await look.locator("[data-theme-hard]").getAttribute("data-theme-hard")), compile(faint).hard.length, "each pair that is hard to read is counted");
  await until("the theme being on the screen", async () => (await look.locator(".quiet").first().evaluate((el) => getComputedStyle(el).color)) === shade(faint, "light", "color-muted"));
  await menu(bo);
  await bo.locator('[data-look="mine"] [data-theme-hard]').waitFor();
  await ada.getByRole("button", { name: "Let go of Faint" }).click();
  await look.locator("[data-theme-hard]").waitFor({ state: "detached" });
  const stranger = await person();
  await stranger.goto(`${stack.url.gateway}/apps/molten/ui/`);
  await noForge(stranger, "new");
  const outside = { forge: (await own(stranger, `Forge('${forge}')`)).status, themes: (await own(stranger, "Theme")).status };
  await stranger.context().close();
  assert.ok(outside.forge !== 200 && outside.themes !== 200, `nobody outside the forge reads the themes it keeps: ${JSON.stringify(outside)}`);
  await ada.getByRole("button", { name: "Let go of Dusk" }).click();
  await wears("until it is let go, and the default is back", widget(bo), graticule, "light");
  await menu(bo);
  await bo.getByLabel("You", { exact: true }).click();
  assert.deepEqual(strays, [], "no app was asked for themes that it does not keep");
  step("an app offers themes as records and a forge keeps its own, an admin picks one, only its plain values are used, and one that is hard to read is shown with a warning");

  // ---- Moves, by hand and through the agent
  await openApp(ada);
  await steps(await chat(ada, 'Add "Take out the bins"'), "ok").waitFor();
  await pageOf(ada).locator('li[data-chore="Take out the bins"]').waitFor();
  await widget(bo).locator('li[data-chore="Take out the bins"]').waitFor();
  step("a chore that the owner has the agent add shows in her page and in the viewer's widget, without a reload");

  await openApp(bo);
  await pageOf(bo).locator('li[data-chore="Take out the bins"]').waitFor();
  assert.equal(await pageOf(bo).getByLabel("A new chore").isVisible(), false, "a viewer is offered no way to add");
  const tried = await (await stage(bo)).evaluate(() => molten.move("Chore", molten.newId(), "add", { title: "Sneaked in" }).then(() => "made", (error) => error.status));
  assert.equal(tried, 403, "the node refuses a viewer the move that an admin just made");
  const denied = await chat(bo, 'Add "Feed the cat"');
  await steps(denied, "refused").waitFor();
  const strayed = await chat(bo, "Look into system/molten_system");
  await steps(strayed, "refused").waitFor();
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
  const bos = (await tokenOf(bo, forge, "chores")).token;
  const asBo = (path, init = {}) => fetch(`${stack.url.node}${path}`, { ...init, headers: { Authorization: `Bearer ${bos}`, ...init.headers } }).then((r) => r.status);
  assert.equal(await asBo(`${atNode(forge, "chores")}/Chore`), 200);
  assert.notEqual(await asBo(`${OWN_AT_NODE}/Forge`), 200, "the node itself has a token for one app find no other, whoever asks it");
  step("a viewer is refused a move, and so is the agent acting for them, which is shown; no agent or token reaches beyond its app");

  // ---- What the agent was refused, put to somebody who may
  await open(bo);
  assert.equal(await bo.locator("[data-requests]").count(), 0);
  await open(ada);
  const waits = ada.locator("[data-requests] li", { hasText: "Bo" });
  await waits.waitFor();
  await waits.getByRole("button", { name: "Do it" }).click();
  await ada.locator("[data-requests]").waitFor({ state: "detached" });
  await widget(bo).locator('li[data-chore="Feed the cat"]').waitFor();
  const log = (await node(checkAdmin(), "GET", `${atNode(forge, "chores")}/Chore`)).body;
  assert.equal(log.rows.filter((r) => r.fields.title === "Feed the cat").length, 1, "and it was done once");
  step("the move the agent was refused waits for somebody in the forge who may make it, and is made as them when they say yes");

  // ---- Roles, given and taken away
  await openApp(bo);
  await pageOf(bo).getByRole("button", { name: "Finish Take out the bins" }).and(pageOf(bo).locator(":disabled")).waitFor();
  const finish = (id) => asBo(`${atNode(forge, "chores")}/Chore('${id}')/App.finish`, { method: "POST", headers: { "Idempotency-Key": `k${Date.now()}` } });
  const cat = log.rows.find((r) => r.fields.title === "Feed the cat").id;
  assert.equal(await finish(cat), 403);
  await open(ada, "manage", "people");
  await ada.getByLabel("Role of Bo").selectOption("participant");
  await pageOf(bo).getByRole("button", { name: "Finish Take out the bins" }).and(pageOf(bo).locator(":enabled")).click();
  await openApp(ada);
  await pageOf(ada).locator('li[data-status="Done"]', { hasText: "Bo" }).waitFor();
  assert.equal(await finish(cat), 200, "a token says nothing of a role: the same one does what its holder's new role lets them");
  step("promoted to participant, the second person finishes a chore in the page they had open, and the owner sees who did it");

  await open(ada, "manage", "people");
  await ada.getByLabel("Role of Bo").selectOption("viewer");
  await pageOf(bo).getByRole("button", { name: "Reopen Take out the bins" }).and(pageOf(bo).locator(":disabled")).waitFor();
  assert.equal(await asBo(`${atNode(forge, "chores")}/Chore('${cat}')/App.reopen`, { method: "POST", headers: { "Idempotency-Key": `k${Date.now()}` } }), 403, "and a role that is taken away is gone with the next request");
  assert.equal((await tokenOf(bo, forge, "chores")).role, "viewer", "the gateway still says the role, for showing it");
  step("a role that is taken away is gone with the next request, and the open page shows it within moments");

  // ---- What the shell does for every page
  await openApp(ada);
  await pageOf(ada).locator('li[data-chore="Take out the bins"]').waitFor();
  let inAda = await stage(ada);
  const hello = await inAda.evaluate(() => molten.who());
  assert.equal(hello.at, "", "a page that is opened at no place is told so");
  assert.deepEqual(hello.apps.find((a) => a.name === "chores").pages.map((p) => [p.name, p.kind]), [[null, "page"], ["glance", "widget"]], "and is told the forge's apps with their pages");
  const hash = (page) => new URL(page.url()).hash;
  const heard = (frame) => frame.evaluate(() => JSON.stringify(window.heard));
  await inAda.evaluate(() => { window.heard = []; window.same = true; molten.onAt((at) => window.heard.push(at)); });
  const stepsBefore = await ada.evaluate(() => history.length);
  await inAda.evaluate(() => molten.setAt("bins"));
  await until("the address holding the place", () => hash(ada).endsWith("/chores?at=bins"));
  await ada.goBack();
  await until("the page hearing that the person went back", async () => (await heard(inAda)) === '[""]');
  await ada.goForward();
  await until("and forward again", async () => (await heard(inAda)) === '["","bins"]');
  assert.equal(await inAda.evaluate(() => window.same), true, "a new place is told to the page that is open, which is not loaded again");
  await inAda.evaluate(() => molten.setAt(""));
  await until("the address holding no place", () => hash(ada).endsWith("/chores"));
  assert.equal(await ada.evaluate(() => history.length), stepsBefore + 1, "saying the place before is the step back, and no new step");
  assert.equal(await heard(inAda), '["","bins"]', "a page is not told the place it said itself");
  assert.equal(await inAda.evaluate(() => molten.setAt("x".repeat(201)).then(() => "set", (error) => error.code)), "bad_name", "a place is a short text");
  assert.equal(await inAda.evaluate(() => molten.navigate({ app: "chores", at: "a\nb" }).then(() => "gone", (error) => error.code)), "bad_name");
  // A reload finds the place, and what the page kept for this tab.
  await inAda.evaluate(async () => { await molten.keep({ tab: "done" }); await molten.setAt("cat"); });
  await until("the address holding the place", () => hash(ada).endsWith("/chores?at=cat"));
  await ada.reload();
  await pageOf(ada).locator("li[data-chore]").first().waitFor();
  inAda = await stage(ada);
  assert.equal((await inAda.evaluate(() => molten.ready)).at, "cat", "a reload opens the page at the place in the address");
  assert.deepEqual(await inAda.evaluate(() => molten.kept()), { tab: "done" }, "with what it kept");
  // A step that a page makes in the browser's history by itself loads its frame again on the way back. The shell
  // puts the page up afresh, where it was, and does not say that it left.
  const afresh = async (page, was) => {
    const now = await stage(page).catch(() => null);
    return now && now !== was && (await now.evaluate(() => (typeof molten === "undefined" ? null : molten.ready)).catch(() => null));
  };
  await inAda.evaluate(() => history.pushState({}, ""));
  await ada.evaluate(() => history.back());
  assert.equal((await until("the page being put up afresh", () => afresh(ada, inAda))).at, "cat", "a page whose frame Back loaded again is put up afresh at its place");
  assert.equal(await ada.locator(".frame-gone").count(), 0, "and nobody is told that it left");
  inAda = await stage(ada);
  assert.deepEqual(await inAda.evaluate(() => molten.kept()), { tab: "done" });

  // A widget sends nobody anywhere by itself: one that did as it is drawn would keep everybody from the home screen.
  // It says so on the console, since asking the page from here would count as a press in it.
  const home = await bo.context().newPage();
  await home.addInitScript(() => { if (self !== parent) addEventListener("DOMContentLoaded", async () => {
    const { page } = await molten.ready;
    molten.navigate({ app: "chores" }).then(() => "gone", (error) => error.code).then((went) => console.log(`${page} went: ${went}`));
  }); });
  await open(bo);
  const drawn = home.waitForEvent("console", (said) => said.text().startsWith("glance went:"));
  await home.goto(bo.url());
  assert.equal((await drawn).text(), "glance went: no_press");
  await home.close();

  // Another page sends somebody to a place: here the widget on the home screen. A widget has no place of its own.
  await open(bo);
  await widget(bo).locator("body").waitFor();
  const inWidget = await frameOf(bo, '[data-widget="chores/glance"] iframe');
  assert.equal(await inWidget.evaluate(() => molten.setAt("x").then(() => "set", (error) => error.code)), "no_place");
  await inWidget.evaluate(() => { molten.navigate({ app: "chores", at: "from the widget" }); });
  await pageOf(bo).locator("li[data-chore]").first().waitFor();
  let inBo = await stage(bo);
  assert.equal((await inBo.evaluate(() => molten.ready)).at, "from the widget", "a page that another page sent somebody to is told the place");
  // A role that changes loads the page again, for what it may do now: at the same place, with what it kept.
  await inBo.evaluate(() => molten.keep({ order: "new" }));
  await inAda.evaluate(() => { window.people = []; molten.onPeople((me) => window.people.push(Object.values(me.people).map((p) => `${p.name} ${p.role}`).sort().join())); });
  const boId = Object.entries(hello.people).find(([, p]) => p.name === "Bo")[0];
  const roleOf = async (role) => (await own(ada, `Forge('${forge}')/App.set_role`, { who: boId, role })).status;
  assert.equal(await roleOf("participant"), 200);
  const again = await until("the page being loaded for the new role", async () => { const me = await afresh(bo, inBo); return me?.viewer?.role === "participant" && me; });
  assert.equal(again.at, "from the widget", "a page that is loaded again for a new role is at the same place");
  inBo = await stage(bo);
  assert.deepEqual(await inBo.evaluate(() => molten.kept()), { order: "new" }, "and has what it kept");
  assert.equal(await bo.locator(".frame-gone").count(), 0);
  await until("the other page hearing of the new role", async () => (await inAda.evaluate(() => window.people.at(-1))) === "Ada admin,Bo participant");
  assert.equal(await inAda.evaluate(() => window.same === undefined && window.people.length), 1, "people who change are told to an open page, which stays");
  assert.equal(await roleOf("viewer"), 200);
  await until("the page being loaded for the old role", async () => (await afresh(bo, inBo))?.viewer?.role === "viewer");

  // The clipboard and a download, which a page in a frame cannot reach itself.
  await ada.context().grantPermissions(["clipboard-read"]);
  await inAda.evaluate(() => {
    const press = Object.assign(document.createElement("button"), { id: "copy-probe", textContent: "Copy", onclick: () => { window.copied = molten.copy("from a page's press").then(() => "copied", (error) => error.code); } });
    document.body.prepend(press);
  });
  await pageOf(ada).locator("#copy-probe").click();
  assert.equal(await inAda.evaluate(() => window.copied), "copied");
  assert.equal(await ada.evaluate(() => navigator.clipboard.readText()), "from a page's press", "a press in a page copies what the page says");
  const [download] = await Promise.all([ada.waitForEvent("download"), inAda.evaluate(() => { molten.save({ name: "chores.csv", data: "bins,cat\n" }); })]);
  assert.equal(download.suggestedFilename(), "chores.csv");
  assert.equal(readFileSync(await download.path(), "utf8"), "bins,cat\n", "a page hands the person a download");
  // What the stylesheet gives every page: a line that is too long scrolls or wraps in its own box, and a row
  // that is a button is as wide as its row.
  const laid = await inAda.evaluate(() => {
    const box = document.createElement("div");
    box.style.display = "grid";
    box.innerHTML = '<div class="panel prose"><pre></pre></div><ul class="rows"><li><button class="row-button"><span class="grow"></span></button></li></ul>';
    box.querySelector("pre").textContent = "x".repeat(3000);
    box.querySelector(".grow").textContent = "y".repeat(3000);
    document.body.append(box);
    const said = { fits: document.documentElement.scrollWidth <= innerWidth, row: box.querySelector("li").clientWidth - box.querySelector(".row-button").offsetWidth };
    box.remove();
    return said;
  });
  assert.deepEqual(laid, { fits: true, row: 0 }, "one long line does not make a page wider than the screen");

  // A count: on the app's tile, and on the bar once a page of the app fills the inbox slot.
  await inAda.evaluate(() => molten.badge(3));
  await open(ada);
  await ada.locator('[data-app="chores"] [data-badge="3"]').waitFor();
  await open(ada, "manage", "apps");
  assert.equal(await ada.locator("[data-inbox]").count(), 0, "with nothing in the inbox slot the bar has no inbox");
  await ada.locator('[data-slot-pick="inbox"]').selectOption("chores/glance");
  await ada.locator('[data-slot-inbox="chores"]').waitFor({ state: "attached" });
  const inInbox = await frameOf(ada, "[data-slot-inbox] iframe");
  assert.equal((await inInbox.evaluate(() => molten.ready)).kind, "inbox");
  await inInbox.evaluate(() => { window.same = true; return molten.badge(2.9); });
  await ada.locator('[data-inbox="2"]').waitFor();
  assert.ok(!(await ada.locator("[data-slot-inbox]").isVisible()), "what fills the inbox runs behind its button");
  await open(ada);
  assert.equal(await ada.locator('[data-widget="chores/glance"]').count(), 0, "and is no tile on the home screen as well");
  await ada.locator("[data-inbox]").click();
  await ada.frameLocator("[data-slot-inbox] iframe").locator("body").waitFor();
  assert.equal(await inInbox.evaluate(() => window.same), true, "the same page that counted is the one that opens");
  await ada.keyboard.press("Escape");
  await ada.locator("[data-slot-inbox]").waitFor({ state: "hidden" });
  await inInbox.evaluate(() => molten.badge(0));
  await ada.locator('[data-inbox="0"]').waitFor();
  // The whole tile of an app opens it, not only its button.
  await ada.locator('[data-app="chores"]').click({ position: { x: 6, y: 6 } });
  await pageOf(ada).locator("li[data-chore]").first().waitFor();
  await ada.locator("[data-inbox]").waitFor();
  await open(ada, "manage", "apps");
  await ada.locator('[data-slot-pick="inbox"]').selectOption("");
  await ada.locator("[data-inbox]").waitFor({ state: "detached" });
  await open(ada);
  await widget(ada).locator("body").waitFor();
  await open(bo);
  step("a page has a place in the address that Back, a reload and another page find, is put up again where it was, and has the shell copy, save and count for it");

  // ---- Leaving and being removed
  await open(bo);
  await menu(bo);
  await bo.getByRole("button", { name: "Leave Hayes house" }).click();
  await noForge(bo, "left");
  // What happened is still said after a reload, when nothing of the forge is theirs to read.
  await bo.reload();
  await noForge(bo, "left");
  await ada.locator('[data-manage="people"] li', { hasText: "Bo" }).waitFor({ state: "detached" });
  assert.equal((await tokenOf(bo, forge, "chores")).status, 403, "whoever left gets no token for the forge's apps");
  assert.notEqual(await asBo(`${atNode(forge, "chores")}/Chore`), 200, "and the one they hold reads nothing more");
  step("somebody leaves a forge, and is out of it on both screens and at the node");

  const cy = await joins(await invite(ada, "editor"), "Cy");
  await widget(cy).locator("body").waitFor();

  // ---- Agents from outside, each with a key that its person gave it
  const cys = await outsideAgent(cy, "Cy's laptop");
  const stamped = await cys("use_app", { app: "chores", thing: "Chore", move: "add", input: { title: "Buy stamps" }, why: "Cy asked for it." });
  assert.ok(stamped.ok, `an editor's agent adds a chore: ${stamped.text}`);
  await open(ada);
  await widget(ada).locator('li[data-chore="Buy stamps"]').waitFor();
  const repaged = await cys("set_app_interface", { app: "chores", files: { "index.html": "<p>Mine now</p>" }, why: "Trying." });
  assert.equal(repaged.ok, false, "an editor's agent changes no more of the app than an editor may");
  assert.ok((await cys("inspect_app", { app: "system/molten_system", thing: "Guide", id: "building" })).ok, "it finds how things are done here");
  assert.equal((await cys("use_app", { app: "system/molten_system", thing: "Forge", id: forge, move: "invite", input: { code: "0123456789abcdef", role: "viewer" } })).ok, false, "and does nothing else in Molten's own records");

  const adas = await outsideAgent(ada, "Ada's desktop");
  const surface = async () => (await node(checkAdmin(), "GET", `${atNode(forge, "chores")}/surfaces`)).body.surface_version;
  const before = await surface();
  const paged = await adas("set_app_interface", { app: "chores", files: { "index.html": `${file("apps/chores/page.html")}\n<!-- from outside -->\n` }, why: "The page again, put there from outside." });
  assert.ok(paged.ok, `an admin's agent changes the app: ${paged.text}`);
  assert.ok(await surface() > before, "and the app has a new version of its page");
  step("agents from outside use and change an app with the key and address that Settings gave their person, each with that person's role and for that forge's apps alone");

  // ---- A key for the whole forge, which an admin approves, and an app that its agent builds
  {
  const waits = await askForgeKey(cy, "Cy's builder");
  await cy.locator('[data-connect] [data-key][data-key-state="waiting"]', { hasText: "Cy's builder" }).waitFor();
  const cyKey = await waits.getAttribute("data-key");
  const early = await cy.context().request.post(`${stack.url.gateway}/auth/key`, { data: { key: cyKey, tenant: forge, agent: "cys-builder", wide: true, agent_kind: "builder" } });
  assert.equal(early.status(), 403, "a key for the whole forge is given to nobody before an admin approved it");
  await open(ada, "manage", "people");
  await ada.locator(`[data-wide-key="${cyKey}"][data-state="waiting"]`).getByRole("button", { name: "Approve Cy's builder" }).click();
  await ada.locator(`[data-wide-key="${cyKey}"][data-state="approved"]`).waitFor();
  const builder = await forgeAgent(cy, "Cy's builder");
  const client = await builder.client();
  const [{ uri }] = (await client.listResources()).resources;
  assert.ok(client.getInstructions().includes(uri), "an agent that connects is told where the guide is");
  const guide = (await client.readResource({ uri })).contents[0].text;
  assert.ok(guide.includes(file("runner/building.md")), "and gets it whole");
  await client.close();
  // The same guide is a skill that anybody can install, from where such tools look for one.
  const index = await (await fetch(`${stack.url.gateway}/.well-known/agent-skills/index.json`)).json();
  const [skill] = index.skills;
  const text = await (await fetch(new URL(skill.url, stack.url.gateway))).text();
  assert.equal(skill.digest, `sha256:${createHash("sha256").update(text).digest("hex")}`);
  assert.ok(text.startsWith(`---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n`) && text.includes(guide) && text.includes(builder.address), "and it says where this Molten's tools are");
  const trips = file("e2e/fixtures/trips/trips.blood");
  const made = await builder("construct_app", { temper: trips });
  assert.ok(made.ok, `and builds an app in one call: ${made.text}`);
  // The forge's people become the app's people a moment after it is built.
  await until("the agent gives the app its page", async () => (await builder("set_app_interface", { app: "trips", files: { "index.html": file("e2e/fixtures/trips/page.html") } })).ok);
  assert.ok((await builder("use_app", { app: "trips", thing: "Trip", move: "add", input: { title: "Book the ferry" } })).ok, "and uses what it built, as its person");
  assert.equal((await builder("use_app", { app: "system/molten_system", thing: "Forge", id: forge, move: "invite", input: { code: "0123456789abcdef", role: "admin" } })).ok, false, "such an agent does nothing else in Molten's own records");
  await open(ada);
  await ada.locator('[data-app="trips"]').getByRole("link", { name: "Open" }).click();
  await pageOf(ada).getByText("Book the ferry").waitFor();
  assert.equal((await tokenOf(ada, forge, "trips")).status, 200, "what an agent from outside built is the forge's, and its people have their roles in it");
  step("an agent from outside with a key for the whole forge, once an admin approved it, builds an app that is the forge's, with its page");

  await open(ada, "manage", "people");
  await ada.getByRole("button", { name: "Take back Cy's builder" }).click();
  await ada.locator(`[data-wide-key="${cyKey}"]`).waitFor({ state: "detached" });
  await until("a key whose approval was taken back is good no more", async () => (await builder("inspect_app", { app: "trips" })).status === 401);
  await cy.locator("[data-connect] [data-key]", { hasText: "Cy's builder" }).waitFor({ state: "detached" });

  // An admin approves a key of their own as they make it, and takes it back themselves.
  await askForgeKey(ada, "Ada's builder");
  const own = await forgeAgent(ada, "Ada's builder");
  assert.ok((await own("inspect_app", { app: "trips" })).ok, "a key for the whole forge reaches an app that came after nobody listed it");
  await ada.locator("[data-connect] [data-key]", { hasText: "Ada's builder" }).getByRole("button", { name: "Take back" }).click();
  await ada.locator("[data-connect] [data-key]", { hasText: "Ada's builder" }).waitFor({ state: "detached" });
  await until("a key that its person took back is good no more", async () => (await own("inspect_app", { app: "trips" })).status === 401);
  await open(ada, "manage", "apps");
  await ada.getByRole("button", { name: "Put away Trips" }).click();
  await ada.locator('[data-app-row="trips"]').waitFor({ state: "detached" });
  await open(ada, "settings");
  step("a key for the whole forge ends when an admin takes the approval back or its person takes the key back");
  }

  await ada.locator("[data-connect] li", { hasText: "Ada's desktop" }).getByRole("button", { name: "Take back" }).click();
  await ada.locator("[data-connect] li", { hasText: "Ada's desktop" }).waitFor({ state: "detached" });
  assert.equal((await adas("inspect_app", { app: "chores" })).status, 401, "a key that was taken back is good no more");

  await open(cy);
  await open(ada, "manage", "people");
  await ada.getByRole("button", { name: "Remove Cy" }).click();
  await noForge(cy, "removed");
  const gone = await cys("use_app", { app: "chores", thing: "Chore", move: "add", input: { title: "Left behind" }, why: "Trying after removal." });
  assert.equal(gone.ok, false, `the key of somebody who was removed does nothing with its very next call: ${gone.text}`);
  const stamps = (await node(checkAdmin(), "GET", `${atNode(forge, "chores")}/Chore`)).body.rows.map((r) => r.fields.title);
  assert.ok(stamps.includes("Buy stamps") && !stamps.includes("Left behind"));
  await cy.context().close();
  step("somebody who is removed loses the forge without a reload, and their agent's key with it; a key that is taken back is refused");

  // ---- What is in the forge already, and what an agent of the owner's puts there from outside
  await open(ada);
  const squat = await chat(ada, "Build an app called trips");
  assert.equal(await steps(squat, "ok").count(), 0, `the agent built nothing: ${await squat.innerText()}`);
  await steps(await chat(ada, "Build an app called errands"), "ok").waitFor();
  await ada.locator('[data-app="errands"]').waitFor();
  await deploy({ forge, source: file("apps/palette/palette.blood"), name: "ledger" });
  await ada.locator('[data-app="ledger"]').waitFor();
  const ledger = (await tokenOf(ada, forge, "ledger")).token;
  const reads = async () => (await node(ledger, "GET", `${atNode(forge, "ledger")}/Theme`)).status;
  assert.equal(await reads(), 200, "the forge's people are the people of an app that came from outside");
  await open(ada, "manage", "apps");
  await ada.getByRole("button", { name: "Put away Errands" }).click();
  await ada.locator('[data-app-row="errands"]').waitFor({ state: "detached" });
  await ada.getByRole("button", { name: "Put away Ledger" }).click();
  await ada.locator('[data-away="ledger"]').waitFor();
  await until("an app that is put away being nobody's", async () => (await reads()) !== 200);
  step("an agent builds under no name that the forge has already, not one of an app that is put away either; what is deployed into the forge from outside is there by itself, and is nobody's once it is put away");

  // ---- Apps, slots and the catalog
  await ada.getByRole("button", { name: "Put away Chores" }).click();
  await ada.locator('[data-app-row="chores"]').waitFor({ state: "detached" });
  assert.equal(await ada.locator('[data-template="chores"]').getAttribute("data-state"), "installed", "an app that is put away keeps its name");
  await open(ada);
  await ada.locator('[data-app="chores"]').waitFor({ state: "detached" });
  await open(ada, "manage", "apps");
  await ada.getByRole("button", { name: "Bring back Chores" }).click();
  await ada.locator('[data-app-row="chores"]').waitFor();
  await open(ada);
  await widget(ada).locator('li[data-chore="Buy stamps"]').waitFor();
  step("an app that an admin puts away is off every screen, and is there again with its records when it is brought back");

  // What is refused far down a long screen is said where the person is looking, and what they typed stays.
  await open(ada, "manage");
  const writing = ada.locator('[data-manage="look"]');
  await writing.locator("details.more > summary").click();
  await writing.getByLabel("What it is called").fill("Fog");
  const values = writing.getByLabel("Its values, as JSON");
  await values.fill("no JSON");
  await values.scrollIntoViewIfNeeded();
  await writing.getByRole("button", { name: "Keep it" }).click();
  await ada.locator("[data-toast]").waitFor();
  assert.ok(await inView(ada.locator("[data-toast]")), "a refusal is on the part of the screen that shows");
  assert.equal(await values.inputValue(), "no JSON", "and what was typed is still there to put right");
  await ada.locator("[data-toast]").getByRole("button").click();
  await ada.locator("[data-toast]").waitFor({ state: "detached" });
  // Two presses of one form at once make one thing.
  const invitesBefore = Object.keys((await forgeOf(ada, forge)).invites).length;
  await open(ada, "manage", "people");
  await ada.evaluate(() => { const form = document.querySelector('[data-manage="invites"] form'); form.requestSubmit(); form.requestSubmit(); });
  await ada.locator('[data-manage="invites"] .link input').waitFor();
  await sleep(500);
  assert.equal(Object.keys((await forgeOf(ada, forge)).invites).length, invitesBefore + 1, "a form that is sent twice in one moment is sent once");
  step("a refusal shows where the person is, and a form is sent once");

  // Another app from the catalog, whose agent would act forge-wide: that takes a yes of its own.
  await open(ada, "manage", "apps");
  const helper = ada.locator('[data-template="helper"]');
  await helper.getByRole("button", { name: "Install Helper" }).click();
  await sleep(300);
  assert.equal(await helper.getAttribute("data-state"), "offered", "a template whose agent would act forge-wide is not asked for without the admin's yes to that");
  await helper.getByRole("checkbox").check();
  await helper.getByRole("button", { name: "Install Helper" }).click();
  await ada.locator('[data-template="helper"][data-state="installed"]').waitFor();
  await ada.locator(`[data-app-row="helper"][data-wide]`).waitFor();
  assert.equal(await ada.locator('[data-slot-pick="chat"]').inputValue(), `agent/chat`, "what is installed takes no slot that something fills");
  assert.equal(await ada.locator('[data-template="notes"]').getByRole("checkbox").count(), 0, "a template that asks for no such reach has nothing to agree to");
  // Lunch asks through Requests, which this forge has not got.
  const lunch = ada.locator('[data-template="lunch"]');
  await lunch.getByRole("button", { name: "Install Lunch" }).click();
  await ada.locator("[data-trouble]").waitFor();
  assert.equal(await lunch.getAttribute("data-state"), "offered", "what could not be installed says why, and can be asked for again");
  step("an admin installs an app from the catalog, saying yes to its agent's reach in so many words, and is told why one that lacks another did not come");

  // What fills a slot is the admins' to say: another app's page, or nothing.
  await ada.locator(`[data-slot-pick="chat"] option[value="helper/chat"]`).waitFor({ state: "attached" });
  await ada.locator('[data-slot-pick="chat"]').selectOption(`helper/chat`);
  await ada.locator(`[data-slot-chat="helper"]`).waitFor();
  assert.match(await (await chat(ada, "Who pays?")).innerText(), /stub-2/, "whatever fills the slot starts runs the same way");
  assert.deepEqual(JSON.parse(await chatBar(ada).locator("body").getAttribute("data-looking")), { app: null, page: null, at: "", screen: "manage" });
  await openApp(ada);
  await chat(ada, "Who pays?");
  assert.deepEqual(JSON.parse(await chatBar(ada).locator("body").getAttribute("data-looking")), { app: "chores", page: null, at: "", screen: "" }, "the page in the slot is told what the person has open");
  // A page in the chat slot that asks for no height takes no room at all, and is back when it asks for some.
  const bar = ada.locator("[data-slot-chat]");
  const inBar = await frameOf(ada, "[data-slot-chat] iframe");
  const tall = (await bar.boundingBox()).height;
  assert.ok(tall >= 60);
  await inBar.evaluate(() => molten.resize(0));
  await until("the bar taking no room", async () => (await bar.boundingBox()).height === 0);
  await inBar.evaluate(() => molten.resize(5000));
  await until("the bar being back, and no taller than it may be", async () => (await bar.locator("iframe").evaluate((frame) => frame.style.height)) === "640px" && (await bar.boundingBox()).height > tall);
  await inBar.evaluate((height) => molten.resize(height), tall);

  await open(ada, "manage", "apps");
  await ada.locator('[data-slot-pick="home"]').selectOption(`helper/front`);
  await open(ada);
  const front = ada.frameLocator("[data-slot-home] iframe");
  await front.locator('body[data-kind="home"]').getByRole("heading", { name: "Hayes house" }).waitFor();
  assert.equal(await ada.locator("[data-people], [data-widgets], [data-app]").count(), 0, "a page in the home slot is there in place of the shell's people, widgets and apps");
  await ada.locator(".menu > summary").waitFor();
  await chatBox(ada).waitFor();
  await ada.locator("[data-apps-way]").selectOption({ label: "Chores" });
  await pageOf(ada).locator("li[data-chore]").first().waitFor();
  assert.ok(new URL(ada.url()).hash.endsWith("/chores"), "a home screen that a page fills still has a way to each app");
  await open(ada, "manage", "apps");
  await ada.locator('[data-slot-pick="home"]').selectOption("");
  await ada.locator('[data-slot-pick="chat"]').selectOption("");
  await open(ada);
  await ada.locator("[data-people]").waitFor();
  await ada.locator("[data-chat-hint]").waitFor();
  assert.equal(await ada.locator("[data-slot-chat]").count(), 0, "and a slot that is emptied is empty");
  await ada.locator(`[data-widget="helper/chat"]`).waitFor();
  const dee = await joins(await invite(ada, "viewer"), "Dee");
  await dee.locator('[data-app="chores"]').waitFor();
  assert.equal(await dee.locator("[data-chat-hint], [data-slot-chat]").count(), 0, "somebody who could put nothing in the chat slot is told nothing about it");
  await dee.context().close();
  await open(ada, "manage", "apps");
  await ada.locator('[data-slot-pick="chat"]').selectOption(`agent/chat`);
  await ada.locator(`[data-slot-chat="agent"]`).waitFor();
  await chatBox(ada).waitFor();
  step("an admin has another app's pages fill the chat slot and the home slot, empties them, and puts the Agent app back");

  // ---- Pictures, and the owner's phone
  await openApp(ada);
  for (const title of ["Water the plants", "Fold the laundry"]) {
    await pageOf(ada).getByLabel("A new chore").fill(title);
    await pageOf(ada).getByRole("button", { name: "Add" }).click();
    await pageOf(ada).locator(`li[data-chore="${title}"]:not([data-pending])`).waitFor();
  }
  // From inside an app: the way to another app and back, and the menu with Settings behind it.
  const here = new URL(ada.url()).hash;
  await ada.locator('[data-app-switch="chores"]').selectOption({ label: "Agent" });
  await ada.locator(`[data-app-switch="agent"]`).waitFor();
  assert.notEqual(new URL(ada.url()).hash, here);
  await ada.goBack();
  await ada.locator('[data-app-switch="chores"]').waitFor();
  assert.equal(new URL(ada.url()).hash, here, "Back comes back to the app that was open");
  await (await menu(ada)).getByRole("link", { name: "Settings" }).click();
  await ada.locator('main[data-screen="settings"]').waitFor();
  step("an app's screen has the way to the forge's other apps, and the menu with Settings and Manage");
  await open(ada);
  await widget(ada).locator('li[data-chore="Fold the laundry"]').waitFor();

  await menu(ada);
  await ada.getByRole("button", { name: "Sign in another device" }).click();
  const link = await ada.locator(".menu .link input").inputValue();
  const phone = await person({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
  await phone.goto(link);
  await phone.locator(".person", { hasText: "Ada (you)" }).waitFor();
  await widget(phone).locator('li[data-chore="Fold the laundry"]').waitFor();
  assert.match(await (await chat(phone, "Slowly now: what did I ask before?")).innerText(), /heron stands in the reeds/, "the chat is the person's, on whichever device");
  await openApp(phone);
  await pageOf(phone).locator('li[data-chore="Fold the laundry"]').waitFor();
  await open(phone, "settings");
  await phone.locator(`[data-pays="${connection}"]`).waitFor();
  const other = await person();
  await other.goto(link);
  await noForge(other);
  // An owner with no signed-in browser left gets a link from the machine itself. Opened in a tab that has Molten
  // loaded already, it signs that browser in.
  const printed = execFileSync(process.execPath, [join(root, "scripts/dev.mjs"), "owner-link"], { env: { ...process.env, MOLTEN_DATA: data, MOLTEN_PORT: new URL(stack.url.gateway).port, MOLTEN_URL: stack.url.gateway }, encoding: "utf8" });
  const ownerLink = printed.match(/\S+#device=\S+/)[0];
  await other.evaluate((hash) => { location.hash = hash; }, new URL(ownerLink).hash);
  await other.locator(".person", { hasText: "Ada (you)" }).waitFor();
  const used = await person();
  await used.goto(ownerLink);
  await noForge(used);
  // A browser that Molten does not know is told each way in, and takes a link that is pasted, as somebody has to who
  // opened Molten from a phone's home screen.
  await used.reload();
  await noForge(used, "new");
  assert.deepEqual(await used.locator("[data-way]").evaluateAll((all) => all.map((way) => way.dataset.way)), ["device", "invite", "lost", "owner"]);
  const paste = async (text) => { await used.locator("[data-ways-in] input").fill(text); await used.locator("[data-ways-in] button").click(); };
  await paste("https://example.com/");
  await used.getByRole("alert").waitFor();
  await noForge(used, "new");
  await paste(await invite(ada, "viewer"));
  await used.getByRole("button", { name: "Join" }).waitFor();
  await used.goto(`${stack.url.gateway}/apps/molten/ui/`);
  await noForge(used, "new");
  await menu(phone);
  await phone.getByRole("button", { name: "Sign in another device" }).click();
  await paste(await phone.locator(".menu .link input").inputValue());
  await used.locator(".person", { hasText: "Ada (you)" }).waitFor();
  await used.reload();
  await used.locator(".person", { hasText: "Ada (you)" }).waitFor();
  await used.context().close();
  await other.context().close();
  step("a browser that Molten does not know is told how to get in, and takes an invite or a device link that is pasted");
  step("a device link signs a phone in as the same person, once, with her connection and her chat with the agent; the owner gets one from the machine, which works in a tab that is open already");

  await ada.keyboard.press("ControlOrMeta+Shift+K");
  await ada.getByRole("dialog", { name: "Forges" }).getByRole("link", { name: "Add a forge" }).click();
  await ada.getByLabel("Its name").fill("Trip to Lisbon");
  assert.equal(await ada.getByLabel("Your name there").inputValue(), "Ada");
  await ada.getByRole("button", { name: "Make it" }).click();
  await ada.locator("h1 [data-switch]", { hasText: "Trip to Lisbon" }).waitFor();
  const second = forgeIn(ada);
  // The Molten app has a list of its own, which the shell fills and leads to: docs/client.md.
  const framed = await ada.context().newPage();
  await framed.addInitScript(() => { if (window === top) { window.toApp = {}; window.moltenApp = { placed() {}, servers() { toApp.asked = true; }, forges(list, at) { toApp.forges = list.map((f) => f.id); toApp.at = at; } }; } });
  await framed.goto(ada.url());
  await framed.locator("h1 [data-switch]", { hasText: "Trip to Lisbon" }).click();
  const toApp = await framed.evaluate(() => toApp);
  assert.ok(toApp.asked && toApp.at === second && toApp.forges.length > 1 && toApp.forges.includes(second));
  assert.equal(await framed.getByRole("dialog", { name: "Forges" }).count(), 0);
  await framed.close();
  await ada.locator(`[data-slot-chat="agent"]`).waitFor();
  assert.equal(await ada.locator('[data-app="chores"]').count(), 0, "a new forge has none of another's apps, and an Agent app of its own");
  await noProvider(ada).waitFor();
  await open(ada, "settings");
  assert.equal(await ada.locator("[data-pays]").getAttribute("data-pays"), "", "and no connection: one is set up for one forge");
  const broken = await connectModel(ada, { title: "Mistyped", model: "stub-1", key: "a key that is wrong" });
  await ada.locator(`[data-pays-broken][data-pays="${await broken.getAttribute("data-connection")}"]`).waitFor();
  // The page that writes to the agent is told the same, so that it does not offer a box that would fail.
  await until("the agent's page being told that what would pay does not work", async () => {
    const bar = await (await ada.locator("[data-slot-chat] iframe").elementHandle())?.contentFrame();
    return (await bar?.evaluate(() => molten.agent.status().then((s) => s.connected === true && s.checked?.ok === false)).catch(() => false)) === true;
  });
  await ada.getByRole("button", { name: "Remove Mistyped" }).click();
  await broken.waitFor({ state: "detached" });
  await ada.locator('[data-pays=""]').waitFor();

  // Where apps may reach is said to the owner of the server, as whoever runs it lists it.
  const reaches = ada.locator("[data-reaches]");
  await reaches.waitFor();
  assert.equal(await reaches.locator("li").count(), 0);
  writeFileSync(join(data, OUTBOUND), `192.168.1.20:8123\n10.1.0.0/16 ${second}   # the workshop\n`);
  await reaches.locator("li", { hasText: "10.1.0.0/16" }).waitFor();
  assert.equal(await reaches.locator("li").count(), 2);
  writeFileSync(join(data, OUTBOUND), "");
  await reaches.locator("li").first().waitFor({ state: "detached" });
  step("the owner reads in Settings which private addresses apps may reach, as they are listed");
  step("the owner makes a second forge and is in it, with an agent of its own and nothing to pay for it yet; a connection that did not work is said to be what would pay, and that it does not work");

  // With no model there is one line at the foot, which a phone can put away for good and which gives way the
  // moment a model is connected.
  await phone.evaluate((to) => { location.hash = to; }, `#/f/${second}`);
  await noProvider(phone).waitFor();
  const foot = phone.locator("[data-slot-chat]");
  assert.ok((await foot.boundingBox()).height <= 48, "what says that no model is connected is one line on a phone");
  await noProvider(phone).locator("[data-hush]").click();
  await phone.locator("[data-slot-chat][data-empty]").waitFor({ state: "attached" });
  assert.equal((await foot.boundingBox()).height, 0, "and once put away it takes no room");
  await phone.reload();
  await phone.locator(`[data-app="agent"]`).waitFor();
  await phone.locator("[data-slot-chat][data-empty]").waitFor({ state: "attached" });
  assert.equal(await noProvider(phone).count(), 0, "it stays put away in that tab");
  await connectModel(ada, { title: "Lisbon's key", model: "stub-1", key: "adas-secret" });
  await chatBox(phone).waitFor({ timeout: 3000 });
  step("with no model connected the foot of a phone's screen is one line that can be put away, and the box to write in is there the moment a model is");

  // ---- Two forges with an app of the same name
  await open(ada, "manage", "apps");
  await ada.locator('[data-template="chores"]').getByRole("button", { name: "Install Chores" }).click();
  await ada.locator('[data-template="chores"][data-state="installed"]').waitFor();
  await openApp(ada);
  await pageOf(ada).getByLabel("A new chore").fill("Pack the bags");
  await pageOf(ada).getByRole("button", { name: "Add" }).click();
  await pageOf(ada).locator('li[data-chore="Pack the bags"]:not([data-pending])').waitFor();
  assert.equal(await pageOf(ada).locator("li[data-chore]").count(), 1, "the other forge's chores are not among them");
  await open(ada);
  await ada.keyboard.press("Control+Shift+K");
  await ada.getByRole("dialog", { name: "Forges" }).getByRole("link", { name: "Hayes house" }).click();
  await ada.getByRole("dialog", { name: "Forges" }).waitFor({ state: "detached" });
  await widget(ada).locator('li[data-chore="Buy stamps"]').waitFor();
  assert.equal(await widget(ada).locator('li[data-chore="Pack the bags"]').count(), 0);
  // From one straight to the other by its address, as a link or the browser's history does it.
  await openApp(ada);
  await pageOf(ada).locator('li[data-chore="Buy stamps"]').waitFor();
  await ada.evaluate((to) => { location.hash = to; }, `#/f/${second}/chores`);
  await pageOf(ada).locator('li[data-chore="Pack the bags"]').waitFor();
  assert.equal(await pageOf(ada).locator("li[data-chore]").count(), 1);
  const theirs = (await tokenOf(ada, second, "chores")).token;
  assert.equal((await node(theirs, "GET", `${atNode(second, "chores")}/Chore`)).status, 200);
  assert.notEqual((await node(theirs, "GET", `${atNode(forge, "chores")}/Chore`)).status, 200, "a token for one forge's app is good for no other's of that name");
  await askForgeKey(ada, "Lisbon's agent");
  const guide = await forgeAgent(ada, "Lisbon's agent");
  assert.ok((await guide("use_app", { app: "chores", thing: "Chore", move: "add", input: { title: "Buy a map" }, why: "Ada asked for it." })).ok);
  for (const app of [`${forge}/chores`, `${forge}/helper`, "helper"]) assert.equal((await guide("inspect_app", { app })).ok, false, `a key for one whole forge does not reach ${app} of another`);
  // Its person may read the other forge's record, and it may not.
  const elsewhere = await guide("inspect_app", { app: "system/molten_system", thing: "Forge", id: forge });
  assert.ok(!elsewhere.ok && !elsewhere.text.includes("Hayes house"));
  const listed = await guide("inspect_app", { app: "system/molten_system", thing: "Forge", full: true });
  assert.ok(listed.ok && listed.text.includes(second) && !listed.text.includes(forge) && !listed.text.includes("Hayes house"), listed.text);
  await openApp(ada);
  await pageOf(ada).locator('li[data-chore="Buy a map"]').waitFor();
  const chored = (await node(checkAdmin(), "GET", `${atNode(forge, "chores")}/Chore`)).body.rows.map((r) => r.fields.title);
  assert.ok(chored.includes("Buy stamps") && !chored.includes("Buy a map") && !chored.includes("Pack the bags"));
  step("somebody in two forges that each have an app of the same name sees each one's own records, and an agent with a key for the one whole forge does not reach the other");

  // ---- An app with the name of Molten's own automaton is an app like any other
  await deploy({ forge: second, source: file("apps/chores/chores.blood"), name: "molten_system", main: file("apps/chores/page.html") });
  await openApp(ada, "molten_system");
  await pageOf(ada).getByLabel("A new chore").fill("Air the tent");
  await pageOf(ada).getByRole("button", { name: "Add" }).click();
  await pageOf(ada).locator('li[data-chore="Air the tent"]:not([data-pending])').waitFor();
  step("an app that has the name of Molten's own automaton comes into the forge and opens");

  // ---- What the bridge gained: stopping a run, describing and asking about another app, Manage by its parts,
  // more kept, drops, requests through Requests, a code for a key, and a worn theme that follows its record
  {
  await ada.evaluate((to) => { location.hash = to; }, `#/f/${forge}`);
  await ada.locator(`[data-app="chores"]`).waitFor();
  await openApp(ada, "chores");
  await pageOf(ada).getByLabel("A new chore").waitFor();
  const inChores = await stage(ada);
  /** Make a call of the bridge in a page, and answer with what it gave or how it was refused. */
  const called = (frame, body, arg) => frame.evaluate(new Function("arg", `return (async () => { ${body} })().then((value) => ({ value }), (error) => ({ error: { status: error?.status, code: error?.code, why: error?.why } }));`), arg);

  const described = (await called(inChores, "return molten.describe(arg);", "chores")).value;
  const chore = described.records.find((r) => r.name === "Chore");
  const add = chore.moves.find((m) => m.name === "add");
  assert.ok(described.title && add.opening && !chore.moves.find((m) => m.name === "finish").opening, "a page reads which moves of another app make a record");
  assert.equal(add.input.find((i) => i.name === "title")?.type, "string", "and what each move takes");
  // A title that the forge keeps for an app is what the app is called, on the shell's screens and to a page.
  const entitle = async (title) => (await own(ada, `Forge('${forge}')/App.entitle`, { app: "chores", title })).status;
  assert.equal(await entitle("House chores"), 200, "an admin gives an app of the forge a title");
  await until("a page being told the app's title", async () => (await called(inChores, "return molten.describe(arg);", "chores")).value?.title === "House chores");
  await until("the shell calling the app by it", async () => (await ada.title()).includes("House chores"));
  await entitle("");
  await until("the title the app had being back", async () => !(await ada.title()).includes("House chores"));
  // Ctrl with K inside an app's page opens the shell's go-to list, as it does on the shell's own screens.
  await inChores.locator("body").press("Control+k");
  await ada.locator("[data-launcher-open]").waitFor();
  await ada.keyboard.press("Escape");
  await ada.locator("[data-launcher-open]").waitFor({ state: "detached" });
  assert.equal((await called(inChores, 'return molten.describe("ledger");')).error.code, "no_such_app", "but nothing of an app that is not the forge's");
  const [another, its] = (await called(inChores, 'return molten.can([{ app: arg, record: "Pin", move: "keep", input: { text: "x" } }, { record: "Chore", move: "add", input: { title: "x" } }]);', "helper")).value;
  assert.ok(another.allowed && its.allowed, "a page asks whether the viewer may make a move of another app of the forge");
  assert.equal((await called(inChores, 'return molten.can([{ app: "ledger", record: "Theme", move: "add" }]);')).error.code, "no_such_app");
  const many = (await called(inChores, 'return molten.can(Array.from({ length: 150 }, (_, n) => ({ record: "Chore", move: "add", input: { title: "x" + n } })));')).value;
  assert.deepEqual([many.length, many.every((a) => a.allowed === its.allowed)], [150, true], "a page asks about a long list at once and is answered for each");
  step("a page reads another app's record types, moves and inputs, and asks whether the viewer may make them");

  const long = "k".repeat(40_000);
  assert.equal((await called(inChores, "await molten.keep({ draft: arg }); return (await molten.kept()).draft.length;", long)).value, long.length, "a page keeps a long draft for the tab");
  assert.equal((await called(inChores, "return molten.keep({ draft: arg });", "k".repeat(70_000))).error.code, "bad_input", "up to 64 KB");
  await called(inChores, "return molten.keep(null);");

  const bar = await frameOf(ada, "[data-slot-chat] iframe");
  assert.deepEqual((await called(bar, "return molten.looking();")).value, { app: "chores", page: null, at: "", screen: "" });
  await open(ada, "settings");
  assert.equal((await called(await frameOf(ada, "[data-slot-chat] iframe"), "return molten.looking();")).value.screen, "settings", "what fills the chat slot hears which of the shell's own screens is open");
  await open(ada);
  assert.equal((await called(await frameOf(ada, "[data-slot-chat] iframe"), "return molten.looking();")).value.screen, "home");
  step("a page keeps up to 64 KB for the tab, and the chat slot's page is told which screen it is under");

  // The page of one app shows another app's main page, though that app has a widget.
  await ada.evaluate((to) => { location.hash = to; }, `#/f/${forge}/helper/front`);
  await ada.locator("main.stage iframe").waitFor();
  const inHelper = await until("the helper's page is up", async () => { const f = await stage(ada); return (await f?.evaluate(() => typeof window.molten === "object").catch(() => false)) && f; });
  const shows = (what) => called(inHelper, `const room = document.body.appendChild(Object.assign(document.createElement("div"), { style: "height:120px" }));
    return new Promise((found, gone) => { const stop = molten.embed(arg, room, { onOpen: (said) => { stop(); room.remove(); found(said); }, onGone: gone }); });`, what);
  assert.equal((await shows({ app: "chores" })).value.kind, "widget");
  assert.deepEqual((await shows({ app: "chores", main: true })).value, { page: null, kind: "page" }, "a page asks for an app's main page even when the app has a widget");
  assert.deepEqual((await shows({ app: "chores", page: "index" })).value, { page: null, kind: "page" }, "and `index` is the main page too");
  // Going elsewhere takes the page that asked away, so nothing is waited for from it.
  await called(inHelper, "molten.navigate({ app: arg, page: 'index' });", "chores").catch(() => {});
  await pageOf(ada).getByLabel("A new chore").waitFor();
  assert.equal(new URL(ada.url()).hash, `#/f/${forge}/chores`);
  step("a page shows and opens another app's main page by asking for it");

  // Manage, by its parts: for an admin, and nobody else.
  assert.equal((await called(await stage(ada), 'return molten.navigate({ manage: true, section: "nowhere" });')).error.code, "bad_name");
  await called(await stage(ada), 'molten.navigate({ manage: true, section: "secrets" });').catch(() => {});
  await ada.locator('main[data-screen="manage"]').waitFor();
  await until("the part that was asked for is on the screen", () => ada.locator('[data-manage="secrets"]').evaluate((el) => { const r = el.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }));
  const eve = await joins(await invite(ada, "participant"), "Eve");
  await openApp(eve, "chores");
  await pageOf(eve).locator("body").waitFor();
  const evesChores = await until("Eve's page is up", async () => { const f = await stage(eve); return (await f?.evaluate(() => typeof window.molten === "object").catch(() => false)) && f; });
  assert.equal((await called(evesChores, "return molten.navigate({ manage: true });")).error.code, "not_allowed", "somebody who is no admin is not sent to Manage");
  assert.equal((await called(evesChores, 'return molten.look.wear("any", { forge: true });')).error.code, "not_allowed", "nor does a page of theirs change what the forge looks like");
  assert.equal((await called(evesChores, 'return molten.look.wear("any");')).error.code, "no_such_theme", "and an app that keeps no themes has none to put on");
  step("a page sends an admin to a part of Manage");

  // A request through the forge's Requests app, which this forge gets now.
  const aRequest = { kind: "yes_no", title: "Order more stamps?", body: "", about: "", choices: [], rule: "first", need: 0, voters: [], fallback: "", within: 0 };
  assert.equal((await called(evesChores, "return molten.requests.raise(arg);", aRequest)).error.code, "no_requests", "a forge without Requests says so");
  await open(ada, "manage", "apps");
  await ada.locator('[data-template="requests"]').getByRole("button", { name: /^Install/ }).click();
  await ada.locator('[data-template="requests"][data-state="installed"]').waitFor({ timeout: 30_000 });
  let refusal = null;
  const raised = await until("the request is made once the forge has Requests", async () => { const said = await called(evesChores, "return molten.requests.raise(arg);", aRequest); refusal = said.error; return said.value; }).catch((error) => { throw new Error(`${error.message}: ${JSON.stringify(refusal)}`); });
  const kept = (await node(checkAdmin(), "GET", `${atNode(forge, "requests")}/Request('${raised.id}')`)).body;
  assert.equal(kept.fields.title, aRequest.title, "what a page raises is a request in the forge's Requests app");
  const eveId = await eve.evaluate(() => fetch("/auth/session", { method: "POST" }).then((r) => r.json()).then((s) => s.subject));
  assert.equal(kept.fields.requester, eveId, "made as whoever is looking");
  // How far the request is, for the page that raised it: who has not answered yet, and how it ended.
  const adaId = await ada.evaluate(() => fetch("/auth/session", { method: "POST" }).then((r) => r.json()).then((s) => s.subject));
  const far = (await called(evesChores, "return molten.requests.state(arg);", raised.id)).value;
  assert.deepEqual({ status: far.status, outcome: far.outcome, answered: far.answered, left: far.asked - far.waiting.length }, { status: "Open", outcome: "", answered: 0, left: 0 });
  assert.ok(far.waiting.includes(adaId) && !far.waiting.includes(eveId), "a request of nobody by name waits for those who may answer, and not for whoever asked");
  assert.deepEqual(Object.keys(far).sort(), ["answered", "asked", "outcome", "status", "waiting"], "nothing else of the request is told");
  assert.equal((await called(evesChores, 'return molten.requests.state("no-such-request");')).error.code, "no_such_request");
  await called(evesChores, "window.heard = []; molten.requests.watch(arg, (state) => window.heard.push(state));", raised.id);
  await until("the page that watches is told how far the request is", () => evesChores.evaluate(() => window.heard.at(-1)?.status === "Open"));
  assert.equal((await node(checkAdmin(), "POST", `${atNode(forge, "requests")}/Request('${raised.id}')/App.answer`, { choice: "Yes" })).status, 200);
  const ended = await until("and when somebody answers, how it ended", () => evesChores.evaluate(() => { const last = window.heard.at(-1); return last?.status === "Settled" && last; }));
  assert.deepEqual({ answered: ended.answered, waiting: ended.waiting, outcome: ended.outcome.toLowerCase() }, { answered: 1, waiting: [], outcome: "yes" });
  await eve.context().close();
  step("a page raises a request through the forge's Requests app, as the viewer, and follows how far it is");

  // A code in place of a key, which a program somewhere else trades for the key, once.
  await openApp(ada, "chores");
  await pageOf(ada).getByLabel("A new chore").waitFor();
  const coded = (await called(await stage(ada), 'return molten.key.make({ name: "Lamp", moves: ["Chore.add"], code: true });')).value;
  assert.ok(/^[0-9a-f]{16}$/.test(coded.code) && coded.key === undefined && coded.origin === stack.url.gateway && coded.expiresAt > Date.now(), "a page gets a short code and not the key");
  const redeem = () => fetch(`${coded.origin}/auth/redeem`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: coded.code }) });
  const traded = await (await redeem()).json();
  const lamp = await fetch(`${stack.url.gateway}${atGateway(forge, "chores")}/tdata/Chore('lamp1')/App.add`, { method: "POST", headers: { Authorization: `Bearer ${traded.key}`, "Content-Type": "application/json", "Idempotency-Key": "lamp1" }, body: JSON.stringify({ title: "Change the bulb" }) });
  assert.equal(lamp.status, 200, "whoever brings the code gets a key that makes the moves it was for");
  assert.equal((await redeem()).status, 404, "once");
  await called(await stage(ada), "return molten.key.revoke(arg);", coded.id);
  step("a page asks for a code in place of a key, and a program trades it for the key once");

  // A run is stopped by its user, where this Molten's runs can be stopped.
  assert.equal((await called(await stage(ada), 'return molten.agent.stop("nosuchrun");')).error.status, 404, "a run that is not this app's is not stopped");
  const stops = (await node(stack.token({ subject: "p-check", roles: ["admin"] }), "GET", `${OWN_AT_NODE}/openapi.json`)).body?.paths?.["/tdata/Run('{id}')/App.stop"];
  assert.ok(stops, "this Molten's runs can be stopped");
  {
    const ended = await called(await stage(ada), `const run = await molten.agent.run({ text: "Slowly now: count the chores", thread: "stopping" });
      await molten.agent.stop(run.id);
      return new Promise((done) => molten.agent.watch("stopping", (runs) => { const mine = runs.find((r) => r.id === run.id)?.fields; if (mine && !["Queued", "Running"].includes(mine.status)) done(mine.status); }));`);
    assert.equal(ended.value, "Failed", `a run that its user stopped has ended: ${JSON.stringify(ended)}`);
    step("a page stops a run that is going");
  }

  // Files and a folder dropped over a page: the shell reads the folder through and hands the page its files.
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const dropDir = mkdtempSync(join((await import("node:os")).tmpdir(), "molten-drop-"));
  try {
    mkdirSync(join(dropDir, "trip/photos/empty"), { recursive: true });
    writeFileSync(join(dropDir, "trip/plan.txt"), "ferry at nine");
    writeFileSync(join(dropDir, "trip/photos/quay.txt"), "quay");
    writeFileSync(join(dropDir, "loose.txt"), "loose");
    mkdirSync(join(dropDir, "many"));
    for (let i = 0; i < 520; i++) writeFileSync(join(dropDir, "many", `f${String(i).padStart(3, "0")}.txt`), "x");
    await called(await stage(ada), `window.drops = []; window.overs = [];
      molten.onDrop(async (items, more) => window.drops.push({ files: await Promise.all(items.map(async (i) => [[...i.path, i.file.name].join("/"), i.file.size < 100 ? await i.file.text() : ""])), ...more }), { onOver: (over) => window.overs.push(over) });`);
    const line = await ada.context().newCDPSession(ada);
    const box = await ada.locator("main.stage iframe").boundingBox();
    const [x, y] = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
    const drag = (type, files, at = { x, y }) => line.send("Input.dispatchDragEvent", { type, ...at, data: { items: [], files, dragOperationsMask: 1 } });
    const drop = async (files) => {
      const had = await (await stage(ada)).evaluate(() => window.drops.length);
      // The drag comes in over the bar, which is the shell's own, and goes on over the page.
      await drag("dragEnter", files, { x, y: 10 });
      await ada.locator("main.stage [data-drop-sheet]").waitFor({ state: "attached" });
      await drag("dragOver", files);
      await drag("drop", files);
      return until("the page is handed what was dropped", async () => (await stage(ada)).evaluate((n) => window.drops[n], had));
    };
    const first = await drop([join(dropDir, "trip"), join(dropDir, "loose.txt")]);
    assert.deepEqual(first.files.sort(), [["loose.txt", "loose"], ["trip/photos/quay.txt", "quay"], ["trip/plan.txt", "ferry at nine"]], "each file comes with the folders it was in, and its bytes");
    assert.ok(first.folders.some((f) => f.join("/") === "trip/photos/empty") && !first.cut, "a folder with nothing in it is said too");
    assert.equal(await ada.locator("main.stage [data-drop-sheet]").count(), 0, "and nothing lies over the page once the drop is done");
    assert.ok((await (await stage(ada)).evaluate(() => window.overs)).includes(true), "the page hears the drag come over it");
    // A drag that comes in over the page itself is the frame's to hear: its bridge says so, and the sheet is there.
    await (await stage(ada)).evaluate(() => { const carried = new DataTransfer(); carried.items.add(new File(["x"], "x.txt")); document.dispatchEvent(new DragEvent("dragenter", { dataTransfer: carried, bubbles: true })); });
    await ada.locator("main.stage [data-drop-sheet]").waitFor({ state: "attached" });
    await ada.mouse.move(x, y);
    await ada.locator("main.stage [data-drop-sheet]").waitFor({ state: "detached" });
    const second = await drop([join(dropDir, "many")]);
    assert.ok(second.cut && second.files.length === 500, "a drop of more files than a page is handed says that it was cut");
    await line.detach();
  } finally {
    rmSync(dropDir, { recursive: true, force: true });
  }
  step("files and folders dropped over a page reach it through the shell, with their folders");

  // A theme that the forge wears from an app's record is on every screen the moment the record is revised.
  await open(ada, "manage", "apps");
  await ada.getByRole("button", { name: "Bring back Palette" }).click();
  await ada.locator('[data-app-row="palette"]').waitFor();
  const tide = (text) => ({ tokens: { "color-text": text } });
  const themed = (move, text) => node(checkAdmin(), "POST", `${atNode(forge, "palette")}/Theme('tide')/App.${move}`, { title: "Tide", tokens: JSON.stringify(tide(text)) });
  await until("the palette takes a theme", async () => (await themed("add", "#123456")).status === 200);
  // The themes to pick from are read when Manage is come to.
  await open(ada);
  await open(ada, "manage", "look");
  await ada.locator("[data-theme-pick] option", { hasText: "Tide (" }).first().waitFor({ state: "attached" });
  await ada.getByLabel("Theme of this forge").selectOption(await ada.locator('[data-manage="look"] option', { hasText: "Tide (" }).first().getAttribute("value"));
  await wears("the forge wears a theme that an app keeps", chatBar(ada), tide("#123456"), "light");
  assert.equal((await themed("revise", "#5a1e6b")).status, 200);
  await wears("and when somebody revises that theme, it is on the screen at once", chatBar(ada), tide("#5a1e6b"), "light");
  await wears("in the shell too", ada, tide("#5a1e6b"), "light");
  await ada.getByLabel("Theme of this forge").selectOption({ index: 0 });
  step("a theme that is worn from an app's record changes on the screen when the record is revised");

  // A page of the app that keeps a theme puts it on: for whoever is looking, and for the forge by an admin.
  await ada.evaluate((to) => { location.hash = to; }, `#/f/${forge}/palette`);
  await ada.locator("main.stage iframe").waitFor();
  const inPalette = await until("the palette's page is up", async () => { const f = await stage(ada); return (await f?.evaluate(() => typeof window.molten?.look?.wear === "function").catch(() => false)) && f; });
  await wears("before anything is put on, the default", ada, BUILT_IN.graticule, "light");
  assert.deepEqual((await called(inPalette, 'return molten.look.wear("tide");')).value, { theme: `palette/tide`, forge: false });
  await wears("a page puts one of its app's own themes on for whoever is looking", ada, tide("#5a1e6b"), "light");
  await wears("in every frame", chatBar(ada), tide("#5a1e6b"), "light");
  assert.equal((await called(inPalette, 'return molten.look.wear("no-such");')).error.code, "no_such_theme");
  // These pages say yes to what they are asked, which an admin is before the forge's theme changes.
  assert.deepEqual((await called(inPalette, 'return molten.look.wear("tide", { forge: true });')).value, { theme: `palette/tide`, forge: true });
  await until("the forge's theme is the app's", async () => (await forgeOf(ada, forge)).theme === `palette/tide`);

  // The go-to list takes a theme's name too, and Enter puts it on for this person alone.
  const goTo = async (typed) => {
    await ada.locator("[data-launcher]").first().click();
    await ada.getByRole("combobox", { name: "Go to an app, a page or a record" }).fill(typed);
  };
  await goTo("");
  assert.equal(await ada.locator("[data-launcher-open] [data-theme-place]").count(), 0, "with nothing typed the list is one of places");
  await ada.keyboard.press("Escape");
  await goTo("ember");
  await ada.locator('[data-launcher-open] [data-theme-place="ember"][aria-selected="true"]').waitFor();
  await ada.keyboard.press("Enter");
  await wears("a theme typed into the go-to list is on after Enter", ada, BUILT_IN.ember, "light");
  assert.equal(new URL(ada.url()).hash, `#/f/${forge}/palette`, "and the person is where they were");
  await goTo("forge's theme");
  await ada.locator('[data-launcher-open] [data-theme-place=""]').click();
  await wears("and the forge's own is one of them", ada, tide("#5a1e6b"), "light");
  await open(ada, "manage", "look");
  await ada.getByLabel("Theme of this forge").selectOption({ index: 0 });
  step("a page puts its app's theme on for the viewer or, with an admin's yes, for the forge, and the go-to list puts a theme on by name");
  }

  for (const page of [ada, phone]) assert.deepEqual(page.failures.map(String), [], "no page threw anything");
  console.log("\nAll of it works.");
} catch (error) {
  console.error(`\nIt failed. What each page showed is in ${await record(shots, error).catch(() => "nothing: it could not be written")}`);
  throw error;
} finally {
  await stop();
}

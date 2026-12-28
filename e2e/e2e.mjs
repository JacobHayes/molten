// The whole of Molten, from a fresh install, in real browsers without a head. The model is stood in for by
// `stub-backend.mjs`, which uses the agent's real tools, so each run does the same.
//
//   An owner claims the install, makes a forge and asks the agent for an app, which appears as it is built. A
//   second person joins by invite with only a name. Each sees the other's moves and that they are here. What a
//   role does not allow is refused, for a person and for the agent acting for them, and the agent's refused move
//   waits for somebody who may make it. A role that is taken away is gone with the next request. People leave and are removed, forges are made, an app is taken out and put
//   back, and a phone signs in by a device link. Agents from outside come with a key that their person gave
//   them, which ends with that person's forge in the forge or when it is taken back.
//
// Screenshots go to MOLTEN_SHOTS, or `.molten/e2e/`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startStack } from "../scripts/dev.mjs";
import { BUILT_IN, compile } from "../shell/js/theme.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const shots = process.env.MOLTEN_SHOTS ?? join(root, ".molten/e2e");
mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "molten-e2e-"));
const stack = await startStack({ dataDir: dir, port: Number(process.env.MOLTEN_E2E_PORT ?? 18036), backend: join(here, "stub-backend.mjs") });
const browser = await chromium.launch();
const step = (text) => console.log(`ok  ${text}`);

async function person(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => { throw error; });
  page.on("dialog", (dialog) => dialog.accept());
  page.setDefaultTimeout(10_000);
  return page;
}
const pageOf = (page) => page.frameLocator("main.stage iframe");
const widget = (page) => page.frameLocator('[data-widget="chores/glance"] iframe');
const hereNow = (page) => page.locator(".person[data-here]");
const openApp = (page) => page.locator('[data-app="chores"]').getByRole("link", { name: "Open" }).click();
/** Run something in the app's page, in its frame, and say how it ended. */
const inFrame = (page, work) => page.frames().find((f) => f.parentFrame() && !f.isDetached()).evaluate(work);
/** Ask the agent from the box, and wait for the turn to end. */
async function ask(page, text) {
  await page.getByLabel("Ask the agent").fill(text);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const turn = page.locator(".turn", { hasText: text }).last();
  await turn.and(page.locator('[data-turn="Done"], [data-turn="Failed"]')).waitFor();
  return turn;
}
async function joins(link, name) {
  const page = await person();
  await page.goto(link);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  return page;
}
/** Have a person give an agent of their own a key, and read from the settings they are shown how it is used. */
async function connect(page, name) {
  if (!(await page.getByLabel("What the agent is called").isVisible())) await page.getByText("Connect an agent of your own").click();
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
  for (let i = 0; i < 100 && (await read()) !== want; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(await read(), want, what);
}
async function invite(admin, role) {
  if (!(await admin.getByLabel("They come in as").isVisible())) await admin.getByText("Manage this forge").click();
  await admin.getByLabel("They come in as").selectOption(role);
  await admin.getByRole("button", { name: "Make a link" }).click();
  return admin.locator('[data-manage="invites"] .link input').inputValue();
}

try {
  // The owner
  assert.ok(stack.ownerLink, "a fresh install prints its owner link");
  const ada = await person();
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Hayes house");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator(".person", { hasText: "Ada" }).waitFor();
  step("the owner link makes its opener the owner, who makes a forge");

  const late = await person();
  await late.goto(stack.ownerLink);
  await late.getByLabel("Your name").fill("Mallory");
  await late.getByRole("button", { name: "Set up" }).click();
  await late.getByRole("alert").waitFor();
  await late.context().close();
  step("the owner link works once");

  // The agent builds an app
  const built = await ask(ada, "Build us a chores app");
  await built.getByText("I built Chores").waitFor();
  assert.equal(await built.locator('.steps li[data-outcome="ok"]').count(), 3, `the turn says what the agent did: ${await built.locator(".steps").innerText()}`);
  await ada.locator('[data-app="chores"]').waitFor();
  await widget(ada).getByText("chores to do").waitFor();
  assert.equal((await fetch(`${stack.url.gateway}/apps/chores/ui/`)).status, 404, "a private app has no page for a stranger");
  step("the owner asks the agent for an app, and it is on the home screen with its widget, for the forge alone");

  // A second person
  const bo = await joins(await invite(ada, "viewer"), "Bo");
  await bo.locator('[data-app="chores"]').waitFor();
  await widget(bo).getByText("chores to do").waitFor();
  step("a second browser joins by the invite link with only a name, and sees the app");

  const used = await ada.locator('[data-manage="invites"] .link input').count();
  assert.equal(used, 0, "an invite that was used is no longer on offer");
  for (const page of [ada, bo]) {
    await hereNow(page).filter({ hasText: "Ada" }).waitFor();
    await hereNow(page).filter({ hasText: "Bo" }).waitFor();
  }
  step("each sees that both are here");

  // What the forge looks like
  const { graticule, ember } = BUILT_IN;
  await wears("a forge starts in the default theme", widget(bo), graticule, "light");
  await ada.getByLabel("Theme of this forge").selectOption({ label: ember.title });
  await wears("the admin's own widget changes as she picks", widget(ada), ember, "light");
  await wears("and so does the widget of somebody else who is there, without a reload", widget(bo), ember, "light");
  await wears("and the shell around it", bo, ember, "light");
  await bo.getByLabel("You", { exact: true }).click();
  assert.equal(await bo.getByLabel("Theme of this forge").count(), 0, "a viewer is not offered the forge's theme");
  await bo.getByRole("button", { name: "Dark" }).click();
  await wears("somebody who wants it dark has it dark", widget(bo), ember, "dark");
  await bo.getByLabel("Theme for you").selectOption({ label: graticule.title });
  await wears("and in a theme of their own", widget(bo), graticule, "dark");
  await wears("which is theirs alone", widget(ada), ember, "light");
  step("an admin picks a theme for the forge and every open frame changes with the shell; one person picks their own");

  await (await ask(ada, "Build us a palette app")).getByText("I built Palette").waitFor();
  await ada.locator('[data-app="palette"]').getByRole("link", { name: "Open" }).click();
  // One value is fine and one is an address, which no theme may hold.
  const moss = { tokens: { "color-text": "#12301f", "font-body": "Georgia, serif", "color-ground": "url(https://example.invalid/x)" } };
  await pageOf(ada).getByLabel("What it is called").fill("Moss");
  await pageOf(ada).getByLabel("Its values, as JSON").fill(JSON.stringify(moss));
  await pageOf(ada).getByRole("button", { name: "Keep it" }).click();
  await pageOf(ada).locator('li[data-theme="Moss"]:not([data-pending])').waitFor();
  await ada.goBack();
  await ada.getByLabel("Theme of this forge").selectOption({ label: "Moss (Palette)" });
  await wears("a theme that an app keeps is the forge's once an admin picks it", widget(ada), moss, "light");
  assert.equal(await ada.evaluate(() => getComputedStyle(document.body).backgroundColor), shade(graticule, "light", "color-ground"), "what is not a plain value never reaches the screen");
  await ada.locator('[data-manage="look"]').getByText("Left out of Moss").waitFor();
  await ada.locator('[data-manage="apps"] li', { hasText: "Palette" }).getByRole("button", { name: "Remove" }).click();
  await wears("and when the app leaves the forge, so does its theme", widget(ada), graticule, "light");
  await bo.getByRole("button", { name: "As my device" }).click();
  await bo.getByLabel("You", { exact: true }).click();
  step("an app offers themes as records, an admin picks one, and only its plain values are used");

  // Moves, by hand and through the agent
  await openApp(ada);
  await (await ask(ada, 'Add "Take out the bins"')).getByText("Added").waitFor();
  await pageOf(ada).locator('li[data-chore="Take out the bins"]').waitFor();
  await widget(bo).locator('li[data-chore="Take out the bins"]').waitFor();
  step("a chore that the owner has the agent add shows in her page and in the viewer's widget, without a reload");

  await openApp(bo);
  await pageOf(bo).locator('li[data-chore="Take out the bins"]').waitFor();
  assert.equal(await pageOf(bo).getByLabel("A new chore").isVisible(), false, "a viewer is offered no way to add");
  const tried = await inFrame(bo, () => molten.move("Chore", molten.newId(), "add", { title: "Sneaked in" }).then(() => "made", (error) => error.status));
  assert.equal(tried, 403, "the node refuses a viewer the move that an admin just made");
  const denied = await ask(bo, 'Add "Feed the cat"');
  await denied.locator('.steps li[data-outcome="refused"][data-answer="Waiting"]').waitFor();
  await denied.getByText("You may not add chores here").waitFor();
  const strayed = await ask(bo, "Look into molten");
  await strayed.locator('.steps li[data-outcome="refused"]').waitFor();
  const reached = await inFrame(bo, async () => {
    const outcome = async (work) => { try { return await work(); } catch { return "blocked"; } };
    return {
      session: await outcome(async () => (await fetch("/auth/session", { method: "POST" })).ok),
      shell: await outcome(() => parent.document.title),
      storage: await outcome(() => localStorage.length),
    };
  });
  assert.deepEqual(reached, { session: "blocked", shell: "blocked", storage: "blocked" }, "a page reaches neither the sign-in nor the shell");
  assert.equal(await pageOf(ada).locator("li").count(), 1, "and nothing was added");
  const bos = (await (await bo.context().request.post(`${stack.url.gateway}/auth/token`, { data: { app: "chores" } })).json()).token;
  const asBo = (path) => fetch(`${stack.url.node}${path}`, { headers: { Authorization: `Bearer ${bos}` } }).then((r) => r.status);
  assert.equal(await asBo("/automatons/chores/Chore"), 200);
  assert.equal(await asBo("/automatons/molten/Forge"), 404, "the node itself has a token for one app find no other, whoever asks it");
  step("a viewer is refused a move, and so is the agent acting for them, which is shown; no agent or token reaches beyond its app");

  // What the agent was refused, put to somebody who may
  assert.equal(await bo.locator("[data-asks]").count(), 0);
  await ada.goBack();
  const waits = ada.locator("[data-asks] li", { hasText: "Bo" });
  await waits.waitFor();
  await ada.screenshot({ path: join(shots, "approval.png") });
  await waits.getByRole("button", { name: "Do it" }).click();
  await ada.locator("[data-asks]").waitFor({ state: "detached" });
  await denied.locator('.steps li[data-answer="Approved"]', { hasText: "Ada" }).waitFor();
  await pageOf(bo).locator('li[data-chore="Feed the cat"]').waitFor();
  const log = await fetch(`${stack.url.node}/automatons/chores/Chore`, { headers: { Authorization: `Bearer ${stack.token({ subject: "p-check", roles: ["admin"] })}` } }).then((r) => r.json());
  assert.equal(log.rows.filter((r) => r.fields.title === "Feed the cat").length, 1, "and it was done once");
  await openApp(ada);
  step("the move the agent was refused waits for somebody in the forge who may make it, and is made as them when they say yes");

  // Roles, given and taken away
  await ada.goBack();
  await ada.getByLabel("Role of Bo").selectOption("participant");
  await pageOf(bo).getByRole("button", { name: "Finish Take out the bins" }).and(pageOf(bo).locator(":enabled")).click();
  await openApp(ada);
  await pageOf(ada).locator('li[data-status="Done"]', { hasText: "Bo" }).waitFor();
  step("promoted to participant, the second person finishes the chore, and the owner sees who did it");

  const held = (await (await bo.context().request.post(`${stack.url.gateway}/auth/token`, { data: { app: "chores" } })).json()).token;
  const reads = () => fetch(`${stack.url.gateway}/api/automatons/chores/tdata/Chore`, { headers: { Authorization: `Bearer ${held}` } }).then((r) => r.status);
  assert.equal(await reads(), 200);
  await ada.goBack();
  await ada.getByLabel("Role of Bo").selectOption("viewer");
  await ada.locator(".person", { hasText: "Bo" }).getByText("viewer").waitFor();
  assert.equal(await reads(), 401, "a token says nothing once its role is no longer its holder's");
  await pageOf(bo).getByRole("button", { name: "Reopen Take out the bins" }).and(pageOf(bo).locator(":disabled")).waitFor();
  step("a role that is taken away is gone with the next request, and the page shows it");

  // Leaving and being removed
  await bo.goBack();
  await bo.getByLabel("You", { exact: true }).click();
  await bo.getByRole("button", { name: "Leave Hayes house" }).click();
  await bo.getByText("Nothing here yet").waitFor();
  await ada.locator(".person", { hasText: "Bo" }).waitFor({ state: "detached" });
  step("somebody leaves a forge, and is out of it on both screens");

  const cy = await joins(await invite(ada, "editor"), "Cy");
  await widget(cy).locator("body").waitFor();

  // Agents from outside, each with a key that its person gave it
  const cys = await connect(cy, "Cy's laptop");
  const stamped = await cys("use_app", { app: "chores", thing: "Chore", move: "add", input: { title: "Buy stamps" }, why: "Cy asked for it." });
  assert.ok(stamped.ok, `an editor's agent adds a chore: ${stamped.text}`);
  await widget(ada).locator('li[data-chore="Buy stamps"]').waitFor();
  const repaged = await cys("set_app_interface", { app: "chores", files: { "index.html": "<p>Mine now</p>" }, why: "Trying." });
  assert.equal(repaged.ok, false, "an editor's agent changes no more of the app than an editor may");
  assert.equal((await cys("inspect_app", { app: "molten" })).ok, false, "and reaches nothing but the apps its key is for");

  const adas = await connect(ada, "Ada's desktop");
  const before = (await (await fetch(`${stack.url.node}/automatons/chores/surfaces`, { headers: { Authorization: `Bearer ${stack.token({ subject: "p-check", roles: ["admin"] })}` } })).json()).surface_version;
  const paged = await adas("set_app_interface", { app: "chores", files: { "index.html": readFileSync(join(root, "apps/chores/page.html"), "utf8") }, why: "The same page, put there from outside." });
  assert.ok(paged.ok, `an admin's agent changes the app: ${paged.text}`);
  const after = (await (await fetch(`${stack.url.node}/automatons/chores/surfaces`, { headers: { Authorization: `Bearer ${stack.token({ subject: "p-check", roles: ["admin"] })}` } })).json()).surface_version;
  assert.ok(after > before, "and the app has a new version of its page");
  step("agents from outside use and change an app over the gateway's /mcp, each with its person's role and for that forge's apps alone");

  await ada.locator("[data-connect] li", { hasText: "Ada's desktop" }).getByRole("button", { name: "Take back" }).click();
  await ada.locator("[data-connect] li", { hasText: "Ada's desktop" }).waitFor({ state: "detached" });
  assert.equal((await adas("inspect_app", { app: "chores" })).status, 401, "a key that was taken back is good no more");

  await ada.locator('[data-manage="people"] li', { hasText: "Cy" }).getByRole("button", { name: "Remove" }).click();
  await cy.getByText("Nothing here yet").waitFor();
  const gone = await cys("use_app", { app: "chores", thing: "Chore", move: "add", input: { title: "Left behind" }, why: "Trying after removal." });
  assert.equal(gone.status, 403, "the key of somebody who was removed does nothing with its very next call");
  await cy.context().close();
  step("somebody who is removed loses the forge without a reload, and their agent's key with it; a key that is taken back is refused");

  // A name that an app outside the forge has already
  const taken = await fetch(`${stack.url.node}/automatons`, { method: "POST", headers: { Authorization: `Bearer ${stack.builderToken()}` }, body: readFileSync(join(root, "apps/chores/chores.blood"), "utf8").replace('name: "chores"', 'name: "ledger"') });
  assert.equal(taken.status, 200);
  const squat = await ask(ada, "Build an app called ledger");
  await squat.locator('.steps li[data-outcome="refused"]').waitFor();
  assert.equal(await ada.locator('[data-app="ledger"]').count(), 0, "the forge does not get an app that was somebody's already");
  assert.equal((await ada.context().request.post(`${stack.url.gateway}/auth/token`, { data: { app: "ledger" } })).status(), 403, "and nobody in it gets a role there");
  const fresh = await ask(ada, "Build an app called errands");
  await fresh.getByText("I built errands").waitFor();
  assert.equal((await ada.context().request.post(`${stack.url.gateway}/auth/token`, { data: { app: "errands" } })).status(), 200, "an app that the agent built is the forge's once it is built");
  await ada.locator('[data-manage="apps"] li', { hasText: "Errands" }).getByRole("button", { name: "Remove" }).click();
  await ada.locator('[data-app="errands"]').waitFor({ state: "detached" });
  step("an agent builds under no name that an app outside the forge has, and what it builds is the forge's from then on");

  // Apps and forges
  await ada.locator('[data-manage="apps"] li', { hasText: "Chores" }).getByRole("button", { name: "Remove" }).click();
  await ada.locator('[data-app="chores"]').waitFor({ state: "detached" });
  await ada.locator('[data-offered="chores"]').getByRole("button", { name: "Add" }).click();
  await widget(ada).locator('li[data-chore="Feed the cat"]').waitFor();
  step("an app that is taken out of a forge is offered back to it, and added again");

  await openApp(ada);
  for (const title of ["Water the plants", "Fold the laundry"]) {
    await pageOf(ada).getByLabel("A new chore").fill(title);
    await pageOf(ada).getByRole("button", { name: "Add" }).click();
    await pageOf(ada).locator(`li[data-chore="${title}"]:not([data-pending])`).waitFor();
  }
  await ada.screenshot({ path: join(shots, "app-page.png") });
  await ada.goBack();
  await widget(ada).locator('li[data-chore="Fold the laundry"]').waitFor();
  // The home screen as it is when nothing is open.
  while (await ada.locator("main.home details[open]").count() > 0) await ada.locator("main.home details[open] > summary").first().click();
  await ada.getByRole("button", { name: "Hide" }).click();
  await ada.evaluate(() => scrollTo(0, 0));
  await ada.screenshot({ path: join(shots, "home.png") });

  // The owner's phone
  await ada.getByLabel("You", { exact: true }).click();
  await ada.getByRole("button", { name: "Sign in another device" }).click();
  const link = await ada.locator(".menu .link input").inputValue();
  const phone = await person({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
  await phone.goto(link);
  await phone.locator(".person", { hasText: "Ada (you)" }).waitFor();
  await widget(phone).locator('li[data-chore="Fold the laundry"]').waitFor();
  await phone.getByRole("button", { name: /^Show/ }).click();
  await phone.locator(".turn").first().waitFor();
  await phone.screenshot({ path: join(shots, "phone-home.png") });
  await openApp(phone);
  await pageOf(phone).locator('li[data-chore="Fold the laundry"]').waitFor();
  await phone.screenshot({ path: join(shots, "phone-app-page.png") });
  const other = await person();
  await other.goto(link);
  await other.getByText("Nothing here yet").waitFor();
  await other.context().close();
  step("a device link signs a phone in as the same person, once, with what she asked the agent");

  await ada.getByLabel("A new forge").fill("Trip to Lisbon");
  await ada.getByRole("button", { name: "Make it" }).click();
  await ada.getByRole("combobox", { name: "Forge" }).waitFor();
  assert.equal(await ada.getByRole("combobox", { name: "Forge" }).locator("option:checked").textContent(), "Trip to Lisbon");
  assert.equal(await ada.locator('[data-app="chores"]').count(), 0, "a new forge starts with no apps");
  step("the owner makes a second forge and is in it");

  console.log(`\nAll of it works. Screenshots are in ${shots}`);
} finally {
  await browser.close();
  await stack.stop();
  rmSync(dir, { recursive: true, force: true });
}

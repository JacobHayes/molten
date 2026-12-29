// A page for the owner that shows what Molten does now, with pictures and a few short recordings of the real
// screens:
//
//   mise run page         writes index.html and its pictures and recordings into MOLTEN_PAGE_DIR
//
// It runs a stack of its own with a stand-in for the model, like the end-to-end check, drives the shell and every
// app that comes with Molten as people would, and checks nothing. The shell's own screens are pictured in the
// light and in the dark, on a desktop and on a phone, and each app on a desktop in the light and on a phone in the
// dark. MOLTEN_PAGE_DIR is where the page goes (/srv/pages/molten if not given), MOLTEN_PAGE_PORT which four ports
// the stack has, and MOLTEN_PAGE_SERVICE_PORT the one port of what stands in for services outside: the provider
// that answers Triage's questions (`decide-standin.mjs`) and the service that Notify sends to.
//
// Only what was driven in this run is on the page: a step that fails ends the run, and no page is written.
//
// Nothing secret is on the page. A key, an owner link, an invite link or a machine's command of the stack is never
// on a screen when it is pictured: the fields that hold one are covered, and the links are not opened. At the end
// the page's text is read for every such value that the run saw, and the run fails if one is in it.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { BUILT_IN } from "../shell/js/theme.js";
import { standIn } from "./decide-standin.mjs";
import { ask, askBox, askForgeKey, asking, invite, menu, noProvider, open, root, start } from "./lib.mjs";

const out = process.env.MOLTEN_PAGE_DIR ?? "/srv/pages/molten";
mkdirSync(out, { recursive: true });
// What an earlier run left is taken away, and nothing else that is in the folder.
const OURS = /^(shot|clip)-[a-z0-9-]+\.(png|webm)$/;
for (const name of readdirSync(out)) if (OURS.test(name)) rmSync(join(out, name));

// One address stands in for the services outside: the provider of decide calls, and whatever Notify sends to.
const servicePort = Number(process.env.MOLTEN_PAGE_SERVICE_PORT ?? 18039);
process.env.MOLTEN_ALLOW_LOCAL_PROVIDERS = "1";
process.env.MOLTEN_NODE_FLAGS = `${process.env.MOLTEN_NODE_FLAGS ?? ""} --egress-override ntfy=http://127.0.0.1:${servicePort}`.trim();
const provider = await standIn(servicePort, { other: () => ({}) });
const { stack, stop, person, browser, record } = await start(Number(process.env.MOLTEN_PAGE_PORT ?? 18056), { harness: join(root, "e2e/page-harness.mjs") })
  .catch(async (error) => { await provider.stop(); throw error; });
const scratch = mkdtempSync(join(tmpdir(), "molten-page-"));
const programs = [];

const SIZES = {
  desktop: { viewport: { width: 1180, height: 780 }, deviceScaleFactor: 1.5 },
  phone: { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
/** Every look a screen of the shell is pictured in, and the two that each app is. */
const LOOKS = [["desktop", "light"], ["desktop", "dark"], ["phone", "light"], ["phone", "dark"]];
const APP_LOOKS = [["desktop", "light"], ["phone", "dark"]];
const LOOK_NAMES = { "desktop-light": "Desktop", "desktop-dark": "Desktop, dark", "phone-light": "Phone", "phone-dark": "Phone, dark" };
// The page of the app that is open. What a page has the shell show inside it is in frames beside this one.
const stage = (page) => page.frameLocator("main.stage > div > iframe");
const widget = (page, name = "chores/glance") => page.frameLocator(`[data-widget="${name}"] iframe`);
const inbox = (page) => page.frameLocator("[data-slot-inbox] iframe");
const settle = (page, ms = 400) => page.evaluate(() => document.fonts.ready).then(() => page.waitForTimeout(ms));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, look, ms = 30_000) {
  for (const end = Date.now() + ms; ;) {
    const seen = await look();
    if (seen) return seen;
    if (Date.now() > end) throw new Error(`this did not happen: ${what}`);
    await sleep(100);
  }
}
/** Everything of the stack that must not be on the page, as the run comes by it. */
const secrets = new Set([stack.ownerLink, new URL(stack.ownerLink).hash.split("=")[1]]);
const secret = (value) => { if (value) secrets.add(value); return value; };
const COVER = "#8793a0";

async function joins(link, name, options) {
  const page = await person(options);
  await page.goto(secret(link));
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await page.locator(".person", { hasText: `${name} (you)` }).waitFor();
  return page;
}

/** The strip at the foot with its last answer folded away, so that the app above it has the screen. */
async function folded(page) {
  if (!(await page.locator("[data-slot-ask]").isVisible())) return;
  await askBox(page).waitFor();
  const hide = asking(page).getByRole("button", { name: "Hide", exact: true });
  if (await hide.isVisible()) await hide.click();
}

/** Type as a person does, so that a recording shows it being typed. */
const type = (field, text) => field.pressSequentially(text, { delay: 28 });

/** A small picture of nothing in particular, as a PNG, for a file that has a preview. */
function png(width, height) {
  const chunk = (kind, data) => {
    const body = Buffer.concat([Buffer.from(kind), data]);
    const whole = Buffer.alloc(body.length + 8);
    whole.writeUInt32BE(data.length, 0);
    body.copy(whole, 4);
    whole.writeUInt32BE(crc32(body), body.length + 4);
    return whole;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set([40 + (x * 150) / width, 90 + (y * 120) / height, 170], y * (width * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** One picture of what somebody has on their screen at this moment, or of one part of it. */
async function snap(page, name, { target = page, mask = [] } = {}) {
  if (target === page && (await page.locator("main.stage").count())) await folded(page);
  // One part of a screen is taken in a window tall enough for the whole screen, so that the strip at the foot of
  // the window lies over none of it.
  const was = page.viewportSize();
  if (target !== page) await page.setViewportSize({ width: was.width, height: Math.min(4000, (await page.evaluate(() => document.documentElement.scrollHeight)) + 600) });
  await settle(page);
  await target.screenshot({ path: join(out, `shot-${name}.png`), mask, maskColor: COVER });
  if (target !== page) await page.setViewportSize(was);
  console.log(`ok  pictured ${name}`);
}

try {
  // ---- The owner and a forge
  const ada = await person({ ...SIZES.desktop, colorScheme: "light" });
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Hayes house");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator(".person", { hasText: "Ada" }).waitFor();
  const forge = new URL(ada.url()).hash.split("/")[2];
  const agentApp = `agent_${forge}`;
  const appOf = (template) => `${template}_${forge}`;
  const home = `${stack.url.gateway}/apps/molten/ui/#/f/${forge}`;
  await ada.locator(`[data-slot-ask="${agentApp}"]`).waitFor();
  /** Open an app of the forge and wait for something of its page. Answers with the page. */
  const goApp = async (page, app, ready) => {
    await page.goto(`${home}/${app}`);
    await stage(page).locator(ready).first().waitFor();
    return stage(page);
  };

  // Before anybody connected a model, the forge says so where the agent would be asked, and under Settings.
  await noProvider(ada).waitFor();
  await snap(ada, "no-model-home");
  // What an admin does first in a new forge is listed on its home screen, each step ticked once it is done.
  await snap(ada, "first-steps", { target: ada.locator("[data-first-steps]") });
  await open(ada, "settings");
  await ada.locator('[data-pays=""]').waitFor();
  await snap(ada, "no-model-settings");
  await open(ada);

  /** A browser of the owner's own with other eyes: another size, the dark, or one that is recorded. */
  const asAda = async (options) => {
    const context = await browser.newContext({ storageState: await ada.context().storageState(), ...options });
    const page = await context.newPage();
    page.on("dialog", (dialog) => dialog.accept());
    page.setDefaultTimeout(20_000);
    return page;
  };

  // ---- Recordings: a few seconds each, of what is better seen moving
  const clips = {};
  /**
   * Record `scene` in a browser of the owner's. The recording starts before the screen is there, so where the
   * scene itself starts is kept, and the page plays from there.
   */
  async function clip(name, to, scene) {
    const began = Date.now();
    const size = { width: 1180, height: 700 };
    const page = await asAda({ viewport: size, recordVideo: { dir: scratch, size }, colorScheme: "light" });
    await page.goto(to);
    let from = 0;
    await scene(page, async () => { await settle(page, 600); from = (Date.now() - began) / 1000; });
    await settle(page, 1200);
    await page.screenshot({ path: join(out, `clip-${name}.png`) });
    const length = (Date.now() - began) / 1000;
    await page.context().close();
    await page.video().saveAs(join(out, `clip-${name}.webm`));
    clips[name] = { from: Math.max(0, from - 0.3).toFixed(1), to: length.toFixed(1) };
    console.log(`ok  recorded ${name}`);
  }

  await clip("connect", `${home}/-/settings`, async (page, ready) => {
    const add = page.locator('[data-models="add"]');
    await add.getByLabel("What to call it").waitFor();
    await ready();
    await type(add.getByLabel("What to call it"), "House key");
    await type(add.getByLabel("Model", { exact: true }), "stub-1");
    // A password field: what is typed is dots on the screen, and it is no real key.
    await type(add.getByLabel("Key", { exact: true }), "not-a-real-key");
    await page.waitForTimeout(400);
    await add.getByRole("button", { name: "Connect" }).click();
    await page.locator('[data-connection][data-checked="ok"]').waitFor();
    await page.waitForTimeout(900);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
    await page.locator("[data-pays]:not([data-pays=''])").waitFor();
  });
  await ada.reload();
  await askBox(ada).waitFor();

  await clip("build", home, async (page, ready) => {
    await askBox(page).waitFor();
    await ready();
    await type(askBox(page), "Build us a chores app");
    await page.waitForTimeout(300);
    await asking(page).getByRole("button", { name: "Ask", exact: true }).click();
    await page.locator('[data-app="chores"]').getByRole("link", { name: "Open" }).waitFor({ timeout: 45_000 });
    await widget(page).getByText("chores to do").waitFor();
    await asking(page).locator('[data-run][data-status="Done"]').waitFor({ timeout: 45_000 });
  });

  // ---- A forge with something in it: chores, a second person, one whose agent was refused, a model that is lent
  await open(ada);
  await ada.reload();
  await askBox(ada).waitFor();
  for (const title of ["Take out the bins", "Water the plants", "Fold the laundry"]) await ask(ada, `Add "${title}"`);
  await widget(ada).getByRole("button", { name: "Finish Take out the bins" }).click();
  await open(ada, "settings");
  const key = ada.locator("[data-connection]", { hasText: "House key" });
  await ada.getByLabel("Let this forge use House key").check();
  await key.and(ada.locator("[data-lent]")).waitFor();
  await ada.locator("[data-share-pick]").selectOption(await key.getAttribute("data-connection"));
  await ada.locator("[data-shared]:not([data-shared=''])").waitFor();
  const cy = await joins(await invite(ada, "participant"), "Cy", { ...SIZES.desktop, colorScheme: "light" });
  const bo = await joins(await invite(ada, "viewer"), "Bo");
  await askBox(bo).waitFor();
  await ask(bo, 'Add "Feed the cat"');
  await open(ada);
  await ada.locator("[data-asks] li").waitFor();
  await bo.context().close();
  // The strip at the foot when nothing is being asked: one line.
  await ada.reload();
  await askBox(ada).waitFor();
  await snap(ada, "strip-rest", { target: ada.locator("[data-slot-ask]") });

  await clip("stream", `${home}/${agentApp}`, async (page, ready) => {
    const box = stage(page).getByLabel("Ask the agent").filter({ visible: true });
    await box.waitFor();
    await ready();
    await type(box, "Show me how a chore gets done");
    await page.waitForTimeout(300);
    await stage(page).getByRole("button", { name: "Ask", exact: true }).click();
    const run = stage(page).locator("[data-run]").last();
    await run.and(stage(page).locator('[data-status="Done"]')).waitFor({ timeout: 45_000 });
    // The diagram and the live HTML are drawn in frames of their own, a moment after the words.
    await run.locator("iframe").first().waitFor();
    await page.waitForTimeout(1800);
  });

  // ---- The Agent app: what it said on its way, and another app live in an answer
  const agent = await goApp(ada, agentApp, "#compose");
  const turnOf = (page, text) => stage(page).locator(".turn").filter({ has: stage(page).locator(".asked .text", { hasText: text }) }).last();
  const askAgent = async (text) => {
    await agent.getByLabel("Ask the agent").filter({ visible: true }).fill(text);
    await agent.getByRole("button", { name: "Ask", exact: true }).click();
    const turn = turnOf(ada, text);
    await turn.and(agent.locator('[data-status="Done"]')).waitFor({ timeout: 60_000 });
    return turn;
  };
  const told = await askAgent('Think aloud and add "Sweep the porch", slowly');
  await told.locator(".how").click();
  await told.locator(".steps li[data-said]").first().waitFor();
  await told.evaluate((turn) => turn.scrollIntoView({ block: "center" }));
  await snap(ada, "agent-how");
  // A run that is going is stopped by whoever asked it.
  await agent.getByLabel("Ask the agent").filter({ visible: true }).fill("Tell me about every chore, very slowly");
  await agent.getByRole("button", { name: "Ask", exact: true }).click();
  const halted = turnOf(ada, "Tell me about every chore, very slowly");
  await halted.locator("[data-stop]").click();
  await halted.and(agent.locator("[data-stopped]")).waitFor();
  await halted.evaluate((turn) => turn.scrollIntoView({ block: "center" }));
  await snap(ada, "agent-stopped");
  const shown = await askAgent("Show me the chores here");
  const embedded = (page) => page.locator("main.stage .embed[data-shown] iframe");
  const showEmbed = async (page) => {
    await turnOf(page, "Show me the chores here").locator(".room").evaluate((room) => room.scrollIntoView({ block: "center" }));
    await embedded(page).contentFrame().locator("[data-chore]").first().waitFor();
  };
  await shown.waitFor();
  await showEmbed(ada);

  // ---- Every other app that comes with Molten, from the catalog
  const TEMPLATES = [["requests", "Requests"], ["lunch", "Lunch"], ["files", "Files"], ["automations", "Automations", true], ["machines", "Machines"], ["triage", "Triage"], ["tasks", "Tasks"], ["notes", "Notes"], ["polls", "Polls"], ["palette", "Palette"], ["notify", "Notify"]];
  await open(ada, "manage", "apps");
  for (const [id, title, wide] of TEMPLATES) {
    const offered = ada.locator(`[data-template="${id}"]`);
    // An app whose agent works across the forge is not installed without a yes to exactly that.
    if (wide) await offered.getByRole("checkbox").check();
    await offered.getByRole("button", { name: `Install ${title}` }).click();
    await ada.locator(`[data-template="${id}"][data-state="installed"]`).waitFor({ timeout: 60_000 });
  }
  await open(ada);
  for (const [id] of TEMPLATES) await ada.locator(`[data-app="${appOf(id)}"]`).getByRole("link", { name: "Open" }).waitFor({ timeout: 30_000 });
  console.log("ok  installed every app of the catalog");

  // ---- Secrets, and Notify, which needs one
  await open(ada, "manage", "secrets");
  const secretsOf = ada.locator('[data-manage="secrets"]');
  const token = secretsOf.locator('[data-secret="ntfy_token"]');
  await token.and(ada.locator('[data-secret-state="needed"]')).waitFor({ timeout: 30_000 });
  await snap(ada, "secrets-needed", { target: secretsOf });
  // A password field, and no real key.
  await token.getByLabel("Key", { exact: true }).fill(secret("tk_not-a-real-key"));
  await token.getByLabel("Where it may be sent").fill("https://ntfy.sh");
  await token.getByRole("button", { name: "Set ntfy_token" }).click();
  await token.and(ada.locator('[data-secret-state="set"]')).waitFor();
  await snap(ada, "secrets-set", { target: secretsOf });
  const notify = await goApp(ada, appOf("notify"), "h1");
  await notify.getByLabel("Topic").fill("kitchen");
  await notify.getByLabel("Note").fill("The kettle is on");
  await notify.getByRole("button", { name: "Send" }).click();
  await notify.locator('li[data-status="Sent"]').waitFor();

  // ---- Requests, and Lunch, which asks through it
  const requests = appOf("requests");
  const waitingFor = (page, title) => stage(page).locator(`#waiting [data-title="${title}"]`);
  const ended = (page, title) => stage(page).locator(`#past [data-title="${title}"]`);
  async function askPeople(page, { title, kind, about, who = [], rule }) {
    const app = await goApp(page, requests, "#waiting-section");
    await app.getByRole("button", { name: "Ask people something" }).click();
    await app.getByLabel("What do you ask?").fill(title);
    if (kind) await app.locator("#kind").getByRole("button", { name: kind }).click();
    if (about) await app.getByLabel("Exactly what they approve").fill(about);
    for (const name of who) await app.locator("#people").getByLabel(name).check();
    if (rule) await app.getByLabel("It is decided by").selectOption({ label: rule });
    await app.getByRole("button", { name: "Ask", exact: true }).click();
    await app.locator(`[data-title="${title}"]`).first().waitFor();
  }
  // An approval of one exact thing, which is settled by its rule once the one who was asked agreed.
  await askPeople(ada, { title: "Pay the roofer?", kind: "An approval", about: "Pay 240 to Green Roofing for the gutter", who: ["Cy"], rule: "Everyone agreeing" });
  await goApp(cy, requests, "#waiting-section");
  await waitingFor(cy, "Pay the roofer?").getByRole("button", { name: "Approve" }).click();
  await ended(ada, "Pay the roofer?").and(stage(ada).locator('[data-status="Settled"][data-outcome="Approve"]')).waitFor();
  await ended(ada, "Pay the roofer?").locator("summary").click();
  await ended(ada, "Pay the roofer?").locator(".said li", { hasText: "Cy" }).waitFor();
  await snap(ada, "request-settled");
  // Something that waits for the owner, so that her inbox has a count.
  await askPeople(cy, { title: "Shall we get the big tent?" });
  await ada.locator('[data-inbox="1"]').waitFor();
  const lunch = await goApp(ada, appOf("lunch"), "h1");
  await lunch.getByLabel("The question").fill("Where to today?");
  await lunch.getByLabel("The places, one on each line").fill("Tacos\nRamen\nPizza");
  await lunch.getByLabel("It waits").selectOption({ label: "Until they have answered" });
  await lunch.getByRole("button", { name: "Ask everyone" }).click();
  await lunch.locator('[data-poll="Where to today?"][data-status="Open"]').waitFor();
  for (const page of [cy, ada]) {
    await goApp(page, requests, "#waiting-section");
    await waitingFor(page, "Where to today?").getByRole("button", { name: "Ramen" }).click();
  }
  await ended(ada, "Where to today?").and(stage(ada).locator('[data-outcome="Ramen"]')).waitFor();
  await ada.locator('[data-inbox="1"]').waitFor();

  // ---- Tasks, Notes and Polls
  const tasks = await goApp(ada, appOf("tasks"), "h1");
  const task = (title) => tasks.locator(`[data-task="${title}"]`);
  /** A task with what can be done to it unfolded. */
  const unfolded = async (title) => {
    if (!(await task(title).getByRole("group", { name: "Move to" }).isVisible())) await task(title).getByRole("button", { name: title }).click();
    await task(title).getByRole("group", { name: "Move to" }).waitFor();
    return task(title);
  };
  for (const title of ["Paint the fence", "Book the van", "Order the paint"]) {
    await tasks.getByLabel("A new task").fill(title);
    await tasks.getByRole("button", { name: "Add", exact: true }).click();
    await task(title).waitFor();
  }
  await (await unfolded("Paint the fence")).getByRole("group", { name: "Move to" }).getByRole("button", { name: "Doing" }).click();
  await tasks.locator('[data-column="Doing"] [data-task="Paint the fence"]').waitFor();
  await (await unfolded("Paint the fence")).getByLabel("Whose it is").selectOption({ label: "Cy" });
  await task("Paint the fence").getByText("Cy", { exact: true }).first().waitFor();
  await (await unfolded("Book the van")).getByRole("group", { name: "Move to" }).getByRole("button", { name: "Done" }).click();
  await tasks.locator('[data-column="Done"] [data-task="Book the van"]').waitFor();
  await (await unfolded("Order the paint")).getByRole("button", { name: "Take it" }).click();
  await task("Order the paint").getByRole("button", { name: "Let go of it" }).waitFor();

  const notes = await goApp(ada, appOf("notes"), "h1");
  await notes.getByRole("button", { name: "New note" }).click();
  await notes.getByLabel("Title").fill("Trip plan");
  await notes.getByLabel("Text, in Markdown").fill("We leave **Friday** at eight.\n\n- [x] book the van\n- [ ] pack the tent\n\n| who | brings |\n|---|---|\n| Cy | the stove |\n| Ada | the map |\n");
  await notes.getByRole("button", { name: "Done" }).click();
  await notes.locator("#body td", { hasText: "the stove" }).waitFor();

  const polls = await goApp(cy, appOf("polls"), "h1");
  await polls.getByRole("button", { name: "Ask something" }).click();
  await polls.getByLabel("The question").fill("Where do we eat?");
  await polls.getByLabel("Answer 1").fill("Thai");
  await polls.getByLabel("Answer 2").fill("Pizza");
  await polls.getByRole("button", { name: "Add an answer" }).click();
  await polls.getByLabel("Answer 3").fill("At home");
  await polls.getByRole("button", { name: "Ask", exact: true }).click();
  const answer = (page, what) => stage(page).locator(`[data-poll="Where do we eat?"] [data-option="${what}"]`);
  await answer(cy, "Pizza").click();
  await goApp(ada, appOf("polls"), '[data-poll="Where do we eat?"]');
  await answer(ada, "Pizza").click();
  await answer(ada, "Pizza").locator(".num").filter({ hasText: /^2$/ }).waitFor();

  // ---- Palette: a theme of the forge's own
  const palette = await goApp(ada, appOf("palette"), "h1");
  await palette.getByLabel("What it is called").fill("Harbour");
  await palette.getByLabel("Its values, as JSON").fill(JSON.stringify({ tokens: { "color-accent": "#0a6a7a", "radius-md": "10px" }, dark: { "color-accent": "#6fd3e0" } }));
  await palette.getByRole("button", { name: "Keep it" }).click();
  await palette.locator('li[data-theme="Harbour"]').waitFor();

  // ---- Files: a real upload through the browser's picker, and a file that is a place in the address
  const files = await goApp(ada, appOf("files"), "#find");
  const row = (page, name) => stage(page).locator(`[data-file="${name}"]`);
  await files.locator("#picker").setInputFiles([
    { name: "trip-notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Trip notes\n\nBring **boots** and a map.\n\n- tent\n- stove\n") },
    { name: "harbour.png", mimeType: "image/png", buffer: png(640, 420) },
    { name: "packing.csv", mimeType: "text/csv", buffer: Buffer.from("packed,item\nyes,tent\nno,stove\n") },
  ]);
  for (const name of ["trip-notes.md", "harbour.png", "packing.csv"]) await row(ada, name).waitFor({ timeout: 60_000 });
  // A file of megabytes over a line made slow, so that there is a moment in which it is part of the way.
  const line = await ada.context().newCDPSession(ada);
  const speed = (uploadThroughput) => line.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput });
  await line.send("Network.enable");
  await speed(350_000);
  await files.locator("#picker").setInputFiles({ name: "site-survey.zip", mimeType: "application/zip", buffer: randomBytes(2_000_000) });
  const going = files.locator('[data-sending="site-survey.zip"]');
  await until("the file being part of the way there", async () => { const sent = await going.locator("progress").evaluate((bar) => bar.value / bar.max).catch(() => 0); return sent > 0.2 && sent < 0.95; });
  await snap(ada, "files-upload");
  await speed(-1);
  await row(ada, "site-survey.zip").waitFor({ timeout: 90_000 });
  await line.detach();
  // A file that is open is a place: it is in the address, and the way back closes it.
  const place = {};
  const placeOf = (page) => decodeURIComponent(new URL(page.url()).hash).replace(forge, "…");
  place.list = placeOf(ada);
  await row(ada, "harbour.png").locator(".open").click();
  await until("the picture being drawn", () => files.locator("#shown img").evaluate((img) => img.naturalWidth === 640).catch(() => false));
  await until("the address naming the file", () => placeOf(ada).includes("at=file:"));
  place.file = placeOf(ada);
  await snap(ada, "files-open");
  await ada.goBack();
  await files.locator("#viewer-name").waitFor({ state: "hidden" });
  await row(ada, "harbour.png").waitFor();
  place.back = placeOf(ada);
  await snap(ada, "files-back");
  // A deleted file is kept for thirty days, and Deleted says how many are left.
  await files.locator("#picker").setInputFiles({ name: "old-plan.txt", mimeType: "text/plain", buffer: Buffer.from("Last year's plan.\n") });
  await row(ada, "old-plan.txt").waitFor();
  await row(ada, "old-plan.txt").locator(".more").click();
  await files.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await row(ada, "old-plan.txt").waitFor({ state: "detached" });
  await files.locator("#trash-link").click();
  await row(ada, "old-plan.txt").waitFor();
  await snap(ada, "files-deleted");

  // ---- Machines: the real program, on a folder of this run's own
  const machinesApp = appOf("machines");
  const machines = await goApp(ada, machinesApp, "h1");
  await machines.getByLabel("Attach a machine").fill("Build box");
  // The shell asks whether the page may have a key for the program, and these pages say yes to what they are asked.
  await machines.getByRole("button", { name: "Get its command" }).click();
  const field = machines.getByLabel("Command to run on the machine");
  const command = secret(await until("the command", async () => (await field.inputValue().catch(() => "")) || null));
  const [fetchLine, joinLine] = command.split("\n");
  const [, address, code] = joinLine.match(/join (\S+) (\S+)/);
  // The command holds a code that the program trades for its key, once. Neither is for a picture.
  secret(code);
  secret(code.split(".")[0]);
  await machines.locator('#hosts li[data-host="Build box"][data-status="Offered"]').waitFor();
  // The command holds a one-time code, so it is covered.
  await snap(ada, "machine-command", { mask: [field] });
  await machines.getByRole("button", { name: "Done" }).click();
  // The program comes from Molten itself, as the command's first line fetches it, and is started as a person would.
  const programFile = join(scratch, "molten-machine.mjs");
  const fetched = await fetch(fetchLine.match(/(https?:\S+)/)[1]);
  if (!fetched.ok) throw new Error(`Molten did not serve the machine's program: ${fetched.status}`);
  writeFileSync(programFile, await fetched.text());
  const folder = join(scratch, "project");
  mkdirSync(folder);
  programs.push(spawn(process.execPath, [programFile, "join", address, code, "--folder", folder, "--name", "buildbox-1"], { cwd: scratch, env: { ...process.env, MOLTEN_MACHINE_HOME: join(scratch, "kept") }, stdio: "ignore" }));
  const host = machines.locator('#hosts li[data-host="Build box"]');
  await machines.locator('#hosts li[data-host="Build box"][data-status="Joined"]').waitFor({ timeout: 30_000 });
  await host.getByRole("button", { name: "Admit Build box" }).click();
  await machines.locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
  await machines.locator("#run-panel").waitFor();
  const job = (what, status) => machines.locator(`#jobs li[data-what=${JSON.stringify(what)}][data-status="${status}"]`);
  async function run(kind, what, text) {
    await machines.getByRole("button", { name: kind, exact: true }).click();
    await machines.locator('#run [name="what"]').fill(what);
    if (text !== undefined) await machines.getByLabel("What the file holds").fill(text);
    await machines.locator("#run button.primary").click();
  }
  await run("Write a file", "notes/today.md", "# Today\n\nShip the fence plan.\n");
  await job("notes/today.md", "Done").waitFor();
  const COMMAND = "echo molten-$((6 * 7)) && ls notes";
  await run("Command", COMMAND);
  await job(COMMAND, "Done").waitFor();
  const workspace = await stage(ada).locator("body").evaluate(() => molten.list("Workspace").then((rows) => rows[0].id));

  // ---- An agent from outside, with a key for the apps that are here now
  await open(ada, "settings");
  await ada.getByLabel("What the agent is called").fill("My laptop's agent");
  await ada.getByRole("button", { name: "Make a key" }).click();
  const snippet = ada.getByLabel("MCP settings");
  await snippet.waitFor();
  const made = JSON.parse(await snippet.inputValue()).mcpServers.molten;
  secret(made.headers.Authorization);
  secret(made.headers.Authorization.replace(/^Bearer /, ""));
  const outside = ada.locator("[data-connect]");
  // The key is a real one, of a stack that is gone a moment later. It is covered all the same.
  await snap(ada, "outside-agent", { target: outside, mask: [outside.locator("[data-secret] input"), snippet] });
  // That agent asks for a command on the machine. Nothing runs until a person says yes to exactly that command.
  const asked = await fetch(made.url, { method: "POST", headers: { ...made.headers, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "use_app", arguments: { app: machinesApp, thing: "Job", move: "exec", id: "agent-tests", input: { workspace, command: "npm test -- --watch=false", reason: "To see that the tests pass before the fence plan goes in." }, why: "Ada asked me to run the tests." } } }) }).then((answer) => answer.json());
  if (!asked.result || asked.result.isError) throw new Error(`the agent's ask was not taken: ${JSON.stringify(asked).slice(0, 300)}`);
  await goApp(ada, machinesApp, '#waiting li[data-ask="agent-tests"]');

  // ---- A key for the whole forge, which waits for an admin
  await askForgeKey(cy, "Cy's build agent");
  const theirs = cy.locator("[data-connect]");
  await theirs.locator('[data-key][data-key-state="waiting"]', { hasText: "Cy's build agent" }).waitFor();
  await snap(cy, "key-asked", { target: theirs });
  await open(ada, "manage", "people");
  const keys = ada.locator('[data-manage="keys"]');
  await keys.locator('[data-wide-key][data-state="waiting"]').waitFor();
  await snap(ada, "key-waiting", { target: keys });
  await keys.getByRole("button", { name: "Approve Cy's build agent" }).click();
  await keys.locator('[data-wide-key][data-state="approved"]').waitFor();
  await snap(ada, "key-approved", { target: keys });
  await theirs.locator('[data-key][data-key-state="approved"]', { hasText: "Cy's build agent" }).waitFor();
  await snap(cy, "key-approved-theirs", { target: theirs });

  // ---- Automations: a move that came due and was made by itself, and a prompt run by hand
  const automationsApp = appOf("automations");
  const automations = await goApp(ada, automationsApp, "h1");
  const detail = automations.locator("#detail-view");
  // The tender says which apps the forge has a moment after the app came in, and then they are offered by name.
  await until("the forge's apps being offered to an automation", async () => {
    await automations.getByRole("button", { name: "New automation" }).click();
    await automations.getByRole("button", { name: "Make a move" }).click();
    if (await automations.locator('select[name="app"] option[value="chores"]').count()) return true;
    await automations.getByRole("button", { name: "Cancel" }).click();
    await sleep(1000);
    return false;
  }, 60_000);
  await automations.getByLabel("What to call it").fill("Bins on Thursday");
  await automations.locator('select[name="app"]').selectOption("chores");
  await automations.locator('select[name="record_pick"]').selectOption("Chore");
  await automations.locator('select[name="move_pick"]').selectOption("add");
  await automations.getByLabel("With what, as JSON").fill(JSON.stringify({ title: "Put the bins by the road" }));
  await automations.getByLabel("How often").selectOption("once");
  // This minute, on the wall where the browser is: it is due at once.
  await automations.locator('input[name="start"]').fill(await ada.evaluate(() => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)));
  await automations.getByRole("button", { name: "Save" }).click();
  await detail.and(automations.locator('[data-automation="Bins on Thursday"]')).waitFor();
  await detail.locator('[data-outcome="ok"]').waitFor({ timeout: 60_000 });
  await detail.getByRole("button", { name: /All automations/ }).click();
  await automations.getByRole("button", { name: "New automation" }).click();
  await automations.getByLabel("What to call it").fill("Herbs");
  await automations.getByLabel("What the agent is asked").fill('add "Water the herbs"');
  await automations.getByLabel("How often").selectOption("weekly");
  await automations.getByRole("checkbox", { name: "Chores", exact: true }).check();
  await automations.getByRole("button", { name: "Save" }).click();
  await detail.and(automations.locator('[data-automation="Herbs"]')).waitFor();
  await detail.getByRole("button", { name: "Run now" }).click();
  await detail.locator('[data-outcome="ok"]').waitFor({ timeout: 60_000 });

  // One that would reach the whole forge waits for an admin, who is asked in their inbox to approve that one move.
  const theirAutomations = await goApp(cy, automationsApp, "h1");
  await theirAutomations.getByRole("button", { name: "New automation" }).click();
  await theirAutomations.getByLabel("What to call it").fill("Spring clean");
  await theirAutomations.getByLabel("What the agent is asked").fill("Look over every app and tidy what is stale");
  await theirAutomations.getByRole("checkbox", { name: /whole forge/ }).check();
  await theirAutomations.getByRole("button", { name: "Save" }).click();
  await theirAutomations.locator('#detail-view[data-automation="Spring clean"][data-status="Waiting"]').waitFor();
  await ada.locator('[data-inbox="2"]').click();
  const approval = inbox(ada).locator("[data-request]", { hasText: "Spring clean" });
  await approval.waitFor();
  await snap(ada, "approval-move", { target: ada.locator("[data-slot-inbox]") });
  // The inbox leads to the ask itself, where the move is shown exactly beside the answer.
  await approval.getByRole("button", { name: /^Answer/ }).click();
  const exact = stage(ada).locator("#waiting [data-request]", { hasText: "Spring clean" });
  await exact.locator(".about pre").waitFor();
  await snap(ada, "approval-open");
  await exact.getByRole("button", { name: "Approve" }).click();
  await theirAutomations.locator('#detail-view[data-automation="Spring clean"][data-status="Active"]').waitFor();
  await ada.reload();
  await ada.locator('[data-inbox="1"]').waitFor();

  // ---- Triage, whose questions the stand-in for a decision provider answers
  await open(ada, "settings");
  const add = ada.locator('[data-models="add"]');
  const wire = add.getByLabel("Wire API");
  if ((await wire.evaluate((el) => el.tagName)) === "SELECT") await wire.selectOption("openai-completions");
  await add.getByLabel("Base address").fill(provider.url);
  await add.getByLabel("What to call it").fill("Decisions");
  await add.getByLabel("Model", { exact: true }).fill("stand-in-chat");
  await add.getByLabel("Key", { exact: true }).fill(secret("a-key-for-the-stand-in"));
  await add.locator("details.more summary").click();
  await add.getByLabel("Questions from apps are answered by").selectOption("openrouter");
  await add.getByRole("button", { name: "Connect" }).click();
  const decisions = ada.locator("[data-connection]", { hasText: "Decisions" });
  await decisions.and(ada.locator('[data-checked="ok"]')).waitFor();
  // Of her two connections, this is the one that her own runs and questions here go to.
  const deciding = await decisions.getAttribute("data-connection");
  await ada.locator("[data-prefer]").selectOption(deciding);
  await ada.locator(`[data-pays="${deciding}"]`).waitFor();
  const triage = await goApp(ada, appOf("triage"), "#cut");
  await triage.getByRole("status").waitFor({ state: "hidden" });
  const note = (text) => triage.locator("li[data-note]", { hasText: text });
  for (const [text, where] of [
    ["FINAL NOTICE: your electricity bill of $84.20 was due last Friday. Pay by tomorrow to avoid a late fee.", "yes"],
    ["Newsletter: ten ways to stack a dishwasher.", "no"],
    ["Can you pick up Sam from practice? Maybe today, maybe Thursday.", "unsure"],
  ]) {
    await triage.getByLabel("A new message").fill(text);
    await triage.getByRole("button", { name: "Add", exact: true }).click();
    await note(text.slice(0, 20)).and(triage.locator(`[data-judged="true"][data-place="${where}"]`)).waitFor({ timeout: 45_000 });
  }
  console.log("ok  drove every app");

  // ---- Pictures: the shell's screens in every look, and each app on a desktop in the light and on a phone in the dark
  const APPS = {
    chores: ["chores", async (app) => { await app.locator("[data-chore]").first().waitFor(); }],
    requests: [requests, async (app) => {
      await app.locator('#waiting [data-title="Shall we get the big tent?"]').waitFor();
      await app.locator('#past [data-title="Pay the roofer?"]').waitFor();
    }],
    lunch: [appOf("lunch"), async (app) => { await app.locator('[data-poll="Where to today?"][data-status="Decided"]').waitFor(); }],
    files: [appOf("files"), async (app) => { await app.locator('[data-file="site-survey.zip"]').waitFor(); }],
    automations: [automationsApp, async (app) => {
      await app.locator('#list [data-automation="Bins on Thursday"]').click();
      await app.locator("#detail-view").locator('[data-outcome="ok"]').first().waitFor();
    }],
    machines: [machinesApp, async (app) => {
      await app.locator('#hosts li[data-host="Build box"][data-status="Live"]').waitFor();
      await app.locator('#waiting li[data-ask="agent-tests"]').waitFor();
      await app.locator(`#jobs li[data-what=${JSON.stringify(COMMAND)}] summary`).click();
      // What the program says of the computer it runs on, and where its folder is there, is this machine's own.
    }, (app) => [app.locator("#hosts li[data-host] small", { hasText: "runs as" }), app.locator("#hosts .folders code")]],
    triage: [appOf("triage"), async (app) => { await app.locator('li[data-note][data-place="yes"]').first().waitFor(); }],
    tasks: [appOf("tasks"), async (app) => { await app.locator('[data-task="Order the paint"]').waitFor(); }],
    notes: [appOf("notes"), async (app) => {
      await app.locator('[data-note="Trip plan"]').getByRole("button").click();
      await app.locator("#body td", { hasText: "the stove" }).waitFor();
    }],
    polls: [appOf("polls"), async (app) => { await app.locator('[data-poll="Where do we eat?"]').waitFor(); }],
    palette: [appOf("palette"), async (app) => { await app.locator('li[data-theme="Harbour"]').waitFor(); }],
    notify: [appOf("notify"), async (app) => { await app.locator('li[data-status="Sent"]').waitFor(); }],
  };
  for (const [size, scheme] of LOOKS) {
    const { width, height } = SIZES[size].viewport;
    const page = await asAda({ ...SIZES[size], colorScheme: scheme });
    const shot = async (name, { whole, mask = [] } = {}) => {
      if (whole) {
        await page.evaluate(() => scrollTo(0, 0));
        // The whole of a page is taken by making the window as tall as the page, so that what sticks to an
        // edge stays there.
        await page.setViewportSize({ width, height: Math.min(4200, Math.max(height, await page.evaluate(() => document.documentElement.scrollHeight))) });
      }
      await settle(page);
      await page.screenshot({ path: join(out, `shot-${name}-${size}-${scheme}.png`), mask, maskColor: COVER });
      if (whole) await page.setViewportSize({ width, height });
    };
    /** A picture of the app that is open, with the window made as tall as the app's page is, within reason. */
    const shotApp = async (name, mask) => {
      await folded(page);
      const html = stage(page).locator("html");
      await html.evaluate(() => scrollTo(0, 0));
      for (let i = 0; i < 2; i++) {
        const more = await html.evaluate((el) => el.scrollHeight - el.clientHeight);
        if (more > 0) await page.setViewportSize({ width, height: Math.min(2600, page.viewportSize().height + more) });
      }
      await shot(name, { mask });
      await page.setViewportSize({ width, height });
    };

    await page.goto(home);
    await widget(page).locator('li[data-chore="Fold the laundry"]').waitFor();
    await askBox(page).waitFor();
    await page.locator("[data-asks] li").waitFor();
    await shot("home", { whole: true });

    // The inbox: its count on the bar, and what waits behind it.
    await page.locator('[data-inbox="1"]').click();
    await inbox(page).locator('[data-title="Shall we get the big tent?"]').waitFor();
    await shot("inbox");
    // It is closed again in a page that was loaded anew.
    await page.reload();
    await askBox(page).waitFor();

    await menu(page);
    await shot("menu");
    await page.keyboard.press("Escape");

    // The go-to list, which every screen has on its bar and Ctrl or Cmd with K opens.
    await page.locator("[data-launcher]").first().click();
    await page.locator("[data-launcher-open] [role=option]").first().waitFor();
    await shot("go-to");
    await page.keyboard.press("Escape");
    await page.locator("[data-launcher-open]").waitFor({ state: "detached" });

    await open(page, "settings");
    await page.locator("[data-connection][data-checked]").first().waitFor();
    await shot("settings", { whole: true });

    await open(page, "manage");
    await page.locator("[data-app-row]").first().waitFor();
    await page.locator('[data-template][data-state="installed"]').first().waitFor();
    await page.locator('[data-secret="ntfy_token"][data-secret-state="set"]').waitFor();
    // An invite that nobody used yet is a link that lets somebody in. None is open here, and none may be pictured.
    if (await page.locator('[data-manage="invites"] .link input').count()) throw new Error("an invite link would have been in a picture");
    await shot("manage", { whole: true });
    // Each part of Manage has an address of its own.
    await page.locator('nav.parts [data-part="apps"]').click();
    await page.locator('main[data-screen="manage"][data-section="apps"] [data-app-row]').first().waitFor();
    await shot("manage-apps", { whole: true });
    await open(page, "manage", "look");

    await page.getByLabel("Theme of this forge").selectOption({ label: BUILT_IN.ember.title });
    await open(page);
    await widget(page).locator('li[data-chore="Fold the laundry"]').waitFor();
    await shot("ember", { whole: true });
    await open(page, "manage", "look");
    await page.getByLabel("Theme of this forge").selectOption({ label: BUILT_IN.graticule.title });

    await page.goto(`${home}/${agentApp}`);
    const reply = turnOf(page, "Show me how a chore gets done");
    await reply.locator("iframe").first().waitFor();
    await reply.evaluate((turn) => turn.scrollIntoView({ block: "start" }));
    await settle(page, 1800);
    await shot("agent");

    if (APP_LOOKS.some(([s, c]) => s === size && c === scheme)) {
      for (const [name, [app, ready, covered = () => []]] of Object.entries(APPS)) {
        await page.goto(`${home}/${app}`);
        await ready(stage(page));
        await shotApp(name, covered(stage(page)));
      }
      await page.goto(`${home}/${agentApp}`);
      await showEmbed(page);
      await shot("embed");
    }
    await page.context().close();
    console.log(`ok  pictured ${size}, ${scheme}`);
  }

  // ---- Chores from the catalog, beside the one the agent built: a chore with a day, that comes back, in turns
  await open(ada, "manage", "apps");
  await ada.locator('[data-template="chores"]').getByRole("button", { name: "Install Chores" }).click();
  await ada.locator('[data-template="chores"][data-state="installed"]').waitFor({ timeout: 60_000 });
  const planned = await goApp(ada, appOf("chores"), "#add:not([hidden])");
  await planned.getByLabel("A new chore").fill("Take the bins out");
  await planned.getByLabel("The day it is due, if it has one").fill(new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10));
  await planned.getByRole("button", { name: "Add", exact: true }).click();
  const bins = planned.locator('[data-chore="Take the bins out"]');
  await bins.getByRole("button", { name: "When Take the bins out is due" }).click();
  const when = planned.locator("form.plan");
  await when.getByLabel("Comes back").selectOption("7");
  await when.getByLabel("Ada (you)", { exact: true }).check();
  await when.getByLabel("Cy", { exact: true }).check();
  await when.getByRole("button", { name: "Save" }).click();
  await bins.locator(".meta", { hasText: "turn" }).waitFor();
  await bins.locator(".meta", { hasText: "week" }).waitFor();
  await snap(ada, "chore-plan");

  // ---- One picture of one part of a screen
  await open(ada, "manage", "look");
  const look = ada.locator('[data-manage="look"]');
  await look.locator("details.more > summary").click();
  await look.getByLabel("What it is called").fill("Faint");
  await look.getByLabel("Its values, as JSON").fill(JSON.stringify({ tokens: { "color-muted": "#b9c2cc", "color-accent": "#0a7a5a", "radius-md": "8px" } }));
  await look.getByRole("button", { name: "Keep it" }).click();
  await look.locator("li[data-theme]", { hasText: "Faint" }).waitFor();
  await ada.getByLabel("Theme of this forge").selectOption({ label: "Faint" });
  await look.locator("[data-theme-hard]").waitFor();
  await look.locator("details.more > summary").click();
  await snap(ada, "look-warning", { target: look });

  // ---- The page itself
  const html = render({ clips, address: new URL(made.url).pathname, place });
  for (const value of secrets) if (html.includes(value)) throw new Error("the page would have held something secret of the stack, and was not written");
  writeFileSync(join(out, "index.html"), html);
  console.log(`\nThe page is in ${out}`);
} catch (error) {
  // Never beside the page: a picture of a failure may show what the page must not.
  const kept = join(root, ".molten/page");
  mkdirSync(kept, { recursive: true });
  console.error(`\nWhat was open when it failed is in ${await record(kept, error).catch(() => "nothing: it could not be written")}`);
  throw error;
} finally {
  for (const child of programs) if (child.exitCode === null) child.kill("SIGKILL");
  await stop();
  await provider.stop();
  rmSync(scratch, { recursive: true, force: true });
}

// ---- What the page says

function quoted(text) {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** A picture that the reader may see in each look it was taken in. The first is the one that is shown. */
function figure(name, caption, looks = LOOKS) {
  const files = looks.map(([size, scheme]) => `${size}-${scheme}`);
  return `<figure class="shot" data-shot="${name}" data-size="${looks[0][0]}">
  <div class="pick" role="group" aria-label="Which picture">${files.map((look, i) => `<button type="button" data-look="${look}" aria-pressed="${i === 0}">${LOOK_NAMES[look]}</button>`).join("")}</div>
  <a href="shot-${name}-${files[0]}.png"><img src="shot-${name}-${files[0]}.png" alt="${quoted(caption)}" loading="lazy"></a>
  <figcaption>${caption}</figcaption>
</figure>`;
}
/** A picture of an app, on a desktop in the light and on a phone in the dark. */
function app(name, caption) {
  return figure(name, caption, APP_LOOKS);
}
function single(name, caption, narrow = false) {
  return `<figure class="shot one${narrow ? " narrow" : ""}"><a href="shot-${name}.png"><img src="shot-${name}.png" alt="${quoted(caption)}" loading="lazy"></a><figcaption>${caption}</figcaption></figure>`;
}
function film(name, clip, caption) {
  return `<figure class="clip">
  <video controls muted playsinline preload="metadata" poster="clip-${name}.png" src="clip-${name}.webm#t=${clip.from},${clip.to}"></video>
  <figcaption>${caption}</figcaption>
</figure>`;
}
function steps(...items) {
  return `<ol class="try">${items.map((item) => `<li>${item}</li>`).join("")}</ol>`;
}

function render({ clips, address, place }) {
  const made = new Date().toISOString().slice(0, 10);
  const at = (hash) => `<code>${quoted(hash)}</code>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Molten: what it does now, in pictures</title>
<style>
  :root { color-scheme: light dark; --ink: light-dark(#14181d, #e8ecf1); --quiet: light-dark(#56616d, #a3adb8); --paper: light-dark(#fbfbfa, #15181c); --card: light-dark(#ffffff, #1d2126); --line: light-dark(#d9dde2, #333941); --mark: light-dark(#1f5fbf, #8ab4f8); }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: var(--ink); font: 17px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 860px; margin: 0 auto; padding: 32px 20px 96px; }
  h1 { font-size: 1.9rem; line-height: 1.2; margin: 0 0 8px; }
  h2 { font-size: 1.4rem; line-height: 1.25; margin: 56px 0 8px; padding-top: 20px; border-top: 1px solid var(--line); }
  h3 { font-size: 1.05rem; margin: 28px 0 6px; }
  p { margin: 0 0 12px; }
  a { color: var(--mark); }
  .lead { color: var(--quiet); font-size: 1.05rem; }
  .small { color: var(--quiet); font-size: 0.9rem; }
  nav { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 20px 0 0; font-size: 0.95rem; }
  code { font: 0.9em ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--card); border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; overflow-wrap: anywhere; }
  ol.try { margin: 0 0 14px; padding-left: 1.4em; }
  ol.try li { margin: 4px 0; }
  ol.try::before { content: "Try it"; display: block; margin-left: -1.4em; font-size: 0.8rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--quiet); }
  figure { margin: 18px 0 26px; }
  figure img, figure video { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--card); }
  figure[data-size="phone"] img { width: min(100%, 320px); margin: 0 auto; }
  figure.narrow img { width: min(100%, 400px); }
  figcaption { color: var(--quiet); font-size: 0.9rem; margin-top: 6px; }
  .pick { display: flex; gap: 4px; margin-bottom: 6px; }
  .pick button { font: inherit; font-size: 0.8rem; color: var(--quiet); background: none; border: 1px solid var(--line); border-radius: 6px; padding: 2px 9px; cursor: pointer; }
  .pick button[aria-pressed="true"] { color: var(--ink); background: var(--card); border-color: var(--quiet); }
</style>
<script src="/_annotations/annotate.js" defer></script>
</head>
<body>
<main>
<h1>Molten: what it does now, in pictures</h1>
<p class="lead">What a person can do in Molten now, area by area. Every picture and recording is of the real screens, taken in one run on a throwaway install, so the people, chores and messages in them are made up. A stand-in answers for the model, for the provider that Triage asks, and for the service that Notify sends to. Everything else is the real thing, the machine's program included.</p>
<p class="small">Made ${made}. Each picture opens in the light on a desktop. The buttons above a picture show it in its other looks. Select any text to leave a comment.</p>
<nav><a href="#shell">The shell</a><a href="#agent">Agent</a><a href="#models">Models</a><a href="#catalog">Catalog and slots</a><a href="#requests">Requests and Lunch</a><a href="#files">Files</a><a href="#machines">Machines</a><a href="#automations">Automations</a><a href="#triage">Triage</a><a href="#starters">Tasks, Notes, Polls, Chores</a><a href="#secrets">Secrets and Notify</a><a href="#themes">Themes and Palette</a><a href="#outside">Agents from outside</a></nav>

<h2 id="shell">The shell</h2>
<p>A <strong>forge</strong> is a group of people and the apps they share. Molten itself draws the bar, Settings, Manage and what waits for a yes. Everything else on a screen is a page of one of the forge's apps, in a frame of its own.</p>
${steps(
    "Open the site. The name of your forge is in the bar at the top.",
    "Open the menu behind your name, type a name under <em>A new forge</em> and press <em>Make it</em>. You land in it, and a few seconds later the box to ask the agent appears at the foot.",
    "With two forges, the name in the bar becomes a picker. Switch back with it.",
  )}
${figure("home", "Home in a forge with every app installed: a move waiting for a yes, the people, each app's widget, the apps, and the Agent app's box at the foot.")}
${figure("menu", "The menu behind your name: Settings, Manage, your name here, light or dark, and a theme for you.")}
<h3>No model connected</h3>
<p>Until somebody connects a model, the forge says so in the two places where it matters, with the way to connect one.</p>
${single("no-model-home", "A new forge before any model is connected: the strip at the foot says so in one line, with a button that leads to Settings.")}
${single("no-model-settings", "Settings in the same forge: the line at the top says that a run would have nothing to pay for it.")}
<h3>Getting started</h3>
<p>A new forge lists what its admin does first: connect a model, install an app, invite somebody, add a second device, ask the agent. Each step is ticked when the forge's own records show it is done, and the list goes when all are, or when it is put away.</p>
${single("first-steps", "The getting-started list on Home in a forge that was just made.")}
<h3>Going somewhere</h3>
<p>Every screen has <em>Go to</em> on its bar. It lists Home, every app and page of the forge and your other forges, narrows as you type, and opens with Ctrl or Cmd and K, also from inside an app's page.</p>
${figure("go-to", "The go-to list open over Home.")}
<h3>The inbox</h3>
<p>The bar has an Inbox once an app fills that slot, which Requests does when it is installed. Its button carries the count of what waits for you on every screen, and opens a sheet where you answer.</p>
${figure("inbox", "The inbox open on Home: one question waits for Ada, the count is on the button, and she can answer in the sheet.")}
<h3>A place in an app is in the address</h3>
<p>What is open inside an app, such as one file, one note or one automation, is part of the address (<code>?at=</code>). A reload comes back to it, a link leads to it, and the browser's Back leaves it. The run's own addresses are under the pictures, with the forge's name left out.</p>
${single("files-open", `A picture open in Files, at the address ${at(place.file)}.`)}
${single("files-back", `The same screen after the browser's Back: the file is closed and the address is ${at(place.back)} again.`)}

<h2 id="agent">Agent</h2>
<p>The agent is an app like any other, called Agent. Its box at the foot of each screen is one of its pages. Ask there for something quick, or open the app for whole conversations.</p>
${steps(
    "On Home, type <em>Build us a chores app</em> into the box at the foot and press <em>Ask</em>.",
    "The answer opens above the box and lists each thing the agent did. The new app shows up on Home while it is being built, with its widget.",
    "Open the Agent app from its tile and ask for something with a shape, such as a diagram or a table.",
  )}
${film("build", clips.build, "Asking for an app from Home: it lands under Apps, and its widget under At a glance.")}
${film("stream", clips.stream, "An answer arriving in the Agent app: text first, then a diagram, a table and a piece of live HTML.")}
${figure("agent", "The Agent app with a finished answer that holds a diagram, a table and live HTML.")}
<h3>Another app, live in an answer</h3>
<p>An answer can name an app of the forge, and the shell then shows that app's widget inside the answer, where it can be used.</p>
${figure("embed", "An answer in the Agent app with the Chores widget live inside it, drawn by the shell where the answer left room for it.", APP_LOOKS)}
<h3>How it got there</h3>
<p>What a model says between its tools is shown while it works, and then put away behind the answer. <em>How it got there</em> unfolds it, in order with what the agent did.</p>
${single("agent-how", "A finished run with How it got there unfolded: what the model said on the way, and the move it made, above its answer.")}
<h3>At rest, and stopped</h3>
<p>With nothing being asked, the strip at the foot shows the last answer as one line. A run that is going has a <em>Stop</em> beside it for whoever asked: the run ends there, and the next question is asked.</p>
${single("strip-rest", "The strip at the foot of Home at rest: the last answer in one line, above the box.")}
${single("agent-stopped", "A run that Ada stopped: it says so, and offers to ask again.")}

<h2 id="models">Models</h2>
<p>Each person connects their own model, per forge, under Settings. The key is sealed inside the browser for the runner alone before it is sent. Your own connection pays for what you ask, and a connection that its owner lends and an admin picks pays for people who have none.</p>
${steps(
    "Open the menu behind your name and choose <em>Settings</em>.",
    "Under <em>Connect a model</em>, pick a provider, give it a name, a model and your key, and press <em>Connect</em>.",
    "It appears under <em>Your connections</em> as <em>Being tried</em>, then <em>Works</em>.",
  )}
${film("connect", clips.connect, "Connecting a model: the key field shows dots, and is empty again once it is sent.")}
${figure("settings", "Settings: what pays for your next run, your connections, connecting a model, what the forge shares, and keys for agents of your own.")}

<h2 id="catalog">Catalog and slots</h2>
<p>Admins have a screen of their own, <em>Manage this forge</em>: invites, people and roles, the forge's apps, the catalog, what fills the shell, secrets, keys for the whole forge, and the look.</p>
<p>The <strong>catalog</strong> lists the apps that come with Molten. A copy is the forge's own. An app whose agent works in every app of the forge, as Agent and Automations do, is not installed until you tick the box that agrees to it. <strong>Slots</strong> are the parts of the screen that the forge hands to an app: <em>Ask</em> at the foot, <em>Inbox</em> on the bar, and <em>Home</em>.</p>
${steps(
    "Open the menu behind your name and choose <em>Manage this forge</em>.",
    "Under <em>Install an app</em>, press <em>Install</em> on one. It shows as <em>Being installed</em>, then <em>Installed</em>, and is on Home.",
    "Under <em>What fills the shell</em>, set <em>Ask</em> to <em>Nothing</em> and back to <em>Agent: Ask</em>.",
  )}
${figure("manage", "Manage this forge, with every app of the catalog installed but Chores, which the agent built here instead.")}
<p>Manage is in parts, each at an address of its own: People, Apps, Look and Secrets. <em>All</em> is every part on one screen.</p>
${figure("manage-apps", "The Apps part of Manage by itself: the catalog, the forge's apps, and what fills the shell.")}

<h2 id="requests">Requests and Lunch</h2>
<p><strong>Requests</strong> asks people something: a yes or no, one of several, words, or an approval of one exact thing. Each ask says who decides it and by what rule, and settles by itself once the rule is met. <strong>Lunch</strong> is a small app that asks through Requests and shows what came back.</p>
${app("requests", "Requests: one question waiting for Ada at the top, and below it what was decided.")}
${single("request-settled", "An approval that settled by its rule: everyone asked had to agree, Cy approved, and the exact thing that was approved is kept with it.")}
${app("lunch", "Lunch: a poll that was asked through Requests and decided once Ada and Cy had both answered there.")}

<h2 id="files">Files</h2>
<p>The files of a forge, in folders, with previews. A file goes from the browser to the node as its bytes, and the page says how far it is.</p>
${app("files", "Files: what the forge keeps, with a way to find a file by name and to upload more.")}
${single("files-upload", "A file of two megabytes on its way from the browser's own file picker, with a bar that shows how far it is.")}
${single("files-deleted", "Deleted: a file that was deleted is kept for thirty days, and its row says how many are left. An editor or an admin can delete it for good before that.")}

<h2 id="machines">Machines</h2>
<p>A computer is attached to a forge by running Molten's program on it with a command that the page shows once. An admin admits it, and its folder is then a workspace to run commands and read and write files in. What an agent asks to run waits for a person's yes to exactly that command.</p>
${single("machine-command", "Attaching a machine: the page shows the command to run on it. The command holds a short code that the program trades for its key once, within ten minutes. It is covered here all the same.")}
${app("machines", "Machines with one computer attached and live: a command an agent asked for waits for a yes or a no, and the log shows a command Ada ran with what it wrote. The line about the computer and the path of its folder are covered.")}

<h2 id="automations">Automations</h2>
<p>An automation has the agent do something, or makes one move in an app, at a time or on a schedule, as whoever set it up.</p>
${app("automations", "An automation that came due and fired by itself: its move added a chore, and the outcome is in its history.")}

<p>An automation that would reach the whole forge waits for an admin. Where the forge has Requests, the admins are asked in their inbox to approve exactly that one move, and the automation runs once one of them does.</p>
${single("approval-move", "Ada's inbox with the approval that Cy's automation asked for, above a question that she answers in one press.", true)}
${single("approval-open", "The same ask opened in Requests: the move it would make is shown exactly, beside Approve and Decline.")}

<h2 id="triage">Triage</h2>
<p>Triage asks a short typed question about each message, <em>does somebody have to do something about this?</em>, and sorts the message by the answer and by how sure it is. Below your cut-off, it is your call.</p>
${app("triage", "Triage after three messages: one sorted as needing somebody, one as able to wait, and one the stand-in was not sure enough about, left for Ada.")}

<h2 id="starters">Tasks, Notes, Polls and Chores</h2>
${app("tasks", "Tasks: a board of to do, doing and done, with whose each task is. A task that is taken off the board can be put back by an editor or an admin.")}
${app("notes", "Notes: a note written in Markdown, drawn with its ticks and its table. Editors and admins put a deleted note back.")}
${app("polls", "Polls: a question with bars that are as long as the picks are many, and who picked what. Whoever asked can open a closed poll again.")}
${app("chores", "Chores, the app the agent built at the start, with what Ada, the agent and the automations added. Editors reword a chore, and put back one that was taken off the list.")}
${single("chore-plan", "Chores from the catalog: a chore with a day it is due, that comes back every week, with Ada and Cy taking turns.")}

<h2 id="secrets">Secrets and Notify</h2>
<p>An app that calls a service outside names the key it needs and never holds it. An admin sets the key under Manage, with the one address it may be sent to, and the screen never shows it again. <strong>Notify</strong> is the demo: it sends a note through ntfy with such a key.</p>
${single("secrets-needed", "Secrets under Manage, right after Notify was installed: its key is needed, and where the app sends it is filled in.")}
${single("secrets-set", "The same section once the key is set: it says where the key goes and nothing of what it is.")}
${app("notify", "Notify after a note was sent with that key. In this run a stand-in on the same machine took the call, not ntfy.")}

<h2 id="themes">Themes and Palette</h2>
<p>How Molten looks is data: a named set of colours, type, spacing and shape that the bar, every screen and every app's page are drawn from at once. Two come with it, Graticule and Ember. A forge writes its own under Manage or in the <strong>Palette</strong> app. A theme that is hard to read in places is used, and says where.</p>
${steps(
    "Open the menu behind your name. <em>Light or dark</em> and <em>Theme for you</em> change it for you alone, in this forge.",
    "As an admin, open <em>Manage this forge</em> and pick Ember under <em>Look</em>. Everybody's open screens change without a reload.",
  )}
${figure("ember", "The same forge in Ember.")}
${app("palette", "Palette: a theme that the forge wrote for itself, and the form to write another.")}
${single("look-warning", "A theme that is hard to read in places is used, and the picker says which pairs are hard to tell apart.", true)}

<h2 id="outside">Agents from outside</h2>
<p>An agent that runs somewhere else, such as Claude Code on your laptop, can use and change the apps of a forge with a key that you give it. It acts as you, with the role you have at that moment. A key for some apps is yours to make. A key for the whole forge, the apps to come included, waits for an admin's yes.</p>
${steps(
    "Open <em>Settings</em> and scroll to <em>Agents from outside</em>.",
    "Name the agent and press <em>Make a key</em>. You are shown the address, the key (once), and settings to paste into an MCP client.",
    "Tick <em>For the whole forge</em> before you press, and the key waits for an admin under <em>Manage this forge</em>.",
  )}
${single("outside-agent", "A key for an agent of your own. The key and the settings to paste are covered here, and on your screen they are shown once.")}
${single("key-asked", "Cy asked for a key for the whole forge: under Cy's Settings it waits for an admin.")}
${single("key-waiting", "The same key under Manage on an admin's screen, with who asks and what the agent could then do.", true)}
${single("key-approved", "After Ada approved it: the key says who approved it, and can be taken back.", true)}
${single("key-approved-theirs", "Cy's Settings afterwards: the key is for the whole forge, and can be shown.")}
<p class="small">In this run agents reached Molten at <code>${address}</code> on the site.</p>
</main>
<script>
// Each picture starts as the first of its looks, and shows another when its button is pressed.
document.addEventListener("click", (event) => {
  const button = event.target.closest(".pick button");
  if (!button) return;
  const figure = button.closest("figure");
  const file = "shot-" + figure.dataset.shot + "-" + button.dataset.look + ".png";
  figure.dataset.size = button.dataset.look.split("-")[0];
  figure.querySelector("img").src = file;
  figure.querySelector("a").href = file;
  for (const other of figure.querySelectorAll(".pick button")) other.setAttribute("aria-pressed", String(other === button));
});
</script>
</body>
</html>
`;
}

// The Agent app end to end, in real browsers without a head, with a stand-in for the model that uses the agent's
// real tools: no provider and then one, an answer that grows as it is written, each kind of rich reply with
// something hostile in it that does nothing, a conversation shared with a second person who asks in it as
// themselves, and the strip in the ask slot on the home screen and on another app's.
//
//   node apps/agent/e2e.mjs
//
// Pictures go to MOLTEN_SHOTS if it is set.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { raise, until } from "./dev.mjs";

const APP = "agent_1a2b3c"; // as a forge's copy of the template is named: nothing in the pages may assume "agent"
const shots = process.env.MOLTEN_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const up = await raise({ port: Number(process.env.MOLTEN_E2E_PORT ?? 18040), name: APP, chores: true, connected: false });
let browser;
const step = (text) => console.log(`ok  ${text}`);
const HOME = `${up.stack.url.gateway}/apps/molten/ui/#/f/home`;

async function browserOf(link, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, ...options });
  // Nothing outside this machine is asked for: the address a reply links to is answered here.
  await context.route((url) => url.hostname !== "127.0.0.1", (route) => route.fulfill({ contentType: "text/html", body: "<title>elsewhere</title>" }));
  const page = await context.newPage();
  page.on("pageerror", (error) => { throw error; });
  page.setDefaultTimeout(15_000);
  if (process.env.MOLTEN_E2E_DEBUG) page.on("response", (r) => { if (r.status() >= 400) console.log(`  ${r.status()} ${r.url()}`); });
  // Whatever any frame says to the shell's window, kept to look through at the end.
  await page.addInitScript(() => { window.heard = []; addEventListener("message", (event) => { try { window.heard.push(JSON.stringify(event.data)); } catch { window.heard.push("?"); } }); });
  await page.goto(link);
  return page;
}
const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const stage = (page) => page.frameLocator("main.stage iframe");
const strip = (page) => page.frameLocator("[data-slot-ask] iframe");
/** The app's page as a frame, to run something in. */
const frameOf = async (page, selector) => (await page.locator(selector).elementHandle()).contentFrame();
const openAgent = async (page) => { await page.goto(`${HOME}/${APP}`); await stage(page).locator("#compose").waitFor(); };
/** Ask in the app's page and wait for the run to end. Answers with its exchange. */
async function ask(page, text, { wait = true } = {}) {
  await stage(page).getByRole("textbox", { name: "Ask the agent" }).fill(text);
  await stage(page).getByRole("button", { name: "Ask", exact: true }).click();
  const turn = stage(page).locator(".turn").filter({ has: stage(page).locator(".asked .text", { hasText: text }) }).last();
  await turn.waitFor();
  if (wait) await turn.and(stage(page).locator('[data-status="Done"], [data-status="Failed"]')).waitFor();
  return turn;
}

try {
  browser = await chromium.launch();
  // ---- No provider, and then one
  const ada = await browserOf(await up.deviceLink(up.ada));
  await strip(ada).locator("#strip").waitFor();
  await strip(ada).locator("#strip-no-provider").waitFor();
  assert.ok(await strip(ada).locator("#strip-form").isHidden(), "nothing is asked from the strip without a provider");
  await shot(ada, "01-home-no-provider");
  await openAgent(ada);
  await stage(ada).locator("#no-provider").waitFor();
  await shot(ada, "02-no-provider");
  await stage(ada).locator("#no-provider").getByRole("button").click();
  await ada.waitForURL((url) => url.hash === "#/f/home");
  await ada.locator("details.manage[open]").first().waitFor();
  step("without a provider the page and the strip say so, and their button goes to the forge's settings");

  await up.connect(up.ada);
  await openAgent(ada);
  await stage(ada).locator("#no-provider").waitFor({ state: "hidden" });
  await strip(ada).locator("#strip-form input").waitFor();
  const inPage = await frameOf(ada, "main.stage iframe");
  await inPage.evaluate(() => { window.heard = []; addEventListener("message", (event) => { try { window.heard.push(JSON.stringify(event.data)); } catch { window.heard.push("?"); } }); });
  assert.ok(await stage(ada).locator("#wide").isChecked(), "an app that the forge trusts acts across it unless the person says no");

  // ---- An answer grows while it is written
  const slow = await ask(ada, "Show me markdown, slowly", { wait: false });
  await slow.and(stage(ada).locator('[data-status="Running"]')).waitFor();
  const lengths = [];
  let shown = false;
  while (lengths.length < 400 && (await slow.getAttribute("data-status")) === "Running") {
    lengths.push((await slow.locator(".md").textContent()).length);
    if (!shown && lengths.at(-1) > 60) shown = (await shot(ada, "03-streaming"), true);
    await ada.waitForTimeout(100);
  }
  await slow.and(stage(ada).locator('[data-status="Done"]')).waitFor();
  assert.ok(new Set(lengths).size >= 3, `the reply was seen at several lengths while it ran: ${lengths}`);
  assert.deepEqual(lengths, [...lengths].sort((a, b) => a - b), "and only ever grew");
  step("a reply grows on the page while the model writes it");

  // ---- Markdown, with HTML and a script address in it that stay text
  const md = slow.locator(".md");
  assert.equal(await md.locator("h1").count(), 1);
  assert.equal(await md.locator("strong").textContent(), "bold");
  assert.equal(await md.locator("li").count(), 2);
  assert.equal(await md.locator("table td").count(), 2);
  const link = md.locator("a");
  assert.equal(await link.count(), 1, "only the address that is safe is a link");
  assert.equal(await link.getAttribute("href"), "https://example.com/");
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.match(await link.getAttribute("rel"), /noopener/);
  const [opened] = await Promise.all([ada.context().waitForEvent("page"), link.click()]);
  assert.equal(new URL(opened.url()).host, "example.com", "a link opens in a tab of its own");
  await opened.close();
  assert.equal(await md.locator("img, script, iframe").count(), 0, "HTML in a reply is not made into elements");
  assert.ok((await md.textContent()).includes("onerror"), "it is shown as what was written");
  assert.ok((await slow.locator("[data-model]").textContent()).length > 0, "which model answered is said");
  assert.equal(await slow.locator("[data-tokens]").count(), 1);
  await shot(ada, "04-markdown");
  step("Markdown is drawn, and the HTML and script address in it stay text");

  // ---- A diagram, a drawing and live HTML, each apart from the page
  const mermaid = await ask(ada, "Show me mermaid");
  const diagram = mermaid.locator('[data-rich="mermaid"] iframe');
  assert.equal(await diagram.getAttribute("sandbox"), "allow-scripts");
  await diagram.contentFrame().locator("#out svg").waitFor();
  assert.ok((await diagram.contentFrame().locator("#out svg").textContent()).includes("Answer"));
  await until("the diagram's frame taking its height", async () => {
    const [outer, inner] = [await diagram.boundingBox(), await diagram.contentFrame().locator("#out svg").boundingBox()];
    return outer.height >= inner.height && outer.height !== 120;
  });
  const fill = () => diagram.contentFrame().locator("#out svg .node rect").first().evaluate((rect) => getComputedStyle(rect).fill);
  const inLight = await fill();
  await ada.emulateMedia({ colorScheme: "dark" });
  await until("the diagram following the theme into the dark", async () => (await fill().catch(() => inLight)) !== inLight);
  await ada.emulateMedia({ colorScheme: "light" });
  await until("and back", async () => (await fill().catch(() => null)) === inLight);
  step("a Mermaid block is a diagram, drawn in a frame of its own that is as tall as it and has the theme's colours");

  const svg = await ask(ada, "Show me svg");
  const drawing = svg.locator('[data-rich="svg"] img');
  await drawing.waitFor();
  assert.match(await drawing.getAttribute("src"), /^data:image\/svg\+xml/);
  await until("the drawing loading", () => drawing.evaluate((img) => img.complete && img.naturalWidth > 0));
  assert.equal(await svg.locator("svg, script").count(), 0, "a drawing is a picture, never elements of the page");
  step("an SVG block is a picture");

  const html = await ask(ada, "Show me html");
  const live = html.locator('[data-rich="html"] iframe');
  assert.equal(await live.getAttribute("sandbox"), "allow-scripts");
  await live.contentFrame().getByRole("button", { name: "Press" }).click();
  await live.contentFrame().locator("#o", { hasText: "pressed" }).waitFor();
  assert.equal(await (await live.elementHandle()).evaluate((frame) => { try { return String(frame.contentWindow.document); } catch { return "apart"; } }), "apart", "the page does not reach into the frame, nor the frame out");
  await shot(ada, "05-rich");
  step("an HTML block runs, in a frame that has no way to the page or the bridge");

  const everything = await ask(ada, "Show me everything");
  await everything.locator('[data-rich="mermaid"] iframe').contentFrame().locator("#out svg").waitFor();
  await everything.locator('[data-rich="html"] iframe').contentFrame().getByRole("button").click();
  assert.equal(await everything.locator('[data-rich="html"] iframe').contentFrame().locator("#n").textContent(), "2");
  assert.equal(await everything.locator(".md ol > li").count(), 3);
  assert.equal(await everything.locator(".md ol > li ul > li").count(), 2);
  assert.equal(await everything.locator(".md blockquote").count(), 1);
  assert.equal(await everything.locator(".md del").count(), 1);
  assert.equal(await everything.locator('.md [data-rich="svg"] img').count(), 1, "an <svg> that stands by itself is a drawing too");
  await everything.scrollIntoViewIfNeeded();
  await shot(ada, "06-everything");

  // ---- Another app by reference, and the agent acting in it
  const pointer = await ask(ada, "Show me widget");
  assert.equal(await pointer.locator('[data-rich="widget"]').count(), 1, "what names no app is shown as it was written");
  const added = await ask(ada, 'Add "Dishes"');
  assert.equal(await added.locator(".steps li").count(), 1, "what the agent did is listed");
  await shot(ada, "07-reference-and-steps");
  await pointer.locator('[data-rich="widget"]').getByRole("button").click();
  await ada.waitForURL((url) => url.hash === "#/f/home/chores");
  await stage(ada).locator('[data-chore="Dishes"]').waitFor();
  step("a reference to another app is a card that goes there, and the agent's moves are listed");

  // ---- Nothing hostile happened
  const said = [...await ada.evaluate(() => window.heard), ...await inPage.evaluate(() => window.heard).catch(() => [])];
  assert.ok(said.length > 0, "the listeners were there");
  assert.ok(!said.some((m) => m.includes("hacked")), "no frame said what the hostile content tries to say");
  const chores = await up.ask(up.person(up.ada), "GET", "tdata/Chore?$top=500", undefined, "chores");
  assert.deepEqual(chores.rows.map((row) => row.fields.title), ["Dishes"], "and nothing reached another app through the page");
  step("the hostile content in each did nothing");

  // ---- The strip, on another app's screen and on the home screen
  await strip(ada).getByRole("textbox", { name: "Ask the agent" }).fill("Who pays, slowly?");
  await strip(ada).getByRole("button", { name: "Ask", exact: true }).click();
  await strip(ada).locator('.turn[data-status="Done"]').waitFor();
  const slot = ada.locator("[data-slot-ask] iframe");
  const tall = (await slot.boundingBox()).height;
  assert.ok(tall > 100, "the strip grows to show the answer");
  await shot(ada, "08-strip-on-chores");
  await strip(ada).locator("#shown-toggle").click();
  await until("the strip folding", async () => (await slot.boundingBox()).height < tall);
  const runs = await up.ask(up.person(up.ada), "GET", "tdata/Run?$top=500");
  const fromStrip = runs.rows.find((row) => row.fields.text === "Who pays, slowly?").fields;
  assert.ok(fromStrip.brief.includes("chores"), "the model is told which app the person was looking at");
  assert.equal(fromStrip.app, APP);
  const threads = new Set(runs.rows.map((row) => row.fields.thread));
  assert.equal(threads.size, 1, "the strip asks in the conversation the person was last in");
  await strip(ada).locator("#shown-open").click();
  await ada.waitForURL((url) => url.hash === `#/f/home/${APP}`);
  await stage(ada).locator(".turn", { hasText: "Who pays, slowly?" }).waitFor();
  step("the strip asks in the latest conversation, says where the person is, folds, and opens the whole of it");

  // ---- A conversation shared with a second person
  const bo = await browserOf(await up.inviteLink("participant"), { colorScheme: "dark" });
  await bo.getByLabel("Your name").fill("Bo");
  await bo.getByRole("button", { name: "Join" }).click();
  await strip(bo).locator("#strip").waitFor();
  const forge = await up.read(up.person(up.ada), "Forge", "home");
  const boId = Object.keys(forge.fields.names).find((id) => forge.fields.names[id] === "Bo");
  await openAgent(bo);
  assert.equal(await stage(bo).locator("[data-session]").count(), 0, "somebody new to the forge sees nobody's conversations");

  await stage(ada).locator("#people").click();
  await stage(ada).locator("#sharing").getByLabel("Bo").check();
  await shot(ada, "09-sharing");
  await stage(bo).locator("[data-session]").waitFor();
  await stage(bo).locator(".turn", { hasText: "Show me mermaid" }).waitFor();
  await until("Ada's runs reaching Bo", async () => (await stage(bo).locator(".turn").count()) === (await stage(ada).locator(".turn").count()));
  assert.equal(await stage(bo).locator(".turn .who").first().textContent(), "Ada");
  await stage(bo).locator("#no-provider").waitFor();
  const unpaid = await ask(bo, "Who pays?");
  assert.equal(await unpaid.getAttribute("data-status"), "Failed", "nobody's provider pays for somebody else");
  assert.ok((await unpaid.locator(".error").textContent()).trim().length > 0, "a run that failed says why");
  await up.connect(boId);
  await stage(bo).locator("#no-provider").waitFor({ state: "hidden" });
  const bos = await ask(bo, "What did they ask?");
  assert.ok((await bos.locator(".md").textContent()).includes("Show me mermaid"), "the model is told what went before, of what Bo may read");
  await stage(ada).locator(".turn", { hasText: "Who pays?" }).and(stage(ada).locator('[data-status="Failed"]')).waitFor();
  assert.equal(await bos.locator(".who").textContent(), "You");
  const seenByAda = stage(ada).locator(".turn", { hasText: "What did they ask?" });
  await seenByAda.and(stage(ada).locator('[data-status="Done"]')).waitFor();
  assert.equal(await seenByAda.locator(".who").textContent(), "Bo", "each person asks as themselves");
  const boRun = (await up.ask(up.person(boId), "GET", "tdata/Run?$top=500")).rows.find((row) => row.fields.text === "What did they ask?").fields;
  assert.deepEqual([boRun.asker, boRun.readers], [boId, [up.ada]]);
  await bos.scrollIntoViewIfNeeded();
  await shot(bo, "10-shared-dark");
  assert.ok(await stage(bo).locator("#owner-acts").isHidden());
  step("a conversation shared with Bo is in his list with what was said, and he asks in it as himself");

  await stage(ada).locator("#sharing").getByLabel("Bo").uncheck();
  await stage(bo).locator("[data-session]").waitFor({ state: "detached" });
  assert.equal(await stage(bo).locator(".turn").count(), 0);
  step("taken off the list, he sees it no more");

  // ---- A phone, in the dark
  const phone = await browserOf(await up.deviceLink(up.ada), { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
  await strip(phone).locator("#strip").waitFor();
  await shot(phone, "11-phone-home-dark");
  await openAgent(phone);
  await stage(phone).locator(".turn", { hasText: "Show me everything" }).waitFor();
  assert.ok(await stage(phone).locator(".side").isHidden(), "on a phone the conversation has the screen");
  await stage(phone).locator(".turn", { hasText: "Show me mermaid" }).locator('[data-rich="mermaid"] iframe').contentFrame().locator("#out svg").waitFor();
  await stage(phone).locator(".turn", { hasText: "Show me mermaid" }).scrollIntoViewIfNeeded();
  await shot(phone, "12-phone-dark");
  await stage(phone).locator("#show-side").click();
  await stage(phone).locator("[data-session]").first().waitFor();
  await shot(phone, "13-phone-list-dark");
  step("a phone shows the conversation, and the list when asked");

  console.log("\nThe Agent app works end to end.");
} finally {
  await browser?.close();
  await up.stop();
}

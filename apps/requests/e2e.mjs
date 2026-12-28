// Requests and the Lunch demo end to end, in real browsers without a head: a forge that installed both from the
// catalog, two people at desks and one on a phone.
//
//   Ada asks a yes or no of everyone from the app's page. It waits for Bo on his home screen, where he answers in
//   one tap, and both see what was decided. She asks for an approval of one exact thing from Bo and Cy, who each
//   see that thing beside the buttons, and it settles once both approved. A viewer reads and answers nothing. An
//   ask with a deadline lapses by itself to what its asker said. Then Ada starts a lunch poll in the Lunch app,
//   which asks through Requests: it waits for each of them as coming from Lunch, they answer in their inboxes,
//   and the poll says where lunch is without anyone touching it again.
//
//   node apps/requests/e2e.mjs
//
// Pictures go to MOLTEN_SHOTS if it is set.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { raise } from "./dev.mjs";

const shots = process.env.MOLTEN_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const up = await raise({ port: Number(process.env.MOLTEN_E2E_PORT ?? 18060) });
let browser;
const step = (text) => console.log(`ok  ${text}`);
const HOME = `${up.stack.url.gateway}/apps/molten/ui/#/f/home`;

async function browserOf(link, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => { throw error; });
  page.setDefaultTimeout(15_000);
  await page.goto(link);
  await page.locator("main.home").waitFor();
  return page;
}
// A picture waits out the moment in which colours move from one look to the other.
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }); } };
const stage = (page) => page.frameLocator("main.stage iframe");
const glance = (page) => page.frameLocator(`[data-widget="${up.requests}/waiting"] iframe`);
const inbox = async (page) => { await page.goto(`${HOME}/${up.requests}`); await stage(page).locator("#waiting-section").waitFor(); return stage(page); };
const home = async (page) => { await page.goto(HOME); await glance(page).locator("#count").waitFor(); return glance(page); };
/** An ask that waits for whoever is looking, one that is open otherwise, and one that has ended. */
const waiting = (page, title) => stage(page).locator(`#waiting [data-title="${title}"]`);
const open = (page, title) => stage(page).locator(`#open [data-title="${title}"]`);
const ended = (page, title) => stage(page).locator(`#past [data-title="${title}"]`);

/** Fill in the form that asks, as a person does, and send it. */
async function ask(page, { title, kind, choices, about, who = [], rule, need, within, fallback }) {
  const app = await inbox(page);
  await app.locator("#new summary").click();
  await app.getByLabel("What do you ask?").fill(title);
  if (kind) await app.locator("#kind").getByRole("button", { name: kind }).click();
  if (choices) await app.getByLabel("The choices, one on each line").fill(choices.join("\n"));
  if (about) await app.getByLabel("Exactly what they approve").fill(about);
  for (const name of who) await app.locator("#people").getByLabel(name).check();
  if (rule) await app.getByLabel("It is decided by").selectOption({ label: rule });
  if (need) await app.getByLabel("How many").fill(String(need));
  if (within) await app.getByLabel("It waits").selectOption({ label: within });
  if (fallback) await app.getByLabel("If they do not decide, it is").fill(fallback);
  await app.getByRole("button", { name: "Ask", exact: true }).click();
  await app.locator(`[data-title="${title}"]`).first().waitFor();
}

try {
  browser = await chromium.launch();
  await up.join("p-bo", "Bo", "participant");
  await up.join("p-cy", "Cy", "editor");
  await up.join("p-vi", "Vi", "viewer");
  const ada = await browserOf(await up.deviceLink(up.ada));
  const bo = await browserOf(await up.deviceLink("p-bo"));
  const cy = await browserOf(await up.deviceLink("p-cy"), { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
  const vi = await browserOf(await up.deviceLink("p-vi"));

  // ---- A yes or no, answered in one tap from the home screen
  assert.equal(await (await home(bo)).locator("#count").textContent(), "0", "nothing waits for somebody who was asked nothing");
  await ask(ada, { title: "Shall we get the big tent?" });
  await waiting(ada, "Shall we get the big tent?").waitFor();
  await shot(ada, "01-asked");
  await glance(bo).locator('[data-title="Shall we get the big tent?"]').waitFor();
  assert.equal(await glance(bo).locator("#count").textContent(), "1", "the home screen counts what waits for him");
  await shot(bo, "02-home-waiting");
  await glance(bo).getByRole("button", { name: "Yes: Shall we get the big tent?" }).click();
  await glance(bo).locator('[data-title="Shall we get the big tent?"]').waitFor({ state: "detached" });
  assert.equal(await glance(bo).locator("#count").textContent(), "0");
  await ended(ada, "Shall we get the big tent?").and(stage(ada).locator('[data-status="Settled"][data-outcome="Yes"]')).waitFor();
  await waiting(ada, "Shall we get the big tent?").waitFor({ state: "detached" });
  await ended(ada, "Shall we get the big tent?").locator("summary").click();
  await ended(ada, "Shall we get the big tent?").locator(".said li", { hasText: "Bo" }).waitFor();
  await shot(ada, "03-decided");
  step("a yes or no that one person asks waits on another's home screen, is answered there in one tap, and both see the outcome");

  // ---- An approval of one exact thing, by two people
  const thing = "Pay 240 to Green Roofing for the gutter";
  await ask(ada, { title: "Pay the roofer?", kind: "An approval", about: thing, who: ["Bo", "Cy"], rule: "Everyone agreeing" });
  await open(ada, "Pay the roofer?").waitFor();
  assert.equal(await open(ada, "Pay the roofer?").getByRole("button", { name: "Approve" }).count(), 0, "whoever was not asked is offered no answer");
  await inbox(bo);
  assert.equal(await waiting(bo, "Pay the roofer?").locator(".about pre").textContent(), thing, "the exact thing is beside the buttons");
  await shot(bo, "04-approval");
  await waiting(bo, "Pay the roofer?").getByRole("button", { name: "Approve" }).click();
  await open(bo, "Pay the roofer?").getByRole("button", { name: "Approve", pressed: true }).waitFor();
  await inbox(cy);
  assert.equal(await waiting(cy, "Pay the roofer?").locator(".about pre").textContent(), thing);
  await shot(cy, "05-phone-dark-approval");
  await waiting(cy, "Pay the roofer?").getByRole("button", { name: "Approve" }).tap();
  for (const page of [ada, bo, cy]) await ended(page, "Pay the roofer?").and(stage(page).locator('[data-outcome="Approve"]')).waitFor();
  await ended(cy, "Pay the roofer?").locator("summary").tap();
  assert.equal(await ended(cy, "Pay the roofer?").locator(".about pre").textContent(), thing, "and it is kept with what was decided");
  await shot(cy, "06-phone-dark-decided");
  step("an approval shows the exact thing to each of the two it was asked of, settles when both approved, and keeps the thing");

  // ---- A viewer reads, and neither asks nor answers
  await ask(ada, { title: "Pizza on Friday?" });
  await inbox(vi);
  await open(vi, "Pizza on Friday?").waitFor();
  assert.equal(await stage(vi).locator("#waiting [data-request]").count(), 0, "nothing waits for a viewer");
  assert.equal(await open(vi, "Pizza on Friday?").getByRole("button").count(), 0, "a viewer has no button to answer with");
  assert.ok(await stage(vi).locator("#new").isHidden(), "and no form to ask with");
  await waiting(ada, "Pizza on Friday?").getByRole("button", { name: "Take back" }).click();
  await ended(ada, "Pizza on Friday?").and(stage(ada).locator('[data-status="Withdrawn"]')).waitFor();
  step("a viewer reads what is asked and can neither ask nor answer, and an asker takes an ask back");

  // ---- A deadline
  await up.move(up.person("p-bo"), "Request", "soon", "ask", { kind: "pick", title: "Which film?", body: "", about: "", choices: ["Alien", "Heat"], rule: "majority", need: 0, voters: ["p-ada", "p-bo", "p-cy"], fallback: "Heat", within: 2 }, up.requests);
  await waiting(ada, "Which film?").getByRole("button", { name: "Alien" }).click();
  await ended(ada, "Which film?").and(stage(ada).locator('[data-status="Lapsed"][data-outcome="Heat"]')).waitFor();
  step("an ask that is not decided in its time lapses by itself to what its asker said");

  // ---- Another app asks, and does something with the outcome
  await ada.goto(`${HOME}/${up.lunch}`);
  await stage(ada).getByLabel("The question").fill("Where to today?");
  await stage(ada).getByLabel("The places, one on each line").fill("Tacos\nRamen\nPizza");
  await stage(ada).getByLabel("It waits").selectOption({ label: "Until they have answered" });
  await stage(ada).getByRole("button", { name: "Ask everyone" }).click();
  const poll = stage(ada).locator('[data-poll="Where to today?"]');
  await poll.and(stage(ada).locator('[data-status="Open"]')).waitFor();
  await shot(ada, "07-lunch-open");
  // It waits for each of them like any other ask, and says that an app asked.
  await (await home(bo)).locator('[data-title="Where to today?"]').waitFor();
  assert.match(await glance(bo).locator('[data-title="Where to today?"] .from').textContent(), /Lunch/);
  await glance(bo).getByRole("button", { name: "Answer Where to today?" }).click();
  await waiting(bo, "Where to today?").getByRole("button", { name: "Ramen" }).click();
  await poll.getByRole("button", { name: "Answer in Requests" }).click();
  await waiting(ada, "Where to today?").getByRole("button", { name: "Ramen" }).click();
  await ended(ada, "Where to today?").and(stage(ada).locator('[data-outcome="Ramen"]')).waitFor();
  // Nobody is in the Lunch app while the outcome comes back to it.
  await ada.goto(`${HOME}/${up.lunch}`);
  await poll.and(stage(ada).locator('[data-status="Decided"]')).waitFor();
  assert.equal(await poll.locator(".place").textContent(), "Ramen");
  await shot(ada, "08-lunch-decided");
  await inbox(cy);
  await ended(cy, "Where to today?").and(stage(cy).locator('[data-outcome="Ramen"]')).waitFor();
  assert.equal(await stage(cy).locator("#waiting [data-request]").count(), 0, "what was decided without her waits for her no more");
  step("a poll in another app asks through Requests, waits in people's inboxes as coming from that app, and shows where lunch is once they agreed");

  // ---- How it looks, where pictures are wanted
  if (shots) {
    await ask(ada, { title: "What should the cat be called?", kind: "Words", who: ["Bo", "Cy"], rule: "Everyone agreeing", within: "A day" });
    await ask(ada, { title: "Where next summer?", kind: "One of several", choices: ["The coast", "The mountains", "Stay home"], rule: "More than half agreeing", within: "A week", fallback: "Stay home" });
    await inbox(cy);
    await waiting(cy, "Where next summer?").waitFor();
    await shot(cy, "09-phone-dark-inbox");
    await cy.emulateMedia({ colorScheme: "light" });
    await shot(cy, "10-phone-light-inbox");
    await home(cy);
    await glance(cy).locator('[data-title="Where next summer?"]').waitFor();
    await shot(cy, "11-phone-light-home");
    await cy.emulateMedia({ colorScheme: "dark" });
    await shot(cy, "12-phone-dark-home");
    await inbox(bo);
    await waiting(bo, "Where next summer?").waitFor();
    await shot(bo, "13-desk-light-inbox");
    await bo.emulateMedia({ colorScheme: "dark" });
    await shot(bo, "14-desk-dark-inbox");
    await inbox(ada);
    await stage(ada).locator("#new summary").click();
    await stage(ada).locator("#kind").getByRole("button", { name: "One of several" }).click();
    await shot(ada, "15-desk-light-form");
    await cy.goto(`${HOME}/${up.lunch}`);
    await stage(cy).locator('[data-poll="Where to today?"]').waitFor();
    await shot(cy, "16-phone-dark-lunch");
  }
  console.log("Requests end to end: all of it held.");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  await up.stop();
}

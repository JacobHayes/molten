// Requests and the Lunch demo end to end, in real browsers without a head: a forge that installed both from the
// catalog, two people at desks and one on a phone.
//
//   Ada asks a yes or no of everyone from the app's page. It waits for Bo on his home screen, where he answers in
//   one tap, and both see what was decided. She asks for an approval of one exact thing from Bo and Cy, who each
//   see that thing beside the buttons, and it settles once both approved. A viewer reads and answers nothing. An
//   ask with a deadline lapses by itself to what its requester said. Then Ada starts a lunch poll in the Lunch app,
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
import { raise, until } from "./dev.mjs";

const shots = process.env.MOLTEN_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const up = await raise({ port: Number(process.env.MOLTEN_E2E_PORT ?? 18050), automations: true });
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
// What waits for somebody is in the shell's inbox: Requests fills that slot of a forge that had nothing there.
const glance = (page) => page.frameLocator('[data-slot-inbox="requests"] iframe');
const inbox = async (page) => { await page.goto(`${HOME}/requests`); await stage(page).locator("#waiting-section").waitFor(); return stage(page); };
const home = async (page) => {
  await page.goto(HOME);
  await page.locator("[data-inbox]").waitFor();
  if (!(await page.locator("[data-slot-inbox]").isVisible())) await page.locator("[data-inbox]").click();
  await glance(page).locator("#count").waitFor();
  return glance(page);
};
/** A request that waits for whoever is looking, one that is open otherwise, and one that has ended. */
const waiting = (page, title) => stage(page).locator(`#waiting [data-title="${title}"]`);
const open = (page, title) => stage(page).locator(`#open [data-title="${title}"]`);
const ended = (page, title) => stage(page).locator(`#past [data-title="${title}"]`);

/** Whether something in the app's frame is on the screen that the person sees, not above or below it. */
async function expectInView(page, locator) {
  await assert.doesNotReject(locator.waitFor());
  await page.waitForTimeout(500); // a smooth scroll
  const box = await locator.boundingBox();
  const { height } = page.viewportSize();
  assert.ok(box && box.y >= 0 && box.y + box.height <= height, `it is on the screen (at ${box?.y} of ${height})`);
}

/** Fill in the form that asks, as a person does, and send it. */
async function ask(page, { title, kind, choices, about, who = [], rule, need, within, fallback }) {
  const app = await inbox(page);
  // The form may be open already: it stays as it was left.
  if (await app.locator("#new").isHidden()) await app.getByRole("button", { name: "Ask people something" }).click();
  await app.getByLabel("What do you ask?").fill(title);
  if (kind) await app.locator("#kind").getByRole("button", { name: kind }).click();
  if (choices) await app.getByLabel("The choices, one on each line").fill(choices.join("\n"));
  if (about) await app.getByLabel("Exactly what they approve").fill(about);
  for (const name of who) await app.locator("#people").getByLabel(name).check();
  if (rule) await app.getByLabel("It is decided by").selectOption({ label: rule });
  if (need) await app.getByLabel("How many").fill(String(need));
  if (within) await app.getByLabel("It waits").selectOption({ label: within });
  if (fallback) await app.getByLabel("If they do not decide, it is").selectOption({ label: fallback });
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
  await open(ada, "Shall we get the big tent?").waitFor();
  assert.equal(await stage(ada).locator("#waiting [data-request]").count(), 0, "what she asked of anyone does not wait for herself");
  await shot(ada, "01-asked");
  await glance(bo).locator('[data-title="Shall we get the big tent?"]').waitFor();
  assert.equal(await glance(bo).locator("#count").textContent(), "1", "the inbox counts what waits for him");
  await bo.locator('[data-inbox="1"]').waitFor();
  assert.equal(await bo.locator('[data-widget="requests/waiting"]').count(), 0, "what fills the inbox is no tile on the home screen as well");
  // The count is on the bar of every screen, with the inbox closed.
  await bo.goto(`${HOME}/lunch`);
  await bo.locator('[data-inbox="1"]').waitFor();
  assert.ok(!(await bo.locator("[data-slot-inbox]").isVisible()));
  await home(bo);
  await shot(bo, "02-home-waiting");
  await glance(bo).getByRole("button", { name: "Yes: Shall we get the big tent?" }).click();
  // A tap is held for a moment, in which it can be taken back.
  await glance(bo).getByRole("button", { name: "Undo Yes: Shall we get the big tent?" }).waitFor();
  if (shots) await bo.screenshot({ path: join(shots, "02b-home-held.png") });
  await glance(bo).getByRole("button", { name: "Undo Yes: Shall we get the big tent?" }).click();
  assert.equal(await glance(bo).locator("#count").textContent(), "1", "what was taken back waits again");
  assert.equal((await up.read(up.person("p-bo"), "Request", await glance(bo).locator('[data-title="Shall we get the big tent?"]').getAttribute("data-request"), "requests")).fields.status, "Open", "and nothing was sent");
  // One that is left standing counts, also where he goes on to something else before that moment is over.
  await glance(bo).getByRole("button", { name: "Yes: Shall we get the big tent?" }).click();
  await glance(bo).getByRole("button", { name: "Undo Yes: Shall we get the big tent?" }).waitFor();
  await bo.goto(`${HOME}/lunch`);
  await ended(ada, "Shall we get the big tent?").and(stage(ada).locator('[data-status="Settled"][data-outcome="Yes"]')).waitFor();
  await open(ada, "Shall we get the big tent?").waitFor({ state: "detached" });
  await (await home(bo)).locator('[data-title="Shall we get the big tent?"]').waitFor({ state: "detached" });
  assert.equal(await glance(bo).locator("#count").textContent(), "0");
  await ended(ada, "Shall we get the big tent?").locator("summary").click();
  await ended(ada, "Shall we get the big tent?").locator(".said li", { hasText: "Bo" }).waitFor();
  await shot(ada, "03-decided");
  step("a yes or no that one person asks waits on another's home screen, is answered there in one tap, and both see the outcome");

  // ---- An approval of one exact thing, by two people
  const thing = "Pay 240 to Green Roofing for the gutter";
  await ask(ada, { title: "Pay the roofer?", kind: "An approval", about: thing, who: ["Bo", "Cy"], rule: "Everyone agreeing" });
  await open(ada, "Pay the roofer?").waitFor();
  assert.equal(await open(ada, "Pay the roofer?").getByRole("button", { name: "Approve" }).count(), 0, "whoever was not asked is offered no answer");
  await open(ada, "Pay the roofer?").locator(".options li", { hasText: "Decline" }).waitFor();
  await inbox(bo);
  assert.equal(await waiting(bo, "Pay the roofer?").locator(".about pre").textContent(), thing, "the exact thing is beside the buttons");
  await shot(bo, "04-approval");
  await waiting(bo, "Pay the roofer?").getByRole("button", { name: "Approve" }).click();
  await open(bo, "Pay the roofer?").getByRole("button", { name: "Approve", pressed: true }).waitFor();
  // While it is open its requester sees who said what, and who is still to answer.
  await open(ada, "Pay the roofer?").locator(".said li", { hasText: "Bo" }).waitFor();
  assert.match(await open(ada, "Pay the roofer?").locator(".foot").textContent(), /Cy/, "and who it still waits on");
  await shot(ada, "04b-open-answers");
  await inbox(cy);
  assert.equal(await waiting(cy, "Pay the roofer?").locator(".about pre").textContent(), thing);
  await shot(cy, "05-phone-dark-approval");
  await waiting(cy, "Pay the roofer?").getByRole("button", { name: "Approve" }).tap();
  for (const page of [ada, bo, cy]) await ended(page, "Pay the roofer?").and(stage(page).locator('[data-outcome="Approve"]')).waitFor();
  await ended(cy, "Pay the roofer?").locator("summary").tap();
  assert.equal(await ended(cy, "Pay the roofer?").locator(".about pre").textContent(), thing, "and it is kept with what was decided");
  await shot(cy, "06-phone-dark-decided");
  step("an approval shows the exact thing to each of the two it was asked of, settles when both approved, and keeps the thing");

  // ---- What is wrong with a request is said where the person is, on a phone too
  const form = await inbox(cy);
  await form.getByRole("button", { name: "Ask people something" }).tap();
  await form.getByLabel("What do you ask?").fill("Which tent?");
  await form.locator("#kind").getByRole("button", { name: "One of several" }).tap();
  await form.getByLabel("The choices, one on each line").fill("The big one");
  await form.getByRole("button", { name: "Ask", exact: true }).tap();
  await form.locator("#choices-field + .error").waitFor();
  await expectInView(cy, form.locator("#error"));
  await shot(cy, "06b-phone-dark-refused");
  await form.getByLabel("The choices, one on each line").fill("The big one\nThe small one");
  assert.ok(await form.locator("#error").isHidden(), "it goes when the person puts it right");
  await form.getByLabel("It is decided by").selectOption("count");
  await form.getByLabel("How many").fill("9");
  await form.getByRole("button", { name: "Ask", exact: true }).tap();
  await form.locator("#need-field + .error").waitFor();
  assert.equal(await stage(cy).locator('[data-title="Which tent?"]').count(), 0, "a request that could never be decided is not made");
  await form.getByRole("button", { name: "Not now" }).tap();
  step("a request with one choice, or wanting more to agree than there are, is refused beside the field, in view on a phone");

  // ---- A viewer reads, and neither asks nor answers
  await ask(ada, { title: "Pizza on Friday?" });
  await inbox(vi);
  await open(vi, "Pizza on Friday?").waitFor();
  assert.equal(await stage(vi).locator("#waiting [data-request]").count(), 0, "nothing waits for a viewer");
  assert.equal(await open(vi, "Pizza on Friday?").getByRole("button").count(), 0, "a viewer has no button to answer with");
  assert.ok(await stage(vi).locator("#new-open").isHidden(), "and no way to ask");
  await open(ada, "Pizza on Friday?").getByRole("button", { name: "Take back" }).click();
  await ended(ada, "Pizza on Friday?").and(stage(ada).locator('[data-status="Withdrawn"]')).waitFor();
  step("a viewer reads what is asked and can neither ask nor answer, and a requester takes a request back");

  // ---- Words that are being written stay while somebody else answers, and over a reload
  await ask(ada, { title: "What do we bring?", kind: "Words", who: ["Ada", "Bo"], rule: "Everyone answering" });
  await inbox(bo);
  const writing = waiting(bo, "What do we bring?").locator("textarea");
  await writing.click();
  await bo.keyboard.type("Bread");
  await waiting(ada, "What do we bring?").locator("textarea").fill("Cheese");
  await waiting(ada, "What do we bring?").getByRole("button", { name: "Send" }).click();
  await waiting(bo, "What do we bring?").locator(".said li", { hasText: "Cheese" }).waitFor();
  await bo.keyboard.type(" and a knife");
  assert.equal(await writing.inputValue(), "Bread and a knife", "he goes on writing where he was");
  await bo.waitForTimeout(500); // what is kept is kept a moment after the last key
  await bo.reload();
  await stage(bo).locator("#waiting-section").waitFor();
  assert.equal(await waiting(bo, "What do we bring?").locator("textarea").inputValue(), "Bread and a knife", "and finds it again after a reload");
  await waiting(bo, "What do we bring?").locator("textarea").press("Control+Enter");
  await ended(bo, "What do we bring?").and(stage(bo).locator('[data-status="Settled"]')).waitFor();
  step("words that somebody is writing stay while another answers and over a reload, and Ctrl with Enter sends them");

  // ---- A deadline
  await up.move(up.person("p-bo"), "Request", "soon", "ask", { kind: "pick", title: "Which film?", body: "", about: "", choices: ["Alien", "Heat"], rule: "majority", need: 0, voters: ["p-ada", "p-bo", "p-cy"], fallback: "Heat", within: 2 }, "requests");
  await waiting(ada, "Which film?").getByRole("button", { name: "Alien" }).click();
  await ended(ada, "Which film?").and(stage(ada).locator('[data-status="Lapsed"][data-outcome="Heat"]')).waitFor();
  step("a request that is not decided in its time lapses by itself to what its requester said");

  // ---- Another app asks, and does something with the outcome
  await ada.goto(`${HOME}/lunch`);
  await stage(ada).getByLabel("The question").fill("Where to today?");
  await stage(ada).getByLabel("The places, one on each line").fill("Tacos\nRamen\nPizza");
  await stage(ada).getByLabel("It waits").selectOption({ label: "Until they have answered" });
  await stage(ada).getByRole("button", { name: "Ask everyone" }).click();
  const poll = stage(ada).locator('[data-poll="Where to today?"]');
  await poll.and(stage(ada).locator('[data-status="Open"]')).waitFor();
  await shot(ada, "07-lunch-open");
  // It waits for each of them like any other request, and says that an app asked.
  await (await home(bo)).locator('[data-title="Where to today?"]').waitFor();
  assert.match(await glance(bo).locator('[data-title="Where to today?"] .from').textContent(), /Lunch/);
  // From the inbox and from the app that asked, a press leads to that very request: it is the place in Requests.
  await glance(bo).getByRole("button", { name: "Answer Where to today?" }).click();
  await waiting(bo, "Where to today?").and(stage(bo).locator("[data-at]")).waitFor();
  await waiting(bo, "Where to today?").getByRole("button", { name: "Ramen" }).click();
  // Where the shell says how far a request is (`molten.requests.watch`), the poll shows it, and whom it waits for.
  if (await stage(ada).locator("body").evaluate(() => typeof molten.requests?.watch === "function")) {
    await poll.locator(".progress", { hasText: /^1 of \d answered, waiting for you/ }).waitFor();
    assert.ok(!(await poll.locator(".progress").textContent()).includes("Bo"), "whoever answered is not waited for");
  }
  await poll.getByRole("button", { name: /in Requests$/ }).click();
  await waiting(ada, "Where to today?").and(stage(ada).locator("[data-at]")).waitFor();
  assert.equal(await stage(ada).locator("[data-at]").count(), 1, "the one request that the poll named is marked");
  assert.match(new URL(ada.url()).hash, /\/requests\?at=/, "and is in the address");
  await waiting(ada, "Where to today?").getByRole("button", { name: "Ramen" }).click();
  await ended(ada, "Where to today?").and(stage(ada).locator('[data-outcome="Ramen"]')).waitFor();
  // Back is the poll again. Nobody was in the Lunch app while the outcome came back to it.
  await ada.goBack();
  await poll.and(stage(ada).locator('[data-status="Decided"]')).waitFor();
  assert.equal(await poll.locator(".place").textContent(), "Ramen");
  await poll.getByRole("button", { name: "Who said what" }).click();
  await ended(ada, "Where to today?").and(stage(ada).locator("[data-at]")).locator("details[open]").waitFor();
  await ada.goBack();
  await poll.waitFor();
  await shot(ada, "08-lunch-decided");
  await inbox(cy);
  await ended(cy, "Where to today?").and(stage(cy).locator('[data-outcome="Ramen"]')).waitFor();
  assert.equal(await stage(cy).locator("#waiting [data-request]").count(), 0, "what was decided without her waits for her no more");
  // The ended request leads back to the poll that asked it.
  await ended(cy, "Where to today?").locator("summary").tap();
  await ended(cy, "Where to today?").getByRole("button", { name: "Lunch" }).tap();
  await stage(cy).locator('[data-poll="Where to today?"][data-at]').waitFor();
  step("a poll in another app asks through Requests, waits in people's inboxes as coming from that app, leads to its own request, and shows where lunch is once they agreed");

  // ---- Whoever started a poll calls it off, and two presses start one poll
  await bo.goto(`${HOME}/lunch`);
  await stage(bo).getByLabel("The question").fill("And tomorrow?");
  await stage(bo).getByRole("button", { name: "Ask everyone" }).dblclick();
  const second = stage(bo).locator('[data-poll="And tomorrow?"]');
  await second.and(stage(bo).locator('[data-status="Open"]')).waitFor();
  assert.equal(await second.count(), 1, "pressed twice, it is asked once");
  await ada.goto(`${HOME}/lunch`);
  await stage(ada).locator('[data-poll="And tomorrow?"][data-status="Open"]').getByRole("button", { name: "Call off And tomorrow?" }).waitFor();
  await cy.goto(`${HOME}/lunch`);
  await stage(cy).locator('[data-poll="And tomorrow?"][data-status="Open"]').waitFor();
  assert.equal(await stage(cy).getByRole("button", { name: "Call off And tomorrow?" }).count(), 0, "somebody who did not start it has no way to call it off");
  await second.getByRole("button", { name: "Call off And tomorrow?" }).click();
  await second.and(stage(bo).locator('[data-status="Undecided"]')).waitFor();
  await inbox(cy);
  await ended(cy, "And tomorrow?").and(stage(cy).locator('[data-status="Withdrawn"]')).waitFor();
  step("a poll pressed twice is one poll, and whoever started it calls it off, which takes its request out of everyone's inbox");

  // ---- Somebody who joins while the form is open is there to be asked, at once
  const asking = await inbox(ada);
  await asking.getByRole("button", { name: "Ask people something" }).click();
  await asking.locator("#people").getByLabel("Cy").waitFor();
  await up.join("p-di", "Di", "participant");
  await asking.locator("#people").getByLabel("Di").waitFor({ timeout: 5000 });
  step("somebody who joins the forge is in an open form's list of people without a reload");

  // ---- The question has a most, which the form says as it comes near
  const count = asking.locator("#title-count");
  assert.ok(await count.isHidden(), "a short question is not counted at the person");
  await asking.getByLabel("What do you ask?").fill("x".repeat(130));
  await count.waitFor();
  assert.equal((await asking.getByLabel("What do you ask?").inputValue()).length, 120);
  const full = await count.innerText();
  await asking.getByLabel("What do you ask?").fill("x".repeat(110));
  assert.notEqual(await count.innerText(), full, "and at the most it says so");
  await asking.getByLabel("What do you ask?").fill("");
  await asking.getByRole("button", { name: "Not now" }).click();
  step("a question near its 120 characters shows how many it has, and says when that is the most");

  // ---- An approval of one exact move, asked of the forge's admins: what Automations asks for one that reaches the whole forge
  const made = await up.move(up.person("p-bo"), "Automation", "tidy", "schedule", { title: "Tidy up", text: "Tidy every app", apps: [], every: "day", at: "09:00" }, "automations");
  assert.equal(made.http, 200, JSON.stringify(made));
  const sought = await up.move(up.person("p-bo"), "Request", "yes-tidy", "ask", { kind: "perform", title: "Let Tidy up reach the whole forge?", body: "Bo wants this automation to act as them in every app.", about: "", choices: [], rule: "first", need: 0, voters: [], fallback: "", within: 3600,
    role: "admin", app: "automations", record: "Automation", id: "tidy", move: "approve", input: JSON.stringify({ rev: 0 }), on_move: "decided", record_title: "Tidy up" }, "requests");
  assert.equal(sought.http, 200, JSON.stringify(sought));
  await inbox(ada);
  const yes = waiting(ada, "Let Tidy up reach the whole forge?");
  await yes.waitFor();
  const exact = await yes.locator(".about").innerText();
  for (const part of ["Automation", "approve", "Tidy up", "tidy", '{"rev":0}']) assert.ok(exact.includes(part), `the move is shown exactly: ${part}`);
  await inbox(bo);
  await open(bo, "Let Tidy up reach the whole forge?").waitFor();
  assert.equal(await open(bo, "Let Tidy up reach the whole forge?").locator(".choices button").count(), 0, "whoever asked the admins does not answer for them");
  await inbox(cy);
  await stage(cy).locator("#none, #waiting [data-request]").first().waitFor();
  assert.equal(await stage(cy).locator('[data-title="Let Tidy up reach the whole forge?"]').count(), 0, "a request of the admins is not shown to an editor");
  await shot(ada, "17-desk-approve-move");
  await yes.getByRole("button", { name: "Approve" }).click();
  await ended(ada, "Let Tidy up reach the whole forge?").and(stage(ada).locator('[data-outcome="Approve"]')).waitFor();
  await until("the automation making the move it was approved for", async () => (await up.read(up.person(up.ada), "Automation", "tidy", "automations")).fields.status === "Active");
  // The move's own record is a step away.
  await ended(ada, "Let Tidy up reach the whole forge?").locator("summary").click();
  await ended(ada, "Let Tidy up reach the whole forge?").getByRole("button", { name: /See it in/ }).click();
  await stage(ada).locator('#detail-view[data-automation="Tidy up"][data-status="Active"]').waitFor();
  step("an approval of one exact move is shown to the admins it is asked of and to nobody less, and the app that asked makes the move once it is given");

  // ---- What somebody's agent asks and answers says that it was their agent, and which
  const agentOf = (subject, agent) => ({ subject, agent, agentKind: "assistant" });
  const plain = { kind: "yes_no", title: "Order more chairs?", body: "", about: "", choices: [], rule: "count", need: 2, voters: [], fallback: "", within: 0 };
  assert.equal((await up.move(agentOf("p-bo", "claude-code@k1"), "Request", "chairs", "ask", plain, "requests")).http, 200);
  assert.equal((await up.move(agentOf(up.ada, "lunch-agent"), "Request", "chairs", "answer", { choice: "Yes" }, "requests")).http, 200);
  await inbox(cy);
  await waiting(cy, "Order more chairs?").locator(".label", { hasText: "Bo's agent Claude Code" }).waitFor();
  await waiting(cy, "Order more chairs?").locator(".said li", { hasText: "Ada's agent in Lunch" }).waitFor();
  await shot(cy, "17b-phone-dark-agents");
  await (await home(cy)).locator('[data-title="Order more chairs?"] .from', { hasText: "Bo's agent Claude Code" }).waitFor();
  await inbox(ada);
  await open(ada, "Order more chairs?").locator(".said li", { hasText: "Your agent in Lunch" }).waitFor();
  await open(ada, "Order more chairs?").getByRole("button", { name: "No", exact: true }).click();
  await open(ada, "Order more chairs?").locator('.said li[data-agent=""]', { hasText: "No" }).waitFor();
  await inbox(cy);
  await waiting(cy, "Order more chairs?").getByRole("button", { name: "No", exact: true }).tap();
  await ended(ada, "Order more chairs?").and(stage(ada).locator('[data-outcome="No"]')).waitFor();
  step("what an agent asks or answers for somebody says so, with which agent it was, until they answer themselves");
  assert.equal((await up.move(agentOf("p-bo", "claude-code@k1"), "Poll", "brunch", "start", { question: "Where for brunch?", places: ["Tacos", "Ramen"], voters: ["p-cy"], within: 0 }, "lunch")).http, 200);
  await inbox(cy);
  await waiting(cy, "Where for brunch?").locator(".label", { hasText: "Lunch, by Bo's agent Claude Code" }).waitFor();
  await shot(cy, "17c-phone-dark-app-agent");
  await (await home(cy)).locator('[data-title="Where for brunch?"] .from', { hasText: "Bo's agent Claude Code" }).waitFor();
  await shot(cy, "17d-phone-dark-app-agent-home");
  await inbox(bo);
  await open(bo, "Where for brunch?").locator(".label", { hasText: "your agent Claude Code" }).waitFor();
  await shot(bo, "17e-desk-light-app-agent");
  step("a request that an app raises names the app and whose agent's move there set it off");

  // ---- The same from the Automations page itself, which asks through the shell (`molten.requests.raise`)
  await bo.goto("about:blank");
  await bo.goto(`${HOME}/automations`);
  await stage(bo).getByRole("button", { name: "New automation" }).click();
  await stage(bo).getByLabel("What to call it").fill("Spring clean");
  await stage(bo).getByLabel("What the agent is told").fill("Look over every app");
  await stage(bo).getByRole("checkbox", { name: /whole forge/ }).check();
  await stage(bo).getByRole("button", { name: "Save" }).click();
  await stage(bo).locator('#detail-view[data-automation="Spring clean"][data-status="Waiting"]').waitFor();
  const clean = await until("the page noting where it asked", async () => {
    const row = (await up.ask(up.person(up.ada), "GET", "tdata/Automation?$top=50", undefined, "automations")).rows.find((r) => r.fields.title === "Spring clean");
    return row?.fields.request ? row : null;
  });
  const asked = (await up.read(up.person(up.ada), "Request", clean.fields.request, "requests")).fields;
  assert.equal(asked.requester, "p-bo", "the request the page raised is made as whoever saved the automation");
  assert.deepEqual([asked.role, asked.on_id, asked.on_move], ["admin", clean.id, "decided"], "of the forge's admins, about that automation");
  assert.deepEqual([asked.kind, asked.act_title], ["Perform", "Spring clean"], "which it names as its owner does");
  await inbox(ada);
  const cleanYes = stage(ada).locator(`#waiting [data-request="${clean.fields.request}"]`);
  await cleanYes.waitFor();
  await cleanYes.getByRole("button", { name: "Approve" }).click();
  await stage(bo).locator('#detail-view[data-automation="Spring clean"][data-status="Active"]').waitFor();
  assert.equal((await up.read(up.person(up.ada), "Automation", clean.id, "automations")).fields.approved_via, clean.fields.request, "the yes that the courier carried is the one the automation runs on");
  step("an automation for the whole forge that is saved on its page asks the admins through the shell, and runs once one of them approves in their inbox");

  // ---- Changed after it asked, the automation has its old request taken back, so no admin approves what is gone
  await stage(bo).getByRole("button", { name: "All automations" }).click();
  await stage(bo).getByRole("button", { name: "New automation" }).click();
  await stage(bo).getByLabel("What to call it").fill("Autumn clean");
  await stage(bo).getByLabel("What the agent is told").fill("Tidy every app");
  await stage(bo).getByRole("checkbox", { name: /whole forge/ }).check();
  await stage(bo).getByRole("button", { name: "Save" }).click();
  await stage(bo).locator('#detail-view[data-automation="Autumn clean"][data-status="Waiting"]').waitFor();
  const autumn = async () => (await up.ask(up.person(up.ada), "GET", "tdata/Automation?$top=50", undefined, "automations")).rows.find((r) => r.fields.title === "Autumn clean");
  const firstRequest = (await until("the page noting where it asked", async () => { const row = await autumn(); return row?.fields.request ? row : null; })).fields.request;
  await inbox(ada);
  await stage(ada).locator(`#waiting [data-request="${firstRequest}"]`).waitFor();
  await stage(bo).getByRole("button", { name: "Change" }).click();
  await stage(bo).getByLabel("What the agent is told").fill("Delete what is old in every app");
  await stage(bo).getByRole("button", { name: "Save" }).click();
  const secondRequest = (await until("the page asking anew", async () => { const row = await autumn(); return row?.fields.request && row.fields.request !== firstRequest ? row : null; })).fields.request;
  await stage(ada).locator(`#waiting [data-request="${secondRequest}"]`).waitFor();
  await stage(ada).locator(`#waiting [data-request="${firstRequest}"]`).waitFor({ state: "detached" });
  await stage(ada).locator(`#past [data-request="${firstRequest}"][data-status="Withdrawn"]`).waitFor();
  assert.equal(await stage(ada).locator('#waiting [data-title=\'Let "Autumn clean" reach the whole forge?\']').count(), 1, "one request waits for the admin, of the automation as it is now");
  await shot(ada, "08b-stale-request-gone");
  // And a yes on the automation's own page leaves no request behind in anyone's inbox.
  assert.equal((await up.move(up.person(up.ada), "Automation", (await autumn()).id, "approve", { rev: (await autumn()).fields.rev }, "automations")).http, 200);
  await stage(ada).locator(`#waiting [data-request="${secondRequest}"]`).waitFor({ state: "detached" });
  await stage(ada).locator(`#past [data-request="${secondRequest}"][data-status="Withdrawn"]`).waitFor();
  step("an automation that changes after it asked has its old request taken back, and so has one that an admin said yes to on its page");

  // ---- Somebody who was asked by name leaves the forge: the request does not wait for them
  await up.join("p-ed", "Ed", "participant");
  await ask(ada, { title: "Move the standup to ten?", who: ["Bo", "Ed"], rule: "Everyone agreeing" });
  await inbox(bo);
  await waiting(bo, "Move the standup to ten?").getByRole("button", { name: "Yes" }).click();
  await open(ada, "Move the standup to ten?").locator(".foot", { hasText: /1 of 2 answered.*Ed/ }).waitFor();
  assert.equal((await up.move(up.person(up.ada), "Forge", "home", "remove", { who: "p-ed" })).http, 200);
  await ended(ada, "Move the standup to ten?").and(stage(ada).locator('[data-status="Settled"][data-outcome="Yes"]')).waitFor();
  await ended(ada, "Move the standup to ten?").locator("summary").click();
  await ended(ada, "Move the standup to ten?").getByText(/left the forge/).waitFor();
  await shot(ada, "08c-settled-without-who-left");
  step("a request of everyone by name settles when the one it still waited for leaves the forge, and says that she was not counted");

  // ---- How it looks, where pictures are wanted
  if (shots) {
    await ask(ada, { title: "What should the cat be called?", kind: "Words", who: ["Bo", "Cy"], rule: "Everyone answering", within: "A day" });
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
    await stage(ada).getByRole("button", { name: "Ask people something" }).click();
    await stage(ada).locator("#kind").getByRole("button", { name: "One of several" }).click();
    await shot(ada, "15-desk-light-form");
    await ada.emulateMedia({ colorScheme: "dark" });
    await shot(ada, "15b-desk-dark-form");
    const phone = await inbox(cy);
    await phone.getByRole("button", { name: "Ask people something" }).tap();
    await phone.locator("#kind").getByRole("button", { name: "Words" }).tap();
    await phone.getByLabel("It is decided by").selectOption("count");
    await shot(cy, "15c-phone-dark-form");
    await cy.emulateMedia({ colorScheme: "light" });
    await shot(cy, "15d-phone-light-form");
    await cy.emulateMedia({ colorScheme: "dark" });
    await cy.goto(`${HOME}/lunch`);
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

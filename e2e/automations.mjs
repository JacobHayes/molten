// The Automations app end to end, in real browsers without a head, with the stand-in for the model and the
// tender: somebody sets up a prompt on a schedule and runs it, a move comes due by itself and is made as its
// owner, one whose owner may not make the move fails and says why, one that an agent said plainly has its times
// worked out, one that reaches the whole forge waits for an
// admin's yes, the home screen lists what comes up, an owner who loses the right has theirs stop with the reason
// on the screen, and all of it fits a phone, in the light and in the dark.
//
//   node e2e/automations.mjs
//
// Pictures go to MOLTEN_SHOTS if it is set, and those of a failure to .molten/e2e.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { raise, until } from "../apps/automations/dev.mjs";
import { root } from "./lib.mjs";

const APP = "automations_1a2b3c"; // as a forge's copy of the template is named
const shots = process.env.MOLTEN_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const up = await raise({ port: Number(process.env.MOLTEN_E2E_PORT ?? 18050), name: APP });
let browser;
const pages = [];
const step = (text) => console.log(`ok  ${text}`);
const HOME = `${up.stack.url.gateway}/apps/molten/ui/#/f/home`;

async function browserOf(link, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, timezoneId: "Europe/Berlin", ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => { throw error; });
  page.on("dialog", (dialog) => dialog.accept());
  page.setDefaultTimeout(15_000);
  pages.push(page);
  await page.goto(link);
  return page;
}
const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }); };
const stage = (page) => page.frameLocator("main.stage iframe");
const widget = (page) => page.frameLocator(`[data-widget="${APP}/upcoming"] iframe`);
const openApp = async (page) => { await page.goto("about:blank"); await page.goto(`${HOME}/${APP}`); await stage(page).getByRole("heading", { name: "Automations" }).waitFor(); };
const item = (page, title) => stage(page).locator(`#list [data-automation="${title}"]`);
const detail = (page) => stage(page).locator("#detail-view");
const back = (page) => detail(page).getByRole("button", { name: /All automations/ }).click();
const chores = async () => (await up.ask(up.person(up.ada), "GET", "tdata/Chore?$top=500", undefined, "chores")).rows.map((row) => row.fields.title);
/** A time for a field that takes one in the browser's own zone, which is Berlin here: this minute. */
const thisMinute = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" }).format(new Date()).replace(" ", "T");

/** Fill in the form for a new automation and save it. What is not said stays as the form has it. */
async function make(page, { title, prompt, move, kind, every, whole, apps = [], refusedNow = false }) {
  const app = stage(page);
  await app.getByRole("button", { name: "New automation" }).click();
  await app.getByLabel("What to call it").fill(title);
  if (prompt) await app.getByLabel("What the agent is asked").fill(prompt);
  if (move) {
    await app.getByRole("button", { name: "Make a move" }).click();
    assert.ok(!/^agent/.test(await app.locator('select[name="app"]').inputValue()), "the app that is offered first is not the agent's own");
    await app.locator('select[name="app"]').selectOption(move.app);
    // The shell reads the app's record types and moves off it, and they are picked.
    await app.locator('select[name="record_pick"]').waitFor();
    await app.locator('select[name="record_pick"]').selectOption(move.record);
    await app.locator('select[name="move_pick"]').selectOption(move.name);
    if (!move.thing) {
      const offered = Object.keys(JSON.parse(await app.getByLabel("With what, as JSON").inputValue()));
      for (const name of Object.keys(move.input)) assert.ok(offered.includes(name), `what the move takes is there as JSON to fill in: ${name} among ${offered}`);
    }
    if (move.thing) await app.locator('input[name="thing"]').fill(move.thing);
    await app.getByLabel("With what, as JSON").fill(JSON.stringify(move.input));
  }
  if (kind) await app.getByLabel("How often").selectOption(kind);
  if (kind === "every") { await app.getByLabel("Every", { exact: true }).fill(String(every.n)); await app.getByLabel("Unit").selectOption(every.unit); }
  if (kind === "every" || kind === "once") await app.locator('input[name="start"]').fill(thisMinute());
  for (const name of apps) await app.getByRole("checkbox", { name, exact: true }).check();
  if (whole) await app.getByRole("checkbox", { name: /whole forge/ }).check();
  await app.getByRole("button", { name: "Save" }).click();
  // Where the shell can ask the node about a move in another app, one that would be refused now is said so before
  // it is saved, and a second press keeps it all the same.
  if (refusedNow) {
    await app.locator("#form-error:not([hidden])").waitFor();
    await app.getByRole("button", { name: "Save" }).click();
  }
  await detail(page).and(app.locator(`[data-automation="${title}"]`)).waitFor();
}

try {
  browser = await chromium.launch();
  const ada = await browserOf(await up.deviceLink(up.ada));
  await ada.locator("main.home").waitFor();
  await openApp(ada);

  // The tender has said which apps the forge has, so they are offered by name.
  await until("the forge's apps being offered", async () => (await up.read(up.person(up.ada), "Tender", "main", APP)).fields?.apps?.includes("chores"));
  await make(ada, { title: "Plants", prompt: 'add "Water the plants"', kind: "weekly", apps: ["Chores"] });
  assert.equal(await detail(ada).getAttribute("data-status"), "Active");
  const plants = (await up.ask(up.person(up.ada), "GET", "tdata/Automation?$top=50", undefined, APP)).rows.find((row) => row.fields.title === "Plants").fields;
  const first = new Date(plants.next);
  assert.equal(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(first), "09:00", "nine on the wall where the person is, not in UTC");
  assert.ok(plants.next > Date.now() && plants.next < Date.now() + 4 * 86_400_000);
  step("somebody sets up a prompt for weekdays at nine, in their own time zone, limited to one app");

  await detail(ada).getByRole("button", { name: "Run now" }).click();
  await detail(ada).locator('[data-outcome="ok"]').waitFor({ timeout: 45_000 });
  assert.ok((await chores()).includes("Water the plants"), "the agent did it, as the owner");
  await shot(ada, "automations-01-ran");
  step("run now has the agent do it as the owner, held to that app, and the outcome is in its history");

  await back(ada);

  // A number that makes no schedule is refused where it is typed, and nothing is saved.
  await stage(ada).getByRole("button", { name: "New automation" }).click();
  await stage(ada).getByLabel("What to call it").fill("Never");
  await stage(ada).getByLabel("What the agent is asked").fill("nothing");
  await stage(ada).getByLabel("How often").selectOption("every");
  await stage(ada).getByLabel("Every", { exact: true }).fill("0");
  await stage(ada).getByRole("checkbox", { name: "Chores", exact: true }).check();
  await stage(ada).getByRole("button", { name: "Save" }).click();
  await stage(ada).locator("#form-error:not([hidden])").waitFor();
  await stage(ada).getByLabel("Every", { exact: true }).fill("2");
  await stage(ada).locator("#form-error").waitFor({ state: "hidden" });
  await stage(ada).getByRole("button", { name: "Cancel" }).click();
  assert.equal(await item(ada, "Never").count(), 0);
  step("every 0 hours is refused with a reason, which goes once the field is changed");

  await make(ada, { title: "Bins", move: { app: "chores", record: "Chore", name: "add", input: { title: "Take the bins out" } }, kind: "every", every: { n: 1, unit: "minutes" } });
  await detail(ada).locator('[data-outcome="ok"]').waitFor({ timeout: 30_000 });
  assert.equal((await chores()).filter((title) => title === "Take the bins out").length, 1, "what was due is done once");
  assert.equal(await detail(ada).getAttribute("data-status"), "Active", "and it goes on");
  step("a move that is due is made by itself, with nobody pressing anything, as its owner");

  // What an agent sets up it says plainly, with no instants counted: the tender works them out, in the zone named.
  const said = await up.move(up.person(up.ada), "Automation", "plainly", "schedule", { title: "Said plainly", text: "look into chores", apps: ["chores"], every: "week", at: "07:30", days: ["mon", "thu"], zone: "America/New_York" }, APP);
  assert.equal(said.http, 200, JSON.stringify(said));
  await back(ada);
  await item(ada, "Said plainly").click();
  await stage(ada).locator('#detail-view[data-status="Active"]').waitFor();
  const plain = await until("its times being worked out", async () => { const f = (await up.read(up.person(up.ada), "Automation", "plainly", APP)).fields; return !f.unplanned && f; });
  assert.equal(new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }).format(new Date(plain.next)), "07:30");
  await detail(ada).locator("dd", { hasText: "New York" }).waitFor();
  await detail(ada).getByRole("button", { name: "Change" }).click();
  assert.equal(await stage(ada).getByLabel("How often").inputValue(), "weekly", "and its owner changes it in the form like one made there");
  assert.equal(await stage(ada).locator('#days [aria-pressed="true"]').count(), 2);
  await stage(ada).getByRole("button", { name: "Cancel" }).click();
  await stage(ada).locator('#detail-view[data-automation="Said plainly"]').getByRole("button", { name: "Remove" }).click();
  step("one that an agent said plainly (every week, mon and thu, 07:30 in New York) has its times worked out and reads like any other");

  // Every so many hours is said plainly too, and reads and changes like one from the form.
  const often = await up.move(up.person(up.ada), "Automation", "often", "schedule", { title: "Every so often", text: "look into chores", apps: ["chores"], every: "hours", at: "", n: 2 }, APP);
  assert.equal(often.http, 200, JSON.stringify(often));
  await until("its beat being worked out", async () => !(await up.read(up.person(up.ada), "Automation", "often", APP)).fields.unplanned);
  await item(ada, "Every so often").click();
  await detail(ada).locator("dd", { hasText: "Every 2 hours" }).waitFor();
  await detail(ada).getByRole("button", { name: "Change" }).click();
  assert.equal(await stage(ada).getByLabel("How often").inputValue(), "every");
  assert.deepEqual([await stage(ada).getByLabel("Every", { exact: true }).inputValue(), await stage(ada).getByLabel("Unit").inputValue()], ["2", "hours"]);
  await stage(ada).getByRole("button", { name: "Cancel" }).click();
  await stage(ada).locator('#detail-view[data-automation="Every so often"]').getByRole("button", { name: "Remove" }).click();
  step("one that an agent said plainly as every 2 hours runs on that beat and is changed in the form");

  // Somebody who may not drop chores: theirs fails, and the screen says why.
  const bo = await browserOf(await up.inviteLink("participant"));
  await bo.getByLabel("Your name").fill("Bo");
  await bo.getByRole("button", { name: "Join" }).click();
  await bo.locator(".person", { hasText: "Bo (you)" }).waitFor();
  await openApp(bo);
  const bins = (await up.ask(up.person(up.ada), "GET", "tdata/Chore?$top=500", undefined, "chores")).rows.find((row) => row.fields.title === "Take the bins out").id;
  await make(bo, { title: "Not mine to drop", move: { app: "chores", record: "Chore", name: "drop", thing: bins, input: {} }, kind: "every", every: { n: 1, unit: "minutes" }, refusedNow: true });
  const failed = detail(bo).locator('[data-outcome="failed"]');
  await failed.waitFor({ timeout: 30_000 });
  assert.ok((await failed.locator(".said").innerText()).trim().length > 0, "it says why");
  assert.equal((await up.read(up.person(up.ada), "Chore", bins, "chores")).fields.status, "Open", "and the chore is as it was");
  await shot(bo, "automations-02-failed");
  step("one whose owner may not make the move fails where they see it, with the reason, and nothing is done");

  // The whole forge: an admin's yes first.
  await back(bo);
  await make(bo, { title: "Spring clean", prompt: "look into chores", kind: "daily", whole: true });
  assert.equal(await detail(bo).getAttribute("data-status"), "Waiting");
  assert.equal(await detail(bo).getByRole("button", { name: "Say yes" }).count(), 0, "its owner is no admin");
  assert.equal(await detail(bo).getByRole("button", { name: "Run now" }).count(), 0, "and cannot run it by hand meanwhile");
  await ada.goto("about:blank");
  await ada.goto(HOME);
  await widget(ada).locator('#look:not([hidden])').waitFor();
  await widget(ada).locator('[data-automation="Bins"]').waitFor();
  assert.equal(await widget(ada).locator('[data-automation="Spring clean"]').count(), 0, "what waits for a yes is not coming up yet");
  await shot(ada, "automations-03-home");
  await widget(ada).locator('[data-automation="Bins"] button').click();
  await stage(ada).getByRole("heading", { name: "Automations" }).waitFor();
  // The one that was pressed is open, and is a place in the address: a reload keeps it, and Back is the list.
  await detail(ada).and(stage(ada).locator('[data-automation="Bins"]')).waitFor();
  await ada.reload();
  await detail(ada).and(stage(ada).locator('[data-automation="Bins"]')).waitFor();
  await ada.goBack();
  await widget(ada).locator('[data-automation="Bins"]').waitFor();
  await openApp(ada);
  const listAt = ada.url();
  await item(ada, "Bins").click();
  await detail(ada).and(stage(ada).locator('[data-automation="Bins"]')).waitFor();
  // The address takes the automation a moment after it is drawn.
  await ada.waitForURL((url) => url.href !== listAt);
  await ada.goBack();
  await item(ada, "Bins").waitFor();
  assert.ok(await detail(ada).isHidden(), "Back from an automation is the list");
  await ada.goto("about:blank");
  await ada.goto(HOME);
  await widget(ada).locator("#look").click();
  // The one thing that waits is what the line opens.
  await detail(ada).and(stage(ada).locator(`[data-automation="Spring clean"]`)).waitFor();
  step("the home screen lists what comes up and tells an admin that something waits for their yes, and both lead to the app");

  // A no leaves its owner nothing that would run it across the forge anyway: they limit it or ask again.
  await detail(ada).getByRole("button", { name: "Say no" }).click();
  await stage(bo).locator('#detail-view[data-status="Paused"]').waitFor();
  assert.equal(await detail(bo).getByRole("button", { name: "Run now" }).count(), 0, "a no is not got round by hand");
  const names = (await up.read(up.person(up.ada), "Forge", "home")).fields.names;
  const boId = Object.entries(names).find(([, name]) => name === "Bo")[0];
  const clean = (await up.ask(up.person(up.ada), "GET", "tdata/Automation?$top=50", undefined, APP)).rows.find((row) => row.fields.title === "Spring clean");
  assert.notEqual((await up.move(up.person(boId), "Automation", clean.id, "run_now", {}, APP)).http, 200, "nor by making the move");
  await detail(bo).getByRole("button", { name: "Resume" }).click();
  await stage(bo).locator('#detail-view[data-status="Waiting"]').waitFor();
  await stage(ada).locator('#detail-view[data-status="Waiting"]').waitFor();
  await detail(ada).getByRole("button", { name: "Say yes" }).click();
  await stage(bo).locator('#detail-view[data-status="Active"]').waitFor();
  step("one that reaches the whole forge waits for an admin, and runs on their yes");

  // Its owner pauses one and starts it again.
  await detail(bo).getByRole("button", { name: "Pause" }).click();
  await stage(bo).locator('#detail-view[data-status="Paused"]').waitFor();
  await detail(bo).getByRole("button", { name: "Resume" }).click();
  await stage(bo).locator('#detail-view[data-status="Active"]').waitFor();
  step("its owner pauses it and starts it again");

  // Bo loses the right to make automations. Theirs stop by themselves, and say so.
  await up.setRole((await up.read(up.person(up.ada), "Forge", "home")).fields.names && Object.entries((await up.read(up.person(up.ada), "Forge", "home")).fields.names).find(([, name]) => name === "Bo")[0], "viewer");
  await openApp(bo);
  await item(bo, "Not mine to drop").and(stage(bo).locator('[data-status="Blocked"]')).waitFor({ timeout: 150_000 });
  await item(bo, "Not mine to drop").click();
  assert.ok((await detail(bo).locator(".note.bad").innerText()).trim().length > 0, "the reason is on the screen");
  assert.equal(await stage(bo).getByRole("button", { name: "New automation" }).isVisible(), false);
  await shot(bo, "automations-04-stopped");
  step("an owner who may no longer make automations has theirs stop, with the reason on the screen");

  // A phone, in the dark and in the light: nothing runs off the side.
  const phone = await browserOf(await up.deviceLink(up.ada), { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" });
  await phone.locator("main.home").waitFor();
  await widget(phone).locator('[data-automation="Bins"]').waitFor();
  await shot(phone, "automations-05-phone-home-dark");
  await openApp(phone);
  const fits = async (what) => {
    const frame = await (await phone.locator("main.stage iframe").elementHandle()).contentFrame();
    const [wide, room] = await frame.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(wide <= room, `${what} fits a phone (${wide} in ${room})`);
  };
  await item(phone, "Plants").waitFor();
  await fits("the list");
  await shot(phone, "automations-06-phone-list-dark");
  await item(phone, "Plants").click();
  await fits("one automation");
  await shot(phone, "automations-07-phone-detail-dark");
  await phone.emulateMedia({ colorScheme: "light" });
  await detail(phone).getByRole("button", { name: "Change" }).click();
  await stage(phone).getByLabel("How often").selectOption("weekly");
  await fits("the form");
  await shot(phone, "automations-08-phone-form-light");
  step("a phone shows the list, one automation and the form without anything running off the side");

  console.log("\nAutomations work end to end.");
} catch (error) {
  const dir = join(root, ".molten/e2e");
  mkdirSync(dir, { recursive: true });
  for (const [i, page] of pages.entries()) await page.screenshot({ path: join(dir, `automations-failure-${i}.png`), fullPage: true }).catch(() => {});
  console.error(`Pictures of the failure are in ${dir}`);
  throw error;
} finally {
  await browser?.close();
  await up.stop();
}

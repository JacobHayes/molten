// Feedback, from where somebody notices something to what an agent does about it (docs/feedback.md).
//
//   Bo, on his phone, says something from the home screen, from the bar over an app's page, and from a press inside
//   that page. Ada, who owns the install, and Cy, an admin, read it with where he was, go there, and say what came of
//   it. Then the command on the machine reads the rest, and an agent of Ada's does through the MCP connector.
//
// MOLTEN_E2E_SHOTS=<folder> keeps a picture of the box and of the list, on a phone and on a desk, light and dark.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { askForgeKey, forgeAgent, inView, invite, noForge, open, root, start } from "./lib.mjs";

const port = Number(process.env.MOLTEN_E2E_PORT ?? 18050);
const molten = await start(port);
const { stack, person, stop } = molten;
const step = (text) => console.log(`ok  ${text}`);
const shot = (page, name) => process.env.MOLTEN_E2E_SHOTS && page.screenshot({ path: join(process.env.MOLTEN_E2E_SHOTS, `${name}.png`) });
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

const box = (page) => page.getByRole("dialog", { name: "Send feedback" });
const button = (page) => page.locator(".bar [data-feedback]");
async function write(page, words) {
  await box(page).getByRole("textbox").fill(words);
  await box(page).getByRole("button", { name: "Send", exact: true }).click();
  await page.locator("[data-feedback-sent]").waitFor();
  await box(page).waitFor({ state: "detached" });
}
const list = async (page) => {
  await page.evaluate(() => { location.hash = `#/f/${location.hash.split("/")[2]}/-/feedback`; });
  await page.locator('main[data-screen="feedback"]').waitFor();
};
const item = (page, words) => page.locator("[data-feedback-id]", { hasText: words });
const tab = (page, name) => page.locator('main[data-screen="feedback"] button[aria-pressed]', { hasText: name });
const command = (...args) => execFileSync(process.execPath, [join(root, "bin/molten"), "feedback", ...args, "--data", molten.data, "--port", String(port)], { encoding: "utf8" });

try {
  const ada = await person();
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Hayes house");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator("[data-slot-ask]").waitFor();
  await open(ada, "manage", "apps");
  await ada.locator('[data-template="chores"]').getByRole("button", { name: /^Install/ }).click();
  await ada.locator('[data-template="chores"][data-state="installed"]').waitFor({ timeout: 30_000 });
  const joins = async (role, name, options) => {
    const page = await person(options);
    await page.goto(await invite(ada, role));
    await page.getByLabel("Your name").fill(name);
    await page.getByRole("button", { name: "Join" }).click();
    await page.locator("main.home").waitFor();
    return page;
  };

  // ---- Sent from a phone
  const bo = await joins("participant", "Bo", { ...phone, colorScheme: "dark" });
  await button(bo).tap();
  assert.ok(await inView(box(bo)), "the box is on the screen whole, above where the keyboard comes");
  await box(bo).getByRole("textbox").fill("The first screen has a lot on it.");
  await shot(bo, "phone-dark-box");
  await box(bo).getByRole("button", { name: "Close" }).tap();
  await bo.reload();
  await button(bo).tap();
  assert.equal(await box(bo).getByRole("textbox").inputValue(), "The first screen has a lot on it.", "what was not sent is kept, over a reload too");
  await box(bo).getByRole("button", { name: "Send", exact: true }).tap();
  await bo.locator("[data-feedback-sent]").waitFor();

  const tile = bo.locator('[data-app^="chores"]').first();
  const chores = await tile.getAttribute("data-app");
  await tile.getByRole("link", { name: "Open" }).tap();
  const inside = bo.frameLocator("main.stage iframe").locator("body");
  await inside.waitFor();
  await inside.evaluate(() => molten.setAt("shelf"));
  await bo.waitForFunction(() => location.hash.includes("at=shelf"));
  assert.ok(await inView(button(bo)), "the button is on the bar of an app on a phone");
  assert.equal(await bo.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await button(bo).tap();
  await write(bo, "The list jumps when I add one.");
  await inside.evaluate(() => molten.feedback.open({ about: "The row Buy milk" }));
  await box(bo).getByText("The row Buy milk").waitFor();
  await write(bo, "This row is too tall.");

  // He points at a thing in the app's page. The press does nothing in the page itself.
  const point = async (page, target, press) => {
    await button(page)[press]();
    await box(page).getByRole("button", { name: "Point at something" })[press]();
    await page.locator("[data-feedback-point]").waitFor();
    const { x, y, width, height } = await target.boundingBox();
    await (press === "tap" ? page.touchscreen.tap(x + width / 2, y + height / 2) : page.mouse.click(x + width / 2, y + height / 2));
    await box(page).locator("[data-feedback-element]").waitFor();
  };
  await inside.evaluate((body) => {
    body.insertAdjacentHTML("afterbegin", '<button id="tall" onclick="this.dataset.pressed = true">Buy milk</button>');
  });
  const tall = bo.frameLocator("main.stage iframe").locator("#tall");
  await point(bo, tall, "tap");
  await shot(bo, "phone-dark-pointed");
  await write(bo, "This button is odd.");
  assert.equal(await tall.getAttribute("data-pressed"), null, "pointing at a button does not press it");
  await inside.evaluate(() => document.getElementById("tall").remove());

  // What he means may be further down that page: a finger scrolls it while he looks for it.
  await inside.evaluate((body) => { body.insertAdjacentHTML("beforeend", '<div id="far" style="padding-top: 3000px"><button>At the very end</button></div>'); });
  await button(bo).tap();
  await box(bo).getByRole("button", { name: "Point at something" }).tap();
  await bo.locator("[data-feedback-point]").waitFor();
  const finger = await bo.context().newCDPSession(bo);
  const touch = (type, y) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 200, y }] });
  const end = bo.frameLocator("main.stage iframe").getByRole("button", { name: "At the very end" });
  const height = await inside.evaluate(() => innerHeight);
  for (let swipes = 0; swipes < 20 && (await end.evaluate((el) => el.getBoundingClientRect().bottom)) > height; swipes++) {
    await touch("touchStart", 600);
    for (let y = 560; y >= 160; y -= 40) await touch("touchMove", y);
    await touch("touchEnd");
  }
  const { x, y, width, height: tallness } = await end.boundingBox();
  await bo.touchscreen.tap(x + width / 2, y + tallness / 2);
  await box(bo).locator("[data-feedback-element]", { hasText: "At the very end" }).waitFor();

  // Without a connection it says so, and what is changed before the next try is what arrives.
  await box(bo).getByRole("textbox").fill("The end is far.");
  await bo.context().setOffline(true);
  await box(bo).getByRole("button", { name: "Send", exact: true }).tap();
  await box(bo).getByRole("alert").waitFor();
  await bo.context().setOffline(false);
  await write(bo, "The end is far away.");
  await inside.evaluate(() => document.getElementById("far").remove());

  // On the home screen what is pointed at may be the shell's own.
  await bo.getByRole("link", { name: "Home" }).tap();
  await bo.locator("main.home").waitFor();
  await point(bo, bo.locator(`[data-app="${chores}"]`).getByRole("link", { name: "Open" }), "tap");
  await write(bo, "Open is a big word.");
  assert.equal(new URL(bo.url()).hash.includes(chores), false, "nor does it follow a link");
  step("somebody on a phone says something from the home screen and from inside an app, in the shell's own box");

  // ---- Read by those it is for, with where he was
  const cy = await joins("admin", "Cy", { colorScheme: "light" });
  for (const admin of [ada, cy]) {
    await list(admin);
    await item(admin, "The list jumps").waitFor();
    await item(admin, "This row is too tall").getByText("The row Buy milk").waitFor();
  }
  const rows = JSON.parse(command("--json"));
  assert.deepEqual(rows.map((r) => r.text), ["The first screen has a lot on it.", "The list jumps when I add one.", "This row is too tall.", "This button is odd.", "The end is far away.", "Open is a big word."], "the command lists what is open, the oldest first");
  const [home, jumps, row, odd, far, big] = rows;
  assert.ok(odd.seen.app === chores && odd.seen.element.includes("Buy milk") && odd.seen.element.includes("#tall"), odd.seen.element);
  assert.ok(far.seen.app === chores && far.seen.element.includes("At the very end"), far.seen.element);
  assert.ok(big.seen.app === "" && big.seen.element.includes("Open"), big.seen.element);
  assert.equal(home.seen.element, "");
  assert.deepEqual([home.seen.screen, home.seen.app, home.name, home.seen.forge_title], ["home", "", "Bo", "Hayes house"]);
  assert.deepEqual([jumps.seen.screen, jumps.seen.app, jumps.seen.at, jumps.seen.about], ["app", chores, "shelf", ""]);
  assert.deepEqual([jumps.seen.width, jumps.seen.height, jumps.seen.device, jumps.seen.mode], [390, 844, "phone", "dark"]);
  assert.ok(jumps.seen.page_version > 0 && jumps.seen.shell && jumps.seen.browser && jumps.seen.theme && jumps.molten && jumps.kernel, "and what was running");
  assert.equal(row.seen.about, "The row Buy milk");
  await shot(cy, "desk-light-list");
  await item(cy, "The list jumps").locator("[data-feedback-way]").click();
  await cy.waitForFunction((to) => location.hash === to, new URL(jumps.address).hash);
  await cy.frameLocator("main.stage iframe").locator("body").waitFor();
  step("the owner and an admin read it with where it was written, and go there");

  // How much is open is on the button of those who may do something about it, and falls as they do.
  const open_ = (page) => page.locator(".bar .feedback-open").textContent();
  assert.deepEqual([await open_(cy), await button(bo).locator(".feedback-open").count()], [String(rows.length), 0]);

  await list(bo);
  await item(bo, "The list jumps").waitFor();
  assert.equal(await bo.getByRole("button", { name: /^Done:/ }).count(), 0, "who wrote it does not say that it is done");
  await item(bo, "The list jumps").getByLabel("A note").fill("Only on the phone.");
  await item(bo, "The list jumps").getByRole("button", { name: "Add note" }).tap();
  await list(cy);
  await item(cy, "The list jumps").getByText("Only on the phone.").waitFor();

  await item(cy, "The first screen").getByLabel("A note").fill("Two parts went.");
  await item(cy, "The first screen").getByRole("button", { name: /^Done/ }).click();
  await item(cy, "The first screen").waitFor({ state: "detached" });
  await cy.locator(".bar .feedback-open", { hasText: String(rows.length - 1) }).waitFor();
  await tab(bo, "Done").tap();
  await item(bo, "The first screen").getByText("Two parts went.").waitFor();
  await shot(bo, "phone-dark-list");
  step("an admin says that one is done and what came of it, and whoever wrote it sees that");

  // ---- From a desk, by the keys, with the focus in an app's page and in the shell
  await ada.evaluate((app) => { location.hash = `#/f/${location.hash.split("/")[2]}/${app}`; }, chores);
  await ada.frameLocator("main.stage iframe").locator("body").press("Control+/");
  await box(ada).waitFor();
  await shot(ada, "desk-light-box");
  await ada.keyboard.press("Escape");
  await box(ada).waitFor({ state: "detached" });
  await ada.keyboard.press("Control+/");
  await box(ada).getByRole("textbox").fill("A word on Chores.");
  await ada.keyboard.press("Control+Enter");
  await box(ada).waitFor({ state: "detached" });

  // ---- By whoever works on Molten: the command, and an agent with a key for the forge
  assert.match(command(), /The list jumps/);
  command("done", jumps.id.slice(0, 8), "--note", "It keeps its place now.", "--as", "Claude Code");
  await list(ada);
  await item(ada, "The list jumps").waitFor({ state: "detached" });
  await tab(ada, "Done").click();
  await item(ada, "The list jumps").getByText("It keeps its place now.").waitFor();
  assert.throws(() => execFileSync(process.execPath, [join(root, "bin/molten"), "feedback", "done", "nosuch", "--data", molten.data, "--port", String(port)], { stdio: "pipe" }), "the command fails for one that is not there");
  step("the command on the machine lists what is open and says that one is done");

  await askForgeKey(cy, "Cy's agent");
  const agent = await forgeAgent(cy, "Cy's agent");
  const told = await agent("inspect_app", { app: "molten_system", thing: "Feedback", place: "Open", full: true });
  assert.ok(told.ok && told.text.includes("This row is too tall.") && told.text.includes(chores) && !told.text.includes("The list jumps"), `an admin's agent reads what is open: ${told.text.slice(0, 300)}`);
  const ended = await agent("use_app", { app: "molten_system", thing: "Feedback", id: row.id, move: "done", input: { note: "One line now." } });
  assert.ok(ended.ok, ended.text);
  await list(cy);
  await tab(cy, "Done").click();
  await item(cy, "This row is too tall").getByText("One line now.").waitFor();
  step("an agent with an admin's key for the forge reads what is open through the connector and says what came of it");

  // ---- Who reads it follows who is an admin, and somebody in no forge is heard too
  await open(ada, "manage", "people");
  await ada.getByLabel("Role of Cy").selectOption("participant");
  await item(cy, "This row is too tall").waitFor({ state: "detached" });
  let still = true;
  for (const end = Date.now() + 10_000; still && Date.now() < end;) still = (await agent("inspect_app", { app: "molten_system", thing: "Feedback", place: "Done", full: true })).text.includes("too tall");
  assert.equal(still, false, "and neither does their agent");
  const stranger = await person(phone);
  await stranger.goto(`${stack.url.gateway}/apps/molten/ui/`);
  await noForge(stranger, "new");
  await button(stranger).tap();
  await write(stranger, "How do I get in?");
  await list(ada);
  await tab(ada, "Open").click();
  await item(ada, "How do I get in?").waitFor();
  step("whoever is no admin any more reads it no more, and somebody in no forge reaches the install's owner");
  assert.deepEqual([ada, bo, cy, stranger].flatMap((page) => page.failures.map(String)), []);
  console.log("\nAll of it works.");
} catch (error) {
  console.error(`what was on the screens: ${await molten.record(process.env.MOLTEN_E2E_SHOTS ?? molten.data, error)}`);
  throw error;
} finally {
  await stop();
}

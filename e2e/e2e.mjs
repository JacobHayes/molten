// The whole slice, from a fresh install, in real browsers without a head:
//
//   an owner claims the install and makes a place, an agent deploys the demo app through the MCP connector, the
//   owner adds it and invites a second person as a viewer, who joins with only a name. Then: both are shown as here,
//   a move by one shows for the other without a reload, the viewer is refused a move, and is let once promoted. A
//   third browser, phone sized, signs in as the owner through a device link.
//
// Screenshots go to MOLTEN_SHOTS, or `.molten/e2e/`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startStack } from "../scripts/dev.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.env.MOLTEN_SHOTS ?? join(root, ".molten/e2e");
mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "molten-e2e-"));
const stack = await startStack({ dataDir: dir, port: Number(process.env.MOLTEN_E2E_PORT ?? 18036) });
const browser = await chromium.launch();
const step = (text) => console.log(`ok  ${text}`);

/** What an agent with the connector does: one tool call. */
let calls = 0;
async function tool(name, args) {
  const answer = await fetch(stack.url.mcp, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${stack.builderToken()}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++calls, method: "tools/call", params: { name, arguments: args } }),
  });
  const said = await answer.json();
  assert.ok(said.result && !said.result.isError, `${name}: ${JSON.stringify(said).slice(0, 400)}`);
  return said.result.structuredContent;
}
const file = (path) => readFileSync(join(root, path), "utf8");

async function person(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => { throw error; });
  return page;
}
const pageOf = (page) => page.frameLocator('main.stage iframe');
const widget = (page) => page.frameLocator('[data-widget="chores/glance"] iframe');
const here = (page) => page.locator(".person[data-here]");
/** Run something in the app's page, in its frame, and say how it ended. */
const inFrame = (page, work) => page.frames().find((f) => f.parentFrame() && !f.isDetached()).evaluate(work);

try {
  // The owner
  assert.ok(stack.ownerLink, "a fresh install prints its owner link");
  const ada = await person();
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first place").fill("Hayes house");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator(".person", { hasText: "Ada" }).waitFor();
  step("the owner link makes its opener the owner, who makes a place");

  const late = await person();
  await late.goto(stack.ownerLink);
  await late.getByLabel("Your name").fill("Mallory");
  await late.getByRole("button", { name: "Set up" }).click();
  await late.getByRole("alert").waitFor();
  await late.context().close();
  step("the owner link works once");

  // An agent builds the app
  await tool("construct_app", { temper: file("apps/chores/chores.blood"), why: "The household wants a shared list of chores." });
  await tool("set_app_interface", { app: "chores", files: { "index.html": file("apps/chores/page.html") }, why: "The list itself." });
  await tool("set_app_interface", { app: "chores", page: "glance", title: "Chores to do", kind: "widget", files: { "index.html": file("apps/chores/widget.html") }, why: "What is open, at a glance." });
  assert.equal((await fetch(`${stack.url.gateway}/apps/chores/ui/`)).status, 404, "a private app has no page for a stranger");
  step("an agent deploys the demo app, its page and its widget through the MCP connector");

  await ada.getByText("Manage this place").click();
  await ada.getByLabel("The name an agent gave it").fill("chores");
  await ada.getByRole("button", { name: "Add", exact: true }).click();
  await ada.locator('[data-app="chores"]').waitFor();
  await widget(ada).getByText("chores to do").waitFor();
  step("the owner adds the app to the place, and its widget is on the home screen");

  // A second person
  await ada.getByLabel("They come in as").selectOption("viewer");
  await ada.getByRole("button", { name: "Make a link" }).click();
  const invite = await ada.locator('[data-manage="invites"] .link input').inputValue();
  const bo = await person();
  await bo.goto(invite);
  await bo.getByLabel("Your name").fill("Bo");
  await bo.getByRole("button", { name: "Join" }).click();
  await bo.locator('[data-app="chores"]').waitFor();
  await widget(bo).getByText("chores to do").waitFor();
  step("a second browser joins by the invite link with only a name, and sees the app");

  const again = await person();
  await again.goto(invite);
  await again.getByLabel("Your name").fill("Cy");
  await again.getByRole("button", { name: "Join" }).click();
  await again.getByRole("alert").waitFor();
  await again.context().close();
  step("the invite lets one person in");

  for (const page of [ada, bo]) {
    await here(page).filter({ hasText: "Ada" }).waitFor();
    await here(page).filter({ hasText: "Bo" }).waitFor();
  }
  step("each sees that both are here");

  // Moves
  await ada.locator('[data-app="chores"]').getByRole("link", { name: "Open" }).click();
  await pageOf(ada).getByLabel("A new chore").fill("Take out the bins");
  await pageOf(ada).getByRole("button", { name: "Add" }).click();
  await pageOf(ada).locator('li[data-chore="Take out the bins"]:not([data-pending])').waitFor();
  await widget(bo).locator('li[data-chore="Take out the bins"]').waitFor();
  step("a chore that the owner adds shows in the viewer's widget without a reload");

  await bo.locator('[data-app="chores"]').getByRole("link", { name: "Open" }).click();
  await pageOf(bo).locator('li[data-chore="Take out the bins"]').waitFor();
  assert.equal(await pageOf(bo).getByLabel("A new chore").isVisible(), false, "a viewer is offered no way to add");
  const tried = await inFrame(bo, () => molten.move("Chore", molten.newId(), "add", { title: "Sneaked in" }).then(() => "made", (error) => error.status));
  assert.equal(tried, 403, "the node refuses a viewer the move that an admin just made");
  const reached = await inFrame(bo, async () => {
    const outcome = async (work) => { try { return await work(); } catch { return "blocked"; } };
    return {
      session: await outcome(async () => (await fetch("/auth/session", { method: "POST" })).ok),
      shell: await outcome(() => parent.document.title),
      storage: await outcome(() => localStorage.length),
    };
  });
  assert.deepEqual(reached, { session: "blocked", shell: "blocked", storage: "blocked" }, "a page reaches neither the sign-in nor the shell");
  await pageOf(ada).locator("li").first().waitFor();
  assert.equal(await pageOf(ada).locator("li").count(), 1, "and nothing was added");
  step("a viewer is refused a move an editor may make, and a page reaches nothing of the shell's");

  await ada.goBack();
  await ada.getByLabel("Role of Bo").selectOption("participant");
  await pageOf(bo).getByRole("button", { name: "Finish Take out the bins" }).and(pageOf(bo).locator(":enabled")).click();
  await ada.locator('[data-app="chores"]').getByRole("link", { name: "Open" }).click();
  await pageOf(ada).locator('li[data-status="Done"]', { hasText: "Bo" }).waitFor();
  step("promoted to participant, the second person finishes the chore, and the owner sees who did it");

  await pageOf(ada).getByLabel("A new chore").fill("Water the plants");
  await pageOf(ada).getByRole("button", { name: "Add" }).click();
  await pageOf(ada).getByLabel("A new chore").fill("Fold the laundry");
  await pageOf(ada).getByRole("button", { name: "Add" }).click();
  await pageOf(bo).locator('li[data-chore="Fold the laundry"]').waitFor();
  await ada.screenshot({ path: join(shots, "app-page.png") });
  await ada.goBack();
  await widget(ada).locator('li[data-chore="Fold the laundry"]').waitFor();
  await ada.screenshot({ path: join(shots, "home.png"), fullPage: true });

  // The owner's phone
  await ada.getByLabel("You", { exact: true }).click();
  await ada.getByRole("button", { name: "Sign in another device" }).click();
  const link = await ada.locator(".menu .link input").inputValue();
  const phone = await person({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
  await phone.goto(link);
  await phone.locator(".person", { hasText: "Ada (you)" }).waitFor();
  await widget(phone).locator('li[data-chore="Fold the laundry"]').waitFor();
  await here(phone).filter({ hasText: "Bo" }).waitFor();
  await phone.screenshot({ path: join(shots, "phone-home.png"), fullPage: true });
  await phone.locator('[data-app="chores"]').getByRole("link", { name: "Open" }).click();
  await pageOf(phone).locator('li[data-chore="Fold the laundry"]').waitFor();
  await phone.screenshot({ path: join(shots, "phone-app-page.png") });
  const other = await person();
  await other.goto(link);
  await other.getByText("Nothing here yet").waitFor();
  await other.context().close();
  step("a device link signs a phone in as the same person, once");

  console.log(`\nAll of it works. Screenshots are in ${shots}`);
} finally {
  await browser.close();
  await stack.stop();
  rmSync(dir, { recursive: true, force: true });
}

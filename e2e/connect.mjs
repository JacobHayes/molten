// The ways to a model besides a key (docs/getting-started.md), on a phone and with the real harness: signing in with a
// subscription at an OpenAI of our own, and the agent programs that are on the machine, which are stand-ins on a PATH.
//
//   Ada, on the machine that Molten runs on, signs in and it finishes by itself. Bo is somewhere else, so the page he
//   ends on does not open, and he brings its address back. Ada connects a program that is there, and is told what is
//   missing for one that is not. What each connected answers what they write.
//
// MOLTEN_E2E_SHOTS=<folder> keeps a picture of each step.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeOpenAI } from "../runner/harness/fake-openai.mjs";
import { chat, chatBox, invite, open, root, start, wayToConnect } from "./lib.mjs";

const port = Number(process.env.MOLTEN_E2E_PORT ?? 18050);
const back = Number(process.env.MOLTEN_E2E_SERVICE_PORT ?? port + 4);
const step = (text) => console.log(`ok  ${text}`);
const shot = (page, name) => process.env.MOLTEN_E2E_SHOTS && page.screenshot({ path: join(process.env.MOLTEN_E2E_SHOTS, `${name}.png`), fullPage: true });
const phone = { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, colorScheme: "light" };

// What is on this machine is what the check says, and nobody's own sign-in is looked at.
const machine = mkdtempSync(join(tmpdir(), "molten-programs-"));
mkdirSync(join(machine, "bin"));
writeFileSync(join(machine, "bin/goose"), `#!/bin/sh\nexec "${process.execPath}" "${join(root, "runner/harness/fake-agent.mjs")}"\n`);
chmodSync(join(machine, "bin/goose"), 0o755);
const openai = await fakeOpenAI();
Object.assign(process.env, {
  PATH: [join(machine, "bin"), dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
  CLAUDE_CONFIG_DIR: join(machine, "claude"), CODEX_HOME: join(machine, "codex"),
  MOLTEN_ALLOW_KINDS: "acp", MOLTEN_OPENAI_AT: openai.url, MOLTEN_SIGN_IN_PORT: String(back),
});
const molten = await start(port, { harness: join(root, "runner/harness/index.mjs") });
const { stack, person, stop } = molten;

/** A plan's connection of whoever is looking, once it works. */
const plan = (page) => page.locator("[data-connection]", { hasText: "ChatGPT" }).and(page.locator('[data-checked="ok"]'));
const fits = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "nothing is wider than the phone");

try {
  const ada = await person(phone);
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Hayes house");
  await ada.getByRole("button", { name: "Set up" }).tap();
  await ada.locator("[data-slot-chat]").waitFor();

  // ---- Signed in on the machine itself
  await shot(ada, "home-first");
  const signing = await wayToConnect(ada, "plan");
  await fits(ada);
  await shot(ada, "ways");
  await signing.getByRole("button", { name: "Continue with ChatGPT" }).tap();
  await signing.locator("[data-sign-in-at]").waitFor();
  await shot(ada, "plan-here");
  const [away] = await Promise.all([ada.context().waitForEvent("page"), signing.locator("[data-sign-in-at]").tap()]);
  await plan(ada).waitFor();
  assert.equal(new URL(away.url()).port, String(back), "the sign-in ended at the runner");
  await away.close();
  assert.ok(openai.seen.authorized.every((asked) => asked.redirect_uri === `http://127.0.0.1:${back}/auth/callback`));
  await shot(ada, "plan-connected");
  await open(ada);
  await chatBox(ada).waitFor();
  assert.match(await (await chat(ada, "Are you there?")).innerText(), /ok/);
  assert.match(openai.seen.responses.at(-1).authorization, /^Bearer access-/, "the plan pays for what is written");
  step("a subscription is signed in to with two presses on the machine itself, and answers");

  // ---- Signed in from somewhere else, where 127.0.0.1 is another machine
  const bo = await person(phone);
  const elsewhere = (address) => address.replace("127.0.0.1", "molten.localhost");
  await bo.goto(elsewhere(await invite(ada, "editor")));
  await bo.getByLabel("Your name").fill("Bo");
  await bo.getByRole("button", { name: "Join" }).tap();
  await bo.locator("main.home").waitFor();
  let ended = "";
  await bo.context().route(`${openai.url}/authorize*`, async (route) => {
    ended = (await fetch(route.request().url(), { redirect: "manual" })).headers.get("location");
    return route.abort();
  });
  const his = await wayToConnect(bo, "plan");
  await his.getByRole("button", { name: "Continue with ChatGPT" }).tap();
  const [gone] = await Promise.all([bo.context().waitForEvent("page"), his.locator("[data-sign-in-at]").tap()]);
  for (const end = Date.now() + 15_000; !ended && Date.now() < end;) await new Promise((done) => setTimeout(done, 50));
  await gone.close();
  await fits(bo);
  await shot(bo, "plan-elsewhere");
  // Not every address will do, and one that is not it says so and costs nothing.
  await his.getByLabel("The address it ended at").fill("https://chatgpt.com/");
  await his.getByRole("button", { name: "Finish" }).tap();
  await bo.getByRole("alert").waitFor();
  await his.getByLabel("The address it ended at").fill(ended);
  await his.getByRole("button", { name: "Finish" }).tap();
  await plan(bo).waitFor();
  assert.equal(await bo.locator("[data-connection]").count(), 1, "each has their own, and sees no other");
  step("from somewhere else the address of the page that did not open is brought back, and that signs them in");

  // Letting a sign-in be leaves nothing behind.
  await his.getByRole("button", { name: /another/ }).tap();
  await his.locator("[data-sign-in-at]").waitFor();
  await his.getByRole("button", { name: "Cancel" }).tap();
  await his.locator("[data-signing]").waitFor({ state: "detached" });
  assert.equal(await bo.locator("[data-connection]").count(), 1);

  // ---- The programs that are on the machine
  const programs = await wayToConnect(ada, "program");
  const program = (id) => programs.locator(`[data-program="${id}"]`);
  await shot(ada, "programs");
  assert.equal(await program("cursor").getAttribute("aria-disabled"), "true");
  // It is there to press for all that it cannot be connected, which Playwright has to be told.
  await program("cursor").tap({ force: true });
  assert.match(await programs.locator('[data-program-why="cursor"]').innerText(), /cursor-agent/, "one that is not there says what it needs");
  assert.equal(await programs.getByRole("button", { name: "Connect" }).count(), 0);
  await shot(ada, "program-missing");
  assert.equal(await program("goose").getAttribute("aria-disabled"), null);
  await program("goose").tap();
  await fits(ada);
  await shot(ada, "program-there");
  await programs.getByRole("button", { name: "Connect" }).tap();
  await ada.locator("[data-connection]", { hasText: "Goose" }).and(ada.locator('[data-checked="ok"]')).waitFor();
  await wayToConnect(bo, "program");
  await bo.locator("[data-host-why]").waitFor();
  assert.equal(await bo.locator("[data-program]").count(), 0, "the machine's programs are its owner's to connect");
  step("a program that is on the machine is connected with a press, and one that is not says what it needs");

  // ---- Every way fits a phone, and the key's form asks for no address where the provider is known
  const byKey = await wayToConnect(ada, "key");
  await byKey.getByLabel("Provider").selectOption("anthropic");
  assert.equal(await byKey.getByLabel("Address").isVisible(), false);
  await fits(ada);
  await shot(ada, "key-known");
  await byKey.getByLabel("Provider").selectOption("custom");
  await byKey.getByLabel("Address").waitFor();
  await fits(ada);
  await shot(ada, "key-custom");

  // ---- From the home screen to an app of one's own
  await open(ada);
  await shot(ada, "home");
  await ada.locator("[data-build-way]").tap();
  const box = chatBox(ada);
  await box.and(ada.frameLocator("[data-slot-chat] iframe").locator(":focus")).waitFor();
  assert.notEqual(await box.inputValue(), "", "the question is begun, for the person to finish");
  await shot(ada, "build-own");
  step("building an app of one's own begins the message in the chat bar");
  assert.deepEqual([ada, bo].flatMap((page) => page.failures.map(String)), []);
  console.log("\nAll of it works.");
} catch (error) {
  console.error(`what was on the screens: ${await molten.record(process.env.MOLTEN_E2E_SHOTS ?? molten.data, error)}`);
  throw error;
} finally {
  await stop();
  await openai.close();
  rmSync(machine, { recursive: true, force: true });
}

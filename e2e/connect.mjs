// The ways to a model besides a key (docs/getting-started.md), on a phone and with the real harness: signing in with a
// subscription at an OpenAI of our own, and an agent program on a machine of the forge, which is a stand-in on a PATH.
//
//   Ada, on the machine that Quicksilver runs on, signs in and it finishes by itself. Bo is somewhere else, so the page he
//   ends on does not open, and he brings its address back. Ada attaches a machine and connects the program that is found
//   on it, which answers what she writes. Once the machine is away the run says so and offers her other model, which
//   answers when she picks it. Bo, whom the machine is not shared with, is told that none here is his.
//
// QUICKSILVER_E2E_SHOTS=<folder> keeps a picture of each step.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeOpenAI } from "../runner/harness/fake-openai.mjs";
import { cases } from "./cases.mjs";
import { chat, chatBar, chatBox, invite, open, root, sent, start, wayToConnect } from "./lib.mjs";

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const back = Number(process.env.QUICKSILVER_E2E_SERVICE_PORT ?? port + 4);
const shot = (page, name) => process.env.QUICKSILVER_E2E_SHOTS && page.screenshot({ path: join(process.env.QUICKSILVER_E2E_SHOTS, `${name}.png`), fullPage: true });
const phone = { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, colorScheme: "light" };

// What is on this machine is what the check says, and nobody's own sign-in is looked at.
const machine = mkdtempSync(join(tmpdir(), "quicksilver-programs-"));
mkdirSync(join(machine, "bin"));
writeFileSync(join(machine, "bin/goose"), `#!/bin/sh\nexec "${process.execPath}" "${join(root, "runner/harness/fake-agent.mjs")}"\n`.replace("exec", `FAKE_AGENT='{"http":true,"chatty":true,"calls":"find_app"}' exec`));
chmodSync(join(machine, "bin/goose"), 0o755);
const openai = await fakeOpenAI();
Object.assign(process.env, {
  PATH: [join(machine, "bin"), dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
  CLAUDE_CONFIG_DIR: join(machine, "claude"), CODEX_HOME: join(machine, "codex"),
  QUICKSILVER_OPENAI_AT: openai.url, QUICKSILVER_SIGN_IN_PORT: String(back),
});
const quicksilver = await start(port, { harness: join(root, "runner/harness/index.mjs"), reaches: [new URL(openai.url).host] });
const { stack, person, stop } = quicksilver;
let den = null; // the program that makes this a machine of the forge

/** A plan's connection of whoever is looking, once it works. */
const plan = (page) => page.locator("[data-connection]", { hasText: "ChatGPT" }).and(page.locator('[data-checked="ok"]'));
const fits = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "nothing is wider than the phone");

const { base, part, then, run } = cases();

try {
  // What later cases have from earlier ones.
  let ada, bo, his;

  base("a subscription is signed in to with two presses on the machine itself, and answers", async () => {
    ada = await person(phone);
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
  });

  // ---- Signed in from somewhere else, where 127.0.0.1 is another machine
  part("from somewhere else the address of the page that did not open is brought back, and that signs them in", async () => {
    bo = await person(phone);
    const elsewhere = (address) => address.replace("127.0.0.1", "quicksilver.localhost");
    await bo.goto(elsewhere(await invite(ada, "editor")));
    await bo.getByLabel("Your name").fill("Bo");
    await bo.getByRole("button", { name: "Join" }).tap();
    await bo.locator("main.home").waitFor();
    let ended = "";
    await bo.context().route(`${openai.url}/authorize*`, async (route) => {
      ended = (await fetch(route.request().url(), { redirect: "manual" })).headers.get("location");
      return route.abort();
    });
    his = await wayToConnect(bo, "plan");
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
  });

  then("a program on a machine is found, connected with a press, and answers with the machine's own sign-in", async () => {
    // Letting a sign-in be leaves nothing behind.
    await his.getByRole("button", { name: /another/ }).tap();
    await his.locator("[data-sign-in-at]").waitFor();
    await his.getByRole("button", { name: "Cancel" }).tap();
    await his.locator("[data-signing]").waitFor({ state: "detached" });
    assert.equal(await bo.locator("[data-connection]").count(), 1);

    // ---- An agent program on a machine
    const programs = await wayToConnect(ada, "program");
    await programs.locator('[data-machines="no-app"]').waitFor();
    await open(ada, "manage", "apps");
    await ada.locator('[data-template="machines"]').getByRole("button", { name: "Install Machines" }).tap();
    await ada.locator('[data-template="machines"][data-state="installed"]').waitFor();
    await wayToConnect(ada, "program");
    await programs.locator('[data-machines="none"]').getByRole("link", { name: "Open Machines" }).tap();
    const app = ada.frameLocator("main.stage iframe");
    await app.getByLabel("Attach a machine").fill("Den");
    await app.getByRole("button", { name: "Get its command" }).tap();
    const command = app.getByLabel("Command to run on the machine");
    for (const end = Date.now() + 15_000; !(await command.inputValue()) && Date.now() < end;) await new Promise((done) => setTimeout(done, 50));
    const [, address, code] = (await command.inputValue()).match(/join (\S+) (\S+)/);
    const attach = (...args) => (den = spawn(process.execPath, [join(root, "machine/quicksilver-machine.mjs"), ...args], { env: { ...process.env, QUICKSILVER_MACHINE_HOME: join(machine, "kept") }, stdio: "ignore" }));
    attach("join", address, code, "--name", "den");
    await app.locator('#hosts li[data-status="Joined"]').getByRole("button", { name: "Admit" }).tap();
    await app.locator('#hosts li[data-status="Live"]').waitFor();
    await wayToConnect(ada, "program");
    await programs.locator('[data-program="goose"]').tap();
    await fits(ada);
    await shot(ada, "program-there");
    await programs.getByRole("button", { name: "Connect" }).tap();
    const goose = ada.locator("[data-connection]", { hasText: "Goose on Den" });
    await goose.and(ada.locator('[data-checked="ok"]')).waitFor();
    await ada.locator("[data-prefer]").selectOption({ label: "Goose on Den (yours)" });
    await open(ada);
    assert.match(await (await chat(ada, "Are you there?")).innerText(), /Done\./, "the program on the machine answers");
    await shot(ada, "program-answers");
    await wayToConnect(bo, "program");
    await bo.locator('[data-machines="none"]').waitFor();
    assert.equal(await bo.locator("[data-program]").count(), 0, "somebody else's machine is not his to connect");
  });

  then("a machine that is away says so, and another model answers only once she picks it", async () => {
    // The machine goes away: nothing else is asked until she says so.
    const left = new Promise((done) => den.once("exit", done));
    den.kill("SIGTERM");
    await left;
    const unanswered = await sent(ada, "And now?");
    const other = unanswered.locator("[data-other]", { hasText: "ChatGPT" });
    await other.waitFor();
    assert.match(await unanswered.innerText(), /Den is away/);
    await fits(ada);
    await shot(ada, "program-away");
    const asked = openai.seen.responses.length;
    await other.tap();
    await chatBar(ada).locator('[data-status="Done"]').last().waitFor();
    for (const end = Date.now() + 15_000; openai.seen.responses.length === asked && Date.now() < end;) await new Promise((done) => setTimeout(done, 50));
    assert.ok(openai.seen.responses.length > asked, "the model that she picked is the one that answers");
  });

  // ---- Every way fits a phone, and the key's form asks for no address where the provider is known
  part("building an app of one's own begins the message in the chat bar", async () => {
    const byKey = await wayToConnect(ada, "key");
    await byKey.getByLabel("Provider").selectOption("anthropic");
    assert.equal(await byKey.getByLabel("Address").isVisible(), false);
    await fits(ada);
    await shot(ada, "key-known");
    await byKey.getByLabel("Provider").selectOption("custom");
    await byKey.getByLabel("Address").waitFor();
    await fits(ada);
    await shot(ada, "key-custom");
    // An address that is none is said to be, before the key is read or anything is made.
    const had = await ada.locator("[data-connection]").count();
    await byKey.locator("[name=secret]").fill("sk-typed");
    await byKey.getByLabel("What to call it").fill("Mine");
    await byKey.getByLabel("Address").fill("localhost:11434/v1");
    await byKey.getByRole("button", { name: "Connect" }).tap();
    await ada.getByRole("alert").waitFor();
    assert.equal(await byKey.locator("[name=secret]").inputValue(), "sk-typed", "the key is there still");
    assert.equal(await ada.locator("[data-connection]").count(), had);

    // ---- From the home screen to an app of one's own
    await open(ada);
    await shot(ada, "home");
    await ada.locator("[data-build-way]").tap();
    const box = chatBox(ada);
    await box.and(ada.frameLocator("[data-slot-chat] iframe").locator(":focus")).waitFor();
    assert.notEqual(await box.inputValue(), "", "the question is begun, for the person to finish");
    await shot(ada, "build-own");
  });

  await run();

  assert.deepEqual([ada, bo].filter(Boolean).flatMap((page) => page.failures.map(String)), []);
  console.log("\nAll of it works.");
} catch (error) {
  console.error(`what was on the screens: ${await quicksilver.record(process.env.QUICKSILVER_E2E_SHOTS ?? quicksilver.data, error)}`);
  throw error;
} finally {
  den?.kill("SIGTERM");
  await stop();
  await openai.close();
  rmSync(machine, { recursive: true, force: true });
}

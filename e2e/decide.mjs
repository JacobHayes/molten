// Decide end to end, in a real browser without a head: a forge installs the Triage app, which asks decide about
// each message that is dropped in and sorts by the person's own cut-off. The runner and the harness are the real
// ones. The provider is a stand-in on this machine that says the same thing each time (`decide-standin.mjs`).
//
//   node e2e/decide.mjs
//
// With MOLTEN_DECIDE_LIVE=1 the provider is OpenRouter itself, with the key in the file MOLTEN_OPENROUTER_ENV
// names (~/.config/codemap/openrouter.env if not given). The key is read in this process, typed into the
// connection form as a person would, and never written anywhere. That costs a fraction of a cent. A person has to
// run that one: an agent's session is not let read a key file.
//
// MOLTEN_E2E_PORT is the first of four ports, and MOLTEN_E2E_SERVICE_PORT the stand-in's (the one after them if
// not given). Pictures go to MOLTEN_SHOTS if it is set: the app at a desk and on
// a phone, light and dark.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { standIn } from "./decide-standin.mjs";
import { inView, invite, open, root, start } from "./lib.mjs";

const port = Number(process.env.MOLTEN_E2E_PORT ?? 18050);
const live = process.env.MOLTEN_DECIDE_LIVE === "1";
const shots = process.env.MOLTEN_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const step = (text) => console.log(`ok  ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The stand-in is on this machine, which a person's connection may name only where that is switched on.
if (!live) process.env.MOLTEN_ALLOW_LOCAL_PROVIDERS = "1";
const provider = live ? null : await standIn(Number(process.env.MOLTEN_E2E_SERVICE_PORT ?? port + 4));
const key = live ? readFileSync(process.env.MOLTEN_OPENROUTER_ENV ?? join(homedir(), ".config/codemap/openrouter.env"), "utf8").match(/sk-or-[A-Za-z0-9_-]+/)?.[0] : "a-key-for-the-stand-in";
if (!key) throw new Error("there is no OpenRouter key in that file");
const up = await start(port, { harness: join(root, "runner/harness/index.mjs") });
const { stack, person } = up;

/** Connect a model by API under Settings, as a person does: OpenRouter itself, or the stand-in for it. */
async function connect(page, { title, model, decide }) {
  await open(page, "settings");
  const add = page.locator('[data-models="add"]');
  if (live) await add.getByLabel("Provider").selectOption("openrouter");
  else {
    // The stand-in is no provider the form knows by name.
    if (await add.getByLabel("Provider").count()) await add.getByLabel("Provider").selectOption("");
    await add.getByLabel("Wire API").selectOption("openai-completions");
    await add.getByLabel("Base address").fill(provider.url);
  }
  await add.getByLabel("What to call it").fill(title);
  await add.getByLabel("Model", { exact: true }).fill(model);
  await add.getByLabel("Key", { exact: true }).fill(key);
  if (decide) {
    await add.locator("details.more summary").click();
    await add.getByLabel("Questions from apps are answered by").selectOption(decide);
  }
  await add.getByRole("button", { name: "Connect" }).click();
  await page.locator("[data-connection]", { hasText: title }).and(page.locator('[data-checked="ok"]')).waitFor();
}

try {
  const ada = await person();
  await ada.goto(stack.ownerLink);
  await ada.getByLabel("Your name").fill("Ada");
  await ada.getByLabel("Your first forge").fill("Hayes house");
  await ada.getByRole("button", { name: "Set up" }).click();
  await ada.locator(".person", { hasText: "Ada" }).waitFor();
  const forge = new URL(ada.url()).hash.split("/")[2];
  const app = `triage_${forge}`;
  const home = `${stack.url.gateway}/apps/molten/ui/#/f/${forge}`;

  await open(ada, "manage", "apps");
  await ada.locator('[data-template="triage"]').getByRole("button", { name: "Install Triage" }).click();
  await ada.locator('[data-template="triage"][data-state="installed"]').waitFor();
  const triage = ada.frameLocator("main.stage iframe");
  const openTriage = async () => { await ada.goto(`${home}/${app}`); await triage.locator("#cut").waitFor(); };
  await openTriage();
  step("an admin installs Triage from the catalog");

  // ---- Without a provider nothing is asked, and the page says so
  await triage.getByRole("status").waitFor();
  await triage.getByLabel("A new message").fill("Newsletter: ten ways to stack a dishwasher.");
  await triage.getByRole("button", { name: "Add", exact: true }).click();
  const first = triage.locator("li[data-note]").first();
  await first.waitFor();
  await sleep(500);
  assert.equal(await first.getAttribute("data-judged"), "false", "nothing was asked about it");
  assert.equal(await first.getAttribute("data-place"), "unsure", "and what nothing was asked about is the person's call, never a no");
  step("without a provider a message is nobody's but the person's to sort, and the page says why");

  // ---- With one, each message is asked about and sorted by how sure the answer is
  await connect(ada, { title: "Decisions", model: live ? "google/gemma-4-26b-a4b-it" : "stand-in-chat", decide: live ? null : "openrouter" });
  await openTriage();
  await triage.getByRole("status").waitFor({ state: "hidden" });
  const note = (text) => triage.locator("li[data-note]", { hasText: text });
  const placed = (text, where) => note(text).and(triage.locator(`[data-place="${where}"]`)).waitFor({ timeout: 45_000 });
  await placed("Newsletter", "no");
  step("a message from before a model was connected is asked about once there is one");

  const addNote = async (text) => {
    await triage.getByLabel("A new message").fill(text);
    await triage.getByRole("button", { name: "Add", exact: true }).click();
    await note(text.slice(0, 30)).and(triage.locator('[data-judged="true"]')).waitFor({ timeout: 45_000 });
  };
  await addNote("FINAL NOTICE: your electricity bill of $84.20 was due last Friday. Pay by tomorrow to avoid a late fee.");
  await placed("FINAL NOTICE", "yes");
  assert.equal(await note("FINAL NOTICE").locator("[data-answer]").getAttribute("data-answer"), "yes");
  assert.ok(await note("FINAL NOTICE").locator(".meter").isVisible(), "how likely it is is drawn");
  assert.ok((await note("FINAL NOTICE").locator("[data-model]").getAttribute("data-model")).length > 0, "and which model said so is named");
  step("a message that surely needs somebody is sorted there, with how sure the model is and which model it was");

  if (!live) {
    // The stand-in holds this one a yes at 62 in a hundred: under the cut-off of 80, so it is the person's call.
    await addNote("Can you pick up Sam from practice? Maybe today, maybe Thursday.");
    await placed("pick up Sam", "unsure");
    const slider = triage.getByLabel("How sure the model has to be");
    await slider.fill("55");
    await placed("pick up Sam", "yes");
    step("the person moves their cut-off, and what was their call is sorted by the same answer");
    await ada.reload();
    await triage.locator("#cut").waitFor();
    await placed("pick up Sam", "yes");
    assert.equal(await slider.inputValue(), "55", "the cut-off is kept");
    await slider.fill("80");
    await placed("pick up Sam", "unsure");

    await note("pick up Sam").getByRole("button", { name: "Can wait" }).click();
    await placed("pick up Sam", "no");
    step("what the person says themselves counts before what the model said");

    await addNote("refuse-this: a message the provider will not judge.");
    await placed("refuse-this", "unsure");
    assert.equal(await note("refuse-this").locator("[data-answer]").count(), 0, "a question that was not answered has no answer, and is not a no");
    step("a question the provider refuses is the person's call");

    // Another model, named by the person: the call says which, and the provider is asked for that one. The page
    // reads the box as it stands when it asks, so nobody has to leave the field first.
    assert.equal(await note("refuse-this").locator("[data-model]").count(), 1, "a model that was asked and gave no answer is named");
    const model = triage.getByLabel("Model for these questions");
    const lastAsked = () => provider.calls.filter((c) => c.path === "/v1/decisions").at(-1).body.model;
    await triage.locator("#cut summary").click();
    await model.fill("no/such-model");
    await addNote("FINAL NOTICE: the library book is overdue.");
    await placed("library book", "unsure");
    assert.equal(lastAsked(), "no/such-model", "the model that was just typed is the one asked");
    assert.equal(await note("library book").locator("[data-answer]").count(), 0, "a call that failed is not an answer either");
    assert.equal(await note("library book").locator("[data-model]").count(), 0, "and no model is named as having answered it");
    await model.fill("");
    await note("library book").getByRole("button", { name: "Ask again" }).click();
    await placed("library book", "yes");
    step("a call that fails as a whole is said on the message, and asking again with a model that is there answers it");
    assert.equal(await note("library book").locator("[data-model]").getAttribute("data-model"), "liquid/d1.3", "the model is named as it is asked for, not by the dated name the provider gives");

    await model.fill("no/such-model");
    await note("library book").getByRole("button", { name: "Ask again" }).click();
    await note("library book").locator("[data-not-again]").waitFor();
    assert.equal(lastAsked(), "no/such-model");
    assert.equal(await note("library book").locator("[data-answer]").getAttribute("data-answer"), "yes", "the answer from before stands");
    await placed("library book", "yes");
    await model.fill("");
    step("asking again with a model that is not there keeps the answer that was there, and says that it did not work");

    await triage.getByLabel("A new message").fill("Newsletter: sent with the keyboard alone.");
    await triage.getByLabel("A new message").press("Control+Enter");
    await triage.locator("#latest").waitFor();
    await placed("keyboard alone", "no");
    step("Control and Enter in the box add the message, and the page says what became of it");

    // ---- A second person, who has no model of their own
    const link = await invite(ada, "participant");
    const bob = await person();
    await bob.goto(link);
    await bob.getByLabel("Your name").fill("Bob");
    await bob.getByRole("button", { name: "Join" }).click();
    await bob.locator(".person", { hasText: "Bob (you)" }).waitFor();
    await bob.goto(`${home}/${app}`);
    const theirs = bob.frameLocator("main.stage iframe");
    const bobNote = (text) => theirs.locator("li[data-note]", { hasText: text });
    await bobNote("pick up Sam").and(theirs.locator('[data-place="no"]')).waitFor();
    const said = await bobNote("pick up Sam").locator("[data-called-by]").textContent();
    assert.ok(said.includes("Ada") && !said.includes("You"), "what Ada said is shown to Bob as Ada's word, not his");
    step("what one person said themselves is shown to the others as that person's");

    await openTriage();
    await theirs.getByRole("status").waitFor();
    await theirs.getByLabel("A new message").fill("FINAL NOTICE: the parking permit runs out tomorrow.");
    await theirs.getByRole("button", { name: "Add", exact: true }).click();
    await bobNote("parking permit").and(theirs.locator('[data-place="yes"]')).waitFor({ timeout: 45_000 });
    await placed("parking permit", "yes");
    assert.ok((await note("parking permit").locator("[data-from]").textContent()).includes("Bob"), "and whose message it is is said");
    step("a message from somebody with no model is asked about by the page of somebody who has one");

    // Several removed in a row, the last far down the page, come back with one press: each as it was.
    await note("keyboard alone").getByRole("button", { name: /^Done with/ }).click();
    const finished = (list, text) => list.locator('li[data-note][data-status="Done"]', { hasText: text });
    await finished(triage, "keyboard alone").waitFor();
    await finished(theirs, "keyboard alone").waitFor();
    await note("library book").getByRole("button", { name: /^Remove/ }).click();
    await note("library book").waitFor({ state: "detached" });
    await triage.locator("body").evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await finished(triage, "keyboard alone").getByRole("button", { name: /^Remove/ }).click();
    await finished(theirs, "keyboard alone").waitFor({ state: "detached" });
    await bobNote("library book").waitFor({ state: "detached" });
    assert.ok(await inView(triage.locator("#undo-it")), "the way back is on the screen wherever the page is scrolled to");
    await triage.locator("#undo-it").click();
    for (const list of [triage, theirs]) {
      await list.locator('li[data-note][data-status="Open"]', { hasText: "library book" }).waitFor();
      await finished(list, "keyboard alone").waitFor();
    }
    step("messages removed one after another are put back together, for everyone, a done one as done");

    await note("parking permit").getByRole("button", { name: /^Remove/ }).click();
    await note("parking permit").waitFor({ state: "detached" });
    await bobNote("parking permit").waitFor({ state: "detached" });
    assert.ok(await triage.getByRole("button", { name: "Try some examples" }).isVisible(), "the examples are on offer while they are not on the list");
    step("a message can be removed, for everyone");
    await bob.close();

    // ---- A chat model answers without a probability, and the cut-off says that it has nothing to sort those by
    const answeredBy = async (who) => {
      await open(ada, "settings");
      const row = ada.locator("[data-connection]", { hasText: "Decisions" });
      await row.locator("details[data-decide] summary").click();
      await row.getByLabel(/^Questions from apps are answered by/).selectOption(who);
      await ada.locator(`[data-connection][data-checked="ok"]`, { hasText: "Decisions" }).waitFor();
      await openTriage();
    };
    await answeredBy("chat");
    assert.ok(await triage.locator("#cut-none").isHidden(), "nothing is said about probabilities while every answer has one");
    await addNote("A note that a chat model reads.");
    assert.equal(await note("chat model reads").locator(".meter").count(), 0, "an answer without a probability has no meter");
    await triage.locator("#cut-none").waitFor();
    await note("chat model reads").getByRole("button", { name: /^Remove/ }).click();
    await triage.locator("#cut-none").waitFor({ state: "hidden" });
    await answeredBy("openrouter");
    step("who answers can be changed on a connection that is there, and answers without a probability are said to be so");
  }

  // ---- The call itself, from the page, with each kind of provider
  const frame = await (await ada.locator("main.stage iframe").elementHandle()).contentFrame();
  const questions = { urgent: { type: "yes_no", ask: "Does the reader have to do something about this today?" }, kind: { type: "choice", ask: "What is it about?", options: { money: "A bill or a payment", people: "Plans with people" } }, effort: { type: "score", ask: "How much work is it?", levels: ["None", "A few minutes", "An hour or more"] } };
  const call = (more) => frame.evaluate((input) => molten.decide(input).then((said) => ({ said }), (error) => ({ error })), { state: "FINAL NOTICE: the phone bill is unpaid. Pay it today.", questions, ...more });
  const decided = (await call({})).said;
  assert.equal(decided.provider, "openrouter");
  assert.equal(decided.answers.urgent.answer, "yes");
  assert.ok(decided.answers.urgent.probability > 0.5 && decided.answers.urgent.probability <= 1, "a decision provider says how likely its answer is");
  assert.equal(decided.answers.kind.answer, "money");
  assert.ok([0, 1, 2].includes(decided.answers.effort.answer));
  const chatted = (await call({ provider: "chat" })).said;
  assert.equal(chatted.provider, "chat");
  assert.ok(["yes", "no"].includes(chatted.answers.urgent.answer), "a chat model gives one of the answers asked for");
  assert.equal("probability" in chatted.answers.urgent, false, "and no probability");
  const refused = (await call({ questions: {} })).error;
  assert.ok(refused?.why, "a call with nothing to ask is refused with why");
  step("a page's decide call is answered by a decision provider with probabilities, and by a chat model without");

  if (live) {
    await triage.getByRole("button", { name: "Try some examples" }).click();
    await triage.getByRole("button", { name: "Try some examples" }).waitFor({ state: "hidden" });
    await triage.locator('li[data-note][data-judged="false"]').first().waitFor({ state: "detached", timeout: 60_000 });
    const answers = await triage.locator("li[data-note] [data-answer]").count();
    assert.ok(answers >= 4, "real messages got real answers");
    const named = await note("FINAL NOTICE: your electricity").locator("[data-model]").getAttribute("data-model");
    assert.ok(!/-\d{8}$/.test(named), "the model is named as it is asked for, not by a dated name");
    step("OpenRouter's decision models answered each message");
  }

  // ---- Pictures: at a desk and on a phone, light and dark
  if (shots) {
    for (const [name, size, scheme] of [["desk-light", { width: 1180, height: 900 }, "light"], ["desk-dark", { width: 1180, height: 900 }, "dark"], ["phone-light", { width: 390, height: 844 }, "light"], ["phone-dark", { width: 390, height: 844 }, "dark"]]) {
      await ada.setViewportSize(size);
      await ada.emulateMedia({ colorScheme: scheme });
      await frame.evaluate(() => scrollTo(0, 0));
      await sleep(400);
      await ada.screenshot({ path: join(shots, `triage-${name}.png`) });
      await frame.evaluate(() => scrollTo(0, 520));
      await sleep(200);
      await ada.screenshot({ path: join(shots, `triage-${name}-lists.png`) });
    }
  }
  assert.deepEqual(ada.failures, [], "no page threw");
  console.log(`\nDecide works end to end${live ? ", against OpenRouter itself" : ""}.`);
} catch (error) {
  const dir = join(root, ".molten/e2e");
  mkdirSync(dir, { recursive: true });
  console.error(`Failed. What was on screen: ${await up.record(dir, error).catch(() => "nothing could be recorded")}`);
  throw error;
} finally {
  await up.stop();
  await provider?.stop();
}

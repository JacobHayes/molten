// Triage with two people in real browsers without a head, where a model is slow: a reload while a message is asked
// about asks no second time and still writes the answer down, two people who say different things about one
// message at the same moment are both shown whose word stands and whose it replaced, and the box for the model
// offers the ones the page knows of. What decide itself does is checked by `e2e/decide.mjs`.
//
//   node templates/triage/e2e.mjs
//
// QUICKSILVER_E2E_PORT is the first of the stack's four ports. The stand-in for the provider (`e2e/decide-standin.mjs`,
// behind a door that makes it slow) takes any ports that are free.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { standIn } from "../../e2e/decide-standin.mjs";
import { cases } from "../../e2e/cases.mjs";
import { connectModel, invite, open, root, start } from "../../e2e/lib.mjs";

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SLOW = 1500;

const provider = await standIn(0);
// The provider, a few seconds late for a message that says "slow-one". What it was asked is counted.
const decisions = [];
const door = createServer(async (request, response) => {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  if (request.url === "/v1/decisions") {
    decisions.push(raw);
    if (raw.includes("slow-one")) await sleep(SLOW);
  }
  const answer = await fetch(new URL(request.url, provider.url), { method: request.method, headers: { "Content-Type": "application/json" }, body: raw || undefined });
  response.writeHead(answer.status, { "Content-Type": answer.headers.get("content-type") ?? "application/json" });
  response.end(Buffer.from(await answer.arrayBuffer()));
});
await new Promise((done) => door.listen(0, "127.0.0.1", done));
const up = await start(port, { harness: join(root, "runner/harness/index.mjs"), reaches: ["127.0.0.1"] });
const { stack, person } = up;

const { base, part, run } = cases();

try {
  // What later cases have from earlier ones.
  let ada, at, triage, bob;

  const openTriage = async () => { await ada.goto(at); await triage.locator("#cut").waitFor(); };
  const note = (list, text) => list.locator("li[data-note]", { hasText: text });
  const judged = (list, text) => note(list, text).and(list.locator('[data-judged="true"]')).waitFor({ timeout: 45_000 });
  const addNote = async (text) => {
    await triage.getByLabel("A new message").fill(text);
    await triage.getByRole("button", { name: "Add", exact: true }).click();
  };
  base("a reload while a model is asked waits for that answer and asks no second time", async () => {
    ada = await person();
    await ada.goto(stack.ownerLink);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator(".person", { hasText: "Ada" }).waitFor();
    const forge = new URL(ada.url()).hash.split("/")[2];
    at = `${stack.url.gateway}/apps/quicksilver/ui/#/f/${forge}/triage`;
    await open(ada, "manage", "apps");
    await ada.locator('[data-template="triage"]').getByRole("button", { name: "Install Triage" }).click();
    await ada.locator('[data-template="triage"][data-state="installed"]').waitFor();
    const connected = await connectModel(ada, { title: "Decisions", model: "stand-in-chat", key: "a-key-for-the-stand-in", url: `http://127.0.0.1:${door.address().port}/v1`, decide: "openrouter" });
    assert.equal(await connected.getAttribute("data-checked"), "ok");

    triage = ada.frameLocator("main.stage iframe");
    const askedAbout = (text) => decisions.filter((d) => d.includes(text)).length;
    await openTriage();

    // ---- A reload while a slow model is asked
    await addNote("slow-one: FINAL NOTICE, the gas bill is due tomorrow.");
    await note(triage, "gas bill").locator(".asking").waitFor();
    await ada.reload();
    await triage.locator("#cut").waitFor();
    await note(triage, "gas bill").locator(".asking").waitFor();
    // And once more, before the first answer is there.
    await ada.reload();
    await triage.locator("#cut").waitFor();
    await judged(triage, "gas bill");
    assert.equal(await note(triage, "gas bill").getAttribute("data-place"), "yes", "the answer to the question that was under way is written down");
    // Long enough for a second question to have been asked and answered, had there been one.
    await sleep(SLOW + 1000);
    assert.equal(askedAbout("gas bill"), 1, "the model was asked once");
    await addNote("Newsletter: nothing slow about this one.");
    await judged(triage, "nothing slow");
    assert.equal(askedAbout("nothing slow"), 1);
  });

  // ---- Two people say different things at the same moment
  part("two people who say different things at once are both shown whose word stands and whose it replaced", async () => {
    bob = await person({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
    await bob.goto(await invite(ada, "participant"));
    await bob.getByLabel("Your name").fill("Bob");
    await bob.getByRole("button", { name: "Join" }).click();
    await bob.locator(".person", { hasText: "Bob (you)" }).waitFor();
    await bob.goto(at);
    const theirs = bob.frameLocator("main.stage iframe");
    await openTriage();
    await addNote("Can you pick up Sam from practice? Maybe today.");
    await judged(triage, "pick up Sam");
    await judged(theirs, "pick up Sam");
    // The two presses are at one moment: the second is not a tap, which would first scroll and may find the row
    // redrawn.
    await Promise.all([note(triage, "pick up Sam").getByRole("button", { name: "Needs me" }).dispatchEvent("click"), note(theirs, "pick up Sam").getByRole("button", { name: "Can wait" }).dispatchEvent("click")]);
    // Whoever of the two the node heard last is whose word stands, and both pages say the same of it.
    const called = note(triage, "pick up Sam").locator("[data-called-by]");
    const over = note(triage, "pick up Sam").locator("[data-over-by]");
    await over.waitFor();
    const [by, was] = [await called.getAttribute("data-called-by"), await over.getAttribute("data-over-by")];
    assert.notEqual(by, was, "one of them said it last, and the other before");
    await note(theirs, "pick up Sam").locator(`[data-called-by="${by}"]`).waitFor();
    await note(theirs, "pick up Sam").locator(`[data-over-by="${was}"]`).waitFor();
    const stands = await note(triage, "pick up Sam").getAttribute("data-place");
    assert.equal(await note(theirs, "pick up Sam").getAttribute("data-place"), stands, "the message is in the same list for both");
    // Once the one whose word was replaced says the same, there is nothing left to say of it.
    const adaIs = await triage.locator("body").evaluate(() => quicksilver.ready.then((me) => me.viewer.id));
    const list = was === adaIs ? triage : theirs;
    await list.locator("body").evaluate((body, [id, urgent]) => quicksilver.move("Note", id, "call", { urgent }), [await note(list, "pick up Sam").getAttribute("data-note"), stands]);
    await over.waitFor({ state: "detached" });
    await note(theirs, "pick up Sam").locator(`[data-called-by="${was}"]`).waitFor();
  });

  // ---- The models the box offers
  part("the box for the model offers the connection's own and the ones that have answered", async () => {
    const offered = await triage.locator("#models option").evaluateAll((options) => options.map((o) => o.value));
    const answered = await note(triage, "gas bill").locator("[data-model]").getAttribute("data-model");
    assert.ok(offered.includes("stand-in-chat") && offered.includes(answered), "the connection's own model and one that answered here are offered");
    assert.equal(await triage.getByLabel("Model for these questions").getAttribute("list"), "models");
  });

  await run();

  for (const page of [ada, bob].filter(Boolean)) assert.deepEqual(page.failures.map(String), []);
  console.log("\nTriage with two people holds.");
} finally {
  await up.stop();
  await provider.stop();
  await new Promise((done) => door.close(done));
}

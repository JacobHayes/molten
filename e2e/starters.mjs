// The starter apps (`apps/tasks`, `apps/notes`, `apps/polls`, and `apps/chores`, `apps/palette`, `apps/notify` beside them), from a fresh install, in real browsers without a
// head: an admin installs each from the catalog, and three people of the forge, an admin, a participant and a
// viewer, use them at the same time.
//
//   node e2e/starters.mjs
//
// QUICKSILVER_E2E_PORT says which four ports the stack has. With QUICKSILVER_STARTERS_SHOTS, a folder, it also leaves
// pictures of every screen there, in the light and in the dark, on a desktop and on a phone. Pictures of a failure
// land in .quicksilver/e2e.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BUILT_IN, compile, DEFAULT } from "../shell/js/theme.js";
import { cases } from "./cases.mjs";
import { invite, open, root, start } from "./lib.mjs";

const failures = join(root, ".quicksilver/e2e");
mkdirSync(failures, { recursive: true });
const { stack, stop, person, browser, record } = await start(Number(process.env.QUICKSILVER_E2E_PORT ?? 18050));

const stage = (page) => page.frameLocator("main.stage iframe");
const shots = process.env.QUICKSILVER_STARTERS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
/** A picture of what somebody has on their screen at this moment, when pictures are asked for. */
const snap = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `moment-${name}.png`) }); };
const PHONE = { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true };

async function joins(link, name, options) {
  const page = await person(options);
  await page.goto(link);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await page.locator(".person", { hasText: `${name} (you)` }).waitFor();
  return page;
}
async function until(what, look, ms = 10_000) {
  for (const end = Date.now() + ms; ;) {
    if (await look()) return;
    if (Date.now() > end) throw new Error(`this did not happen: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
/** The id of the first record of a type, as the app's page that is open reads it. */
const firstOf = (page, record) => stage(page).locator("body").evaluate((_, name) => quicksilver.list(name).then((rows) => rows[0].id), record);
/** A move made past the buttons of the app's page that somebody has open: the status it was refused with, or 0. */
const tried = (page, record, move, input, id) => stage(page).locator("body").evaluate(
  (_, said) => quicksilver.move(said.record, said.id ?? quicksilver.newId(), said.move, said.input).then(() => 0, (error) => error.status),
  { record, move, input, id });
/** Whether the node refuses that move to them for who they are. */
const refused = async (...move) => (await tried(...move)) === 403;
/** The colour a theme has for something, as a browser says a colour. */
const shade = (scheme, name) => {
  const hex = compile(BUILT_IN[DEFAULT])[scheme][name];
  return `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
};

const { base, part, then, run } = cases();

try {
  // What later cases have from earlier ones.
  let ada, forge, bo, cy, count;

  // ---- An admin, a participant and a viewer, and the three apps from the catalog
  const openApp = async (page, template) => {
    await open(page);
    await page.locator(`[data-app="${template}"]`).getByRole("link", { name: "Open" }).click();
    await stage(page).locator("h1").waitFor();
  };
  const widget = (page, template, name) => page.frameLocator(`[data-widget="${template}/${name}"] iframe`);
  base("an admin installs the starter apps from the catalog, and each has a tile and a widget on the home screen", async () => {
    ada = await person();
    await ada.goto(stack.ownerLink);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator(".person", { hasText: "Ada" }).waitFor();
    forge = new URL(ada.url()).hash.split("/")[2];

    await open(ada, "manage", "apps");
    for (const title of ["Tasks", "Notes", "Polls", "Chores", "Palette", "Notify"]) {
      await ada.getByRole("button", { name: `Install ${title}` }).click();
      await ada.locator(`[data-template="${title.toLowerCase()}"][data-state="installed"]`).waitFor();
    }
    await open(ada);
    for (const [template, name] of [["tasks", "mine"], ["notes", "recent"], ["polls", "open"]]) await ada.locator(`[data-widget="${template}/${name}"]`).waitFor();
  });

  const task = (page, title) => stage(page).locator(`[data-task="${title}"]`);
  const column = (page, status) => stage(page).locator(`[data-column="${status}"]`);
  const add = async (page, title) => {
    await stage(page).getByLabel("A new task").fill(title);
    await stage(page).getByRole("button", { name: "Add", exact: true }).click();
  };
  base("a task that an admin or a participant adds is on everyone's board at once", async () => {
    // Bo is on a phone.
    bo = await joins(await invite(ada, "participant"), "Bo", { ...PHONE, colorScheme: "dark" });
    cy = await joins(await invite(ada, "viewer"), "Cy", { colorScheme: "dark" });

    // ---- Tasks
    for (const page of [ada, bo, cy]) await openApp(page, "tasks");
    await add(ada, "Paint the fence");
    await add(bo, "Book the van");
    for (const page of [ada, bo, cy]) for (const title of ["Paint the fence", "Book the van"]) await column(page, "Todo").locator(`[data-task="${title}"]`).waitFor();
  });

  part("a participant on a phone takes a task and moves it with a tap: the phone follows it, and it moves on the admin's board", async () => {
    // A participant takes a task and moves it by tapping, on a phone, where one column shows at a time.
    assert.equal(await column(bo, "Doing").isVisible(), false, "a phone shows one column at a time");
    await task(bo, "Book the van").getByRole("button", { name: "Book the van" }).click();
    // Whoever added a task says what it is about, and everyone reads that on its card.
    await task(bo, "Book the van").getByLabel("What it is about").fill("The big one, for Saturday morning.");
    await task(bo, "Book the van").getByLabel("What it says").focus();
    for (const page of [ada, cy]) await task(page, "Book the van").getByText("The big one, for Saturday morning.").waitFor();
    assert.equal(await task(bo, "Book the van").getByRole("button", { name: "Take it" }).isVisible(), true, "the task stays open under the hands of whoever described it");
    await task(bo, "Book the van").getByRole("button", { name: "Take it" }).click();
    await task(ada, "Book the van").getByText("Bo", { exact: true }).waitFor();
    await task(bo, "Book the van").getByRole("group", { name: "Move to" }).getByRole("button", { name: "Doing" }).click();
    await column(ada, "Doing").locator('[data-task="Book the van"]').waitFor();
    // The phone's one column is now the one the task went to, so it is still in sight.
    await column(bo, "Doing").locator('[data-task="Book the van"]').waitFor();
    assert.equal(await column(bo, "Todo").isVisible(), false);
    await snap(bo, "tasks-phone-moved");
  });

  then("an admin drags a task from column to column and hands one to somebody, and a viewer watches it happen", async () => {
    // An admin drags between columns, and hands a task to somebody.
    await task(ada, "Paint the fence").dragTo(column(ada, "Doing"));
    await column(cy, "Doing").locator('[data-task="Paint the fence"]').waitFor();
    await task(ada, "Paint the fence").getByRole("button", { name: "Paint the fence" }).click();
    await task(ada, "Paint the fence").getByLabel("Whose it is").selectOption({ label: "Bo" });
    await task(cy, "Paint the fence").getByText("Bo", { exact: true }).waitFor();
    await task(ada, "Book the van").dragTo(column(ada, "Done"));
    await column(cy, "Done").locator('[data-task="Book the van"]').waitFor();
  });

  then("a task taken off the board is gone for everyone, and Undo puts it back in its column, still whose it was", async () => {
    // Taking a task off the board is for everyone at once, and can be undone: it comes back as it was.
    await task(ada, "Book the van").getByRole("button", { name: "Book the van" }).click();
    await task(ada, "Book the van").getByRole("button", { name: "Take off the board" }).click();
    await task(cy, "Book the van").waitFor({ state: "detached" });
    await snap(ada, "tasks-undo");
    await stage(ada).getByRole("button", { name: "Undo" }).click();
    await column(cy, "Done").locator('[data-task="Book the van"]').getByText("Bo", { exact: true }).waitFor();
    assert.equal(await stage(ada).getByRole("button", { name: "Undo" }).isVisible(), false);
    // An admin takes a task with one press too, and lets go of it.
    await task(ada, "Book the van").getByRole("button", { name: "Take it" }).click();
    await task(cy, "Book the van").getByText("Ada", { exact: true }).waitFor();
    await task(ada, "Book the van").getByLabel("Whose it is").selectOption({ label: "Bo" });
    await task(cy, "Book the van").getByText("Bo", { exact: true }).waitFor();
  });

  then("a task that is off the board is put back from the list of them, after a reload", async () => {
    // What was taken off stays findable for whoever may put it back, after the Undo is gone.
    // This one is taken off before the node has heard of it, over a slow line, and the two moves arrive in their order.
    const arrived = [];
    let through;
    const slow = new Promise((done) => { through = done; });
    await ada.route(/App\.(add|drop)$/, async (route) => {
      arrived.push(new URL(route.request().url()).pathname.split("App.")[1]);
      if (arrived.length === 1) await slow;
      await route.continue();
    });
    await add(ada, "Mow the lawn");
    await task(ada, "Mow the lawn").getByRole("button", { name: "Mow the lawn" }).click();
    await task(ada, "Mow the lawn").getByRole("button", { name: "Take off the board" }).click();
    await stage(ada).locator('#off [data-off="Mow the lawn"][data-pending]').waitFor({ state: "attached" });
    assert.deepEqual(arrived, ["add"], "a move on a record waits for the one before it");
    through();
    // Its line stops being faint once the node has it. A page that goes before that takes what it had not sent with it.
    await stage(ada).locator('#off [data-off="Mow the lawn"]:not([data-pending])').waitFor({ state: "attached" });
    await ada.unroute(/App\.(add|drop)$/);
    await task(cy, "Mow the lawn").waitFor({ state: "detached" });
    await ada.reload();
    await stage(ada).locator("#off > summary").click();
    assert.equal(await stage(cy).locator("#off").isVisible(), false, "a viewer is not offered what is off the board");
    await stage(ada).getByRole("button", { name: "Put Mow the lawn back" }).click();
    await column(cy, "Todo").locator('[data-task="Mow the lawn"]').waitFor();
    await task(ada, "Mow the lawn").dragTo(column(ada, "Done"));
    await column(cy, "Done").locator('[data-task="Mow the lawn"]').waitFor();
  });

  then("the home screen lists what is yours, and ticking it there finishes it on the board", async () => {
    // The widget of what is yours, on the home screen.
    await open(bo);
    const mine = widget(bo, "tasks", "mine");
    await mine.locator('[data-task="Paint the fence"]').waitFor();
    assert.equal(await mine.locator('[data-task="Book the van"]').count(), 0, "what is done is no longer on the list of what is yours to do");
    await mine.getByRole("button", { name: "Finish Paint the fence" }).click();
    await column(ada, "Done").locator('[data-task="Paint the fence"]').waitFor();
    await mine.locator('[data-task="Paint the fence"]').waitFor({ state: "detached" });
  });

  then("a viewer only watches the board, and a participant cannot hand tasks out: the node says so, not just the page", async () => {
    // A viewer watches and changes nothing.
    assert.equal(await stage(cy).getByLabel("A new task").isVisible(), false, "a viewer is offered no way to add a task");
    assert.equal(await task(cy, "Paint the fence").getByRole("button").count(), 0, "nor anything to press on one");
    assert.ok(await stage(cy).locator("#watching").isVisible(), "and is told that they are watching");
    await snap(cy, "tasks-viewer");
    assert.equal(await stage(ada).locator("#watching").isVisible(), false);
    assert.ok(await refused(cy, "Task", "add", { title: "Sneaked in" }), "and the node refuses a viewer who tries all the same");
    await openApp(bo, "tasks");
    await task(bo, "Paint the fence").waitFor({ state: "attached" });
    assert.ok(await refused(bo, "Task", "assign", { to: null }, await firstOf(bo, "Task")), "a participant hands a task to nobody but themselves");
  });

  // ---- Notes
  const noteRow = (page, title) => stage(page).locator(`[data-note="${title}"]`);
  const read = (page) => stage(page).locator("#body");
  then("a note is on a viewer's screen, drawn from its Markdown, while an admin is still writing it", async () => {
    for (const page of [ada, bo, cy]) await openApp(page, "notes");
    await stage(ada).getByRole("button", { name: "New note" }).click();
    await stage(ada).getByLabel("Title").waitFor();
    // A new note is nobody else's business until something is typed into it. One that is left empty never was.
    await stage(ada).getByRole("button", { name: "Done" }).click();
    await stage(ada).getByRole("button", { name: "New note" }).click();
    await ada.waitForTimeout(1200);
    assert.equal(await stage(cy).locator("[data-note]").count(), 0, "pressing New note writes nothing yet");
    await stage(ada).getByLabel("Title").fill("Trip plan");
    await stage(ada).getByLabel("Text, in Markdown").fill("We leave **Friday**.\n\n- [ ] pack\n- [x] book\n\n<img src=x onerror=\"document.title='broken'\">");
    // Cy has the list beside the note that is open, and is looking at it as it is written.
    await noteRow(cy, "Trip plan").waitFor();
    await read(cy).locator("strong", { hasText: "Friday" }).waitFor();
    assert.equal(await read(cy).locator("input[type=checkbox]").count(), 2, "Markdown is drawn: a list of things to tick is one");
    assert.equal(await read(cy).locator("img").count(), 0, "and what a note says is never read as HTML");
    assert.equal(await stage(cy).getByRole("button", { name: "Edit" }).isVisible(), false, "a viewer reads a note and is offered no way to change it");
  });

  then("a participant on a phone changes the note, everyone who has it open reads the change, and it says who made it", async () => {
    // Bo, on a phone, picks it from the list and changes it.
    await noteRow(bo, "Trip plan").getByRole("button").click();
    await stage(bo).getByRole("button", { name: "Edit" }).click();
    const long = `const where = "${"somewhere-far-away-".repeat(12)}";`;
    await stage(bo).getByLabel("Text, in Markdown").fill(`We leave *Saturday* now.\n\n- [ ] pack\n\n\`\`\`\n${long}\n\`\`\`\n\n| who | brings |\n|---|---|\n| Bo | the van |\n`);
    await read(cy).locator("em", { hasText: "Saturday" }).waitFor();
    await stage(cy).getByText("Last edited by Bo").waitFor();
    await read(cy).locator("td", { hasText: "the van" }).waitFor();
    // Ada is in the same note. She is told that somebody else is writing in it.
    await stage(ada).locator("#also", { hasText: "Bo" }).waitFor();
    await snap(ada, "notes-both-writing");
    await snap(bo, "notes-phone-writing");
    // Ada still has the note open to write in, and has typed nothing since: what Bo wrote is in her form.
    await until("what somebody else wrote comes into an open form that has nothing unsaved in it", async () => (await stage(ada).getByLabel("Text, in Markdown").inputValue()).includes("Saturday"));
    // A note with its title rubbed out keeps the title it had, and the text typed with it is not lost.
    await stage(bo).getByLabel("Title").fill("");
    await stage(bo).getByLabel("Text, in Markdown").pressSequentially("Bring a map. ");
    await stage(bo).getByRole("button", { name: "Done" }).click();
    await read(cy).getByText("Bring a map.").waitFor();
    assert.equal(await stage(cy).locator("#title").textContent(), "Trip plan");
    // Whoever may write ticks a thing off where the note is read.
    await read(bo).locator("input[type=checkbox]").check();
    await read(cy).locator("input[type=checkbox]:checked").waitFor();
    assert.ok(await read(cy).locator("input[type=checkbox]").isDisabled(), "a viewer ticks nothing");
    await stage(bo).getByRole("button", { name: "← Notes" }).click();
    await noteRow(bo, "Trip plan").waitFor();
    assert.ok(await refused(cy, "Note", "write", { title: "Sneaked in", body: "" }), "the node refuses a viewer who writes a note");
    await open(cy);
    await widget(cy, "notes", "recent").locator('[data-note="Trip plan"]').waitFor();
    // The row of a note at home opens that note, which is a place in the address: a reload keeps it and Back leaves it.
    await widget(cy, "notes", "recent").locator('[data-note="Trip plan"] button').click();
    await read(cy).locator("td", { hasText: "the van" }).waitFor();
    assert.match(new URL(cy.url()).hash, /\?at=/, "the note that is open is in the address");
    await cy.reload();
    await read(cy).locator("td", { hasText: "the van" }).waitFor();
    await cy.goBack();
    await widget(cy, "notes", "recent").locator('[data-note="Trip plan"]').waitFor();
    await cy.goForward();
    await read(cy).locator("td", { hasText: "the van" }).waitFor();
    await open(cy);
  });

  const text = (page) => stage(page).getByLabel("Text, in Markdown");
  then("two people type on different lines of one note at once and both lines stand on every screen; a list inside a list is drawn inside it", async () => {
    // Two people write in one note at once, each on a line of their own, and neither loses a letter.
    for (const page of [ada, bo, cy]) await openApp(page, "notes");
    /** Type at the end of the line of the open note that starts with `line`, a key at a time. */
    const typeOn = async (page, line, typed) => {
      await text(page).evaluate((box, start) => { const at = box.value.indexOf(start) + start.length; box.focus(); box.setSelectionRange(at, at); }, line);
      await text(page).pressSequentially(typed, { delay: 60 });
    };
    await stage(ada).getByRole("button", { name: "New note" }).click();
    await stage(ada).getByLabel("Title").fill("Two hands");
    await text(ada).fill("- fruit\n  - apple\n  - pear\n- veg\n\nfirst line\n\nlast line\n");
    await noteRow(bo, "Two hands").getByRole("button").click();
    await stage(bo).getByRole("button", { name: "Edit" }).click();
    await until("the other writer has the text to write in", async () => (await text(bo).inputValue()).includes("last line"));
    await noteRow(cy, "Two hands").getByRole("button").click();
    await Promise.all([typeOn(ada, "first line", " is Ada's"), typeOn(bo, "last line", " is Bo's")]);
    for (const page of [ada, bo]) {
      await until("both lines are in both forms", async () => { const has = await text(page).inputValue(); return has.includes("first line is Ada's") && has.includes("last line is Bo's"); });
    }
    await read(cy).getByText("first line is Ada's").waitFor();
    await read(cy).getByText("last line is Bo's").waitFor();
    await read(cy).locator("ul > li > ul > li", { hasText: "apple" }).waitFor();
    assert.equal(await read(cy).locator("ul > li > ul > li", { hasText: "veg" }).count(), 0, "what is not indented is not nested");
    await snap(cy, "notes-two-hands");
  });

  then("a note of more than two thousand letters is whole after its writer reloads, and for a reader", async () => {
    // What is typed is there after a reload, however long it is.
    await stage(bo).getByRole("button", { name: "Done" }).click();
    await stage(ada).getByRole("button", { name: "Done" }).click();
    await stage(ada).getByRole("button", { name: "New note" }).click();
    await stage(ada).getByLabel("Title").fill("Long one");
    const much = `${"A line that is here to make the note long. ".repeat(70)}\n\nThe very end of it.`;
    assert.ok(Buffer.byteLength(much) > 2048);
    // A reload the moment something is typed: the new note is there to go on with.
    await text(ada).fill("A first line.");
    await ada.reload();
    const has = async (page, wanted) => {
      const [typed, drawn] = await Promise.all([text(page).inputValue({ timeout: 500 }).catch(() => ""), read(page).textContent({ timeout: 500 }).catch(() => "")]);
      return typed.includes(wanted) || (drawn ?? "").includes(wanted);
    };
    await until("a new note is there after a reload", () => has(ada, "A first line."));
    if (!(await text(ada).isVisible())) await stage(ada).getByRole("button", { name: "Edit" }).click();
    // Much more at once, as from a paste, and a reload before it was saved: the tab kept all of it.
    await text(ada).fill(`${much} Pasted whole.`);
    await ada.reload();
    await until("a long paste that was not saved yet is there after a reload", () => has(ada, "The very end of it. Pasted whole."));
    if (!(await text(ada).isVisible())) await stage(ada).getByRole("button", { name: "Edit" }).click();
    await text(ada).fill(much);
    await noteRow(cy, "Long one").getByRole("button").click();
    await read(cy).getByText("The very end of it.").waitFor();
    // And once it is long, what is typed last is not lost to a reload either.
    await text(ada).press("Control+End");
    await text(ada).pressSequentially(" And a word after it.");
    await read(cy).getByText("And a word after it.").waitFor();
    await text(ada).pressSequentially(" Then one more.");
    // Nobody reloads within a keystroke of typing: the page has had the moment it takes to hand the words on.
    await ada.waitForTimeout(200);
    await ada.reload();
    await until("a long note is there in full after a reload", async () => (await has(ada, "A line that is here")) && (await has(ada, "The very end of it. And a word after it. Then one more.")));
    await read(cy).getByText("Then one more.").waitFor();
  });

  then("a deleted note leaves everyone's list, and comes back whole when an admin puts it back", async () => {
    // A deleted note is gone for everyone, and an admin puts it back from the list of them.
    if (await stage(ada).getByRole("button", { name: "Done" }).isVisible()) await stage(ada).getByRole("button", { name: "Done" }).click();
    await stage(ada).getByRole("button", { name: "Delete" }).click();
    await noteRow(cy, "Long one").waitFor({ state: "detached" });
    assert.equal(await stage(cy).locator("#off").isVisible(), false, "a viewer is not offered the deleted notes");
    await stage(ada).locator("#off > summary").click();
    await stage(ada).getByRole("button", { name: "Put Long one back" }).click();
    await noteRow(cy, "Long one").getByRole("button").click();
    await read(cy).getByText("The very end of it.").waitFor();
    await open(cy);
  });

  // ---- Polls
  const option = (page, what) => stage(page).locator(`[data-poll="Where do we eat?"] [data-option="${what}"]`);
  const counts = async (page, want) => {
    for (const [what, n] of Object.entries(want)) await count(page, what).filter({ hasText: new RegExp(`^${n}$`) }).waitFor();
  };
  then("people pick an answer each, a second pick moves the first, and the bars move on every screen", async () => {
    for (const page of [ada, bo, cy]) await openApp(page, "polls");
    const LONG = `https://example.com/${"a-long-way-round-".repeat(2)}`;
    await stage(bo).getByRole("button", { name: "Ask something" }).click();
    await stage(bo).getByLabel("The question").fill("Where do we eat?");
    await stage(bo).getByLabel("Answer 1").fill("Thai");
    await stage(bo).getByLabel("Answer 2").fill("thai");
    await stage(bo).getByRole("button", { name: "Ask", exact: true }).click();
    await stage(bo).getByRole("alert").waitFor();
    assert.equal(await stage(ada).locator("[data-poll]").count(), 0, "a poll with the same answer twice is not asked");
    await snap(bo, "polls-phone-same-answer");
    await stage(bo).getByLabel("Answer 2").fill("Pizza");
    await stage(bo).getByRole("button", { name: "Add an answer" }).click();
    await stage(bo).getByLabel("Answer 3").fill("At home");
    await stage(bo).getByRole("button", { name: "Add an answer" }).click();
    await stage(bo).getByLabel("Answer 4").fill(LONG);
    await stage(bo).getByRole("button", { name: "Ask", exact: true }).click();
    count = (page, what) => option(page, what).locator(".num");
    for (const page of [ada, bo, cy]) await option(page, "At home").waitFor();
    await option(ada, "Thai").click();
    await option(bo, "Pizza").click();
    for (const page of [ada, bo, cy]) await counts(page, { Thai: 1, Pizza: 1, "At home": 0 });
    // A second pick moves the first: nobody has two.
    await option(ada, "Pizza").click();
    for (const page of [ada, bo, cy]) await counts(page, { Thai: 0, Pizza: 2, "At home": 0 });
    assert.equal(await option(ada, "Pizza").getAttribute("aria-pressed"), "true", "your own pick is marked");
    assert.equal(await option(cy, "Pizza").getAttribute("aria-pressed"), "false");
    const bars = () => stage(cy).locator('[data-poll="Where do we eat?"] [data-option]').evaluateAll((all) => all.map((b) => parseFloat(getComputedStyle(b, "::before").width) / b.offsetWidth));
    await until("the bars are as long as the picks are many", async () => { const [thai, pizza] = await bars(); return pizza > 0.9 && thai < 0.1; });
  });

  then("the home screen takes a pick, whoever asked closes the poll, and it then stands as it was for everyone, with who picked what", async () => {
    assert.ok(await option(cy, "Thai").isDisabled(), "a viewer watches a poll and picks nothing");
    const pollId = await firstOf(cy, "Poll");
    assert.ok(await refused(cy, "Poll", "vote", { choice: 0 }, pollId), "and the node refuses a viewer's pick");
    assert.ok(await refused(cy, "Poll", "close", {}, pollId), "and a viewer closes nothing");
    // The home screen has the open poll, and takes a pick.
    await open(ada);
    const glance = widget(ada, "polls", "open");
    await glance.getByText("Where do we eat?").waitFor();
    await glance.locator('[data-option="At home"]').click();
    await counts(bo, { Pizza: 1, "At home": 1 });
    // Whoever asked closes it, as a participant.
    await stage(bo).locator('[data-poll="Where do we eat?"]').getByRole("button", { name: "Close" }).click();
    await stage(cy).locator('[data-poll="Where do we eat?"][data-status="Closed"]').waitFor();
    await glance.locator('[data-option="At home"]:disabled').waitFor();
    await openApp(ada, "polls");
    assert.notEqual(await tried(ada, "Poll", "vote", { choice: 0 }, pollId), 0, "a closed poll takes no more picks, from anyone");
    await counts(ada, { Thai: 0, Pizza: 1, "At home": 1 });
    // Who picked what is under each answer, by name, and "You" for whoever is looking.
    const who = (page, what) => option(page, what).locator(".who");
    await who(cy, "Pizza").filter({ hasText: "Bo" }).waitFor();
    await who(cy, "At home").filter({ hasText: "Ada" }).waitFor();
    assert.equal((await who(cy, "Thai").textContent()).trim(), "", "nobody is named under an answer nobody picked");
    assert.ok(!(await who(ada, "At home").textContent()).includes("Ada"), "your own pick is not under your name on your own screen");
  });

  then("a closed poll is opened again by whoever asked, takes a pick, and is closed again", async () => {
    // Whoever asked opens it again, it takes picks, and they close it once more.
    assert.equal(await stage(cy).locator('[data-poll="Where do we eat?"]').getByRole("button", { name: "Open again" }).isVisible(), false, "a viewer opens nothing again");
    await stage(bo).locator('[data-poll="Where do we eat?"]').getByRole("button", { name: "Open again" }).click();
    await stage(cy).locator('[data-poll="Where do we eat?"][data-status="Open"]').waitFor();
    await option(ada, "Thai").click();
    for (const page of [bo, cy]) await counts(page, { Thai: 1, Pizza: 1, "At home": 0 });
    await stage(bo).locator('[data-poll="Where do we eat?"]').getByRole("button", { name: "Close" }).click();
    await stage(cy).locator('[data-poll="Where do we eat?"][data-status="Closed"]').waitFor();
  });

  then("a poll that was asked for several picks takes as many as fit each person, and gives one back at a time", async () => {
    // A poll that takes several picks from each person, when whoever asks says so.
    await stage(bo).getByRole("button", { name: "Ask something" }).click();
    await stage(bo).getByLabel("The question").fill("Which days suit?");
    await stage(bo).getByLabel("Answer 1").fill("Friday");
    await stage(bo).getByLabel("Answer 2").fill("Saturday");
    await stage(bo).getByLabel("People may pick several").check();
    await stage(bo).getByRole("button", { name: "Ask", exact: true }).click();
    const day = (page, what) => stage(page).locator(`[data-poll="Which days suit?"] [data-option="${what}"]`);
    const days = async (page, want) => { for (const [what, n] of Object.entries(want)) await day(page, what).locator(".num").filter({ hasText: new RegExp(`^${n}$`) }).waitFor(); };
    await day(ada, "Friday").click();
    await day(ada, "Saturday").click();
    await day(bo, "Saturday").click();
    for (const page of [ada, bo, cy]) await days(page, { Friday: 1, Saturday: 2 });
    assert.deepEqual([await day(ada, "Friday").getAttribute("aria-pressed"), await day(ada, "Saturday").getAttribute("aria-pressed")], ["true", "true"], "both of one's picks are marked");
    await snap(bo, "polls-phone-several");
    // One pick is given back by itself, and the home screen's widget takes several as well.
    await day(ada, "Friday").click();
    for (const page of [bo, cy]) await days(page, { Friday: 0, Saturday: 2 });
    await open(ada);
    await widget(ada, "polls", "open").locator('[data-option="Friday"]').click();
    await days(cy, { Friday: 1, Saturday: 2 });
    await stage(bo).locator('[data-poll="Which days suit?"]').getByRole("button", { name: "Close" }).click();
    await stage(cy).locator('[data-poll="Which days suit?"][data-status="Closed"]').waitFor();
  });

  // ---- Chores, Palette and Notify, from the catalog like the rest
  then("a chore that is off the list is put back from the list of them, and Palette and Notify open from the catalog too", async () => {
    for (const page of [ada, cy]) await openApp(page, "chores");
    const chore = (page, title) => stage(page).locator(`[data-chore="${title}"]`);
    await stage(ada).getByLabel("A new chore").fill("Feed the cat");
    await stage(ada).getByRole("button", { name: "Add", exact: true }).click();
    await chore(cy, "Feed the cat").waitFor();
    // Somebody who takes part adds a chore too. What is on the list otherwise stays an editor's to decide.
    await openApp(bo, "chores");
    await stage(bo).getByLabel("A new chore").fill("Water the plants");
    await stage(bo).getByRole("button", { name: "Add", exact: true }).click();
    await chore(cy, "Water the plants").waitFor();
    assert.equal(await stage(bo).getByRole("button", { name: "Take Water the plants off the list" }).count(), 0, "taking a chore off the list is not a participant's");
    assert.equal(await stage(cy).getByLabel("A new chore").isVisible(), false, "and a viewer adds nothing");
    await stage(ada).getByRole("button", { name: "Take Feed the cat off the list" }).click();
    await chore(cy, "Feed the cat").waitFor({ state: "detached" });
    await ada.reload();
    await stage(ada).locator("#off > summary").click();
    assert.equal(await stage(cy).locator("#off").isVisible(), false, "a viewer is not offered what is off the list");
    await stage(ada).getByRole("button", { name: "Put Feed the cat back" }).click();
    await chore(cy, "Feed the cat").waitFor();
    for (const template of ["palette", "notify"]) await openApp(bo, template);
  });

  then("each app is drawn with the theme's colours in the light and in the dark, and fits a desktop and a phone", async () => {
    // Their ways into the shell's own screens land on the part of Manage they name.
    await openApp(ada, "palette");
    await stage(ada).getByLabel("What it is called").fill("Harbour");
    await stage(ada).getByLabel("Accent").fill("#0a7a5a");
    await stage(ada).getByRole("button", { name: "Keep it" }).click();
    await stage(ada).locator('[data-theme="Harbour"]').waitFor();
    // A theme can be kept as the form offers it, with a name and nothing else touched.
    await stage(ada).getByLabel("What it is called").fill("Plain");
    await stage(ada).getByRole("button", { name: "Keep it" }).click();
    await stage(ada).locator('[data-theme="Plain"]').waitFor();
    // A shell that puts a theme on when asked: the one who presses wears it, here and now.
    await stage(ada).getByRole("button", { name: "Put Harbour on me" }).click();
    for (let i = 0; i < 100 && !(await ada.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-accent").toLowerCase().includes("#0a7a5a"))); i++) await ada.waitForTimeout(50);
    assert.ok((await ada.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-accent").toLowerCase())).includes("#0a7a5a"), "the theme that was put on is what the shell wears");
    assert.equal(await stage(ada).getByRole("button", { name: "Put Harbour on the forge" }).count(), 1, "an admin is offered the forge's look too");
    // Their own pick is taken off again from the go-to list, so that what follows is the forge's look.
    await ada.locator("[data-launcher]").first().click();
    await ada.getByRole("combobox", { name: "Go to an app, a page or a record" }).fill("forge's theme");
    await ada.locator('[data-launcher-open] [data-theme-place=""][aria-selected="true"]').waitFor();
    await ada.keyboard.press("Enter");
    for (let i = 0; i < 100 && (await ada.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-accent").toLowerCase())).includes("#0a7a5a"); i++) await ada.waitForTimeout(50);

    // ---- The look: every page is drawn from the theme's names, in the light and in the dark
    const storage = await ada.context().storageState();
    const home = `${stack.url.gateway}/apps/quicksilver/ui/#/f/${forge}`;
    const SIZES = { desktop: { viewport: { width: 1180, height: 820 } }, phone: PHONE };
    for (const scheme of ["light", "dark"]) {
      for (const [size, options] of Object.entries(SIZES)) {
        const context = await browser.newContext({ storageState: storage, colorScheme: scheme, deviceScaleFactor: shots ? 2 : 1, ...options });
        const page = await context.newPage();
        page.setDefaultTimeout(15_000);
        const picture = async (name) => { if (shots) { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}-${size}-${scheme}.png`), fullPage: true }); } };
        await page.goto(home);
        await widget(page, "polls", "open").getByText("Which days suit?").waitFor();
        await widget(page, "tasks", "mine").locator("#count").filter({ hasText: /\d/ }).waitFor();
        await widget(page, "notes", "recent").locator('[data-note="Trip plan"]').waitFor();
        for (const [template, name] of [["tasks", "mine"], ["notes", "recent"], ["polls", "open"]]) {
          assert.ok(await widget(page, template, name).locator("html").evaluate((html) => html.scrollWidth <= html.clientWidth), `the ${template} widget fits its frame on a ${size}`);
        }
        await picture("home");
        for (const [template, drawn, name] of [["tasks", ".task", "color-surface"], ["notes", "#note", "color-surface"], ["polls", ".poll", "color-surface"]]) {
          await page.goto(`${home}/${template}`);
          const shown = stage(page).locator(drawn).first();
          if (template === "notes" && size === "phone") await stage(page).locator('[data-note="Trip plan"]').getByRole("button").click();
          if (template === "tasks" && size === "phone") await stage(page).getByRole("group", { name: "Column to show" }).getByRole("button", { name: /^Done/ }).click();
          await shown.waitFor();
          const want = `${shade(scheme, name)} ${shade(scheme, "color-text")}`;
          const look = () => shown.evaluate((node) => `${getComputedStyle(node).backgroundColor} ${getComputedStyle(node).color}`);
          for (let i = 0; i < 100 && (await look()) !== want; i++) await page.waitForTimeout(50);
          assert.equal(await look(), want, `${template} is drawn with the theme's own colours in the ${scheme}, on a ${size}`);
          assert.ok(await stage(page).locator("html").evaluate((html) => html.scrollWidth <= html.clientWidth), `${template} fits the width of a ${size}`);
          assert.ok(await shown.evaluate((node) => node.scrollWidth <= node.clientWidth), `nothing in ${template} spills out of its box on a ${size}`);
          await picture(template);
          if (template === "tasks") {
            await stage(page).locator(".face").first().click();
            await picture("tasks-open");
          }
        }
        await context.close();
      }
    }
  });

  await run();

  for (const page of [ada, bo, cy].filter(Boolean)) assert.deepEqual(page.failures.map(String), [], "no page threw anything");
  console.log("\nThe starter apps work.");
} catch (error) {
  console.error(`\nIt failed. What each page showed is in ${await record(failures, error).catch(() => "nothing: it could not be written")}`);
  throw error;
} finally {
  await stop();
}

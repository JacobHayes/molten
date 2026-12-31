// Finding a record in whichever app it is, in a real browser without a head: from the go-to list by the keys and on a
// phone, and by an agent through the MCP connector. Everybody finds what they may read, and nobody anything else.
//
//   node e2e/search.mjs
//
// QUICKSILVER_E2E_PORT is the first of four ports. Pictures go to QUICKSILVER_SHOTS if it is set. How long a search
// takes is for `search-speed.mjs` to say.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { atForge, atGateway } from "../system/address.mjs";
import { cases } from "./cases.mjs";
import { forgeIn, installs, inView, invite, open, outsideAgent, start } from "./lib.mjs";

const port = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const shots = process.env.QUICKSILVER_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shot = (page, name) => (shots ? page.screenshot({ path: join(shots, `search-${name}.png`) }) : null);

/** A diary, which each person reads their own pages of. */
const DIARY = `@temper.automaton(name: "diary", visibility: "private", roles: ["viewer", "participant", "editor", "admin"])
@temper.statement("permit role(participant) on Page moves [write]")
@temper.statement("permit role(admin) on Page moves [write]")
@temper.statement("permit person on Page read * when is_writer")
@temper.statement("permit person on Page read [status, title] when is_open")

pub enum PageStatus {
    Written,
}

@derive(temper.Entity)
pub struct Page {
    pub status: PageStatus,
    pub title: String,
    pub text: String,
    pub open: bool,
    pub writer: User,
}

@derive(temper.Transitions)
impl Page {
    @temper.predicate
    pub fn is_writer(self, ctx: temper.Context) -> bool {
        Some(self.writer) == ctx.acting_for()
    }

    @temper.predicate
    pub fn is_open(self) -> bool {
        self.open
    }

    @temper.action
    pub fn write(title: String, text: String, open: bool, ctx: temper.Context) -> Page {
        Page { status: PageStatus.Written, title: title, text: text, open: open, writer: ctx.user() }
    }
}
`;
const DIARY_PAGE = `<!doctype html><title>Diary</title><script src="/apps/quicksilver/ui/bridge.js"></script><ul id="all"></ul>
<script>const point = quicksilver.pointAt(); quicksilver.watch("Page", (rows) => { all.replaceChildren(...rows.map((r) => { const li = document.createElement("li"); li.dataset.id = r.id; li.textContent = r.fields.title; return li; })); point(); });</script>`;

const up = await start(port);
const { stack, person } = up;

/** What somebody's own browser is answered: a move, or a search by the token that it has for the whole forge. */
const asks = (page, call) => page.evaluate(async ({ token, method, path, body, key }) => {
  const given = await (await fetch("/auth/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(token) })).json();
  if (!given.token) return { status: 403, body: given };
  const answer = await fetch(path, { method, headers: { Authorization: `Bearer ${given.token}`, "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) }, body: body && JSON.stringify(body) });
  return { status: answer.status, body: await answer.json().catch(() => null) };
}, call);
async function make(page, forge, app, record, id, move, input) {
  const made = await asks(page, { token: { tenant: forge, app }, method: "POST", path: `${atGateway(forge, app)}/tdata/${record}('${id}')/App.${move}`, body: input, key: `${id}-${move}-made` });
  assert.equal(made.status, 200, `${app} ${move}: ${JSON.stringify(made.body)}`);
}
const search = (page, forge, query, token = { tenant: forge, read_only: true }) => asks(page, { token, method: "GET", path: `${atForge(forge)}/search?${new URLSearchParams(query)}` });

const box = (page) => page.getByRole("combobox", { name: "Go to an app, a page or a record" });
const list = (page) => page.locator("[data-launcher-open]");
const found = (page, app) => list(page).locator(app ? `[data-found^="${app}/"]` : "[data-found]");
const idsIn = (rows) => rows.evaluateAll((all) => all.map((li) => li.dataset.found.split("/")[2]));
/** Type into the list, and wait until the records for that are there. */
async function finds(page, typed) {
  if (!(await list(page).isVisible())) await page.keyboard.press("Control+k");
  await box(page).fill(typed);
  await list(page).locator('ul[aria-busy="false"]').waitFor();
}
const stage = (page) => page.frameLocator("main.stage iframe");
const until = async (what, is) => { for (const end = Date.now() + 15_000; !(await is());) { if (Date.now() > end) throw new Error(`waited for ${what}`); await new Promise((done) => setTimeout(done, 50)); } };
const hash = (page) => new URL(page.url()).hash;

const { base, part, then, run } = cases();

try {
  // What later cases have from earlier ones.
  let ada, forge, bob, other, all;

  base("what is typed finds the records of every app of the forge, some of each app and the rest on asking", async () => {
    ada = await person();
    await ada.goto(stack.ownerLink);
    await ada.getByLabel("Your name").fill("Ada");
    await ada.getByLabel("Your first forge").fill("Hayes house");
    await ada.getByRole("button", { name: "Set up" }).click();
    await ada.locator(".person", { hasText: "Ada" }).waitFor();
    forge = forgeIn(ada);
    await open(ada, "manage", "apps");
    const apps = ["chores", "files", "machines", "notes", "notify", "palette", "polls", "tasks", "triage"];
    await installs(ada, apps);
    await up.deploy({ forge, source: DIARY, main: DIARY_PAGE });
    await open(ada);
    await ada.locator('[data-app="diary"]').waitFor();

    bob = await person({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await bob.goto(await invite(ada, "participant"));
    await bob.getByLabel("Your name").fill("Bob");
    await bob.getByRole("button", { name: "Join" }).click();
    await bob.locator(".person", { hasText: "Bob" }).waitFor();
    await open(ada);

    // ---- A record with the same word in each app
    await make(ada, forge, "notes", "Note", "trip", "write", { title: "Boat trip", body: `${"First we pack. ".repeat(30)}The budget for the harbour is small.` });
    await make(ada, forge, "notes", "Note", "fees", "write", { title: "Harbour fees", body: "Forty a night." });
    for (let i = 0; i < 9; i++) await make(ada, forge, "chores", "Chore", `scrub${i}`, "add", { title: `Scrub the harbour steps ${i}` });
    await make(ada, forge, "tasks", "Task", "book", "add", { title: "Book the harbour berth" });
    await make(ada, forge, "tasks", "Task", "book", "start", {});
    await make(ada, forge, "polls", "Poll", "which", "ask", { question: "Which harbour?", options: ["North", "South"] });
    await make(ada, forge, "triage", "Note", "message", "add", { text: "The harbour master called." });
    await make(ada, forge, "notify", "Note", "sent", "send", { topic: "boat", text: "Harbour closes at nine" });
    await make(ada, forge, "palette", "Theme", "look", "add", { title: "Harbour", tokens: JSON.stringify({ "color-accent": "#0a7a5a" }) });
    await make(ada, forge, "machines", "Host", "pi", "attach", { title: "Harbour pi", key: "a-key" });
    await make(ada, forge, "files", "Folder", "maps", "add", { name: "Harbour maps", parent: "" });
    await make(ada, forge, "files", "File", "log", "write", { name: "Harbour log.txt", folder: "maps", kind: "text", text: "Calm all day." });
    await make(ada, forge, "diary", "Page", "mine", "write", { title: "What the harbour cost us", text: "Never tell Bob.", open: false });
    await make(ada, forge, "diary", "Page", "half", "write", { title: "A fine day", text: "The harbour was full.", open: true });
    await make(bob, forge, "diary", "Page", "bobs", "write", { title: "Harbour walk", text: "On my own.", open: false });
    await ada.goto(`${ada.url().split("#")[0]}#/new`);
    await ada.getByLabel("Its name").fill("Trip to Lisbon");
    await ada.getByRole("button", { name: "Make it" }).click();
    await ada.waitForFunction((was) => location.hash.startsWith("#/f/") && !location.hash.includes(was), forge);
    other = forgeIn(ada);
    await open(ada, "manage", "apps");
    await ada.locator('[data-template="notes"]').getByRole("button", { name: "Install Notes" }).click();
    await ada.locator('[data-template="notes"][data-state="installed"]').waitFor();
    await make(ada, other, "notes", "Note", "lisbon", "write", { title: "Lisbon harbour", body: "Far away." });

    // ---- By the keys
    await ada.goto(`${stack.url.gateway}/apps/quicksilver/ui/#/f/${forge}`);
    await ada.locator('[data-app="notes"]').first().waitFor();
    await finds(ada, "harbour");
    all = await idsIn(found(ada));
    for (const id of ["trip", "fees", "book", "which", "message", "sent", "look", "pi", "maps", "log", "mine", "half"]) assert.ok(all.includes(id), `${id} is found: ${all}`);
    assert.ok(!all.includes("bobs") && !all.includes("lisbon"), "but nothing of Bob's own, and nothing of another forge");
    assert.deepEqual(await idsIn(found(ada, "notes")), ["fees", "trip"], "one with the word in its title is before one that has it elsewhere");
    assert.match(await found(ada, "notes").nth(1).locator(".words").textContent(), /budget for the harbour is small/);
    assert.equal(await found(ada, "chores").count(), 5, "an app takes no more than a few places");
    await shot(ada, "desk");
    await list(ada).locator('[data-more="chores"]').click();
    await found(ada, "chores").nth(8).waitFor();
    assert.equal(await list(ada).locator('[data-more="chores"]').count(), 0);
  });

  /** Hold back what the apps that `held` says answer to a search, or fail it. Answers with what lets them go. */
  const holding = async (page, held, how = "continue") => {
    let release;
    const free = new Promise((done) => { release = done; });
    const asked = [];
    const slow = async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (held && !held(query.get("apps"))) return route.continue();
      asked.push(query);
      if (how === "continue") await free;
      await route[how]().catch(() => {});
    };
    await page.route(/\/search\?/, slow);
    return { asked, release: () => { release(); return page.unroute(/\/search\?/, slow); } };
  };
  part("the arrows and Enter open a record in its app", async () => {
    await finds(ada, "budg harb");
    assert.deepEqual(await idsIn(found(ada)), ["trip"], "each word is the start of one in the record");
    // Enter is for what is typed by then, also before its records are there.
    await box(ada).fill("");
    await box(ada).pressSequentially("boat trip");
    await ada.keyboard.press("Enter");
    await ada.waitForURL((url) => url.hash === `#/f/${forge}/notes?at=trip`);
    await stage(ada).getByText("The budget for the harbour is small.").first().waitFor();
    // From an app's own page the same keys open the list, with that app's records first. The other apps answer after it here:
    // one that takes longer than the list waits for goes below what is there already.
    const others = await holding(ada, (app) => app !== "notes");
    await stage(ada).locator("body").press("Control+k");
    await list(ada).waitFor();
    await box(ada).fill("harbour");
    await found(ada, "notes").first().waitFor();
    await others.release();
    await list(ada).locator('ul[aria-busy="false"]').waitFor();
    assert.equal((await found(ada).first().getAttribute("data-found")).split("/")[0], "notes");
    // The theme of that name is a place to go to, and places are before records.
    await ada.keyboard.press("ArrowDown");
    await ada.keyboard.press("ArrowDown");
    assert.equal(await list(ada).locator('[aria-selected="true"]').getAttribute("data-found"), "notes/Note/trip");
    await ada.keyboard.press("Escape");
    await list(ada).waitFor({ state: "detached" });
  });

  // ---- What the shell knows by itself is there at once, and each app's records come when that app has answered
  then("places, things to do and types of record are there at once, and a slow app moves nothing when it answers", async () => {
    const lines = () => list(ada).locator("[role=option]").evaluateAll((all) => all.map((li) => li.dataset.found ?? li.dataset.type ?? li.dataset.place ?? li.dataset.does ?? li.dataset.themePlace));
    const none = await holding(ada, null);
    await ada.keyboard.press("Control+k");
    await box(ada).fill("chore");
    assert.deepEqual((await lines()).slice(0, 1), [`#/f/${forge}/chores`], "the app is there before any record is");
    assert.ok((await lines()).includes("chores/Chore"), "and so is what it keeps");
    await box(ada).fill("feedb");
    assert.ok((await lines()).includes("feedback"), "and what there is to do");
    await none.release();
    await box(ada).fill("task");
    await list(ada).locator('[data-type="tasks/Task"]').click();
    await ada.waitForURL((url) => url.hash === `#/f/${forge}/tasks`);
    await stage(ada).getByText("Book the harbour berth").first().waitFor();
    await ada.goto(`${stack.url.gateway}/apps/quicksilver/ui/#/f/${forge}`);
    await ada.locator('[data-app="notes"]').first().waitFor();

    // Something to do, from the same list.
    const does = async (typed, what) => { await ada.keyboard.press("Control+k"); await box(ada).fill(typed); await list(ada).locator(`[data-does="${what}"]`).click(); };
    await does("dark", "mode-dark");
    await until("the screen being dark", () => ada.evaluate(() => document.documentElement.style.colorScheme === "dark"));
    await does("device", "mode-system");
    await does("another device", "device");
    await ada.locator(".menu .qr").waitFor();
    await ada.keyboard.press("Escape");

    const slow = await holding(ada, (app) => ["tasks", "polls"].includes(app));
    await ada.keyboard.press("Control+k");
    await box(ada).fill("harbour");
    await found(ada, "notes").first().waitFor();
    await found(ada, "files").first().waitFor();
    assert.equal(await found(ada, "tasks").count(), 0);
    await ada.keyboard.press("ArrowDown");
    await ada.keyboard.press("ArrowDown");
    await ada.keyboard.press("ArrowDown");
    const chosen = await list(ada).locator('[aria-selected="true"]').getAttribute("data-found");
    await until("all the quick apps' records being there", async () => (await found(ada).count()) === all.length - 2);
    const early = await lines();
    const where = await list(ada).locator('[aria-selected="true"]').boundingBox();
    await shot(ada, "coming");
    await slow.release();
    await list(ada).locator('ul[aria-busy="false"]').waitFor();
    const late = await lines();
    assert.deepEqual(late.slice(0, early.length), early, "what was there stays where it was");
    assert.deepEqual(late.slice(early.length).map((line) => line.split("/")[0]).sort(), ["polls", "tasks"], "and what comes later goes below it");
    assert.equal(await list(ada).locator('[aria-selected="true"]').getAttribute("data-found"), chosen);
    assert.deepEqual(await list(ada).locator('[aria-selected="true"]').boundingBox(), where);
  });

  part("words typed since are the ones looked for, and an app that fails is said to", async () => {
    // Other words while an app is still looking: nobody waits for the first ones, and their records are not shown.
    const stuck = await holding(ada, (app) => app === "tasks");
    const dropped = ada.waitForEvent("requestfailed", (request) => request.url().includes("q=berth"));
    await box(ada).fill("berth");
    await until("the slow app being asked", async () => stuck.asked.length > 0);
    await box(ada).fill("budget");
    await dropped;
    await found(ada, "notes").first().waitFor();
    await stuck.release();
    await list(ada).locator('ul[aria-busy="false"]').waitFor();
    assert.deepEqual(await idsIn(found(ada)), ["trip"]);
    const broken = await holding(ada, (app) => app === "tasks", "abort");
    await finds(ada, "harbour");
    assert.equal(await found(ada, "tasks").count(), 0);
    assert.ok((await found(ada, "notes").count()) > 0, "an app that cannot be searched takes nothing from the others");
    assert.match(await list(ada).textContent(), /Tasks/, "and is named");
    await broken.release();
    await ada.keyboard.press("Escape");
  });

  // ---- Where a record opens, in each app that shows its own in a list
  part("each app of the catalog brings the record that it is sent to into view", async () => {
    for (const [app, record, id] of [["chores", "Chore", "scrub8"], ["tasks", "Task", "book"], ["polls", "Poll", "which"], ["triage", "Note", "message"], ["notify", "Note", "sent"], ["palette", "Theme", "look"], ["machines", "Host", "pi"], ["diary", "Page", "mine"]]) {
      await finds(ada, app === "chores" ? "steps 8" : "harbour");
      await list(ada).locator(`[data-found="${app}/${record}/${id}"]`).click();
      await stage(ada).locator(`[data-id="${id}"][data-pointed], [data-note="${id}"][data-pointed]`).waitFor();
      const row = stage(ada).locator("[data-pointed]");
      assert.equal(await row.count(), 1, app);
      assert.match(await row.textContent(), /harbour/i, app);
      assert.ok(await inView(row), `the record is in view in ${app}`);
      assert.equal(hash(ada), `#/f/${forge}/${app}?at=${id}`);
    }
    // A file is one of two kinds of record there, and opens as when it is pressed in its folder.
    await finds(ada, "harbour log");
    await ada.keyboard.press("Enter");
    await stage(ada).getByText("Calm all day.").waitFor();
    await finds(ada, "harbour maps");
    await ada.keyboard.press("Enter");
    await stage(ada).getByText("Harbour log.txt").filter({ visible: true }).first().waitFor();
  });

  // ---- What somebody may not read is not there for them, whatever they ask
  part("nobody finds a record, or a word of one, that they may not read, and nothing of another forge", async () => {
    const ids = (answer) => answer.body.hits.map((hit) => hit.id).sort();
    const bobs = await search(bob, forge, { q: "harbour", apps: "diary" });
    assert.deepEqual(ids(bobs), ["bobs"], "a page that is not his is not found, nor one by a field of it that is not");
    assert.deepEqual(ids(await search(bob, forge, { q: "fine", apps: "diary" })), ["half"], "one that he may read the title of is");
    assert.ok(!JSON.stringify((await search(bob, forge, { q: "fine", apps: "diary" })).body).includes("full"));
    assert.deepEqual((await search(bob, forge, { q: "never tell" })).body.hits, []);
    assert.equal((await search(bob, other, { q: "harbour" })).status, 403, "he gets no token for a forge that he is not in");
    assert.equal((await search(bob, other, { q: "harbour" }, { tenant: forge, read_only: true })).status, 403, "and the one he has is for no other");
    const wrote = await asks(ada, { token: { tenant: forge, read_only: true }, method: "POST", path: `${atGateway(forge, "notes")}/tdata/Note('evil')/App.write`, body: { title: "x", body: "" }, key: "a-move-by-search" });
    assert.equal(wrote.status, 403, "and it changes nothing");
  });

  // ---- On a phone, where there are no such keys
  part("on a phone the button on the bar finds them too", async () => {
    await bob.locator("[data-launcher]").first().tap();
    await box(bob).fill("harbour");
    await found(bob, "tasks").first().waitFor();
    await list(bob).locator('ul[aria-busy="false"]').waitFor();
    assert.ok(await list(bob).evaluate((el) => el.scrollWidth <= innerWidth), "it fits");
    await shot(bob, "phone");
    await found(bob, "tasks").first().tap();
    const task = stage(bob).locator('[data-task="Book the harbour berth"][data-pointed]');
    await task.waitFor();
    assert.ok(await inView(task), "the task is in view, in the column that a phone shows one of at a time");
    await shot(bob, "phone-task");
  });

  // ---- By an agent
  part("an agent finds a record with one call, and reads it with the next", async () => {
    const agent = await outsideAgent(ada, "Ada's desktop");
    const told = await agent("search", { ask: "harbour budget" });
    assert.ok(told.ok, told.text);
    const [{ app, thing, id }] = JSON.parse(told.text).records;
    assert.deepEqual([app, thing, id], ["notes", "Note", "trip"]);
    assert.match((await agent("inspect_app", { app, thing, id })).text, /Boat trip/);
    assert.deepEqual(JSON.parse((await agent("search", { ask: "lisbon" })).text).records, [], "an agent finds nothing of another forge");
  });

  await run();

  for (const page of [ada, bob].filter(Boolean)) assert.deepEqual(page.failures, []);
  console.log("search: all of it works");
} catch (error) {
  if (shots) console.error(`what the pages showed is in ${await up.record(shots, error)}`);
  throw error;
} finally {
  await up.stop();
}

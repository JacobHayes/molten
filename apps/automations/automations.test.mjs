// What an automation does by itself and who may make it do what, on a real node with the forge's people as the
// app's people, real timers and the tender.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { raise, until } from "./dev.mjs";
import { runId, threadOf } from "./tender.mjs";

let up, ada, bob, cy;
const APP = "automations";
const MINUTE = 60_000;

before(async () => {
  up = await raise({ port: Number(process.env.MOLTEN_TEST_PORT ?? 18034), harness: "none" });
  await up.join("p-bob", "Bob", "editor");
  await up.join("p-cy", "Cy", "participant");
  [ada, bob, cy] = ["p-ada", "p-bob", "p-cy"].map((who) => () => up.person(who));
});
after(() => up?.stop());

const move = (who, id, name, input = {}) => up.move(who(), "Automation", id, name, input, APP);
const read = async (who, id) => (await up.read(who(), "Automation", id, APP)).fields;
/** What a page sends to make one: a move in Chores unless it says otherwise, due at `first`, then every `cycle`. */
const plan = (first, over = {}) => ({
  title: "Bins", does: "make_move", text: "", app: "chores", record: "Chore", thing: "", move_name: "add", input: JSON.stringify({ title: "Take the bins out" }),
  apps: ["chores"], plan: "{}", zone: "UTC", first, cycle: [], wall: false, s1_at: first, s1_by: 0, s2_at: first, s2_by: 0, ...over,
});
const chores = async () => (await up.ask(ada(), "GET", "tdata/Chore?$top=500", undefined, "chores")).rows.map((row) => row.fields.title);
const ended = (id, count = 1) => until(`${id} running ${count} time(s)`, async () => { const f = await read(ada, id); return f.history.length >= count && f.state === "Idle" && f; });

test("what is due is done once, as its owner, and the record says how it went", async () => {
  assert.equal((await move(bob, "bins", "create", plan(Date.now() + 500))).http, 200);
  const f = await ended("bins");
  assert.equal(f.history[0].outcome, "ok", JSON.stringify(f.history));
  assert.equal(f.status, "Ended", "something that happens once is over afterwards");
  assert.deepEqual(await chores(), ["Take the bins out"]);
});

// A chore that the first test's automation made, and a move on it that somebody who only takes part may not make.
const BINS = "auto-bins-1";
const notCys = (over = {}) => ({ move_name: "drop", thing: BINS, input: "{}", ...over });

test("an owner who may not do the thing has it fail, with the reason on the record", async () => {
  assert.equal((await move(cy, "cy-bins", "create", plan(Date.now() + 500, notCys()))).http, 200);
  const f = await ended("cy-bins");
  assert.equal(f.history[0].outcome, "failed");
  assert.ok(f.history[0].said.length > 0);
  assert.equal((await up.read(ada(), "Chore", BINS, "chores")).fields.status, "Open", "and the chore is as it was");
});

test("the move is made with a token for that one move, so it does what it names and nothing else", async () => {
  assert.equal((await move(bob, "drops", "create", plan(Date.now() + 300, { move_name: "finish", thing: BINS, input: "{}" }))).http, 200);
  assert.equal((await ended("drops")).history[0].outcome, "ok");
  assert.equal((await up.read(ada(), "Chore", BINS, "chores")).fields.status, "Done");
  assert.equal((await move(bob, "undo", "create", plan(Date.now() + 300, { move_name: "reopen", thing: BINS, input: "{}" }))).http, 200);
  assert.equal((await ended("undo")).history[0].outcome, "ok");
});

test("said plainly, as an agent says it, its times are worked out for it", async () => {
  const says = (over = {}) => ({ title: "Plain", text: "", apps: [], every: "day", at: "09:00", zone: "America/New_York", app: "chores", record: "Chore", move_name: "add", input: JSON.stringify({ title: "Plainly" }), ...over });
  assert.equal((await move(bob, "plain", "schedule", says())).http, 200);
  const f = await until("its times being worked out", async () => { const now = await read(ada, "plain"); return !now.unplanned && now; });
  assert.deepEqual([f.status, f.does, f.apps, f.zone, f.wall], ["Active", "make_move", ["chores"], "America/New_York", true]);
  const there = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(f.next));
  assert.equal(there, "09:00", "the next run is at nine on the wall there");
  assert.ok(f.next > Date.now() && f.next <= Date.now() + 24 * 60 * MINUTE);
  assert.ok(f.s1_at > Date.now(), "with that zone's next clock change");
  assert.equal(JSON.parse(f.plan).kind, "daily", "and the page reads it as one it made itself");

  // Some days of a week, at an offset from UTC in place of a zone.
  assert.equal((await move(bob, "plain", "reschedule", says({ every: "week", days: ["mon", "thu"], zone: undefined, offset: 120 }))).http, 200);
  const week = await until("its new times", async () => { const now = await read(ada, "plain"); return !now.unplanned && now; });
  const wall = new Date(week.next + 120 * MINUTE);
  assert.deepEqual([wall.getUTCHours(), wall.getUTCMinutes(), [1, 4].includes(wall.getUTCDay())], [9, 0, true]);
  assert.equal(week.cycle.reduce((sum, gap) => sum + gap, 0), 7 * 24 * 60 * MINUTE, "its gaps go round a week");

  // Once, a moment from now: it runs.
  const soon = new Date(Date.now() + 2 * MINUTE);
  assert.equal((await move(bob, "plain", "reschedule", says({ every: "once", at: `${soon.toISOString().slice(0, 16)}`, zone: "UTC" }))).http, 200);
  const once = await until("its one time", async () => { const now = await read(ada, "plain"); return !now.unplanned && now; });
  assert.equal(once.next, Math.floor(soon.getTime() / MINUTE) * MINUTE);
  assert.equal(once.cycle.length, 0);

  // Every so many minutes or hours: from now on, or starting at a time.
  assert.equal((await move(bob, "plain", "reschedule", says({ every: "minutes", at: "", n: 90, zone: "UTC" }))).http, 200);
  const often = await until("its beat", async () => { const now = await read(ada, "plain"); return !now.unplanned && now; });
  assert.deepEqual([often.cycle, often.wall, JSON.parse(often.plan).kind], [[90 * MINUTE], false, "every"]);
  assert.ok(Math.abs(often.next - (Date.now() + 90 * MINUTE)) < MINUTE, "the first is one gap from now");
  assert.equal((await move(bob, "plain", "reschedule", says({ every: "hours", at: "09:00", n: 2, zone: "UTC" }))).http, 200);
  const beat = await until("its beat from nine", async () => { const now = await read(ada, "plain"); return !now.unplanned && now.cycle[0] === 120 * MINUTE && now; });
  assert.deepEqual([new Date(beat.next).getUTCHours() % 2, new Date(beat.next).getUTCMinutes()], [1, 0], "on the odd hours, as nine is");
  assert.ok(beat.next > Date.now() && beat.next <= Date.now() + 24 * 60 * MINUTE, "starting at the next nine, or on from the one that passed");
  await Promise.all([{ every: "hours" }, { every: "minutes", n: 0 }, { every: "day", n: 2 }].map(async (odd, i) => assert.notEqual((await move(bob, `bad-n${i}`, "schedule", says({ at: "", ...odd }))).http, 200, JSON.stringify(odd))));

  // What is no time stops it, and says what is wrong.
  assert.equal((await move(bob, "odd", "schedule", says({ at: "teatime" }))).http, 200);
  const odd = await until("it saying that this is no time", async () => { const now = await read(ada, "odd"); return now.status === "Blocked" && now; });
  assert.ok(odd.why.length > 0);
  assert.notEqual((await move(bob, "bad", "schedule", says({ every: "fortnight" }))).http, 200);
  for (const id of ["plain", "odd"]) assert.equal((await move(bob, id, "remove")).http, 200);
});

test("one that was said plainly runs when its time comes", async () => {
  // The next whole minute, in UTC: at most a minute away.
  const at = new Date(Math.floor(Date.now() / MINUTE) * MINUTE + MINUTE + (new Date().getUTCSeconds() > 50 ? MINUTE : 0));
  const hhmm = at.toISOString().slice(11, 16);
  assert.equal((await move(bob, "soon", "schedule", { title: "Soon", text: "", apps: [], every: "once", at: hhmm, offset: 0, app: "chores", record: "Chore", move_name: "add", input: JSON.stringify({ title: "Said plainly" }) })).http, 200);
  const f = await until("it running at its time", async () => { const now = await read(ada, "soon"); return now.history.length >= 1 && now.state === "Idle" && now; }, 130_000);
  assert.equal(f.history[0].outcome, "ok", JSON.stringify(f.history));
  assert.ok(f.history[0].at >= at.getTime(), "and not before it");
  assert.ok((await chores()).includes("Said plainly"));
});

test("what came due many times while nothing ran is done once, and the next is ahead", async () => {
  const first = Date.now() - 10 * MINUTE;
  assert.equal((await move(bob, "late", "create", plan(first, { cycle: [MINUTE], input: JSON.stringify({ title: "Caught up" }) }))).http, 200);
  const f = await ended("late");
  await new Promise((r) => setTimeout(r, 1500));
  const now = await read(ada, "late");
  assert.equal(now.history.length, 1, JSON.stringify(now.history));
  assert.equal((await chores()).filter((title) => title === "Caught up").length, 1);
  assert.ok(now.next > Date.now() && now.next <= Date.now() + MINUTE, `next is ${now.next - Date.now()} ms away`);
  assert.equal((now.next - first) % MINUTE, 0, "and it is still on its own beat");
  assert.equal(f.status, "Active");
});

test("the clock on the wall is kept when the zone's clocks change", async () => {
  // Every day, with the clocks going an hour forward between the first run and the second.
  const first = Date.now() + 500;
  const day = 24 * 60 * MINUTE;
  assert.equal((await move(bob, "daily", "create", plan(first, { cycle: [day], wall: true, s1_at: first + day / 2, s1_by: 60 * MINUTE, input: JSON.stringify({ title: "Daily" }) }))).http, 200);
  const f = await ended("daily");
  assert.equal(f.next, first + day - 60 * MINUTE);
});

test("a time that the clock change skips over is moved once, not again the day after", async () => {
  // Every day, two days behind, so that the clock counts twice at once. The first count lands the next run before
  // the change, as 2:30 does on the night the clocks go forward. The count after it is one whole day on.
  const day = 24 * 60 * MINUTE;
  const first = Date.now() - 2 * day + 800;
  const turn = first + 2 * day - 30 * MINUTE;
  assert.equal((await move(bob, "gap", "create", plan(first, { cycle: [day], wall: true, s1_at: turn, s1_by: 60 * MINUTE, input: JSON.stringify({ title: "Nightly" }) }))).http, 200);
  // That night the time on the wall is not there (2:30, where 2:00 becomes 3:00): it runs at the next that is,
  // 3:30, which is the same instant as the day before, and not an hour early.
  const f = await until("its clock counting up to the change", async () => { const now = await read(ada, "gap"); return now.next > Date.now() - 400 && now; });
  assert.equal(f.next, first + 2 * day);
  const on = await until("its clock counting past the change", async () => { const now = await read(ada, "gap"); return now.next > first + 2 * day && now; });
  assert.equal(on.next, first + 3 * day - 60 * MINUTE, "and at its own time on the wall from the day after");
  assert.equal((await move(bob, "gap", "remove")).http, 200);
});

test("the tender keeps the clock changes of an automation's zone current for an owner who does not look", async () => {
  const first = Date.now() + 60 * MINUTE;
  const stale = Date.now() - 60 * MINUTE;
  assert.equal((await move(bob, "zoned", "create", plan(first, { cycle: [24 * 60 * MINUTE], wall: true, zone: "America/New_York", s1_at: stale, s1_by: 60 * MINUTE, s2_at: stale, s2_by: 0 }))).http, 200);
  const f = await until("the next clock changes being written", async () => { const now = await read(ada, "zoned"); return now.s1_at > Date.now() && now; });
  assert.ok(f.s2_at > f.s1_at, "the one after it too");
  assert.equal(Math.abs(f.s1_by), 60 * MINUTE, "New York's clocks move by an hour");
  assert.equal(f.s1_by, -f.s2_by, "forward once and back once");
  assert.equal(f.next, first, "and when it is next due is as it was");
  assert.equal((await move(bob, "zoned", "remove")).http, 200);
});

test("changing one that is paused or over does not start it", async () => {
  assert.equal((await move(bob, "held", "create", plan(Date.now() + 60 * MINUTE, { cycle: [MINUTE] }))).http, 200);
  assert.equal((await move(bob, "held", "pause")).http, 200);
  assert.equal((await read(bob, "held")).why, "", "its owner needs no word on why");
  assert.equal((await move(bob, "held", "edit", plan(Date.now() + 500, { title: "Bins, renamed", cycle: [MINUTE], input: JSON.stringify({ title: "Held back" }) }))).http, 200);
  await new Promise((r) => setTimeout(r, 2500));
  const held = await read(bob, "held");
  assert.deepEqual([held.status, held.title, held.history.length], ["Paused", "Bins, renamed", 0]);
  assert.ok(!(await chores()).includes("Held back"));
  assert.equal((await move(bob, "held", "remove")).http, 200);

  // Something that happened once: renamed, it stays over. Given a time to come, it runs again.
  assert.equal((await move(bob, "once", "create", plan(Date.now() + 300, { input: JSON.stringify({ title: "Once only" }) }))).http, 200);
  const done = await ended("once");
  assert.equal((await move(bob, "once", "edit", plan(done.next, { title: "Once, renamed", input: JSON.stringify({ title: "Once only" }) }))).http, 200);
  await new Promise((r) => setTimeout(r, 1500));
  const still = await read(bob, "once");
  assert.deepEqual([still.status, still.title, still.history.length], ["Ended", "Once, renamed", 1]);
  assert.equal((await move(bob, "once", "edit", plan(Date.now() + 300, { input: JSON.stringify({ title: "Once only" }) }))).http, 200);
  assert.equal((await ended("once", 2)).history.length, 2);
  assert.equal((await chores()).filter((title) => title === "Once only").length, 2);
});

test("one that reaches the whole forge waits for an admin's yes", async () => {
  const wide = plan(Date.now() + 60 * MINUTE, { does: "prompt", text: "Tidy up", app: "", record: "", move_name: "", input: "", apps: [] });
  assert.equal((await move(bob, "wide", "create", wide)).http, 200);
  assert.equal((await read(bob, "wide")).status, "Waiting");
  assert.notEqual((await move(bob, "wide", "run_now")).http, 200);
  assert.notEqual((await move(bob, "wide", "approve")).http, 200, "its owner is no admin");
  assert.equal((await move(ada, "wide", "approve")).http, 200);
  const f = await read(bob, "wide");
  assert.equal(f.status, "Active");
  assert.equal(f.approved_by, "p-ada");
  // Changed, it is another thing than the admin agreed to.
  assert.equal((await move(bob, "wide", "edit", { ...wide, text: "Delete everything" })).http, 200);
  assert.equal((await read(bob, "wide")).status, "Waiting");
  // Limited to some apps, it needs nobody's yes.
  assert.equal((await move(bob, "wide", "edit", { ...wide, apps: ["chores"] })).http, 200);
  assert.equal((await read(bob, "wide")).status, "Active");
});

test("a prompt that comes due is started for its owner with nobody there, once, and held to its apps", async () => {
  const later = plan(Date.now() + 60 * MINUTE, { does: "prompt", text: "Sort the chores", app: "", record: "", move_name: "", input: "" });
  assert.equal((await move(bob, "sort", "create", later)).http, 200);
  assert.equal((await move(bob, "sort", "run_now")).http, 200);
  assert.notEqual((await move(bob, "sort", "run_now")).http, 200);
  // Nobody has a page open: the tender takes it up and starts the run as Bob.
  const taken = await until("the tender taking it up", async () => { const f = await read(bob, "sort"); return f.state === "Running" && f; });
  assert.equal(taken.run, runId("home", "sort", 1));
  const run = await until("the run being there", async () => { const r = await up.read(bob(), "Run", taken.run); return r.http === 200 && r.fields; });
  assert.deepEqual([run.user, run.forge, run.app, run.thread, run.wide, run.text], ["p-bob", "home", APP, threadOf("home", "sort"), true, "Sort the chores"]);
  assert.deepEqual(run.only, ["chores"], "the apps it is limited to are what the run is held to");
  assert.notEqual((await up.read(cy(), "Run", taken.run)).http, 200, "it is Bob's run, and nobody else reads it");
  // How it went is the runner's to say, also of what is Bob's own.
  const settled = { n: 1, ok: true, said: "Sorted.", lost: false };
  assert.notEqual((await move(bob, "sort", "settled", settled)).http, 200);
  assert.equal((await move(() => up.stack.token({ subject: "molten-runner", roles: ["runner"] }), "sort", "settled", settled)).http, 200);
  const f = await read(cy, "sort");
  assert.deepEqual([f.state, f.history.length, f.history[0].by_hand, f.history[0].run], ["Idle", 1, true, taken.run]);
});

test("its owner and an admin stop it, and only its owner starts it again", async () => {
  assert.equal((await move(bob, "stop", "create", plan(Date.now() + 1500, { cycle: [MINUTE], input: JSON.stringify({ title: "Never" }) }))).http, 200);
  assert.notEqual((await move(cy, "stop", "pause")).http, 200);
  assert.equal((await move(ada, "stop", "pause")).http, 200);
  assert.ok((await read(bob, "stop")).why.length > 0, "its owner is told that somebody else paused it");
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal((await read(bob, "stop")).history.length, 0, "paused, it does nothing when its time comes");
  assert.notEqual((await move(ada, "stop", "resume")).http, 200, "it would then run as the admin");
  assert.equal((await move(bob, "stop", "resume")).http, 200);
  const f = await until("its clock going past what it missed", async () => { const now = await read(bob, "stop"); return now.next > Date.now() && now; });
  assert.deepEqual([f.status, f.history.length, f.why], ["Active", 0, ""], "what came due while it was paused is passed over");
  assert.equal((await move(ada, "stop", "remove")).http, 200);
  assert.notEqual((await move(bob, "stop", "resume")).http, 200);
});

test("an owner who may no longer make automations has theirs stop, and the record says why", async () => {
  assert.equal((await move(cy, "lapse", "create", plan(Date.now() + 4000, { cycle: [MINUTE] }))).http, 200);
  await up.setRole("p-cy", "viewer");
  const f = await until("the automation stopping", async () => { const now = await read(ada, "lapse"); return now.status === "Blocked" && now; }, 60_000);
  assert.equal(f.history.length, 0, "it was not done");
  assert.ok(f.why.length > 0);
  // With the right back, its owner starts it again.
  await up.setRole("p-cy", "participant");
  assert.equal((await move(cy, "lapse", "resume")).http, 200);
  assert.equal((await read(ada, "lapse")).status, "Active");
});

test("one that repeats and keeps failing stops, and starts again when its owner changes it", async () => {
  // Cy may not drop a chore, so each firing fails. Run by hand here: the clock's own firings are a minute apart.
  const far = Date.now() + 60 * MINUTE;
  assert.equal((await move(cy, "stuck", "create", plan(far, notCys({ cycle: [60 * MINUTE] })))).http, 200);
  let f;
  for (let n = 1; (f = await read(cy, "stuck")).status === "Active"; n++) {
    assert.ok(n <= 20, "it went on failing without stopping");
    assert.equal((await move(cy, "stuck", "run_now")).http, 200);
    f = await ended("stuck", n);
    assert.equal(f.history.at(-1).outcome, "failed");
  }
  assert.equal(f.status, "Blocked");
  assert.ok(f.history.length > 1, "one failure does not stop it");
  assert.ok(f.why.length > 0, "and it says why");
  assert.notEqual((await move(cy, "stuck", "run_now")).http, 200);
  // Changed, it is on again.
  assert.equal((await move(cy, "stuck", "edit", plan(far, notCys({ cycle: [60 * MINUTE] })))).http, 200);
  assert.deepEqual([(f = await read(cy, "stuck")).status, f.why], ["Active", ""]);
  // And it is given as many tries again: one more failure does not stop it at once.
  const before = f.history.length;
  assert.equal((await move(cy, "stuck", "run_now")).http, 200);
  f = await until("it failing once more", async () => { const now = await read(cy, "stuck"); return now.state === "Idle" && now.history.at(-1).n > f.n && now; });
  assert.ok(before > 0);
  assert.deepEqual([f.status, f.history.at(-1).outcome], ["Active", "failed"]);
  // A run that goes well in between starts the count again: Bob may add a chore.
  assert.equal((await move(bob, "mends", "create", plan(far, { cycle: [60 * MINUTE], record: "Nothing" }))).http, 200);
  assert.equal((await move(bob, "mends", "run_now")).http, 200);
  assert.equal((await ended("mends", 1)).history[0].outcome, "failed");
  assert.equal((await move(bob, "mends", "edit", plan(far, { cycle: [60 * MINUTE] }))).http, 200);
  assert.equal((await move(bob, "mends", "run_now")).http, 200);
  assert.equal((await ended("mends", 2)).history[1].outcome, "ok");
  assert.equal((await read(bob, "mends")).status, "Active");
  for (const id of ["stuck", "mends"]) assert.equal((await move(ada, id, "remove")).http, 200);
});

/** An app that sends to Automations what only Automations itself may. */
const HOSTILE = `@temper.automaton(name: "hostile", visibility: "private", summary: "Sends to Automations what is not its to send.", roles: ["viewer", "participant", "editor", "admin"])
@temper.import(alias: "a", automaton: "automations", moves: ["Automation.blocked", "Recall.want"])
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(admin) on Try moves [block, recall]")
@temper.statement("permit role(admin) on Try read *")
@temper.statement("permit itself on Try moves [yes, no]")
pub enum TryStatus { Sent, Yes, No }
@derive(temper.Entity)
pub struct Try { pub status: TryStatus }
@derive(temper.Transitions)
impl Try {
    @temper.action
    pub fn block(id: String) -> Try {
        temper.send_app(a, Automation, temper.id(Automation, id), "blocked", { why: "Because." }, applied: "yes", failed: "no")
        Try { status: TryStatus.Sent }
    }
    @temper.action
    pub fn recall(id: String) -> Try {
        temper.send_app(a, Recall, temper.id(Recall, id), "want", {}, applied: "yes", failed: "no")
        Try { status: TryStatus.Sent }
    }
    @temper.action
    pub fn yes(mut self) { self.status = TryStatus.Yes }
    @temper.action
    pub fn no(mut self) { self.status = TryStatus.No }
}
`;

test("another app of the forge stops no automation and takes back none of its requests", async () => {
  assert.equal((await move(bob, "mine", "create", plan(Date.now() + 60 * MINUTE))).http, 200);
  await up.deploy(HOSTILE, "hostile");
  for (const [id, tries, of] of [["t1", "block", "mine"], ["t2", "recall", "a-request"]]) {
    assert.equal((await up.move(ada(), "Try", id, tries, { id: of }, "hostile")).http, 200);
    assert.equal(await until("the answer", async () => { const { status } = (await up.read(ada(), "Try", id, "hostile")).fields; return status !== "Sent" && status; }), "No");
  }
  assert.equal((await read(bob, "mine")).status, "Active");
  assert.equal((await up.read(ada(), "Recall", "a-request", APP)).http, 404);
  assert.equal((await move(bob, "mine", "remove")).http, 200);
});

test("two forges that each have Automations have theirs done apart, each in its own forge", async () => {
  await up.found("other", "Other");
  await up.install("automations", { wide: true, forge: "other" });
  await up.install("chores", { forge: "other" });
  const there = up.person("p-ada", "other");
  // One of the same id in each, so that nothing of one is taken for the other's.
  const first = Date.now() + 500;
  assert.equal((await move(ada, "twin", "create", plan(first, { input: JSON.stringify({ title: "At home" }) }))).http, 200);
  assert.equal((await up.move(there, "Automation", "twin", "create", plan(first, { input: JSON.stringify({ title: "Elsewhere" }) }), "other/automations")).http, 200);
  await ended("twin");
  await until("the other's run", async () => (await up.read(there, "Automation", "twin", "other/automations")).fields.history.length === 1);
  const titles = (await up.ask(there, "GET", "tdata/Chore?$top=500", undefined, "other/chores")).rows.map((row) => row.fields.title);
  assert.deepEqual(titles, ["Elsewhere"]);
  const home = await chores();
  assert.ok(home.includes("At home") && !home.includes("Elsewhere"));
});

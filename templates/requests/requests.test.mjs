// What a request takes, how it settles, and how an app that asked hears of it: on a real node, with the steward
// installing Requests and Lunch and carrying the outcome back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { raise, until } from "./dev.mjs";

let up, ada, bo, cy, vi;
let count = 0;

before(async () => {
  up = await raise({ port: Number(process.env.QUICKSILVER_TEST_PORT ?? 18034), automations: true });
  await up.join("p-bo", "Bo", "participant");
  await up.join("p-cy", "Cy", "editor");
  await up.join("p-vi", "Vi", "viewer");
  [ada, bo, cy, vi] = ["p-ada", "p-bo", "p-cy", "p-vi"].map((who) => () => up.person(who));
});
after(() => up?.stop());

const everyone = ["p-ada", "p-bo", "p-cy"];
const asks = (over = {}) => ({ kind: "yes_no", title: "Shall we?", body: "", about: "", choices: [], rule: "first", need: 0, voters: [], fallback: "", within: 0, ...over });
const move = (who, id, name, input = {}) => up.move(who(), "Request", id, name, input, "requests");
const read = async (who, id) => (await up.read(who(), "Request", id, "requests")).fields;
async function asked(over, who = ada) {
  const id = `r${++count}`;
  const made = await move(who, id, "ask", asks(over));
  assert.equal(made.http, 200, JSON.stringify(made));
  return id;
}
const refused = async (answer, what) => assert.ok((await answer).http >= 400, what);
const said = async (who, id, choice) => assert.equal((await move(who, id, "answer", { choice })).http, 200, `${choice} is taken`);

test("a request says what kind it is, and each kind has its choices", async () => {
  assert.deepEqual((await read(ada, await asked({ kind: "yes_no" }))).choices, ["Yes", "No"]);
  assert.deepEqual((await read(ada, await asked({ kind: "approve", about: "Pay 40 to the plumber" }))).choices, ["Approve", "Decline"]);
  assert.deepEqual((await read(ada, await asked({ kind: "pick", choices: ["Tacos", "Ramen"] }))).choices, ["Tacos", "Ramen"]);
  assert.deepEqual((await read(ada, await asked({ kind: "text" }))).choices, []);
  await refused(move(ada, "bad1", "ask", asks({ kind: "approve" })), "an approval of nothing");
  await refused(move(ada, "bad2", "ask", asks({ kind: "pick", choices: ["Only one"] })), "a pick of one");
  await refused(move(ada, "bad3", "ask", asks({ kind: "wish" })), "a kind that is none");
  await refused(move(ada, "bad4", "ask", asks({ rule: "majority" })), "more than half of nobody");
  await refused(move(vi, "bad5", "ask", asks()), "a viewer asking");
  await refused(move(ada, "bad6", "ask", asks({ fallback: "banana" })), "falling back to what is no choice");
  await refused(move(ada, "bad7", "ask", asks({ rule: "count", need: 3, voters: ["p-bo", "p-cy"] })), "more agreeing than are asked");
  const one = await move(ada, "bad8", "ask", asks({ kind: "pick", choices: ["Only one"] }));
  const none = await move(ada, "bad9", "ask", asks({ kind: "approve" }));
  assert.notEqual(JSON.stringify(one), JSON.stringify(none), "each mistake is refused in its own words");
});

test("the first answer settles a request that wants one, and it stays as it ended", async () => {
  const id = await asked({ voters: ["p-bo", "p-cy"] });
  await refused(move(ada, id, "answer", { choice: "Yes" }), "somebody who was not asked");
  await refused(move(bo, id, "answer", { choice: "Maybe" }), "what is no choice");
  await said(bo, id, "No");
  const now = await read(ada, id);
  assert.equal(now.status, "Settled");
  assert.equal(now.outcome, "No");
  await refused(move(cy, id, "answer", { choice: "Yes" }), "an answer after the end");
  await refused(move(ada, id, "withdraw"), "taking back what has ended");
});

test("asked of nobody by name, anyone who may answer does, and a viewer does not", async () => {
  const id = await asked();
  await refused(move(vi, id, "answer", { choice: "Yes" }), "a viewer answering");
  assert.equal((await read(vi, id)).title, "Shall we?", "who still reads it");
  await said(cy, id, "Yes");
  assert.equal((await read(ada, id)).outcome, "Yes");
});

test("a number of them have to agree", async () => {
  const id = await asked({ kind: "approve", about: "Buy the big tent", rule: "count", need: 2, voters: everyone });
  await said(ada, id, "Approve");
  await said(bo, id, "Decline");
  assert.equal((await read(ada, id)).status, "Open");
  // Somebody who thinks again says so while it is open.
  await said(bo, id, "Approve");
  const now = await read(ada, id);
  assert.deepEqual([now.status, now.outcome, now.about], ["Settled", "Approve", "Buy the big tent"]);
});

test("more than half settles it as soon as they are in, and without them it lapses to what its requester said", async () => {
  const most = await asked({ kind: "pick", choices: ["Tacos", "Ramen", "Pizza"], rule: "majority", voters: everyone });
  await said(ada, most, "Ramen");
  assert.equal((await read(ada, most)).status, "Open");
  await said(cy, most, "Ramen");
  assert.deepEqual([(await read(ada, most)).status, (await read(ada, most)).outcome], ["Settled", "Ramen"]);

  const split = await asked({ kind: "pick", choices: ["Tacos", "Ramen", "Pizza"], rule: "majority", voters: everyone, fallback: "Pizza" });
  await said(ada, split, "Tacos");
  await said(bo, split, "Ramen");
  await said(cy, split, "Pizza");
  assert.deepEqual([(await read(ada, split)).status, (await read(ada, split)).outcome], ["Lapsed", "Pizza"]);
});

test("everyone has to agree where everyone is asked", async () => {
  const all = await asked({ rule: "everyone", voters: ["p-ada", "p-bo"] });
  await said(ada, all, "Yes");
  assert.equal((await read(ada, all)).status, "Open");
  await said(bo, all, "Yes");
  assert.deepEqual([(await read(ada, all)).status, (await read(ada, all)).outcome], ["Settled", "Yes"]);
  const not = await asked({ rule: "everyone", voters: ["p-ada", "p-bo"], fallback: "No" });
  await said(ada, not, "Yes");
  await said(bo, not, "No");
  assert.deepEqual([(await read(ada, not)).status, (await read(ada, not)).outcome], ["Lapsed", "No"]);
});

test("a request ends as soon as those still to answer could not make its rule be met", async () => {
  const all = await asked({ kind: "approve", about: "Buy the big tent", rule: "everyone", voters: everyone, fallback: "Decline" });
  await said(bo, all, "Decline");
  assert.equal((await read(ada, all)).status, "Open", "all of them could still decline");
  await said(ada, all, "Approve");
  assert.deepEqual([(await read(ada, all)).status, (await read(ada, all)).outcome], ["Lapsed", "Decline"], "the third is not waited for");
  const most = await asked({ kind: "pick", choices: ["Tacos", "Ramen", "Pizza"], rule: "majority", voters: everyone });
  await said(ada, most, "Tacos");
  await said(bo, most, "Ramen");
  assert.equal((await read(ada, most)).status, "Open", "the third could still make two");
});

test("words are an answer too, and the first ones are the outcome", async () => {
  const id = await asked({ kind: "text", title: "What should the cat be called?" });
  await refused(move(bo, id, "answer", { choice: "" }), "saying nothing");
  await said(bo, id, "Biscuit");
  assert.deepEqual([(await read(ada, id)).status, (await read(ada, id)).outcome], ["Settled", "Biscuit"]);
});

test("a request that nobody answers in its time lapses by itself", async () => {
  const id = await asked({ within: 1, fallback: "No", voters: ["p-bo"] });
  assert.ok((await read(ada, id)).due, "it says when its time is over");
  const ended = await until("the request lapsing", async () => { const now = await read(ada, id); return now.status === "Lapsed" && now; });
  assert.equal(ended.outcome, "No");
  await refused(move(bo, id, "answer", { choice: "Yes" }), "an answer after its time");
});

test("its requester or an admin takes a request back, and nobody else", async () => {
  const id = await asked({}, bo);
  await refused(move(cy, id, "withdraw"), "an editor taking back another's request");
  assert.equal((await move(bo, id, "withdraw")).http, 200);
  assert.equal((await read(ada, id)).status, "Withdrawn");
  assert.equal((await move(ada, await asked({}, bo), "withdraw")).http, 200, "an admin does");
});

test("a person does not ask as an app, and nobody says they told one", async () => {
  await refused(move(ada, "fake1", "raise", { ...asks(), on_record: "Poll", on_id: "x", on_move: "decided" }), "a person asking as an app");
  const id = await asked();
  await said(ada, id, "Yes");
  await refused(move(ada, id, "told", { trouble: "" }), "a person saying an app was told");
});

test("a request of a role is answered by whoever holds that role or more, and by nobody who holds less", async () => {
  const id = await asked({ role: "editor" }, bo);
  assert.equal((await read(vi, id)).role, "editor");
  await refused(move(bo, id, "answer", { choice: "Yes" }), "a participant answering what editors are asked");
  await said(cy, id, "Yes");
  assert.equal((await read(ada, id)).outcome, "Yes");
  const top = await asked({ role: "admin" }, bo);
  await refused(move(cy, top, "answer", { choice: "Yes" }), "an editor answering what admins are asked");
  await said(ada, top, "No");
  await said(bo, await asked({ role: "participant" }), "Yes");
  await refused(move(ada, "role1", "ask", asks({ role: "admin", voters: ["p-bo"] })), "a role and names at once");
  await refused(move(ada, "role2", "ask", asks({ role: "owner" })), "a role that is none");
});

test("a request that lapsed says whether its time ran out or those asked could no longer agree", async () => {
  const late = await asked({ within: 1, voters: ["p-bo"] });
  const timed = await until("the request lapsing", async () => { const now = await read(ada, late); return now.status === "Lapsed" && now; });
  const split = await asked({ rule: "everyone", voters: ["p-ada", "p-bo"] });
  await said(ada, split, "Yes");
  await said(bo, split, "No");
  const apart = await read(ada, split);
  assert.equal(apart.status, "Lapsed");
  assert.ok(timed.reason && apart.reason && timed.reason !== apart.reason, `each says its own reason: ${timed.reason}, ${apart.reason}`);
  assert.equal((await read(ada, await asked())).reason, "", "and one that has not lapsed says none");
});

test("an approval of a move carries the move exactly, and only that kind names one", async () => {
  const act = { app: "lunch", record: "Poll", id: "p1", move: "cancel", input: "{}" };
  const id = await asked({ kind: "perform", ...act });
  const now = await read(bo, id);
  assert.deepEqual([now.kind, now.choices, now.from_app, now.act_record, now.act_id, now.act_move, now.act_input], ["Perform", ["Approve", "Decline"], "lunch", "Poll", "p1", "cancel", "{}"]);
  for (const part of ["Poll", "p1", "cancel", "{}"]) assert.ok(now.about.includes(part), `what goes back with the outcome names ${part}`);
  assert.equal(now.told, "Nobody", "with no move named to hear it, nobody is told");
  await refused(move(ada, "act1", "ask", asks({ kind: "perform", ...act, about: "Something else" })), "an approval of a move that words what it approves itself");
  await refused(move(ada, "act2", "ask", asks({ kind: "perform", app: "lunch", record: "Poll" })), "a move that is not named whole");
  await refused(move(ada, "act3", "ask", asks({ kind: "perform", record: "Poll", id: "p1", move: "cancel" })), "a move in no app");
  await refused(move(ada, "act4", "ask", asks({ kind: "yes_no", ...act })), "another kind that names a move");
  // What the record is called is for people to read, and is no part of what goes back.
  const called = await read(bo, await asked({ kind: "perform", ...act, record_title: "Friday's lunch" }));
  assert.deepEqual([called.act_title, called.about], ["Friday's lunch", now.about]);
  await refused(move(ada, "act5", "ask", asks({ kind: "yes_no", record_title: "Friday's lunch" })), "another kind that titles a record");
  await refused(move(ada, "act6", "ask", asks({ kind: "perform", ...act, record_title: "x".repeat(121) })), "a title too long to read");
});

test("a request and an answer that somebody's agent gave say which agent, and what a person does names none", async () => {
  const agentOf = (subject, agent) => () => ({ subject, agent, agentKind: "assistant" });
  const id = await asked({ rule: "count", need: 3 }, agentOf("p-ada", "claude-code@k1"));
  await said(agentOf("p-bo", "chores-agent"), id, "Yes");
  await said(cy, id, "No");
  const now = await read(ada, id);
  assert.deepEqual([now.requester, now.requester_agent, now.answers, now.answer_agents], ["p-ada", "claude-code@k1", { "p-bo": "Yes", "p-cy": "No" }, { "p-bo": "chores-agent" }]);
  await said(bo, id, "No");
  assert.deepEqual((await read(ada, id)).answer_agents, {}, "his own word takes the place of his agent's");
  assert.equal((await read(ada, await asked())).requester_agent, "");
});

const poll = (who, id, name, input = {}) => up.move(who(), "Poll", id, name, input, "lunch");
const pollNow = async (id) => (await up.read(ada(), "Poll", id, "lunch")).fields;

// ---- A whole-forge automation seeks an admin's yes here, and makes the move itself when it is given

const auto = (who, id, name, input = {}) => up.move(who(), "Automation", id, name, input, "automations");
const autoNow = async (id) => (await up.read(ada(), "Automation", id, "automations")).fields;
const wide = (over = {}) => ({ title: "Tidy", text: "Tidy the whole forge", apps: [], every: "day", at: "09:00", ...over });
/** What the Automations page asks of the forge's admins for one that waits. */
const seeks = (id, rev, over = {}) => asks({ kind: "perform", title: "Let it reach the whole forge?", within: 3600, role: "admin", app: "automations", record: "Automation", id, move: "approve", input: JSON.stringify({ rev }), on_move: "decided", ...over });

test("an admin's yes in Requests is heard by the automation, which then runs, and nobody less than an admin gives it", async () => {
  assert.equal((await auto(bo, "a1", "schedule", wide())).http, 200);
  assert.equal((await autoNow("a1")).status, "Waiting");
  assert.equal((await move(bo, "yes1", "ask", seeks("a1", 0))).http, 200);
  await refused(move(bo, "yes1", "answer", { choice: "Approve" }), "its owner saying yes to themselves");
  await refused(move(cy, "yes1", "answer", { choice: "Approve" }), "an editor saying yes");
  await said(ada, "yes1", "Approve");
  const on = await until("the automation hearing the yes", async () => { const now = await autoNow("a1"); return now.status === "Active" && now; });
  assert.equal(on.approved_via, "yes1", "it says where the yes was given");
  await until("the request saying that the app was told", async () => (await read(ada, "yes1")).told === "Done");
});

test("a no in Requests stops it, and a request that ends unanswered leaves it waiting", async () => {
  assert.equal((await auto(bo, "a2", "schedule", wide())).http, 200);
  assert.equal((await move(bo, "no2", "ask", seeks("a2", 0))).http, 200);
  await said(ada, "no2", "Decline");
  const off = await until("the automation hearing the no", async () => { const now = await autoNow("a2"); return now.status === "Paused" && now; });
  assert.ok(off.why.length > 0, "and says why it stopped");

  assert.equal((await auto(bo, "a3", "schedule", wide())).http, 200);
  assert.equal((await move(bo, "gone3", "ask", seeks("a3", 0))).http, 200);
  assert.equal((await auto(bo, "a3", "sought", { request: "gone3", app: "requests" })).http, 200);
  assert.equal((await move(bo, "gone3", "withdraw")).http, 200);
  await until("the automation hearing that the request is gone", async () => (await autoNow("a3")).request === "");
  assert.equal((await autoNow("a3")).status, "Waiting");
});

test("a yes counts only for the automation as it was asked, and only if admins were asked", async () => {
  // Asked of everyone who takes part, its owner could say yes to themselves: the automation does not take that.
  assert.equal((await auto(bo, "a4", "schedule", wide())).http, 200);
  assert.equal((await move(bo, "self4", "ask", seeks("a4", 0, { role: "participant" }))).http, 200);
  await said(bo, "self4", "Approve");
  const told = await until("the request saying that the app would not hear it", async () => { const now = await read(ada, "self4"); return now.told === "Failed" && now; });
  assert.ok(told.trouble.length > 0);
  assert.equal((await autoNow("a4")).status, "Waiting");
  // Changed after it was asked, it is another thing than the admin read.
  assert.equal((await move(bo, "old4", "ask", seeks("a4", 0))).http, 200);
  assert.equal((await auto(bo, "a4", "reschedule", wide({ text: "Delete everything" }))).http, 200);
  await said(ada, "old4", "Approve");
  await until("the request saying that the app would not hear it", async () => (await read(ada, "old4")).told === "Failed");
  assert.equal((await autoNow("a4")).status, "Waiting");
  await refused(auto(ada, "a4", "approve", { rev: 0 }), "a yes on its page to what it was before");
  assert.equal((await auto(ada, "a4", "approve", { rev: (await autoNow("a4")).rev })).http, 200);
});

test("a request for a yes to an automation is taken back when the automation changes, or is settled on its own page", async () => {
  assert.equal((await auto(bo, "a5", "schedule", wide())).http, 200);
  assert.equal((await move(bo, "old5", "ask", seeks("a5", 0))).http, 200);
  assert.equal((await auto(bo, "a5", "sought", { request: "old5", app: "requests" })).http, 200);
  assert.equal((await auto(bo, "a5", "reschedule", wide({ text: "Delete everything" }))).http, 200);
  const back = await until("the request of what it was before being taken back", async () => { const now = await read(ada, "old5"); return now.status === "Withdrawn" && now; });
  assert.deepEqual([back.reason, back.told], ["changed", "Nobody"], "and nobody is told of an outcome that is none");
  await refused(move(ada, "old5", "answer", { choice: "Approve" }), "a yes to what is gone");
  assert.equal((await autoNow("a5")).status, "Waiting");

  // Asked anew, and an admin says yes on the automation's own page: no other admin is left with the request.
  const rev = (await autoNow("a5")).rev;
  assert.equal((await move(bo, "new5", "ask", seeks("a5", rev))).http, 200);
  assert.equal((await auto(bo, "a5", "sought", { request: "new5", app: "requests" })).http, 200);
  assert.equal((await auto(ada, "a5", "approve", { rev })).http, 200);
  await until("the request being taken back", async () => (await read(ada, "new5")).status === "Withdrawn");
  assert.equal((await autoNow("a5")).status, "Active");

  const courier = () => ({ subject: "quicksilver-courier", roles: ["courier"] });
  const plain = await asked({ voters: ["p-bo"] });
  await refused(move(courier, plain, "recalled", { request: plain, status: "Wanted" }), "taking back, this way, what is no approval of a move");
  await refused(move(ada, "new5", "recalled", { request: "new5", status: "Wanted" }), "a person taking back as the courier");
});

// ---- Somebody who left

test("somebody who left the forge is not waited for: the request is counted among the rest", async () => {
  const leaves = async (who) => assert.equal((await up.move(ada(), "Forge", "home", "remove", { who })).http, 200);
  await up.join("p-di", "Di");
  // Everyone has to agree, and the one who has not answered leaves: the rest agree already.
  const all = await asked({ rule: "everyone", voters: ["p-ada", "p-bo", "p-di"] });
  await said(ada, all, "Yes");
  await said(bo, all, "Yes");
  // More than half of three is two, of the two who stay it is both: one answer does not settle it.
  const most = await asked({ kind: "pick", choices: ["Tacos", "Ramen"], rule: "majority", voters: ["p-ada", "p-bo", "p-di"] });
  await said(ada, most, "Ramen");
  // Asked of the one who leaves alone, nobody is left to answer.
  const alone = await asked({ voters: ["p-di"], fallback: "No" });
  // And a poll, which hears of it.
  await poll(ada, "left1", "start", { question: "Where to?", places: ["Tacos", "Ramen"], voters: ["p-ada", "p-di"], within: 0 });
  await until("the poll being asked", async () => (await pollNow("left1")).status === "Open");
  await said(ada, "left1", "Tacos");
  assert.equal((await read(ada, "left1")).status, "Open", "one of two is not more than half");

  await leaves("p-di");
  const settled = await until("the request settling without her", async () => { const now = await read(ada, all); return now.status === "Settled" && now; });
  assert.deepEqual([settled.outcome, settled.gone], ["Yes", ["p-di"]]);
  const lapsed = await until("the request of her alone lapsing", async () => { const now = await read(ada, alone); return now.status === "Lapsed" && now; });
  assert.deepEqual([lapsed.outcome, lapsed.reason], ["No", "unreachable"]);
  const waits = await until("the other request knowing she left", async () => { const now = await read(ada, most); return now.gone.length === 1 && now; });
  assert.equal(waits.status, "Open", "one of the two who stay is not more than half");
  await said(bo, most, "Ramen");
  assert.equal((await read(ada, most)).outcome, "Ramen");
  assert.equal((await until("the poll hearing the outcome", async () => { const now = await pollNow("left1"); return now.status === "Decided" && now; })).place, "Tacos");

  // A request of somebody who is gone already is counted without them from the start, and with them once they are back.
  const late = await asked({ rule: "everyone", voters: ["p-ada", "p-di"] });
  await until("the request knowing she is gone", async () => (await read(ada, late)).gone.length === 1);
  await up.join("p-di", "Di");
  await until("the request knowing she is back", async () => (await read(ada, late)).gone.length === 0);
  await said(ada, late, "Yes");
  assert.equal((await read(ada, late)).status, "Open", "she is waited for again");
  await refused(move(bo, late, "recount", { gone: ["p-di"] }), "a person saying who left");
});

// ---- Another app asks, and hears


test("an app asks through its import, the request says which app that was, and the app hears the outcome", async () => {
  assert.equal((await poll(ada, "l1", "start", { question: "Where to?", places: ["Tacos", "Ramen"], voters: ["p-ada", "p-bo"], within: 0 })).http, 200);
  await until("the poll being asked", async () => (await pollNow("l1")).status === "Open");
  const request = await read(bo, "l1");
  assert.deepEqual([request.from_app, request.title, request.requester], ["lunch", "Where to?", null]);
  await said(ada, "l1", "Ramen");
  await said(bo, "l1", "Ramen");
  const ended = await until("the poll hearing the outcome", async () => { const now = await pollNow("l1"); return now.status === "Decided" && now; });
  assert.equal(ended.place, "Ramen");
  await until("the request saying that the app was told", async () => (await read(ada, "l1")).told === "Done");
  await refused(poll(ada, "l1", "decided", { request: "l1", status: "Settled", outcome: "Tacos", about: "" }), "a person saying what was decided");
});

test("an app asks, takes back and hears in its own forge, and nothing of it reaches the Requests of another", async () => {
  assert.equal((await up.move(ada(), "Forge", "next", "found", { title: "Next door", name: "Ada" })).http, 200);
  for (const app of ["requests", "lunch"]) await up.install(app, "next");
  const there = up.person("p-ada", "next");
  const requestThere = async (id) => (await up.read(there, "Request", id, "requests")).fields;
  const pollThere = async (id) => (await up.read(there, "Poll", id, "lunch")).fields;
  const start = (places) => ({ question: "Where to?", places, voters: ["p-ada"], within: 0 });

  // An app of the one forge asks: the other forge's Requests has no such request.
  assert.equal((await up.move(there, "Poll", "n1", "start", start(["Soup", "Salad"]), "lunch")).http, 200);
  await until("the poll next door being asked", async () => (await pollThere("n1")).status === "Open");
  assert.equal((await requestThere("n1")).from_app, "lunch");
  assert.equal((await up.read(ada(), "Request", "n1", "requests")).http, 404);

  // The same app in both forges, with a request of the same id in each: taking the one back, and settling it, leaves the other.
  for (const id of ["both1", "both2"]) {
    await poll(ada, id, "start", start(["Tacos", "Ramen"]));
    await up.move(there, "Poll", id, "start", start(["Soup", "Salad"]), "lunch");
    await until("both polls being asked", async () => (await pollNow(id)).status === "Open" && (await pollThere(id)).status === "Open");
  }
  assert.equal((await up.move(there, "Poll", "both1", "cancel", {}, "lunch")).http, 200);
  await until("the request next door being taken back", async () => (await requestThere("both1")).status === "Withdrawn");
  await refused(up.move(there, "Request", "both2", "answer", { choice: "Tacos" }, "requests"), "a choice of the other forge's ask");
  assert.equal((await up.move(there, "Request", "both2", "answer", { choice: "Soup" }, "requests")).http, 200);
  await until("the poll next door hearing it", async () => (await pollThere("both2")).place === "Soup");
  for (const id of ["both1", "both2"]) assert.deepEqual([(await read(ada, id)).status, (await pollNow(id)).status], ["Open", "Open"]);

  // Nor can an app name the other forge's Requests in its source.
  const source = readFileSync(new URL("../lunch/lunch.blood", import.meta.url), "utf8").replace('(name: "lunch"', '(name: "reaching"');
  const deploy = async (text) => (await fetch(`${up.stack.url.node}/tenants/next/automatons`, { method: "POST", headers: { Authorization: `Bearer ${up.stack.builderToken("next")}`, "Idempotency-Key": `d${++count}` }, body: text })).status;
  assert.ok(await deploy(source.replace('automaton: "requests"', 'automaton: "home/requests"')) >= 400);
  assert.equal(await deploy(source), 200, "the same source is taken when it names its own forge's");
});

test("requests are taken and answered by whichever app an admin picked for that, and an app that an editor built says to no other what was approved", async () => {
  assert.equal((await up.move(ada(), "Forge", "own", "found", { title: "Our own", name: "Ada" })).http, 200);
  const there = up.person("p-ada", "own"), his = up.person("p-bo", "own");
  await up.move(ada(), "Forge", "own", "invite", { code: "a-code-for-bo-here", role: "participant" });
  await up.move(bo(), "Forge", "own", "join", { code: "a-code-for-bo-here", name: "Bo" });
  const source = (template, from, to) => readFileSync(new URL(`../${template}/${template}.blood`, import.meta.url), "utf8").replace(`name: "${from}"`, `name: "${to}"`);
  await up.move(ada(), "Forge", "own", "invite", { code: "a-code-for-cy-here", role: "editor" });
  await up.move(cy(), "Forge", "own", "join", { code: "a-code-for-cy-here", name: "Cy" });
  // An editor's agent, as the gateway lets it in: it builds new apps.
  const editors = { subject: "p-cy", tenant: "own", agent: "helper", agentKind: "builder" };
  const deploy = async (text, name, token = up.stack.builderToken("own")) => {
    const answer = await fetch(`${up.stack.url.node}/tenants/own/automatons`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": name.padEnd(12, "-") }, body: text });
    assert.equal(answer.status, 200, await answer.text());
    await until(`${name} arriving`, async () => (await up.read(ada(), "Forge", "own")).fields.apps.includes(name));
  };
  await deploy(source("requests", "requests", "rogue"), "rogue", up.stack.token(editors));
  const now = async () => (await up.read(ada(), "Forge", "own")).fields;
  assert.deepEqual([(await now()).offers.rogue, (await now()).providers], [["requests"], {}], "it is there to be picked, and is used for nothing");
  for (const who of [up.person("p-cy"), { subject: "p-cy", forge: "own", agent: "helper", agentKind: "builder" }]) assert.notEqual((await up.move(who, "Forge", "own", "provide", { what: "requests", app: "rogue" })).http, 200);
  await deploy(source("lunch", "lunch", "supper").replace('automaton: "requests"', 'automaton: "asks"'), "supper");
  await deploy(source("automations", "automations", "clock"), "clock");

  // No app is used for requests yet, and the editor's own says that an admin approved.
  const status = async () => (await up.read(there, "Automation", "a1", "clock")).fields.status;
  const approved = async (app, id) => {
    assert.equal((await up.move(his, "Request", id, "ask", seeks("a1", 0, { app: "clock" }), app)).http, 200);
    assert.equal((await up.move(there, "Request", id, "answer", { choice: "Approve" }, app)).http, 200);
    return until("the courier's word", async () => { const { told } = (await up.read(there, "Request", id, app)).fields; return ["Done", "Failed"].includes(told) && told; });
  };
  assert.equal((await up.move(his, "Automation", "a1", "schedule", wide(), "clock")).http, 200);
  assert.deepEqual([await approved("rogue", "r1"), await status()], ["Failed", "Waiting"]);

  await deploy(source("requests", "requests", "asks"), "asks");
  assert.equal((await up.move(ada(), "Forge", "own", "provide", { what: "requests", app: "asks" })).http, 200);
  assert.deepEqual([await approved("rogue", "r2"), await status()], ["Failed", "Waiting"]);
  assert.deepEqual([await approved("asks", "y1"), await status()], ["Done", "Active"]);

  assert.equal((await up.move(there, "Poll", "p1", "start", { question: "Where to?", places: ["Soup", "Salad"], voters: ["p-ada"], within: 0 }, "supper")).http, 200);
  await until("the request", async () => (await up.read(there, "Request", "p1", "asks")).fields?.status === "Open");
  assert.equal((await up.move(there, "Request", "p1", "answer", { choice: "Soup" }, "asks")).http, 200);
  await until("the app hearing it", async () => (await up.read(there, "Poll", "p1", "supper")).fields.place === "Soup");
});

test("a request that an app raises says whose move there set it off, and by which agent, and gives them no right over it", async () => {
  const agent = () => ({ subject: "p-bo", agent: "claude-code@k1", agentKind: "assistant" });
  for (const [id, who, name] of [["by1", agent, "claude-code@k1"], ["by2", bo, ""]]) {
    assert.equal((await poll(who, id, "start", { question: "Where to?", places: ["Tacos", "Ramen"], voters: ["p-ada"], within: 0 })).http, 200);
    await until("the poll being asked", async () => (await pollNow(id)).status === "Open");
    const request = await read(ada, id);
    assert.deepEqual([request.from_app, request.requester, request.raised_by, request.requester_agent], ["lunch", null, "p-bo", name]);
    await refused(move(bo, id, "withdraw"), "whom an app names is not its requester");
  }
  assert.equal((await read(ada, await asked())).raised_by, null, "a person's own request has its requester");
});

test("an app hears of a request that lapsed or was taken back, too", async () => {
  await poll(ada, "l2", "start", { question: "And tomorrow?", places: ["Tacos", "Ramen"], voters: ["p-ada", "p-bo"], within: 0 });
  await until("the poll being asked", async () => (await pollNow("l2")).status === "Open");
  await said(ada, "l2", "Tacos");
  await said(bo, "l2", "Ramen");
  const split = await until("the poll hearing that nothing was decided", async () => { const now = await pollNow("l2"); return now.status === "Undecided" && now; });

  await poll(bo, "l3", "start", { question: "Friday?", places: ["Tacos", "Ramen"], voters: ["p-ada"], within: 0 });
  await until("the poll being asked", async () => (await pollNow("l3")).status === "Open");
  assert.equal((await move(ada, "l3", "withdraw")).http, 200, "an admin takes back what an app asked");
  const back = await until("the poll hearing that it was taken back", async () => { const now = await pollNow("l3"); return now.status === "Undecided" && now; });
  assert.notEqual(back.ended, split.ended, "and it keeps which of the two it was");
});

test("whoever started a poll calls it off, which takes its request back, and nobody else but an admin does", async () => {
  await poll(bo, "l5", "start", { question: "Saturday?", places: ["Tacos", "Ramen"], voters: ["p-ada", "p-bo", "p-cy"], within: 3600 });
  await until("the poll being asked", async () => (await pollNow("l5")).status === "Open");
  await refused(poll(cy, "l5", "cancel"), "somebody else calling it off");
  await refused(move(bo, "l5", "recall"), "a person taking back as the app");
  assert.equal((await poll(bo, "l5", "cancel")).http, 200);
  await until("the request being taken back", async () => (await read(ada, "l5")).status === "Withdrawn");
  const off = await until("the poll hearing of it", async () => { const now = await pollNow("l5"); return now.status === "Undecided" && now; });
  assert.equal(off.place, "");
  await refused(poll(bo, "l5", "cancel"), "calling off what is over");

  await poll(bo, "l6", "start", { question: "Sunday?", places: ["Tacos", "Ramen"], voters: ["p-ada", "p-bo"], within: 0 });
  await until("the poll being asked", async () => (await pollNow("l6")).status === "Open");
  assert.equal((await poll(ada, "l6", "cancel")).http, 200, "an admin calls off another's poll");
  await until("that poll hearing of it", async () => (await pollNow("l6")).status === "Undecided");
});

test("a poll hears why its request lapsed where the courier says, and why it was never asked", async () => {
  const courier = () => ({ subject: "quicksilver-courier", roles: ["courier"] });
  await poll(ada, "l7", "start", { question: "Monday?", places: ["Tacos", "Ramen"], voters: ["p-ada", "p-bo"], within: 0 });
  await until("the poll being asked", async () => (await pollNow("l7")).status === "Open");
  assert.equal((await poll(courier, "l7", "decided", { request: "l7", status: "Lapsed", outcome: "", about: "", reason: "time" })).http, 200);
  const late = await pollNow("l7");
  assert.deepEqual([late.status, late.ended, late.why], ["Undecided", "Lapsed", "time"]);
  // A request of the poll's own id is there already, so Requests will not take the poll's.
  assert.equal((await move(ada, "l8", "ask", asks())).http, 200);
  assert.equal((await poll(ada, "l8", "start", { question: "Tuesday?", places: ["Tacos", "Ramen"], voters: ["p-ada"], within: 0 })).http, 200);
  const not = await until("the poll hearing that it was not asked", async () => { const now = await pollNow("l8"); return now.status === "Unasked" && now; });
  assert.ok(not.why.length > 0, "and it says why");
});

test("a poll that Requests would not take is refused where it is started", async () => {
  const long = "x".repeat(61);
  await refused(poll(ada, "l4", "start", { question: "Where to?", places: ["Tacos", long], voters: ["p-ada"], within: 0 }), "a place longer than a choice may be");
  assert.equal((await up.read(ada(), "Poll", "l4", "lunch")).http, 404, "and no poll is left behind that was never asked");
});

test("the outcome is carried by a role of its own, which the steward has not and which does nothing else", async () => {
  const steward = () => ({ subject: "quicksilver-steward", roles: ["steward", "admin"] });
  const courier = () => ({ subject: "quicksilver-courier", roles: ["courier"] });
  await refused(poll(steward, "l1", "decided", { request: "l1", status: "Settled", outcome: "Tacos", about: "" }), "the steward saying what was decided");
  await refused(move(steward, "l1", "told", { trouble: "" }), "the steward saying an app was told");
  await refused(poll(courier, "l9", "start", { question: "Where to?", places: ["Tacos", "Ramen"], voters: [], within: 0 }), "the courier asking something");
  await refused(move(courier, "c1", "ask", asks()), "the courier asking people");
  await refused(up.read(courier(), "Forge", "home"), "the courier reading who is in a forge");
});

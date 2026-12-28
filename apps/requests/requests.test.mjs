// What a request takes, how it settles, and how an app that asked hears of it: on a real node, with the steward
// installing the forge's copies of Requests and Lunch and carrying the outcome back.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { raise, until } from "./dev.mjs";

let up, ada, bo, cy, vi;
let count = 0;

before(async () => {
  up = await raise({ port: Number(process.env.MOLTEN_TEST_PORT ?? 18034) });
  await up.join("p-bo", "Bo", "participant");
  await up.join("p-cy", "Cy", "editor");
  await up.join("p-vi", "Vi", "viewer");
  [ada, bo, cy, vi] = ["p-ada", "p-bo", "p-cy", "p-vi"].map((who) => () => up.person(who));
});
after(() => up?.stop());

const everyone = ["p-ada", "p-bo", "p-cy"];
const asks = (over = {}) => ({ kind: "yes_no", title: "Shall we?", body: "", about: "", choices: [], rule: "first", need: 0, voters: [], fallback: "", within: 0, ...over });
const move = (who, id, name, input = {}) => up.move(who(), "Request", id, name, input, up.requests);
const read = async (who, id) => (await up.read(who(), "Request", id, up.requests)).fields;
async function asked(over, who = ada) {
  const id = `r${++count}`;
  const made = await move(who, id, "ask", asks(over));
  assert.equal(made.http, 200, JSON.stringify(made));
  return id;
}
const refused = async (answer, what) => assert.ok((await answer).http >= 400, what);
const said = async (who, id, choice) => assert.equal((await move(who, id, "answer", { choice })).http, 200, `${choice} is taken`);

test("an ask says what kind it is, and each kind has its choices", async () => {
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

test("the first answer settles an ask that wants one, and it stays as it ended", async () => {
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

test("more than half settles it as soon as they are in, and without them it lapses to what its asker said", async () => {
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

test("an ask ends as soon as those still to answer could not make its rule be met", async () => {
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

test("an ask that nobody answers in its time lapses by itself", async () => {
  const id = await asked({ within: 1, fallback: "No", voters: ["p-bo"] });
  assert.ok((await read(ada, id)).due, "it says when its time is over");
  const ended = await until("the ask lapsing", async () => { const now = await read(ada, id); return now.status === "Lapsed" && now; });
  assert.equal(ended.outcome, "No");
  await refused(move(bo, id, "answer", { choice: "Yes" }), "an answer after its time");
});

test("its asker or an admin takes an ask back, and nobody else", async () => {
  const id = await asked({}, bo);
  await refused(move(cy, id, "withdraw"), "an editor taking back another's ask");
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

// ---- Another app asks, and hears

const poll = (who, id, name, input = {}) => up.move(who(), "Poll", id, name, input, up.lunch);
const pollNow = async (id) => (await up.read(ada(), "Poll", id, up.lunch)).fields;

test("an app asks through its import, the request says which app that was, and the app hears the outcome", async () => {
  assert.equal((await poll(ada, "l1", "start", { question: "Where to?", places: ["Tacos", "Ramen"], voters: ["p-ada", "p-bo"], within: 0 })).http, 200);
  await until("the poll being asked", async () => (await pollNow("l1")).status === "Open");
  const request = await read(bo, "l1");
  assert.deepEqual([request.from_app, request.title, request.asker], [up.lunch, "Where to?", null]);
  await said(ada, "l1", "Ramen");
  await said(bo, "l1", "Ramen");
  const ended = await until("the poll hearing the outcome", async () => { const now = await pollNow("l1"); return now.status === "Decided" && now; });
  assert.equal(ended.place, "Ramen");
  await until("the request saying that the app was told", async () => (await read(ada, "l1")).told === "Done");
  await refused(poll(ada, "l1", "decided", { request: "l1", status: "Settled", outcome: "Tacos", about: "" }), "a person saying what was decided");
});

test("an app hears of an ask that lapsed or was taken back, too", async () => {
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

test("whoever started a poll calls it off, which takes its ask back, and nobody else but an admin does", async () => {
  await poll(bo, "l5", "start", { question: "Saturday?", places: ["Tacos", "Ramen"], voters: ["p-ada", "p-bo", "p-cy"], within: 3600 });
  await until("the poll being asked", async () => (await pollNow("l5")).status === "Open");
  await refused(poll(cy, "l5", "cancel"), "somebody else calling it off");
  await refused(move(bo, "l5", "recall"), "a person taking back as the app");
  assert.equal((await poll(bo, "l5", "cancel")).http, 200);
  await until("the ask being taken back", async () => (await read(ada, "l5")).status === "Withdrawn");
  const off = await until("the poll hearing of it", async () => { const now = await pollNow("l5"); return now.status === "Undecided" && now; });
  assert.equal(off.place, "");
  await refused(poll(bo, "l5", "cancel"), "calling off what is over");

  await poll(bo, "l6", "start", { question: "Sunday?", places: ["Tacos", "Ramen"], voters: ["p-ada", "p-bo"], within: 0 });
  await until("the poll being asked", async () => (await pollNow("l6")).status === "Open");
  assert.equal((await poll(ada, "l6", "cancel")).http, 200, "an admin calls off another's poll");
  await until("that poll hearing of it", async () => (await pollNow("l6")).status === "Undecided");
});

test("a poll that Requests would not take is refused where it is started", async () => {
  const long = "x".repeat(61);
  await refused(poll(ada, "l4", "start", { question: "Where to?", places: ["Tacos", long], voters: ["p-ada"], within: 0 }), "a place longer than a choice may be");
  assert.equal((await up.read(ada(), "Poll", "l4", up.lunch)).http, 404, "and no poll is left behind that was never asked");
});

test("the outcome is carried by a role of its own, which the steward has not and which does nothing else", async () => {
  const steward = () => up.stack.token({ subject: "molten-steward", roles: ["steward", "admin"] });
  const courier = () => up.stack.token({ subject: "molten-courier", roles: ["courier"] });
  await refused(poll(steward, "l1", "decided", { request: "l1", status: "Settled", outcome: "Tacos", about: "" }), "the steward saying what was decided");
  await refused(move(steward, "l1", "told", { trouble: "" }), "the steward saying an app was told");
  await refused(poll(courier, "l9", "start", { question: "Where to?", places: ["Tacos", "Ramen"], voters: [], within: 0 }), "the courier asking something");
  await refused(move(courier, "c1", "ask", asks()), "the courier asking people");
  await refused(up.read(courier(), "Forge", "home"), "the courier reading who is in a forge");
});

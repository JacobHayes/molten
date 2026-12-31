// What decide gives for what a provider says, with a stand-in for the provider: no real model is asked.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { standIn } from "../../e2e/decide-standin.mjs";
import * as harness from "../harness/index.mjs";
import { decide, decideFields, providerFor, readCall, registerProvider } from "./index.mjs";

let provider;
let connection;
before(async () => {
  provider = await standIn(0);
  connection = { kind: "native", api: "openai-completions", baseUrl: provider.url, model: "stand-in-chat", decide: "openrouter", secret: "a-key" };
});
after(() => provider.stop());

const questions = {
  urgent: { type: "yes_no", ask: "Does this need somebody today?" },
  kind: { type: "choice", ask: "What is it about?", options: { money: "A bill", home: "The house" } },
  effort: { type: "score", ask: "How much work?", levels: ["None", "Some", "A lot"] },
};

test("a decision provider's answers come back typed, each with how likely it is", async () => {
  const said = await decide(connection, { state: "FINAL NOTICE: pay the bill", questions, model: "stand-in-decider" });
  assert.equal(said.provider, "openrouter");
  assert.equal(said.model, "stand-in-decider-dated", "the model is the one the provider says answered");
  assert.equal(said.asked, "stand-in-decider", "and the name it was asked by is kept beside it");
  assert.equal(said.answers.urgent.answer, "yes");
  assert.equal(said.answers.urgent.probability, 0.97);
  assert.equal(said.answers.kind.answer, "money");
  assert.equal(said.answers.kind.probability, said.answers.kind.probabilities.money);
  assert.equal(said.answers.effort.answer, 1, "a score is the level held most likely");
  assert.equal(said.usage.inputTokens, 40);
  const sent = provider.calls.at(-1);
  assert.equal(sent.key, "Bearer a-key", "it is asked with the connection's own key");
  assert.equal(sent.body.questions.urgent.type, "noul");
});

test("a no is as likely as the provider holds a no to be", async () => {
  const { answers } = await decide(connection, { state: "Newsletter", questions });
  assert.equal(answers.urgent.answer, "no");
  assert.equal(answers.urgent.probability, 0.97);
  assert.equal(answers.urgent.probabilities.yes, 0.03);
});

test("a question the provider refuses is not answered, and is no answer of any kind", async () => {
  const { answers } = await decide(connection, { state: "refuse-this", questions });
  for (const name of Object.keys(questions)) {
    assert.ok(answers[name].not_answered, `${name} says that it was not answered`);
    assert.equal("answer" in answers[name], false);
  }
});

test("a call that fails as a whole throws with the provider's own words", async () => {
  await assert.rejects(decide(connection, { state: "x", questions, model: "no/such-model" }), /does not exist/);
});

test("questions that are not well formed are refused before anybody is asked", async () => {
  const before = provider.calls.length;
  await assert.rejects(decide(connection, { state: "x", questions: {} }));
  await assert.rejects(decide(connection, { state: "x", questions: { q: { type: "essay", ask: "Why?" } } }));
  await assert.rejects(decide(connection, { state: "x", questions: { q: { type: "choice", ask: "Which?", options: ["only"] } } }));
  await assert.rejects(decide(connection, { state: "x", questions: { q: { type: "choice", ask: "Which?", options: ["fine", "it's fine", "also fine"] } } }), (error) => error.message.includes("it's fine") && !error.message.includes("also fine"), "the refusal names the option that is no plain name");
  await assert.rejects(decide(connection, { state: "", questions }));
  assert.equal(provider.calls.length, before);
});

test("a chat model answers with one of the answers asked for and no probability", async () => {
  const said = await decide({ ...connection, decide: "chat" }, { state: "The bins are full", questions }, { harness });
  assert.equal(said.provider, "chat");
  assert.equal(said.model, "stand-in-chat");
  assert.deepEqual(said.answers, { urgent: { answer: "yes" }, kind: { answer: "money" }, effort: { answer: 0 } });
});

test("what a chat model makes up, or cannot say, is not an answer", async () => {
  const asked = { made_up: { type: "choice", ask: "Which?", options: ["a", "b"] }, fine: { type: "yes_no", ask: "Is it?" } };
  const said = await decide({ ...connection, decide: "chat" }, { state: "x", questions: asked }, { harness });
  assert.ok(said.answers.made_up.not_answered);
  assert.equal(said.answers.fine.answer, "yes");
  const none = await decide({ ...connection, decide: "chat" }, { state: "refuse-this", questions: asked }, { harness });
  assert.ok(none.answers.fine.not_answered);
});

test("who answers: the call's provider, else the connection's, else whoever takes the connection, else chat", () => {
  const plain = { kind: "native", api: "openai-completions", baseUrl: "https://example.com/v1", model: "m" };
  assert.equal(providerFor(plain).name, "chat");
  assert.equal(providerFor({ ...plain, baseUrl: "https://openrouter.ai/api/v1" }).name, "openrouter");
  assert.equal(providerFor({ ...plain, decide: "openrouter" }).name, "openrouter");
  assert.equal(providerFor({ ...plain, decide: "openrouter" }, "chat").name, "chat");
  assert.throws(() => providerFor(plain, "nobody"));
});

test("a provider of one's own is one function", async () => {
  registerProvider({ name: "coin", decide: async ({ questions: asked }) => ({ answers: Object.fromEntries(Object.keys(asked).map((name) => [name, { answer: "yes", probability: 0.5 }])), model: "a coin" }) });
  const said = await decide({ kind: "native", decide: "coin" }, { state: "x", questions: { heads: { type: "yes_no", ask: "Heads?" } } });
  assert.deepEqual(said.answers.heads, { answer: "yes", probability: 0.5 });
  assert.equal(said.model, "a coin");
});

test("a provider that is asked too often is asked once more, and no more than that", async () => {
  let calls = 0;
  const busy = (times) => async ({ questions: asked }) => {
    if (++calls <= times) throw Object.assign(new Error("asked too often"), { status: 429, retryAfter: 0.2 });
    return { answers: Object.fromEntries(Object.keys(asked).map((name) => [name, { answer: "no" }])), model: "m" };
  };
  const heads = { heads: { type: "yes_no", ask: "Heads?" } };
  registerProvider({ name: "busy", decide: busy(1) });
  assert.equal((await decide({ kind: "native", decide: "busy" }, { state: "x", questions: heads })).answers.heads.answer, "no");
  assert.equal(calls, 2);
  calls = 0;
  registerProvider({ name: "busy", decide: busy(2) });
  await assert.rejects(decide({ kind: "native", decide: "busy" }, { state: "x", questions: heads }), (error) => error.status === 429);
  assert.equal(calls, 2);
  // Any other failure is said at once.
  calls = 0;
  registerProvider({ name: "busy", decide: async () => { calls++; throw Object.assign(new Error("down"), { status: 503 }); } });
  await assert.rejects(decide({ kind: "native", decide: "busy" }, { state: "x", questions: heads }));
  assert.equal(calls, 1);
});

test("the Decisions API saying it is asked too often is such a failure", async () => {
  const before = provider.calls.length;
  const said = await decide(connection, { state: "busy-once: Newsletter", questions });
  assert.equal(said.answers.urgent.answer, "no");
  assert.equal(provider.calls.length, before + 2);
});

test("a connection may say who answers its decide calls, whatever the harness is", () => {
  const native = decideFields(harness.describeKinds()).find((k) => k.kind === "native");
  assert.ok(native.fields.some((f) => f.name === "decide" && f.values.includes("openrouter") && f.values.includes("chat")));
  assert.ok(native.fields.some((f) => f.name === "decideModel"));
  assert.equal(readCall("What is for dinner?"), null, "what a person asks is no decide call");
  assert.equal(readCall(JSON.stringify({ "quicksilver.decide": 1, state: "x", questions })).state, "x");
});

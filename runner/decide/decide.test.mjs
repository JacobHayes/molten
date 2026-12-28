// What decide gives for what a provider says, with a stand-in for the provider: no real model is asked.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { standIn } from "../../e2e/decide-standin.mjs";
import * as harness from "../harness/index.mjs";
import { decide, providerFor, readCall, registerProvider, withDecide } from "./index.mjs";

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

test("a harness with decide answers a decide call as a run, and leaves every other run to the harness", async () => {
  const inner = { describeKinds: harness.describeKinds, checkConnection: harness.checkConnection, createBackend: () => ({ run: async ({ prompt }) => ({ stopReason: "end_turn", text: `heard ${prompt}` }) }) };
  const backend = withDecide(inner).createBackend(connection);
  assert.equal((await backend.run({ prompt: "What is for dinner?" })).text, "heard What is for dinner?");
  const run = await backend.run({ prompt: JSON.stringify({ "molten.decide": 1, state: "Newsletter", questions }) });
  assert.equal(run.stopReason, "end_turn");
  assert.equal(readCall(run.text).answers.urgent.answer, "no");
  assert.equal(run.usage.inputTokens, 40, "what it used is counted as a run's is");
  const failed = await backend.run({ prompt: JSON.stringify({ "molten.decide": 1, state: "x", questions: {} }) });
  assert.equal(failed.stopReason, "error");
  assert.ok(failed.error);
  const native = withDecide(inner).describeKinds().find((k) => k.kind === "native");
  assert.ok(native.fields.some((f) => f.name === "decide" && f.values.includes("openrouter") && f.values.includes("chat")), "a connection may say who answers its decide calls");
});

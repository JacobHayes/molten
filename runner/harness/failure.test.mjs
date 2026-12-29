// What a provider's refusal comes to, at a provider of our own for each wire API: out of credit, the key refused,
// and asked too often, each from a run, from the check of a connection and from a decide call.
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide } from "../decide/index.mjs";
import { kindOf, providerName, sentence } from "./failure.mjs";
import * as harness from "./index.mjs";
import { bodyOf, serve } from "./testing.mjs";

const { checkConnection, createBackend } = harness;
const PATHS = { "anthropic-messages": "/messages", "openai-responses": "/responses", "openai-completions": "/chat/completions" };

/** Each wire API's own way to say a short answer, for a provider that takes the request after all. */
const ANSWERS = {
  "anthropic-messages": [
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
  ],
  "openai-responses": [{ type: "response.output_text.delta", delta: "ok" }, { type: "response.completed", response: { status: "completed", usage: {} } }],
  "openai-completions": [{ choices: [{ index: 0, delta: { content: "ok" } }] }, { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }],
};

/**
 * A provider that lists its models to anyone, as many do, and answers each question with what `refuse(n)` gives:
 * `{ status, body, headers }` to turn the nth one down, or nothing to answer it.
 */
async function provider(api, refuse) {
  let asked = 0;
  const server = await serve(async (request, response) => {
    if (request.url === "/models") return response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "model-a" }] }));
    if (!/\/(messages|responses|completions)$/.test(request.url)) return response.writeHead(404).end();
    await bodyOf(request);
    const no = refuse(++asked);
    if (no) return response.writeHead(no.status, { "Content-Type": "application/json", ...no.headers }).end(JSON.stringify(no.body));
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(ANSWERS[api].map((data) => `data: ${JSON.stringify(data)}\n\n`).join(""));
  });
  return { ...server, asked: () => asked, connection: { kind: "native", api, baseUrl: server.url, model: "model-a", secret: "key-1" } };
}

// What a provider answers for each kind, as the well-known ones do.
const REFUSALS = {
  no_credit: { status: 402, body: { error: { code: 402, message: "This request requires more credits, or fewer max_tokens. https://example.com/credits req_0123456789" } } },
  key_refused: { status: 401, body: { error: { type: "authentication_error", message: "invalid x-api-key" } } },
  too_many: { status: 429, headers: { "retry-after": "3600" }, body: { error: { type: "rate_limit_error", message: "slow down" } } },
};

for (const api of Object.keys(PATHS)) {
  for (const [kind, refusal] of Object.entries(REFUSALS)) {
    test(`${api}: a provider that answers ${refusal.status} fails a run and a check as ${kind}, in one sentence that is the same for both`, async () => {
      const p = await provider(api, () => refusal);
      try {
        const events = [];
        const run = await createBackend(p.connection).run({ prompt: "hi", onEvent: (event) => events.push(event) });
        assert.equal(run.stopReason, "error");
        assert.equal(run.errorCode, kind);
        assert.equal(run.plain, sentence(kind, "127.0.0.1"));
        assert.equal(events.at(-1).errorCode, kind, "whoever follows the events hears which kind it is too");
        const check = await checkConnection(p.connection);
        assert.deepEqual({ ok: check.ok, code: check.code, plain: check.plain }, { ok: false, code: kind, plain: run.plain });
        assert.ok(check.reason.includes(String(refusal.status)), "the provider's own words are kept, for whoever unfolds them");
        assert.deepEqual(check.models.map((m) => m.id), ["model-a"], "the models it listed are still there to pick from");
        for (const said of [run.plain, check.plain]) assert.ok(!/https?:|req_|\n/.test(said), "the sentence has none of the provider's addresses or ids");
      } finally {
        await p.close();
      }
    });
  }

  test(`${api}: a run asks once more after the short wait the provider names, and not after a long one`, async () => {
    const briefly = { status: 429, headers: { "retry-after": "0.05" }, body: { error: { message: "slow down" } } };
    const once = await provider(api, (n) => (n === 1 ? briefly : null));
    const always = await provider(api, () => briefly);
    const long = await provider(api, () => REFUSALS.too_many);
    try {
      const answered = await createBackend(once.connection).run({ prompt: "hi" });
      assert.deepEqual({ stopReason: answered.stopReason, text: answered.text, asked: once.asked() }, { stopReason: "end_turn", text: "ok", asked: 2 });
      const refused = await createBackend(always.connection).run({ prompt: "hi" });
      assert.deepEqual({ code: refused.errorCode, asked: always.asked() }, { code: "too_many", asked: 2 });
      await createBackend(long.connection).run({ prompt: "hi" });
      assert.equal(long.asked(), 1, "an hour is not waited for");
    } finally {
      await Promise.all([once.close(), always.close(), long.close()]);
    }
  });
}

test("a check that the provider answers is fine, and one that gets no answer in the stream is not said to be refused", async () => {
  const fine = await provider("openai-completions", () => null);
  const silent = await serve(async (request, response) => {
    if (request.url === "/models") return response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [] }));
    response.writeHead(200, { "Content-Type": "text/event-stream" }).end();
  });
  try {
    assert.equal((await checkConnection(fine.connection)).ok, true);
    assert.equal(fine.asked(), 1, "the check asks one question");
    assert.equal((await checkConnection({ ...fine.connection, baseUrl: silent.url })).ok, true);
    // A server that needs no key is asked for its models alone.
    assert.equal((await checkConnection({ ...fine.connection, secret: undefined })).ok, true);
    assert.equal(fine.asked(), 1);
  } finally {
    await Promise.all([fine.close(), silent.close()]);
  }
});

test("a provider's own code tells an empty account from a busy one, whatever status it comes under", () => {
  assert.equal(kindOf(429, { code: "insufficient_quota", message: "You exceeded your current quota, please check your plan and billing details." }), "no_credit");
  assert.equal(kindOf(400, { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." }), "no_credit");
  assert.equal(kindOf(429, { code: "rate_limit_exceeded" }), "too_many");
  assert.equal(kindOf(0, { code: 402, message: "Insufficient credits" }), "no_credit", "an error in the middle of a stream says its status as its code");
  assert.equal(kindOf(0, { code: "rate_limit_exceeded" }), "too_many");
  assert.equal(kindOf(403, { message: "Your input was flagged by moderation" }), null, "a 403 about what was asked is not about the key");
  assert.equal(kindOf(403, { type: "permission_error" }), "key_refused");
  assert.equal(kindOf(400, { message: "max_tokens is too large" }), null);
  assert.equal(kindOf(500, {}), null);
});

test("a provider is called by its name where it has one, and by its host where it has none", () => {
  assert.equal(providerName("https://openrouter.ai/api/v1"), "OpenRouter");
  assert.equal(providerName("https://api.anthropic.com/v1"), "Anthropic");
  assert.equal(providerName("https://llm.example.org/v1"), "llm.example.org");
  assert.equal(providerName(""), "");
  assert.notEqual(providerName("https://notopenrouter.ai/v1"), "OpenRouter");
  for (const kind of ["no_credit", "key_refused", "too_many"]) {
    assert.ok(sentence(kind, "OpenRouter").includes("OpenRouter") && sentence(kind), `${kind} has a sentence with and without a name`);
  }
});

test("a decide call that the provider turns down says which kind it is and the same sentence, from a decision model and from a chat model", async () => {
  const questions = { urgent: { type: "yes_no", ask: "Is it urgent?" } };
  const decisions = await serve(async (request, response) => {
    await bodyOf(request);
    response.writeHead(402, { "Content-Type": "application/json" }).end(JSON.stringify(REFUSALS.no_credit.body));
  });
  const chat = await provider("openai-completions", () => REFUSALS.no_credit);
  try {
    const by = (connection) => decide(connection, { state: "x", questions }, { harness }).then(() => null, (error) => ({ kind: error.kind, plain: error.plain }));
    const expected = { kind: "no_credit", plain: sentence("no_credit", "127.0.0.1") };
    assert.deepEqual(await by({ kind: "native", decide: "openrouter", baseUrl: decisions.url, secret: "key-1" }), expected);
    assert.deepEqual(await by({ ...chat.connection, decide: "chat" }), expected);
    assert.equal(chat.asked(), 1, "an empty account is not asked again");
  } finally {
    await Promise.all([decisions.close(), chat.close()]);
  }
});

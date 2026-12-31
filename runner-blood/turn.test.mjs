// The Blood runner's turns against stand-ins: a provider that streams slowly, and the fake agent of `runner/harness`.
// `node --test runner-blood/` builds the program first. Not part of `mise run test`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { bodyOf, fakeMcp, serve } from "../runner/harness/testing.mjs";
import { ask } from "./testing.mjs";

const agent = join(import.meta.dirname, "../runner/harness/fake-agent.mjs");
const acp = (how = {}) => ({ kind: "acp", command: process.execPath, args: [agent], env: { FAKE_AGENT: JSON.stringify(how) } });
const native = (url) => ({ kind: "native", api: "openai-completions", baseUrl: url, model: "m", secret: "a-key", local: true });
const chunk = (delta, more = {}) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, ...more }] })}\n\n`;
const text = (events) => events.filter((e) => e.type === "text").map((e) => e.text).join("");
/** The processes still running whose command line has `word` in it. */
const running = (word) => spawnSync("pgrep", ["-f", "--", word], { encoding: "utf8" }).stdout.trim();

/** A provider that answers each request with the next of `answers`: functions that write to the response. */
async function provider(...answers) {
  const seen = [];
  const server = await serve(async (request, response) => {
    seen.push({ headers: request.headers, body: await bodyOf(request) });
    response.on("close", () => { seen.closedAt = Date.now(); });
    await answers[seen.length - 1](response);
  });
  return { ...server, seen };
}
const streams = (response) => response.writeHead(200, { "Content-Type": "text/event-stream" });

test("each piece of an answer comes out when the provider sends it", async () => {
  const pieces = ["one ", "two ", "thrée ", "four"];
  const fake = await provider(async (response) => {
    streams(response);
    for (const piece of pieces) { response.write(chunk({ content: piece })); await sleep(300); }
    response.write(chunk({}, { finish_reason: "stop" }));
    const usage = `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 4 } })}\n\ndata: [DONE]\n\n`;
    response.write(usage.slice(0, 20)); await sleep(50); response.end(usage.slice(20));
  });
  try {
    const { events, stop } = await ask(native(fake.url), { system: "Be brief.", prompt: "count" });
    assert.equal(stop.stopReason, "end_turn", stop.error);
    assert.deepEqual([text(events), stop.inputTokens, stop.outputTokens], [pieces.join(""), 5, 4]);
    const at = events.filter((e) => e.type === "text").map((e) => e.ms);
    for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] > 150, `pieces came at ${at}`);
    assert.equal(fake.seen[0].headers.authorization, "Bearer a-key");
  } finally { await fake.close(); }
});

test("a tool that the model asks for is called, and what it says goes back", async () => {
  const mcp = await fakeMcp({ receipt: "receipt-1" });
  const fake = await provider(
    (response) => {
      streams(response).write(chunk({ tool_calls: [{ index: 0, id: "c1", function: { name: "leave_note", arguments: "{\"no" } }] }));
      response.end(chunk({ tool_calls: [{ index: 0, function: { arguments: "te\":\"hi\"}" } }] }) + chunk({}, { finish_reason: "tool_calls" }));
    },
    (response) => streams(response).end(chunk({ content: "kept" }, { finish_reason: "stop" })),
  );
  try {
    const { events, stop } = await ask(native(fake.url), { prompt: "note it", mcpUrl: mcp.url });
    assert.equal(stop.stopReason, "end_turn", stop.error);
    assert.equal(text(events), "kept");
    assert.deepEqual(mcp.calls.map((c) => c.arguments), [{ note: "hi" }]);
    assert.deepEqual(fake.seen[1].body.messages.at(-1), { role: "tool", tool_call_id: "c1", content: "receipt-1" });
  } finally { await fake.close(); await mcp.close(); }
});

test("stopping an answer hangs up on the provider, one that breaks off is a failure, and so is a refusal", async () => {
  const hanging = await provider(async (response) => { streams(response).write(chunk({ content: "a" })); await sleep(10_000, null, { ref: false }); });
  const broken = await provider((response) => { streams(response).write(chunk({ content: "a" }), () => response.destroy()); });
  const refusing = await provider((response) => response.writeHead(429, { "Content-Type": "application/json" }).end("{\"error\":\"slow down\"}"));
  try {
    const from = Date.now();
    assert.equal((await ask(native(hanging.url), { prompt: "x", stopAfterMs: 500 })).stop.stopReason, "cancelled");
    assert.ok(Date.now() - from < 3_000);
    await sleep(100);
    assert.ok(hanging.seen.closedAt);
    assert.equal((await ask(native(broken.url), { prompt: "x" })).stop.stopReason, "error");
    assert.match((await ask(native(refusing.url), { prompt: "x" })).stop.error, /429/);
  } finally { for (const fake of [hanging, broken, refusing]) await fake.close(); }
});

for (const http of [true, false]) {
  test(`an agent program that takes tools over ${http ? "HTTP" : "stdio"} uses Quicksilver's tools and no others`, async () => {
    const mcp = await fakeMcp({ receipt: "receipt-1" });
    try {
      const { events, stop } = await ask(acp({ http, systemPrompt: "override" }), { system: "Be brief.", prompt: "hello", mcpUrl: mcp.url });
      assert.equal(stop.stopReason, "end_turn", stop.error);
      const report = JSON.parse(text(events));
      assert.deepEqual([report.transport, report.quicksilverTool, report.receipt, report.ownTool, report.readFile, report.terminal], [http ? "http" : "stdio", "yes", "receipt-1", "no", "refused", "refused"]);
      assert.deepEqual([report.system, report.cwdFiles, stop.inputTokens], [{ mode: "override", content: [{ type: "text", text: "Be brief." }] }, [], 7]);
      assert.ok(events.some((e) => e.type === "tool_call_update" && e.id === "t1" && e.status === "completed"));
    } finally { await mcp.close(); }
  });
}

test("an agent that hangs, dies or is not signed in ends the turn, and none of its programs is left", async () => {
  const mark = `mark-${process.pid}`;
  const turn = { prompt: "hello" };
  const marked = (how) => { const c = acp(how); c.args.push(mark); return c; };
  assert.equal((await ask(marked({ hang: true }), { ...turn, stopAfterMs: 500 })).stop.stopReason, "cancelled");
  const late = (await ask(marked({ hang: true }), { ...turn, limitMs: 700 })).stop;
  assert.deepEqual([late.stopReason, late.error !== ""], ["error", true]);
  assert.equal((await ask(marked({ die: true }), turn)).stop.stopReason, "error");
  assert.match((await ask(marked({ signedOut: true }), turn)).stop.error, /signed in/);
  // One that takes no notice of being told to stop, and has a child of its own.
  const deaf = { kind: "acp", command: "/bin/sh", args: ["-c", `trap '' TERM; sleep 60.${process.pid} & cat > /dev/null; sleep 60.${process.pid}`, mark] };
  assert.equal((await ask(deaf, { ...turn, limitMs: 300 })).stop.stopReason, "error");
  assert.equal(running(mark), "");
  assert.equal(running(`sleep 60.${process.pid}`), "");
});

test("a program that is not there is said to be", async () => {
  assert.notEqual((await ask({ kind: "acp", command: "/no/such/agent" }, { prompt: "x" })).stop.error, "");
});

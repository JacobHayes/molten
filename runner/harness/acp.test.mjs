// The ACP client against an agent of our own, which reports in its answer what it was let do.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkConnection, createBackend } from "./index.mjs";
import { fakeMcp } from "./testing.mjs";

const agent = join(dirname(fileURLToPath(import.meta.url)), "fake-agent.mjs");
const connection = (how = {}) => ({ kind: "acp", command: process.execPath, args: [agent], env: { FAKE_AGENT: JSON.stringify(how) } });

async function run(how, turn = {}) {
  const mcp = await fakeMcp({ receipt: "receipt-1" });
  const events = [];
  try {
    const result = await createBackend(connection(how)).run({ system: "Be brief.", prompt: "hello", mcpUrl: mcp.url, onEvent: (e) => events.push(e), ...turn });
    return { result, events, mcp, report: result.stopReason === "end_turn" || how.giveUp ? JSON.parse(result.text) : null };
  } finally {
    await mcp.close();
  }
}

test("an agent that takes MCP over HTTP gets the tools' address and may use them", async () => {
  const { result, events, mcp, report } = await run({ http: true });
  assert.equal(result.stopReason, "end_turn");
  assert.equal(report.transport, "http");
  assert.equal(report.receipt, "receipt-1");
  assert.deepEqual(mcp.calls.map((c) => c.arguments), [{ note: "hi" }]);
  assert.deepEqual(result.usage, { inputTokens: 7, outputTokens: 3, totalTokens: 10 });
  const kinds = events.map((e) => e.type);
  for (const kind of ["thought", "text", "tool_call", "tool_call_update", "usage"]) assert.ok(kinds.includes(kind), kind);
  assert.deepEqual(events.at(-1), { type: "stop", stopReason: "end_turn" });
  assert.equal(events.find((e) => e.type === "tool_call").id, "t1");
  assert.equal(events.find((e) => e.type === "tool_call_update" && e.id === "t1").status, "completed");
});

test("what an agent says before and after its tools is told apart, and what it read from a cache counts as what went in", async () => {
  const mcp = await fakeMcp();
  try {
    const result = await createBackend(connection({ chatty: true })).run({ prompt: "hello", mcpUrl: mcp.url });
    assert.deepEqual(result.text.split(/\n+/), ["Looking.", "Done."]);
    assert.equal(result.usage.inputTokens, 127);
    assert.equal(result.usage.outputTokens, 3);
  } finally {
    await mcp.close();
  }
});

test("an agent that takes MCP servers only as commands reaches the same tools through the shim", async () => {
  const { report, mcp } = await run({});
  assert.equal(report.transport, "stdio");
  assert.equal(report.receipt, "receipt-1");
  assert.equal(mcp.calls.length, 1);
});

test("the agent's own tools, files and terminals are refused", async () => {
  const { report } = await run({ http: true });
  assert.equal(report.quicksilverTool, "yes");
  assert.equal(report.ownTool, "no");
  assert.equal(report.readFile, "refused");
  assert.equal(report.terminal, "refused");
});

test("each run works in an empty folder of its own, which is gone afterwards", async () => {
  const first = (await run({ http: true })).report;
  const second = (await run({ http: true })).report;
  assert.deepEqual(first.cwdFiles, []);
  assert.notEqual(first.cwd, second.cwd);
  assert.equal(existsSync(first.cwd), false);
});

test("the system prompt replaces the agent's where it may, is added where it may, and else leads the prompt", async () => {
  const replaced = (await run({ http: true, systemPrompt: "override" })).report;
  assert.equal(replaced.system.mode, "override");
  assert.equal(replaced.system.content[0].text, "Be brief.");
  assert.equal(replaced.prompt, "hello");
  const added = (await run({ http: true, systemPrompt: "append" })).report;
  assert.equal(added.system.mode, "append");
  const none = (await run({ http: true })).report;
  assert.equal(none.system, null);
  assert.ok(none.prompt.startsWith("Be brief."));
  assert.ok(none.prompt.endsWith("hello"));
});

test("earlier turns are folded into the prompt", async () => {
  const { report } = await run({ http: true, systemPrompt: "override" }, { history: [{ role: "user", text: "first-ask" }, { role: "assistant", text: "first-answer" }] });
  assert.ok(report.prompt.indexOf("first-ask") < report.prompt.indexOf("first-answer"));
  assert.ok(report.prompt.endsWith("hello"));
});

test("aborting cancels the prompt", async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 300);
  const { result, events } = await run({ hang: true }, { signal: stop.signal });
  assert.equal(result.stopReason, "cancelled");
  assert.deepEqual(events.at(-1), { type: "stop", stopReason: "cancelled" });
});

test("an agent that is stopped while it starts is ended", { timeout: 20_000 }, async () => {
  const stop = new AbortController();
  setImmediate(() => stop.abort());
  const { result, events } = await run({ hang: true }, { signal: stop.signal });
  assert.equal(result.stopReason, "cancelled");
  assert.deepEqual(events.at(-1), { type: "stop", stopReason: "cancelled" });
});

test("an agent that is not signed in gives an error that says so, and does not throw", async () => {
  const { result } = await run({ signedOut: true });
  assert.equal(result.stopReason, "error");
  assert.equal(result.errorCode, "not_signed_in");
  assert.ok(result.error);
  const check = await checkConnection(connection({ signedOut: true }));
  assert.equal(check.ok, false);
  assert.equal(check.signedIn, false);
  assert.ok(check.reason);
});

test("an agent that dies or cannot be started gives an error", async () => {
  assert.equal((await run({ die: true })).result.stopReason, "error");
  const missing = await createBackend({ kind: "acp", command: "/no/such/command" }).run({ prompt: "hello" });
  assert.equal(missing.stopReason, "error");
  assert.ok(missing.error);
});

test("a turn the agent gave up because its own tool was refused is an error, not a cancel", async () => {
  const { result } = await run({ http: true, giveUp: true });
  assert.equal(result.stopReason, "error");
});

test("checking a connection lists the agent's models, and a model can be chosen", async () => {
  const check = await checkConnection(connection({ http: true }));
  assert.equal(check.ok, true);
  assert.deepEqual(check.models.map((m) => m.id), ["small", "big"]);
  assert.equal(check.model, "small");
  assert.equal((await run({ http: true }, { model: "big" })).report.model, "big");
});

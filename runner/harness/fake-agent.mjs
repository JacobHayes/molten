#!/usr/bin/env node
// A small ACP agent for the tests. What it does on a prompt is set by its argument, or else by FAKE_AGENT, a JSON object:
//   http: say that it takes MCP servers over HTTP      signedOut: refuse sessions as not signed in
//   tellsSystem: false to leave the system prompt out of its report, where a whole one is more than a reply may hold
//   systemPrompt: "override" | "append" | absent       hang: never answer a prompt until cancelled
//   sees: the kinds of content besides text that it says it takes, as ACP's `promptCapabilities`
//   die: exit in the middle of a prompt
//   calls: the tool that it calls in place of `leave_note`, with nothing to say to it
//   chatty: say something before its tools and after them, and count what it read from a cache apart
// On a prompt it calls the tool `leave_note` (or `calls`) of the MCP server it was handed, asks leave for a shell command of
// its own, asks the client to read a file, and says in its answer how each went.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { createInterface } from "node:readline";

const how = JSON.parse(process.argv.slice(2).find((one) => one.startsWith("{")) ?? process.env.FAKE_AGENT ?? "{}");
const waiting = new Map();
let next = 1000;
let session = null;
let cancelled = () => {};

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const ask = (method, params) => new Promise((done) => { const id = next++; waiting.set(id, done); send({ id, method, params }); });
const update = (body) => send({ method: "session/update", params: { sessionId: "s1", update: body } });

/** Call a tool of the MCP server the client handed over, however it was handed over. */
async function callTool(server, name, args) {
  const message = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
  if (server.type === "http") return (await (await fetch(server.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(message) })).json()).result;
  const child = spawn(server.command, server.args, { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n${JSON.stringify(message)}\n`);
  for await (const line of lines) { child.kill(); return JSON.parse(line).result; }
}

async function prompt(params) {
  const said = params.prompt.map((b) => b.text ?? "").join("");
  if (how.die) process.exit(3);
  if (how.hang) return new Promise((done) => { cancelled = () => done({ stopReason: "cancelled" }); });
  update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking" } });
  if (how.chatty) update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Looking." } });
  const report = { prompt: said, blocks: params.prompt, system: how.tellsSystem === false ? undefined : session.systemPrompt ?? null, cwd: session.cwd, cwdFiles: readdirSync(session.cwd), model: session.model ?? "small", transport: session.mcpServers[0]?.type ?? "stdio" };

  update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "quicksilver: leave_note", kind: "other", status: "pending", rawInput: { note: "hi" } });
  const mine = await ask("session/request_permission", { sessionId: "s1", toolCall: { toolCallId: "t1" }, options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
  report.quicksilverTool = mine.result?.outcome?.optionId;
  if (report.quicksilverTool === "yes") {
    const result = await callTool(session.mcpServers[0], how.calls ?? "leave_note", how.calls ? {} : { note: "hi" });
    report.receipt = result.content[0].text;
    update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", rawOutput: result });
  }

  update({ sessionUpdate: "tool_call", toolCallId: "t2", title: "Run id -u", kind: "execute", status: "pending" });
  const shell = await ask("session/request_permission", { sessionId: "s1", toolCall: { toolCallId: "t2", title: "Run id -u", kind: "execute" }, options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
  report.ownTool = shell.result?.outcome?.optionId;
  update({ sessionUpdate: "tool_call_update", toolCallId: "t2", status: "failed" });

  report.readFile = (await ask("fs/read_text_file", { sessionId: "s1", path: "/etc/hostname" })).error ? "refused" : "read";
  report.terminal = (await ask("terminal/create", { sessionId: "s1", command: "id" })).error ? "refused" : "made";

  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: how.chatty ? "Done." : JSON.stringify(report) } });
  update({ sessionUpdate: "usage_update", used: 10, size: 100 });
  if (how.chatty) return { stopReason: "end_turn", usage: { inputTokens: 7, outputTokens: 3, cachedReadTokens: 100, cachedWriteTokens: 20, totalTokens: 130 } };
  return { stopReason: how.giveUp ? "cancelled" : "end_turn", usage: { inputTokens: 7, outputTokens: 3, totalTokens: 10 } };
}

const methods = {
  initialize: (params) => ({
    protocolVersion: 1,
    agentInfo: { name: "fake", version: "0" },
    agentCapabilities: {
      ...(how.sees ? { promptCapabilities: how.sees } : {}),
      mcpCapabilities: { http: how.http === true },
      sessionCapabilities: how.systemPrompt ? { systemPrompt: how.systemPrompt === "override" ? { mode: { override: {} } } : {} } : {},
    },
    _client: params.clientCapabilities,
  }),
  "session/new": (params) => {
    if (how.signedOut) throw { code: -32000, message: "Authentication required" };
    session = params;
    return { sessionId: "s1", configOptions: [{ id: "model", category: "model", type: "select", currentValue: "small", options: [{ value: "small", name: "Small" }, { value: "big", name: "Big" }] }] };
  },
  "session/set_config_option": (params) => { session.model = params.value; return { configOptions: [] }; },
  "session/prompt": prompt,
};

createInterface({ input: process.stdin }).on("line", async (line) => {
  const message = JSON.parse(line);
  if (message.method === undefined) return waiting.get(message.id)?.(message);
  if (message.method === "session/cancel") return cancelled();
  if (message.id === undefined) return;
  try {
    send({ id: message.id, result: await methods[message.method](message.params) });
  } catch (error) {
    send({ id: message.id, error: { code: error.code ?? -32603, message: error.message ?? String(error) } });
  }
});

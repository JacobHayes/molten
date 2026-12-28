#!/usr/bin/env node
// An MCP server over stdin and stdout that only passes messages on: each line is POSTed to the URL given as the
// first argument, and what comes back is written out. For agents that take MCP servers as commands only.
import { createInterface } from "node:readline";

const url = process.argv[2];
const pending = new Set();

async function pass(line) {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  let answer;
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: line });
    const body = await response.text();
    if (body.trim()) answer = JSON.parse(body);
    else if (!response.ok) throw new Error(`the tools answered ${response.status}`);
  } catch (error) {
    answer = { jsonrpc: "2.0", id: message.id ?? null, error: { code: -32000, message: String(error.message ?? error) } };
  }
  // A notification gets no answer, whatever came back.
  if (answer && message.id !== undefined) process.stdout.write(`${JSON.stringify(answer)}\n`);
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (!line.trim()) return;
  const work = pass(line).finally(() => pending.delete(work));
  pending.add(work);
});
lines.on("close", async () => {
  await Promise.all(pending);
  process.exit(0);
});

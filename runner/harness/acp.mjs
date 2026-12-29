// A client for the Agent Client Protocol: JSON-RPC 2.0 over an agent's stdin and stdout, one message a line.
// It runs one prompt in one fresh session and reports what the agent does as plain events.
//
// The client offers the agent no file system and no terminal, and answers a permission request with yes only for
// the tools of the MCP server it handed over.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { partsOf } from "./files.mjs";

const shim = join(dirname(fileURLToPath(import.meta.url)), "mcp-shim.mjs");
/** The name Molten's tools go by in every agent. */
export const MCP_NAME = "molten";
const AUTH_REQUIRED = -32000;

/** Start `command` and talk JSON-RPC with it. `onRequest` answers what the agent asks, `onNotification` hears the rest. */
export function connect({ command, args = [], env, cwd, onRequest = () => undefined, onNotification = () => {} }) {
  const child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  const waiting = new Map();
  let next = 1;
  let buffer = "";
  let complaint = "";
  let over = null;

  const send = (message) => { if (!over && child.stdin.writable) child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`); };
  const fail = (error) => {
    over ??= error;
    for (const { failed } of waiting.values()) failed(over);
    waiting.clear();
  };

  async function hear(message) {
    if (message.method === undefined) {
      const asked = waiting.get(message.id);
      if (!asked) return;
      waiting.delete(message.id);
      if (message.error) asked.failed(Object.assign(new Error(message.error.message ?? "the agent refused"), { code: message.error.code, data: message.error.data }));
      else asked.done(message.result);
    } else if (message.id === undefined) {
      onNotification(message.method, message.params ?? {});
    } else {
      try {
        const result = await onRequest(message.method, message.params ?? {});
        if (result === undefined) send({ id: message.id, error: { code: -32601, message: `this client does not offer ${message.method}` } });
        else send({ id: message.id, result });
      } catch (error) {
        send({ id: message.id, error: { code: -32603, message: String(error.message ?? error) } });
      }
    }
  }

  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; } // An agent that logs to stdout is not speaking to us.
      hear(message);
    }
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { complaint = (complaint + chunk).slice(-2000); });
  child.stdin.on("error", () => {});
  child.on("error", (error) => fail(new Error(`the agent's command could not be started: ${error.message}`)));
  child.on("close", (code) => fail(new Error(`the agent's command ended (${code})${complaint.trim() ? `: ${complaint.trim().slice(-300)}` : ""}`)));

  return {
    request: (method, params) => new Promise((done, failed) => {
      if (over) return failed(over);
      const id = next++;
      waiting.set(id, { done, failed });
      send({ id, method, params });
    }),
    notify: (method, params) => send({ method, params }),
    close: () => {
      fail(new Error("the connection was closed"));
      child.stdin.end();
      child.kill("SIGTERM");
      const hard = setTimeout(() => child.kill("SIGKILL"), 2000);
      hard.unref();
      child.once("close", () => clearTimeout(hard));
    },
  };
}

/** The entry that hands an agent the tools at `mcpUrl`: over HTTP when the agent takes that, else through the shim. */
function mcpServer(mcpUrl, http) {
  if (http) return { type: "http", name: MCP_NAME, url: mcpUrl, headers: [] };
  return { name: MCP_NAME, command: process.execPath, args: [shim, mcpUrl], env: [] };
}

const wordsOf = (content) => (content?.type === "text" ? content.text : "");

/** The most bytes of a picture or a PDF that go to an agent, which makes what is too large for its model smaller itself. */
const SHOWN_MOST = 8 * 1024 * 1024;

/** One part of a prompt (`files.mjs`) as ACP's content: a PDF is a resource with its bytes in it. */
function contentOf(part) {
  if (part.type === "image") return { type: "image", mimeType: part.mime, data: part.data };
  if (part.type === "document") return { type: "resource", resource: { uri: `attachment:///${encodeURIComponent(part.name)}`, mimeType: part.mime, blob: part.data } };
  return { type: "text", text: part.text };
}

/** One `session/update` as the events of this harness. */
function eventsOf(update) {
  switch (update.sessionUpdate) {
    case "agent_message_chunk": return [{ type: "text", text: wordsOf(update.content), ...(update.messageId ? { message: update.messageId } : {}) }];
    case "agent_thought_chunk": return [{ type: "thought", text: wordsOf(update.content) }];
    case "tool_call": return [{ type: "tool_call", id: update.toolCallId, title: update.title ?? "", status: update.status ?? "pending", kind: update.kind, input: update.rawInput }];
    case "tool_call_update": {
      const event = { type: "tool_call_update", id: update.toolCallId };
      if (update.status) event.status = update.status;
      if (update.title) event.title = update.title;
      if (update.rawInput !== undefined && update.rawInput !== null) event.input = update.rawInput;
      if (update.rawOutput !== undefined && update.rawOutput !== null) event.output = update.rawOutput;
      return [event];
    }
    case "usage_update": return [{ type: "usage", used: update.used, size: update.size, ...(update.cost ? { cost: update.cost } : {}) }];
    default: return [];
  }
}

/** The option of a session that picks its model, if the agent has one. */
const modelOption = (session) => (session.configOptions ?? []).find((o) => o.category === "model" || o.id === "model");

/** Why an agent that would not open a session or take a prompt did not, in words for a person. */
function reasonOf(error, profile) {
  if (error.code === AUTH_REQUIRED) return `not signed in: ${profile.signIn ?? "sign in to the agent on this host first"}`;
  return String(error.message ?? error);
}

/**
 * Open a connection and a session as `profile` says. Gives `{ agent, session, init, promptPrefix, close }`.
 * A profile is `{ command, args, env, mcp, signIn, signedIn(status), allowTool(toolCall), prepare({ system, cwd })
 * -> { env, systemDone, cleanup }, sessionParams({ caps }), documents }`; `documents` is true for an agent that
 * hands its model a PDF as it is; `agents.mjs` holds them.
 */
async function open(profile, { system = "", mcpUrl, model, cwd: given, onEvent = () => {}, permit = () => false }) {
  const cwd = given ?? mkdtempSync(join(tmpdir(), "molten-acp-"));
  const made = profile.prepare?.({ system, cwd }) ?? {};
  let agent;
  // A permission request may name a tool call only by its id, so what was said of each call is kept.
  const calls = new Map();
  const close = () => {
    agent?.close();
    made.cleanup?.();
    if (!given) rmSync(cwd, { recursive: true, force: true });
  };
  try {
    agent = connect({
      command: profile.command,
      args: profile.args,
      cwd,
      env: { ...process.env, ...profile.env, ...made.env },
      onNotification: (method, params) => {
        if (method !== "session/update") return;
        const update = params.update ?? {};
        if (update.toolCallId) calls.set(update.toolCallId, { ...calls.get(update.toolCallId), ...update });
        for (const event of eventsOf(update)) onEvent(event);
      },
      onRequest: (method, params) => {
        if (method !== "session/request_permission") return undefined; // No fs/*, no terminal/*.
        const options = params.options ?? [];
        const call = { ...calls.get(params.toolCall?.toolCallId), ...params.toolCall };
        const want = permit(call) ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
        const option = want.map((kind) => options.find((o) => o.kind === kind)).find(Boolean);
        return { outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } };
      },
    });
    const init = await agent.request("initialize", { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "molten", title: "Molten", version: "0" } });
    const caps = init.agentCapabilities ?? {};
    const prompts = caps.sessionCapabilities?.systemPrompt;
    const params = { cwd, mcpServers: mcpUrl ? [mcpServer(mcpUrl, profile.mcp !== "stdio" && caps.mcpCapabilities?.http === true)] : [] };
    // How the system prompt gets in: the agent's own way if `prepare` took care of it, else the protocol's,
    // which replaces the agent's prompt where the agent lets it and adds to it otherwise.
    let promptPrefix = "";
    if (system && !made.systemDone) {
      if (prompts) params.systemPrompt = { mode: prompts.mode?.override ? "override" : "append", content: [{ type: "text", text: system }] };
      else promptPrefix = `${system}\n\n`;
    }
    Object.assign(params, profile.sessionParams?.({ caps }) ?? {});
    const session = await agent.request("session/new", params);
    if (model) {
      const option = modelOption(session);
      if (!option) throw new Error("this agent has no choice of model");
      await agent.request("session/set_config_option", { sessionId: session.sessionId, configId: option.id, value: model });
    }
    return { agent, session, init, promptPrefix, close };
  } catch (error) {
    close();
    throw Object.assign(new Error(reasonOf(error, profile)), { code: error.code });
  }
}

/** Run one prompt with the agent that `profile` describes. Never throws for what the agent or its model does. */
export async function runAcp(profile, { system, prompt, files = [], history = [], mcpUrl, model, cwd, signal, onEvent = () => {} }) {
  let text = "";
  let usage;
  const tell = (event) => {
    if (event.type === "text") text += event.text;
    try { onEvent(event); } catch { /* A listener's fault is not the run's. */ }
  };
  // What the agent says between tools is part of its answer, on lines of its own.
  let afterTool = false;
  const emit = (event) => {
    if (event.type === "tool_call") afterTool = true;
    if (event.type === "text" && event.text) {
      if (afterTool && text && !text.endsWith("\n")) tell({ type: "text", text: "\n\n" });
      afterTool = false;
    }
    tell(event);
  };
  const end = (stopReason, error, code) => {
    const why = { ...(error ? { error } : {}), ...(code === AUTH_REQUIRED ? { errorCode: "not_signed_in" } : {}) };
    emit({ type: "stop", stopReason, ...why });
    return { stopReason, text, usage, ...why };
  };
  if (signal?.aborted) return end("cancelled");
  /** The agent's own tools that it asked to use and was not let. */
  const denied = [];
  let opened;
  try {
    opened = await open(profile, {
      system, mcpUrl, model, cwd, onEvent: emit,
      permit: (call) => {
        const ok = profile.allowTool(call) === true;
        if (!ok) denied.push(call.title || call.kind || "a tool");
        return ok;
      },
    });
  } catch (error) {
    return end("error", error.message, error.code);
  }
  const { agent, session, init, promptPrefix, close } = opened;
  const cancel = () => {
    agent.notify("session/cancel", { sessionId: session.sessionId });
    // An agent that does not stop when told is stopped.
    setTimeout(() => agent.close(), 5000).unref();
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const before = history.length ? `Earlier in this conversation:\n\n${history.map((h) => `${h.role === "user" ? "They asked" : "You answered"}: ${h.text}`).join("\n\n")}\n\nNow they ask:\n\n` : "";
    const can = init.agentCapabilities?.promptCapabilities ?? {};
    const takes = { image: can.image ? SHOWN_MOST : 0, document: can.embeddedContext && profile.documents ? SHOWN_MOST : 0 };
    // The files come with the question, after what was said before it.
    const parts = partsOf(prompt, files, takes);
    if (`${promptPrefix}${before}`) parts[0] = { ...parts[0], text: `${promptPrefix}${before}${parts[0].text}` };
    const said = await agent.request("session/prompt", { sessionId: session.sessionId, prompt: parts.map(contentOf) });
    if (said.usage) {
      // An agent counts what it read from and wrote to a cache apart from the rest of what went in. Here, as with
      // the wire APIs, what went in is all of it.
      usage = { ...said.usage, inputTokens: (said.usage.inputTokens ?? 0) + (said.usage.cachedReadTokens ?? 0) + (said.usage.cachedWriteTokens ?? 0) };
      emit({ type: "usage", ...usage });
    }
    if (signal?.aborted) return end("cancelled");
    // Some agents give the whole turn up when a tool is refused. Nobody cancelled it, so say what happened.
    if (said.stopReason === "cancelled" && denied.length) return end("error", `the agent tried a tool of its own that it may not use here (${denied[0]}), and stopped`);
    return end(said.stopReason ?? "end_turn");
  } catch (error) {
    if (signal?.aborted) return end("cancelled");
    return end("error", reasonOf(error, profile), error.code);
  } finally {
    signal?.removeEventListener("abort", cancel);
    close();
  }
}

/**
 * Whether the agent starts, speaks the protocol and opens a session, and which models it offers.
 * Gives `{ ok, reason, signedIn, models, model, agent }`. It sends no prompt, so it costs nothing.
 */
export async function checkAcp(profile) {
  let opened;
  try {
    opened = await open(profile, {});
  } catch (error) {
    return { ok: false, reason: error.message, ...(error.code === AUTH_REQUIRED ? { signedIn: false } : {}) };
  }
  try {
    const { agent, session, init } = opened;
    const option = modelOption(session);
    const models = (option?.options ?? []).flatMap((o) => o.options ?? [o]).map((o) => ({ id: o.value, name: o.name ?? o.value }));
    const result = { ok: true, agent: init.agentInfo ?? null, models, model: option?.currentValue ?? null };
    // Some agents open a session without a login and say so only when asked.
    if (init.agentCapabilities?.auth?.status) {
      const status = await agent.request("auth/status", {}).catch(() => null);
      if (status && profile.signedIn && !profile.signedIn(status)) return { ok: false, signedIn: false, reason: `not signed in: ${profile.signIn}` };
    }
    return result;
  } finally {
    opened.close();
  }
}

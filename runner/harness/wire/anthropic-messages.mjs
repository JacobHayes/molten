// The Anthropic Messages API, streamed.
import { refusal } from "../failure.mjs";
import { PICTURE_MOST } from "../files.mjs";
import { postForEvents } from "../sse.mjs";

export const defaults = { baseUrl: "https://api.anthropic.com/v1", headers: (secret) => ({ "x-api-key": secret, "anthropic-version": "2023-06-01" }) };

/** The most bytes of one picture and one PDF that go in as they are. */
export const takes = () => ({ image: PICTURE_MOST, document: 20 * 1024 * 1024 });

const STOPS = { end_turn: "end_turn", stop_sequence: "end_turn", max_tokens: "max_tokens", refusal: "refusal", tool_use: "end_turn", pause_turn: "end_turn" };

const image = (p) => ({ type: "image", source: { type: "base64", media_type: p.mime, data: p.data } });
const blockOf = (p) => (p.type === "image" ? image(p) : p.type === "document" ? { type: "document", source: { type: "base64", media_type: p.mime, data: p.data }, title: p.name } : { type: "text", text: p.text });

function toWire(messages) {
  const out = [];
  // Tool results go to the model in one user message, right after the message that asked for them.
  const push = (role, block) => {
    const last = out.at(-1);
    if (last?.role === role) last.content.push(block);
    else out.push({ role, content: [block] });
  };
  for (const m of messages) {
    if (m.role === "tool") push("user", { type: "tool_result", tool_use_id: m.id, content: m.images?.length ? [{ type: "text", text: m.text || "A picture:" }, ...m.images.map(image)] : m.text, is_error: m.isError });
    else if (m.role === "user") for (const part of m.parts ?? [{ type: "text", text: m.text }]) push("user", blockOf(part));
    else if (m.raw) out.push({ role: "assistant", content: m.raw });
    else if (m.text) push("assistant", { type: "text", text: m.text });
  }
  return out;
}

/**
 * One request to the model. Calls `onEvent` with text and thought chunks as they come and gives
 * `{ text, toolCalls: [{ id, name, input }], stopReason, usage, raw }`. Throws when the provider fails.
 */
export async function stream({ baseUrl, headers, model, system, messages, tools, maxTokens = 16000, signal, onEvent }) {
  const body = { model, max_tokens: maxTokens, messages: toWire(messages), stream: true };
  if (system) body.system = system;
  if (tools.length) body.tools = tools.map((t) => ({ name: t.name, description: t.description ?? "", input_schema: t.inputSchema ?? { type: "object" } }));
  const blocks = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  let stopReason = null;
  for await (const { data } of postForEvents(`${baseUrl}/messages`, { headers, body, signal })) {
    if (data.type === "error") throw refusal({ error: data.error, address: baseUrl });
    if (data.type === "message_start") {
      const u = data.message?.usage ?? {};
      usage.inputTokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    } else if (data.type === "content_block_start") {
      blocks[data.index] = { ...data.content_block, json: "" };
    } else if (data.type === "content_block_delta") {
      const block = blocks[data.index];
      const d = data.delta;
      if (d.type === "text_delta") { block.text += d.text; onEvent({ type: "text", text: d.text }); }
      else if (d.type === "thinking_delta") { block.thinking += d.thinking; onEvent({ type: "thought", text: d.thinking }); }
      else if (d.type === "signature_delta") block.signature = d.signature;
      else if (d.type === "input_json_delta") block.json += d.partial_json;
    } else if (data.type === "message_delta") {
      stopReason = data.delta?.stop_reason ?? stopReason;
      usage.outputTokens = data.usage?.output_tokens ?? usage.outputTokens;
    }
  }
  if (stopReason === null) throw new Error("the provider's answer broke off");
  // What the model said goes back to it as it was, with a tool's input as the object it stands for.
  const raw = blocks.filter(Boolean).map(({ json, ...block }) => (block.type === "tool_use" ? { ...block, input: json ? JSON.parse(json) : {} } : block));
  return {
    text: raw.filter((b) => b.type === "text").map((b) => b.text).join(""),
    toolCalls: raw.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, input: b.input })),
    stopReason: STOPS[stopReason] ?? "end_turn",
    usage,
    raw,
  };
}

// The OpenAI Chat Completions API, streamed. Many other providers and local servers speak it too.
import { refusal } from "../failure.mjs";
import { postForEvents } from "../sse.mjs";

export const defaults = { baseUrl: "https://api.openai.com/v1", headers: (secret) => (secret ? { Authorization: `Bearer ${secret}` } : {}) };

const STOPS = { stop: "end_turn", tool_calls: "end_turn", function_call: "end_turn", length: "max_tokens", content_filter: "refusal" };

function toWire(system, messages) {
  const out = system ? [{ role: "system", content: system }] : [];
  for (const m of messages) {
    if (m.role === "tool") out.push({ role: "tool", tool_call_id: m.id, content: m.text });
    else if (m.role === "user") out.push({ role: "user", content: m.text });
    else if (m.raw) out.push(m.raw);
    else if (m.text) out.push({ role: "assistant", content: m.text });
  }
  return out;
}

/** One request to the model. Same contract as the other wire adapters. */
export async function stream({ baseUrl, headers, model, system, messages, tools, signal, onEvent }) {
  const body = { model, messages: toWire(system, messages), stream: true, stream_options: { include_usage: true } };
  if (tools.length) body.tools = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description ?? "", parameters: t.inputSchema ?? { type: "object", properties: {} } } }));
  const calls = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  let text = "";
  let finish = null;
  for await (const { data } of postForEvents(`${baseUrl}/chat/completions`, { headers, body, signal })) {
    if (data.error) throw refusal({ error: data.error, address: baseUrl });
    if (data.usage) Object.assign(usage, { inputTokens: data.usage.prompt_tokens ?? 0, outputTokens: data.usage.completion_tokens ?? 0 });
    const choice = data.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    if (delta.content) { text += delta.content; onEvent({ type: "text", text: delta.content }); }
    const thought = delta.reasoning_content ?? delta.reasoning;
    if (typeof thought === "string" && thought) onEvent({ type: "thought", text: thought });
    for (const part of delta.tool_calls ?? []) {
      const call = (calls[part.index ?? 0] ??= { id: "", name: "", args: "" });
      if (part.id) call.id = part.id;
      if (part.function?.name) call.name += part.function.name;
      if (part.function?.arguments) call.args += part.function.arguments;
    }
    if (choice.finish_reason) finish = choice.finish_reason;
  }
  if (finish === null) throw new Error("the provider's answer broke off");
  const made = calls.filter(Boolean);
  const raw = { role: "assistant", content: text || null };
  if (made.length) raw.tool_calls = made.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args || "{}" } }));
  return {
    text,
    toolCalls: made.map((c) => ({ id: c.id, name: c.name, input: c.args ? JSON.parse(c.args) : {} })),
    stopReason: STOPS[finish] ?? "end_turn",
    usage,
    raw,
  };
}

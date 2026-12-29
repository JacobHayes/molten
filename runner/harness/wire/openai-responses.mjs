// The OpenAI Responses API, streamed. Nothing is stored with the provider: each request carries the whole turn.
import { providerName, refusal } from "../failure.mjs";
import { postForEvents } from "../sse.mjs";

export const defaults = { baseUrl: "https://api.openai.com/v1", headers: (secret) => ({ Authorization: `Bearer ${secret}` }) };

/** The most bytes of one picture and one PDF that go in as they are. A PDF is only sure to be taken by OpenAI itself. */
export const takes = (baseUrl) => ({ image: 8 * 1024 * 1024, document: providerName(baseUrl) === "OpenAI" ? 20 * 1024 * 1024 : 0 });

const image = (p) => ({ type: "input_image", image_url: `data:${p.mime};base64,${p.data}`, detail: "auto" });
const partOf = (p) => (p.type === "image" ? image(p) : p.type === "document" ? { type: "input_file", filename: p.name, file_data: `data:${p.mime};base64,${p.data}` } : { type: "input_text", text: p.text });

function toWire(messages) {
  const out = [];
  for (const m of messages) {
    if (m.role === "tool") out.push({ type: "function_call_output", call_id: m.id, output: m.images?.length ? [{ type: "input_text", text: m.text }, ...m.images.map(image)] : m.text });
    else if (m.role === "user") out.push({ role: "user", content: (m.parts ?? [{ type: "text", text: m.text }]).map(partOf) });
    else if (m.raw) out.push(...m.raw);
    else if (m.text) out.push({ role: "assistant", content: [{ type: "output_text", text: m.text }] });
  }
  return out;
}

/**
 * One request to the model. Same contract as the other wire adapters. `namespace`, when given, groups the tools
 * under that name, which the ChatGPT plan route asks for.
 */
export async function stream({ baseUrl, headers, model, system, messages, tools, namespace, signal, onEvent }) {
  const functions = tools.map((t) => ({ type: "function", name: t.name, description: t.description ?? "", parameters: t.inputSchema ?? { type: "object", properties: {} }, strict: false }));
  const body = { model, input: toWire(messages), stream: true, store: false, include: ["reasoning.encrypted_content"] };
  if (system) body.instructions = system;
  if (functions.length) body.tools = namespace ? [{ type: "namespace", name: namespace, description: "The tools of this place.", tools: functions }] : functions;
  const raw = [];
  let text = "";
  let done = null;
  for await (const { data } of postForEvents(`${baseUrl}/responses`, { headers, body, signal })) {
    if (data.type === "response.output_text.delta") { text += data.delta; onEvent({ type: "text", text: data.delta }); }
    else if (data.type === "response.reasoning_summary_text.delta" || data.type === "response.reasoning_text.delta") onEvent({ type: "thought", text: data.delta });
    else if (data.type === "response.output_item.done") raw.push(data.item);
    else if (data.type === "response.completed" || data.type === "response.incomplete") done = data.response;
    else if (data.type === "response.failed") throw refusal({ error: data.response?.error, address: baseUrl });
    else if (data.type === "error") throw refusal({ error: data.error ?? { message: data.message, code: data.code }, address: baseUrl });
  }
  if (!done) throw new Error("the provider's answer broke off");
  const reason = done.incomplete_details?.reason;
  const refused = raw.some((item) => item.type === "message" && item.content?.some((c) => c.type === "refusal"));
  return {
    text,
    toolCalls: raw.filter((item) => item.type === "function_call").map((item) => ({ id: item.call_id, name: item.name, input: item.arguments ? JSON.parse(item.arguments) : {} })),
    stopReason: reason === "max_output_tokens" ? "max_tokens" : reason === "content_filter" || refused ? "refusal" : "end_turn",
    usage: { inputTokens: done.usage?.input_tokens ?? 0, outputTokens: done.usage?.output_tokens ?? 0 },
    raw,
  };
}

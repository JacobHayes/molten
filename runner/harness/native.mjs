// The harness's own loop: a model is called over one of the wire APIs, the tools it asks for are called at the
// MCP endpoint, and it goes on until the model has no more to ask.
//
// A provider is a wire API, a way to sign requests and a model. A wire adapter is a module with one function,
// `stream`, and may be added with `registerWire`.
import { partsOf } from "./files.mjs";
import { callTool, listTools } from "./mcp.mjs";
import { failure } from "./sse.mjs";
import { aboutFiles, leftOut, remember, SORTS, takesOf } from "./takes.mjs";
import * as anthropicMessages from "./wire/anthropic-messages.mjs";
import * as openaiCompletions from "./wire/openai-completions.mjs";
import * as openaiResponses from "./wire/openai-responses.mjs";

const wires = new Map([
  ["anthropic-messages", anthropicMessages],
  ["openai-responses", openaiResponses],
  ["openai-completions", openaiCompletions],
]);
const MAX_TURNS = 40;
/** How long a run waits before it asks a provider again that said it is asked too often: what the provider names, up to the most, or this. */
const RETRY_S = 2;
const RETRY_MOST_S = 20;
/** The statuses with which a provider says that it does not take what was sent. */
const TURNED_DOWN = new Set([400, 404, 413, 415, 422]);
const turnedDown = (error) => TURNED_DOWN.has(error?.status) || ((!error?.status || error.status >= 500) && aboutFiles(error?.message));

/**
 * Add a wire API. `stream({ baseUrl, headers, model, system, messages, tools, signal, fetch, onEvent, ...options })`
 * makes one request, calls `onEvent` with `{ type: "text" | "thought", text }` as the answer comes, and gives
 * `{ text, toolCalls: [{ id, name, input }], stopReason, usage: { inputTokens, outputTokens }, raw }`. It throws
 * when the provider fails. It sends with the `fetch` it is given, which goes only where a request may go. `messages` are `{ role: "user", text, parts }` (`parts`, where
 * files came with it, is the list that `partsOf` in `files.mjs` gives, `text` included), `{ role: "assistant", text, raw }` (`raw`
 * is what this adapter gave before) and `{ role: "tool", id, name, text, images: [{ mime, data }], isError }`. `defaults` may hold
 * `baseUrl` and `headers(secret)`. What of files goes in as it is, `takes.mjs` says: a wire that is not in its table
 * is given only words, unless the connection's `takes` says more.
 */
export function registerWire(name, { stream, defaults = {} }) {
  if (typeof stream !== "function") throw new Error("a wire adapter needs a stream function");
  wires.set(name, { stream, defaults });
}

export const wireNames = () => [...wires.keys()];

/** What a native connection comes to: where to send, how to sign, and what to send with. `secret` is the key or token to sign with. */
export function providerOf(connection, secret = connection.secret) {
  const wire = wires.get(connection.api);
  if (!wire) throw new Error(`there is no wire API \`${connection.api}\``);
  const baseUrl = String(connection.baseUrl ?? wire.defaults?.baseUrl ?? "").replace(/\/+$/, "");
  if (!baseUrl) throw new Error("a native connection needs a base URL");
  const sign = wire.defaults?.headers ?? ((key) => (key ? { Authorization: `Bearer ${key}` } : {}));
  return {
    stream: wire.stream,
    api: connection.api,
    fetch: connection.fetch ?? fetch,
    set: connection.takes,
    baseUrl,
    headers: { ...sign(secret ?? ""), ...connection.headers },
    model: connection.model,
    maxTurns: connection.maxTurns ?? MAX_TURNS,
    options: { ...(connection.maxTokens ? { maxTokens: connection.maxTokens } : {}), ...(connection.auth === "openai-chatgpt" ? { namespace: "quicksilver" } : {}) },
  };
}

/** The models a provider lists, as `[{ id, name }]`. */
export async function listModels(provider, signal) {
  const response = await (provider.fetch ?? fetch)(`${provider.baseUrl}/models`, { headers: provider.headers, redirect: "error", signal });
  if (!response.ok) throw await failure(response, provider.baseUrl);
  const said = await response.json();
  // The ChatGPT plan route lists `models` by `slug`, and marks those that are meant to be shown.
  if (Array.isArray(said.models)) return said.models.filter((m) => m.visibility === undefined || m.visibility === "list").map((m) => ({ id: m.slug ?? m.id, name: m.display_name ?? m.slug ?? m.id }));
  return (said.data ?? []).map((m) => ({ id: m.id, name: m.display_name ?? m.id }));
}

/** Run one prompt. Never throws for what the provider, the model or a tool does. */
export async function runNative(provider, { system = "", prompt, files = [], history = [], mcpUrl, model, signal, onEvent = () => {} }) {
  let text = "";
  const usage = { inputTokens: 0, outputTokens: 0 };
  /** What this model takes besides text, as far as is known, and what it turned down since. */
  let takes = await takesOf(provider, model ?? provider.model, { ask: files.length > 0, signal });
  let without = [];
  let refusal = "";
  let written = null; // the prompt with its files, kept: they are large and go with every request
  const dressed = (messages) => messages.map((m) => {
    if (m.files?.length) return { ...m, files: undefined, parts: written ??= partsOf(m.text, m.files, takes, { without }) };
    if (m.images?.length && !takes.image) return { ...m, images: [], text: `${m.text}\n(The model that answers here did not take the picture, so you do not see it. Tell the person so plainly.)` };
    return m;
  });
  const sentIn = (messages) => SORTS.filter((sort) => messages.some((m) => m.parts?.some((p) => p.type === sort) || (sort === "image" && m.images?.length)));
  const emit = (event) => { try { onEvent(event); } catch { /* A listener's fault is not the run's. */ } };
  // An error of one of the kinds that `failure.mjs` knows also says which (`errorCode`) and its sentence (`plain`).
  const end = (stopReason, error, kind) => {
    const said = { ...(error ? { error } : {}), ...(kind?.kind ? { errorCode: kind.kind, plain: kind.plain } : {}) };
    emit({ type: "stop", stopReason, ...said });
    return { stopReason, text, usage, ...said };
  };
  // A provider that is asked too often is asked once more in a run, after the wait it names if that is short.
  let waited = false;
  const ask = async (request) => {
    for (;;) {
      let begun = false;
      const messages = dressed(request.messages);
      try {
        const said = await provider.stream({ ...request, as: takes.as, messages, onEvent: (event) => { begun = true; request.onEvent(event); } });
        if (refusal) remember(provider, request.model, without, refusal);
        refusal = "";
        return said;
      } catch (error) {
        // Not every provider says what a model takes. One that turns the question down is asked again without what it
        // did not take: with the words of it, or with a line that says what it was not shown.
        const sent = !begun && !error?.kind && turnedDown(error) && !signal?.aborted ? sentIn(messages) : [];
        if (sent.length > 0) {
          refusal = String(error.message);
          without = [...without, ...leftOut(refusal, sent)];
          takes = { ...takes, ...Object.fromEntries(without.map((sort) => [sort, 0])) };
          written = null;
          continue;
        }
        const wait = error?.retryAfter ?? RETRY_S;
        if (waited || begun || error?.kind !== "too_many" || wait > RETRY_MOST_S || signal?.aborted) throw error;
        waited = true;
        await new Promise((done, stopped) => {
          const timer = setTimeout(done, wait * 1000);
          signal?.addEventListener("abort", () => { clearTimeout(timer); stopped(signal.reason); }, { once: true });
        });
      }
    }
  };
  try {
    signal?.throwIfAborted();
    const tools = mcpUrl ? await listTools(mcpUrl, signal) : [];
    const messages = [...history.map((h) => ({ role: h.role, text: h.text })), { role: "user", text: prompt, files }];
    for (let turn = 0; turn < provider.maxTurns; turn++) {
      const said = await ask({
        baseUrl: provider.baseUrl, headers: provider.headers, model: model ?? provider.model, system, messages, tools, signal, fetch: provider.fetch, ...provider.options,
        onEvent: (event) => { if (event.type === "text") text += event.text; emit(event); },
      });
      for (const note of written?.notes?.splice(0) ?? []) emit({ type: "note", text: note });
      usage.inputTokens += said.usage?.inputTokens ?? 0;
      usage.outputTokens += said.usage?.outputTokens ?? 0;
      emit({ type: "usage", ...usage });
      if (said.toolCalls.length === 0 || said.stopReason !== "end_turn") return end(said.stopReason);
      messages.push({ role: "assistant", text: said.text, raw: said.raw });
      // What the model says before a tool is on lines of its own in `text`. Whoever follows the events can tell
      // it from the answer: it is the text that comes before a `tool_call`.
      if (said.text && !text.endsWith("\n")) { text += "\n\n"; emit({ type: "text", text: "\n\n" }); }
      for (const call of said.toolCalls) {
        emit({ type: "tool_call", id: call.id, title: call.name, status: "in_progress", input: call.input });
        const result = await callTool(mcpUrl, call.name, call.input, signal);
        emit({ type: "tool_call_update", id: call.id, status: result.isError ? "failed" : "completed", output: result.text });
        messages.push({ role: "tool", id: call.id, name: call.name, text: result.text, images: result.images, isError: result.isError });
      }
    }
    return end("max_turn_requests");
  } catch (error) {
    if (signal?.aborted) return end("cancelled");
    return end("error", String(error.message ?? error), error);
  }
}

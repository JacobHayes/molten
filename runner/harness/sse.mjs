// Reading a streamed answer: server-sent events with JSON in them.
import { failure } from "./failure.mjs";

export { failure };

/** POST `body` as JSON and give each event of the stream that comes back as `{ event, data }`, `data` parsed. No
 *  provider sends its callers on, and an address that does would take the question past the check of where it goes.
 *  `fetch` is what sends it, which for an address that a person chose is the one of `outbound.mjs`. */
export async function* postForEvents(url, { headers, body, signal, fetch = globalThis.fetch }) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream", ...headers }, body: JSON.stringify(body), redirect: "error", signal });
  if (!response.ok) throw await failure(response, url);
  const decoder = new TextDecoder();
  let buffer = "";
  const parse = (block) => {
    let event = "";
    const data = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    const text = data.join("\n");
    if (!text || text === "[DONE]") return null;
    try { return { event, data: JSON.parse(text) }; } catch { return null; }
  };
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let end = buffer.search(/\r?\n\r?\n/); end >= 0; end = buffer.search(/\r?\n\r?\n/)) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, "");
      const event = parse(block);
      if (event) yield event;
    }
  }
  const last = parse(buffer);
  if (last) yield last;
}

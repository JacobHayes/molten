// Reading a streamed answer: server-sent events with JSON in them.

/** The error a provider's answer stands for: its own words where it gave some. */
export async function failure(response) {
  const body = await response.text().catch(() => "");
  let said = "";
  try {
    const json = JSON.parse(body);
    said = json.error?.message ?? json.message ?? (typeof json.error === "string" ? json.error : "");
    const code = json.error?.code ?? json.error?.type;
    if (code && typeof code === "string") said = said ? `${said} (${code})` : code;
  } catch { said = body.slice(0, 300); }
  return Object.assign(new Error(said ? `the provider answered ${response.status}: ${said}` : `the provider answered ${response.status}`), { status: response.status });
}

/** POST `body` as JSON and give each event of the stream that comes back as `{ event, data }`, `data` parsed. */
export async function* postForEvents(url, { headers, body, signal }) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream", ...headers }, body: JSON.stringify(body), signal });
  if (!response.ok) throw await failure(response);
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

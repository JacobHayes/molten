// The tools a native model works with: an MCP endpoint that takes plain JSON-RPC over POST.

let next = 1;

async function ask(url, method, params, signal) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: next++, method, params }),
    signal,
  });
  const said = await response.json().catch(() => null);
  if (said?.error) throw new Error(said.error.message ?? "the tools refused");
  if (!response.ok || !said) throw new Error(`the tools answered ${response.status}`);
  return said.result;
}

/** The tools at `url`, as `[{ name, description, inputSchema }]`. */
export async function listTools(url, signal) {
  const tools = [];
  let cursor;
  do {
    const page = await ask(url, "tools/list", cursor ? { cursor } : {}, signal);
    tools.push(...(page.tools ?? []));
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}

/** Call one tool. Gives `{ text, images, isError }`, the images as `{ mime, data }`: a tool that fails says so in its answer and does not throw. */
export async function callTool(url, name, input, signal) {
  try {
    const result = await ask(url, "tools/call", { name, arguments: input }, signal);
    const text = (result.content ?? []).map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
    const images = (result.content ?? []).filter((c) => c.type === "image").map((c) => ({ mime: c.mimeType, data: c.data }));
    return { text, images, isError: result.isError === true };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { text: String(error.message ?? error), isError: true };
  }
}

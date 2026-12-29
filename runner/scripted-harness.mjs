// Stands in for a model that knows what it wants, for the tests: the prompt is JSON, a list of `[tool, arguments]`,
// and each is called in turn. The answer is JSON too: for each call whether it went through and every text it got.
export const describeKinds = () => [{ kind: "native", enabledByDefault: true, title: "Scripted", secret: "optional", usesHostLogin: false, models: "fetched", fields: [{ name: "api", required: true, values: ["openai-completions"] }], note: "For the tests." }];
export const checkConnection = async () => ({ ok: true, models: [], model: null });
export const createBackend = () => ({
  async run({ system = "", prompt, mcpUrl, onEvent = () => {} }) {
    // What is no script was not written by the test: it is said back, with what else the model was told.
    if (!prompt.startsWith("[")) return { stopReason: "end_turn", text: JSON.stringify({ prompt, system: system.slice(-12_000) }), usage: { inputTokens: 1, outputTokens: 1 } };
    const got = [];
    for (const [name, args] of JSON.parse(prompt)) {
      onEvent({ type: "tool_call", id: `call-${got.length}`, title: name, status: "in_progress", input: args });
      const answer = await fetch(mcpUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: got.length, method: "tools/call", params: { name, arguments: args } }) });
      const { result } = await answer.json();
      got.push({ ok: !result.isError, texts: result.content.map((c) => c.text) });
    }
    return { stopReason: "end_turn", text: JSON.stringify(got), usage: { inputTokens: 1, outputTokens: 1 } };
  },
});

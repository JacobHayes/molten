// The harness: one way to have a model answer a prompt with Molten's tools, whichever model or agent it is.
//
// A connection is plain data, `{ kind, ...settings, secret }`. `createBackend(connection).run(...)` runs one
// prompt and reports what happens as events in the words of ACP's `session/update`:
//
//   { type: "text", text, message? }   { type: "thought", text }      (`message`: which message of the agent's, where it says)
//   { type: "tool_call", id, title, status, input }   { type: "tool_call_update", id, status, output }
//   { type: "usage", ... }   { type: "stop", stopReason, error }
//
// The stop reasons are ACP's (`end_turn`, `max_tokens`, `max_turn_requests`, `refusal`, `cancelled`) and `error`.
import { checkAcp, runAcp } from "./acp.mjs";
import { profiles } from "./agents.mjs";
import { listModels, providerOf, runNative, wireNames } from "./native.mjs";
import * as chatgpt from "./openai-chatgpt.mjs";

export { registerWire } from "./native.mjs";
export * as openaiChatGPT from "./openai-chatgpt.mjs";

const wrapped = (title, note, more = {}) => ({
  title,
  fields: [
    { name: "home", required: false, description: "A config folder of its own for the agent, with its own sign-in. Without it the agent uses the sign-in of the OS user that runs Molten." },
    { name: "executable", required: false, description: "The agent's own command, if not the one that comes with the adapter." },
  ],
  secret: "none",
  usesHostLogin: true,
  models: "fetched",
  note,
  ...more,
});

/** What kinds of connection there are and what each needs. `models: "fetched"` means `checkConnection` lists them. */
export function describeKinds() {
  return [
    { kind: "claude-code", enabledByDefault: true, systemPrompt: "replace", ...wrapped("Claude Code", "Claude Code with none of its own tools, settings or memory, on that user's Claude sign-in.") },
    {
      kind: "codex", enabledByDefault: false, systemPrompt: "replace",
      ...wrapped("Codex", "Codex with its shell, web and agent tools off and a read-only sandbox. Its file patch tool cannot be switched off: it cannot write, but it can tell whether a file on the host holds a given line."),
    },
    {
      kind: "acp", enabledByDefault: false, systemPrompt: "agent",
      title: "Any ACP agent",
      fields: [
        { name: "command", required: true, description: "The command that starts the agent." },
        { name: "args", required: false, description: "Its arguments, as a list." },
        { name: "env", required: false, description: "Environment variables for it, as an object." },
        { name: "mcp", required: false, values: ["auto", "stdio"], description: "How the tools are handed over: over HTTP where the agent takes that, or always as a command." },
      ],
      secret: "none", usesHostLogin: true, models: "fetched",
      note: "Runs a command on the host as Molten's OS user. Whether the agent has tools of its own is up to the command: this harness only refuses what the agent asks leave for.",
    },
    {
      kind: "native", enabledByDefault: true, systemPrompt: "replace",
      title: "A model by API",
      fields: [
        { name: "api", required: true, values: wireNames(), description: "The wire API the provider speaks." },
        { name: "baseUrl", required: false, description: "Where the provider is, up to and including the version, as in https://api.openai.com/v1. Needed unless it is the wire API's own provider." },
        { name: "model", required: true, description: "The model's id at the provider." },
        { name: "auth", required: false, values: ["api-key", "openai-chatgpt"], description: "What the secret is: an API key, or the credentials of a ChatGPT sign-in as JSON." },
        { name: "headers", required: false, description: "More headers for each request, as an object." },
        { name: "maxTokens", required: false, description: "The most tokens of one answer, where the wire API asks for a limit." },
        { name: "maxTurns", required: false, description: "The most requests to the model in one run." },
      ],
      secret: "optional", usesHostLogin: false, models: "fetched",
      note: "A local server may need no secret. Anthropic is by API key only.",
    },
  ];
}

const isAcp = (connection) => Object.hasOwn(profiles, connection.kind);

function credentialsOf(connection) {
  try { return JSON.parse(connection.secret); } catch { throw new Error("not signed in: this connection holds no ChatGPT sign-in"); }
}

/**
 * The backend of a connection: `{ run({ system, prompt, history, mcpUrl, model, cwd, signal, onEvent }) }`, which
 * resolves to `{ stopReason, text, usage, error }` and does not throw for what a model, provider or agent does.
 * `onSecret(secret)` is called when a sign-in's credentials were renewed, with the new secret to store.
 */
export function createBackend(connection, { onSecret = () => {} } = {}) {
  if (isAcp(connection)) {
    const profile = profiles[connection.kind](connection);
    return { run: (turn) => runAcp(profile, turn) };
  }
  if (connection.kind !== "native") throw new Error(`there is no kind of connection \`${connection.kind}\``);
  providerOf(connection); // A connection that cannot work says so now.
  let secret = connection.secret;
  // Renewals of one sign-in go one after another, since each spends the token before it.
  let renewing = Promise.resolve();
  const fresh = () => (renewing = renewing.catch(() => {}).then(async () => {
    if (connection.auth !== "openai-chatgpt") return secret;
    const credentials = credentialsOf({ secret });
    if (!chatgpt.stale(credentials)) return credentials.accessToken;
    const renewed = await chatgpt.refresh(credentials, { endpoints: connection.endpoints });
    secret = JSON.stringify(renewed);
    await onSecret(secret);
    return renewed.accessToken;
  }));
  return {
    run: async (turn) => {
      let key;
      try {
        key = await fresh();
      } catch (error) {
        const said = `the sign-in could not be renewed: ${error.message}`;
        try { turn.onEvent?.({ type: "stop", stopReason: "error", error: said }); } catch { /* not the run's fault */ }
        return { stopReason: "error", text: "", usage: undefined, error: said };
      }
      return runNative(providerOf(connection, key), turn);
    },
  };
}

/**
 * Whether a connection works, without spending anything: `{ ok, reason, models: [{ id, name }], model }`.
 * A wrapped agent is started and asked for a session; a native provider is asked for its models.
 */
export async function checkConnection(connection) {
  try {
    if (isAcp(connection)) return await checkAcp(profiles[connection.kind](connection));
    if (connection.kind !== "native") return { ok: false, reason: `there is no kind of connection \`${connection.kind}\`` };
    let key = connection.secret;
    if (connection.auth === "openai-chatgpt") {
      const credentials = credentialsOf(connection);
      if (chatgpt.stale(credentials)) return { ok: false, reason: "the sign-in has to be renewed first" };
      key = credentials.accessToken;
    }
    const models = await listModels(providerOf(connection, key), AbortSignal.timeout(15_000));
    return { ok: true, models, model: connection.model ?? null };
  } catch (error) {
    if (error.status === 401 || error.status === 403) return { ok: false, reason: `the provider did not take the key: ${error.message}` };
    return { ok: false, reason: String(error.message ?? error) };
  }
}

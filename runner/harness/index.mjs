// The harness: one way to have a model answer a prompt with Quicksilver's tools, whichever model or agent it is.
//
// A connection is plain data, `{ kind, ...settings, secret }`, for a provider also `fetch`, which sends what goes there, and for a
// program on a machine `reach`, which opens a channel to it. `createBackend(connection).run(...)` runs one
// prompt and reports what happens as events in the words of ACP's `session/update`:
//
//   { type: "text", text, message? }   { type: "thought", text }      (`message`: which message of the agent's, where it says)
//   { type: "tool_call", id, title, status, input }   { type: "tool_call_update", id, status, output }
//   { type: "usage", ... }   { type: "stop", stopReason, error }
//   { type: "note", text }                                           (what a person should know of a file that did not go in as it is)
//
// Any connection may say in `takes` which files its model takes, `{ pdf: true, audio: false }`, over what is found out about
// it (`takes.mjs`).
//
// The stop reasons are ACP's (`end_turn`, `max_tokens`, `max_turn_requests`, `refusal`, `cancelled`) and `error`.
// An error that is about the provider account also says which kind it is (`errorCode`: `no_credit`, `key_refused`
// or `too_many`) and the one sentence for a person (`plain`): `failure.mjs` reads and words those, for every wire. One whose
// machine cannot be reached has the code `away` (`../machines.mjs`).
import { checkAcp, runAcp } from "./acp.mjs";
import { profiles } from "./agents.mjs";
import { listModels, providerOf, runNative, wireNames } from "./native.mjs";
import * as chatgpt from "./openai-chatgpt.mjs";
import { checkThere, runThere } from "./remote.mjs";
import { shortly, takesOf } from "./takes.mjs";

export { registerWire } from "./native.mjs";
export * as openaiChatGPT from "./openai-chatgpt.mjs";

/**
 * What kinds of connection there are and what each needs. `models: "fetched"` means `checkConnection` lists them. A connection
 * that drives a program where it runs, which a machine does for one of the kind `machine` (`remote.mjs`), is of no kind that anybody
 * makes: `claude-code`, `codex` or `acp` (`agents.mjs`).
 */
export function describeKinds() {
  return [
    {
      kind: "machine", systemPrompt: "replace", title: "Agent program on a machine",
      fields: [
        { name: "command", required: false, description: "For a program that is not in the list: the command that starts it, speaking ACP (the Agent Client Protocol)." },
        { name: "args", required: false, description: "Its arguments, as a list." },
        { name: "env", required: false, description: "Environment variables for it, as an object. Put no key here: it is kept as you type it. A key belongs on the machine itself, where the program signs in." },
        { name: "mcp", required: false, values: ["auto", "stdio"], description: "How such a program is handed the tools: over HTTP where it takes that, or always as a command." },
        { name: "home", required: false, description: "A config folder of its own for Claude Code or Codex on that machine, with its own sign-in. Without it the program uses the sign-in of the user that the machine's program runs as." },
        { name: "executable", required: false, description: "Where Claude Code or Codex is on that machine, if not where it is usually found." },
      ],
      secret: "none", models: "fetched",
      note: "Its own shell, file and web tools are switched off where Quicksilver knows how. It turns down whatever else a program asks leave for.",
    },
    {
      kind: "native", systemPrompt: "replace",
      title: "API key",
      fields: [
        { name: "api", required: true, values: wireNames(), description: "The wire API the provider speaks." },
        { name: "baseUrl", required: false, description: "Where the provider is, up to and including the version, as in https://api.openai.com/v1. Needed unless it is the wire API's own provider." },
        { name: "model", required: false, description: "The model's id at the provider. Without one there is nothing to run, only models to pick from." },
        { name: "auth", required: false, values: ["api-key", "openai-chatgpt"], description: "What the secret is: an API key, or the credentials of a ChatGPT sign-in as JSON." },
        { name: "headers", required: false, description: "More headers for each request, as an object." },
        { name: "maxTokens", required: false, description: "The most tokens of one answer, where the wire API asks for a limit." },
        { name: "maxTurns", required: false, description: "The most requests to the model in one run." },
      ],
      secret: "optional", models: "fetched",
      note: "A local server may need no secret. Anthropic is by API key only.",
    },
  ];
}

/** A check that the provider turned down, in the provider's own words and, where it is of a known kind, in ours. */
function refused(error) {
  const reason = String(error?.message ?? error);
  if (error?.kind) return { ok: false, reason, code: error.kind, plain: error.plain };
  if (error?.status === 401 || error?.status === 403) return { ok: false, reason: `the provider did not take the key: ${reason}` };
  return { ok: false, reason };
}

const isAcp = (connection) => Object.hasOwn(profiles, connection.kind);

function credentialsOf(connection) {
  try { return JSON.parse(connection.secret); } catch { throw new Error("not signed in: this connection holds no ChatGPT sign-in"); }
}

/**
 * The backend of a connection: `{ run({ system, prompt, files, history, mcpUrl, model, cwd, signal, onEvent }) }`,
 * which resolves to `{ stopReason, text, usage, error }` and does not throw for what a model, provider or agent does.
 * `files` are what came with the prompt, each as `look` in `files.mjs` gives it. `onSecret(secret)` is called when a
 * sign-in's credentials were renewed, with the new secret to store.
 */
export function createBackend(connection, { onSecret = () => {} } = {}) {
  if (isAcp(connection)) {
    const profile = profiles[connection.kind](connection);
    return { run: (turn) => runAcp(profile, turn) };
  }
  if (connection.kind === "machine") return { run: (turn) => runThere(connection, turn) };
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

/** How long the one small question of a check may take. A model that is slow to wake is not said to be broken. */
const PROBE_MS = 20_000;

/**
 * Whether a connection works: `{ ok, reason, models: [{ id, name }], model }`. A wrapped agent is started and
 * asked for a session, which spends nothing. A native provider is asked for its models, and then, with a key and
 * a model, one question of a few tokens, sent as a run sends its own: a list of models says nothing about whether
 * the account can pay, and many providers list them for any key. A provider that turns that
 * question down fails the check, with which kind of refusal it is in `code` and its sentence in `plain` where
 * `failure.mjs` knows it. `takes` says which sorts of file its model takes, and who says so (`takes.mjs`).
 */
export async function checkConnection(connection) {
  try {
    if (isAcp(connection)) return await checkAcp(profiles[connection.kind](connection));
    if (connection.kind === "machine") return await checkThere(connection);
    if (connection.kind !== "native") return { ok: false, reason: `there is no kind of connection \`${connection.kind}\`` };
    let key = connection.secret;
    if (connection.auth === "openai-chatgpt") {
      const credentials = credentialsOf(connection);
      if (chatgpt.stale(credentials)) return { ok: false, reason: "the sign-in has to be renewed first" };
      key = credentials.accessToken;
    }
    const provider = providerOf(connection, key);
    const models = await listModels(provider, AbortSignal.timeout(15_000));
    // Whoever signs in is not asked for a model first, and has the first one until they pick.
    const model = connection.model ?? (connection.auth === "openai-chatgpt" ? models[0]?.id : undefined);
    const found = { ok: true, models, model: connection.model ?? null, ...(model ? { takes: shortly(await takesOf(provider, model, { anew: true })) } : {}) };
    if (!key || !connection.model || connection.auth === "openai-chatgpt") return found;
    const asking = AbortSignal.timeout(PROBE_MS);
    try {
      await provider.stream({ baseUrl: provider.baseUrl, headers: provider.headers, model: provider.model, system: "", messages: [{ role: "user", text: "Say ok." }], tools: [], signal: asking, fetch: provider.fetch, ...provider.options, onEvent: () => {} });
    } catch (error) {
      // Only what the provider itself said counts: no answer in time, or one that broke off, is not a refusal.
      if (!error?.status && !error?.kind) return found;
      return { ...refused(error), models };
    }
    return found;
  } catch (error) {
    return refused(error);
  }
}

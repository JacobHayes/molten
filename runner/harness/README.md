# The harness

One way to have a model answer a prompt with Molten's tools, whichever model or agent it is.

```js
import { checkConnection, createBackend, describeKinds } from "./harness/index.mjs";

const backend = createBackend({ kind: "native", api: "openai-completions", baseUrl: "http://127.0.0.1:11434/v1", model: "some-model" });
const { stopReason, text, usage, error } = await backend.run({ system, prompt, files, history, mcpUrl, signal, onEvent });
```

`run` does not throw for what a model, provider or agent does: it resolves with `stopReason: "error"` and `error`.
`onEvent` gets `text`, `thought`, `tool_call`, `tool_call_update`, `usage` and a last `stop`, in the words of ACP's
`session/update`. The model has no tools but those at `mcpUrl`.

## Kinds of connection

| kind | what it is | signs in with |
| --- | --- | --- |
| `native` | Our own loop over a wire API: `anthropic-messages`, `openai-responses`, `openai-completions` | `secret`: an API key, or with `auth: "openai-chatgpt"` the credentials of a ChatGPT sign-in |
| `claude-code` | Claude Code behind `claude-agent-acp` | the Claude sign-in of the OS user, or of `home` (`CLAUDE_CONFIG_DIR`) |
| `codex` | Codex behind `codex-acp` | the Codex sign-in of the OS user, or of `home` (`CODEX_HOME`) |
| `acp` | Any command that speaks ACP: `{ command, args, env }` | whatever that command uses |

An `acp` connection was tried with OpenCode (`{ "command": "opencode", "args": ["acp"] }`, its model and key in
`env`), and `openai-responses` and `anthropic-messages` with OpenRouter as well as their own providers.

`describeKinds()` says what each needs. `checkConnection(connection)` says whether one works and lists its models.
A wrapped agent is started and asked for a session. A `native` connection is asked for its models and then, with a
key and a model, one question of a few tokens, sent as a run sends its own: many providers list their models for
any key, and no list says whether the account can pay.

## Files

`files` are what `look` (`files.mjs`) made of the bytes: each is a picture, a PDF, a text or something that no model
reads, by what is in it and not by what it is called. `partsOf` turns them into what one model is given, by what that
model takes:

| | pictures | a PDF | a picture that a tool answers with |
| --- | --- | --- | --- |
| `anthropic-messages` | yes | the document | yes |
| `openai-responses` | yes | the file at OpenAI itself, its words elsewhere | yes |
| `openai-completions` | yes | the file at OpenAI itself, its words elsewhere | yes, in a message after it |
| `claude-code` | yes | the document | yes |
| `codex` | yes | its words | yes |
| `acp` | if the agent says it takes them | its words | as the agent does it |

Nothing says beforehand whether a model behind a provider sees pictures. If one turns a request down before it
began, `native.mjs` asks again with the words of the PDFs, and then without the pictures, and has the model tell the person.
Text goes in as text everywhere.

## What a provider's refusal comes to

`failure.mjs` is the one place that reads a provider's status and its own error codes, for every wire API and for
decide calls, and the one place that words what a person is told:

| kind | from | the sentence |
| --- | --- | --- |
| `no_credit` | 402; OpenAI's `insufficient_quota` under a 429; Anthropic's "credit balance is too low" under a 400 | The provider account at OpenRouter is out of credit. |
| `key_refused` | 401; a 403 that is not about what was asked | OpenRouter refused the key. |
| `too_many` | 429, `rate_limit_*` | OpenRouter is getting too many requests right now. Try again in a moment. |
| `plan_limit` | `subscription_sharing_usage_*` of a ChatGPT sign-in | The ChatGPT plan has reached its limit for now. Its limits are at chatgpt.com/settings/usage. |

The provider is called by its name where it has one, and else by its host. A run that fails this way resolves with
`errorCode` (the kind) and `plain` (the sentence) beside `error` (the provider's own words, for the log);
`checkConnection` answers `code` and `plain` beside `reason`; and an error that `decide` throws has `kind` and
`plain`. So a run's reply, a decide call's `not_decided` and the line under "Does not work" in Settings are the
same sentence. A run asks a provider that said `too_many` once more, after the wait the provider names
(`Retry-After`, `retry-after-ms`, "try again in 1.2s") if that is 20 seconds or less, or after 2 seconds if it
names none.

A custom provider is a `native` connection with its own `baseUrl`. A custom wire API is one function, added with
`registerWire(name, { stream, defaults })`; `native.mjs` says what it takes and gives.

## How a wrapped agent is held to Molten's tools

The ACP client (`acp.mjs`) offers no file system and no terminal, starts each run in an empty folder of its own, and
answers a permission request with yes only for Molten's tools. Each agent's own tools are switched off in
`agents.mjs`:

- **Claude Code**: `tools: []`, `settingSources: []`, `strictMcpConfig`, `persistSession: false`, auto memory off, and
  the system prompt replaced. Its only tools are Molten's.
- **Codex**: shell, web search, image, plan, sub-agent, app, plugin and hook features off, the user's own MCP servers
  disabled, a read-only sandbox, no transcript, and the base instructions replaced. Codex still gives the model a
  bare JavaScript `exec` (no files, network or processes), a clock, MCP resource listing, and `apply_patch`. A patch
  cannot write: it asks leave, which is refused. But a patch that does not match fails before it asks, so the model
  can find out whether a file on the host holds a given line. For that reason `codex` is not enabled by default.
- **Any ACP agent**: nothing can be switched off from here, so it is not enabled by default.

`hostPrograms()` (`programs.mjs`) says which of the programs that Molten knows by name are on this machine and, where a
file tells, whether they are signed in. It starts none of them. To have Molten offer another, add a line to its list.

The adapters are pinned in `package.json`. Each brings its agent's own binary, which `executable` overrides. A
released `molten` has neither agent in it: it uses the `claude` or `codex` that is on its PATH. The adapter of
Claude Code may not be passed on by others, so it is fetched from npm the first time it is wanted, by the checksums in
`package-lock.json` (`fetched-adapter.mjs`), and kept in Molten's cache.

## Sign in with ChatGPT

`openaiChatGPT` holds the steps of OpenAI's sign-in for open-source and locally hosted apps: `beginSignIn`,
`finishSignIn`, `refresh`. Nothing is kept here; the caller stores the credentials as the
connection's `secret` (JSON), and `createBackend(connection, { onSecret })` renews them when due. OpenAI sends the
browser back to `http://127.0.0.1:<port>/auth/callback` only, which is the machine the browser runs on.
[`runner/signins.mjs`](../signins.mjs) listens there and takes the address from the person where that is another
machine, all of it over the connection's record. `fake-openai.mjs` stands in for OpenAI in the checks. There is no Anthropic sign-in here and there will not be one: Anthropic is by API key, or Claude Code.

## Tests

`node --test runner/harness/`. They use `fake-agent.mjs` (an ACP agent) and `testing.mjs` (an MCP endpoint) and
no real model. `failure.test.mjs` has a provider of its own turn each wire API down in each of the three ways.

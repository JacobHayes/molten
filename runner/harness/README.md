# The harness

One way to have a model answer a prompt with Quicksilver's tools, whichever model or agent it is.

```js
import { checkConnection, createBackend, describeKinds } from "./harness/index.mjs";

const backend = createBackend({ kind: "native", api: "openai-completions", baseUrl: "http://127.0.0.1:11434/v1", model: "some-model" });
const { stopReason, text, usage, error } = await backend.run({ system, prompt, files, history, mcpUrl, signal, onEvent });
```

`run` does not throw for what a model, provider or agent does: it resolves with `stopReason: "error"` and `error`.
`onEvent` gets `text`, `thought`, `tool_call`, `tool_call_update`, `usage` and a last `stop`, in the words of ACP's
`session/update`, and `note` for what a person should know of their files. The model has no tools but those at `mcpUrl`.

## Kinds of connection

| kind | what it is | signs in with |
| --- | --- | --- |
| `native` | Our own loop over a wire API: `anthropic-messages`, `openai-responses`, `openai-completions` | `secret`: an API key, or with `auth: "openai-chatgpt"` the credentials of a ChatGPT sign-in |
| `machine` | One of the programs below, or a command, on a machine of the forge (`remote.mjs`, [docs/machines.md](../../docs/machines.md)). It is what a person connects, and the three below are what a machine makes of it | the sign-in that the program has there |
| `claude-code` | Claude Code behind `claude-agent-acp` | the Claude sign-in of the OS user, or of `home` (`CLAUDE_CONFIG_DIR`) |
| `codex` | Codex behind `codex-acp` | the Codex sign-in of the OS user, or of `home` (`CODEX_HOME`) |
| `acp` | Any command that speaks ACP: `{ command, args }` | the sign-in that the command has there |

A program signs in by itself, on the machine that it runs on. Quicksilver keeps no key for one and hands it none, and no
variables either: what it needs is set on the machine, where whoever starts the machine's program sets it.

An `acp` connection was tried with OpenCode (`{ "command": "opencode", "args": ["acp"] }`, its model and key set on the
machine), and `openai-responses` and `anthropic-messages` with OpenRouter as well as their own providers.

`describeKinds()` says what each needs. `checkConnection(connection)` says whether one works and lists its models.
A wrapped agent is started and asked for a session. A `native` connection is asked for its models and then, with a
key and a model, one question of a few tokens, sent as a run sends its own: many providers list their models for
any key, and no list says whether the account can pay.

## Files

`files` are what `look` (`files.mjs`) made of the bytes: a picture, a PDF, an office document, sound, video, a zip, a
text, or something that no model reads, by what is in it and not by what it is called. `partsOf` turns them into what
one model is given. A model gets each file as it is where it takes that, and what can be had of it as text where not
(`extract.mjs`: the words of a PDF, of Word, Excel, PowerPoint, OpenDocument and RTF, the list of a zip, and the
pages of a scanned PDF as pictures).

What a model takes, `takes.mjs` finds out, each word over the one before:

1. The table `WAYS` in it, by wire API and provider, with the page each row was checked against and the date.
   Where nothing is known, a sort is a yes: it is tried.
2. What the provider or the agent says itself. An ACP agent says it when it starts. Of a model, asked once an hour:

   | who says | where | of |
   | --- | --- | --- |
   | Anthropic | `GET /v1/models/{id}`, `capabilities` | pictures, PDFs |
   | OpenRouter, llama.cpp | `/models`, `architecture.input_modalities` | pictures, sound, video, and PDFs or files at OpenRouter |
   | a ChatGPT plan | `/models`, `input_modalities` | pictures, sound |
   | Mistral, Moonshot, Fireworks | `/models` | pictures, and video at Moonshot |
   | xAI | `/language-models`, `input_modalities` | pictures |
   | Ollama, LM Studio | `/api/show`, `/api/v1/models` | pictures, and sound at Ollama |
   | OpenAI, Google, Groq, vLLM | nowhere | |

3. What the model turned down in the last hour. If a request with files is refused before it began, and the refusal
   is not about something else, `native.mjs` and `acp.mjs` ask again once without what the refusal names, or without
   all but the pictures if it names nothing, and then without any.
4. What the owner of the connection says: `takes: { pdf: false }`, set under "Files it takes" in Settings.

The model is told of every file it does not see as it is, and `onEvent` gets a `note` for the person of every one that
was left out or turned down. `checkConnection` answers `takes`, with who said so of each.

Of the wrapped agents, Claude Code's adapter makes a PDF a document for the model and drops office files without a
word, and Codex's writes any embedded file into the prompt in base64. So Codex is given the words of a PDF. Another
ACP agent (`acp`) has files that it does not take in the prompt put in `files/` of its empty folder, and gets links to
them, which every ACP agent takes.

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

## How a wrapped agent is held to Quicksilver's tools

The ACP client (`acp.mjs`) offers no file system and no terminal, starts each run in an empty folder of its own, and
answers a permission request with yes only for Quicksilver's tools. Each agent's own tools are switched off in
`agents.mjs`:

- **Claude Code**: `tools: []`, `settingSources: []`, `strictMcpConfig`, `persistSession: false`, auto memory off, and
  the system prompt replaced. Its only tools are Quicksilver's.
- **Codex**: shell, web search, image, plan, sub-agent, app, plugin and hook features off, the user's own MCP servers
  disabled, a read-only sandbox, no transcript, and the base instructions replaced. Codex still gives the model a
  bare JavaScript `exec` (no files, network or processes), a clock, MCP resource listing, and `apply_patch`. A patch
  cannot write: it asks leave, which is refused. But a patch that does not match fails before it asks, so the model
  can find out whether a file on the host holds a given line. Quicksilver runs it on machines only, where that is a file of the machine of whoever connected it.
- **Any ACP agent**: nothing can be switched off from here.

`programsHere()` (`programs.mjs`) says which of the programs that Quicksilver knows by name are on this machine and,
where a file tells, whether they are signed in. It starts none of them. To have Quicksilver offer another, add a line to
its list.

The adapters are pinned in `package.json`. Each brings its agent's own binary, which `executable` overrides. A
released `quicksilver` has neither agent in it: it uses the `claude` or `codex` that is on its PATH. The adapter of
Claude Code may not be passed on by others, so it is fetched from npm the first time it is wanted, by the checksums in
`package-lock.json` (`fetched-adapter.mjs`), and kept in Quicksilver's cache.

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

# The runner, tried in Blood

A prototype of `runner/` in Blood 0.0.25. It is not part of the product: nothing starts it and no release has
it, though `mise run test` runs its tests, so that it keeps up with the rest. It is here to answer one question: can the part of Molten that runs models be written
in Blood? It was written in JavaScript because Blood was thought to lack two things, talking to a child process while it
runs and reading an HTTP answer while it arrives. Blood has both, and they work.

## Running it

Needs what the repository needs: `mise install`, `npm ci`, and the kernel built.

    cd runner-blood && blood build -o /tmp/runner-blood      # about 5 seconds
    node --test runner-blood/                                # builds it, then 13 tests in about 10 seconds
    node runner-blood/real-agent.mjs claude-code             # one real turn, on your own login (or `codex`)
    /tmp/runner-blood get https://example.com/               # is this site's certificate taken?

`loop.test.mjs` starts a whole Molten in a temporary folder on ports 18080 to 18083 (`MOLTEN_TEST_PORT` names
others). `serve` takes the same settings from the environment as `runner/main.mjs`; the test shows them.
`ask <connection> <turn>` runs one turn without Molten and prints what comes. It takes both on the command line, where
other users of the machine can read them, so give it no real key.

## What it does

- **`wire.blood`**: asks a model over the OpenAI Chat Completions API, hears the answer as it is written, and
  calls the tools the model asks for.
- **`acp.blood`**: runs an agent program as a child process and speaks the Agent Client Protocol with it. It allows
  Molten's tools and refuses the agent's own, and ends the program and all it started.
- **`gate.blood`**: a small local server for each run that stands between the model and the kernel's tools. It adds
  the token, which the model never sees, and keeps the run to its apps.
- **`loop.blood`**: follows the kernel, takes up runs, writes the answer into the run while it grows, and ends the run.
  Up to four runs go on at once, two for one forge and one for one conversation.

## What was found by running it

| | |
|---|---|
| Answers arrive as they are sent | Yes, over plain HTTP and over TLS |
| TLS to real sites | OpenAI, Anthropic, Mistral, Groq, Google and GitHub all answer. An unknown issuer, a wrong name and an expired certificate are each refused |
| Paid model APIs | Not tried: this machine has no key for one. The answers came from a stand-in |
| Real agent programs | Claude Code and Codex each answered with a tool call, and stopped when told to. Claude Code also did a whole run through the kernel |
| Stopping | A stopped run hangs up on the model at once. An agent that ignores being told to stop is ended with its children |
| Several runs at once | Two side by side, each on threads of its own. Four is the limit it has, and was not tried |
| Memory | 7 MB with two runs going on. The JavaScript runner takes about 90 MB for the same |
| Size | One file of 2.8 MB that needs only the C library |

## What Blood lacks or makes awkward

- **It cannot open the sealed keys of today.** A browser seals a provider's key with RSA, and Blood has no RSA
  decryption. So the prototype uses connections without a key, and agent programs. The way out is to seal with X25519
  instead: a key sealed by Node's WebCrypto that way was opened by Blood in a trial. Existing connections
  would have to be entered again.
- **It cannot read most PDFs.** Its `pdf` package read our own test file and none of four real ones: it refuses the
  kinds of font that nearly every program embeds.
- **TLS is unaudited and 1.3 only.** A provider that has only TLS 1.2 cannot be reached. The certificates to trust come from
  the system's list, with no setting for others.
- **One bug can end every run.** An index out of range or a number that overflows ends the whole process, not the one run. A
  JavaScript error ends one run.
- **No modules at run time.** Providers of decide calls are JavaScript files that the runner loads by name
  (`MOLTEN_DECIDE_PROVIDERS`). They would have to become programs or addresses.
- **Smaller things.** The compiler makes you say what threads share, which took most of the fixing here and is worth it. An
  HTTP error status is not a failure and has to be looked at. JSON whose shape varies takes helpers (`json.blood`).

Resizing pictures works in Blood (`image`), but `runner/` does not do that today. Passing tool calls on was
expected to be hard and was not.

## How much would port

The prototype is about 1,250 lines and covers the middle of `runner/`, which has about 3,460 without tests. What it
leaves out:

- the rules for building, changing and deleting apps, and for putting a refused move to the forge's people;
- shared threads, files, jobs on machines, decide calls, and signing in with ChatGPT;
- two of three model APIs, checking a connection, and Codex in the loop (it works by itself).

All of it is ordinary code over parts that were shown to work, but for PDFs and loadable providers. Checking an OpenAI
sign-in needs Blood's `jwt` package, which was not tried.

## Recommendation

**Port it, but as one piece of work, and leave PDF reading in a small JavaScript helper.** Two things come first:
change how keys are sealed to X25519, and accept unaudited TLS for people's provider keys.

- For: the hard parts work, it takes a tenth of the memory, and what threads share and which errors can happen are
  checked by the compiler.
- Against: nobody using Molten would notice. Node stays anyway, for the steward and the agents' adapters. Until the
  switch, every change to the runner has to be made twice, so it should not be done in halves or while the runner still
  changes every day.

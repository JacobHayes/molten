# Decide

Decide is one small call beside [model runs](model-runs.md): some state and a few typed questions go in, and an
answer to each comes back, with how likely the provider holds it to be if it says.

```js
const { answers, provider, model, asked } = await quicksilver.decide({
  state: "From the landlord: the water is off tomorrow 9 to 11. Rent is due on the 1st as usual.",
  questions: {
    urgent: { type: "yes_no", ask: "Does the reader have to do something about this today or tomorrow?" },
    kind:   { type: "choice", ask: "What is this about?", options: { money: "A bill or a payment", home: "The house, repairs, utilities" } },
    effort: { type: "score", ask: "How much work does it ask for?", levels: ["None", "A few minutes", "An hour or more"] },
  },
});

answers.urgent   // { answer: "yes", probability: 0.88, probabilities: { yes: 0.88, no: 0.12 } }
answers.kind     // { answer: "home", probability: 0.89, probabilities: { money: 0.1, home: 0.89 } }
answers.effort   // { answer: 0, probability: 0.92, probabilities: { 0: 0.92, 1: 0.08, 2: 0 } }
```

That is the whole primitive. It has no thresholds, no "not sure" band, no fallback, no voting and no opinion on
which model is right for you. Those are the caller's, and the [Triage app](../templates/triage) shows one way: each
person has a cut-off of their own, an answer that is sure enough sorts a message, and anything else is that
person's call.

## The call

| | |
|---|---|
| `state` | What is judged: text, or anything that is JSON. |
| `questions` | 1 to 20 of them by name. A name is letters, digits and `_`. |
| `provider`, `model` | Optional: ask another provider or model than the connection's own. |

A question is one of three types, each with `ask`, the question in words:

| type | also takes | `answer` |
|---|---|---|
| `yes_no` | `yes` and `no`: what each means, if that needs saying | `"yes"` or `"no"` |
| `choice` | `options`: a list of names, or `{ name: "what it means" }`, 2 to 20 | one of the names |
| `score` | `levels`: 2 to 10 descriptions, lowest first | the level's place in the list, from 0 |

An option's name is 1 to 40 characters of letters, digits, space, `.`, `_` and `-`, and starts with a letter or a
digit: it is what comes back as `answer`, so keep it a short word (`money`, `not sure`). Wording that is longer or
has other marks in it (`it's fine`) goes in the `{ name: "what it means" }` form, as the meaning of a plain name.

Each question gets one of two things back:

- `{ answer, probability?, probabilities? }`. `probability` is how likely the provider holds the answer it gave to
  be, from 0 to 1. `probabilities` has every answer it could have given. Both are there only when the provider
  gives them: a chat model does not.
- `{ not_answered: "<why>" }`: the provider refused, said nothing, or said something that was not one of the
  answers asked for.

Beside `answers` come `provider`, `model` and `asked`. `model` is what the provider says answered, which is often
a dated name (`liquid/d1.3-20261210`). `asked` is the name it was asked by (`liquid/d1.3`): show that one, and
pass it as `model` to ask the same one again.

**Not answered is never a no.** Neither is a call that fails. If the answer gates something, treat both as "ask a
person".

The call rejects with `{ code, why }` when it fails as a whole: no provider is connected, the provider is down,
the model does not exist, the questions are not well formed. State and questions together may come to 8000
characters. An author sees two codes:

| `code` | When |
|---|---|
| `too_long` | State and questions come to more than 8000 characters. The page is told before any run is made, so nothing was asked or paid for. |
| `not_decided` | Everything else. `why` starts with "Nothing was decided: " and then says what went wrong: no connection, a model the provider does not have, a question that is not well formed. |

`why` is written for a person and is fit to show as it is. A move that the page is not let make (a viewer asking)
rejects as any refused move does, with the node's own code.

Questions in one call do not see each other's answers. A `choice` always picks one of its options, so if "none of
these" is possible, make it an option. Decision models are good at reading and judging and poor at sums, counting
and dates.

## Who answers

A decide call is asked with a provider connection, the same ones model runs use, picked the same way and paid for
by the same person. A provider of decide calls is what turns the call into requests with that connection. Two come
with Quicksilver:

- **`openrouter`**: [OpenRouter's Decisions API](https://openrouter.ai/docs/guides/features/decisions), which has
  some fifty decision models behind one shape and gives a probability with each answer. It answers for a
  connection to OpenRouter without anything being set. It asks `liquid/d1.3` unless told otherwise.
- **`chat`**: any chat model, asked once for one of the allowed answers. No probability. It answers for every
  other connection, so decide works with whatever is connected.

A connection may say otherwise, under "More settings" when it is made or under "Questions from apps" on the
connection afterwards:

- **Questions from apps are answered by** (`decide`): a provider by name.
- **Model for questions from apps** (`decideModel`): the model that provider asks.

So a person who wants Jev, or Luna, or a chat model with no probabilities, says so once on their connection. A
call may still name a `provider` or a `model` of its own, as Triage does for whoever types one in. Its box
offers the models the page can know of: the connection's own (`quicksilver.agent.status()` gives `checked.model`) and
the ones that have answered messages there. The shell does not hand a page the list of models a connection found,
so any other name is typed.

Measured for Quicksilver in December 2026, on about a hundred made-up items and thirteen set-ups of models: on plain
sorting and gating every one of them, chat models included, was right 97 to 100 times in a hundred, and on the
hard items 77 to 98. What a decision model adds is a probability that can be used (its mistakes sit where it says
it is not sure), the same answer each time, about half the wait, and many questions for the price of one. A chat
model's own word for how sure it is was of no use as a cut-off, which is why the `chat` provider gives none.

## Adding a provider

A provider is a name and one function:

```js
// my-decider.mjs
export default {
  name: "mine",
  // Optional: whether this provider is the one for a connection that names none.
  handles: (connection) => false,
  async decide({ connection, state, questions, model, signal, chat }) {
    // connection: { kind, baseUrl, model, secret, fetch, ... } as the harness takes it. `secret` only names the key
    //   (`Authorization: Bearer ${connection.secret}`), and `connection.fetch` has it written in, for the address
    //   of the connection alone. With any other `fetch` the provider gets the name.
    // questions: checked, each { type, ask, options | levels }
    // chat(system, prompt): the connection's own chat model, answering in text, if that helps
    return {
      answers: { urgent: { answer: "yes", probability: 0.9 }, kind: { not_answered: "refused" } },
      model: "what answered",
      asked: "the name to ask it by again, if that is another",
      usage: { inputTokens: 120, outputTokens: 0 },
    };
  },
};
```

Start Quicksilver with `QUICKSILVER_DECIDE_PROVIDERS=/path/to/my-decider.mjs` (several with commas between). The
provider is then offered on every connection under "Questions from apps are answered by", by its bare name (`mine`)
beside the two that come with Quicksilver, and a call can pick it for itself with `provider: "mine"`. Throw when the
whole call fails. Whatever comes back is held to the questions: an answer that is not one of those asked for becomes
`not_answered`, and a probability outside 0 to 1 is dropped.

Anything that speaks OpenRouter's shape at `<base address>/decisions` needs no code: connect it as a model by API
and pick `openrouter` as who answers.

`runner/decide/` has the two that come with Quicksilver, each about fifty lines.

## How it travels

A decide call travels as a model run. `quicksilver.decide` asks for a run in the thread `quicksilver.decide` whose text
is `{"quicksilver.decide":1,"state":…,"questions":…}`. The runner knows it by that text and answers it itself, apart
from the runs that are chats: it checks that its user is in the forge, picks their connection as for any run, asks the
provider and writes `{"quicksilver.decide":1,"answers":…,"provider":…,"model":…}` as the run's reply. There is no agent
in it: no guide, no tools, no history and no thread. Decide calls have a turn of their own, four at a time (`QUICKSILVER_DECIDES`), so one never
waits behind a run and no run behind one. So a decide call is refused, paid for, counted on the forge and readable by
its user exactly as a run is, and there is nothing new in Quicksilver's own automaton or in the shell.

A provider that says it is asked too often is asked once more after a moment: a provider throws an error with
`status: 429` for that (and `retryAfter` in seconds, if it knows), as `openrouter` does. Any other failure fails
the call at once.

Because the call is a run, it goes on when the page that asked is reloaded, and the page that comes back can
find it: Triage keeps which message it is asking about for the browser tab (`quicksilver.keep`), and after a reload
looks among its person's runs in the thread `quicksilver.decide` (`quicksilver.agent.watch`) for the one about that
message, waits for it and writes its answer down. It asks again only if there is no such run.

Without a page it is the same run: `Run.start` with that text, then read `reply`
([model-runs.md](model-runs.md#without-a-page)).

What that costs: each call is a `Run` record that stays, and 8000 characters is a run's limit and not a
provider's. A record or a kind of run of its own would lift both without changing the call.

From a move, a timer or another app there is no decide yet: a page asks, and writes down what came back with a
move of its own, as the viewer. That keeps what a model said advisory: it can sort, suggest and prefill, and what
changes is still what the person's role lets them change.

## Checks

`node --test runner/decide/` asks a stand-in provider. `node e2e/decide.mjs` runs Triage in a browser against the
same stand-in, and with `QUICKSILVER_DECIDE_LIVE=1` against OpenRouter itself. `node templates/triage/e2e.mjs` is Triage
with two people and a slow stand-in: a reload while a message is asked about, and two who call at once. The live run reads the key file in its
own process and spends a fraction of a cent, so it is for a person to run: an agent session that may not read key
files cannot, and the stand-in run is all it has checked.

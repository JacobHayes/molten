# Requests

Requests ([`templates/requests`](../templates/requests)) is an app that a forge installs from a template: something asked
of people, that settles by a rule, and whose outcome goes back to whoever asked. A person asks from its page.
Another app asks by sending it a move, and hears the outcome as a move of its own.
[`templates/lunch`](../templates/lunch) is a demo that does: a poll that asks where to eat.

## For people

- **The page** has a button that opens the form that asks, then what waits for you, each request with its answers as
  buttons: one tap answers. Below are what is still open (yours, and what was asked of others) and what came of
  those that ended, each with who said what; an open request also says who it still waits on. What is wrong with an
  request is said beside the field it is about before anything is sent, and a question near its 120 characters
  shows how many it has.
- **An open request** shows its choices, and how many said each, to people who are not asked; says what it falls
  back to; and keeps words that are half written, as the form keeps a half-written request, over a reload and a trip
  to another app. Open requests are ordered by what runs out first, then the newest. Taking back a request that people
  have answered is confirmed on its card.
- **A request that ended** says why: decided, taken back, or lapsed because its time ran out or because those asked
  could no longer agree (`reason`), and who never answered.
- **Somebody who was asked by name and left the forge** is not waited for. The request counts its rule among the
  rest and those who had answered, says that one who was asked has left, and settles, or lapses, if that is all
  it waited for.
- **An approval that is no longer needed** (the automation it was for changed, or an admin said yes on the
  automation's own page) leaves every inbox by itself and is listed under what came of them as such.
- **A request from an app** names the app, as a link back to the very record that asked
  (`quicksilver.navigate({ app: from_app, at: on_id })`), and, where the app says so, whose move there set it off.
- **A request or an answer that an agent gave** for somebody says so, and which agent: "Bo's agent Claude Code", or
  "Ada's agent in Chores" for the forge's own. Answering again yourself takes the place of what your agent said.
- **An approval of a move** (`perform`) shows the one move exactly as the app that asked will make it: record
  type and move, which record (by the title its requester gives it, with its id below), in which app, and what it is
  given. Asked of a role, it is shown only to those
  who hold that role or more, and to whoever asked.
- A request of nobody by name does not wait for its own requester: it is under "Still open" for her, where she may
  still answer it.
- **The inbox.** Installing Requests fills the forge's inbox slot ([shell.md](shell.md)) if nothing else has it:
  an Inbox button on the bar of every screen, with the count of what waits for you, that opens the same widget
  over the page.
- **The widget** `waiting` is what the inbox shows, and it is the first tile on the home screen: how many requests wait for you, and as many of the first as there is room for, each with how it is decided and how long it
  waits. One of two choices is answered there: the tap is held for four seconds,
  in which "Undo" takes it back, and then sent. An approval, or anything longer, opens the page.
- Everyone in the forge reads every request of the forge. Participants, editors and admins ask and answer; a viewer
  reads. A request is taken back by whoever asked it, or by an admin.

## A request

| Field | What it is |
| --- | --- |
| `kind` | `approve` (Approve or Decline, of one exact thing), `perform` (Approve or Decline, of one exact move: below), `yes_no`, `pick` (one of 2 to 8 `choices`) or `text` (words) |
| `title`, `body` | The question, and more to say |
| `about` | The exact thing an approval is of. It is kept as asked, never changes, is shown beside the buttons, and goes back with the outcome, so that what was approved can be held against what is then done |
| `rule`, `need` | `first`: the first answer. `count`: `need` answers that agree. `majority`: more than half of those asked agree. `everyone`: all of them agree |
| `voters` | Who is asked, as ids of people. Empty is anyone in the forge who may answer; `majority` and `everyone` need names |
| `role` | Optional, in place of `voters`: `participant`, `editor` or `admin`. Whoever holds that role or more in the forge at the moment they answer may answer, so an admin who joins later counts and one who was demoted does not. The node judges it: the policy lets a participant answer only a request of participants, an editor one of editors or less |
| `within` | Seconds until it lapses by itself, up to 30 days. 0 is no deadline |
| `fallback` | The outcome if it lapses: one of its choices or nothing, and for `text` any words |

It ends as `Settled`, with the answer that met the rule as its `outcome`; as `Lapsed`, with `fallback`, when its
time ran out (`reason: "time"`) or, among people asked by name, those still to answer could no longer make any
choice meet the rule (two of three already disagree under `everyone`: `reason: "unreachable"`); or as
`Withdrawn` (`reason: "changed"` where the app whose move it approved had it taken back: below). A refusal of
`ask` or `raise` says the one thing that is wrong. While it is open,
somebody who answered may answer again. A request in words counts answers and compares none: under `first` the
outcome is the words, and under the other rules it is empty and the answers are on the record.

## What `ask` takes

A person asks with `Request.ask`, from the page or through `quicksilver.requests.raise(input)` in another app's page,
which the shell passes to `ask` as given and answers with `{ id }`:

```json
{ "kind": "yes_no", "title": "Bins out tonight?", "body": "", "about": "", "choices": [], "rule": "first",
  "need": 0, "voters": [], "fallback": "", "within": 86400 }
```

Those ten are always given. Eight more are optional and left out of most requests:

| Input | What it is |
| --- | --- |
| `role` | The role that is asked, as above. With it `voters` is empty |
| `app`, `record`, `id`, `move`, `input` | Only with `kind: "perform"`, and then the first four are needed: the one move this is an approval of. `app` is the name of the app of this forge that the move is in, `record` its record type, `id` the record, `move` the move, and `input` what the move is given, as the text of its JSON. `about` stays empty: Requests writes it |
| `record_title` | Only with `perform`: what that record is called, in 120 characters at most, for whoever answers to read. It is the requester's word: the id is what counts, it is shown as well, and `about` holds only the id. |
| `on_move` | Only with `perform`: the move on that same record of that app which hears how it ended, as an app that asks with `raise` names one |

### An approval of a move

A `perform` is an approval that carries one exact move. Whoever answers reads it as it will be made. **Requests
makes no move in another app.** When the request ends, the courier tells `on_move` on `record('id')` of `app`, as it
tells any app that asked, and that app makes the move itself if it was approved.

What the app is told in `about` is one line that Requests writes and the requester cannot:
`<who> <record>('<id>').<move> <input>`, where `<who>` is `admin approves`, `editor approves`,
`participant approves`, or `those asked approve` for a request without a role. The hearing move holds it against
what it expects, so that an approval by people who were not meant to give it, or of another move, or of the
record as it was before a change, counts for nothing. Automations does this: its page asks

```js
quicksilver.requests.raise({ kind: "perform", title: 'Let "Tidy" reach the whole forge?', body: "...", about: "",
  choices: [], rule: "first", need: 0, voters: [], fallback: "", within: 604800,
  role: "admin", app: me.app, record: "Automation", id, record_title: "Tidy", move: "approve", input: '{"rev":3}',
  on_move: "decided" })
```

and `Automation.decided` approves only on `about == format("admin approves Automation('{}').approve {}\"rev\":{}{}", [as_text(ctx.own_id()), "{", as_text(self.rev), "}"])`,
where `rev` counts up with every change of the automation. In the records it is a `Perform` with
`act_record`, `act_id`, `act_title`, `act_move` and `act_input` set, and `from_app` the app.

An app takes back an approval of its move that is of something else by now, without importing Requests: it
keeps a record that says so, and the courier makes `Request.recalled` (which only the role `courier` may). The
request ends `Withdrawn` with `reason: "changed"`, and nobody is told an outcome. Automations does this whenever an
automation with an open request is changed, approved or declined on its own page, or removed
([automations.md](automations.md), "The yes").

## Who has left

`majority` and `everyone` are counted among people asked by name, and an app's records do not say who is in its
forge. The courier reads the forge's people, so it says: for every open request with names it keeps `gone` (who of
`voters` is not in the forge) true with the move `Request.recount { gone }`, when the request is made and whenever
somebody joins or leaves. Requests then counts the rule among those who stay and those who answered before they
left: two of three have said yes under `everyone` and the third leaves, and it settles; the only person asked
leaves, and it lapses (`reason: "unreachable"`). Somebody who comes back is waited for again.

## From another app

```blood
@temper.import(alias: "requests", automaton: "requests", moves: ["Request.raise"])
@temper.statement("permit itself on Poll moves [asked, not_asked]")     // what the app hears of its own asking
@temper.statement("permit role(courier) on Poll moves [decided]")      // and "courier" among the app's roles

temper.send_app(requests, Request, temper.id(Request, as_text(ctx.own_id())), "raise", {
    kind: "pick", title: question, body: "", about: "", choices: places, rule: "majority", need: 0, voters: voters,
    fallback: "", within: 3600, on_record: "Poll", on_id: as_text(ctx.own_id()), on_move: "decided",
}, applied: "asked", failed: "not_asked")

@temper.action
pub fn decided(mut self, request: String, status: String, outcome: String, about: String, ctx: temper.Context) { ... }
```

- `permit itself` is the app that says it and no other: that is who makes the moves that hear of its own sending.
- `requests` is the Requests app of the same forge. A source names the apps of its own forge by their names there,
  and has no way to name another forge's, so a request never leaves its forge.
- `raise` is for apps alone and takes the ten inputs every `ask` takes and the move that is to hear the outcome,
  and optionally `role`, and for a `perform` the move it is an approval of: `record`, `id`, `move`, `input`,
  one of the app's own, and `record_title`. The request
  notes which app sent it (`from_app`), as the node says it (`ctx.sender_automaton()`), so an app cannot ask in
  another's name.
- Who set it off, and by which agent, the app does not say: the node carries it with the message. Requests keeps it
  as `raised_by` (`ctx.origin_user()`) and `requester_agent` (`ctx.origin_agent()`) and shows it: "from Lunch, by Bo's
  agent Claude Code". It gives nobody a right: such a request is still taken back by its app or by an admin. An app
  that sends an input which `raise` does not take is refused.
- `failed` is made if the forge has no Requests app or it would not take the request. Give that move an input
  `why: String` (and `code: String` if it helps) and the node hands it the reason: Requests refuses each mistake
  in its own sentence, so the app can keep it and its page can show it. Lunch's `not_asked` does.
- The app takes its own request back with `temper.send_app(requests, Request, <the same id>, "recall", {}, applied: ..., failed: ...)`,
  with `"Request.recall"` among the import's `moves`. Its hearing move then gets the status `Withdrawn`. Lunch's
  `cancel` is the example.
- When the request ends, Quicksilver's courier makes `on_move` on `on_record('on_id')` of the app that asked, and of no
  other, with `{ request, status, outcome, about }`: the request's id, `Settled`, `Lapsed` or `Withdrawn`, the
  outcome, and the exact thing again. A hearing move that takes `reason: Option<String>` can also be given why
  a request lapsed, `"time"` or `"unreachable"`, which the request keeps in `reason`; without it both arrive as
  `Lapsed` alike. Nobody has to have a page open. The request then says `told: Done`, or
  `Failed` with the refusal in `trouble`, which its line under "What came of them" shows.
- How far an open request is, the app's page reads from the shell, since it reads no records but its own:
  `quicksilver.requests.watch(id, fn)` (or `state(id)`) gives `{ status, outcome, answered, asked, waiting }`
  ([shell.md](shell.md)). Lunch shows it on each open poll, "2 of 3 answered, waiting for Bo", and makes the
  button "Answer in Requests" for whoever it waits for.

### Why the outcome comes by the courier

An automaton sends only to automatons its source names, so Requests cannot answer an app it did not know when it
was written. Listening (`@temper.subscribe`) would work without anything in between, and is capped by the kernel
at 16 listeners for one record type. So an app whose records name a move to be told says which record type in its
source (`@quicksilver.tells("Request")`, above `@temper.automaton`), and the courier (`steward/courier.mjs`, which runs beside the steward) makes
those moves: once each, only to an app of the same forge, again later if the node could not be reached. For the
same reason it is the courier that says who left the forge (above). It has a
token of its own with the one role `courier`, so an app that lets that role make its hearing move lets in nothing
else: not the steward, which may deploy and give grants, and nobody of the forge. Any app that keeps the fields
that file lists can be answered the same way. An app is told only by one that its source sends to. An app that the forge itself
uses for something (automations) is also told by the one that it uses for requests, which an admin chose
([building-apps.md](building-apps.md)). So no other app can say that something was approved.

## Who answers

Voters are people. A model that votes would be one more move beside `answer`, for whoever runs models: it adds to
`answers` and goes through the same check of the rule (`winner`). Nothing else in the app knows who an answer is
from.

An agent asks and answers as the person it acts for, with the role that person has. The record keeps its name as
the node says it (`claude-code@<key id>` for one with a key, `<app>-agent` for the forge's own):
`requester_agent` on what an agent asked, and `answer_agents`, from a person's id to the agent that gave the answer that
stands for them. Both are empty for what people did themselves. On a request
that an app raised, `requester_agent` is the agent of `raised_by`, as the node says it.

## Not there yet

- A person's `perform` names the move that hears of it, so a hearing move that the courier may make should check
  what it is told (the request's id, or `about` as above) and not take any outcome as its own.

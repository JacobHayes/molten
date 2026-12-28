# Requests

Requests ([`apps/requests`](../apps/requests)) is an app that a forge installs from the catalog: something asked
of people, that settles by a rule, and whose outcome goes back to whoever asked. A person asks from its page.
Another app asks by sending it a move, and hears the outcome as a move of its own.
[`apps/lunch`](../apps/lunch) is a demo that does: a poll that asks where to eat.

## For people

- **The page** has a button that opens the form that asks, then what waits for you, each ask with its answers as
  buttons: one tap answers. Below are what is still open (yours, and what was asked of others) and what was
  decided, each with who said what; an open ask also says who it still waits on. What is wrong with an ask is
  said beside the field it is about before anything is sent.
- An ask of nobody by name does not wait for its own asker: it is under "Still open" for her, where she may
  still answer it.
- **The inbox.** Installing Requests fills the forge's inbox slot ([shell.md](shell.md)) if nothing else has it:
  an Inbox button on the bar of every screen, with the count of what waits for you, that opens the same widget
  over the page.
- **The widget** `waiting` is what the inbox shows, and while it fills the inbox it is not a tile on the home
  screen as well: how many asks wait for you, and the first three, each with how it is decided and how long it
  waits. One of two choices is answered there: the tap is held for four seconds,
  in which "Undo" takes it back, and then sent. An approval, or anything longer, opens the page.
- Everyone in the forge reads every ask of the forge. Participants, editors and admins ask and answer; a viewer
  reads. An ask is taken back by whoever asked it, or by an admin.

## An ask

| Field | What it is |
| --- | --- |
| `kind` | `approve` (Approve or Decline, of one exact thing), `yes_no`, `pick` (one of 2 to 8 `choices`) or `text` (words) |
| `title`, `body` | The question, and more to say |
| `about` | The exact thing an approval is of. It is kept as asked, never changes, is shown beside the buttons, and goes back with the outcome, so that what was approved can be held against what is then done |
| `rule`, `need` | `first`: the first answer. `count`: `need` answers that agree. `majority`: more than half of those asked agree. `everyone`: all of them agree |
| `voters` | Who is asked, as ids of people. Empty is anyone in the forge who may answer; `majority` and `everyone` need names |
| `within` | Seconds until it lapses by itself, up to 30 days. 0 is no deadline |
| `fallback` | The outcome if it lapses: one of its choices or nothing, and for `text` any words |

It ends as `Settled`, with the answer that met the rule as its `outcome`; as `Lapsed`, with `fallback`, when its
time ran out or, among people asked by name, those still to answer could no longer make any choice meet the rule
(two of three already disagree under `everyone`); or as `Withdrawn`. A refusal of `ask` or `raise` says the one
thing that is wrong. While it is open,
somebody who answered may answer again. An ask in words counts answers and compares none: under `first` the
outcome is the words, and under the other rules it is empty and the answers are on the record.

## From another app

```blood
@temper.import(alias: "requests", automaton: "requests", moves: ["Request.raise"])
@temper.statement("permit automaton on Poll moves [asked, not_asked]")
@temper.statement("permit role(courier) on Poll moves [decided]")      // and "courier" among the app's roles

temper.send_app(requests, Request, temper.id(Request, as_text(ctx.own_id())), "raise", {
    kind: "pick", title: question, body: "", about: "", choices: places, rule: "majority", need: 0, voters: voters,
    fallback: "", within: 3600, on_record: "Poll", on_id: as_text(ctx.own_id()), on_move: "decided",
}, applied: "asked", failed: "not_asked")

@temper.action
pub fn decided(mut self, request: String, status: String, outcome: String, about: String, ctx: temper.Context) { ... }
```

- The app names the Requests app of its own forge. A forge's copy of a template is called `<template>_<forge id>`,
  so an app that an agent builds in a forge writes `automaton: "requests_<forge id>"`. A template writes
  `requests`, and the steward writes the forge's name into each copy when it installs or updates one (the same
  for `@temper.subscribe`, and for any template that names another).
- `raise` is for apps alone and takes what `ask` takes, and the move that is to hear the outcome. The request
  notes which app sent it (`from_app`), as the node says it (`ctx.sender_automaton()`), so an app cannot ask in
  another's name. The person whose move set it off is not known over there: send their id in `voters` or in the
  text if it matters.
- `failed` is made if the forge has no Requests app or it would not take the ask.
- When the request ends, Molten's courier makes `on_move` on `on_record('on_id')` of the app that asked, and of no
  other, with `{ request, status, outcome, about }`: the request's id, `Settled`, `Lapsed` or `Withdrawn`, the
  outcome, and the exact thing again. Nobody has to have a page open. The request then says `told: Done`, or
  `Failed` with the refusal in `trouble`, which its line under "What was decided" shows.

### Why the outcome comes by the courier

An automaton sends only to automatons its source names, so Requests cannot answer an app it did not know when it
was written. Listening (`@temper.subscribe`) would work without anything in between, and is capped by the kernel
at 16 listeners for one record type. So a template whose records name a move to be told says which record type in
`app.json` (`"tells": "Request"`), and the courier (`steward/courier.mjs`, which runs beside the steward) makes
those moves: once each, only to an app of the same forge, again later if the node could not be reached. It has a
token of its own with the one role `courier`, so an app that lets that role make its hearing move lets in nothing
else: not the steward, which may deploy and give grants, and nobody of the forge. Any app that keeps the fields
that file lists can be answered the same way.

## Who answers

Voters are people. A model that votes would be one more move beside `answer`, for whoever runs models: it adds to
`answers` and goes through the same check of the rule (`winner`). Nothing else in the app knows who an answer is
from.

## Not there yet

- Somebody who leaves the forge stays among those an open ask was asked of. `majority` and `everyone` then wait
  for the deadline, or for the ask to be taken back.
- Any app on the install may send `raise` to a forge's Requests. Only the forge's people read or answer it, and
  only an app of the same forge is told the outcome.

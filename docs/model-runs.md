# Model runs

A model run is how anything in Quicksilver has a model do something: the default Agent app, an app an agent built for
you, or one you write. It is a record, `Run`, in Quicksilver's own automaton (`quicksilver_system`). A page asks for one
through the bridge; the runner takes it up, has a model work on it, and writes what happens back to the record as
moves. The page watches the record. There is no other channel, so a run looks the same from a page, a script or
another agent.

This is version 1 of the contract. `quicksilver.agent` and the fields below only grow within a version.

## From a page

```js
const run = await quicksilver.agent.run({ text: "Sort these by who is free", thread: "main" });
const stop = quicksilver.agent.watch("main", (runs) => draw(runs));   // oldest first, again on each change
const { connected, payer, title, mine, wide } = await quicksilver.agent.status();

const chat = await quicksilver.agent.chat.open();                   // a chat to share
await quicksilver.agent.chat.share(chat.id, { readers: ["<person id>"], users: ["<person id>"] });
await quicksilver.agent.run({ text: "And by weekday?", thread: chat.id });           // its owner
// Somebody the owner let into it says that they mean the owner's chat, and not one of their own:
await quicksilver.agent.run({ text: "And by weekday?", thread: chat.id, shared: true });
```

`quicksilver.agent.run({ text, thread, shared, wide, brief, files, connection })`

- `text`: the person's message, up to 8000 characters.
- `thread`: ties runs into one chat. Any name of the page's own choosing gives each person a private
  chat of that name. The id of a chat made with `quicksilver.agent.chat.open()` gives one that can be shared.
- `shared`: `true` says that the chat is one that somebody else keeps and let the user into. Only then does its
  owner pay for the run and read it. Without it a run in the name of somebody else's chat is the user's own, since
  anybody may open a chat under any name.
- `wide`: `false` (the default) gives the agent the app the message came from and nothing else. `true` gives it every app of
  the forge that is in use and lets it build new ones, as the user. That is only allowed for an app that an admin of
  the forge has trusted to act forge-wide (`Forge.trust`, or the yes given when a template was installed). Otherwise
  the run fails and says so.
- `brief`: up to 4000 characters that tell the model about its task, after what Quicksilver tells every agent.
- `files`: up to ten files that go to the model with the message ([Files](#files)).
- `connection`: the id of a model connection that this one run goes to, in place of the one the user's runs go to. A run whose
  model did not answer (its machine is away, its account is out of credit) has the user's other connections in
  `fields.others`, as `{ id, title }`, for a page to offer. Nothing goes to another model by itself.

The page does not say which app or forge it is, or who the user is. The shell fills those in: the app is the one the
frame was made for, and the user is whoever is signed in.

## Files

```js
const file = await quicksilver.agent.attach(input.files[0], { onProgress: (sent, of) => {} });   // kept, and nobody else's yet
await quicksilver.agent.run({ text: "What is wrong here?", thread: "main", files: [file] });
await quicksilver.agent.run({ text: "And in this one?", thread: "main", files: [{ thing: "Recipe", id: row.id }] });
const blob = await quicksilver.agent.file(run.fields.files[0]);                                    // to show one again
```

A file in `files` is one of two things:

- What `quicksilver.agent.attach` answered with. The bytes are kept once, in an `Attachment` record of Quicksilver's own
  automaton, and the run names it. It belongs to whoever attached it. Once it was sent it stays, and whoever
  reads the runs of its chat reads it. One that is
  never sent goes by itself after a day, or at once with `quicksilver.agent.detach(id)`. Nobody sends a file
  that somebody else attached.
- A record that keeps a file: `{ app, thing, id }`, with `app` left out for the page's own. The runner reads it as
  the user's agent, so the user has to be allowed to, and the run has to reach that app.

A file is up to 8 MiB, and the files of one question up to 24 MiB together (`quicksilver.agent.fileLimits`). `attach`
makes a picture that is larger than models take smaller, and turns one of a kind they do not take (HEIC, BMP, TIFF)
into a JPEG if the browser can draw it.

A page gets files that the forge keeps in its Files app with `quicksilver.files.pick` ([shell.md](shell.md#files-of-the-forge)):
what it answers goes into `files` as it is, where the run reaches the Files app (`wide`). For any other run the page
attaches a copy, from `quicksilver.files.bytes`.

What a model is given of a file:

| the file | as it is, where the model takes one | or else |
|---|---|---|
| a picture (PNG, JPEG, GIF, WebP) | the picture | it is left out |
| a PDF | the PDF | its words, or pictures of its pages if it was scanned (the first 12) |
| Word, Excel, PowerPoint, OpenDocument, RTF | the document | its words, and a list of the pictures in it |
| sound, video | the sound or the video | it is left out |
| a zip | | the list of what is in it |
| text, code, CSV, JSON and the like | | the text: up to 32,000 characters of each and 96,000 together, and how to read on |
| anything else | | its name, kind and size, and that it cannot be read here |

Which of these a model takes, Quicksilver asks the provider where it says so, knows from a table where not, and
otherwise tries ([the harness](../runner/harness/README.md#files)). A model that turns a file down is asked again
without it. Whoever pays for the connection sees what was found, and says otherwise, under "Files it takes" in Settings.
What was left out is told to the model, and to the person as a step of the run.

Every agent of a run also has the tool `read_file { ref, from, inside }`, the runner's own. `attachment/<id>` is a file that was
attached in this chat, and `<app>/<Record>/<id>` the file of a record, such as `files/File/3f2a`, read as
the user's agent. Text comes 30,000 characters at a time, a document as its words, a picture as a picture, and a scanned
PDF as pictures of its pages. `inside` reads one file of a zip, or a picture of an office document. The model is told
the `ref` of each file that came with this question and the ones before it. An agent from outside, which comes to
the connector with a key, does not have this tool. Where the run reaches the forge's Machines app there is
`run_on_machine { command, machine, folder, reason }` as well ([machines.md](machines.md#for-an-agent)).

## Shared chats: one owner

A kept chat (`Chat`) belongs to whoever opened it. The owner says who else reads it (`readers`) and who of
them may write in it (`users`).

- Every run in the chat is paid for by the owner's provider connection, whoever writes: one connection, one model,
  one cache. By letting somebody write, the owner agrees to pay for their runs.
- What a user's agent may do is what that user may do, never what the owner may: the agent's token is issued
  for the user.
- Each run says who it is for (`user`) and who paid (`payer`), and the owner reads every run in their chat.
- Who reads a run follows from its chat: whoever reads that, while they are in the forge. Taking somebody off the chat
  takes its runs from their view at once, and so does their leaving the forge. The policy in `system/quicksilver.blood` says so, with
  `holds(self.chat, shows_its_runs)`, and nothing is copied onto the runs. A run names any chat as its `thread`, so the runner
  says once whether it is in that one (`Run.place`): its owner pays for it, or it waits there and its user may write there.
- A run that was started with `shared` belongs to that chat or to none: if the chat is closed, is not there or cannot be
  read, the run fails, and never becomes one of the user's own that they pay for.
- The owner closes a chat (`Chat.close`), which takes it and its runs from everybody else, and takes it up again
  (`Chat.reopen`): open, and theirs alone until they share it anew. From a page: `quicksilver.agent.chat.close(id)`
  and `quicksilver.agent.chat.reopen(id)`.

## One at a time

The runs of one chat are answered one at a time, in the order they were sent, so each is told what the
one before it came to. A chat is a kept one, whoever writes in it, or else what one person sent under one
thread name. A run that starts while another of its chat goes on stays `Queued`, and the runner writes the
id of the run it waits behind to `behind`, anew as the ones ahead end. In a kept chat the people it is shared
with see it wait. A run that waits takes up none of the room the runner has for runs that go on, so other chats
are answered meanwhile. That room is the server's ([running.md](running.md#how-many-runs-go-on-at-once)), and a run that
finds none says whose have to end first in `waits_for`. Its user takes it back with `quicksilver.agent.stop(id)`.
A run that fails or is stopped lets the next go. One person has five runs waiting at most; the next fails and
says so.

## What a run is

| field | |
|---|---|
| `status` | `Queued`, `Running`, `Done` or `Failed` |
| `behind` | while `Queued`: the id of the run of its chat that it waits behind, or `""` |
| `waits_for` | while `Queued` and behind none: `own` if one of its user's other runs has to end first, `others` if anybody's has, or `nothing` |
| `user`, `forge`, `app`, `thread`, `shared`, `wide`, `text`, `brief` | as given at the start; they never change |
| `files` | what came with the message, in order: `{ app, thing, id, name, kind, size }`, with `app` and `thing` `""` for a file that was attached |
| `chat` | the kept chat that it is in, which says who else reads it, or `null` |
| `payer` | whose provider connection paid: the chat's owner, or else the user |
| `reply` | while `Running`, what the model is writing now: the text since its last tool, which starts anew at each tool. The answer when `Done`: what it wrote after its last tool. Why when `Failed` |
| `steps` | what the agent did, in order: `{ tool, app, outcome, said, ask }`. A step with a `tool` is a tool it used that changed or was refused something, with `outcome` one of `ok`, `refused`, `failed`. A step whose `tool` is `""` is something the model said on its way, before a tool: `said` holds it, up to 400 characters. With `outcome` `failed` it is Quicksilver's word to the person on a file that was not given to the model as it is |
| `connection`, `model` | which provider connection paid and which model answered |
| `only` | the apps a wide run is held to, of the forge's. Empty, as for every run a person starts, is all of them |
| `tokens_in`, `tokens_out` | what it used, where the provider says |

Models often say what they are about to do before each tool ("I will read the manual first"). That is progress
and not the answer, so it is not in `reply` at the end: it is a step, in order with the tools. A page shows the
steps and the `reply` so far while a run goes on, and afterwards the `reply` with the steps beside it. A model that
writes nothing after its last tool gave its answer before it, and that is the `reply`. A run keeps 100 steps at
most, of which 40 may be things the model said.

A run that nobody takes up within a minute, or whose runner goes quiet for two, fails by itself. A run that waits
its turn hears from the runner all the while, and does not.

## Whose rights, and who pays

The agent of a run acts as its user, with the role they have in each app at that moment. The node
decides each call; a move it refuses is noted as `refused`, and where that makes sense it is put to the people of
the forge who may do it (`ask`). They and the forge's admins are who can answer it.

The agent's token is for the user's forge and no other, so another forge's apps are not there for it, whoever is
in both. A run that may touch the whole forge has a token for every app of it, those it builds on the way included;
any other run's token names its apps. An app that an admin put away is not among them.

A run is paid for by a provider connection of its payer (the owner of its chat, or else the user), picked when
it starts:

1. the connection the payer prefers in this forge, if it is theirs (or is the forge's shared one);
2. else a connection of the payer's own for this forge;
3. else the connection an admin picked for the forge, if its owner lends it;
4. else the run fails with "No provider connected".

Nobody's connection pays for somebody else unless they own the chat and let that person write in it, or they lent
the connection and an admin picked it for the forge.

Whoever runs the address that a connection names reads what is sent and says what the agent does, with the user's
rights. So a connection pays for others than its owner only while its owner is in the forge, and only if it goes to a
provider Quicksilver knows by name or its owner is an admin. Otherwise the run fails and says so.

What each app used is counted on the forge (`Forge.used`, tokens by app).

## Who reads a run

Its user, the people its chat is shared with, and the runner. Nobody else, an admin included. A page only ever sees the runs
of its own app in the forge it is shown in.

## Without a page

A run is an ordinary record: `POST /api/tenants/system/automatons/quicksilver_system/tdata/Run('<id>')/App.start` with a
person's token and `{ forge, app, thread, wide, text, brief }`, and `shared` and `files` where they are meant, then read or follow the record.

## With nobody there

`Run.start_for { user, forge, app, thread, wide, text, brief, only, moves, shared }` starts a run for somebody who is
not there. Only the runner's role may make it, and the tender of the Automations app does, for a prompt that came due
([automations.md](automations.md)). The run is its user's in every way: their role in each app at that moment, their
provider connection or the one lent to their forge, and theirs to read. `only` holds a wide run to some of the forge's
apps: its agent reaches those and no other, and builds none. Empty is every app of the forge. `moves`, each
`<app>/<Record>.<move>`, holds it to those moves in the same way.

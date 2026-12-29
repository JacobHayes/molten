# Model runs

A model run is how anything in Molten has a model do something: the default Agent app, an app an agent built for
you, or one you write. It is a record, `Run`, in Molten's own automaton (`molten_system`). A page asks for one
through the bridge; the runner takes it up, has a model work on it, and writes what happens back to the record as
moves. The page watches the record. There is no other channel, so a run looks the same from a page, a script or
another agent.

This is version 1 of the contract. `molten.agent` and the fields below only grow within a version.

## From a page

```js
const run = await molten.agent.run({ text: "Sort these by who is free", thread: "main" });
const stop = molten.agent.watch("main", (runs) => draw(runs));   // oldest first, again on each change
const { connected, payer, title, mine, wide } = await molten.agent.status();

const thread = await molten.agent.thread.open();                 // a conversation to share
await molten.agent.thread.share(thread.id, { readers: ["<person id>"], askers: ["<person id>"] });
await molten.agent.run({ text: "And by weekday?", thread: thread.id });           // its owner
// Somebody the owner let ask says that they mean the owner's conversation, and not one of their own:
await molten.agent.run({ text: "And by weekday?", thread: thread.id, shared: true });
```

`molten.agent.run({ text, thread, shared, wide, brief, files })`

- `text`: what the person asks, up to 8000 characters.
- `thread`: ties runs into one conversation. Any name of the page's own choosing gives each person a private
  conversation of that name. The id of a thread made with `molten.agent.thread.open()` gives one that can be shared.
- `shared`: `true` says that the thread is one that somebody else keeps and let the asker into. Only then does its
  owner pay for the run and read it. Without it a run in the name of somebody else's thread is the asker's own, since
  anybody may open a thread under any name.
- `wide`: `false` (the default) gives the agent the app that asked and nothing else. `true` gives it every app of
  the forge that is in use and lets it build new ones, as the asker. That is only allowed for an app that an admin of
  the forge has trusted to act forge-wide (`Forge.trust`, or the yes given when a template was installed). Otherwise
  the run fails and says so.
- `brief`: up to 4000 characters that tell the model about its task, after what Molten tells every agent.
- `files`: up to ten files that go to the model with the question ([Files](#files)).

The page does not say which app or forge it is, or who asks. The shell fills those in: the app is the one the frame
was made for, and the asker is whoever is signed in.

## Files

```js
const file = await molten.agent.attach(input.files[0], { onProgress: (sent, of) => {} });   // kept, and nobody else's yet
await molten.agent.run({ text: "What is wrong here?", thread: "main", files: [file] });
await molten.agent.run({ text: "And in this one?", thread: "main", files: [{ thing: "Recipe", id: row.id }] });
const blob = await molten.agent.file(run.fields.files[0]);                                    // to show one again
```

A file in `files` is one of two things:

- What `molten.agent.attach` answered with. The bytes are kept once, in an `Attachment` record of Molten's own
  automaton, and the run names it. It belongs to whoever attached it. Once it was asked with it stays, and whoever
  reads the run reads it: the runner keeps its `readers` in step with the thread, as it does the run's. One that is
  never asked with goes by itself after a day, or at once with `molten.agent.detach(id)`. Nobody asks with a file
  that somebody else attached.
- A record that keeps a file: `{ app, thing, id }`, with `app` left out for the page's own. The runner reads it as
  the asker's agent, so the asker has to be allowed to, and the run has to reach that app.

A file is up to 8 MiB, and the files of one question up to 24 MiB together (`molten.agent.fileLimits`). `attach`
makes a picture that is larger than models take smaller, and turns one of a kind they do not take (HEIC, BMP, TIFF)
into a JPEG if the browser can draw it.

A page gets files that the forge keeps in its Files app with `molten.files.pick` ([shell.md](shell.md#files-of-the-forge)):
what it answers goes into `files` as it is, where the run reaches the Files app (`wide`). For any other run the page
attaches a copy, from `molten.files.bytes`.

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

Which of these a model takes, Molten asks the provider where it says so, knows from a table where not, and otherwise
tries ([the harness](../runner/harness/README.md#files)). A model that turns a file down is asked again without it.
Whoever pays for the connection sees what was found, and says otherwise, under "Files it takes" in Settings. What was
left out is told to the model, and to the person as a step of the run.

Every agent of a run also has the tool `read_file { ref, from, inside }`, the runner's own. `attachment/<id>` is a file that was
attached in this conversation, and `<app>/<Record>/<id>` the file of a record, such as `files/File/3f2a`, read as
the asker's agent. Text comes 30,000 characters at a time, a document as its words, a picture as a picture, and a scanned
PDF as pictures of its pages. `inside` reads one file of a zip, or a picture of an office document. The model is told
the `ref` of each file that came with this question and the ones before it. An agent from outside, which comes to
the connector with a key, does not have this tool.

## Threads: one owner

A kept thread (`Thread`) belongs to whoever opened it. The owner says who else reads it (`readers`) and who of
them may ask in it (`askers`).

- Every run in the thread is paid for by the owner's provider connection, whoever asks: one connection, one model,
  one cache. By letting somebody ask, the owner agrees to pay for what they ask.
- What an asker's agent may do is what that asker may do, never what the owner may: the agent's token is issued
  for the asker.
- Each run says who asked it (`asker`) and who paid (`payer`), and the owner reads every run in their thread.
- The runner keeps each run's `readers` in step with the thread, so taking somebody off the thread takes its runs
  from their view, and so does their leaving the forge.
- The owner closes a thread (`Thread.close`), which takes it and its runs from everybody else, and takes it up again
  (`Thread.reopen`): open, and theirs alone until they share it anew. From a page: `molten.agent.thread.close(id)`
  and `molten.agent.thread.reopen(id)`.

## One at a time

The runs of one conversation are answered one at a time, in the order they were asked, so each is told what the
one before it came to. A conversation is a kept thread, whoever asks in it, or else what one person asked under one
thread name. A run that is asked while another of its conversation goes on stays `Asked`, and the runner writes the
id of the run it waits behind to `behind`, anew as the ones ahead end. In a kept thread the people it is shared
with see it wait. A run that waits takes up none of the room the runner has for runs that go on (four at once, two
of one forge), so other conversations are answered meanwhile. Its asker takes it back with `molten.agent.stop(id)`.
A run that fails or is stopped lets the next go. One person has five runs waiting at most; the next fails and
says so.

## What a run is

| field | |
|---|---|
| `status` | `Asked`, `Running`, `Done` or `Failed` |
| `behind` | while `Asked`: the id of the run of its conversation that it waits behind, or `""` |
| `asker`, `forge`, `app`, `thread`, `shared`, `wide`, `text`, `brief` | as asked; they never change |
| `files` | what came with the question, in order: `{ app, thing, id, name, kind, size }`, with `app` and `thing` `""` for a file that was attached |
| `readers` | who else may read it: the people its thread is shared with, kept by the runner |
| `payer` | whose provider connection paid: the thread's owner, or else the asker |
| `reply` | while `Running`, what the model is writing now: the text since its last tool, which starts anew at each tool. The answer when `Done`: what it wrote after its last tool. Why when `Failed` |
| `steps` | what the agent did, in order: `{ tool, app, outcome, said, ask }`. A step with a `tool` is a tool it used that changed or was refused something, with `outcome` one of `ok`, `refused`, `failed`. A step whose `tool` is `""` is something the model said on its way, before a tool: `said` holds it, up to 400 characters. With `outcome` `failed` it is Molten's word to the person on a file that was not given to the model as it is |
| `connection`, `model` | which provider connection paid and which model answered |
| `only` | the apps a wide run is held to, of the forge's. Empty, as for every run a person asks, is all of them |
| `tokens_in`, `tokens_out` | what it used, where the provider says |

Models often say what they are about to do before each tool ("I will read the manual first"). That is progress
and not the answer, so it is not in `reply` at the end: it is a step, in order with the tools. A page shows the
steps and the `reply` so far while a run goes on, and afterwards the `reply` with the steps beside it. A model that
writes nothing after its last tool gave its answer before it, and that is the `reply`. A run keeps 100 steps at
most, of which 40 may be things the model said.

A run that nobody takes up within a minute, or whose runner goes quiet for two, fails by itself. A run that waits
its turn hears from the runner all the while, and does not.

## Whose rights, and who pays

The agent of a run acts as the person who asked, with the role they have in each app at that moment. The node
decides each call; a move it refuses is noted as `refused`, and where that makes sense it is put to the people of
the forge who may do it (`ask`).

The agent's token is for the asker's forge and no other, so another forge's apps are not there for it, whoever is
in both. A run that may touch the whole forge has a token for every app of it, those it builds on the way included;
any other run's token names its apps. An app that an admin put away is not among them.

A run is paid for by a provider connection of its payer (the owner of its thread, or else the asker), picked when
it starts:

1. the connection the payer prefers in this forge, if it is theirs (or is the forge's shared one);
2. else a connection of the payer's own for this forge;
3. else the connection an admin picked for the forge, if its owner lends it;
4. else the run fails with "No provider connected".

Nobody's connection pays for somebody else unless they own the thread and let that person ask in it, or they lent
the connection and an admin picked it for the forge.

Whoever runs the address that a connection names reads what is asked and says what the agent does, with the asker's
rights. So a connection pays for others than its owner only while its owner is in the forge, and only if it goes to a
provider Molten knows by name or its owner is an admin. Otherwise the run fails and says so.

What each app used is counted on the forge (`Forge.used`, tokens by app).

## Who reads a run

Its asker, the people its thread is shared with, and the runner. Nobody else, an admin included. A page only ever sees the runs
of its own app in the forge it is shown in.

## Without a page

A run is an ordinary record: `POST /api/tenants/system/automatons/molten_system/tdata/Run('<id>')/App.ask` with a
person's token and `{ forge, app, thread, wide, text, brief }`, and `shared` and `files` where they are meant, then read or follow the record.

## With nobody there

`Run.ask_for { asker, forge, app, thread, wide, text, brief, only, moves, shared }` asks a run for somebody who is not
there. Only the runner's role may make it, and the tender of the Automations app does, for a prompt that came due
([automations.md](automations.md)). The run is its asker's in every way: their role in each app at that moment,
their provider connection or the one lent to their forge, and theirs to read. `only` holds a wide run to some of
the forge's apps: its agent reaches those and no other, and builds none. Empty is every app of the forge. `moves`, each
`<app>/<Record>.<move>`, holds it to those moves in the same way.

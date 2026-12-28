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
await molten.agent.share(run.id, ["<person id>"]);              // who else may read it
const { connected, title, mine, wide } = await molten.agent.status();
```

`molten.agent.run({ text, thread, wide, brief, readers })`

- `text`: what the person asks, up to 8000 characters.
- `thread`: a name of the page's own choosing. Runs with the same thread are one conversation: the model is told
  the earlier runs of the thread that the asker may read.
- `wide`: `false` (the default) gives the agent the app that asked and nothing else. `true` gives it every app of
  the forge and lets it build new ones, as the asker. That is only allowed for an app that an admin of the forge has
  trusted to act forge-wide (`Forge.trust`, or the yes given when a template was installed). Otherwise the run fails
  and says so.
- `brief`: up to 4000 characters that tell the model about its task, after what Molten tells every agent.
- `readers`: ids of people who may read the run besides its asker.

The page does not say which app or forge it is, or who asks. The shell fills those in: the app is the one the frame
was made for, and the asker is whoever is signed in.

## What a run is

| field | |
|---|---|
| `status` | `Asked`, `Running`, `Done` or `Failed` |
| `asker`, `forge`, `app`, `thread`, `wide`, `text`, `brief` | as asked; they never change |
| `readers` | who else may read it; the asker changes it with `share` |
| `reply` | what the model has written so far while `Running`; the answer when `Done`; why when `Failed` |
| `steps` | each tool the agent used that changed or was refused something: `{ tool, app, outcome, said, ask }`, with `outcome` one of `ok`, `refused`, `failed` |
| `connection`, `model` | which provider connection paid and which model answered |
| `tokens_in`, `tokens_out` | what it used, where the provider says |

A run that nobody takes up within a minute, or whose runner goes quiet for two, fails by itself.

## Whose rights, and who pays

The agent of a run acts as the person who asked, with the role they have in each app at that moment. The node
decides each call; a move it refuses is noted as `refused`, and where that makes sense it is put to the people of
the forge who may do it (`ask`).

A run is paid for by a provider connection, picked when it starts:

1. the connection the asker prefers in this forge, if it is theirs (or is the forge's shared one);
2. else a connection of the asker's own for this forge;
3. else the connection an admin picked for the forge, if its owner lends it;
4. else the run fails with "No provider connected".

In a conversation several people share, each run uses its own asker's connection. Nobody's connection pays for
somebody else unless its owner lent it and an admin picked it for the forge.

What each app used is counted on the forge (`Forge.used`, tokens by app).

## Who reads a run

Its asker, the people in `readers`, and the runner. Nobody else, an admin included. A page only ever sees the runs
of its own app in the forge it is shown in.

## Without a page

A run is an ordinary record: `POST /api/automatons/molten_system/tdata/Run('<id>')/App.ask` with a person's token
and `{ forge, app, thread, wide, text, brief, readers }`, then read or follow the record.

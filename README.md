# Molten

Liquid software on [Temper](https://github.com/nerdsane/temper): small apps that
people and agents build, change and use together, while they run.

**Status: early, and it runs.** Sign-in, places, roles, invites, the home
screen, an app's page and widgets, who is here, and an agent that builds and
changes apps from a box on any screen.

## Run it

Needs [mise](https://mise.jdx.dev), and for the agent the `claude` command,
signed in. The kernel is built from the head of the fork's `molten-gateway`
branch; `.molten/kernel/current` says which commit is running.

```sh
mise run dev     # gateway, node, MCP connector and agent runner on 127.0.0.1:18030-18033, data in .molten/data
mise run test    # what the system automaton allows and refuses, against a real node
mise run e2e     # everything in headless browsers, with a stand-in for the model; screenshots land in .molten/e2e
mise run token   # a token for an agent of your own, to deploy apps from outside over MCP
```

`mise run dev` prints a link that makes whoever opens it first the owner. Make
a place, then ask the agent at the foot of the screen for an app.

To keep an instance running, it is the same command with its own data and
address: `MOLTEN_DATA=/var/lib/molten MOLTEN_PORT=18030 MOLTEN_URL=https://molten.example mise run dev`.
`MOLTEN_LISTEN` is the address the gateway listens on (127.0.0.1 if not
given); the node, the connector and the runner are always local. The owner
link is printed at each start until somebody has used it. `scripts/dev.mjs`
lists the rest.

## The idea

You ask for a thing ("track who owes whom for the trip"), an agent writes it, and
it is live a moment later for everyone in the place you made it in. You ask for a
change while looking at it, and it changes in front of you. Apps can listen to
each other and send each other typed messages, so small apps compose into larger
ones.

Molten borrows the experience from [Pi Roam](https://pi.dev/roam) (a self-hosted
home for agents with plugins that change at run time) and the model from
[UniKon](https://unikon.dev) (apps as shared state machines that agents write
over MCP). It is self-hosted. Its kernel and its automatons are written in
[Blood](https://blood-lang.org); the shell is plain HTML, CSS and JavaScript.

## How it is put together

State lives in a Temper node. Molten adds no second store and no second
permission system.

| Piece | What it is |
| --- | --- |
| Node | `temper-blood serve`, from the [`molten` branch](https://github.com/JacobHayes/temper-blood/tree/molten) of a fork of [temper-blood](https://github.com/nerdsane/temper-blood). Keeps every app's records, checks each app before it is deployed, runs moves, timers, webhooks and messages between apps |
| Gateway | `temper-blood-gateway`, from the fork's `molten-gateway` branch. The one address browsers reach. Signs people in, mints their short-lived tokens from Molten's own records, serves the shell's files and passes everything else to the node |
| System automaton | `system/molten.blood`. The install's owner, places, who is in each with which role, invites, which place each app is in, device links, and what people ask the agent. Its rules are checked by the node like any app's |
| Shell | `shell/`. Static files: the installable home screen. It reads and changes the system automaton through the same bridge that app pages use |
| Runner | `runner/`. Takes up what people ask the agent, has a model work on it with the node's own tools as the person who asked, and writes each step and the answer back as moves |

### An app

An app is one Temper automaton with its pages:

- **Records and moves.** Typed state, and the only ways it may change. Each move
  says who may make it.
- **Pages and widgets.** Web pages kept with the app. A page shows records and
  makes moves through a small script bridge; a widget is a page made to be
  embedded in the home screen or in another app.
- **Controls.** A move is a button for a person and a tool for an agent, with the
  same permission check for both.
- **Automations.** Timers, schedules, webhooks in, declared calls out, and
  standing prompts that wake an agent.
- **Interface.** The moves other apps may send it, and the moves of its own that
  other apps may listen to.

Changing an app deploys a new version of the automaton. Temper refuses a version
that would leave stored records without a value for a new field, or that breaks
a message another app relies on.

### People and places

A place holds apps and people (a household, a project, a trip). Each person has a
role in a place: viewer, participant, editor or admin. For each app the gateway
mints a five-minute token carrying the person's role in the app's place, and
the app honours it through its own policy. The token counts for that one app,
and the gateway reads the place again each time it is used: a role that is
taken away is gone with the next request. An app is in one place at a time, and
a place takes in only apps that were built for it, taken out of it, or named by
the install's owner. Agents are callers of their own, never a person in
disguise.

Others join by an invite link. A second device joins by a one-time link.

### Using it

One address, installable as a web app on a phone or a desktop. It opens on a home
screen of widgets, with a switcher between apps and a box to talk to an agent
from anywhere. Agents also reach it from outside over MCP, and scripts over HTTP.

### Pages and the bridge

A page includes `/apps/molten/ui/bridge.js` and gets `molten`: who is looking
and their role (`ready`), records now and as they change (`watch`, `list`),
moves made once with an optimistic display (`move`), which moves the viewer may
make (`can`), and signals that are not kept (`signal`, `onSignal`).
`/apps/molten/ui/page.css` has the shell's colours and controls.

The shell reads a page with the viewer's token and shows it in a sandboxed frame
with an origin of its own. The page holds no token: every call is a message to
the shell, which makes it for that frame's app, as the viewer. So a hostile page
can do what the viewer's role allows in its own app while it is on screen, load
anything from the network, and send what it reads there. It cannot read the
sign-in or any token, reach another app or Molten's own records, act once it is
closed, or move the window it sits in. Apps are private by default
(`visibility: "private"`): the node answers as if they were not there to anyone
outside the place.

### The agent

The agent is not an app of its own. What people ask it are `Turn` records of
the system automaton, each its asker's alone to read, and the runner is a
process beside the node, because a model call is long work from outside that an
automaton cannot do itself.

A turn goes like this. Somebody asks from the box at the foot of a screen. The
runner takes the turn up and gives the model the node's MCP tools through a
gate of its own. The gate adds a token that says the asker, their role in the
turn's place and that an agent is acting for them, so the node's policy decides
what the agent may do, and it lets a call through only if it is about an app of
that place. Each change the agent makes, and each one that is refused, is noted
on the turn as it happens and shows under the question. An app that the agent
builds is put in the place at once. A turn that nobody takes up, or whose
runner goes quiet, fails by a timer of the record's own.

The model is behind one function, `run({ system, prompt, mcpUrl, signal })`.
`runner/claude.mjs` is the one in use: the `claude` command with no tools but
the gate, no settings or memory of the machine's user, and no session kept.
`MOLTEN_BACKEND` names another module.

What is not there yet: approvals before a change, standing prompts, and more
than one conversation on screen at a time.

Known limits:

- The gateway's socket does not relay changes of records whose reads need a
  role, so pages follow records over the node's change feed (a held request per
  record type). The socket carries signals only, and one that is open is not
  closed when its holder's role goes.
- The node itself holds no token to one app or one place: the gateway does for
  people, and the runner's gate does for the agent. Do not expose the node or
  the MCP connector to people.
- The agent's token lasts as long as its turn may, ten minutes, and is not
  checked again in between.
- The runner reads every turn there ever was when it starts.

## What the fork adds to temper-blood

Each is its own branch. All but the last are meant to be offered upstream:

- `named-surfaces`: several named pages per automaton, each a page or a widget.
- `subscriptions`: an automaton listens to another's moves, with the source's
  consent.
- `import-checks`: what automatons import from each other is checked when either
  is deployed.
- `creator-policy`: a node can say who may create automatons.
- `private-pages`: an automaton that is not there for callers its policy names
  nowhere.
- `tenant-sends`: messages between automatons stay within a tenant.
- `molten-gateway`: sign-in, role tokens for one automaton, device links and
  sandboxed pages in the gateway. Built on `molten`; this is what Molten runs.

## Build order

1. Shell: sign-in, invites, places and roles, home screen, an app's pages, who is
   here. (done)
2. Widgets and the page bridge. (done)
3. Runner: agent turns as records, and a box to talk to it from any page. (done)
4. Wiring between apps from the screen, and standing prompts.

## License

Apache-2.0. See [LICENSE](LICENSE).

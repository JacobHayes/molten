# Molten

Liquid software on [Temper](https://github.com/nerdsane/temper): small apps that
people and agents build, change and use together, while they run.

**Status: early, and it runs.** Sign-in, places, roles, invites, the home
screen, an app's page and widgets, who is here, and an agent that builds and
changes apps from a box on any screen, and what an agent is not allowed waits
for somebody who is.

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
given); the node, the connector and the runner are always local, on the three
ports after the gateway's. The owner link is printed at each start until
somebody has used it. `scripts/dev.mjs` lists the rest.

[`deploy/molten.service`](deploy/molten.service) is a systemd user unit that
does this behind a proxy that ends TLS: copy it to `~/.config/systemd/user/`,
set its paths and addresses, and `systemctl --user enable --now molten`. Its
output, the owner link included, goes to the journal
(`journalctl --user -u molten`). The gateway reads the browser's `Host` and
`Origin` as the proxy passes them on, so the proxy has to keep `Host`, and
pass WebSockets through.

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
the app honours it through its own policy. The token names that one app, and
the node takes it for no other, whichever way it is reached: another public
app is refused it and a private one is not there. The gateway reads the place
again each time the token is used: a role that is taken away is gone with the
next request, and an open socket is closed. An app is in one place at a time, and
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
and their role (`ready`), records now and as they change (`watch`, `list`;
changes come over the gateway's socket, as the viewer may read them),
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
gate of its own. For each call the gate asks the gateway (`POST /auth/agent`)
for a token that says the asker, their role in the turn's place as it is at
that moment, that an agent is acting for them, and the one app the call is
about. It lasts two minutes. So the node's policy decides what the agent may
do, and the node itself takes the token for no other app. Each change the agent
makes, and each one that is refused, is noted on the turn as it happens and
shows under the question. A turn that nobody takes up, or whose runner goes
quiet, fails by a timer of the record's own.

For a new app the place takes the name first, so that a token can name it: only
a name that no place has had, and not for long if the node then refuses the
app. What the agent builds is in the place from the moment it exists.

**Approvals.** When the node refuses the agent a move for lack of rights, the
runner puts that one move to the place: which app, record and move, and with
what input. Everyone in the place whom the node would let make it sees it on
the home screen. Saying yes makes the move from that person's own browser with
their own token, and then marks the ask as answered by them, so the node's log
has them as the one who did it. The agent's token is never widened. Saying no
marks it too. The turn shows which of these happened. This covers single moves
of an app's records; a refused change to the app itself is only shown.

**The runner holds no signing key.** It is a process of its own
(`runner/main.mjs`) that is handed two tokens in files, each good for ten
minutes: one for its role in Molten's records (take turns up, note steps, take
a name for a new app, put a refused move to the place), and one that only the
gateway's `/auth/agent` takes. Nothing at the gateway renews them, so whoever
starts the stack does: `scripts/dev.mjs`, which has the key anyway to start
the gateway, writes both anew every three minutes, and the runner reads the
file at each use. A runner on another machine or under another user needs
those two files and nothing else. (As `mise run dev` starts it, the runner is
the same user as the key file, so this bounds what the process is given, not
what that user can read.)

The model is behind one function, `run({ system, prompt, mcpUrl, signal })`.
`runner/claude.mjs` is the one in use: the `claude` command with no tools but
the gate, no settings or memory of the machine's user, and no session kept.
`MOLTEN_BACKEND` names another module.

What is not there yet: standing prompts, and more than one conversation on
screen at a time.

Known limits:

- The gate's own check that a call is about an app of the place only makes the
  refusal read better. The bound is the node's. An agent that talked to the MCP
  connector directly with a token it was given could use it until it ends, two
  minutes at most, for the apps it names and with the asker's role.
- A change that takes a record out of a viewer's sight is not told to their
  socket, as with the node's change feed. A page finds out when its socket
  comes again, which is at the latest when its token ends, every five minutes.
- A name is the place's for the moment between taking it and the node's answer.
  If an app of that name exists outside every place, somebody in the place who
  asked their own token for it in that moment would have their role in it.
  Only the install's owner deploys apps from outside, and names them to a place.
- An app that was deployed from outside is offered to a place by typing its
  name. The gateway lists a private app only to its callers, and the owner
  holds no role in an app that is in no place yet.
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
- `molten-gateway`: sign-in, role tokens for one automaton, tokens for a
  runner's agents, device links and sandboxed pages in the gateway. Built on
  `molten`; this is what Molten runs.

## Build order

1. Shell: sign-in, invites, places and roles, home screen, an app's pages, who is
   here. (done)
2. Widgets and the page bridge. (done)
3. Runner: agent turns as records, and a box to talk to it from any page. (done)
4. Wiring between apps from the screen, and standing prompts.

## License

Apache-2.0. See [LICENSE](LICENSE).

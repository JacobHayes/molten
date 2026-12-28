# Molten

Liquid software on [Temper](https://github.com/nerdsane/temper): small apps that
people and agents build, change and use together, while they run.

**Status: a first walking skeleton.** Sign-in, places, roles, invites, the home
screen, an app's page and widgets, and who is here all run end to end. There is
no agent runner yet: apps are deployed by an agent of your own over MCP.

## Run it

Needs [mise](https://mise.jdx.dev). The kernel is built from the fork at the
commit pinned in `mise.toml`.

```sh
mise run dev     # node, gateway and MCP connector on 127.0.0.1:18030-18032, data in .molten/data
mise run token   # a token for an agent that builds apps, to give its MCP client
mise run test    # what the system automaton allows and refuses, against a real node
mise run e2e     # the whole slice in headless browsers; screenshots land in .molten/e2e
```

`mise run dev` prints a link that makes whoever opens it first the owner. Then:
make a place, point an agent at the MCP address with the token and have it build
an app (`apps/chores` is one, deployed that way by `mise run e2e`), and add the
app to the place by its name under "Manage this place".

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
| System automaton | `system/molten.blood`. The install's owner, places, who is in each with which role, invites, which place each app is in, and device links. Its rules are checked by the node like any app's |
| Shell | `shell/`. Static files: the installable home screen. It reads and changes the system automaton through the same bridge that app pages use |
| Runner | The process in this repo that runs agent sessions: model calls and tools |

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
mints a five-minute token carrying the person's role in the app's place, read
from the place's record at that moment, and the app honours it through its own
policy. The token counts for that one app. An app is in one place at a time. Agents are callers of their own, never a person in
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

Known limits of this slice:

- The gateway's socket does not relay changes of records whose reads need a
  role, so pages follow records over the node's change feed (a held request per
  record type). The socket carries signals only.
- A role that is taken away lasts until its token ends, five minutes at most.
- The gateway alone holds a token to its app. Do not expose the node or the MCP
  connector to people.
- Whoever is removed from a place keeps seeing it until they reload.

## What the fork adds to temper-blood

Each is its own branch, meant to be offered upstream:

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
3. Runner: agent sessions as an app, and a box to talk to one from any page.
4. Wiring between apps from the screen, and standing prompts.

## License

Apache-2.0. See [LICENSE](LICENSE).

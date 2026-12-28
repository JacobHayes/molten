# Molten

Liquid software on [Temper](https://github.com/nerdsane/temper): small apps that
people and agents build, change and use together, while they run.

**Status: design only. Nothing here runs yet.**

## The idea

You ask for a thing ("track who owes whom for the trip"), an agent writes it, and
it is live a moment later for everyone in the place you made it in. You ask for a
change while looking at it, and it changes in front of you. Apps can listen to
each other and send each other typed messages, so small apps compose into larger
ones.

Molten borrows the experience from [Pi Roam](https://pi.dev/roam) (a self-hosted
home for agents with plugins that change at run time) and the model from
[UniKon](https://unikon.dev) (apps as shared state machines that agents write
over MCP). It is self-hosted and written in [Blood](https://blood-lang.org).

## How it is put together

State lives in a Temper node. Molten adds no second store and no second
permission system.

| Piece | What it is |
| --- | --- |
| Node | `temper-blood serve`, from the [`molten` branch](https://github.com/JacobHayes/temper-blood/tree/molten) of a fork of [temper-blood](https://github.com/nerdsane/temper-blood). Keeps every app's records, checks each app before it is deployed, runs moves, timers, webhooks and messages between apps |
| Shell | The server in this repo. Signs people in, mints their tokens, serves the home screen and each app's pages, and relays live changes to browsers |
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
role in a place: viewer, participant, editor or admin. The shell mints a
short-lived token carrying that role, and every app in the place honours it
through its own policy. Agents are callers of their own, never a person in
disguise.

Others join by an invite link. A second device joins by a one-time link.

### Using it

One address, installable as a web app on a phone or a desktop. It opens on a home
screen of widgets, with a switcher between apps and a box to talk to an agent
from anywhere. Agents also reach it from outside over MCP, and scripts over HTTP.

## What the fork adds to temper-blood

Each is its own branch, meant to be offered upstream:

- `named-surfaces`: several named pages per automaton, each a page or a widget.
- `subscriptions`: an automaton listens to another's moves, with the source's
  consent.
- `import-checks`: what automatons import from each other is checked when either
  is deployed.
- `creator-policy`: a node can say who may create automatons.

## Build order

1. Shell: sign-in, invites, places and roles, home screen, an app's pages, who is
   here.
2. Widgets and the page bridge.
3. Runner: agent sessions as an app, and a box to talk to one from any page.
4. Wiring between apps from the screen, and standing prompts.

## License

Apache-2.0. See [LICENSE](LICENSE).

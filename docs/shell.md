# The shell

The shell (`shell/`) is the one part of Molten's screen that is trusted: static files that hold the sign-in and
make every request. Everything else on a screen is a page of some app, in a sandboxed frame that holds no token.
So the shell keeps only what a page could not be trusted with, and what has to be there before any app is.

## What it keeps, and why

- **Sign-in, invites, device links and the tokens.** A page that held these could act as the person anywhere.
- **The bar and the menu behind your name**: which forge you are in, the way home, your look, leaving. They have to
  work when every app is broken.
- **What waits for a yes.** Saying yes makes a move as you, so no page may draw the question or press the button.
- **Settings** (`#/f/<forge>/-/settings`, for everyone): your provider connections, which one pays for your next
  run here, lending one to the forge, and keys for agents of your own from outside. A provider key is typed here
  and nowhere else. It is sealed in the browser to the runner's public key, and only the sealed text is sent.
- **Manage** (`#/f/<forge>/-/manage`, for admins): invites, people and roles, the forge's apps and whether each
  one's agent may act forge-wide, the apps that can be installed, what fills the slots, and the look.
- **The frames and the bridge** (`bridge.js`): the shell makes each call a page asks for, for that frame's app and
  as whoever is looking.

The shell has no agent, no conversation and no list of chores of its own. What it shows of a record is put on the
screen as text.

## Slots

A slot is a part of the screen that a forge hands to a page of one of its apps. `Forge.slots` says which.

| Slot | Where it is | If it is empty |
| --- | --- | --- |
| `ask` | At the foot of every screen of the forge. Whatever fills it is "the agent". A new forge has the Agent app there | Nothing is there. An admin sees a line that points to Manage |
| `home` | In place of the people, widgets and apps of the home screen. The bar, what waits for a yes and the ask slot stay | The shell's own home screen |

The look is the third thing a forge hands over, by the theme contract and not by a page: see
[themes.md](themes.md).

## How an app fills one

1. The app has a named page (a page or a widget, set with `set_app_interface` or the node's
   `/automatons/<app>/surfaces/<page>`).
2. An admin picks it under Manage, "What fills the shell", which is the move
   `Forge.fill { slot, with: "<app>/<page>" }`. An empty `with` empties the slot. A template may name the slots
   its copy fills when it is installed.
3. The page is shown in the slot, in the same sandboxed frame as anywhere else, and `molten.ready` tells it its
   `kind` (`ask` or `home`). It is no longer a tile or a tab as well.

A new forge asks for a copy of the Agent app ([`apps/agent`](../apps/agent)), which the steward installs as
`agent_<forge id>` with its page `ask` in the ask slot. An admin may put another page there, or none.

A widget, and the page in the ask slot, say how tall they want to be with `molten.resize(height)`: between 60 and
640 CSS pixels, and in the ask slot never most of the screen. There, `molten.resize(0)` takes the page off the screen altogether: the strip
has no height, no edge, and nothing to tab into, while the page goes on running and is back as soon as it asks
for a height again. The Agent app does that while its own screen is open.

A page in the ask slot usually asks for model runs ([model-runs.md](model-runs.md)): `molten.agent.run` and
`watch` for the conversation, `molten.agent.thread` for a conversation that its owner shares and pays for,
`molten.agent.status()` for whether anything would pay for a run,
`molten.navigate({ settings: true })` to send somebody to connect a model, and `molten.looking()` for the app and
page that are open above it. It gets no more rights than any page: its runs reach beyond its own app only if an
admin let that app's agent act forge-wide.

A page has no clipboard of its own in its frame. `molten.copy(text)`, called from a press, has the shell put the
text on the person's clipboard, and rejects when the browser would not.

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
  run here, lending one to the forge, and keys for agents of your own from outside: for the apps that are here, or
  for the whole forge, which an admin approves first. A provider key is typed here
  and nowhere else. It is sealed in the browser to the runner's public key, and only the sealed text is sent.
- **Manage** (`#/f/<forge>/-/manage`, for admins): invites, people and roles, the forge's apps and whether each
  one's agent may act forge-wide, the keys for the whole forge that people asked for (approve, decline, take back),
  the apps that can be installed, what fills the slots, the look, and Secrets: the keys that the forge's apps call
  outside services with. A key is typed there and nowhere else, sealed in the browser, and always set together
  with the address it may be sent to (below).
- **The frames and the bridge** (`bridge.js`): the shell makes each call a page asks for, for that frame's app and
  as whoever is looking.

## Secrets

An app names its keys in its source (`@temper.secret`, and the `@temper.egress` each one goes out through) and
never holds them: they are in the node's vault. Under Manage, an admin sees for each app the keys it names, whether
each is set and where it may be sent, and sets, replaces or deletes one. [`apps/notify`](../apps/notify) is a small
app that needs one.

- **A key always has a pin.** Setting one takes the address it may go to (`https://host`, filled in from the app's
  source), and there is no way to set one without. The node puts a pinned key on the app's calls to that address
  and on nothing else, in every version of the app, and refuses a new version that would send it elsewhere. So
  whoever may change an app cannot send its keys somewhere of their own.
- **How it is written.** The gateway does not pass the pin (`x-temper-vault-for`) on to the node, so the browser
  does not write the key itself. It seals it to the runner's key and asks with a `SecretWrite` record, which
  refuses an empty pin. The runner writes it at the node as the agent of whoever asked, always with the pin, checks
  that the node holds it pinned as asked, and clears what was sealed ([`runner/secrets.mjs`](../runner/secrets.mjs)).
  Listing keys and deleting one need no pin and go through the gateway as the person.
- **Who may.** The app's own policy: its source has to say `permit role(admin) on automaton write_vault_key`.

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

# The shell

The shell (`shell/`) is the one part of Molten's screen that is trusted: static files that hold the sign-in and
make every request. Everything else on a screen is a page of some app, in a sandboxed frame that holds no token.
So the shell keeps only what a page could not be trusted with, and what has to be there before any app is.

## What it keeps, and why

- **Sign-in, invites, device links and the tokens.** A page that held these could act as the person anywhere.
- **The bar and the menu behind your name**: which forge you are in, the way home, your look, leaving. They have to
  work when every app is broken.
  With an app open the bar names it, and that name is also the way to the forge's other apps. The menu is on
  every screen of a forge, an app's included. On a home screen that a page fills, the bar has the way to the apps
  that the page left no tiles for. A device link and an invite link are also shown as a QR code, drawn in the
  browser (`js/qr.js`). A form sends once: a second press waits for the first to be answered. The browser's tab
  is called after the screen, with how many things the forge's apps say wait for the person. What goes wrong is
  said over the screen, wherever on it the person is, until they put it away.
- **What waits for a yes.** Saying yes makes a move as you, so no page may draw the question or press the button.
- **Settings** (`#/f/<forge>/-/settings`, for everyone): your provider connections, which one pays for your next
  run here, lending one to the forge, and keys for agents of your own from outside: for the apps that are here, or
  for the whole forge, which an admin approves first. A provider key is typed here
  and nowhere else. It is sealed in the browser to the runner's public key, and only the sealed text is sent.
- **Manage** (`#/f/<forge>/-/manage`, for admins): invites, people and roles, the forge's apps and whether each
  one's agent may act forge-wide, the keys for the whole forge that people asked for (approve, decline, take back),
  the apps that can be installed, what fills the slots, the look, and Secrets: the keys that the forge's apps call
  outside services with. An open invite keeps its link to copy again until it is used or taken back. A key is typed there and nowhere else, and always set together
  with the address it may be sent to (below).
- **The frames and the bridge** (`bridge.js`): the shell makes each call a page asks for, for that frame's app and
  as whoever is looking.
- **A page of one app inside a page of another** (below): a page that passed another app's calls on could act in
  that app, so the shell shows the other page itself.

## Secrets

An app names its keys in its source (`@temper.secret`, and the `@temper.egress` each one goes out through) and
never holds them: they are in the node's vault. Under Manage, an admin sees for each app the keys it names, whether
each is set and where it may be sent, and sets, replaces or deletes one. [`apps/notify`](../apps/notify) is a small
app that needs one.

- **A key always has a pin.** Setting one takes the address it may go to (`https://host`, filled in from the app's
  source), and there is no way to set one without. The node puts a pinned key on the app's calls to that address
  and on nothing else, in every version of the app, and refuses a new version that would send it elsewhere. So
  whoever may change an app cannot send its keys somewhere of their own.
- **How it is written.** The browser writes the key through the gateway as the person, always with the pin
  (`x-temper-vault-for`), then reads the app's keys back: one that the node does not hold pinned as asked is
  deleted again, and the screen says so ([`shell/js/secrets.js`](../shell/js/secrets.js)). Listing and deleting go
  the same way.
- **Who may.** The app's own policy: its source has to say `permit role(admin) on automaton write_vault_key`.

The shell has no agent, no conversation and no list of chores of its own. What it shows of a record is put on the
screen as text.

## Slots

A slot is a part of the screen that a forge hands to a page of one of its apps. `Forge.slots` says which.

| Slot | Where it is | If it is empty |
| --- | --- | --- |
| `ask` | At the foot of every screen of the forge. Whatever fills it is "the agent". A new forge has the Agent app there | Nothing is there. An admin sees a line that points to Manage |
| `inbox` | Behind the inbox button of the bar, on every screen of the forge: a sheet that opens over the page. The button carries the count that the page's app gives with `molten.badge` | No button |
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
   `kind` (`ask`, `inbox` or `home`). It is no longer a tile or a tab as well.

A new forge asks for a copy of the Agent app ([`apps/agent`](../apps/agent)), which the steward installs as
`agent_<forge id>` with its page `ask` in the ask slot. An admin may put another page there, or none. Requests
([`apps/requests`](../apps/requests)) names the inbox in its `app.json` (`"fills": { "slot": "inbox", "page": "waiting" }`),
so a forge that installs it while the inbox is empty has what waits for each person there. A forge that had
Requests before has the inbox filled by an admin in Manage.

A widget, and the page in the ask slot, say how tall they want to be with `molten.resize(height)`: between 60 and
640 CSS pixels (from 28 in a slot, for a single line), and in the ask slot never most of the screen. There, `molten.resize(0)` takes the page off the screen altogether: the strip
has no height, no edge, and nothing to tab into, while the page goes on running and is back as soon as it asks
for a height again. The Agent app does that while its own screen is open.

A page in the ask slot usually asks for model runs ([model-runs.md](model-runs.md)): `molten.agent.run` and
`watch` for the conversation, `molten.agent.thread` for a conversation that its owner shares and pays for,
`molten.agent.status()` for whether anything would pay for a run,
`molten.navigate({ settings: true })` to send somebody to connect a model, and `molten.looking()` for the app and
page that are open above it. It gets no more rights than any page: its runs reach beyond its own app only if an
admin let that app's agent act forge-wide.

## A page inside a page

A page can have a page of another app of its forge shown inside it, live: a chores widget in an agent's answer, a
calendar beside a plan.

```js
const stop = molten.embed({ app: "chores", page: "glance" }, element, { onOpen, onHeight, onGone });
```

- The page gives only the room: `element`, an empty box of its own, as wide and tall as it likes.
- The shell shows the other app's page over that room, in a sandboxed frame of its own, with that app's own
  context and pass, fetched with the viewer's own token for it: exactly as it shows a widget on the home screen.
  The embedding page passes on none of its calls and learns nothing of its records. All it hears is what was found
  (`onOpen({ page, kind })`), how tall the page wants to be (`onHeight`, as a widget says it with `molten.resize`;
  without `onHeight` the bridge makes `element` that tall), and that it is gone (`onGone({ code, why })`).
- `{ app }` with no page is the app's widget, or its main page if it has none. The page shown is told its `kind` is
  `embed`, and can have nothing shown inside itself.
- The bridge says where the room is in the page's viewport whenever that changes, and what it is scrolled under.
  The shell keeps the frame there, cut to the embedding page's own frame and to that, so it is never drawn outside
  the page that asked or over the shell. While something of the embedding page lies over the room (a menu, a
  sheet), the frame is out of sight.
- Only apps of the same forge, only for somebody who may open the page themselves, and 8 at a time in one frame
  (`too_many_embeds`). It ends when `element` leaves the document, when `stop()` is called, or when the embedding
  frame goes or leaves its page.

The embedding page decides where the room is and how much of it shows, so it could show a part of another app's
page under words of its own. The apps of a forge are the forge's own, and an agent's answer names only which app
and page is shown.

The Agent app does this for a fenced `molten-widget` block in an answer, and keeps only those near the screen live.

## A place in an app

Where somebody is comes in three kinds, and a page uses each for what it is.

| | What it is | Where it lives | How a page uses it |
| --- | --- | --- | --- |
| `at` | Where in the app: the note, folder or request that is open | The forge's address: `#/f/<forge>/<app>[/<page>]?at=<text>` | `me.at`, `molten.setAt(at)`, `molten.onAt(fn)`, `molten.navigate({ app, page, at })` |
| `with` | Something handed over once to the page gone to | Nowhere: the shell passes it on and forgets it | `molten.navigate({ app, with })`, `molten.onArrive(fn)` |
| `keep` | How the page was left: a sort order, a draft, a tab | The shell, for this browser tab and this page | `molten.keep(value)`, `await molten.kept()` |

- `at` is the page's own text, up to 200 characters, usually a record's id. `molten.ready` gives it (`""` when
  the address names none). Read it as carefully as anything typed: anybody can write an address.
- `molten.setAt(at)` says where the person now is. It makes a step in the browser's history, so Back closes
  what was opened; `setAt(at, { replace: true })` changes the address without a step, for moving between
  siblings. Saying the place that the person just came from is the step back and not a new one, so a Close button
  and the browser's Back are the same thing.
- When the address changes under an open page (Back, Forward, a link, another page's `navigate` to it) the page is
  not made anew. It hears the new place with `molten.onAt((at) => ...)`. It is not told of a place it set itself.
- Only a page that is open by itself has a place. A widget or a page in a slot calls `navigate` with `at` to open
  its app there. A page sets only its own place, and `navigate` stays within the forge.
- A link to a thing in another app is `at`. `with` is for what does not belong in an address, up to 2 KB of JSON.

A frame is made anew when the app is updated, when the viewer's role changes, and when a page makes a history
step of its own inside its frame and the person goes back over it. In each case the new frame gets the same `at`
and the same `kept()`, so a page that keeps what cannot be read from its records comes back as it was. The
shell says that a page left Molten only when it keeps leaving.

## What a page asks the shell for

A page in a sandboxed frame has no clipboard, no downloads and no storage of its own.

- `molten.copy(text)`, from a press: the text is on the person's clipboard (the shell takes up to 20,000
  characters). It rejects with
  `not_copied` only when neither the frame nor the shell could do it.
- `molten.save({ name, data, type })`: a download of text or bytes under that name.
- `molten.upload(record, id, fileOrBlob, { input, onProgress })` and `molten.file(record, id, { type,
  onProgress })`: a record's file, sent and read back. See "Files" below.
- `molten.badge(count)`: how many things of this app wait for whoever is looking, 0 for none. The count is on the
  app's tile on the home screen, and on the inbox button when a page of the app fills the inbox. The shell
  holds the last count said in this browser tab, so the page that fills the inbox, or a widget, which are open
  whenever the home screen is, is the one to say it.
- `molten.ready` lists the forge's apps that the viewer can open: `apps: [{ name, title, pages: [{ name, title,
  kind }] }]`, beside `people`. `molten.onPeople((me) => ...)` is called with all of `ready` as it is now when
  somebody joins, leaves or changes role, or an app is installed, removed or renamed.

## Files

A record type with a `Blob` field has a file: bytes that the node keeps, up to 8 MiB (8,388,608 bytes,
`molten.fileLimit`; an app sets less for its own with `@temper.file_limit(n)` on the field). A page reaches no
server, so the shell sends and reads the bytes for it, for the page's own app and as the viewer. Who may send a
file is who may make the move that takes it, and who may read it is who may read the field.

```js
// The bytes come with the record's one move that takes a Blob, and `input` is what else that move takes.
const row = await molten.upload("Photo", molten.newId(), file, { input: { title }, onProgress: (sent, of) => bar(sent / of) });
row.fields.picture;                                   // { hash, size }
const blob = await molten.file("Photo", row.id, { type: file.type });   // the node keeps no type: the record should
img.src = URL.createObjectURL(blob);                  // shown in the page, or molten.save({ name, data: blob })
```

- `upload` rejects with `{ code: "too_large", why }` before it sends anything of a file over the limit, with
  `offline` when the bytes could not be sent after three tries, and with the node's refusal otherwise. If the move
  makes the record, nothing is there until all of it is: a failed upload leaves no record, and trying again under
  the same id makes it once (`record_exists` says an earlier try did arrive).
- What goes in `input` is sealed into the address the node gives for the file, which holds a few kB. A long text
  belongs in a move of its own.
- The shell asks the node for an address for the one file (`POST …/tdata/<Record>('<id>')/$value` with `{ input }`),
  which holds for five minutes under one key, and sends the bytes there with `PUT` and their SHA-256. Reading is
  `GET` on the same path. A program with a token does the same.
- `file` hands the page a Blob, never an address: nothing in a frame can fetch from Molten.

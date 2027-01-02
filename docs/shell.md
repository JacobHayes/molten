# The shell

The shell (`shell/`) is the one part of Quicksilver's screen that is trusted: static files that hold the sign-in and
make every request. Everything else on a screen is a page of some app, in a sandboxed frame that holds no token.
So the shell keeps only what a page could not be trusted with, and what has to be there before any app is.

## What it keeps, and why

- **Sign-in, invites, device links and the tokens.** A page that held these could act as the person anywhere. The
  shell has a token for Quicksilver's own automaton, and one for each app of each forge, which counts for that app there
  alone (`tokenFor(forge, app)` in [`js/session.js`](../shell/js/session.js)). Two forges may each have an app of the
  same name, so the shell keeps nothing by an app's name alone.
- **The bar and the menu behind your name**: which forge you are in, the way home, your look, leaving. They have to
  work when every app is broken.
  With an app open the bar names it, and that name is also the way to the forge's other apps. The menu is on
  every screen of a forge, an app's included. On a home screen that a page fills, the bar has the way to the apps
  that the page left no tiles for. A device link and an invite link are also shown as a QR code, drawn in the
  browser (`js/qr.js`). A form sends once: a second press waits for the first to be answered. The browser's tab
  is called after the screen, with how many things the forge's apps say wait for the person. What goes wrong is
  said over the screen, wherever on it the person is, until they put it away.
- **The go-to list** (the magnifier on every bar, Ctrl or Cmd with K). What the shell knows without asking is there
  with the first key: the forge's apps and pages, the shell's own screens, things to do (`actionsIn`), themes, and the
  types of record that the apps keep ("Tasks › Task", which opens the app). Then the records come.
  - The types are the `records` of `GET .../automatons/<app>/surfaces`: those that the viewer may read some of.
  - Records are asked for from two letters on, a tenth of a second after the last key, with
    `GET /api/tenants/<forge>/search` (`js/search.js`). Each word has to be the start of a word in one of the
    record's texts. The node finds them by what the viewer may read, field by field, and in no other forge. The shell
    names the forge's apps that have a page, so one that was put away is not searched.
  - Each app is asked by itself, four at a time and the open one first, so a big app holds up no other. The answers of
    the first 40 ms are shown together: the open app, then those with the words in a title, then the last changed. The
    open app is waited for up to 300 ms, so that its records come first also when another answers sooner. An app
    that answers later goes below, and what is there does not move. The last line says which apps are still looking, or
    could not be searched. The next key drops what is still being asked. An app has five records, and more on asking.
  - `e2e/search-speed.mjs` measures how long a search takes, by how many records there are and how long they are.
  - A record opens in its app at `?at=<its id>`, and the page hears `{ record, id }` as `with`, since an id does not say
    what it is of. A type is handed over as `{ record }`. A page that does not look at `at` shows what it always does.
  - The token is one for the whole forge that makes no moves (`POST /auth/token {"tenant","read_only":true}`).
- **Icons** (`js/icons.js`): one set for the whole shell, for what has a usual sign: forges, search, home, inbox,
  feedback and close. Each button says in `aria-label` and `title` what it does. What has no usual sign keeps its word.
- **Switching forges** (the forge's name on the bar with the stacked sheets, the menu behind your name, or Ctrl or Cmd
  with Shift and K). A browser is at one server and lists that server's forges. In the Quicksilver app
  ([client.md](client.md)) the same button and keys open the app's own list, of the forges on every server you use. "Add
  a forge" (`#/new`) makes one, or takes an invite that is pasted. Every list of forges has that one icon.
- **Feedback** (the button on every bar, Ctrl or Cmd with /, and the list at `#/f/<forge>/-/feedback`): what a
  person has to say about what they see, with where they were. See [feedback.md](feedback.md).
- **The screen of somebody who is in no forge.** It says which of three things happened: they left the forge they
  were in, they are in it no more (an admin took them out, or they left on another device), or they were never in
  one. It goes by what this browser last showed them, since a forge's record is no longer theirs to read. In the
  last case the browser is one that Quicksilver does not know, whoever holds it, so the screen says each way in (a passkey
  or Tailscale where the server has them on, a device link, an invite, a link from an owner of the server, `quicksilver sign-in owner-link` on the machine) and takes a link
  that is pasted. See [signing-in.md](signing-in.md). The screen carries which
  it is as `data-nowhere` (`left`, `deleted`, `removed` or `new`).
- **Sharing an app** (`#/f/<forge>/-/share/<app>`, for admins) with people outside the forge, the link that lets one of them
  in (`#share=<forge>.<app>.<code>`), and "Shared with you", which is the home of somebody in no forge
  ([`js/shares.js`](../shell/js/shares.js), [sharing.md](sharing.md)). A shared app is at the address it has in its forge, and its page
  gets the same host as a public one: the app's own records and nothing more.
- **What waits for a yes.** Saying yes makes a move as you, so no page may draw the question or press the button.
- **Settings** (`#/f/<forge>/-/settings`, for everyone): your provider connections, how you sign in, which connection pays for your next
  run here, lending one to the forge, and keys for agents of your own from outside: for the apps that are here, or
  for the whole forge, which an admin approves first. A provider key is typed here
  and nowhere else. It is sealed in the browser to the node's public key, and only the sealed text is sent (Sealing, below).
  An owner of the server also has every forge and everybody on it there, and deletes one of them by typing its name
  ([`js/owners.js`](../shell/js/owners.js), [`js/removals.js`](../shell/js/removals.js), [running.md](running.md#from-the-screens-and-over-the-api)).
- **Manage** (`#/f/<forge>/-/manage`, for admins), in five parts with a tab and an address each. People
  (`/-/manage/people`, which the bare address is too): invites, people and roles, and the keys for the whole forge
  that people asked for (approve, decline, take back). Apps (`/apps`): the apps that can be installed, and why
  one that was asked for did not come; the forge's apps and whether each one's agent may act forge-wide; the ones that
  were put away; and what fills the slots. **Put away** takes an app off every screen, and nobody has a role in it any
  more. Its records and its name stay, and **Bring back** has it all there again. Look (`/look`). Secrets
  (`/secrets`): the keys that the forge's apps call outside services with, and the addresses that such services call. Forge
  (`/forge`): what it is called, and deleting it. A last tab, All (`/-/manage/all`), is
  every part on one long screen. An open invite keeps its link to copy again until it is used or taken back. A key is typed there and nowhere else, and always set together
  with the address it may be sent to (below).
- **The frames and the bridge** (`bridge.js`): the shell makes each call a page asks for, for that frame's app and
  as whoever is looking.
- **A page of one app inside a page of another** (below): a page that passed another app's calls on could act in
  that app, so the shell shows the other page itself.

## How it opens

`scripts/shell.mjs` builds `shell/` into the `shell` folder of Quicksilver's data at every start, and the gateway serves
that. A released binary has it built already. There is no step to run by hand: change a file, start Quicksilver again,
reload.

- **One script and one stylesheet**, named after what is in them, under `assets/` with the fonts. The gateway has a
  browser keep those for good, so a second visit fetches none of them. A browser opens `index.html` from what it
  kept as well, for up to 30 days (the gateway's `--ui-keep-secs`), and the page then asks the server whether there is a
  newer one. If there is, and nobody has touched the page yet, it opens again as that one. Otherwise it says
  "Quicksilver was updated", with a button. Without the server it says which one it cannot reach and goes on by
  itself once it can. A sign-out loads the page from the server. `bridge.js`, `page.css`, `chat-box.js`, `vendor/mermaid.min.js` and
  `quicksilver-machine.mjs` are at fixed addresses, which app pages and people use. So are `install.sh`, which installs the
  `quicksilver` binary, `machine.json`, which says how this Quicksilver talks to machines, and, where Quicksilver runs from a binary,
  `bin/quicksilver-<system>.gz` ([`cli/offer.mjs`](../cli/offer.mjs)).
- **The frame first.** `index.html` has in it what draws the bar, with the forge's name and a place for each of its
  apps as this browser last had them (`early.css`, `js/early.js`). It also asks at once who this browser is, for the
  forge, and for each app's token and pages, while the script is still on its way. The shell takes those answers
  over if they are there and asks by itself if not.
- **Reads before sockets.** A type of record is read in one request, which also says where its changes stand, and is
  followed from there over a socket. No socket is opened before the first screen is drawn. An app is asked for its
  themes when somebody opens a place where one is picked.
- **A page's frame fetches neither the bridge, `page.css` nor `chat-box.js`.** Each sandboxed frame has a cache of its own, so the
  shell puts the text of each into a page in place of its usual tag. A page that names them another way, or
  has a content security policy of its own, fetches them as before.

`e2e/boot.mjs` holds how many requests there are before home can be used, and how many of them wait for one another.

## Sealing

A secret that somebody types is sealed in their browser to the one program that may open it, so the gateway, a proxy in
front of it and the records have only the sealed text. There is one scheme, in
[`system/sealing.mjs`](../system/sealing.mjs), and nothing to choose:

| What | Who opens it | With the key in |
| --- | --- | --- |
| A model provider's key, and an app's key that is set under Manage, Secrets | the node | made from `vault.key` of the data |
| What signs the app on a phone or computer in | that app | its memory, for ten minutes |

- **How.** ML-KEM-768 and X25519 together (X-Wing) agree on a secret, and the text is under AES-256-GCM with it.
  Somebody who keeps a sealed text for a later quantum computer has to break both. What a text is for is bound in: the
  app, the key's name and version and where it may be sent. It opens for nothing else.
- **With what.** In the browser, `@noble/post-quantum` and `@noble/ciphers` (MIT): a file of 24 kB packed
  that is fetched when something is first sealed. It needs nothing that a browser keeps for `https`. In the node,
  Blood's own X25519 and AES with the C of [mlkem-native](https://github.com/pq-code-package/mlkem-native)
  (Apache-2.0, ISC or MIT) for ML-KEM, which `blood build` compiles in from source. In the app, the `x-wing` crate (Apache-2.0 or MIT).
- **At rest** the node keeps keys under AES-256-GCM with a key of its own. There is nobody to agree on a key with
  there, so there is nothing for a quantum computer to break either.
- **A page of an app seals nothing** and is given no key. A person sets an app's keys in the shell, and an agent of
  theirs through the connector, which is on the server already.
- **A provider's key** goes over the connection's record, sealed, and the runner hands it to the vault without being
  able to open it. From then on a request names the key (`{{connection_<id>}}`) and goes through the node, which
  writes the key in and passes the answer on as it comes ([`runner/keys.mjs`](../runner/keys.mjs)). It does so only for
  the address that the key was given for. What a ChatGPT sign-in gives is kept and used the same way: the runner has it
  for as long as it takes to hand it on.
- **A lost key file** means that the secrets are entered again. A connection then says that its key does not open.

## Secrets

An app names its keys in its source (`@temper.secret`, and the `@temper.egress` each one goes out through) and
never holds them: they are in the node's vault. Under Manage, an admin sees for each app the keys it names, whether
each is set and where it may be sent, and sets, replaces or deletes one. [`templates/notify`](../templates/notify) is a small
app that needs one.

- **A key always has a pin.** Setting one takes the address it may go to (`https://host`, filled in from the app's
  source), and there is no way to set one without. The node puts a pinned key on the app's calls to that address
  and on nothing else, in every version of the app, and refuses a new version that would send it elsewhere. So
  whoever may change an app cannot send its keys somewhere of their own.
- **How it is written.** The browser seals the key to the node's public key and writes it through the gateway as the
  person, always with the pin (`x-temper-vault-for`), then reads the app's keys back: one that the node does not hold pinned as asked is
  deleted again, and the screen says so ([`shell/js/secrets.js`](../shell/js/secrets.js)). Listing and deleting go
  the same way.
- **Who may.** The app's own policy: its source has to say `permit role(admin) on automaton write_vault_key`.
- **Hooks.** A key that checks who calls the app (`@temper.ingress`) goes nowhere, so its pin is the hook itself
  (`ingress:<name>#<verifier>`, as the node's description of the app says it), and nobody is asked for one. The secret
  can be made on the screen. Under the keys stands each hook's address, with the last requests that came to it since
  the node started (`GET .../hooks`, for whoever may deploy the app).

The shell has no agent, no chat and no list of chores of its own. What it shows of a record is put on the
screen as text.

## For people who are not signed in

`public.html` ([`js/public.js`](../shell/js/public.js)) shows one app's page to them, with the same frame and the same host as the
shell, and nothing that is for a forge's people. [public-apps.md](public-apps.md) says when one opens.

## Slots

A slot is a part of the screen that a forge hands to a page of one of its apps. `Forge.slots` says which.

| Slot | Where it is | If it is empty |
| --- | --- | --- |
| `chat` | At the foot of every screen of the forge. Whatever fills it is "the agent". A new forge has the Agent app there | Nothing is there. An admin sees a line that points to Manage |
| `inbox` | Behind the inbox button of the bar, on every screen of the forge: a sheet that opens over the page. The button carries the count that the page's app gives with `quicksilver.badge` | No button |
| `home` | In place of the people, widgets and apps of the home screen. The bar, what waits for a yes and the chat slot stay | The shell's own home screen |

The look is the third thing a forge hands over, by the theme contract and not by a page: see
[themes.md](themes.md). A theme that is worn from an app's Theme record (the forge's, or a person's own pick) is
followed while it is worn: when somebody revises the record, the shell and every frame change at once.

## How an app fills one

1. The app has a named page (a page or a widget, set with `set_app_interface` or the node's
   `/tenants/<forge>/automatons/<app>/surfaces/<page>`).
2. An admin picks it under Manage, "What fills the shell", which is the move
   `Forge.fill { slot, with: "<app>/<page>" }`. An empty `with` empties the slot. A template may name the slot
   that its copy fills when it is installed.
3. The page is shown in the slot, in the same sandboxed frame as anywhere else, and `quicksilver.ready` tells it its
   `kind` (`chat`, `inbox` or `home`). It is no longer a tile or a tab as well, but for a widget in the inbox,
   which is the first tile of the home screen.

A new forge asks for a copy of the Agent app ([`templates/agent`](../templates/agent)), which the steward installs
with its page `chat` in the chat slot. An admin may put another page there, or none. Requests
([`templates/requests`](../templates/requests)) names the inbox in its `app.json` (`"fills": { "slot": "inbox", "page": "waiting" }`),
so a forge that installs it while the inbox is empty has what waits for each person there. A forge that had
Requests before has the inbox filled by an admin in Manage.

A widget on the home screen has the room that its size says, on a grid of cells (`shell/js/sizes.js`, `.grid.widgets` in `shell/shell.css`).
Its page says the sizes that it is made for ([building-apps.md](building-apps.md), "A widget"); the steward reads that and notes it in the
forge's record (`Forge.widgets`), which also has what each person picked (`Forge.sizes`). That record is the first thing the shell reads, so it
has room for a widget before its page is there, in any browser and on a first visit, and nothing below it moves. For the same
reason the home screen is drawn once it is known which parts it has, and not part by part.

A page in the chat or the inbox slot says how tall it wants to be with `quicksilver.resize(height)`: up to 640 CSS pixels, from 28
for a single line, and in the chat slot never most of the screen. There, `quicksilver.resize(0)` takes the page off the screen altogether: the strip
has no height, no edge, and nothing to tab into, while the page goes on running and is back as soon as it asks
for a height again. The Agent app does that while its own screen is open.

A page in the chat slot usually asks for model runs ([model-runs.md](model-runs.md)): `quicksilver.agent.run` and
`watch` for the chat, `quicksilver.agent.chat` for a chat that its owner shares and pays for,
`quicksilver.agent.attach(file)` for a file that goes with a message,
`quicksilver.agent.status()` for whether anything would pay for a run, `quicksilver.agent.stop(id)` to end a run that is
still going (its user may, and the owner of its chat: the run ends `Failed`),
`quicksilver.navigate({ settings: true })` to send somebody to connect a model, and `quicksilver.looking()` for what is
open above it: `{ app, page, at, screen, section }`, where `at` is the place that the page says it is at, and `screen` is `""` with an
app open and else `"home"`, `"settings"`, `"feedback"` or `"manage"` (with the part that is open as `section`), so that
a strip can keep quiet on the shell's own screens, and a model be told where the person is. `quicksilver.agent.onBegin((text) => …)` hears of
"Build your own" on the home screen: put the text in the box and focus it, for the person to finish. It gets no more rights than any page: its runs reach beyond its own app only if an
admin let that app's agent act forge-wide.

## A page inside a page

A page can have a page of another app of its forge shown inside it, live: a chores widget in an agent's answer, a
calendar beside a plan.

```js
const stop = quicksilver.embed({ app: "chores", page: "glance" }, element, { onOpen, onHeight, onGone });
```

- The page gives only the room: `element`, an empty box of its own, as wide and tall as it likes.
- The shell shows the other app's page over that room, in a sandboxed frame of its own, with that app's own
  context and pass, fetched with the viewer's own token for it: exactly as it shows a widget on the home screen.
  The embedding page passes on none of its calls and learns nothing of its records. All it hears is what was found
  (`onOpen({ page, kind })`), how tall the page wants to be (`onHeight`: as it says it with `quicksilver.resize`, and for a widget
  what its size makes it; without `onHeight` the bridge makes `element` that tall), and that it is gone (`onGone({ code, why })`).
- `{ app }` with no page is the app's widget, or its main page if it has none. `{ app, main: true }` is the main
  page even of an app that has a widget, and so is the page called `index`, which is how a model tends to write
  it (unless the app has a page of that very name). The page shown is told its `kind` is `embed`, and can have
  nothing shown inside itself.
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

The Agent app does this for a fenced `quicksilver-widget` block in an answer, and keeps only those near the screen live.

## A place in an app

Where somebody is comes in three kinds, and a page uses each for what it is.

| | What it is | Where it lives | How a page uses it |
| --- | --- | --- | --- |
| `at` | Where in the app: the note, folder or request that is open | The forge's address: `#/f/<forge>/<app>[/<page>]?at=<text>` | `me.at`, `quicksilver.setAt(at)`, `quicksilver.onAt(fn)`, `quicksilver.navigate({ app, page, at })` |
| `with` | Something handed over once to the page gone to | Nowhere: the shell passes it on and forgets it | `quicksilver.navigate({ app, with })`, `quicksilver.onArrive(fn)` |
| `keep` | How the page was left: a sort order, a draft, a tab. Up to 64 KB of JSON | The shell, for this browser tab and this page | `quicksilver.keep(value)`, `await quicksilver.kept()` |

- `at` is the page's own text, up to 200 characters, usually a record's id. `quicksilver.ready` gives it (`""` when
  the address names none). Read it as carefully as anything typed: anybody can write an address.
- `quicksilver.setAt(at)` says where the person now is. It makes a step in the browser's history, so Back closes
  what was opened; `setAt(at, { replace: true })` changes the address without a step, for moving between
  siblings. Saying the place that the person just came from is the step back and not a new one, so a Close button
  and the browser's Back are the same thing.
- When the address changes under an open page (Back, Forward, a link, another page's `navigate` to it) the page is
  not made anew. It hears the new place with `quicksilver.onAt((at) => ...)`. It is not told of a place it set itself.
- A page that shows its records in a list and opens none can still be sent to one: `quicksilver.pointAt()` brings the
  row with that `data-id` into view and marks it.
- Only a page that is open by itself has a place. A widget or a page in a slot calls `navigate` with `at` to open
  its app there. A page sets only its own place, and `navigate` stays within the forge.
- A link to a thing in another app is `at`. `with` is for what does not belong in an address, up to 2 KB of JSON.
- `navigate` also leads to the shell's own screens: `{}` is the forge's home, `{ settings: true }` the person's
  settings, and `{ manage: true }` the screen an admin manages the forge on, with `section` (`"people"`, `"apps"`,
  `"look"` or `"secrets"`) for the part of it to open, and People without one. Somebody who is no admin is not sent there: the
  call rejects with `not_allowed`, so the page can say who to ask. The page `index` of an app is its main page.

A frame is made anew when the app is updated, when the viewer's role changes, and when a page makes a history
step of its own inside its frame and the person goes back over it. In each case the new frame gets the same `at`
and the same `kept()`, so a page that keeps what cannot be read from its records comes back as it was. The
shell says that a page left Quicksilver only when it keeps leaving.

## What a page asks the shell for

A page in a sandboxed frame has no clipboard, no downloads and no storage of its own.

- `quicksilver.copy(text)`, from a press: the text is on the person's clipboard (the shell takes up to 20,000
  characters). It rejects with
  `not_copied` only when neither the frame nor the shell could do it.
- `quicksilver.save({ name, data, type })`: a download of text or bytes under that name.
- `quicksilver.upload(record, id, fileOrBlob, { input, onProgress })` and `quicksilver.file(record, id, { type,
  onProgress })`: a record's file, sent and read back. See "Files" below.
- `quicksilver.badge(count)`: how many things of this app wait for whoever is looking, 0 for none. The count is on the
  app's tile on the home screen, and on the inbox button when a page of the app fills the inbox. The shell
  holds the last count said in this browser tab, so the page that fills the inbox, or a widget, which are open
  whenever the home screen is, is the one to say it.
- `quicksilver.feedback.open({ about })`: the shell's feedback box, over the page, with up to 200 characters of the
  page's own on what it is about. The page does not learn what is written.
- `quicksilver.ready` lists the forge's apps that the viewer can open: `apps: [{ name, title, pages: [{ name, title,
  kind }], provides, fills }]`, beside `people`. `quicksilver.onPeople((me) => ...)` is called with all of `ready` as it is now when
  somebody joins, leaves or changes role, or an app comes, goes or is renamed. `provides` is what the forge uses the app for
  (`["files"]`) and `fills` the slots of the shell that it fills (`["chat"]`).

## Other apps of the forge

A page works in its own app. Of the other apps of its forge that the viewer can open, it may learn and ask this
much, and no page makes a move in another app:

- `await quicksilver.describe(app)` reads what the app keeps and takes, as the node describes it to the viewer (the
  app's OpenAPI description, `GET /api/tenants/<forge>/automatons/<app>/openapi`):
  `{ title, records: [{ name, moves: [{ name, opening, input: [{ name, type }] }] }] }`. `opening` says that the
  move makes a record. `type` is `string`, `integer`, `number`, `boolean`, `array`, `object` or `any`; an input
  may also say `optional: true`, `options: [...]` when it is one of a few texts, `of` for what an array holds, and
  `hint` for the node's own word on it, such as "a user". An app that is not in the forge, or not the viewer's to
  open, is `no_such_app`.
- `quicksilver.can([{ app, record, move, id?, input? }])`: an entry of `can` may name such an app, and the answer is
  then about that app's move, for the viewer. Without `app` it is about the page's own.
- `await quicksilver.requests.raise(input)` asks the people of the forge something through its Requests app
  ([requests.md](requests.md)): it makes `Request.ask` there as the viewer, with `input` passed on as given (up to
  16 KB), and answers `{ id, app }`. In a forge that has no Requests app it rejects with `{ code: "no_requests" }`.
  The Requests app is whichever app the forge uses for requests, and its name is `app` in the answer
  ([building-apps.md](building-apps.md), "Being used by the rest of Quicksilver").
- `await quicksilver.requests.state(id)` says how far such a request is, for a page that shows the progress of what it
  asked: `{ status, outcome, answered, asked, waiting }`. `status` is `Open`, `Settled`, `Lapsed` or `Withdrawn`,
  `outcome` what it came to (`""` while it is open), `answered` and `asked` are counts, and `waiting` the ids of
  those who have not answered yet, whose names `ready.people` has. A request of nobody by name is asked of everyone
  in the forge who holds the role it asks for (any but viewer if it asks for none), its requester left out. Nothing of
  what anybody said is told. `quicksilver.requests.watch(id, fn)` says the same now and whenever it changes (`fn(null)`
  for a request that is not there), and answers with a way to stop. The id is the one `raise` answered, or the one a
  move of the app's own gave `Request.raise`; the shell reads the request with the viewer's own token for Requests, so
  it is told only of requests that the viewer may read. An id that is none is `no_such_request`.
- `await quicksilver.look.wear(id)` puts one of the page's own app's themes on for whoever is looking: its `Theme`
  record of that id ([themes.md](themes.md)), as picking it in the menu behind their name does. With
  `{ forge: true }` it becomes the forge's theme: the shell asks the person first, and only an admin is asked
  (`not_allowed` for anybody else, `not_worn` after a no). `no_such_theme` for an id the app keeps no theme under.
  It answers `{ theme, forge }`. A page wears only its own app's themes.

## Dropped files and folders

A frame takes the drag events over it, and a page in a sandboxed frame is not let read a folder that is dropped
on it. So the shell does it:

```js
const stop = quicksilver.onDrop((items, { cut, folders }) => {
  for (const { file, path } of items) upload(file, path);   // path: ["trip", "photos"], or [] for a loose file
}, { onOver: (over) => zone.classList.toggle("over", over) });
```

- While files are dragged over the window, the shell lays a sheet of nothing over the frame of each page that
  called `onDrop`, takes the drop there, and reads every dropped folder through (`webkitGetAsEntry`). A drag that
  comes in over the frame itself is said by the frame's bridge, and the sheet is up before it has moved far.
- The page is handed `File` objects with the names of the folders each was in, outermost first. `folders` lists
  every folder that was dropped or found, the empty ones too, so that a page can make them.
- One drop hands over 500 files at most. `cut` is true when there were more, and the page says so.
- A page that did not call `onDrop` is left alone, and so is a drag of anything but files.

## Files

A record type with a `Blob` field has a file: bytes that the node keeps, up to 8 MiB (8,388,608 bytes,
`quicksilver.fileLimit`; an app sets less for its own with `@temper.file_limit(n)` on the field). A page reaches no
server, so the shell sends and reads the bytes for it, for the page's own app and as the viewer. Who may send a
file is who may make the move that takes it, and who may read it is who may read the field.

```js
// The bytes come with the record's one move that takes a Blob, and `input` is what else that move takes.
const row = await quicksilver.upload("Photo", quicksilver.newId(), file, { input: { title }, onProgress: (sent, of) => bar(sent / of) });
row.fields.picture;                                   // { hash, size }
const blob = await quicksilver.file("Photo", row.id, { type: file.type });   // the node keeps no type: the record should
img.src = URL.createObjectURL(blob);                  // shown in the page, or quicksilver.save({ name, data: blob })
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
- `file` hands the page a Blob, never an address: nothing in a frame can fetch from Quicksilver. When the bytes could
  not be fetched (no connection, or one that broke off) it rejects with `{ code: "offline", why }`, as `upload`
  and a move do, with a `why` that is fit to show a person. A file that is not there is the node's 404.

## Files of the forge

`await quicksilver.files.pick({ most })` has whoever is looking pick files that the forge's Files app keeps, in a list
that the shell draws over the screen: folders, a search, up to `most` of them. It works only after a press in the page.
It answers `[{ app, thing, id, name, kind, size }]`, or `[]` if they closed it, and in a forge with no Files app that
they can open it rejects with `{ code: "no_files" }`. Such an entry goes into the `files` of a model run as it is
([model-runs.md](model-runs.md#files)). `await quicksilver.files.bytes(entry)` gives the file as a Blob. A page reads
the files that were picked in it, for as long as it is open, and no other: anything else is `not_picked`.

## A key for a program of the app's own

`quicksilver.key.make({ name, moves })` asks the person, through the shell, for a key that a program of this app holds
somewhere else: a machine's program, a worker. It acts as that person, in this app, with the named moves alone,
until the key is taken back (`quicksilver.key.revoke(id)`, or under Settings) or for 30 days. It answers
`{ id, key, expiresAt, origin }`.

With `code: true` it answers `{ id, code, expiresAt, origin }`: 16 characters in place of the key, for a command
that the person pastes on another machine. The program trades the code for the key with
`POST <origin>/auth/redeem {"code": "<code>"}`, which answers `{ key, expiresAt }` once, within ten minutes
(`expiresAt` of `make` is when the code ends), and needs no sign-in. A code that was used, has ended, or was made
before the gateway was last started is a 404. `Session.agentKey`, `forgeKey` and `workerKey`
([`shell/js/session.js`](../shell/js/session.js)) all take `{ code: true }`, so the shell's own "Agents from
outside" can hand out a code the same way.

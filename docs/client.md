# The client

`client/` is an app for computers and phones that opens Molten servers. It is a frame, made with Tauri 2: each server
serves its own shell, and the app shows that shell in the system's webview. So a server and its screens are always of
one version, and what the app has to know about Molten is how to find the shell.

It is early. It is built from source, it is in no release, and it is not in any store.

A **server** is one running Molten, at one address. A **forge** is a place on a server with its own apps and people. A
person goes from forge to forge; servers matter to them when they add one, remove one, or something is wrong with one.

## What it does

- **One list of forges** (`client/src/list.js`), of every server you use, grouped by server. Ctrl or Cmd with Shift and K opens
  it, as does the icon with the stacked sheets that every such list has, in the shell too. Ctrl or Cmd with 1 to 9 goes
  to a forge. Going to one on another server takes the place of the window in front; with Ctrl or Cmd held, it opens
  beside it. The Forges menu has the same list.
  It is the shell's own list: the rows, cards, fields and buttons are `shell/js/parts.js`, which the shell's switcher and
  sign-in screens are made of too, in the shell's styles and fonts and the default theme, light or dark as the device is.
  `client/ui.mjs` builds them into the app (`client/ui/`, which is generated). What only the app has is where the
  servers come from and what is done about one. Switching between forges of one server, making a forge, joining one and
  signing in are the server's own shell's, and the app has none of them.
- **Adding a forge** asks where: on a server you already use (its shell has the form for that), or on another server,
  by its host, its address, or an invite, sign-in or owner link. The part of a link after the `#` goes to that server's
  shell, which does with it what it does in a browser.
- **Looking after a server** is in the list as well, behind Manage at its name. Removing one signs this device out of
  it and deletes everything the app kept for it.
- **Starting** opens the server that was open last. If it does not answer, the app says so and shows the list.
- **Links** that lead to another address open in the system's browser. One into the shell of the same server is
  followed in place.
- **Downloads** go to the downloads folder, or on a phone into the app's documents, which the Files app shows.

The forges in the list are what each server's shell last said of itself, so a forge that somebody made elsewhere is
there once that server has been opened again.

## How a server is known

The app asks for `/.well-known/molten?nonce=...`, with nobody signed in:

```
{"product":"molten","shell":"/apps/molten/ui/","levels":{"client":1},"server_id":"...","key":{...},"proof":"..."}
```

`scripts/dev.mjs` says the first three. The gateway adds `key`, its public key, `server_id`, the key's thumbprint, and
`proof`: an ES256 signature over `temper-gateway-proof:<nonce>`, where the nonce is 16 to 128 letters, digits, `-` or
`_`. The app checks the signature over a new nonce the first time it opens a server after it was started (`src/proof.rs`):

| The server holds | The app |
| --- | --- |
| no key that is known, at a new address | keeps the key and opens it |
| the key it had | opens it |
| the key of a server that is in the list, at a new address | says so, and asks whether to use the new address |
| another key than before, or none any more | warns, and opens nothing until somebody says that it was set up anew |
| a key that it cannot prove it has | does not open it |

A server of before there were keys is taken if `/apps/molten/ui/` is a Molten shell, and its key is kept once it has one.
Plain `http` is for this computer and private networks alone.

**What the proof does not say** is the address. Somebody in between can pass the nonce on to the real server and hand
back its proof. So a new address is never taken without asking, and no sign-in goes along to it: people sign in there
once more. Over `https`, being in between takes a certificate for the server's name.

## A sign-in in front of a server

Something may ask who you are before the server is reached at all, as Cloudflare Access does. The app shows that page
in the server's own window, lets it lead where it leads (other addresses included), and asks the server for its key once
its shell has come. Whatever address was led to on the way is remembered for that server, for when the session runs out.
The page is given nothing of the app's, not even `moltenApp`.

Google refuses its sign-in inside any app's webview. A front that signs in with Google has to offer another way as well,
such as a code by mail.

## What each server keeps here

Cookies and storage are kept apart by server and not by host: a `WKWebsiteDataStore` of its own on Apple's systems, a
folder of its own on Linux and a profile on Windows. So two servers on one host do not sign each other out. The app
deletes any that belongs to no server in its list when a server is removed, and at each start. An iPhone does not let go
of one while the app runs, so there it is emptied at once and the empty store goes at the next start. Android has one
place for all of them.

## What a server's page can do

Nothing, natively. `client/capabilities/servers.json` lists the app's commands and gives them to its own screen. It names
no remote address, so Tauri refuses whatever a server's page or an app's frame in it calls. `whither` in
`client/src/frame.rs` says where a page may go. A page of the server's own address finds one thing in its window:

```
moltenApp.version           // of the app
moltenApp.servers()         // to the list
moltenApp.placed()          // "I show a button for that", or a phone puts one of its own at the foot of the page
moltenApp.forges(list, at)  // the forges here, as [{ id, title }], and the id of the open one
```

It is in the page itself and not in the frames of apps. These go to `molten://` addresses with a key that is made at
each start, which the app takes for itself and never loads. The app registers no such scheme with the system.

## Building it

Rust 1.92 or later and Node. On Linux also `libwebkit2gtk-4.1-dev librsvg2-dev libxdo-dev` (as Debian calls them). It
runs on macOS 14 and iOS 17 or later.

```
mise run client                          # the app for this computer, into client/target/release/bundle/
cd client && npm run tauri -- dev        # run it from source, after `npm ci`, `npm run icons` and `npm run ui`
```

The icons are made from `shell/icon.svg` and are not in the repository, and neither are the Xcode and Android projects.

### For an iPhone

`mise run client-ios` makes a signed `.ipa` on a Mac with Xcode, `xcodegen` and CocoaPods, and with
`-- --hangar <address>` sends it to a Hangar, from which the devices that the profile names install it. Who signs is said
from outside, and nothing of it is in this repository: `client/ios.mjs` has the names. `MOLTEN_MAC=<host>` does it on a
Mac that ssh reaches.

### Using it as a person does

`mise run client-try` builds the app, starts two servers and goes through it on a Mac and on an iPhone's simulator:
adding servers, setting up, switching, making a forge, a dialog, a server that moved, one that is somebody else now, a
sign-in in front of one, and removing one. `MOLTEN_MAC` works here too, `MOLTEN_CLIENT_PICTURES=<folder>` leaves a picture
of each step, and `-- mac` or `-- iphone` does one of them. It is not in CI.

- The simulator is tapped from outside with `idb`, which works over ssh. `simctl` only takes pictures.
- On a Mac, tools from outside need a screen that is unlocked and somebody's leave to control the computer. So the app
  presses its own window: `src/drive.rs`, a feature that no release build can have, hands WebKit the events of a mouse and
  presses the buttons of dialogs. The keys are tried by choosing what the menu has at them, since a menu takes keys only
  for the app in front.

## What to know when changing it

- wry, which Tauri shows pages with, has no `alert` or `confirm` on Apple's systems: `confirm` would answer no to
  everything. `src/dialogs.rs` adds both. `prompt` is still missing there and answers `null`.
- iOS never says that a window was destroyed, and goes on with its webview. `forget` in `src/frame.rs` has what follows.
- The Android side compiles nowhere yet. Known to be missing there: downloads, a store for each server, and trust in
  certificates that were added to the phone.

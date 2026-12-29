# The client

`client/` is an app for computers and phones that opens Molten servers. It is a frame, made with Tauri 2: each server
serves its own shell, and the app shows that shell in the system's webview. So a server and its screens are always of
one version, and what the app has to know about Molten is how to find the shell.

It is early. It is built from source, it is in no release, and it is not in any store.

## What it does

- **Servers.** One screen of the app's own (`client/ui/`): add a server, open one, remove one. What is typed or pasted
  may be a host, an address, or an invite, sign-in or owner link; the part after the `#` goes to that server's shell,
  which does with it what it does in a browser. The app opens the last server when it starts. If that one does not
  answer, it says so and shows the list.
- **A window for each server** on a computer. The Servers menu has them with Ctrl or Cmd and 1 to 9, and the list with
  Ctrl or Cmd, Shift and S. A phone shows one server at a time; the way back is Servers in the shell's menu.
- **Signing in** is the server's own cookie, kept in the webview. Removing a server signs this device out of it.
- **Links** that lead to another address open in the system's browser. One into the shell of the same server is
  followed in place.
- **Downloads** go to the downloads folder, or on a phone into the app's documents, which the Files app shows.

## How a server is known

The app asks for `/.well-known/molten`, with nobody signed in:

```
{"product":"molten","shell":"/apps/molten/ui/","levels":{"client":1},"server_id":"...","key":{...}}
```

`scripts/dev.mjs` says the first three, and the gateway adds `key`, its public key, and `server_id`, the key's thumbprint.
With `?nonce=` and 16 to 128 letters, digits, `-` or `_` it adds a `proof` that it holds the key: an ES256 signature over
`temper-gateway-proof:<nonce>`. The app reads `product`, `shell`, `server_id` and a `title` if there is one, and does not
ask for a proof yet. `product` is needed and the rest is not. A server that has no such file is taken if
`/apps/molten/ui/` is a Molten shell, so older servers work. Plain `http` is for this computer and private networks alone.

## What a server's page can do

Nothing, natively. `client/capabilities/servers.json` lists the app's commands and gives them to its own screen. It names
no remote address, so Tauri refuses whatever a server's page or an app's frame in it calls. `whither` in
`client/src/frame.rs` says where a page may go. A page finds one thing in its window:

```
moltenApp.version     // of the app
moltenApp.servers()   // back to the list
moltenApp.placed()    // "I show a button for that", or a phone puts one of its own at the foot of the page
```

It is in the page itself and not in the frames of apps. `servers()` goes to `molten://servers` with a key that is made at
each start, which the app takes for itself and never loads. The app registers no such scheme with the system.

## Building it

Rust 1.90 or later and Node. On Linux also `libwebkit2gtk-4.1-dev librsvg2-dev libxdo-dev` (as Debian calls them).

```
mise run client                          # the app for this computer, into client/target/release/bundle/
cd client && npm run tauri -- dev        # run it from source, after `npm ci` and `npm run icons`
```

The icons are made from `shell/icon.svg` and are not in the repository, and neither are the Xcode and Android projects.
For an iPhone simulator, on a Mac with Xcode, `xcodegen` and CocoaPods:

```
npm run tauri -- ios init
npm run tauri -- ios build --debug --target aarch64-sim
```

## What to know when changing it

- wry, which Tauri shows pages with, has no `alert` or `confirm` on Apple's systems: `confirm` would answer no to
  everything. `src/dialogs.rs` adds both. `prompt` is still missing there and answers `null`.
- On Linux each server has a place of its own for cookies. On Apple's systems they share one, so two servers on one
  host with different ports sign each other out.
- Something in front of a server that signs people in at another address does not work in the app: that page opens
  in the system's browser.
- The Android side compiles nowhere yet. Known to be missing there: downloads, and trust in certificates that were
  added to the phone.

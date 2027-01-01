# The client

`client/` is an app for computers and phones that opens Quicksilver servers. It is a frame, made with Tauri 2: each
server serves its own shell, and the app shows that shell in the system's webview. So a server and its screens are
always of one version, and what the app has to know about Quicksilver is how to find the shell.

It is early. For a Mac, [releases](https://github.com/JacobHayes/quicksilver/releases) after 0.8.0 have it. For iPhones and iPads it goes to
people through TestFlight, and is in no release, since an `.ipa` that somebody downloads installs nowhere. For everything else it is built
from source.

A **server** is one running Quicksilver, at one address. A **forge** is a place on a server with its own apps and
people. A person goes from forge to forge; servers matter to them when they add one, remove one, or something is wrong
with one.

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
- **Starting** opens the server that was open last, at once, from what the app kept of its shell (below). If the server
  does not answer, the list says "Can't reach" at its name, with its forges still there.
- **Links** that lead to another address open in the system's browser. One into the shell of the same server is
  followed in place.
- **Downloads** go to the downloads folder. An iPhone keeps the file in the app's documents, which the Files app shows,
  and asks at once where else it is to go. Android puts it in Downloads and says so.
- **Pages of apps need nothing for either.** `target="_blank"`, `window.open` and `download` on a link, to a `blob:` or
  `data:` address too, do in the app what they do in a browser. `shell/bridge.js` sees to it, which is in every page.
  Two things it cannot catch: a page that sets its own `location` to another site, and a form with a target.

The forges in the list are what each server's shell last said of itself, so a forge that somebody made elsewhere is
there once that server has been opened again.

## How a server is known

The app asks for `/.well-known/quicksilver?nonce=...`, with nobody signed in:

```
{"product":"quicksilver","shell":"/apps/quicksilver/ui/","levels":{"client":1},"server_id":"...","key":{...},"proof":"..."}
```

`scripts/dev.mjs` says the first three. The gateway adds `key`, its public key, `server_id`, the key's thumbprint, and
`proof`: an ES256 signature over `temper-gateway-proof:<nonce>`, where the nonce is 16 to 128 letters, digits, `-` or
`_`. The app checks the signature over a new nonce the first time it opens a server after it was started
(`src/proof.rs`):

| The server holds | The app |
| --- | --- |
| no key that is known, at a new address | keeps the key and opens it |
| the key it had | opens it |
| the key of a server that is in the list, at a new address | says so, and asks whether to use the new address |
| another key than before, or none any more | warns, and opens nothing until somebody says that it was set up anew |
| a key that it cannot prove it has | does not open it |

A server of before there were keys is taken if `/apps/quicksilver/ui/` is a Quicksilver shell, and its key is kept once
it has one. Plain `http` is for this machine and private networks alone.

**What the proof does not say** is the address. Somebody in between can pass the nonce on to the real server and hand
back its proof. So a new address is never taken without asking, and no sign-in goes along to it: people sign in there
once more. Over `https`, being in between takes a certificate for the server's name.

## Opening at once

The gateway lets a browser keep `index.html` for 30 days, and what it names for good (docs/shell.md, "How it opens").
The app has no store of its own for this. It relies on the same one, in the webview.

On Apple's systems and Android the app opens the last server's window from what is kept there, without the network,
while it asks the server for its proof. Until the proof has come the page sends no request: `shell/js/early.js` waits
for `quicksilverApp.sure`. If the server does not answer, or holds another key, the window is put away and nothing was
sent. This is not done for a server without a key, one with a sign-in in front of it, or one whose shell does not wait
yet. On Linux and Windows the window opens once the server has answered.

A sign-out, and a cookie that the server no longer takes, make the page load anew from the server.

## Links from outside

The app takes two kinds. Either opens at once if its server is in the list, with all that it says after the `#`: an owner's link, an
invite or a link that signs in does there what it does in a browser, and the shell asks what it asks there. A link to a server that is not in the list is
a question on the list first.

- **`qs://open?u=<address>`** is the app's own scheme, and works for every server. The shell in a phone's browser
  has "Open in the app" for it, on servers that name an app.
- **`https://<server>/apps/quicksilver/ui/`**, which opens in the browser where there is no app. Apple's systems and
  Android both want the app to name the server when it is built, and the server to name the app. So this is for servers
  that are known when the app is built, and a server of your own takes an app that you build, or the scheme above.

| Who says it | What | To what |
| --- | --- | --- |
| the app, when it is built | `QUICKSILVER_APP_DOMAINS=quicksilver.example.com,...` | `client/ios.mjs`, `client/android.mjs` |
| the server, when it starts | `QUICKSILVER_APPLE_APPS=<team id>.<bundle id>` | `/.well-known/apple-app-site-association` |
| | `QUICKSILVER_ANDROID_APPS=<package>=<SHA-256 of the certificate>` | `/.well-known/assetlinks.json` |
| | `QUICKSILVER_APP_URL=<https address>`, where the app is to be had | the browser's offer of the app |

An app for iOS then needs a profile with Apple's Associated Domains. The app for a Mac has the scheme alone: macOS takes
the other from apps that are signed with a profile, and this one is not. Apple fetches the file from the public
internet, so a server on a private network has only the scheme on an iPhone.

**Signing in with the browser.** An app that is new to a server can be signed in by the browser of the same device. The app
makes a key pair of ML-KEM-768 and X25519 and opens `.../ui/index.html#app=<public key>`. Once its person says yes there, the browser makes a
device link and hands it back as `qs://in?k=...&s=...`, sealed so that only the app that asked can read it
(`client/src/handover.rs`; "Sealing" in [shell.md](shell.md)). Another app that took the `quicksilver` scheme has nothing of it. The app takes what it asked for,
once, within ten minutes. Somebody who is new to the server signs up in the browser on the way, if the server lets people.

**Passkeys.** An iPhone makes and uses the passkeys of a server in the app's own window if both say so: the app is built with the server in
`QUICKSILVER_APP_DOMAINS` (`webcredentials:` in its entitlements), and the server names the app in `QUICKSILVER_APPLE_APPS`
(`webcredentials` in `/.well-known/apple-app-site-association`). `quicksilverApp.passkeys` tells the shell. Everywhere else the browser of
the device does it: signing up and signing in as above, and for somebody who is signed in, "Add a passkey in the browser" opens it with a sign-in link that
leads to the passkey (`toBrowser` in `shell/js/main.js`).

**Scanning a code.** On a phone the list and the shell's sign-in screen have a button that reads a code with the camera:
"Sign in another device" on a computer shows one, and an owner's sign-in link can be shown as one. What the code says is
treated like a link that was pasted in the list. The camera is opened by the app's own page (`client/src/scan.js`), and
the picture does not leave it. A server's page is refused the camera and the microphone.

## A sign-in in front of a server

Something may ask who you are before the server is reached at all, as Cloudflare Access does. The app shows that page
in the server's own window, lets it lead where it leads (other addresses included), and asks the server for its key once
its shell has come. Whatever address was led to on the way is remembered for that server, for when the session runs out.
The page is given nothing of the app's, not even `quicksilverApp`.

Google refuses its sign-in inside any app's webview. A front that signs in with Google has to offer another way as well,
such as a code by mail.

## What each server keeps here

Cookies and storage are kept apart by server and not by host: a `WKWebsiteDataStore` of its own on Apple's systems, a
folder of its own on Linux and a profile on Windows. So two servers on one host do not sign each other out. The app
deletes any that belongs to no server in its list when a server is removed, and at each start. An iPhone does not let go
of one while the app runs, so there it is emptied at once and the empty store goes at the next start. On Android each
server has a profile of the webview's own. A webview too old for those has one place for all of them.

## What a server's page can do

Nothing, natively. `client/capabilities/servers.json` lists the app's commands and gives them to its own screen. It
names no remote address, so Tauri refuses whatever a server's page or an app's frame in it calls. `whither` in
`client/src/frame.rs` says where a page may go. A page of the server's own address finds one thing in its window:

```
quicksilverApp.version           // of the app
quicksilverApp.servers()         // to the list
quicksilverApp.placed()          // "I show a button for that", or a phone puts one of its own at the foot of the page
quicksilverApp.forges(list, at)  // the forges here, as [{ id, title }], and the id of the open one
quicksilverApp.sure              // a promise, kept once the server has proven who it is
quicksilverApp.passkeys          // whether passkeys of this server can be made and used in this window
quicksilverApp.signIn()          // have this device's browser sign the app in
quicksilverApp.scan()            // on a phone: read a code with the camera, in the app's own page
quicksilverApp.open(url)         // open a link outside, or in the window of the server it leads to
quicksilverApp.file(...)         // for the app itself, on Android: a file that a page made, in parts
```

It is in the page itself and not in the frames of apps. These go to `qs://` addresses with a key that is made at
each start, which the app takes for itself and never loads. The system hands the app `qs://open` and `qs://in`
alone (above), and it takes neither from a page.

## Machines

A machine can be attached to a forge (docs/machines.md), which `quicksilver` does on the command line. The app has no part
in that yet. Its place is a step after a server was added on a desktop: "Use this machine in this forge?", which can be skipped and is off until somebody says yes. `settle` in `client/src/lib.rs` marks where.

## Building it

Rust 1.92 or later and Node. On Linux also `libwebkit2gtk-4.1-dev librsvg2-dev libxdo-dev` (as Debian calls them). It
runs on macOS 14 and iOS 17 or later.

```
mise run client                          # the app for this machine, into client/target/release/bundle/
cd client && npm run tauri -- dev        # run it from source, after `npm ci`, `npm run icons` and `npm run ui`
```

The icons are drawn from one file, `shell/mark.svg`: `node scripts/icons.mjs` puts the mark on its tile in `shell/icon.svg`, in
`client/icon-ios.svg`, which fills its square since the system rounds the corners, and in `client/icon-macos.svg`, which has the room around it
that a Mac's icons have. The pictures that `npm run icons` makes from those are not in the repository, and neither are the Xcode and Android projects.

### For a Mac

`.github/workflows/release.yml` builds the app for Apple silicon on a Mac of GitHub's (`client/macos-release.sh`) and puts it in the release:

- `Quicksilver-macos-arm64.dmg` is signed with a Developer ID and notarized by Apple, so it opens like any other app. It is at
  `https://github.com/JacobHayes/quicksilver/releases/latest/download/Quicksilver-macos-arm64.dmg`.
- `Quicksilver-macos-arm64-unsigned.dmg` is what a release has while the repository has none of the secrets below. macOS refuses it until somebody
  presses Open Anyway in System Settings, under Privacy & Security.

Signing takes five secrets of the repository, all or none. They are made once, on the Mac of somebody who is in Apple's developer program:

1. The certificate. In Xcode, Settings, Accounts, the team, Manage Certificates, `+`, "Developer ID Application": only the account's holder can make one,
   and "Apple Development" and "Apple Distribution" do not do. In Keychain Access, under My Certificates, export that one as `~/developer-id.p12`, with
   a password.
2. The key that asks Apple to notarize, and that sends the iPhone's app to TestFlight. In App Store Connect, Users and Access, Integrations, App Store
   Connect API, Team Keys: make one with the role App Manager, which does both and no more than it has to, and download its `.p8`, which Apple gives out
   once. The page shows its key ID and the issuer ID.

| Secret | What it is | How it gets there |
| --- | --- | --- |
| `MACOS_CERTIFICATE` | the `.p12`, as base64 | `base64 -i ~/developer-id.p12 \| gh secret set MACOS_CERTIFICATE -R JacobHayes/quicksilver` |
| `MACOS_CERTIFICATE_PASSWORD` | its password | `gh secret set MACOS_CERTIFICATE_PASSWORD -R JacobHayes/quicksilver`, which asks for it |
| `APP_STORE_CONNECT_KEY` | the text of the `.p8` | `gh secret set APP_STORE_CONNECT_KEY -R JacobHayes/quicksilver < ~/Downloads/AuthKey_<key ID>.p8` |
| `APP_STORE_CONNECT_KEY_ID` | its key ID | `gh secret set APP_STORE_CONNECT_KEY_ID -R JacobHayes/quicksilver --body <key ID>` |
| `APP_STORE_CONNECT_ISSUER_ID` | the issuer ID | `gh secret set APP_STORE_CONNECT_ISSUER_ID -R JacobHayes/quicksilver --body <issuer ID>` |

Delete the `.p12` afterwards. `gh workflow run release.yml` then shows whether it works: it signs, has the app notarized, and publishes nothing.

The apps for Linux and Android are built there too, to see that they still are: no release has them. A push that changes `client/` only has its Rust
linted, compiled and tested, on Linux (`.github/workflows/client.yml`), which sees nothing of what is for a Mac, an iPhone or Android alone. So before a
release, start that dry run and use the app with `mise run client-try` on a Mac of your own ([below](#using-it-as-a-person-does)).

### For an iPhone

`mise run client-ios` makes a signed `.ipa` on a Mac with Xcode, `xcodegen` and CocoaPods, for the
devices that the profile names. Who signs is said from outside, and nothing of it is in this repository: `client/ios.mjs`
has the names. `QUICKSILVER_MAC=<host>` does it on a Mac that ssh reaches.

`QUICKSILVER_APP_SERVER=https://quicksilver.example.com` makes the app offer that server to whoever has none yet, in a build for any system.

### TestFlight

`mise run client-testflight -- --notes "What to test"` makes the same app for the App Store, sends it to App Store Connect, waits until Apple has
looked it through, and says the build's number and state. It takes a profile for the App Store, and a key of App Store Connect's API that stays on
the Mac: `client/ios.mjs` has the names. The app's record at App Store Connect is made there by hand, once.

- People of the account who are in the group "Team" have each build at once.
- Others come by the public link of the group in `client/testflight.json`, which has its name, how many people it takes, and what testers and Apple
  read about the app. The link takes nobody in until Apple's review has passed a build.
- `--review` hands a build to that review: with `client-testflight` the one it makes, and `mise run client-ios -- --review` the last one that is there.
  The server in `QUICKSILVER_APP_SERVER` has to answer, since the reviewer opens it. `QUICKSILVER_REVIEW_SIGN_IN` tells them how to get in, and is kept
  there for the next builds. Whom Apple may call is written at App Store Connect, under TestFlight, Test Information.
- A release does the same on a Mac of GitHub's once it is published (`client/ios-release.sh`), with the release's version, and hands the build to Apple's
  review. The dry run builds and signs the app and sends nothing. Besides the key [above](#for-a-mac) it takes three secrets, and without `IOS_CERTIFICATE`
  there is no such build:

  | Secret | What it is | How it gets there |
  | --- | --- | --- |
  | `IOS_CERTIFICATE` | the "Apple Distribution" certificate, exported from Keychain Access as a `.p12`, as base64 | `base64 -i ~/distribution.p12 \| gh secret set IOS_CERTIFICATE -R JacobHayes/quicksilver` |
  | `IOS_CERTIFICATE_PASSWORD` | its password | `gh secret set IOS_CERTIFICATE_PASSWORD -R JacobHayes/quicksilver`, which asks for it |
  | `IOS_PROFILE` | the profile for the App Store, as base64. It is made anew when the certificate is, once a year | `base64 -i <profile>.mobileprovision \| gh secret set IOS_PROFILE -R JacobHayes/quicksilver` |

  Two variables of the repository go with them: `QUICKSILVER_APP_SERVER`, and `IOS_REVIEW`, which keeps builds from Apple's review if it is `off`.
- A new version is reviewed anew. By hand it is the one in `Cargo.toml`, unless `--version` says another.
- `client/PrivacyInfo.xcprivacy` says what the app does with people's data and why it calls what Apple asks a reason for. Keep it true.
- The app has encryption that is standard and not Apple's, for which Apple asks for no papers unless the App Store sells the app in France
  (`client/Info.ios.plist`).

### For Android

`mise -E android run client-android` makes `client/target/android/Quicksilver.apk` on Linux or a Mac. No phone and no
Android Studio are needed. `mise.android.toml` has Java and Android's tools, apart from `mise.toml` so that nobody else
fetches them, and `client/android.mjs` gets the parts of the SDK, about 2.8 GB. Google's terms have to be taken once
(`mise -E android exec -- sdkmanager --licenses`). It runs on Android 10 or later.

`-- --release` also makes the `.aab` that a store takes. Without `QUICKSILVER_ANDROID_KEYSTORE` this machine's debug key
signs both, and no store takes that. `client/android/Quicksilver.kt` is all the Kotlin there is, and the project around
it is made at each build.

### Using it as a person does

`mise run client-try` builds the app, starts two servers and goes through it on a Mac and on an iPhone's simulator:
adding servers, setting up, switching, making a forge, a page that saves and links, a dialog, a server that moved, one
that is somebody else now, one that is slow or away, links from outside, a sign-in in front of one, and removing one.
`QUICKSILVER_MAC` works here too, `QUICKSILVER_CLIENT_PICTURES=<folder>` leaves a picture of each step, and `-- mac`,
`-- iphone` or `-- android` does one of them. Android is whatever phone or emulator `adb` has. It is not in CI, so it is run by hand before a release. An
emulator started with `-camera-back imagefile:<picture.png>` and `QUICKSILVER_CLIENT_CAMERA=<the same picture>` reads a
sign-in code with its camera too.

- A panic fails it, also one that the app went on after. What it said, with where, is printed from `crashed.txt`, which
  every build keeps beside the list of servers (`src/crash.rs`): a phone shows nobody what an app prints.
- The simulator is tapped from outside with `idb`, which works over ssh. `simctl` only takes pictures.
- On a Mac, tools from outside need a screen that is unlocked and somebody's leave to control the computer. So the app
  presses its own window: `src/drive.rs`, a feature that no release build can have, hands WebKit the events of a mouse
  and presses the buttons of dialogs. The keys are tried by choosing what the menu has at them, since a menu takes keys
  only for the app in front.

## What to know when changing it

- wry, which Tauri shows pages with, has no `alert` or `confirm` on Apple's systems: `confirm` would answer no to
  everything. `src/dialogs.rs` adds both. `prompt` is still missing there and answers `null`.
- iOS never says that a window was destroyed, and goes on with its webview. `forget` in `src/frame.rs` has what follows.
- Android's webview drops a new window that a sandboxed frame opens, and wry has nothing to hear of it. So the bridge
  hands links of app pages to the shell, which hands them to the app, on every system alike.
- On Android one server's activity is there at a time, and the list is under it.
- Not there on Android: trust in certificates that were added to the phone, so a server with one of its own is not
  reached.

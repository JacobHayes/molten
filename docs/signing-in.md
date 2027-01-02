# Signing in

There are no accounts and no passwords. A person is known by the browser they first came with, and by whatever they add
to it. Several of these work side by side on one server, and one person may have any number of them.

| Way in | What it needs | Where it is turned on |
|---|---|---|
| A link: an invite, "Sign in another device", one from an owner, `quicksilver sign-in owner-link`. The app on a phone also reads one as a QR code, with "Scan a code from another device" | nothing | always there |
| A passkey | an `https` address with a name, or `http://localhost` | on unless an owner turns it off |
| Tailscale | a proxy that says who somebody is, or Quicksilver listening on a Tailscale address | off until an owner turns it on |

**Settings → How you sign in** says who you are signed in as and how, lists what you added, and adds or removes one. The
last one that works is not removed, so you do not lock yourself out by it. Removing one signs nobody out: a browser
that is signed in stays so until "Sign out" there, or until it has not been back for 30 days.

A login or a passkey is tied to a person only by that person adding it while they are signed in (or by
`--owner` below). Quicksilver never takes two for one person because a name or an address is the same.

## Signing out everywhere

"Sign out" is for one browser. **Settings → How you sign in → Sign out everywhere** ends every session of yours, in each browser and app and in
the one you press it in, for when a device is lost or somebody else may be signed in as you. An owner does the same for anybody under
**Settings → People on this server**. It takes a second or two, and nobody else is signed out.

Whoever signs in again is in, so look at two things as well: a way to sign in that you do not know, which you remove, and the keys of agents and machines
under Settings. Those are grants of their own and go on until you take them back. A link for another device that was made just before still signs one
browser in until its ten minutes are over, and one from an owner for a day.

## Owning a server

The link that a new server prints (`#claim=`) makes whoever opens it its owner, once. Somebody who is signed in and has a forge becomes the
owner as who they are, by opening it, and the page says what came of it. Anybody else gives a name and makes their first forge, or
signs in from there first.

## Signing up

On a new server only owners make forges, and everybody else comes by an invite. An owner can let people sign up:
**Settings → Signing up** says how many more may, and so does `quicksilver sign-in places 20` on the machine. Somebody new who
opens the server's address then makes one forge of their own and is its admin. Each of them
takes one place, and with none left only owners make forges again. Nobody who signed up loses anything by that.

**Nobody signs up without a way to sign in again.** "Sign up with a passkey" has the device make one first, and the forge comes
after. Where a trusted Tailscale login says who they are, that does as well. The server holds to it, and not only the screen: the move
that signs up names one of the person's own `WayIn` records, and that record makes the forge. At an address that can have no passkey, and with no such login,
nobody signs up.

They see nothing of the other forges, and no model connection of anybody else's answers them: they connect their own.
What they do share is the machine. There is no limit on how much one forge stores or how busy its apps are, so give out
as many places as the machine has room for, and put a limit on requests in front of a server that the internet reaches.

## Owners, and somebody who is locked out

A server has one owner or several, and all of them can do the same: make and delete forges, say how people sign in, read all feedback,
delete a person, and make somebody else an owner or remove one. The last one cannot be removed. It is all under Settings, where **Forges on this
server** and **People on this server** list everything and everybody here ([running.md](running.md#deleting-a-forge-or-a-person) has what goes with one that is
deleted). To make those lists, owners read the title of every forge, who is in it and which apps it has, and nothing that is in those apps
unless they are in the forge.

Somebody who lost every device asks any owner for a link. **Sign-in link** beside their name makes one, which signs one browser in as
them, once, within a day. Whoever opens it is them, so an owner can be anybody on their server: make owners of people you
would trust with that. No agent of an owner can do any of this.

If no owner has a browser left that is signed in, `quicksilver sign-in owner-link` on the server's machine makes a link for one:
`quicksilver sign-in owner-link Ada` on a server with several.

## Passkeys

Add one under Settings, on the device it is to be on. Your phone, laptop or password manager keeps it and shares it with your
other devices if it does that. On a new device, press "Sign in with a passkey". On one that does not share it, use the code that
**Settings → Your other devices** makes, which is also under your name, and add a passkey there.

Somebody who came by an invite, a link or an app that was shared with them has no way back in of their own at first. Their home screen says so, with a button that adds a
passkey, until they have one or press "Not now".

A passkey is good at the host name it was made at and at no other, so one made at `quicksilver.example` does not work
after the server moves to another name. The device has to check who you are (a finger, a face, a PIN). Keys are ES256,
which phones, laptops, security keys and password managers make; one that can only do something else is not taken. In
the Quicksilver app on an iPhone you use them as in a browser, for the servers that the app was built for. For any other server, and in the app on other systems,
the browser of the same device makes the passkey and signs the app in ([client.md](client.md), "Passkeys").

## Tailscale

A machine on your tailnet belongs to somebody, and Tailscale says who. Whoever added their login here is then signed in
without being asked, on every such device. After "Sign out" a browser stays out until they press "Sign in as …
through Tailscale".

**Tailscale knows the machine, not who sits at it.** Every program on a machine that is signed in to Tailscale as you
counts as you here, agents included, and can do what you can. If agents work on such a machine and are not to be you on this server,
leave this off, or give that machine a tag in Tailscale: a tagged one is nobody.

There are two ways for Quicksilver to be told. Both can be on.

**Through a proxy.** `tailscale serve`, and proxies like it, put `Tailscale-User-Login` on each request. Quicksilver
reads it only on a connection that comes from an address you trust, so nobody signs in by writing the header themselves.
The proxy has to remove that header from what its callers send, as `tailscale serve` does. Trust only an address where
nothing but the proxy runs, or programs that you would let be anybody:

```sh
tailscale serve --bg 18030                                   # on the machine that Quicksilver runs on
quicksilver sign-in tailscale on --proxy 127.0.0.1 --owner ada@example.com
```

**Straight.** With `QUICKSILVER_LISTEN` a Tailscale address of the machine (or `0.0.0.0`), and nothing in between,
Quicksilver asks Tailscale's own program there who a connection comes from. It asks about no request that says it was passed
on, so that a proxy on somebody's machine does not make everybody that person. A proxy or a tunnel (`ssh -L`, `socat`) that says
nothing about itself is taken for the owner of the machine it runs on.

```sh
quicksilver sign-in tailscale on --direct --owner ada@example.com
```

`--owner` makes whoever signs in with that login an owner. On a server that nobody owns yet, that is the owner from the first time they
open it. A login that somebody here added makes that person an owner too. One that nobody added becomes the login of the only owner; with
several, that owner adds it under Settings, since Quicksilver does not guess whose it is.
Without `--owner`, sign in as you do now and add the login under Settings.

An owner can do all of this but `--owner` under **Settings → Signing in to this server**. It shows the address that your own request came through and
whom that says you are, with a button to trust it. A change counts at once, and nothing is started again.

It works over IPv4. The straight way needs Tailscale's socket, `/var/run/tailscale/tailscaled.sock`; `QUICKSILVER_TAILSCALE_SOCKET` names
another. Tailscale's app for macOS from the App Store has none, so use `tailscale serve` there.

## Commands

| Command | What it does |
|---|---|
| `quicksilver sign-in show` | says what is on, and how each owner signs in |
| `quicksilver sign-in places [<number>]` | says or sets how many more people may sign up |
| `quicksilver sign-in passkeys on\|off` | lets people use passkeys, or not |
| `quicksilver sign-in tailscale on` | with `--proxy <address>` (an IPv4 address or a range, more than once if you like), `--direct` or both, and `--owner <login>` |
| `quicksilver sign-in tailscale off` | trusts no proxy and asks Tailscale nothing. The logins that people added are kept |

## How it is made

A session is signed and the server keeps no list of them. It says the *epoch* it was made in, and so do the short tokens made from it. `Person` in
Quicksilver's own automaton has each person's epoch, 0 for who has no record, and signing out everywhere adds one. The gateway
(`--session-epoch`) keeps the epochs in memory and follows their changes as it does any record's, so a request costs a look into a map, every gateway of a server hears
at once, and one that was just started answers nobody with a session before it has read them. A short token that is brought straight to the connector's
address, and not to the gateway, is good until its own end, five minutes at most.


The gateway finds out who is there and asks nobody else to believe it. A `WayIn` record of Quicksilver's own automaton ties one outside
identity (`provider`, `subject`) to one person, and only the gateway moves it. `Install` says what is on (`passkeys`,
`proxies`, `direct`) and who the `owners` are, and the gateway reads it with each sign-in. Its flag is `--ways-in`, and `temper-blood-gateway --help` has
the paths under `/auth/`. The shell's part is [`shell/js/ways.js`](../shell/js/ways.js), and `e2e/sign-in.mjs` tries all of it in a browser.

Another provider is a few lines there: something that turns a request into a provider's name and a subject. The records, the
screens' list and the rule about the last one are the same for all.

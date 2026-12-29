# Signing in

There are no accounts and no passwords. A person is known by the browser they first came with, and by whatever they add
to it. Several of these work side by side on one server, and one person may have any number of them.

| Way in | What it needs | Where it is turned on |
|---|---|---|
| A link: an invite, "Sign in another device", `molten owner-link` | nothing | always there |
| A passkey | an `https` address with a name, or `http://localhost` | on unless the owner turns it off |
| Tailscale | a proxy that says who somebody is, or Molten listening on a Tailscale address | off until the owner turns it on |

**Settings → How you sign in** says who you are signed in as and how, lists what you added, and adds or removes one. The
last one that works is not removed, so you do not lock yourself out by it. Removing one signs nobody out: a browser
that is signed in stays so until "Sign out" there, or until it has not been back for 30 days.

A login or a passkey is tied to a person only by that person adding it while they are signed in (or by the owner's
`--owner` below). Molten never takes two for one person because a name or an address is the same.

## Passkeys

Add one under Settings, on the device it is to be on. Your phone, laptop or password manager keeps it and shares it with your
other devices if it does that. On a new device, press "Sign in with a passkey".

A passkey is good at the host name it was made at and at no other, so one made at `molten.example` does not work after
the server moves to another name. The device has to check who you are (a finger, a face, a PIN). Keys are ES256, which
phones, laptops, security keys and password managers make; one that can only do something else is not taken.
In the Molten app (`docs/client.md`) passkeys are not offered: its window makes none for the address of a server.

## Tailscale

A computer on your tailnet belongs to somebody, and Tailscale says who. Whoever added their login here is then signed in
without being asked, on every such device. After "Sign out" a browser stays out until they press "Sign in as …
through Tailscale".

**Tailscale knows the computer, not who sits at it.** Every program on a computer that is signed in to Tailscale as you
counts as you here, agents included, and can do what you can. If agents work on such a computer and are not to be you on this server,
leave this off, or give that computer a tag in Tailscale: a tagged one is nobody.

There are two ways for Molten to be told. Both can be on.

**Through a proxy.** `tailscale serve`, and proxies like it, put `Tailscale-User-Login` on each request. Molten reads it
only on a connection that comes from an address you trust, so nobody signs in by writing the header themselves. The proxy
has to remove that header from what its callers send, as `tailscale serve` does. Trust only an address where nothing but
the proxy runs, or programs that you would let be anybody:

```sh
tailscale serve --bg 18030                                   # on the machine that Molten runs on
molten sign-in tailscale on --proxy 127.0.0.1 --owner ada@example.com
```

**Straight.** With `MOLTEN_LISTEN` a Tailscale address of the machine (or `0.0.0.0`), and nothing in between,
Molten asks Tailscale's own program there who a connection comes from. It asks about no request that says it was passed
on, so that a proxy on somebody's computer does not make everybody that person. A proxy or a tunnel (`ssh -L`, `socat`) that says
nothing about itself is taken for the owner of the computer it runs on.

```sh
molten sign-in tailscale on --direct --owner ada@example.com
```

`--owner` makes that login the owner's. On a server that nobody owns yet, whoever has it is the owner from the first time they open it.
Without `--owner`, sign in as you do now and add the login under Settings.

The owner can do all but `--owner` under **Settings → Signing in to this server**. It shows the address that your own request came through and
whom that says you are, with a button to trust it. A change counts at once, and nothing is started again.

It works over IPv4. The straight way needs Tailscale's socket, `/var/run/tailscale/tailscaled.sock`; `MOLTEN_TAILSCALE_SOCKET` names
another. Tailscale's app for macOS from the App Store has none, so use `tailscale serve` there.

## Commands

| Command | What it does |
|---|---|
| `molten sign-in` | says what is on, and how the owner signs in |
| `molten sign-in passkeys on\|off` | lets people use passkeys, or not |
| `molten sign-in tailscale on` | with `--proxy <address>` (an IPv4 address or a range, more than once if you like), `--direct` or both, and `--owner <login>` |
| `molten sign-in tailscale off` | trusts no proxy and asks Tailscale nothing. The logins that people added are kept |

## How it is made

The gateway finds out who is there and asks nobody else to believe it. A `WayIn` record of Molten's own automaton ties one outside
identity (`provider`, `subject`) to one person, and only the gateway moves it. `Install` says what is on (`passkeys`,
`proxies`, `direct`), and the gateway reads it with each sign-in. Its flag is `--ways-in`, and `temper-blood-gateway --help` has
the paths under `/auth/`. The shell's part is [`shell/js/ways.js`](../shell/js/ways.js), and `e2e/sign-in.mjs` tries all of it in a browser.

Another provider is a few lines there: something that turns a request into a provider's name and a subject. The records, the
screens' list and the rule about the last one are the same for all.

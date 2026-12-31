# Running it for good

[getting-started.md](getting-started.md) has the first start. This page is for whoever keeps a server up: the commands,
the address it is reached at, a service that starts it, and upgrades.

## The commands

```sh
molten serve        # gateway, node, MCP connector and runner on 127.0.0.1:18030-18033, with the steward and the tender beside them; data in ~/.local/share/molten
molten status       # what runs, where, from which version and kernel, who owns it, and whether each process answers
molten doctor       # look for what is wrong, and what to do about it
molten owner-link   # a link that signs one browser in as an owner, once and within ten minutes; the others stay signed in
molten sign-in      # how people sign in besides with a link: passkeys, and Tailscale (docs/signing-in.md)
molten logs [name]  # what the processes said, from files or the journal; -f follows
molten backup <dir> # a copy of the records and keys that belongs together, taken while Molten runs
molten rehearse     # start this version on a copy of the records and say what the node or the steward refuses
molten service      # keep it running as a service of this user: a systemd unit, or a launchd agent on macOS
molten token --forge <id>  # a token for an agent of the operator's own, to build apps in that forge
molten machine      # attach this machine to a forge
molten version      # which Molten and which kernel
```

Each finds the Molten that runs by itself, whether it was started by hand or by the service.
`--data <folder>` (or `MOLTEN_DATA`) names another. What signs somebody in or copies the keys (`owner-link`, `token`,
`backup`) says which one it found and asks first, or takes `--yes`. None prints a key or a token but the two that are for it, and
what `molten logs` shows has links and tokens taken out.

## Its address and its data

A server that stays is the same command with its own data and address: `MOLTEN_DATA=/var/lib/molten MOLTEN_PORT=18030 MOLTEN_URL=https://molten.example molten serve`.
`MOLTEN_URL` is what the links Molten makes start with (the owner link, invites, device links), so without it
they only work on the machine itself. Serve it over `https` to anything but that machine: a browser offers passkeys
only on a page that came that way, and over plain `http` whoever is on the way can change the page itself.
`MOLTEN_LISTEN` is the address the gateway listens on (127.0.0.1 if not
given), and the connector, which agents from outside use, two ports after it. The node and the runner are always
local, one and three ports after it. Behind a proxy the connector has an address of its own, which `MOLTEN_MCP_URL` says. The owner link is printed at each start until
somebody has used it. An owner who has since lost every signed-in browser gets back in with `molten owner-link`,
run on the machine while Molten runs, or with a link from another owner. A start that finds one of its ports taken
says which. `scripts/dev.mjs` lists the rest, and which ports the
tests and the end-to-end checks take when nothing says otherwise.

## As a service, behind a proxy

[`deploy/molten.service`](../deploy/molten.service) is a systemd user unit that
does this behind a proxy that ends TLS: `molten service` writes it to `~/.config/systemd/user/`, and what differs
on your machine goes into a `molten.service.d/local.conf` beside it. Then
`systemctl --user daemon-reload && systemctl --user enable --now molten`, and `molten owner-link`. Its
output goes to the journal (`molten logs`). The gateway reads the browser's `Host` and
`Origin` as the proxy passes them on, so the proxy has to keep `Host`, and
pass WebSockets through. With `X-Forwarded-Proto: https` the sign-in cookie
is `Secure`.

## Upgrading

To upgrade, put the new version somewhere else first, and have it start on a copy of the running install's records,
which touches neither the install nor anything outside:

```sh
curl -fsSL https://github.com/JacobHayes/molten/releases/latest/download/install.sh | MOLTEN_BIN=/tmp/molten-new sh
/tmp/molten-new/molten rehearse
```

If nothing is refused, take a copy with `molten backup <dir>`. Then `/tmp/molten-new/molten install` puts the new
version in the old one's place, and starting Molten again (`systemctl --user restart molten`) runs it. Machines go on
with the version they have until the install line is run there too.

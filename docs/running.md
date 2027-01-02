# Running it for good

[getting-started.md](getting-started.md) has the first start. This page is for whoever keeps a server up: the commands,
the address it is reached at, a service that starts it, and upgrades.

## The commands

```sh
quicksilver serve                # gateway, node, door for agents and runner on 127.0.0.1:18030-18033, with the steward and the tender beside them; data in ~/.local/share/quicksilver
quicksilver server status        # what runs, where, from which version and kernel, who owns it, and whether each process answers
quicksilver server doctor        # look for what is wrong, and what to do about it
quicksilver forge list           # every forge, with how many people and apps it has
quicksilver app list             # every forge and its apps, and who each is open to (below)
quicksilver person list          # everybody on the server, their forges and roles, and how each can sign in again (below)
quicksilver sign-in owner-link   # a link that signs one browser in as an owner, once and within ten minutes; the others stay signed in
quicksilver sign-in show         # how people sign in besides with a link: passkeys, and Tailscale (docs/signing-in.md)
quicksilver app rules            # which version each app is at, and whether its rules are read the newest way (below)
quicksilver forge member         # who is in a forge: list them, give one another role, take one out
quicksilver person owner         # who owns the server: add one, remove one
quicksilver forge delete <id>    # delete a forge with all that is in it (below)
quicksilver person delete <id>   # delete a person with all that is theirs (below)
quicksilver sign-in places <n>   # let so many more people sign up, each with a forge of their own (docs/signing-in.md)
quicksilver server logs [name]   # what the processes said, from files or the journal; -f follows
quicksilver server backup <dir>  # a copy of the records and keys that belongs together, taken while Quicksilver runs
quicksilver server rehearse      # start this version on a copy of the records and say what the node or the steward refuses
quicksilver server service       # keep it running as a service of this user: a systemd unit, or a launchd agent on macOS
quicksilver forge token <id>     # a token for an agent of the operator's own, to build apps in that forge
quicksilver machine              # attach this machine to a forge
quicksilver version              # which Quicksilver and which kernel
```

Each finds the Quicksilver that runs by itself, whether it was started by hand or by the service.
`--data <folder>` (or `QUICKSILVER_DATA`) names another. What signs somebody in or copies the keys (`owner-link`, `token`,
`backup`) says which one it found and asks first, or takes `--yes`. None prints a key or a token but the two that are for it, and
what `quicksilver server logs` shows has links and tokens taken out.
`quicksilver` lists the groups, and `quicksilver forge`, or any other group, what is in that one.

## What is on the server

`quicksilver app list` lists each forge with its id, name and number of people, and each app in it with who it is open to: the forge's members
only, so many people outside it as well ([sharing.md](sharing.md)), the public ([public-apps.md](public-apps.md)), or nobody once an
admin put it away. It asks the server, so Quicksilver has to run, and shows nothing that is in an app. `--json` has the same for a program.
An owner has the forges and the people on the screen too, under Settings ([below](#from-the-screens-and-over-the-api)).

`quicksilver app rules` is about the apps' sources. It reads the records on the disk, so it works while Quicksilver runs or not, and on a backup.

| Column | Says |
| --- | --- |
| made from | a copy of a template as Quicksilver made it, a copy that the forge has changed since, or an app of the forge's own |
| rules read | whether the app's rules are read the newest way that this version's kernel knows, or still an older one |

A new kernel may read the same rules more strictly. An app keeps the reading it was deployed with until its next version.
Quicksilver sends copies of templates their source again after an upgrade, so what stays on an older reading is
mostly a forge's own: ask its agent for any change to the app, and the new version is read the newest way. Where the new reading
refuses the rules as they are, the list says why.

## Who is on the server

`quicksilver person list` lists everybody who is in a forge, is a guest of an app, owns the server or has a way to sign in, read the same way
as `quicksilver app list`. It shows names and ids, and no login, key or link. `--json` has the same for a program.

| Column | Says |
| --- | --- |
| server | who owns it |
| forges | each forge they are in, with their role there |
| guest of | the apps that were shared with them ([sharing.md](sharing.md)) |
| signs in with | their passkeys, with the host names these are good at, and Tailscale; "off" is for one that the server does not take now |

Look at the last column before anything that signs people out, as some updates do. Who has "nothing" there is in only as long as their
browser stays signed in, and needs a link after that ([signing-in.md](signing-in.md#owners-and-somebody-who-is-locked-out)).

## Deleting a forge or a person

`quicksilver forge delete <id>` and `quicksilver person delete <id>` take the ids that the two lists above show. Each says how many of
what it would delete, the records and files in the apps among them, and goes on once you type the name. `--yes` goes on without
asking, and `--json` says the same for a program. Quicksilver has to run. If it stops in the middle, it goes on at its next start.

With a **forge** go its apps with their records, files, keys and webhooks, its chats, model runs and attached files, what it shared,
its invites, the agent keys and model connections made in it, what its people said of Quicksilver there, and its lines in the list of `quicksilver outbound`. Whoever has it open is
out at once. Its people stay, with their other forges. If somebody signed up for it, their place is free again.

With a **person** go their passkeys, logins and links, every browser they are signed in with, their places in forges and
in apps that were shared with them, their agent keys and model connections, and the chats that only they read. It is refused for the only owner of the server, and for
the only admin of a forge that others are in. Forges that nobody else is in go too if you add `--with-forges`, and are a
reason to refuse if you do not.

These stay:

- What a person wrote in the apps of other forges, chats that they let others into, and what they said of Quicksilver. Who wrote it is an id there,
  and with feedback the name they had.
- Agent keys and ways to sign in that had been ended before. Such a record no longer says whose it was.
- That id, marked as gone, so that no browser which was signed in counts again.
- What each app's own history says, in forges that stay.
- Backups that were made before.

Whoever was deleted can come back as somebody new, by an invite or by signing up where that is open.

## From the screens and over the API

What the commands do to forges and people is a move on a record of `system/quicksilver_system`, Quicksilver's own app, and the screens make
the same moves. That app's rules say who may ([`system/quicksilver.blood`](../system/quicksilver.blood)), so it is the same for whoever asks, and there is no other API for it.

| To | The move, and its input | Who may | On the screen |
| --- | --- | --- | --- |
| delete a forge | `Removal.ask {"forge": "<id>", "person": null, "with_forges": false}`, then `Removal.agree` | an owner of the server, for any; an admin, for their own | Settings, Forges on this server; Manage, Forge |
| delete a person | `Removal.ask {"forge": "", "person": "<id>", "with_forges": false}`, then `Removal.agree` | an owner | Settings, People on this server |
| take somebody out of a forge | `Forge.remove {"who": "<id>"}` | an admin of it | Manage, People |
| give somebody another role | `Forge.set_role {"who": "<id>", "role": "editor"}` | an admin of it | Manage, People |
| make or remove an owner | `Install.add_owner {"who": "<id>"}`, `Install.remove_owner {"who": "<id>"}` | an owner | Settings, People on this server |
| sign somebody out everywhere | `Person.sign_out_everywhere` | an owner; anybody for themselves | Settings |

The command may do all of these, as whoever has the machine.

A move is `POST /api/tenants/system/automatons/quicksilver_system/tdata/<Record>('<id>')/App.<move>` with an `Idempotency-Key`, and the same address without the
move reads the record. To delete, make up an id for the `Removal` and ask. Within a moment it is `Counted`, with what goes in `counts` and
`forges`, or `Refused`, with the reason in `why`. Agree to it within an hour. It is `Done` when nothing is left.

An owner reads of every forge its name, its people and which apps it has (`Forge`), of everybody their name and how they can sign in
(`Person`, `WayIn`), and nothing that is in an app of a forge they are not in.

An agent that somebody let in over MCP or with a key has its person's role in one forge, and reaches nothing outside that forge. So an admin's agent can
delete that forge, take people out of it and change their roles, with `use_app` on `system/quicksilver_system`. An owner's agent cannot delete other forges, or
people: that takes the owner on the screen, or the command.

## Its address and its data

A server that stays is the same command with its own data and address: `QUICKSILVER_DATA=/var/lib/quicksilver QUICKSILVER_PORT=18030 QUICKSILVER_URL=https://quicksilver.example quicksilver serve`.
`QUICKSILVER_URL` is what the links Quicksilver makes start with (the owner link, invites, device links), so without it
they only work on the machine itself. Serve it over `https` to anything but that machine: a browser offers passkeys
only on a page that came that way, and over plain `http` whoever is on the way can change the page itself.
`QUICKSILVER_LISTEN` is the address the gateway listens on (127.0.0.1 if not
given), and the door, which agents from outside come to, two ports after it. The node and the runner are always
local, one and three ports after it. Behind a proxy the door needs a host name of its own, over `https` and with every
path passed on, since programs sign in at `/authorize` and `/token` beside `/mcp`. `QUICKSILVER_MCP_URL` says it: `https://agents.quicksilver.example/mcp`. The owner link is printed at each start until
somebody has used it. An owner who has since lost every signed-in browser gets back in with `quicksilver sign-in owner-link`,
run on the machine while Quicksilver runs, or with a link from another owner. A start that finds one of its ports taken
says which. `scripts/dev.mjs` lists the rest, and which ports the
tests and the end-to-end checks take when nothing says otherwise.

## How many can have it open

A page has one connection to the gateway for each app that it shows, and one for Quicksilver itself, for everything it follows
there. For each of them the gateway has one stream from the node, which tells of a change as it happens: nothing is asked for again
and again, so what is open costs next to nothing while nothing changes. The number of open tabs is limited by the files that the
machine lets a program open (`LimitNOFILE` of the service, `ulimit -n`): two for each at the gateway and one at the node. One person
may have up to 1,000 over all their devices. A page that finds no room is told to try again and does so by itself.

## How many runs go on at once

A model run mostly waits for its model: each that is writing takes about 2 MB of memory and 1% of a processor, over the 100 MB or so that
an idle server has. That, and the limits of each provider, is what bounds them. The defaults leave room so that nobody takes all of
it, and decide calls ([decide.md](decide.md)) have places of their own:

| setting | | if not given |
|---|---|---|
| `QUICKSILVER_RUNS` | runs at once, on the whole server | 64 |
| `QUICKSILVER_RUNS_PER_FORGE` | of those, in one forge | 48 |
| `QUICKSILVER_RUNS_PER_PERSON` | of those, for one person in all their forges | 24 |
| `QUICKSILVER_DECIDES` | decide calls at once, beside the runs | 16 |

What comes on top waits, and its chat says so. `quicksilver server status` shows what the running server has. Agent programs on
machines ask their providers by themselves, and it is their machine that they load. On a server with one forge,
`QUICKSILVER_RUNS_PER_FORGE` can be as high as `QUICKSILVER_RUNS`.

The node has a limit of its own, on requests to models, calls of apps and webhooks together: 1,024 at once and 256 for one forge, or,
where it may open few files (`LimitNOFILE`, `ulimit -n`), a third as many as those and half of that for one forge. They cost it little: 1,024
answers at once took about 260 MB and a third of a processor, and records were read as fast as before. Keep the runs and decide calls of
one forge below its part: a run that finds no room there fails, and its chat says why. What an app calls waits its turn instead, and
one call may take 5 minutes at most.

## As a service, behind a proxy

[`deploy/quicksilver.service`](../deploy/quicksilver.service) is a systemd user unit that
does this behind a proxy that ends TLS: `quicksilver server service` writes it to `~/.config/systemd/user/`, and what differs
on your machine goes into a `quicksilver.service.d/local.conf` beside it. Then
`systemctl --user daemon-reload && systemctl --user enable --now quicksilver`, and `quicksilver sign-in owner-link`. Its
output goes to the journal (`quicksilver server logs`). The gateway reads the browser's `Host` and
`Origin` as the proxy passes them on, so the proxy has to keep `Host`, and
pass WebSockets through. With `X-Forwarded-Proto: https` the sign-in cookie
is `Secure`.

## Upgrading

To upgrade, put the new version somewhere else first, and have it start on a copy of the running install's records,
which touches neither the install nor anything outside:

```sh
curl -fsSL https://github.com/JacobHayes/quicksilver/releases/latest/download/install.sh | QUICKSILVER_BIN=/tmp/quicksilver-new sh
/tmp/quicksilver-new/quicksilver server rehearse
```

If nothing is refused, take a copy with `quicksilver server backup <dir>`. Then `/tmp/quicksilver-new/quicksilver install` puts
the new version in the old one's place, and starting Quicksilver again (`systemctl --user restart quicksilver`) runs it.

If you start the new version without trying it first, a refusal costs you nothing either:

- An app that is refused its next version works on as it was, with its records. `quicksilver server status` and `quicksilver server doctor`
  name it and say why, and so do the log and, for the server's owners, Settings and Manage. The next release that it can
  take brings it along.
- If Quicksilver's own records are refused, the new version does not start, and `quicksilver server status` says why. The records are as
  they were, so the version before still starts on them.

Machines go on with the version they have until the install line is run there too.

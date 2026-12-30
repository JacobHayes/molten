# Molten

Liquid software on [Temper](https://github.com/nerdsane/temper): small apps that
people and agents build, change and use together, while they run.

**Status: early, and it runs.** Sign-in, forges, roles, invites, the home
screen, an app's page and widgets, who is here, templates of apps that a forge
installs a copy of, model runs that any app's page can ask for and that a
person's own provider connection pays for, and the Agent app, which every new
forge has at the foot of its screens and which builds and changes apps. What
an agent is not allowed waits for somebody who is.

## Run it

```sh
curl -fsSL https://github.com/JacobHayes/molten/releases/latest/download/install.sh | sh
molten serve
```

That is one file, `~/.local/bin/molten`, for Linux (x64 and arm64, with glibc 2.28 or newer; a server on x64 needs a
processor with AVX2, as most since 2013 have) and for macOS 15 or newer on Apple silicon. It is the server, the commands for whoever runs one, and the program that attaches a
[machine](docs/machines.md) to a forge. It needs no Node, no packages and no checkout.

`molten serve` prints a link that makes whoever opens it first the owner, with a first forge. From there:

1. **Apps.** The menu behind your name, Manage this forge, Templates: Tasks, Notes, Files, Requests,
   Automations and more. Each that is installed is the forge's own app from then on, to change as it likes.
2. **People.** Manage this forge, Invite somebody: a link for each person, who needs no account. Settings, People on this
   server makes one of them an owner of the server too.
3. **A model.** The same menu, Settings, Connect a model: an API key of any provider, a ChatGPT subscription, or for
   an owner of the server an agent program that is on the machine, as Claude Code. A key or a program can be lent to the forge there,
   and pays for everybody then.
4. **The agent.** Message it from the chat bar at the foot of any screen: for something done in an app, for a change to one, or for a new
   app.

[docs/getting-started.md](docs/getting-started.md) walks through all of it, phones included, with what to do
when a step fails.

The agent is the Agent app ([`apps/agent`](apps/agent)), which the steward installs into every new forge
and which fills the forge's chat slot. An admin may put another app's page
there under Manage, or none.

### Running it for good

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

To upgrade, put the new version somewhere else first, and have it start on a copy of the running install's records,
which touches neither the install nor anything outside:

```sh
curl -fsSL https://github.com/JacobHayes/molten/releases/latest/download/install.sh | MOLTEN_BIN=/tmp/molten-new sh
/tmp/molten-new/molten rehearse
```

If nothing is refused, take a copy with `molten backup <dir>`. Then `/tmp/molten-new/molten install` puts the new
version in the old one's place, and starting Molten again (`systemctl --user restart molten`) runs it. Machines go on
with the version they have until the install line is run there too.

### Working on it

Needs git, Node 24 or newer, and [Blood](https://blood-lang.org) to build the kernel with.
[mise](https://mise.jdx.dev) brings Node and the right Blood.

```sh
git clone https://github.com/JacobHayes/molten.git && cd molten
mise trust && mise install      # or bring Node and Blood yourself
node bin/molten setup           # the packages and the kernel, which takes a minute or so the first time
node bin/molten serve
```

In a checkout `node bin/molten` is the same command, with its data in `.molten/data`. `node bin/molten service` links
it as `~/.local/bin/molten` and has the service run the checkout. It has two commands more: `setup`, for after newer
code came, and `kernel`, which says which kernel this code names and has (`build` builds it, `bump` moves to the
newest). The rest is for whoever changes Molten:

```sh
mise run dev     # `molten setup` and `molten serve`
mise run test    # what each part does and refuses, against a real node
mise run e2e     # everything in headless browsers, with a stand-in for the model; pictures of a failure land in .molten/e2e
mise run page    # a page on what is new and how to try it, with pictures and recordings of the real screens, into $MOLTEN_PAGE_DIR
mise run binary  # the `molten` binary for this machine, .molten/bin/molten
mise run release # what a release has for the systems this machine builds for, into .molten/release/
```

A release is made on GitHub when a tag `v<version>` is pushed: `.github/workflows/release.yml` builds each system on a
runner of its own, tries the binary there with `e2e/binary.mjs`, and publishes. `gh workflow run release.yml` does all
of that but the publishing. The parts are the same `mise run release`, which on Linux needs clang and lld, and on a
Mac the same two from Homebrew (`brew install llvm lld`).
[`release/`](release) has the whole of it: the binary is Node with Molten's own files and the kernel for that system
packed into it, which it unpacks once into `~/.cache/molten`.

The kernel is built from the `molten` branch of the fork:
`scripts/kernel.commit` names the kernel commit that is built and run, so a restart never brings a newer one; `molten kernel bump` moves it to the head of the branch.

To keep an instance running, it is the same command with its own data and
address: `MOLTEN_DATA=/var/lib/molten MOLTEN_PORT=18030 MOLTEN_URL=https://molten.example molten serve`.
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

[`deploy/molten.service`](deploy/molten.service) is a systemd user unit that
does this behind a proxy that ends TLS: `molten service` writes it to `~/.config/systemd/user/`, and what differs
on your machine goes into a `molten.service.d/local.conf` beside it. Then
`systemctl --user daemon-reload && systemctl --user enable --now molten`, and `molten owner-link`. Its
output goes to the journal (`molten logs`). The gateway reads the browser's `Host` and
`Origin` as the proxy passes them on, so the proxy has to keep `Host`, and
pass WebSockets through. With `X-Forwarded-Proto: https` the sign-in cookie
is `Secure`.

## The idea

You ask for a thing ("track who owes whom for the trip"), an agent writes it, and
it is live a moment later for everyone in the forge you made it in. You ask for a
change while looking at it, and it changes in front of you. Apps can listen to
each other and send each other typed messages, so small apps compose into larger
ones.

Molten borrows the experience from [Pi Roam](https://pi.dev/roam) (a self-hosted
home for agents with plugins that change at run time) and the model from
[UniKon](https://unikon.dev) (apps as shared state machines that agents write
over MCP). It is self-hosted. Its kernel and its automatons are written in
[Blood](https://blood-lang.org); the shell is plain HTML, CSS and JavaScript.

## How it is put together

A **server** is one running Molten at one address: what `molten serve` starts. It has one or more **forges**, each
with its own apps and people. An **install** is the server's files and records on a machine, which is a word for whoever
runs one.

State lives in a Temper node. Molten adds no second store and no second
permission system.

A forge is a tenant of the node, with the forge's id as the tenant's name. The
node keeps tenants apart: an app reaches the other apps of its forge and none of
another's, and a person comes to it only with a token of its forge. So an app has
a plain name that is taken in its own forge alone (two forges each have a
`notes`), and its whole address is `<forge>/<name>`. What an install has one of is
Molten's own automaton, `system/molten_system`, and beside it `system/webhooks`, which
lends every app the ways of signing that come with Molten.

| Piece | What it is |
| --- | --- |
| Node | `temper-blood serve`, from the [`molten` branch](https://github.com/JacobHayes/temper-blood/tree/molten) of a fork of [temper-blood](https://github.com/nerdsane/temper-blood). Keeps every app's records, checks each app before it is deployed, runs moves, timers, webhooks and messages between apps |
| Modules | `wasm_runner.mjs`, from the same branch. Runs the WebAssembly that apps bring, for the node alone: what checks a webhook, signs a call or works something out. It has no files, no network and no clock |
| Gateway | `temper-blood-gateway`, from the same branch. The one address browsers and agents reach. Signs people in, mints their short-lived tokens from Molten's own records, serves the shell's files and passes everything else to the node |
| System automaton | `system/molten.blood`. The server's owners, forges, who is in each with which role, invites, which of its apps each one uses and what fills the shell's slots there, device links, provider connections, model runs and the apps that can be installed. Its rules are checked by the node like any app's |
| Shell | `shell/`. Static files: sign-in, the bar, settings, what waits for a yes, and the frames that pages are shown in. The rest of a screen is a page of an app. It reads and changes the system automaton through the same bridge that app pages use. [docs/shell.md](docs/shell.md) |
| Runner | `runner/`. Takes up model runs, has a model work on each with the node's own tools as the run's user, and writes each step and the answer back as moves. It alone opens the provider keys that browsers seal to it. [docs/model-runs.md](docs/model-runs.md) |
| Steward | `steward/`. Makes a forge's people the people of each of its apps, which are whatever the node runs in the forge's tenant: an app that somebody's agent deploys there arrives by itself. Keeps the catalog: each folder of `apps/` with an `app.json` is a template, and a forge that wants one gets a copy of its own under the same name. A new forge wants the Agent app, so it has one moments after it is made. Keeps what agents from outside are told (`Guide`). Beside it runs the courier, with a token of its own, which tells an app how what it asked of Requests ended |
| Tender | `apps/automations/tender.mjs`. Does what comes due in a forge's automations as each one's owner, with nobody there: makes the move, or asks for the model run. [docs/automations.md](docs/automations.md) |
| Apps | `apps/`. The templates that come with Molten: `agent` (the default agent, in the chat slot); `requests` (requests that wait for people and settle by a rule, [docs/requests.md](docs/requests.md)), `files` ([docs/files.md](docs/files.md)), `automations` ([docs/automations.md](docs/automations.md)) and `machines` ([docs/machines.md](docs/machines.md)); the starters `tasks` (a board), `notes` and `polls`, where editors put back a task that was taken off or a note that was deleted, and whoever asked opens a closed poll again; and the small demos `chores` (which editors reword and put back), `palette`, `lunch` (a poll that asks through Requests), `notify` (which calls an outside service with a key) and `triage` (a demo of decide). [docs/building-apps.md](docs/building-apps.md) says how one is put together |
| Client | `client/`. An app for a computer or a phone with one list of the forges you are in, on every server you use. It shows each server's own shell. What a server sends can call nothing of the app's. Early: it is built from source and is in no release. [docs/client.md](docs/client.md) |
| Machine program | `machine/`. One file that somebody starts on a machine to attach it to a forge through the Machines app. It dials out and takes up jobs from those its owner shares it with. [docs/machines.md](docs/machines.md) |

### An app

An app is one Temper automaton with its pages:

- **Records and moves.** Typed state, and the only ways it may change. Each move
  says who may make it.
- **Pages and widgets.** Web pages kept with the app. A page shows records and
  makes moves through a small script bridge; a widget is a page made to be
  embedded in the home screen or in another app.
- **Controls.** A move is a button for a person and a tool for an agent, with the
  same permission check for both.
- **Automations.** Timers, schedules, webhooks in, declared calls out (to the public
  internet, and to what `molten outbound` lists), and
  standing prompts that wake an agent.
- **Interface.** The moves other apps may send it, and the moves of its own that
  other apps may listen to.

Changing an app deploys a new version of the automaton. Temper refuses a version
that would leave stored records without a value for a new field, or that breaks
a message another app relies on.

### People and forges

A forge holds apps and people (a household, a project, a trip). Each person has a
role in a forge: viewer, participant, editor or admin. For each app the gateway
mints a five-minute token that says who the person is and names the forge and that one app.
It carries no role: the node reads the person's role from the forge's list of
its people with every request, and the app honours it through its own policy.
So a role that changes or is taken away counts from the next request, with the
same token, and what an open socket follows is refused there and then. The
node takes a token for no app but the one it names, whichever way it is
reached. An app is in the forge it was built in, for good. An admin may put it
away: then nobody has a role in it, its records stay, and an admin brings it
back. Agents are callers of their own, never a person in disguise.

Others join by an invite link. A second device joins by a one-time link, a passkey
or its person's Tailscale login ([docs/signing-in.md](docs/signing-in.md)). An
admin changes what the forge is called (`Forge.retitle`).

Somebody who is not signed in opens an app only if its own rules have something for them, the forge has it
open and the server allows public apps, which it does not until an owner says so ([docs/public-apps.md](docs/public-apps.md)).

### Using it

One address, installable as a web app on a phone or a desktop. It opens on a home
screen of widgets, with a switcher between apps and, at the foot of every
screen, the page that fills the forge's chat slot: the agent. Agents also reach it from outside over MCP, and scripts over HTTP.

### Pages and the bridge

A page includes `/apps/molten/ui/bridge.js` and gets `molten`: who is looking
and their role (`ready`), records now and as they change (`watch`, `list`;
changes come over the gateway's socket, as the viewer may read them),
moves made once with an optimistic display (`move`), which moves the viewer may
make (`can`), and signals that are not kept (`signal`, `onSignal`).
A page sends the person to another page of the forge and says what it should show there (`navigate` with `with`,
heard by `onArrive`), hands them a download (`save`), and keeps where they were in it for after a reload
(`keep`, `kept`).
A page asks for model runs with `molten.agent` ([docs/model-runs.md](docs/model-runs.md)), and for typed answers
to questions about some state with `molten.decide` ([docs/decide.md](docs/decide.md)), and for a key for a
program of its app's own that works from somewhere else with `molten.key` ([docs/machines.md](docs/machines.md)).
`/apps/molten/ui/page.css` has the names and classes that the shell itself is drawn with.

### Themes

What Molten looks like is data: a named set of values for colour, type, spacing, shape, motion and focus that the
shell and every page are drawn from. The default is Graticule, from [Cairn](https://github.com/JacobHayes/cairn).
An admin picks the forge's theme and may write up to eight that the forge keeps, each person may pick their own and
light or dark, and an app offers themes by keeping records called `Theme`. A theme holds plain values only, and the shell reads each one before it shows
any; one whose colours are hard to tell apart is used, with a note where it is picked that says which.
[docs/themes.md](docs/themes.md) has the names and the rules.

The shell reads a page with the viewer's token and shows it in a sandboxed frame
with an origin of its own. The page holds no token: every call is a message to
the shell, which makes it for that frame's app, as the viewer. So a hostile page
can do what the viewer's role allows in its own app while it is on screen, load
anything from the network, and send what it reads there. It cannot read the
sign-in or any token, reach another app or Molten's own records, act once it is
closed, or move the window it sits in. Apps are private by default
(`visibility: "private"`): the node answers as if they were not there to anyone
outside the forge.

### The agent

The shell has no agent of its own. A forge has slots that a page of one of its
apps fills ([docs/shell.md](docs/shell.md)), and "the agent" is whatever fills
the `chat` slot at the foot of every screen. A new forge asks for a copy of
the Agent app from the catalog, which the steward installs within moments,
trusted to act forge-wide. It keeps chats, draws answers as they are
written (Markdown, diagrams, drawings, live HTML in a sealed frame), and is an
app like any other: an admin may put another page in the slot, or none.

Such a page asks for model runs like any other
([docs/model-runs.md](docs/model-runs.md)). A run is a `Run` record of the
system automaton, read by its user and by the people its chat is shared
with. A chat that is kept has one owner, who says who else reads it and who
of them may write in it. The
runner is a process beside the node, because a model call is long work from
outside that an automaton cannot do itself. It gives the model the node's MCP
tools as the run's user, with the role they have at that moment, so the
node's policy decides what the agent may do. A run reaches the app that started
it and nothing else, unless an admin let that app's agent act forge-wide;
then it uses every app of the forge and builds new ones. Each thing the agent
reads or changes, and each one that is refused, is noted on the run as it
happens. Its user, or whoever keeps its chat, stops a run with `Run.stop`,
and the runner stops the agent. A run that fails says why in one plain line:
what a provider said in its own words goes to the runner's log. The agent is
told what each app of the forge is called and which pages and widgets it has.
An app it builds is called what the `<title>` of its main page says, which the
forge keeps (`Forge.titles`; an admin changes it with `Forge.entitle`). It
deletes an app only after it asked about that app and the person's next
message said yes, and a deleted app leaves the forge.

**Who pays.** Each person connects a model under Settings: a provider and a
key, which the browser seals to the runner's public key before it is sent ("Sealing", [docs/shell.md](docs/shell.md)), so
that neither the page afterwards nor the node ever holds it in the clear. A
run is paid for by its user's own connection, or in a chat that somebody
keeps by that owner's, whoever writes: one connection, one model, one cache.
What the agent may do is still what the user may. Somebody may lend a connection
to a forge, and once an admin picks it, it pays for the runs of people there
who have none of their own. With nothing connected a run fails and says so.
Kinds of connection that use a sign-in of the machine Molten runs on are for
the server's owners alone to set up.

**An agent of your own.** Settings also gives an agent that runs somewhere
else a key: a record of Molten's that says whose it is, and a credential that
the agent sends straight to the node's MCP connector. Each call is made as
that person's agent, with the role they have then, for the apps the key names.
Take the key back, or leave the forge, and its next call is refused. The
screen shows the connector's address, the key once, and settings to paste into
an MCP client. The connector takes POST with a Bearer token; it has no OAuth
discovery.

A key may instead be for the whole forge: every app in it, the ones to come
included. Anyone asks for one under Settings, and it is good for nothing until
an admin approves it under Manage; taking the approval back ends it. Such an
agent also builds new apps, if its person is an editor or an admin. That takes
one call, `construct_app`: the app is in the forge because the key is, and the
forge's people have it a moment later. A name that the forge has already is
refused. An agent reaches the one forge its key is of. Of its person's other
forges it reads nothing, not even that they exist.

**What an agent is told.** When it connects, the connector tells it in a few
sentences what Molten is, how to begin and where the guide is. The guide says
how apps and their pages are written here. It is the MCP resource
`molten://guide`, and the topic `molten` of the tool `construction_manual`, for
clients that show their agent no resources. The same guide is an agent skill,
which each Molten serves with its own address in it:

```sh
npx skills add http://127.0.0.1:18030
# or, for Claude Code by hand
mkdir -p ~/.claude/skills/molten
curl -fsS http://127.0.0.1:18030/.well-known/agent-skills/molten/SKILL.md -o ~/.claude/skills/molten/SKILL.md
```

All of these are made when Molten starts, by `steward/outside.mjs`, from
`steward/outside.md` and `runner/building.md`. The second is what Molten's own
agent is told too.

**Approvals.** When the node refuses the agent a move for lack of rights, the
runner puts that one move to the forge: which app, record and move, and with
what input. Everyone in the forge whom the node would let make it sees it on
the home screen. Saying yes makes the move from that person's own browser with
their own token, and then marks the request as answered by them, so the node's log
has them as the one who did it. The agent's token is never widened. Saying no
marks it too. The run shows which of these happened. This covers single moves
of an app's records; a refused change to the app itself is only shown.

**Keys for outside services.** An app that calls a service names its key and the address it goes to. An admin
sets the key under Manage, Secrets: the browser seals it for the node, which keeps it in its vault where nothing reads it
back, and pinned to that address, so a later version of the app cannot send it anywhere else
([docs/shell.md](docs/shell.md#secrets)).

**Services that call an app.** GitHub, Stripe and others reach the hooks that an app declares, and nothing else of
it, by signing with a secret that an admin sets on the same screen, where the hook's address and what came to it are
([docs/getting-started.md](docs/getting-started.md#when-an-outside-service-calls-an-app)). Each way of signing is a
module, GitHub's no other than one that a forge adds ([docs/webhooks.md](docs/webhooks.md)).

**Asking people.** The Requests app is how a person or an app asks the forge's people something: an approval of
one exact thing, yes or no, one of several, or words, settled by the first answer, a number, more than half or
all of them, with a deadline if it has one. What waits for you is behind Inbox on the bar of every screen, answered in one tap. An app
asks by sending Requests a move and hears the outcome as a move of its own ([docs/requests.md](docs/requests.md)).

**Machines.** An admin installs the Machines app, and people attach their machines: the page hands over one command, which
fetches a small program from Molten and starts it there. Whoever attached a machine runs commands on it and reads and
writes files, and nobody else does until they share it, with people or the whole forge. What an agent asks waits on
the page, and on the home screen, for a person's yes to exactly that command, unless whoever attached the machine put it on full auto. The machine that the
server runs on takes a yes from an owner of the server first. A command runs as the user who
started the program and reaches everything that user can. [docs/machines.md](docs/machines.md)

A standing prompt is an automation: the Automations app wakes the agent on a schedule, as whoever set it up,
whether they have Molten open or not. [docs/automations.md](docs/automations.md)

Known limits:

- A key for some apps is for the apps that were in the forge when it was made.
  Only a key for the whole forge follows the forge's apps and builds new ones.
- For a moment after an agent from outside has built an app, the node says
  that there is no such app: the forge's people become its people when the
  steward has seen it.
- A change that takes a record out of a viewer's sight is not told to their
  socket as a change. The page reads again when something is refused, and when
  its socket comes again.

## What the fork adds to temper-blood

The fork has one branch, [`molten`](https://github.com/JacobHayes/temper-blood/commits/molten): upstream's `main` with one
commit for each change on top. Changes that are of use to anyone come first, then tenants, then what is Molten's own, so
that any of the first can be offered upstream by itself. Among them:

- Several named pages per automaton, each a page or a widget.
- An automaton listens to another's moves, with the source's consent.
- What automatons import from each other is checked when either is deployed.
- A node can say who may create automatons.
- An automaton that is not there for callers its policy names nowhere.
- Tenants: an automaton's name is its tenant's own, a token is of one tenant, and messages between automatons stay within one.
- A search over the records of all of a tenant's automatons.
- In the gateway: sign-in, role tokens for one automaton, tokens for a runner's agents, keys for people's own agents,
  device links, passkeys, Tailscale, sandboxed pages and `/.well-known/molten`. These last are not meant for upstream.

## Build order

1. Shell: sign-in, invites, forges and roles, home screen, an app's pages, who is
   here. (done)
2. Widgets and the page bridge. (done)
3. Runner: model runs as records, provider connections, and the agent as an app in a slot. (done)
4. Standing prompts. (done, as the Automations app)
5. Wiring between apps from the screen.

## License

Apache-2.0. See [LICENSE](LICENSE).

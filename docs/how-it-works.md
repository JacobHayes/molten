# How it is put together

A **server** is one running Quicksilver at one address: what `quicksilver serve` starts. It has one or more **forges**,
each with its own apps and people. An **install** is the server's files and records on a machine, which is a word for
whoever runs one.

State lives in a Temper node. Quicksilver adds no second store and no second
permission system.

A forge is a tenant of the node, with the forge's id as the tenant's name. The
node keeps tenants apart: an app reaches the other apps of its forge and none of
another's, and a person comes to it only with a token of its forge. So an app has
a plain name that is taken in its own forge alone (two forges each have a
`notes`), and its whole address is `<forge>/<name>`. What an install has one of is
Quicksilver's own automaton, `system/quicksilver_system`, and beside it `system/webhooks`, which
lends every app the ways of signing that come with Quicksilver.

| Piece | What it is |
| --- | --- |
| Node | `temper-blood serve`, from the [`quicksilver` branch](https://github.com/JacobHayes/temper-blood/tree/quicksilver) of a fork of [temper-blood](https://github.com/nerdsane/temper-blood). Keeps every app's records, checks each app before it is deployed, runs moves, timers, webhooks and messages between apps |
| Modules | `wasm_runner.mjs`, from the same branch. Runs the WebAssembly that apps bring, for the node alone: what checks a webhook, signs a call or works something out. It has no files, no network and no clock |
| Gateway | `temper-blood-gateway`, from the same branch. The one address browsers and agents reach. Signs people in, mints their short-lived tokens from Quicksilver's own records, serves the shell's files and passes everything else to the node |
| Door | `door/`. Where agents from outside come in: `/mcp`, in front of the node's MCP connector, and the sign-in for a program that has no key. Keeps nothing: what it hands out is sealed, and which of it is still good is on the key's record |
| System automaton | `system/quicksilver.blood`. The server's owners, forges, who is in each with which role, invites, which of its apps each one uses and what fills the shell's slots there, device links, provider connections, model runs and the apps that can be installed. Its rules are checked by the node like any app's |
| Shell | `shell/`. Static files: sign-in, the bar, settings, what waits for a yes, and the frames that pages are shown in. The rest of a screen is a page of an app. It reads and changes the system automaton through the same bridge that app pages use. [docs/shell.md](shell.md) |
| Runner | `runner/`. Takes up model runs, has a model work on each with the node's own tools as the run's user, and writes each step and the answer back as moves. Providers' keys stay in the node's vault, which writes them into the requests that the runner sends through it. [docs/model-runs.md](model-runs.md) |
| Steward | `steward/`. Makes a forge's people the people of each of its apps, which are whatever the node runs in the forge's tenant: an app that somebody's agent deploys there arrives by itself. Keeps the catalog: each folder of `templates/` with an `app.json` is a template, and a forge that wants one gets a copy of its own under the same name. A new forge gets the templates that say `"first": true`, which is the Agent app, moments after it is made. Says what each app provides to the rest, as its source declares it ([building-apps.md](building-apps.md)). Keeps what agents from outside are told (`Guide`). Beside it runs the courier, with a token of its own, which tells an app how what it asked of Requests ended |
| Tender | `tender/tender.mjs`. Does what comes due in a forge's automations as each one's owner, with nobody there: makes the move, or asks for the model run. [docs/automations.md](automations.md) |
| Templates | `templates/`. The templates that come with Quicksilver: `agent` (the default agent, in the chat slot); `requests` (requests that wait for people and settle by a rule, [docs/requests.md](requests.md)), `files` ([docs/files.md](files.md)), `automations` ([docs/automations.md](automations.md)) and `machines` ([docs/machines.md](machines.md)); the starters `tasks` (a board), `notes` and `polls`, where editors put back a task that was taken off or a note that was deleted, and whoever asked opens a closed poll again; and the small demos `chores` (which editors reword and put back), `palette`, `lunch` (a poll that asks through Requests), `notify` (which calls an outside service with a key) and `triage` (a demo of decide). [docs/building-apps.md](building-apps.md) says how one is put together |
| Client | `client/`. An app for a computer or a phone with one list of the forges you are in, on every server you use. It shows each server's own shell. What a server sends can call nothing of the app's. Early, and not in releases: it is built from source. [docs/client.md](client.md) |
| Machine program | `machine/`. One file that somebody starts on a machine to attach it to a forge through the Machines app. It dials out and takes up jobs from those its owner shares it with. [docs/machines.md](machines.md) |

## An app

An app is one Temper automaton with its pages:

- **Records and moves.** Typed state, and the only ways it may change. Each move
  says who may make it.
- **Pages and widgets.** Web pages kept with the app. A page shows records and
  makes moves through a small script bridge; a widget is a page made to be
  embedded in the home screen or in another app.
- **Controls.** A move is a button for a person and a tool for an agent, with the
  same permission check for both.
- **Automations.** Timers, schedules, webhooks in, declared calls out (to the public
  internet, and to what `quicksilver outbound list` lists), and
  standing prompts that wake an agent.
- **Interface.** The moves other apps may send it, and the moves of its own that
  other apps may listen to.

Changing an app deploys a new version of the automaton. Temper refuses a version
that would leave stored records without a value for a new field, or that breaks
a message another app relies on.

## People and forges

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
or its person's Tailscale login ([docs/signing-in.md](signing-in.md)). An
admin changes what the forge is called (`Forge.retitle`).

An admin can let somebody outside the forge into one app, as its `guest`: they get a token for that app and for nothing else
of the forge ([docs/sharing.md](sharing.md)).

Somebody who is not signed in opens an app only if its own rules have something for them, the forge has it open and the
server allows public apps, which it does not until an owner says so ([docs/public-apps.md](public-apps.md)).

## Using it

One address, installable as a web app on a phone or a desktop. It opens on a home
screen of widgets, with a switcher between apps and, at the foot of every
screen, the page that fills the forge's chat slot: the agent. Agents also reach it from outside over MCP, and scripts over HTTP.

## Pages and the bridge

A page includes `/apps/quicksilver/ui/bridge.js` and gets `quicksilver`: who is looking
and their role (`ready`), records now and as they change (`watch`, `list`;
changes come over the gateway's socket, as the viewer may read them),
moves made once with an optimistic display (`move`), which moves the viewer may
make (`can`), and signals that are not kept (`signal`, `onSignal`).
A page sends the person to another page of the forge and says what it should show there (`navigate` with `with`,
heard by `onArrive`), hands them a download (`save`), and keeps where they were in it for after a reload
(`keep`, `kept`).
A page asks for model runs with `quicksilver.agent` ([docs/model-runs.md](model-runs.md)), and for typed answers
to questions about some state with `quicksilver.decide` ([docs/decide.md](decide.md)), and for a key for a
program of its app's own that works from somewhere else with `quicksilver.key` ([docs/machines.md](machines.md)).
`/apps/quicksilver/ui/page.css` has the names and classes that the shell itself is drawn with.

## Themes

What Quicksilver looks like is data: a named set of values for colour, type, spacing, shape, motion and focus that the
shell and every page are drawn from. The default is called Quicksilver, and is light or dark as the device is.
An admin picks the forge's theme and may write up to eight that the forge keeps, each person may pick their own and
light or dark, and an app offers themes by keeping records called `Theme`. A theme holds plain values only, and the shell reads each one before it shows
any; one whose colours are hard to tell apart is used, with a note where it is picked that says which.
[docs/themes.md](themes.md) has the names and the rules.

The shell reads a page with the viewer's token and shows it in a sandboxed frame
with an origin of its own. The page holds no token: every call is a message to
the shell, which makes it for that frame's app, as the viewer. So a hostile page
can do what the viewer's role allows in its own app while it is on screen, load
anything from the network, and send what it reads there. It cannot read the
sign-in or any token, reach another app or Quicksilver's own records, act once it is
closed, or move the window it sits in. Apps are private by default
(`visibility: "private"`): the node answers as if they were not there to anyone
outside the forge.

## The agent

The shell has no agent of its own. A forge has slots that a page of one of its
apps fills ([docs/shell.md](shell.md)), and "the agent" is whatever fills
the `chat` slot at the foot of every screen. A new forge asks for a copy of
the Agent app from the catalog, which the steward installs within moments,
trusted to act forge-wide. It keeps chats, draws answers as they are
written (Markdown, diagrams, drawings, live HTML in a sealed frame), and is an
app like any other: an admin may put another page in the slot, or none.

Such a page asks for model runs like any other
([docs/model-runs.md](model-runs.md)). A run is a `Run` record of the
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
key, which the browser seals to the node's public key before it is sent ("Sealing", [docs/shell.md](shell.md)). The
node keeps it in its vault and sends each request to the provider with the key in it, to that provider's address
alone. The runner, the harness and its plug-ins only name the key, and nothing gives it back. A
run is paid for by its user's own connection, or in a chat that somebody
keeps by that owner's, whoever writes: one connection, one model, one cache.
What the agent may do is still what the user may. Somebody may lend a connection
to a forge, and once an admin picks it, it pays for the runs of people there
who have none of their own. With nothing connected a run fails and says so.
An agent program on a machine, such as Claude Code, is a connection too, for whoever attached the
machine or has it shared with them ([machines.md](machines.md#agent-programs-as-models)).

**An agent of your own.** An agent that runs somewhere else works here with a
key: a record of Quicksilver's that says whose it is, and a credential. Each call is
made as that person's agent, with the role they have then, for the apps the key
names. Take the key back under Settings, or leave the forge, and its next call is
refused. It comes by one in two ways:

- **It signs in.** Give the program the address that Settings shows, as an MCP
  server or connector. It sends you to Quicksilver, where you sign in if you have to
  and say which forge it may use, and whether the whole of it. The program is then in
  the same list as the keys you made, with where it signed in from.
- **You give it a key.** Settings makes one, and shows it once, with settings to
  paste into an MCP client.

The address is that of the door (`door/`), in front of the node's MCP connector. A
key goes through as it is. For a program with none the door is what MCP's
[authorization spec](https://modelcontextprotocol.io/specification/latest/basic/authorization)
asks for: OAuth 2.1 with PKCE, found from the 401. A program says who it is with a Client
ID Metadata Document at an address of its own, or registers itself. Its name is its own
claim, so the screen also says where the answer goes: a host over https, this
device, or a scheme that an app on it has, such as `editor://`. It never has the key.
Its token is the key sealed by the door, good for an hour and at this address alone. Its refresh token is
good once: one that comes a second time was copied, and ends the key. A key that is
not used for 30 days is good no more.

A key may instead be for the whole forge: every app in it, the ones to come
included. Anyone asks for one under Settings, and it is good for nothing until
an admin approves it under Manage; taking the approval back ends it. Such an
agent also builds new apps, if its person is an editor or an admin. That takes
one call, `construct_app`: the app is in the forge because the key is, and the
forge's people have it a moment later. A name that the forge has already is
refused. An agent reaches the one forge its key is of. Of its person's other
forges it reads nothing, not even that they exist.

**What an agent is told.** When it connects, the connector tells it in a few
sentences what Quicksilver is, how to begin and where the guide is. The guide says
how apps and their pages are written here. It is the MCP resource
`qs://guide`, and the topic `quicksilver` of the tool `construction_manual`, for
clients that show their agent no resources. The same guide is an agent skill,
which each Quicksilver serves with its own address in it:

```sh
npx skills add http://127.0.0.1:18030
# or, for Claude Code by hand
mkdir -p ~/.claude/skills/quicksilver
curl -fsS http://127.0.0.1:18030/.well-known/agent-skills/quicksilver/SKILL.md -o ~/.claude/skills/quicksilver/SKILL.md
```

All of these are made when Quicksilver starts, by `steward/outside.mjs`, from
`steward/outside.md` and `runner/building.md`. The second is what Quicksilver's own
agent is told too.

**Approvals.** When the node refuses the agent a move for lack of rights, the
runner puts that one move to the forge: which app, record and move, and with
what input. Everyone in the forge whom the node would let make it sees it on
the home screen. Saying yes makes the move from that person's own browser with
their own token, and then marks the request as answered by them, so the node's log
has them as the one who did it. The agent's token is never widened. Saying no
marks it too. The run shows which of these happened. This covers single moves
of an app's records; a refused change to the app itself is only shown.

**Keys for outside services.** An app that calls a service names its key and the address it goes to. An admin sets the
key under Manage, Secrets: the browser seals it for the node, which keeps it in its vault where nothing reads it back,
and pinned to that address, so a later version of the app cannot send it anywhere else
([docs/shell.md](shell.md#secrets)).

**Services that call an app.** GitHub, Stripe and others reach the hooks that an app declares, and nothing else of
it, by signing with a secret that an admin sets on the same screen, where the hook's address and what came to it are
([docs/getting-started.md](getting-started.md#when-an-outside-service-calls-an-app)). Each way of signing is a
module, GitHub's no other than one that a forge adds ([docs/webhooks.md](webhooks.md)).

**Asking people.** The Requests app is how a person or an app asks the forge's people something: an approval of
one exact thing, yes or no, one of several, or words, settled by the first answer, a number, more than half or
all of them, with a deadline if it has one. What waits for you is behind Inbox on the bar of every screen, answered in one tap. An app
asks by sending Requests a move and hears the outcome as a move of its own ([docs/requests.md](requests.md)).

**Machines.** An admin installs the Machines app, and people attach their machines: the page hands over one command, which
fetches a small program from Quicksilver and starts it there. Whoever attached a machine runs commands on it and reads and
writes files, and nobody else does until they share it, with people or the whole forge. What an agent asks waits on
the page, and on the home screen, for a person's yes to exactly that command, unless whoever attached the machine put it on full auto. The machine that the
server runs on takes a yes from an owner of the server first. A command runs as the user who
started the program and reaches everything that user can. [docs/machines.md](machines.md)

A standing prompt is an automation: the Automations app wakes the agent on a schedule, as whoever set it up,
whether they have Quicksilver open or not. [docs/automations.md](automations.md)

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

The fork has one branch, [`quicksilver`](https://github.com/JacobHayes/temper-blood/commits/quicksilver): upstream's
`main` with one commit for each change on top. Changes that are of use to anyone come first, then tenants, then what is
Quicksilver's own, so that any of the first can be offered upstream by itself. Among them:

- Several named pages per automaton, each a page or a widget.
- An automaton listens to another's moves, with the source's consent.
- What automatons import from each other is checked when either is deployed.
- A node can say who may create automatons.
- An automaton that is not there for callers its policy names nowhere.
- Tenants: an automaton's name is its tenant's own, a token is of one tenant, and messages between automatons stay within one.
- A search over the records of all of a tenant's automatons.
- In the gateway: sign-in, role tokens for one automaton, tokens for a runner's agents, keys for people's own agents,
  device links, passkeys, Tailscale, sandboxed pages and `/.well-known/quicksilver`. These last are not meant for
  upstream.

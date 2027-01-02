# Getting started

From nothing to a household or a small team using Quicksilver together: start it, become its owner, put some apps in,
let the others in, connect a model, and have the agent do and build things. Each step says what you see on the
screen. The rest of the docs say how the parts work; this one is for using it.

## 1. Start it

You need a Linux machine (glibc 2.28 or newer, as Debian 10, Ubuntu 20.04 and RHEL 8 have, so not Alpine; on x64 a
processor with AVX2, as most since 2013 have) or a Mac with Apple silicon and macOS 15 or newer, and nothing else on it.

```sh
curl -fsSL https://github.com/JacobHayes/quicksilver/releases/latest/download/install.sh | sh
quicksilver serve
```

The first line puts one file at `~/.local/bin/quicksilver`, and says so if that folder is not on your PATH. When Quicksilver is up it prints:

```
Quicksilver is at http://127.0.0.1:18030/   kernel 4cfa151e9d3f
  agents come to http://127.0.0.1:18032/mcp   the node itself is at http://127.0.0.1:18031

Nobody owns this install yet. Open this once to become its owner:
  http://127.0.0.1:18030/apps/quicksilver/ui/#claim=…
```

Leave it running. Ctrl-C stops all of it; starting it again brings everything back as it was, and people stay signed in.
Everything it keeps is under `~/.local/share/quicksilver` (or `$QUICKSILVER_DATA`): the records, the keys and `logs/`.

`quicksilver` is also the command for everything else about the install, from another terminal while it runs:

| Command | What for |
| --- | --- |
| `quicksilver server status` | what runs, at which address, which version, and who owns it |
| `quicksilver server doctor` | something is wrong: it looks at the ports, the data, the kernel, each process, the logs and the disk, and says what to do |
| `quicksilver` | the groups of commands. `quicksilver <group>`, as in `quicksilver forge`, lists what one has |
| `quicksilver app list`, `quicksilver forge list` | which forges and apps there are, and who each app is open to ([more](running.md#what-is-on-the-server)) |
| `quicksilver person list` | who is on the server, in which forges, and who could not sign in again by themselves ([more](running.md#who-is-on-the-server)) |
| `quicksilver forge delete <id>`, `quicksilver person delete <id>` | delete one of them, with all that is theirs. An owner can also do it under Settings, and an admin their own forge under Manage, Forge ([more](running.md#deleting-a-forge-or-a-person)) |
| `quicksilver forge member`, `quicksilver person owner` | who is in a forge and as what, and who owns the server: each lists what it can do |
| `quicksilver server logs`, `quicksilver server logs runner -f` | what the processes said |
| `quicksilver server backup <folder>` | a copy of the records and keys, taken while people use it. `quicksilver serve --data <folder>` runs from one |
| `quicksilver server rehearse` | before an upgrade: the new version on a copy of your records, and what it refuses ([how](running.md#upgrading)) |
| `quicksilver sign-in owner-link` | a way in for an owner (below) |
| `quicksilver sign-in show` | how people sign in besides with a link: passkeys, and Tailscale ([signing-in.md](signing-in.md)) |
| `quicksilver forge token <id>` | an hour's token for an agent of your own that builds apps in that forge. Without an id it lists the forges |
| `quicksilver outbound list` | which private addresses apps may reach. There are none until you add one: [below](#what-apps-can-reach) |
| `quicksilver server service` | have Quicksilver start by itself and stay up: it writes a service for this user and says the line that starts it |
| `quicksilver machine` | attach this machine to a forge ([machines.md](machines.md)) |

It finds the Quicksilver that runs by itself, so none of them needs the data folder or the port.

| If it says | Then |
| --- | --- |
| `quicksilver: command not found` | `~/.local/bin` is not on your PATH. The install printed the line that adds it |
| `port 18030 is in use` | Something else has the port, most often a Quicksilver that is already running (`quicksilver server status` says). The one that was running is unharmed. Use it, or give this one ports and data of its own with `quicksilver serve --port 18130 --data <folder>` (it takes four ports in a row) |
| `Quicksilver runs on … already` | A start on the same data while one runs is refused, whatever the port. Use the one that runs |
| `the last start on … was killed` | Its processes went on without it. The message has the `kill` line that ends them. Then start again |
| nothing about an owner link | Somebody has used it already. It is printed at each start until then. `quicksilver sign-in owner-link` prints one for an owner |

Somebody who wants to change Quicksilver itself runs it from a checkout instead: [developing.md](developing.md)
says how. There the command is `node bin/quicksilver`.

## 2. Become the owner

Open the owner link. It asks for your name and the name of your first forge ("Home" unless you say otherwise). A
forge is a group of people with the apps they share: a household, a team, a trip. You are its admin. Forges know
nothing of each other: each has its own copy of an app, with its own records.

The menu this guide keeps sending you to is the button with your name, at the top right of the home screen. An
app's page has no such button: its arrow at the top left goes back to the home screen.

There are no accounts and no passwords. Whoever opens a link is signed in on that browser, and stays so. What follows
from that is worth knowing on the first day:

- **Add a way back in before you need one.** Settings → How you sign in adds a passkey, which signs you in on any device that
  has it, or your Tailscale login if the server is on your tailnet ([signing-in.md](signing-in.md)). A passkey needs
  an `https` address or `http://localhost`.
- **Or add a second device.** The menu behind your name has "Sign in another device": a link that
  works once, within ten minutes. Open it on your phone and it is you there too.
- **A browser that forgets you cannot get back in by itself.** It shows "Sign in", with the ways in
  and a field to paste a link into. Use a passkey or Tailscale if you added one, or a device link from a browser where you are still signed in. If none is left,
  ask an owner of the server. Under Settings → People on this server they make you a link that signs you in as who you were.
- **Make somebody else an owner too.** The same list has "Make an owner". Owners can all do the same: make forges, say
  how people sign in, let somebody back in, and make or remove other owners. A server always keeps one, and with two of
  you neither is locked out for good.
- **An owner has one more way in.** On the machine Quicksilver runs on, while it runs, `quicksilver sign-in owner-link`
  prints a link that signs one browser in as an owner, once and within ten minutes. With several owners it takes the
  name of one: `quicksilver sign-in owner-link Ada`. Their other browsers stay signed in.
- **"Sign out" makes a browser forget you**, once you have said yes. Other devices stay signed in. Do not do it on
  your only one.

## 3. Put some apps in

A new forge has one app, the Agent. The rest start from a template or are built for you. For a template: **"Use a
template" beside Apps on the home screen**, or the menu behind your name → Manage this forge → Apps. Press Install on
the ones you want; each is there a moment later, with its widget on the home screen. What you installed is this
forge's own app from then on, and you or your agent can change anything about it.

"Build your own", beside it, starts a request to the agent for you to finish (step 7).

| Template | What it is for | A participant may | An editor or admin also |
| --- | --- | --- | --- |
| Tasks | A board: to do, doing, done, and whose each task is | add tasks, take one or let go of it, move it along | reword, give a task to somebody, drop one |
| Chores | A plain list to tick off, with who did what | add chores, tick one off and untick it | reword and drop chores, and say when they are due and whose turn it is |
| Notes | Notes in Markdown, with tables and tick boxes, saved as you type | write and edit any note | delete a note |
| Files | Files in folders, with previews, up to 8 MiB each ([files.md](files.md)) | add files, and rename, move and delete their own | do that to anybody's, and make folders |
| Requests | Ask people something and have it settle by a rule ([requests.md](requests.md)) | ask and answer | (an admin takes back anybody's request) |
| Polls | A quick question with bars that move as people pick | ask, pick, close their own | close and drop anybody's |
| Automations | Have something happen at a time or on a schedule ([automations.md](automations.md)) | make and run their own | (an admin approves one that reaches the whole forge) |
| Lunch | A demo of one app asking through another: where to eat, asked through Requests | start a poll | |
| Machines | Attach your machines and run commands on them ([machines.md](machines.md)): only you can, until you share one | attach their own, and use those shared with them | (an admin removes any) |

There are three more, which are demos to read or build on more than things a household needs: **Notify**
sends a note to phones through ntfy.sh, and does nothing until an admin sets its key under Manage, Secrets;
**Palette** keeps themes the forge wrote; **Triage** has a model sort messages by whether they need you today.

A viewer reads everything and changes nothing, and is not among the people Requests offers to ask. Installing
Requests puts an Inbox button on the bar of every screen, with a count of what waits for you; that is where its
requests are, and it has no tile under "At a glance". Automations will not install until you tick the box under it,
because its agent has to reach the forge's other apps to be of use.

**Tasks or Chores?** Tasks if it matters whose it is and whether it is under way. Chores for a list anyone ticks off.

## 4. Let the others in

**Manage this forge → Invite somebody.** Pick what they come in as, press "Make a link", and send it. A link lets
one person in, within a week; make one for each person (a second person who tries it is told "This invite is not
open"). They open it, say what the others should call them, and are in. Their role can be changed under People on the same page at any time, and counts from their next tap.

- **participant** is right for most people: they use every app.
- **editor** if they should also have the agent build and change apps.
- **admin** if they should also invite people and manage the forge.

Everybody sees who is here, and the same records as they change: tick a chore on one phone and it is ticked on the
others.

## 5. Phones

The links Quicksilver makes start with the address it believes people open, which is `http://127.0.0.1:18030` unless
you say otherwise. That address only works on the machine itself, so for anybody else, say where it is:

```sh
QUICKSILVER_LISTEN=0.0.0.0 QUICKSILVER_URL=http://192.168.1.20:18030 quicksilver serve     # this machine's own address on your network
```

Plain `http` on your own network is enough to sign in and use every app. Browsers hold some things back from a
page that did not come over `https`, though, and Quicksilver needs them here:

- **passkeys** are not offered;
- putting Quicksilver on a phone's home screen as an app may not work.

Everything else was tried over plain `http` on a network address and works, the Copy buttons included.

So for anything that lasts, put it behind something that ends TLS (a reverse proxy, or a tunnel such as Tailscale
Serve) and give `QUICKSILVER_URL` the `https://` address. [`deploy/quicksilver.service`](../deploy/quicksilver.service) keeps it
running as a systemd user unit; [running.md](running.md#as-a-service-behind-a-proxy) says what the proxy has to pass on. A key that you type is
sealed in the browser either way, but over plain `http` somebody on your network could change the page that seals it.

Over `https`, "Add to Home Screen" in the phone's browser menu makes Quicksilver an app of its own.

## 6. Connect a model

Nothing in Quicksilver thinks until somebody connects a model, and the foot of every screen says "No model connected"
until then. **Menu behind your name → Settings → Connect a model.**

There are three ways, and any of them will do:

- **API key.** The provider bills you for what is used. Pick the provider and paste a key. One that is not in the list
  goes by its address ("Another, by its address"), if it speaks as OpenAI or Anthropic does. Without a model's name you
  pick one from the provider's list once it says "Works". The key is sealed in your browser for the node's vault and
  never shown again.
- **ChatGPT subscription.** Your ChatGPT plan pays, within its limits. Press "Continue with ChatGPT", then "Open
  OpenAI", and allow it there. OpenAI always sends you back to `127.0.0.1`, which is the machine your browser is on. On
  the machine that Quicksilver runs on, that finishes by itself. On a phone or another machine you end on a page that
  does not open: copy its whole address from the address line, paste it in Quicksilver and press Finish. A subscription
  is for the person who signed in, so it is not lent to a forge.
- **Agent program on a machine.** Claude Code, Codex and others that are installed on a machine you attached or that is
  shared with you ([machines.md](machines.md)), on the account they are signed in with there. Quicksilver holds no key
  for it. The program is only the model here: it works through the forge's apps as any model does, and runs a command on
  a machine only by asking for it in the Machines app. While the machine is away it does not answer: the chat says so
  and offers your other models, and none of them is asked until you pick it. To use the programs on the machine that
  Quicksilver itself runs on, attach that one like any other.

A connection is yours, and pays for your runs. To let the rest of the forge use a key or a program, tick **"Let this forge use
it"** on the connection, then pick it under **Shared with this forge** on the same page (an admin's choice).
From then on, people with no connection of their own are paid for by yours.
[model-runs.md](model-runs.md) has the rules for who pays.

## 7. Chat with the agent

The chat bar at the foot of every screen is the agent. Type what you want and press Send (or Ctrl or ⌘ with Enter; Enter alone is
a new line, and Markdown is drawn as you type it); the answer rises over the page
you are on, and "Open" takes you to the whole chat. It works in the forge's apps as you, with your role.

Things to try, in the order a first evening goes:

- *"Add chores for this week: hoover the living room, change the sheets, clean the fridge."* It uses the apps
  that are there. This takes ten seconds or so.
- *"Build us a meal planner: a week, the dinner for each day and who cooks. Add a home screen widget for
  tonight's dinner."* It writes an app, which is in the forge for everybody a minute or two later, widget and
  all. The answer says "Working" until then; leave it be.
- Open that app and message it from there: *"Add a lunch field to each day, and keep what is there."* The page changes
  in front of everybody who has it open, and nothing they entered is lost.

Who may what: anybody may chat with the agent, and it does for them what they could do themselves. **Building and
changing apps takes an editor or an admin.** A participant who asks for a change is told that it could not be made, with
the words to pass to somebody who can. When the agent wants to make a single move that the user may not (one chore
added, say), it is put to the people who may, at the top of their home screen under "Waiting for a yes", and "Do it"
makes it as them. Several at once are only refused: ask for them one at a time, or ask somebody who may.

Your first message from the foot of the screen starts a chat, and the ones after it go on in that one, so the agent
remembers what came before. The chat's name is over the box for as long, with what was said in it behind a tap, "New
chat" for a fresh one and "Open" for all of it in the Agent app. With no name over the box, a message starts a new chat,
and so does "build your own" on the home screen. A chat is yours alone until you share it ("Share", in the Agent app).

## 8. Ask each other

Open Requests and press "Ask people something": yes or no, one of several, an approval or words; asked of
everybody or of the people you tick; decided by the first answer, a number, more than half or everyone; waiting an
hour, a day, a week or until it is decided. What waits for you is behind Inbox on the bar of every screen, which
carries the count. A yes or no is answered there in one tap, with a few seconds to undo; anything longer opens the
page. Something you asked of everybody does not wait for you: it is under "Still open" on the page. What was
decided stays on the Requests page with who said what.

## 9. Have it happen by itself

Open Automations and press "New automation". Say when (every day, some days of the week, every few minutes or
hours, or once) and what. Times are in the time zone of the browser you set it up in, which the top of the page
names, and the form says in words when the first run will be before you save.

- **Message the agent** is the one to reach for: write what you would have typed at the foot of the screen, tick the
  apps it may touch, and it is done on the beat whether anybody has Quicksilver open or not. *"Every Sunday at 6: read
  this week's dinners in Meals and add a task 'Shop for:' with them."* It runs as you, and your connection (or the
  forge's shared one) pays.
- **Make a move** needs no model and costs nothing, but you have to name the record and the move.
  [automations.md](automations.md#moves-of-the-apps-that-come-with-quicksilver) lists them for the apps that come with
  Quicksilver: `Chore`, `add`, `{ "title": "Take out the bins" }` puts the bins back on the list every Monday.

"Run now" on an automation's page tries it at once, and "What happened" below it says how each run went. The home
screen's "Coming up" shows the next few.

## What apps can reach

An app calls services outside only at the addresses in its source, and a model connection only its provider's. Those
have to be on the public internet. The server itself, your home or office network, a tailnet and what a cloud tells
its machines are refused, whatever name leads there, and the app is told so.

For something on your own network, such as a home automation or a model of your own, add its address where Quicksilver
runs:

```sh
quicksilver outbound add 192.168.1.20:8123            # for every forge
quicksilver outbound add ollama.lan --forge home      # for one forge, on any port
quicksilver outbound list                                  # what is listed
quicksilver outbound remove 192.168.1.20:8123
```

A line may also be a range (`10.0.0.0/8`). It counts from the next request on, with no restart. The list is the file
`outbound-allow` in Quicksilver's data folder, and the server's owners see it in Settings under "What apps can reach".
Whoever is in a forge can build an app that calls what is listed for it, so list the one address and port that is
meant.

The other way round, nobody without a way into a forge is told which apps it has: a request that brings no key of the
forge gets the answer it would get for an app that is not there. The one thing of an app that is open with no sign-in is
a hook that it declares.

## When an outside service calls an app

GitHub, Stripe and the like tell an app of something by calling an address of it, a webhook. How GitHub, Stripe and
everybody who follows Standard Webhooks sign comes with Quicksilver, and a forge adds any other service: [webhooks.md](webhooks.md). An app has such an address
only for a hook that its source declares, and takes a request there only if it is signed with the secret that the app
and the service share. A key of the forge, or of another one, opens nothing there. An admin sets the secret under
Manage, Secrets, copies the address there, gives both to the service, and sees below it what came and what was turned
away and why.

The address starts with the one that Quicksilver was opened at. The service has to reach it, so a Quicksilver on a tailnet or a
home network alone hears nothing from the internet, until a proxy or a tunnel lets
`/tenants/*/apps/*/hooks/*` through to its port, `POST` and, for services that ask first whether anybody is there, `GET`. Nothing else has to be let through for this.

## Where to go from here

- [building-apps.md](building-apps.md): what an app is made of, for writing or reading one.
- [shell.md](shell.md): what fills the bar, the inbox and the home screen, and how an admin changes it.
- [themes.md](themes.md): the look, and writing your own.
- [how-it-works.md](how-it-works.md#the-agent), "An agent of your own": letting an agent that runs somewhere else work here over MCP.

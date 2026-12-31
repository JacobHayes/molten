# Molten

Molten is a self-hosted server for small apps that a group of people and their AI agents build, change and use together.
You say what you need, such as "a trip budget: who paid for what, and who owes whom", and an agent builds it. A few
minutes later everybody in the group can use it. You say what should be different, and it changes on their screens while
they use it. A group's own space, with its people and its apps, is called a **forge**.

You run it yourself, as one program on a Linux machine or a Mac, and everybody else opens it in a browser. For the agent
you connect a model you already have: an API key, a ChatGPT subscription, or Claude Code or Codex. Tasks, polls and most
other ready-made apps work without one.

[![Robin asks the agent for a trip budget, it builds the app, Sam adds an expense on a phone and Robin's screen follows, then Robin asks for a bar chart and it appears on both screens.](https://github.com/JacobHayes/molten/releases/download/media/molten-highlights.gif)](https://github.com/JacobHayes/molten/releases/download/media/molten-highlights.mp4)

*Sped up: building the app took about two minutes, the change a little over one.
A [one-minute video](https://github.com/JacobHayes/molten/releases/download/media/molten-highlights.mp4) (MP4, a
download) also shows the home screen, search, a command on a machine, and themes.*

## What you do with it

Molten is for a household, a group of friends or a small team, with one person who has a machine to run it on. It is
useful alone too.

- **Install an app that comes with it.** Tasks, Chores, Notes, Files, Polls, Requests (ask people something, and say how
  many answers settle it), Automations and Machines are among them. The copy you install is yours to change.
- **Ask for one that does not exist yet.** *"Build us a meal planner: a week, the dinner for each day and who cooks. Add a
  home screen widget for tonight's dinner."*
- **Change one while you look at it.** *"Add a lunch field to each day, and keep what is there."*
- **Have the agent use the apps for you.** *"Add chores for this week: hoover the living room, change the sheets, clean
  the fridge."*
- **Have things happen by themselves.** *"Every Sunday at 6, read this week's dinners and add a task 'Shop for:' with
  them."* An app can also take webhooks, from GitHub or Stripe for example, and call other services.
- **Reach your machines.** Attach a laptop or a home server, and run a command on it from your phone, or have the agent
  ask to.

## Why not just have a coding agent write the app?

Then you have a project that you still have to host, give a sign-in and keep running. In Molten the app is live for your
group as soon as it is built, and:

- **You change an app while it is running.** There is no separate project, build or deploy, and what people entered
  stays. If a change adds a field that existing entries would have no value for, Molten refuses it and the old version
  keeps running.
- **The agent gets the same permission checks as people.** It can do what you can do, and no more. When it needs a
  single action that you are not allowed to take, somebody who is allowed can approve it from their home screen.
- **Apps can use each other.** A meal planner can add its shopping to Tasks, and one search covers all of them.
- **It runs on your machine.** The server and its records stay there. The provider of the model you connect gets the chat
  and what the agent reads to answer it. An app can also call services on the internet, and its page can send out what
  it shows, so look at what an app does before you trust it with something private.

## How far along it is

It is early. Everything here works in the code today, and much of it is new.

- **Two parts are not in 0.5.1**, which the install line below gives, and come with the next release: using an agent
  program on any machine you attached as the model (in 0.5.1 only the server's owners can, with one on the server's own
  machine), and letting agents run commands on a machine without asking.
- The agent does not get every app right the first time. Try what it built, and tell it what is wrong. There is no undo
  button for a change to an app: you ask the agent to change it back.
- How good an app is depends on the model you connect. Molten is free; you pay the model's provider, or use a
  subscription you have.
- Molten changes quickly. Take a `molten backup` before an upgrade, and have `molten rehearse` try the new version on a
  copy of your records first ([how](docs/running.md#upgrading)).
- There is also an app for computers and phones, with the forges of every server you use in one list. It is in no release
  and no store, so for now you [build it yourself](docs/client.md).

Found a bug? Open an [issue](https://github.com/JacobHayes/molten/issues).

## Try it

You need Linux (x64 or arm64, not Alpine) or a Mac with Apple silicon and macOS 15 or newer. Others can use Molten while
that machine is on.

```sh
curl -fsSL https://github.com/JacobHayes/molten/releases/latest/download/install.sh | sh
molten serve
```

The first line puts one file at `~/.local/bin/molten`, which needs nothing else installed. If it says that this folder is
not on your PATH, run the `export` line it prints before the second. The second starts the server and prints a link that
makes whoever opens it first the owner. Then:

1. **Open the link**, and give your name and a name for your first forge.
2. **Install an app or two:** "Use a template" on the home screen. This needs no model.
3. **Connect a model:** the menu behind your name, Settings, Connect a model.
4. **Ask for an app** in the chat bar, and then for a change to it.
5. **Invite somebody:** the same menu, Manage this forge. The links work only on this machine until you
   [give Molten an address](docs/getting-started.md#5-phones) that others can reach: the machine's own on your home
   network, or an `https` one through Tailscale or a proxy.

[Getting started](docs/getting-started.md) goes through each step, with what to do when one fails. `molten doctor` looks
for what is wrong.

## How it works

- **A server** is one running Molten, at one address. It can have several **forges**, for a household, a team or a trip,
  and they see nothing of each other. People join a forge by a link, with no account to make, and each has a role:
  viewer, participant, editor or admin. Their browser stays signed in, and a passkey or a link from it signs in
  [another device](docs/signing-in.md).
- **An app** has three parts: the data people enter (its records), the actions that change it and who may take each one,
  and the web pages you see, which can include a widget on the home screen. Everybody in the forge sees the same records,
  as they change, except what an app keeps to some people, such as your chats and your machines.
- **The chat bar** at the foot of every screen is the agent. It acts with your permissions: it can do in the forge's apps
  what you can do. If you are an editor or an admin, it can also build and change apps.
- **A machine** is a computer that you attach to a forge with one command, so that you or the agent can run commands on it
  from Molten. Only you can use it until you share it. The agent asks before each command, unless you turn that off for
  that machine.

On a phone it is the same address in the browser. Another agent, such as the coding agent you already use, can
[connect over MCP](docs/how-it-works.md#the-agent), a standard way to give agents tools, with a key from Settings.

## Read more

| To | Read |
| --- | --- |
| Use it | [Getting started](docs/getting-started.md), [automations](docs/automations.md), [machines](docs/machines.md), [requests](docs/requests.md), [files](docs/files.md), [themes](docs/themes.md) |
| Run a server | [Running it for good](docs/running.md), [signing in](docs/signing-in.md), [public apps](docs/public-apps.md), [feedback](docs/feedback.md) |
| Build apps | [Building an app](docs/building-apps.md), [model runs](docs/model-runs.md), [typed questions to a model](docs/decide.md), [webhooks](docs/webhooks.md) |
| Know how it is made, or change it | [How it is put together](docs/how-it-works.md), [the shell](docs/shell.md), [the client](docs/client.md), [working on Molten](docs/developing.md) |

Molten is built on a [fork](https://github.com/JacobHayes/temper-blood/tree/molten) of
[temper-blood](https://github.com/nerdsane/temper-blood), which keeps every app's records and enforces its rules. The
apps' rules are written in [Blood](https://blood-lang.org), and their pages in plain HTML, CSS and JavaScript. The
interface borrows from [Pi Roam](https://pi.dev/roam), a shared space to craft software with agents. The idea of apps as
shared state machines that agents write comes from [UniKon](https://unikon.dev).

## License

Apache-2.0. See [LICENSE](LICENSE).

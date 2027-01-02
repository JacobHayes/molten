# Machines

Somebody in a forge attaches a machine of theirs and works on it from there: runs a command, reads a file, writes a file. It is
theirs alone until they share it with people or with the whole forge. Whatever an agent asks waits for a
person's yes to exactly that command, unless the machine is on full auto. This page says what it does and what it does not.

Three parts:

| Part | What it is |
| --- | --- |
| The Machines app | [`templates/machines`](../templates/machines). A template like any other: an admin installs it under Manage. Its automaton is the queue and the log, its page is where people attach machines, run things, share them and answer the agent, and its widget puts what waits for a yes on the home screen |
| The program | `quicksilver machine`, a part of the `quicksilver` binary, which Quicksilver hands out for the systems it has it for. The same program is one file for Node.js 22 or newer with no packages, built from [`machine/quicksilver-machine.mjs`](../machine/quicksilver-machine.mjs), served at `/apps/quicksilver/ui/quicksilver-machine.mjs`. Somebody starts it on the machine. It dials out and never listens |
| A key | The program is an agent of the kind `worker` with a key of whoever attached the machine, held to this one app and to the program's own moves. `quicksilver.key.make` in the bridge gives it, after the shell has asked the person: as a code that the program trades for the key once, so the command holds no key |

## Attaching one

The machine needs `curl` and somebody who pastes a command into a terminal there.

1. Anybody but a viewer opens Machines, types a name under "Attach a machine" and says yes when the shell asks. The page shows one line, with a Copy button:

   ```
   curl -fsSL <address>/apps/quicksilver/ui/install.sh | sh -s -- machine join <address> <code>
   ```

   It puts `quicksilver` into `~/.local/bin`, from the Quicksilver it joins if that has it for this kind of machine, and else
   from the release of the same version (the newest, if it runs from a checkout), and joins. If neither has a binary,
   the line keeps the program's file in `~/.config/quicksilver-machine` and starts it with the Node.js that is there, 22 or
   newer. That file does all of this page but drive agent programs. Wherever this page says `quicksilver machine`, it is `node ~/.config/quicksilver-machine/quicksilver-machine.mjs` then. `<code>` is sixteen characters, a dot and the machine's id. It
   works once, within ten minutes: the program trades it for the key at `<address>/auth/redeem`. So the command
   is short and holds no key. Beside the key the program is told which forge it is for. The command leaves the screen once its program has started. If the code has run out,
   the command is lost, or the key runs out later, whoever attached the machine presses "New command" on its
   row: that makes a new key, takes the old one back and keeps the machine, whom it is shared with and its log.
2. They run that on the machine. The key is kept in
   `~/.config/quicksilver-machine`, in a file only that user reads, so afterwards
   `quicksilver machine run` is enough, from any folder. The page shows that line
   on a machine that is away, with the place the program itself says it is at.
3. The machine shows up as "Wants in", with the machine's name, its system and the user the program runs as. Whoever
   attached it admits it. Nothing runs before that. The machine that the server itself runs on takes one yes more
   ([below](#the-machine-the-server-runs-on)).

## Who may use one

Whoever attached a machine is its keeper, and nobody else can use it or see that it is there. "Share" on its row
says who else may: people by name, or everybody in the forge. That can be changed or taken back at any time, from any device,
and nobody else can change it. Whoever it is shared with can do on it what the keeper can, and so can their agents, once
they say yes. A role adds nothing: an editor or an admin whom it is not shared with runs nothing there. Two things follow from
roles all the same. An admin sees every machine and whose it is, and can remove it. A viewer runs nothing anywhere, also on a machine of
the whole forge.

## Ask first, or full auto

Each machine has one switch on its row, which its keeper sets from any device they are signed in on:

- **Ask first**, which every machine starts with. What an agent asks waits for a yes from its person or the keeper.
- **Full auto.** What an agent asks runs at once. That goes for the agents of everybody who may use the machine, and for everything
  they can ask of it: there are no folders or commands left out. The log says whose agent it was, and "on full auto".

A request that was waiting already when the switch is set still waits for its answer. Sharing works the same in both.

## The machine the server runs on

A command there may be able to run the server's own `quicksilver` command, or read its data, and so make whoever asked for it an owner of
the server. So that machine takes a yes from an owner of the server before whoever attached it can admit it (`Host.allow`).
Where the keeper is an owner, admitting it says both. Else its row tells the keeper that it waits, and an owner who is in that forge sees the machine
there with "Allow", and can do nothing else with it. The yes is given once for a machine. One that was admitted before the server came to it waits for
that yes from the next time its program joins.

How it is found out: at each start the server writes marks of its machine into `/apps/quicksilver/ui/machine.json`, and the program compares them
with its own as it joins, and says what it found. A mark is a hash, with a salt that is new each time, of the id the system got
when it was installed (`/etc/machine-id`, or a Mac's hardware UUID) and on Linux of the kernel's id for this start as well, which
all containers on one machine share. So a server or a program in a container there is recognised too, which
asks for the yes also where the container keeps the two apart. What it does not find out:

- The program says it, so somebody who runs a changed program can leave it out. The question is there so that nobody opens the server to agents without
  knowing it. It does not stop somebody who means to, who has an account on that machine already.
- A machine that reaches the server's another way, with an SSH key for one, is not the server's machine.
- A virtual machine copied from the server's with its `/etc/machine-id` looks like it. That only asks for a yes that was not needed.

## Who may ask

It is checked in two places:

- **The Machines app** looks at the machine's record when something is asked (`exec`, `read`, `write`), and again when it is
  taken up (`take`), since it may have been unshared in between. That holds for what was allowed for good too.
- **The program** hears of the same list and looks at who asked and who said yes before it takes a job. An admin can change the
  forge's Machines app like any app of the forge, and this holds whatever the app lets through.

Both have the list, and who asked, from Quicksilver. So this keeps out other people of the forge, and not whoever runs the server, nor
an admin who rewrites the Machines app to say that somebody else asked. To attach a machine is to trust them with it.

To have a machine come back by itself after a restart, add `--service` to the `join` line, or run `quicksilver machine
service` later. That keeps `run` going as a service of that user: a systemd user unit on Linux
(`~/.config/systemd/user/quicksilver-machine.service`), a launchd agent on macOS
(`~/Library/LaunchAgents/software.quicksilver.machine.plist`, which writes to
`~/.config/quicksilver-machine/service.log`). On Linux a user's services run while that user is signed in unless
`loginctl enable-linger <user>` is set, and the program says so. `service off` takes it away again. Windows has neither,
and `run` is started there by whatever starts programs. A service whose machines were all removed waits for the next
`join`.

The service names the Node it was set up with. Version managers and Homebrew keep each Node in a folder of its
version, so once an upgrade has taken that one away, the service starts with the newest Node beside it, or else with
the `node` on the PATH it was set up with. Running `service` once more writes it anew.

**One program for each machine.** Whoever works for a machine keeps a lock file beside its key, so there are never two:

| What is started | While | What happens |
| --- | --- | --- |
| `join` ("New command") | the service is installed | The service goes on with the new key and this program. The `join` says so and ends: there is nothing to keep open |
| `join` | a `run` or `join` is at that machine | That one goes on with the new key, and the new `join` ends |
| `service` | a `run` or `join` is open somewhere | That one ends, and the service goes on with its machines |
| `run` | the service or another run is at the machine | It says who is, and ends |

A program that was killed leaves a lock that holds nothing. Where the service is installed and cannot run now (on a
Mac with nobody signed in at its screen), `join` does the work itself, and the service takes over when that ends.

On macOS the service runs while its user is signed in at the Mac's screen. Signing out ends it, and after a restart
it starts when that user signs in. `service` can be run over SSH; if nobody is signed in at the screen, the service
starts when that user next is. A Mac that should be there with nobody signed in needs a launch daemon instead: a
plist in `/Library/LaunchDaemons`, owned by root, with a `UserName`. This program does not write one. With FileVault
on, nothing starts after a restart until somebody has unlocked the disk.

Removing a machine ends its program and takes its key back, if whoever removes it is who attached it. Anybody's
key is also under Settings, with "Take back".

**When a key ends or is refused.** A key lasts thirty days, and `Host.key_ends` says when it ends. Ten days before,
the program asks Quicksilver for the next one (`POST /auth/renew`, with the key it has) and goes on with it, so a machine
that is on now and then never needs a new command. If none has come, the machine's row says from seven days before that
its key ends, the program says so once a day, and "New command" is on the row while the machine is still live. A program whose key is refused stops and says that it
needs "New command". It forgets nothing: what it was joined with stays kept, `list` says what it needs, `run` tries it
again, and the service does so every ten minutes and takes up a new command at once. Only a machine that was removed
from its forge is forgotten.

## What a command can reach

**Everything the program's user can.** A command runs in a shell as the user who started the program, with their
files, their keys and their network, and a file is read or written as that user. `folder` on a job is where a command
starts and what a path is read from: the user's home where none is said. It limits nothing.

So start the program as a user, or in a container or a virtual machine, that has only what you would hand to
whom you share it with, and to your agents once you say yes.

What the program says of itself (name, system, user) is its own word. Quicksilver does not check it.

## Agent programs as models

A machine says which agent programs it has (`Host.programs`: Claude Code, Codex and the others that
[`runner/harness/programs.mjs`](../runner/harness/programs.mjs) knows by name, found on its PATH). Whoever may use the machine can connect one
under Settings, "Agent program on a machine". That connection names the machine and the program and holds no key.

**A program signs in by itself, on its machine**, with its own command or with a key that is set there. Quicksilver keeps no key for one, passes
none on and has no field for its environment. A program is started with the environment of the machine's own program (`quicksilver machine`), so
what it needs there is set for that.

Each time it is to answer, the runner opens a `Session` on the machine and talks with its program over that record's live channel.
The machine starts the agent program with the sign-in that it has there and its own tools switched off as far as Quicksilver
knows how ([`runner/harness/README.md`](../runner/harness/README.md)). What the agent program asks of Quicksilver's tools goes back over the
channel and is asked by the runner, so the machine gets neither the run's rights nor its address. Nothing of a session but its record is kept.

A session is opened only where the connection's owner may use the machine, and the program on the machine looks at that once more. The
owner may lend the connection to the forge like any other. A machine that is away, or that goes silent for a minute, ends the run with those words,
and the chat offers the person's other models. Quicksilver never goes to another by itself.

## What is seen while it runs

The record of a job has its output every two seconds at most, and less often later. A page that has the job open sees it as it is written:
it says so on the job's live channel, and the program sends it there for as long as somebody looks. That is a `STREAM` frame of the
gateway's socket: it goes to whoever has the same record open, in order, and is kept nowhere.
[`system/channel.mjs`](../system/channel.mjs) is both ends of it.

## Records and moves

The app's own automaton is the queue. Nothing here needed a new part of the kernel.

| Record | What it is | Moves |
| --- | --- | --- |
| `Host` | One attached machine: `Offered`, `Joined`, `Live`, `Away` or `Gone` | `attach` (anybody but a viewer); `admit`, `share`, `set_auto`, `renew` (the keeper, in person; the last with a new key); `allow` (an owner of the server, in person, for the machine it runs on); `retire` (the keeper or an admin); `join`, `beat`, `leave` (the program); `doubt` (the page of somebody who may use it, that sees it leave a job lying, or say nothing of one that runs); `orphan` (such a page, for a job still called running on a machine that stays away); `lapse` (a timer, a little over four minutes after the last word) |
| `Job` | One thing asked: `Exec`, `Read` or `Write` | `exec`, `read`, `write` (whoever may use the machine, or their agent); `stop`, `again` (whoever asked or the keeper in person, or the agent that asked); `approve`, `deny`, `revoke` (whoever's agent asked or the keeper, in person); `take`, `tail`, `finish`, `fault`, `vouch`, `rekey` (the program); `waved`, `orphaned`, `keep` (messages from another job, from its machine, and from a job that is run again); `stall` (a timer) |
| `Session` | One conversation of the runner with an agent program | `open`, `close` (the runner); `lapse` (a timer) |

A job that a person asks is `Queued` at once. One that an agent asks is `Waiting` until a person approves or
denies it, unless its machine is on full auto (`Host.auto`): the automaton tells the two apart (`ctx.is_agent()`), and `approve` takes a person (`ctx.is_person()`),
so an agent cannot answer its own request, and neither can the program. A job that no machine takes up within half a minute, or whose machine goes quiet for a minute and a half,
fails and says so.

**Whose moves the program's are.** They take an agent of the kind `worker`, and of those only the one whose key the
machine joined with: `Host.program_key` is the name the node gives that key's agent, and a job has it from its machine. No other machine's program, of whomever, can take a job, write its output or end
it. "New command" empties it, and the next `join` sets it. The program then takes the jobs that are still open over
(`Job.rekey`).

**Who an owner of the server is here.** The steward gives each app of a forge the list of the server's owners
(`Install.owners`) beside the forge's people, under the role `server_owner`. The Machines app is the one that has such a role,
and lets it read and `allow` a `Host` whose `on_server` is true.

**What other apps cannot do.** An app may import any other of its forge and send to its moves. What a timer or a message
moves here (`lapse`, `stall`, `waved`, `orphaned`, `keep`) is let to this app alone, with `permit itself`. No app
and no key of another forge reaches this one's Machines at all: the node keeps forges apart.

**Who reads what.** A machine is seen by whoever may use it, and by admins. A job, with its command and what that
wrote, is read by whoever asked for it and by the machine's keeper, and by no admin besides. The runner reads jobs as well, to tell an agent that one
has ended.

`exec`, `read` and `write` take an optional `reason`: one sentence on what the request is for, kept on the job and
shown beside the command to whoever answers. A no can carry the person's words ("No, because…"): `deny`'s `why`
comes back in the job's `note`, which is where an agent reads it. `agent` is the name of the agent that asked, as
the node says it (`ctx.agent_name()`) and never as the agent does: an outside agent's is a short form of what its
person called it when they made its key with that key's id behind it (`claude-code@<key id>`, of which people are
shown the name), and the forge's own is `<app>-agent` for the app it was asked in. The request,
the log and the widget show it: "Ada's agent Claude Code asks to run…", "Ada's agent in Chores". It is empty for
what a person asked. `started` is when a machine took the job up,
and the log says from it how long a command took. A command may be several lines, run as one script.

**A yes that stands.** "Always allow" on a request is `approve { always: true }`. The job is then `standing`, and
exactly the same thing, asked anew with the same folder by the same agent of the same person, runs without waiting. The
agent needs to know nothing of it: it asks with `exec`, `read` or `write` as ever. The machine's program sees the
new request beside the job whose yes stands and names it to that job (`vouch`); that job tells the new one what it
was allowed, and the new one runs only if it is the same in every part (`waved`: machine, folder, kind, command or
path, text, requester and agent), so a program cannot let anything else through. The new job says which yes it ran under
(`under`). That agent's `again` on the standing job runs it once more as well. What the job came to before is kept as a job of its
own, which is only read: `past_of` names the one it was a run of. "The same agent" is the same name as
the node says it: one key's agent, or the forge's own agent in one app. Another agent of that person asks for its own
yes, and so does the same program with a new key. A person takes the yes back with "Stop
allowing" (`revoke`) on the job that was allowed. It is one yes for one exact command, not a pattern, and it lasts
until it is taken back.

A request that names a machine that does not exist, was removed, is not admitted yet or is not shared with the agent's person
is refused when it is made. A request that was there before that has no yes to give: it can only be dismissed, and
the agent is told why in `note`.

**When a machine goes away.** A program that is stopped says so, and its machine is `Away` at once. What ran on
it fails at once, each with its reason: "The machine's program was stopped while this ran." A program that is
started again fails the jobs it finds still `Running` from before ("…was restarted while this ran."). A machine
that is removed fails them with "The machine was removed while this ran.", and its program ends and forgets it,
so `run` does not come back to it.

A machine that was out of touch for so long that a job was called failed ends that command as soon as it hears of
it, since nobody can see or stop it any more, and `again` on that job then runs it anew.

A program that dies without a word (no power, no network, `kill -9`) cannot say anything. Three things find it
out:

- What it was running fails after a minute and a half without a word from it (`stall`), if nobody is looking.
  Somebody's page is quicker. A job that runs says so every half minute at least, so a page that has seen nothing
  of one for forty seconds, and nothing else from its machine either, asks with `doubt`. A machine that is still
  `Away` four seconds later is at nothing any more, and the page says so for each job still called running on it
  (`Host.orphan`, which the job checks came from its own machine): the job fails with "The machine went quiet while this ran."
- The first thing asked of it lies `Queued`. A page that sees a job lie for ten seconds shows the machine as "Not
  answering", and the page of somebody who may use it says so on the record with `doubt`: the machine is `Away` for
  every screen and the home widget. A program that is there after all sees that, says it is there, and is `Live` again
  in the same second, and takes the job up. One that is not has its running jobs failed four seconds later, as above.
- If nothing is asked of it, the timer `patience` runs out a little over four minutes after its last word, and
  `lapse` makes it `Away`. The page does not wait for that: after two and a half minutes of silence it shows "Not
  answering", offers nothing to run on it, and gives no yes for what an agent asks of it.

Timers are the node's and survive its restarts. This was checked with the program killed (`kill -9`) and the node
killed and started again in between: the job failed 91 seconds after the kill and the machine was away 251
seconds after its last word. `templates/machines/e2e.mjs` checks the same on a machine with a shorter time:
`attach` takes an optional `patience` in seconds, from 20 to 3600 and 250 if not given. The program says it is there about twice in that
time, and a job may be quiet for about a third of it. The page attaches every machine with 250.

What comes back is bounded, because every change is an event the node keeps: the last 8,000 bytes of what a
command wrote (stdout and stderr together) or the first 8,000 of a file, with `cut` saying there was more, and the
exit status. A file is written whole, up to 8,000 characters. While a command runs its output is sent every two
seconds at most, after a few minutes every ten and after half an hour every thirty, for as long as it runs. A command is started with `NO_COLOR=1` and `TERM=dumb`, and what a terminal would act on
(colours, cursor moves) is left out of what is kept. A command is ended after ten minutes (`--timeout <seconds>` when joining says otherwise).

## For an agent

An agent uses these like any app's moves, with `use_app` over the MCP connector:

| Tool call | What it does |
| --- | --- |
| `use_app { app, thing: "Job", move: "exec", id, input: { machine, command, folder, reason } }` | Ask for a shell command |
| `use_app { app, thing: "Job", move: "read", id, input: { machine, path, folder, reason } }` | Ask for a text file |
| `use_app { app, thing: "Job", move: "write", id, input: { machine, path, text, folder, reason } }` | Ask to write a text file, whole |
| `use_app { app, thing: "Job", move: "stop", id }` | Take back what this agent asked for, or end it while it runs |
| `use_app { app, thing: "Job", move: "again", id }` | Run once more what a person allowed it for good |

What a person allowed for good ("Always allow") does not wait when it is asked again with the same `exec`,
`read` or `write`: nothing else is needed.

`reason` may be left out, and should not be: it is one sentence on what the request is for, and the person reads it
beside the Approve button. A job that was `Denied` has the person's own words in `note`, if they gave any.

`machine` is the id of a `Host` record that is `Live`. An agent sees the ones that its person may use. `folder` may be left
out. The answer is the job, `Waiting`, and the agent reads
it again for `status`, `exit` and `output` once a person has answered. The forge's own agent reaches the app when
it acts forge-wide. An agent from outside reaches it with a key for the whole forge, whenever that was made, or with
one that names this app.

**The forge's own agent has a tool for it.** `run_on_machine { command, machine, folder, reason }` is the runner's own
([`runner/commands.mjs`](../runner/commands.mjs)), for an agent that reaches the Machines app. It makes the same `Job.exec` as the run's user's agent, with the
machine by its name, or left out where only one is live, and answers with what the command wrote if that ended within 45 seconds. Where the command waits for a yes
or runs for longer, it says so and the agent ends its turn. If a person stops the agent, the command it is waiting for is stopped too.

It is told to use that for small things done on the spot and to hand larger work whole to an agent program on the machine
(`claude -p "…"`, `codex exec "…"`), which has the files, the tools and the sign-in there. An agent from outside does not have the tool, and
uses `Job.exec`.

**The forge's own agent goes on by itself.** Once a job that it asked for has ended (or was turned down), it is told
so in the same chat and goes on from there, as whoever asked and with the reach it had:
[`runner/jobs.mjs`](../runner/jobs.mjs). The runner writes the model run's id on the job (`turn`), follows the jobs of each
Machines app, and starts a run with `Run.start_for` under the id `job-<hash>`, once for each time a job ends. The message
says what the job came to and never what it wrote, since a chat may be shared with people who may not read the
job. It is not told of what it saw end in its own turn, nor where a person stopped that turn, where the chat
was closed, or where that person left the forge. After ten such turns in a row it waits for a person to say something.
An agent from outside is told nothing: it reads the job.

## Limits of this version

- **A machine that is off for the last ten days of its key** comes back with none, and whoever attached it presses "New
  command".
- **A code is the gateway's to remember**, in memory: one that was not used before Quicksilver was started again is
  gone, and "New command" makes another.
- **An agent's name is what its person called it.** "Ada's agent Claude Code" says which of Ada's keys asked, not
  which program holds that key. Two keys of one name read the same on the page, and
  differ in the record by the key's id.
- **The program works as whoever attached it.** If that person leaves the forge or becomes a viewer, the
  node refuses the program, and the machine shows as away.
- No terminal you type into, and no files larger than what fits a record.
- **A connection that was tried while its machine was away** says "Does not work" until somebody presses "Try again" on it.
- **A forge that has Machines from 0.5.1 or before keeps that one**: an installed app is a copy, and this version has fields that the
  machines there have no value for, which the kernel refuses. It is a new forge that gets it.
- A machine says it is there every two minutes, and each time is an event that the node keeps for ever.

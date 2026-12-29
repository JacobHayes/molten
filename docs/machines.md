# Machines

A forge can attach a computer and work on it: run a command, read a file, write a file, in folders that the
computer's owner names. People with the editor or admin role do that directly. Whatever an agent asks waits for a
person's yes to exactly that command. This is the first cut, and this page says what it does and what it does not.

Three parts:

| Part | What it is |
| --- | --- |
| The Machines app | [`apps/machines`](../apps/machines). A template like any other: an admin installs it from the catalog. Its automaton is the queue and the log, its page is where people attach machines, run things and answer the agent, and its widget puts what waits for a yes on the home screen |
| The program | `molten machine`, a part of the `molten` binary, which Molten hands out for the systems it has it for. The same program is one file for Node.js 20 or newer with no packages, [`machine/molten-machine.mjs`](../machine/molten-machine.mjs), served at `/apps/molten/ui/molten-machine.mjs`. Somebody starts it on the computer. It dials out and never listens |
| A key | The program is an agent of the kind `worker` with a key of whoever attached the machine, held to this one app and to the program's own moves. `molten.key.make` in the bridge gives it, after the shell has asked the person: as a code that the program trades for the key once, so the command holds no key |

## Attaching one

The computer needs `curl` and somebody who pastes a command into a terminal there. The lines below need Node.js 20 or
newer as well (`node --version`). The `molten` binary does the same without, with the address and the code from them:

```
curl -fsSL <address>/apps/molten/ui/install.sh | sh -s -- machine join <address> <code> --folder <path>
```

That puts `molten` into `~/.local/bin`, from the Molten it joins if that has it for this kind of computer, and else
from the release of the same version (the newest, if it runs from a checkout), and joins. Wherever this page says
`node ~/.config/molten-machine/molten-machine.mjs`, it is `molten machine` there. If neither has a binary, the line
falls back to the file for Node.

1. An admin opens Machines, types a name under "Attach a machine", and a folder on that computer if they like
   (`~/projects/site`: the program expands `~`; left empty, the folder the command is pasted in is offered), and
   says yes when the shell asks. The page shows two lines, with a Copy button:

   ```
   mkdir -p ~/.config/molten-machine && curl -fsSL <address>/apps/molten/ui/molten-machine.mjs -o ~/.config/molten-machine/molten-machine.mjs
   node ~/.config/molten-machine/molten-machine.mjs join <address> <code> --folder <path>
   ```

   The first fetches the program from Molten and keeps it beside what it remembers, not in whatever folder the
   command is pasted in. The second starts it. `<code>` is sixteen characters, a dot and the machine's id. It
   works once, within ten minutes: the program trades it for the key at `<address>/auth/redeem`. So the command
   is short and holds no key. (A Molten whose shell gives no codes yet puts the key itself there, as `mm1.…`,
   and the page says so.) The command leaves the screen once its program has started. If the code has run out,
   the command is lost, or the key runs out later, whoever attached the machine presses "New command" on its
   row: that makes a new key, takes the old one back and keeps the machine, its workspaces and its log.
2. They run that on the computer, with one `--folder` for each folder to offer. The key is kept in
   `~/.config/molten-machine`, in a file only that user reads, so afterwards
   `node ~/.config/molten-machine/molten-machine.mjs run` is enough, from any folder. The page shows that line
   on a machine that is away, with the place the program itself says it is at.
3. The machine shows up as "Wants in", with the computer's name, its system and the user the program runs as, and
   its folders as workspaces. An admin admits it. Nothing runs before that.

To have a machine come back by itself after its computer restarts, add `--service` to the `join` line, or run
`node ~/.config/molten-machine/molten-machine.mjs service` later. That keeps `run` going as a service of that
user: a systemd user unit on Linux (`~/.config/systemd/user/molten-machine.service`), a launchd agent on macOS
(`~/Library/LaunchAgents/dev.molten.molten-machine.plist`, which writes to `~/.config/molten-machine/service.log`).
On Linux a user's services run while that user is signed in unless `loginctl enable-linger <user>` is set, and
the program says so. `service off` takes it away again. Windows has neither, and `run` is started there by
whatever starts programs. A service whose machines were all removed waits for the next `join`.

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
Programs from before version 0.4 keep no lock: end one that was started by hand before starting a new one.

On macOS the service runs while its user is signed in at the Mac's screen. Signing out ends it, and after a restart
it starts when that user signs in. `service` can be run over SSH; if nobody is signed in at the screen, the service
starts when that user next is. A Mac that should be there with nobody signed in needs a launch daemon instead: a
plist in `/Library/LaunchDaemons`, owned by root, with a `UserName`. This program does not write one. With FileVault
on, nothing starts after a restart until somebody has unlocked the disk.

Removing a machine ends its program and takes its key back, if whoever removes it is who attached it. Anybody's
key is also under Settings, with "Take back".

**When a key ends or is refused.** A key lasts thirty days, and `Host.key_ends` says when it ends. Ten days before,
the program asks Molten for the next one (`POST /auth/renew`) and goes on with it. A Molten that has no such page
gives none: then the machine's row says from seven days before that its key ends, the program says so once a day, and
"New command" is on the row while the machine is still live. A program whose key is refused stops and says that it
needs "New command". It forgets nothing: what it was joined with stays kept, `list` says what it needs, `run` tries it
again, and the service does so every ten minutes and takes up a new command at once. Only a machine that was removed
from its forge is forgotten.

## What a command can reach

**Everything the program's user can.** A command runs in a shell as the user who started the program, with their
files, their keys and their network. A workspace's folder is where a command starts, not a fence. Reading and
writing a file by path is held to the workspace's folder (links that lead out of it are refused), but a command
that is run can read and write anywhere that user can.

So start the program as a user, or in a container or a virtual machine, that has only what you would hand to
everybody who can run commands in the forge: its editors and admins, and its agent once one of them says yes.
There is no sandbox in this version.

What the program says of itself (name, system, user) is its own word. Molten does not check it.

## Records and moves

The app's own automaton is the queue. Nothing here needed a new part of the kernel.

| Record | What it is | Moves |
| --- | --- | --- |
| `Host` | One attached computer: `Offered`, `Joined`, `Live`, `Away` or `Gone` | `attach`, `admit`, `retire` (an admin, in person); `renew` (whoever attached it, with a new key); `join`, `beat`, `leave` (the program); `doubt` (an editor's or admin's page that sees it leave a job lying, or say nothing of one that runs); `orphan` (such a page, for a job still called running on a machine that stays away); `lapse` (a timer, a little over four minutes after the last word) |
| `Workspace` | A folder on a machine that jobs start in | `offer`, `again`, `close` (the program, from the folders it was started with; both of the first name the `Host` and read its key); `pass` (a message from its machine, on the way to a job) |
| `Job` | One thing asked: `Exec`, `Read` or `Write` | `exec`, `read`, `write` (an editor or admin, or their agent); `stop`, `again` (an editor or admin in person, or the agent that asked); `approve`, `deny`, `revoke` (an editor or admin, in person); `take`, `tail`, `finish`, `fault`, `vouch`, `rekey` (the program); `waved`, `orphaned`, `keep` (messages from another job, from its workspace, and from a job that is run again); `stall` (a timer) |

A job that a person asks is `Queued` at once. One that an agent asks is `Waiting` until a person approves or
denies it: the automaton tells the two apart (`ctx.is_agent()`), and `approve` takes a person (`ctx.is_person()`),
so an agent cannot answer its own ask, and neither can the program. A job that no machine takes up within half a minute, or whose machine goes quiet for a minute and a half,
fails and says so.

**Whose moves the program's are.** They take an agent of the kind `worker`, and of those only the one whose key the
machine joined with: `Host.program_key` is the name the node gives that key's agent, a workspace has it from its
machine and a job from its workspace. No other machine's program, of whomever, can take a job, write its output or end
it. "New command" empties it, and the next `join` sets it. The program then offers its folders again and takes the jobs
that are still open over (`Job.rekey`).

**What other apps cannot do.** An app may import any other of the install, also one in another forge, and send to its
moves. So the moves that come by message here (`pass`, `waved`, `orphaned`, `keep`) take none from outside:
`ctx.sender_automaton()` names the sending app, and is empty for one's own.

**Who reads what.** Everybody in the forge sees the machines and their folders. A job, with its command and what that
wrote, is read by editors and admins, by whoever asked for it, and by whoever attached the machine. Jobs from before
this have no `keeper`, so for them it is the first two. The runner reads jobs as well, to tell an agent that one
has ended.

`exec`, `read` and `write` take an optional `reason`: one sentence on what the ask is for, kept on the job and
shown beside the command to whoever answers. A no can carry the person's words ("No, because…"): `deny`'s `why`
comes back in the job's `note`, which is where an agent reads it. `agent` is the name of the agent that asked, as
the node says it (`ctx.agent_name()`) and never as the agent does: an outside agent's is a short form of what its
person called it when they made its key with that key's id behind it (`claude-code@<key id>`, of which people are
shown the name), and the forge's own is `<app>-agent` for the app it was asked in. The ask,
the log and the widget show it: "Ada's agent Claude Code asks to run…", "Ada's agent in Chores". It is empty for
what a person asked, and for jobs from before it was kept. `started` is when a machine took the job up,
and the log says from it how long a command took. A command may be several lines, run as one script.

**A yes that stands.** "Always allow" on an ask is `approve { always: true }`. The job is then `standing`, and
exactly the same thing, asked anew in the same workspace by the same agent of the same person, runs without waiting. The
agent needs to know nothing of it: it asks with `exec`, `read` or `write` as ever. The machine's program sees the
new ask beside the job whose yes stands and names it to that job (`vouch`); that job tells the new one what it
was allowed, and the new one runs only if it is the same in every part (`waved`: workspace, kind, command or
path, text, asker and agent), so a program cannot let anything else through. The new job says which yes it ran under
(`under`). That agent's `again` on the standing job runs it once more as well. What the job came to before is kept as a job of its
own, which is only read: `past_of` names the one it was a run of. "The same agent" is the same name as
the node says it: one key's agent, or the forge's own agent in one app. Another agent of that person asks for its own
yes, and so does the same program with a new key. A job that was allowed for good before `agent` was kept has none,
and lets nothing through any more: the page says so on it, and the next ask can be allowed anew. A person takes the yes back with "Stop
allowing" (`revoke`) on the job that was allowed. It is one yes for one exact command, not a pattern, and it lasts
until it is taken back. A machine attached before this (its key is not for `Job.vouch`, or its program is older)
keeps asking each time until "New command" gives it a new key and program.

An ask that names a workspace that does not exist, or one that is closed, is refused when it is made. Removing a
machine closes its workspaces. An ask that was there before that has no yes to give: it can only be dismissed, and
the agent is told why in `note`.

**When a machine goes away.** A program that is stopped says so, and its machine is `Away` at once. What ran on
it fails at once, each with its reason: "The machine's program was stopped while this ran." A program that is
started again fails the jobs it finds still `Running` from before ("…was restarted while this ran."). A machine
that is removed fails them with "The machine was removed while this ran.", and its program ends and forgets it,
so `run` does not come back to it.

A program that dies without a word (no power, no network, `kill -9`) cannot say anything. Three things find it
out:

- What it was running fails after a minute and a half without a word from it (`stall`), if nobody is looking.
  Somebody's page is quicker. A job that runs says so every half minute at least, so a page that has seen nothing
  of one for forty seconds, and nothing else from its machine either, asks with `doubt`. A machine that is still
  `Away` four seconds later is at nothing any more, and the page says so for each job still called running on it
  (`Host.orphan`, which goes by way of the workspace to the job, each checking that the word came from where the
  job is): the job fails with "The machine went quiet while this ran."
- The first thing asked of it lies `Queued`. A page that sees a job lie for ten seconds shows the machine as "Not
  answering", and an editor's or admin's page says so on the record with `doubt`: the machine is `Away` for every
  screen and the home widget. A program that is there after all sees that, says it is there, and is `Live` again
  in the same second, and takes the job up. One that is not has its running jobs failed four seconds later, as
  above.
- If nothing is asked of it, the timer `patience` runs out a little over four minutes after its last word, and
  `lapse` makes it `Away`. The page does not wait for that: after two and a half minutes of silence it shows "Not
  answering", offers nothing to run on it, and gives no yes for what an agent asks of it.

Timers are the node's and survive its restarts. This was checked with the program killed (`kill -9`) and the node
killed and started again in between: the job failed 91 seconds after the kill and the machine was away 251
seconds after its last word. `apps/machines/e2e.mjs` checks the same on a machine with a shorter time:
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
| `use_app { app, thing: "Job", move: "exec", id, input: { workspace, command, reason } }` | Ask for a shell command in a workspace |
| `use_app { app, thing: "Job", move: "read", id, input: { workspace, path, reason } }` | Ask for a text file |
| `use_app { app, thing: "Job", move: "write", id, input: { workspace, path, text, reason } }` | Ask to write a text file, whole |
| `use_app { app, thing: "Job", move: "stop", id }` | Take back what this agent asked for, or end it while it runs |
| `use_app { app, thing: "Job", move: "again", id }` | Run once more what a person allowed it for good |

What a person allowed for good ("Always allow") does not wait when it is asked again with the same `exec`,
`read` or `write`: nothing else is needed.

`reason` may be left out, and should not be: it is one sentence on what the ask is for, and the person reads it
beside the Approve button. A job that was `Denied` has the person's own words in `note`, if they gave any.

The workspaces and their ids are the `Workspace` records: take `workspace` from one that is `Open`, on a `Host`
that is `Live`. The answer is the job, `Waiting`, and the agent reads
it again for `status`, `exit` and `output` once a person has answered. The forge's own agent reaches the app when
it acts forge-wide. An agent from outside reaches it with a key for the whole forge, whenever that was made, or with
one that names this app.

**The forge's own agent goes on by itself.** Once a job that it asked for has ended (or was turned down), it is told
so in the same conversation and goes on from there, as whoever asked and with the reach it had:
[`runner/jobs.mjs`](../runner/jobs.mjs). The runner writes the model run's id on the job (`turn`), follows the jobs of each
Machines app, and asks a run with `Run.ask_for` under the id `job-<hash>`, once for each time a job ends. The message
says what the job came to and never what it wrote, since a conversation may be shared with people who may not read the
job. It is not told of what it saw end in its own turn, nor where a person stopped that turn, where the conversation
was closed, or where that person left the forge. After ten such turns in a row it waits for a person to say something.
An agent from outside is told nothing: it reads the job.

## Limits of this version

- **A key lasts 30 days**, as every agent key does, and the gateway has no `/auth/renew` yet. Until it does, whoever
  attached a machine presses "New command" once a month.
- **A code is the gateway's to remember**, in memory: one that was not used before Molten was started again is
  gone, and "New command" makes another.
- **An agent's name is what its person called it.** "Ada's agent Claude Code" says which of Ada's keys asked, not
  which program holds that key. Two keys of one name read the same on the page, and
  differ in the record by the key's id.
- **The program works as whoever attached it.** If that person stops being an editor or admin of the forge, the
  node refuses the program, and the machine shows as away.
- **A program from before 0.5 cannot open a folder again** that it had closed. A new command brings the new program.
- No terminal you type into, no files larger than what fits a record, no sandbox, and model runs are
  not tied to a workspace: the agent names one with each ask.
- A machine says it is there every two minutes, and each time is an event that the node keeps for ever.

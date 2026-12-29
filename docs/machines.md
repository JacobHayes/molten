# Machines

A forge can attach a computer and work on it: run a command, read a file, write a file, in folders that the
computer's owner names. People with the editor or admin role do that directly. Whatever an agent asks waits for a
person's yes to exactly that command. This is the first cut, and this page says what it does and what it does not.

Three parts:

| Part | What it is |
| --- | --- |
| The Machines app | [`apps/machines`](../apps/machines). A template like any other: an admin installs it from the catalog. Its automaton is the queue and the log, its page is where people attach machines, run things and answer the agent, and its widget puts what waits for a yes on the home screen |
| The program | [`machine/molten-machine.mjs`](../machine/molten-machine.mjs). One file for Node 20 or newer with no packages, which Molten serves at `/apps/molten/ui/molten-machine.mjs`. Somebody starts it on the computer. It dials out and never listens |
| A key | The program is an agent of the kind `worker` with a key of whoever attached the machine, held to this one app and to the program's own moves. `molten.key.make` in the bridge gives it, after the shell has asked the person: as a code that the program trades for the key once, so the command holds no key |

## Attaching one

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
| `Workspace` | A folder on a machine that jobs start in | `offer`, `again`, `close` (the program, from the folders it was started with); `pass` (a message from its machine, on the way to a job) |
| `Job` | One thing asked: `Exec`, `Read` or `Write` | `exec`, `read`, `write`, `stop`, `again` (an editor or admin, or their agent); `approve`, `deny`, `revoke` (an editor or admin, in person); `take`, `tail`, `finish`, `fault`, `vouch` (the program); `waved`, `orphaned` (messages from another job and from its workspace); `stall` (a timer) |

A job that a person asks is `Queued` at once. One that an agent asks is `Waiting` until a person approves or
denies it: the automaton tells the two apart (`ctx.is_agent()`), and `approve` takes a person (`ctx.is_person()`),
so an agent cannot answer its own ask, and neither can the program. The program's moves take an agent of the kind
`worker`. A job that no machine takes up within half a minute, or whose machine goes quiet for a minute and a half,
fails and says so.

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
(`under`). That agent's `again` on the standing job runs it once more as well. "The same agent" is the same name as
the node says it: one key's agent, or the forge's own agent in one app. Another agent of that person asks for its own
yes, and so does the same program with a new key. A job that was allowed for good before `agent` was kept has none,
and lets nothing through any more: the page says so on it, and the next ask can be allowed anew. A person takes the yes back with "Stop
allowing" (`revoke`) on the job that was allowed. It is one yes for one exact command, not a pattern, and it lasts
until it is taken back. A machine attached before this (its key is not for `Job.vouch`, or its program is older)
keeps asking each time until "New command" gives it a new key and program.

An ask that names a workspace that does not exist, or one that is closed or whose machine was removed, has no
yes to give: it can only be dismissed, and the agent is told why in `note`.

**When a machine goes away.** A program that is stopped says so, and its machine is `Away` at once. What ran on
it fails at once, each with its reason: "The machine's program was stopped while this ran." A program that is
started again fails the jobs it finds still `Running` from before ("…was restarted while this ran."). A machine
that is removed fails them with "The machine was removed while this ran.", and its program ends and forgets it,
so `run` does not come back to it. So does a program whose key Molten no longer takes.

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
`attach` takes an optional `patience` in seconds, which is 250 if not given and may be 20 (a timer takes a number
that is written in the source, so those two are what there is). The program says it is there about twice in that
time, and a job may be quiet for about a third of it. The page attaches every machine with 250.

What comes back is bounded, because every change is an event the node keeps: the last 8,000 bytes of what a
command wrote (stdout and stderr together) or the first 8,000 of a file, with `cut` saying there was more, and the
exit status. A file is written whole, up to 8,000 characters. While a command runs its output is sent every two
seconds at most. A command is started with `NO_COLOR=1` and `TERM=dumb`, and what a terminal would act on
(colours, cursor moves) is left out of what is kept. A command is ended after ten minutes (`--timeout <seconds>` when joining says otherwise).

## For an agent

An agent uses these like any app's moves, with `use_app` over the MCP connector:

| Tool call | What it does |
| --- | --- |
| `use_app { app, thing: "Job", move: "exec", id, input: { workspace, command, reason } }` | Ask for a shell command in a workspace |
| `use_app { app, thing: "Job", move: "read", id, input: { workspace, path, reason } }` | Ask for a text file |
| `use_app { app, thing: "Job", move: "write", id, input: { workspace, path, text, reason } }` | Ask to write a text file, whole |
| `use_app { app, thing: "Job", move: "stop", id }` | Take an ask back, or end what runs |

What a person allowed for good ("Always allow") does not wait when it is asked again with the same `exec`,
`read` or `write`: nothing else is needed.

`reason` may be left out, and should not be: it is one sentence on what the ask is for, and the person reads it
beside the Approve button. A job that was `Denied` has the person's own words in `note`, if they gave any.

The workspaces and their ids are the `Workspace` records: take `workspace` from one that is `Open`, on a `Host`
that is `Live`. The answer is the job, `Waiting`, and the agent reads
it again for `status`, `exit` and `output` once a person has answered. The forge's own agent reaches the app when
it acts forge-wide; an agent from outside needs a key that was made after Machines was installed.

## Limits of this version

- **A key lasts 30 days**, as every agent key does. Then the program stops, says so and forgets the machine, and
  whoever attached it gets a new command for it ("New command"). Nothing renews a key by itself.
- **A code is the gateway's to remember**, in memory: one that was not used before Molten was started again is
  gone, and "New command" makes another.
- **An agent's name is what its person called it.** "Ada's agent Claude Code" says which of Ada's keys asked, not
  which program holds that key. Two keys of one name read the same on the page, and
  differ in the record by the key's id.
- **The program works as whoever attached it.** If that person stops being an editor or admin of the forge, the
  node refuses the program, and the machine shows as away.
- **Any editor's or admin's `worker` key can take up jobs**, not only the key of the machine a job is for: a move
  on a job cannot read the machine's record. The program itself only takes jobs of its own workspaces.
- No terminal you type into, no files larger than what fits a record, no sandbox, no app-to-app use, and model
  runs are not tied to a workspace: the agent names one with each ask.
- A machine says it is there every two minutes, and each time is an event that the node keeps for ever.

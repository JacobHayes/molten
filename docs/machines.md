# Machines

A forge can attach a computer and work on it: run a command, read a file, write a file, in folders that the
computer's owner names. People with the editor or admin role do that directly. Whatever an agent asks waits for a
person's yes to exactly that command. This is the first cut, and this page says what it does and what it does not.

Three parts:

| Part | What it is |
| --- | --- |
| The Machines app | [`apps/machines`](../apps/machines). A template like any other: an admin installs it from the catalog. Its automaton is the queue and the log, its page is where people attach machines, run things and answer the agent, and its widget puts what waits for a yes on the home screen |
| The program | [`machine/molten-machine.mjs`](../machine/molten-machine.mjs). One file for Node 20 or newer with no packages, which Molten serves at `/apps/molten/ui/molten-machine.mjs`. Somebody starts it on the computer. It dials out and never listens |
| A key | The program is an agent of the kind `worker` with a key of whoever attached the machine, held to this one app and to the program's own moves. `molten.key.make` in the bridge gives it, after the shell has asked the person |

## Attaching one

1. An admin opens Machines, types a name under "Attach a machine" and says yes when the shell asks. The page
   shows two lines, with a Copy button: one fetches the program from Molten, the other starts it. If they are
   lost before the program has started, or the key runs out later, whoever attached the machine presses "New
   command" on its row: that makes a new key, takes the old one back and keeps the machine, its workspaces and
   its log.
2. They run that on the computer: `node molten-machine.mjs join <address> <code> --folder <path>`, with one
   `--folder` for each folder to offer, or none for the folder they are in. The code is kept in
   `~/.config/molten-machine`, in a file only that user reads, so `node molten-machine.mjs run` is enough afterwards.
3. The machine shows up as "Wants in", with the computer's name, its system and the user the program runs as, and
   its folders as workspaces. An admin admits it. Nothing runs before that.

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
| `Host` | One attached computer: `Offered`, `Joined`, `Live`, `Away` or `Gone` | `attach`, `admit`, `retire` (an admin, in person); `renew` (whoever attached it, with a new key); `join`, `beat`, `leave` (the program); `lapse` (a timer, a little over four minutes after the last word) |
| `Workspace` | A folder on a machine that jobs start in | `offer`, `again`, `close` (the program, from the folders it was started with) |
| `Job` | One thing asked: `Exec`, `Read` or `Write` | `exec`, `read`, `write`, `stop` (an editor or admin, or their agent); `approve`, `deny` (an editor or admin, in person); `take`, `tail`, `finish`, `fault` (the program); `stall` (a timer) |

A job that a person asks is `Queued` at once. One that an agent asks is `Waiting` until a person approves or
denies it: the automaton tells the two apart (`ctx.is_agent()`), and `approve` takes a person (`ctx.is_person()`),
so an agent cannot answer its own ask, and neither can the program. The program's moves take an agent of the kind
`worker`. A job that no machine takes up within half a minute, or whose machine goes quiet for a minute and a half,
fails and says so.

A machine whose program is stopped says so and is `Away` at once. One that dies without a word (no power, no
network) is still `Live` in its record until the timer runs out, so the page goes by when it last spoke: after
two and a half minutes of silence it shows "Not answering", offers nothing to run on it, and gives no yes for
what an agent asks of it. An ask that names a workspace that does not exist can only be dismissed.

What comes back is bounded, because every change is an event the node keeps: the last 8,000 bytes of what a
command wrote (stdout and stderr together) or the first 8,000 of a file, with `cut` saying there was more, and the
exit status. A file is written whole, up to 8,000 characters. While a command runs its output is sent every two
seconds at most. A command is started with `NO_COLOR=1` and `TERM=dumb`, and what a terminal would act on
(colours, cursor moves) is left out of what is kept. A command is ended after ten minutes (`--timeout <seconds>` when joining says otherwise).

## For an agent

An agent uses these like any app's moves, with `use_app` over the MCP connector:

| Tool call | What it does |
| --- | --- |
| `use_app { app, thing: "Job", move: "exec", id, input: { workspace, command } }` | Ask for a shell command in a workspace |
| `use_app { app, thing: "Job", move: "read", id, input: { workspace, path } }` | Ask for a text file |
| `use_app { app, thing: "Job", move: "write", id, input: { workspace, path, text } }` | Ask to write a text file, whole |
| `use_app { app, thing: "Job", move: "stop", id }` | Take an ask back, or end what runs |

The workspaces and their ids are the `Workspace` records: take `workspace` from one that is `Open`, on a `Host`
that is `Live`. The answer is the job, `Waiting`, and the agent reads
it again for `status`, `exit` and `output` once a person has answered. The forge's own agent reaches the app when
it acts forge-wide; an agent from outside needs a key that was made after Machines was installed.

## Limits of this version

- **A key lasts 30 days**, as every agent key does. Then the program stops and says so, and whoever attached the
  machine gets a new command for it ("New command"). The gateway has no way yet to exchange a short code for a machine's key or to renew one, which
  is also why the page shows the key itself.
- **The program works as whoever attached it.** If that person stops being an editor or admin of the forge, the
  node refuses the program, and the machine shows as away.
- **Any editor's or admin's `worker` key can take up jobs**, not only the key of the machine a job is for: a move
  on a job cannot read the machine's record. The program itself only takes jobs of its own workspaces.
- No terminal you type into, no files larger than what fits a record, no sandbox, no app-to-app use, and model
  runs are not tied to a workspace: the agent names one with each ask.
- A machine says it is there every two minutes, and each time is an event that the node keeps for ever.

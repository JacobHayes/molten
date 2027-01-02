# Automations

The Automations app ([`templates/automations`](../templates/automations)) is how a forge does something by itself: "at this
time, or on this schedule, have the agent do this", or "make this move". It is a template like any other, so a
forge installs a copy under Manage, and an agent may change that copy.

## What a person sees

- A list of the forge's automations: what each does, when it is next due, and how its last run went.
- One automation: pause, resume, run now, change, remove, when it is next due, whom it runs as, what it may touch,
  and the last twenty times it ran, each with its outcome and what was said.
- A form: a name, a prompt for the agent or a move (app, type of record, move, its input as JSON), and when: once,
  every few minutes or hours, every day at a time, or on some days of the week at a time. An app's record types and
  moves are picked from lists (`quicksilver.describe`), and the JSON starts with the move's fields. A move that the node would refuse right now is said so when it is
  saved, with the node's reason, and a second press of Save keeps it anyway.
- A widget for the home screen, "Coming up": the next ones, each with its owner's name if it is not yours, and a
  line when something needs a look (one of yours that stopped or failed, or for an admin one that waits for a
  yes).
- An admin who pauses somebody else's automation is asked first, since only its owner can start it again.

Everyone in the forge reads every automation. A participant, an editor or an admin makes them. An automation is
its owner's alone to change, run and resume. Its owner and any admin may pause or remove it.

## Moves of the apps that come with Quicksilver

"Make a move" asks for an app, a type of record, a move and what the move is given, as JSON. These make a new
record each time, so "Which record" stays empty. The automation runs as its owner, so the move has to be one the
owner may make: a participant's `Chore.drop` is refused, and "What happened" says so in the node's own words.

| App | Type of record | Move | With what |
| --- | --- | --- | --- |
| Chores | `Chore` | `add` | `{ "title": "Take out the bins" }` |
| Tasks | `Task` | `add` | `{ "title": "Put the recycling out" }` |
| Notes | `Note` | `write` | `{ "title": "Shopping", "body": "- [ ] milk" }` |
| Polls | `Poll` | `ask` | `{ "question": "Film on Friday?", "options": ["Yes", "No"] }` |
| Requests | `Request` | `ask` | `{ "kind": "yes_no", "title": "Bins out tonight?", "body": "", "about": "", "choices": [], "rule": "first", "need": 0, "voters": [], "fallback": "", "within": 86400 }` ([requests.md](requests.md) has the fields) |

A move on a record that is already there (`Chore`, `reopen`) takes that record's id under "Which record". For an
app the agent built, or when the names are not to hand, choose "Message the agent" and say it in words: the agent
finds the moves itself.

## How it works

An `Automation` record keeps its own clock: a timer of the record that fires `fire`, which re-arms itself. The
node fires a timer as whoever armed it, with what that person holds at that moment. So:

- **Whose rights.** An automation runs as its owner with their rights as they are when it runs, never as they
  were when it was made. Only the owner arms the clock (`create`, `edit`, `resume`), so an admin who pauses
  somebody's automation cannot start it again as themselves.
- **Losing the right.** If the owner may no longer make automations here (they left the forge, or became a
  viewer), the node refuses the firing, and the automaton itself then makes `blocked` on the record (the timer's
  `refused` move, which is given the node's reason as `why`), which sets the automation to `Blocked` and keeps
  that reason. The owner resumes it when they may
  again. The page shows it, and so does the widget.
- **A firing does nothing by itself.** `fire` only says that a run is due (`state: Due`). The tender
  ([`tender/tender.mjs`](../tender/tender.mjs)), a small process that holds the runner's tokens,
  takes it up in every forge with an app that provides automations ([building-apps.md](building-apps.md)): it says so first (`began`), does it as the owner whether they have
  Quicksilver open or not, and says how it went (`settled`). One firing is open at a time.
  - For a **move** it asks the gateway for a token for the owner's agent in the one app
    the move is in, held to that one move (`"moves": ["<app>/<Record>.<move>"]`), and makes the move with it, so
    the node judges it by what the owner may do then. A refusal is the firing's outcome, in the node's words.
  - A **prompt** is a model run ([model-runs.md](model-runs.md)) in a thread of the automation's own
    (`auto-<hash>`), so each run is told what the earlier ones did. The tender asks for it as the owner
    (`Run.start_for`, which only the runner's role may make). The run is the owner's in every way: their rights at that
    moment, and their provider connection.
- **What if the box was down.** What came due is done once, however many times it was missed, and the next run is
  on the old beat. A firing that is still open when the next comes due is not doubled: the later one is noted as
  passed over. A run that does not finish in twenty minutes is noted as failed when the next comes due.
- **Time zones.** The node knows only UTC, so the page works the schedule out in the person's own zone and gives
  the record the first instant, the gaps from one run to the next (which repeat, so "Mon, Wed, Fri at 9" is three
  gaps) and the next two times that zone's clocks change. With those the record keeps "9 on the wall" across a
  clock change by itself. A clock change is used once (`fire` zeroes `s1_by` or `s2_by` after applying it), and the
  tender writes the next two of `zone` once `s1_at` has passed (`retune`). A daily time inside the hour that a clock change skips (2:30 on the night 2:00 becomes 3:00) runs at
  the next time there is on the wall that night, 3:30, and at 2:30 again from the day after (`late` keeps by how
  much it was moved). Somebody in another zone sees the schedule with its zone
  named, and the next run in their own time.
- **What it may touch.** A move touches the one app it names. A prompt names the apps it is limited to, or the
  whole forge. One that reaches the whole forge waits (`Waiting`) until an admin says yes, and waits again after
  any change to it. An admin's own is approved as they save.
- **The yes.** Where the forge has Requests, the owner's page asks the forge's admins there (`quicksilver.requests.raise`): an approval of the one move `Automation.approve {"rev": n}` on this automation
  ([requests.md](requests.md), "An approval of a move"), shown by the automation's title, which waits in every admin's inbox for a week. The page
  notes the request (`sought`) and links to it. When it ends the courier tells `Automation.decided`, which makes the
  move itself: Approve sets it `Active` (`approved_via` is the request), Decline pauses it with the reason, and
  a request that lapsed or was taken back leaves it waiting, with "Ask the admins" on its page again. `decided`
  counts only what was asked of admins about the automation as it is now: `rev` counts up with every change.
  Without Requests, and always beside it, an admin says yes or no on the automation's own page (`approve` with
  the `rev` they saw, `decline`), and the widget tells them that one waits.
- **A request that is out of date is taken back.** The page raises the request, as the person, and not the automaton:
  an app that sent it itself would have to import Requests, and could then not be installed in a forge without
  it. So `sought` notes the request, and whenever the automation is changed, approved or
  declined on its own page, or removed, while that request is open, the automaton makes a `Recall` record of the
  request's id. The courier carries it (`@quicksilver.tells("Recall")` in the source) as `Request.recalled`, and the request leaves
  the admins' inboxes: nobody sees an approval for a saying of the automation that is gone.
- **Changing one** (`edit`, `reschedule`) leaves one that its owner paused paused, and a finished one-off
  finished unless its new time is ahead. `pause` by someone other than the owner sets `why`.
- **Failing again and again.** Once five runs in a row have failed (`streak`; ones that were passed over do not
  count), a repeating automation stops (`Blocked`, with a `why`) and its timer is cancelled. `edit` or `resume`
  by its owner starts it again with the count at nothing.

## Said plainly: `schedule`

`create` and `edit` take what a browser counted: the first instant, the gaps, the clock changes. Whoever has no
browser to count in, an agent most of all, says it plainly with `Automation.schedule` (and `reschedule` to change
one):

```json
{ "title": "Morning tidy", "text": "Look over the open chores and add what is missing.", "apps": ["chores"],
  "every": "week", "at": "09:00", "days": ["mon", "thu"], "zone": "Europe/Berlin" }
```

| Input | What it is |
| --- | --- |
| `title`, `text`, `apps` | Its name, what the agent is told, and the apps it is limited to (`[]` is the whole forge, which waits for an admin) |
| `every`, `at` | `"day"`, `"week"` or `"once"`, and the time on the wall: `"09:00"`, or for once also `"2027-03-01T17:30"` (a bare time is its next occurrence) |
| `every`, `n` | Or `"minutes"` or `"hours"` with `n`, every how many (1 to 1000; a schedule fires at most once a minute). `at` is then optional: without it the first run is one gap from now, with it the beat starts at that time |
| `days` | Optional, for a week: `"mon"` to `"sun"` |
| `zone` or `offset` | Optional: an IANA zone, or the minutes the wall is ahead of UTC (`-300`). With neither it is the zone of its owner's other automations, or the install's |
| `app`, `record`, `move_name`, `thing`, `input` | Optional: a move in place of a prompt, as on the form. `apps` is then that one app |
| `moves` | Optional: the moves a prompt's agent is held to, each as `app/Record.move` |

The record is `unplanned` until the tender has worked the instants out in that zone (`planned`, within a few
seconds), or has said why it is no
time (`unplannable`, which stops it with the reason). The clock is armed by its owner all the same, as every
clock is, and looks again every five seconds until then. From there on it is an automation like any other, and
its owner changes it in the form.

## Limits that are worth knowing

- **Limiting a prompt to some apps is a wall.** The run is held to those apps (`Run.only`): its agent reaches no other
  and builds none. With `moves` it is held to those moves as well.
- The app's template says `wide: true`, so installing it asks an admin to let its agent act across the forge.
  Without that yes every prompt fails and says so.
- Whoever may deploy a new version of a forge's copy (its admins) could write one that names somebody else as an
  automation's owner, and the tender would then act as that person. Admins of a forge are trusted with its apps
  already, but this one acts as other people. It is left so: the copy is the forge's own app.
- A schedule fires at most once a minute.

## Running it by itself

```sh
node templates/automations/dev.mjs     # a stack on 127.0.0.1:18072-18075 with a stand-in model, Chores and the tender
node --test templates/automations/     # the automaton and the tender against a real node
node e2e/automations.mjs          # the whole of it in headless browsers
```

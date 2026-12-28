# Automations

The Automations app ([`apps/automations`](../apps/automations)) is how a forge does something by itself: "at this
time, or on this schedule, have the agent do this", or "make this move". It is a template like any other, so a
forge installs a copy under Manage, and an agent may change that copy.

## What a person sees

- A list of the forge's automations: what each does, when it is next due, and how its last run went.
- One automation: pause, resume, run now, change, remove, when it is next due, whom it runs as, what it may touch,
  and the last twenty times it ran, each with its outcome and what was said.
- A form: a name, a prompt for the agent or a move (app, type of record, move, its input as JSON), and when: once,
  every few minutes or hours, every day at a time, or on some days of the week at a time.
- A widget for the home screen, "Coming up": the next four, and a line when something needs a look (one of yours
  that stopped or failed, or for an admin one that waits for a yes).

Everyone in the forge reads every automation. A participant, an editor or an admin makes them. An automation is
its owner's alone to change, run and resume. Its owner and any admin may pause or remove it.

## How it works

An `Automation` record keeps its own clock: a timer of the record that fires `fire`, which re-arms itself. The
node fires a timer as whoever armed it, with what that person holds at that moment. So:

- **Whose rights.** An automation runs as its owner with their rights as they are when it runs, never as they
  were when it was made. Only the owner arms the clock (`create`, `edit`, `resume`), so an admin who pauses
  somebody's automation cannot start it again as themselves.
- **Losing the right.** If the owner may no longer make automations here (they left the forge, or became a
  viewer), the node refuses the firing. A second timer, `watch`, which is permitted to the automaton itself and so
  goes on regardless, sees that the clock did not fire and sets the automation to `Blocked` with a plain reason.
  That takes about half a minute after it was due. The owner resumes it when they may again. The page shows it,
  and so does the widget.
- **A firing does nothing by itself.** `fire` only says that a run is due (`state: Due`). Whoever takes it up says
  so first (`began`), does it as the owner, and says how it went (`settled`). One firing is open at a time.
  - A **move** is made by the tender ([`apps/automations/tender.mjs`](../apps/automations/tender.mjs)), a small
    process that holds the runner's tokens. It asks the gateway for a token for the owner's agent in the one app
    the move is in, and makes the move with it, so the node judges it by what the owner may do then. A refusal is
    the firing's outcome, in words.
  - A **prompt** is a model run ([model-runs.md](model-runs.md)) in a thread of the automation's own
    (`auto-<id>`), so each run is told what the earlier ones did. Today it is asked for from the owner's own
    browser, by the app's page or its widget, because only a person may ask for a run. So a prompt that came due
    while its owner had Molten closed runs when they next open it, and the page says so. See "Seams" for what
    lets the tender start them.
- **What if the box was down.** What came due is done once, however many times it was missed, and the next run is
  on the old beat. A firing that is still open when the next comes due is not doubled: the later one is noted as
  passed over. A run that does not finish in twenty minutes is noted as failed when the next comes due.
- **Time zones.** The node knows only UTC, so the page works the schedule out in the person's own zone and gives
  the record the first instant, the gaps from one run to the next (which repeat, so "Mon, Wed, Fri at 9" is three
  gaps) and the next two times that zone's clocks change. With those the record keeps "9 on the wall" across a
  clock change by itself. The page renews the two clock changes whenever the owner looks at it, so this holds for
  as long as the owner opens Molten about once a year. Somebody in another zone sees the schedule with its zone
  named, and the next run in their own time.
- **What it may touch.** A move touches the one app it names. A prompt names the apps it is limited to, or the
  whole forge. One that reaches the whole forge waits (`Waiting`) until an admin says yes (`approve`), and waits
  again after any change to it. An admin's own is approved as they save.

## Limits that are worth knowing

- **Limiting a prompt to some apps is an instruction, not a wall.** The run contract has `wide: true | false` and
  nothing between, so a prompt runs as a forge-wide agent that is told which apps to keep to. The move path is
  held for real: its token is for the one app. See the seam below.
- The app's template says `wide: true`, so installing it asks an admin to let its agent act across the forge.
  Without that yes every prompt fails and says so.
- Whoever may deploy a new version of a forge's copy (its admins) could write one that names somebody else as an
  automation's owner, and the tender would then act as that person. Admins of a forge are trusted with its apps
  already, but this one acts as other people.
- A schedule fires at most once a minute.

## Seams

What this app would like from the parts of Molten it does not own. Each has a fallback that is what runs today.

1. **Start the tender with the stack** (`scripts/dev.mjs`). Beside the runner:
   `run("tender", ["node", join(root, "apps/automations/tender.mjs")], { MOLTEN_GATEWAY: url.gateway, MOLTEN_SYSTEM: SYSTEM, MOLTEN_RUNNER_TOKENS: runner.dir })`.
   Until then moves are made only on a stack started with `node apps/automations/dev.mjs`, and the page says that
   nothing takes them up.
2. **A run asked for somebody who is not there** (`system/molten.blood`). A move
   `Run.ask_for(asker: User, forge, app, thread, wide, text, brief)` that does what `ask` does with `asker` given,
   and `permit role(runner) on Run moves [ask_for]`. The tender asks the node whether it may make that move, and
   once it may, it starts prompts itself and tells each copy (`Tender.unattended`), and the pages stop doing it.
3. **A run held to some apps** (`system/molten.blood`, `runner/runner.mjs`). `Run.apps: Set<String>`, which the
   runner intersects with the forge's apps when `wide` is true. The page and the tender would pass the
   automation's `apps`, and the limit would be a wall.
4. **The forge's apps in `molten.ready`** (`shell/js/main.js`): `forge.apps` as a list of app names. The form
   offers them by name. Until then it has them from the tender, and with no tender it takes names typed in.
   Given as `{ id, title }` instead, the pages show each app's title; until then the name is read off its id.
5. **Approval through Requests** (`apps/requests`, the bridge). When an automation waits for a yes and its owner
   is no admin, the page calls, if the bridge has it:
   `molten.requests.raise({ kind: "perform", title, body, voters: "admin", about: { record: "Automation", id, move: "approve", input: {} } })`.
   The answer this app expects is the move itself: the admin who says yes makes `Automation.approve` on this app
   as themselves, exactly as a refused agent move is approved today. `decline` is the no. Until then an admin says
   yes or no on the automation's own page, and the widget tells them that one waits.
6. **Narrowing to moves.** The kernel can hold a token to named moves (`only_moves`) and stand a record behind it
   (`delegation_in`). An automation could carry `moves: ["chores/Chore.add"]` and the tender (or the runner, for
   a prompt) would ask the gateway for a token with `only_moves` set to them and `delegation_in` pointing at
   `<copy>/Automation/<id>.owner`, so that removing the automation ends the token. `/auth/agent` takes neither
   today.
7. **The node's troubles.** A refused firing is listed in the node's troubles, which only the node's log has. The
   `watch` timer stands in for reading them.
8. **A place inside an app in the forge's address** (`shell/js/main.js`, `shell/js/host.js`). Which automation is
   open is only in the page's memory: a frame has no storage, and history inside it (a fragment, `pushState`)
   fires the frame's `load` again on the way back, which the shell takes for the page leaving. So a reload shows
   the list, and the browser's way back leaves the app. What would carry it: `hello()` gives `at` (a string,
   empty where there is none) read from the forge's address after the app, such as `#/f/home/<app>?at=<id>`,
   and `molten.navigate({ app, at })` goes there without making the frame anew when the app is the one that is
   open, with a later `hello()` (or an event) saying the new `at` when the person goes back. The page reads
   `me.at` and calls `navigate` with `at` only where `me.at` is a string; the widget passes `at` on every row,
   which the shell drops today, so a press opens the app at its list.

## Running it by itself

```sh
node apps/automations/dev.mjs     # a stack on 127.0.0.1:18070-18073 with a stand-in model, Chores and the tender
node --test apps/automations/     # the automaton and the tender against a real node
node e2e/automations.mjs          # the whole of it in headless browsers
```

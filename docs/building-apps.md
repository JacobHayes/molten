# Building an app

An app is a folder: one automaton that keeps its records and says who may change them, and a few web pages that
show them. This is how the ones that come with Quicksilver are put together, for people and for agents that build
more. The task board, [`templates/tasks`](../templates/tasks), is the example all the way through; `templates/notes`,
`templates/polls` and `templates/chores` are three more of the same shape.

```
templates/tasks/
  app.json      what the catalog says of it, and which pages it has
  tasks.blood   the records, the moves, and who may make each
  page.html     the app's own page: the board
  widget.html   a named page of the kind "widget": what is yours, for the home screen
```

A forge that installs it gets a copy of its own, with no records. The copy has the same name, `tasks`: a forge is a
tenant of the kernel, so a name is one app in it, and another forge's `tasks` is another app that nothing here can
name or reach. From then on the copy is the forge's: its agent may change the source and the pages, and nobody
else's copy moves.

A name is up to 64 small letters, digits and `_`, and starts with a letter. The node refuses any other for a new app and
says so. No name is Quicksilver's own: what Quicksilver keeps for itself is in no forge.

An app that is built and not installed takes one deploy into the forge's tenant (`construct_app` for an agent). The
steward hears of it at once, gives it the forge's people and lists it (`Forge.apps`). A name that an app of
the forge has, or had before it was deleted, is refused.

## app.json

```json
{
  "template": true,
  "title": "Tasks",
  "summary": "A task board for the forge: to do, doing and done, and whose each task is.",
  "wide": false,
  "fills": null,
  "source": "tasks.blood",
  "pages": [
    { "name": null, "file": "page.html" },
    { "name": "mine", "title": "My tasks", "kind": "widget", "file": "widget.html" }
  ]
}
```

The page with the name `null` is what "Open" opens. A named page is a `page` (one more button on the app's tile)
or a `widget` (a tile under "At a glance" on the home screen, with its `title` over it). `wide` asks that the
app's agent may act in every app of the forge, which an admin has to agree to; a plain app leaves it `false`.
`fills` is for an app that wants a slot of the shell ([shell.md](shell.md)). `steward/steward.mjs` has the whole
format at its top. `first` is for an app that every new forge starts with, as it does with Agent.

## The automaton: records, moves and roles

Start from the state. A record type has a `status`, which is an enum, and what else it holds. A move is the only
way a record changes, and each move is a button for a person and a tool for an agent, so name it for what it
does.

```blood
pub enum TaskStatus { Todo, Doing, Done }

@derive(temper.Entity)
pub struct Task {
    pub status: TaskStatus,
    pub title: String,
    pub assignee: Option<User>,
    pub off: bool,                                     // taken off the board
    @temper.initial(None)
    pub due: Option<Time>,                             // the day it is due, if one was said
    @temper.initial(None)
    pub added_by: Option<User>,
}

@derive(temper.Transitions)
impl Task {
    @temper.action
    pub fn add(title: String, due: Option<Time>, ctx: temper.Context) -> Task { ... }   // a move that answers with a Task makes one

    @temper.action
    pub fn finish(mut self) {                          // a move on `mut self` changes one
        if self.off || self.status == TaskStatus.Done {
            fail "This task is done already, or is off the board."
        }
        self.status = TaskStatus.Done
    }

    @temper.action
    pub fn take(mut self, ctx: temper.Context) {       // `ctx.user()` is whoever makes the move
        self.assignee = Some(ctx.user())
    }
}
```

Things that worked well in these apps:

- **The status is what the screen is sorted by.** The board's columns are the statuses, and there is one move
  into each column (`reopen`, `start`, `finish`), so that dragging a card is one move, and so is an agent's
  "finish the fence task".
- **Nothing is deleted, and what is taken away can come back.** A task that is taken off the board is marked
  `off` and the pages leave it out; it keeps its column and whose it is, so the `restore` move behind the
  page's Undo puts it back exactly as it was. Every record keeps its history that way.
- **A move says no in words.** `fail "..."` is what the page shows the person, so write it for them.
- **Who did it comes from the node.** `ctx.user()` cannot be made up by a page. A note's `edited_by` and a
  poll's `votes: Map<User, i64>` are filled from it, which is also what makes a pick one for each person.
- **When it happened comes for free.** Every record has `created` and `updated`, in milliseconds. Do not keep
  your own.
- **A day that is planned is a `Time`.** A task's and a chore's `due` is an `Option<Time>`: the same milliseconds
  on the wire, `None` for no day, and something a move can reckon with against `ctx.now()`. The pages send noon
  of the day that was picked, and say it as "Today", "Thursday" or "3 days late". An input that may be left out
  is an `Option` too, so `add { title }` goes on working for every agent and automation that knew it.
- **A move may leave the status alone.** A chore that comes back (`repeat { every: 7 }`) is never Done: `finish`
  moves its `due` to the next such day that is still ahead and its `turn` to the next of its `rota`, and
  `reopen` takes exactly that back, for a tick by mistake.
- **A field that is added later says what old records have.** `@temper.initial(...)` on the new field is what
  every record from before reads as, and what lets a forge's copy with records in it take the new source.
- **A new name says the old one.** `@temper.was("asker")` above a record type, a field, a status or a move, or before
  an input of a move, and the new version takes over the records, the timers, the history and the messages on their
  way that knew it by that name. Leave it in the source. Without it the old name is gone and what was kept under it
  is refused. An old name cannot be a name that the new version uses for something else of its kind, and a field of
  a struct inside a record, or a case of an enum that is not the status, keeps its name.

Roles are the four a forge gives, and the policy at the top of the source says what each may do:

```blood
@temper.automaton(name: "tasks", visibility: "private", summary: "...", roles: ["viewer", "participant", "editor", "admin"])
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(viewer) on Task read *")
...
@temper.statement("permit role(participant) on Task moves [add, start, finish, reopen, take, release, plan]")
@temper.statement("permit role(participant) on Task moves [reword, describe] when is_adder")
@temper.statement("permit role(editor) on Task moves [add, start, finish, reopen, take, release, assign, reword, describe, plan, drop, restore]")
@temper.statement("permit role(admin) on Task moves [add, start, finish, reopen, take, release, assign, reword, describe, plan, drop, restore]")
```

A role holds only what is written for it, so each line is spelled out: an editor does not get what a participant
has unless it says so. What the starters settled on, and what fits most apps of a household or a team:

| Role | What it is for | In Tasks |
| --- | --- | --- |
| viewer | watches | reads the board |
| participant | does the everyday things, as themselves | adds, moves, takes a task and lets go of it, says when it is due, rewords and describes the ones they added |
| editor | also arranges things for others, and removes | hands tasks to anybody, rewords and describes any, takes them off |
| admin | the same, and may change the app itself | the same, and `propose` and `deploy` |

`take` has no input, so a participant can name nobody but themselves; `assign(to: Option<User>)` names anybody,
and is the editors'. Where a move is for whoever a record belongs to, write a predicate and say `when`, as Polls
does for closing and Tasks for rewording a task of one's own:

```blood
@temper.statement("permit role(participant) on Poll moves [close, reopen] when asked_it")

@temper.predicate
pub fn asked_it(self, ctx: temper.Context) -> bool { Some(self.asked_by) == ctx.acting_for() }
```

The page cannot ask about such a move with `quicksilver.can` before there is a record, so it reads the record: Tasks
offers the box to reword where the role may anyway, or `added_by` is the viewer.

What the app does by itself (a timer's move, the answer to something it sent, a message to a record of its own)
takes `permit itself on <Record> moves [...]`. `permit automaton(chores) on ...` lets another app of the forge do it,
and `permit automaton on ...` any app of the forge, as Requests does for what it is asked. An app names another by
its name in the forge, `@temper.import(alias: "requests", automaton: "requests", ...)`, and no app of another forge
can be named. The steward gives an app the forge's people as an `admin`, so the two lines for `propose` and `deploy`
are all it takes.

An app that people who are not signed in may open too says so with `permit anonymous` lines of its own:
[public-apps.md](public-apps.md). One that an admin can share with named people outside the forge has the role `guest` and
lines for it: [sharing.md](sharing.md#making-an-app-that-can-be-shared).

### What the node refuses, and what it only says

Some things that read well do nothing in this language, and the node refuses a source that has one, with its line
and column:

- **A function on `mut self` without `@temper.action`.** It would be no move. A helper takes `self` and only reads.
- **`"${x}"` or `"$x"` in a text, for a name the move knows.** A text is kept as it is written. `format("Pay {}?",
  [payee])` puts texts together, and `as_text(n)` makes one of a number. A move knows a person by id and not by
  name, so a line with a name in it is put together in the page.
- **A timer's wait that is worked out where it is armed.** It is written out (`temper.arm_timer("late", days(2))`),
  or a field of the record gives it in milliseconds: `@temper.timer(name: "late", action: "lapse",
  wait_from_record: "self.wait")` above the struct, and `temper.arm_timer("late")` in the move, as
  `templates/automations` does.
- **A call on a line of its own that changes nothing.** What does change the record is `self.log.push(line)` (or
  `append`) on a list, `add` or `insert` on a set, `put` or `insert` on a map, and `remove`. Anything else is
  refused, with what to write.
- **A new version that takes a case out of an enum that records hold, or puts one before it.** New cases go after
  the last.

The lines of a move take effect in order: a field that is read after the move set it has its new value, in the
helpers it calls too. One thing reads otherwise: a `fail` inside a branch still sees the old value of a field that
the same branch set above it. Guards that stand before the first change never meet that.

An app runs as the kernel read it that deployed it, until its next version. After a change of kernel the steward
sends every forge's copy of a template its own source again, once, so that it is read as a new one is (one that
reads the same stays the version it was). An app that an agent built is read anew when it is evolved.

A move that no statement permits is taken, and nobody can make it. The answer to the deploy names it under `advisories`,
which are for whoever wrote the app. An agent of Quicksilver's is told so in the same turn, and if it leaves one, its
answer ends by saying so. The `limits` beside them say where the checker stopped trying, and there is nothing to mend
for them: Quicksilver's agent is not shown them.

`ctx.agent_name()` is the name of the agent that makes a move, and `""` for a person: for a record that should say
which it was. A move that a timer, an effect's answer or another app's message sets off was begun by somebody too:
`ctx.origin_user()` (an `Option<User>`), `ctx.origin_agent()` and `ctx.origin_agent_kind()` say who, however many
apps and timers lie between. Only the node sets them. They are there to show and to keep: a policy predicate may not
read them, and a move that allows something because of them gives an app the rights of whoever last touched it.

Check the source before it goes anywhere: `.quicksilver/kernel/<commit>/bin/temper-blood admit templates/tasks/tasks.blood`
prints the policy, the walk from status to status, and what was not reached. "Advisories: None" is what to aim
for. What it lists under "Where the checker stopped" is about the checker. A move whose conditions weigh several inputs has more mixes of values than are tried, which is one reason
a chore's plan is three small moves (`plan`, `repeat`, `share`) and not one with everything in it; a record that
can count on without end, as a chore that comes back does, says that the walk stopped early, and that is all it
says. A guard on a list is reached when two distinct texts get past it (Polls refuses a blank answer and the same
answer twice), and not when it takes three or more. The kernel's README and its construction manual have the
rest of the language: timers, messages between
apps, files, calls out.

## Being used by the rest of Quicksilver

Some of what the shell, the agent and Quicksilver's own programs do, they do with an app of the forge: pick a file, run a
command on a machine. They never look for that app by its name. An app says in its source what it provides, above
`@temper.automaton`, and that is the whole of it: the same line for a template, for a copy that a forge changed and for an
app that an agent just built.

```blood
@quicksilver.provides("files")
```

One line may name several things. These are the ones that something asks for:

| Provides | What the app has | What uses it | The one in the catalog |
| --- | --- | --- | --- |
| `files` | The record types `File` and `Folder` ([files.md](files.md)) | The shell's list to pick files from, and what an agent is told of the forge's files | `templates/files` |
| `requests` | `Request` with the move `ask` ([requests.md](requests.md)) | `quicksilver.requests` in any page, and the yes that an automation waits for | `templates/requests` |
| `machines` | `Host`, `Job` and `Session` ([machines.md](machines.md)) | `run_on_machine`, model connections that are a program on a machine, and waking an agent whose job has ended | `templates/machines` |
| `automations` | `Automation` ([automations.md](automations.md)) | The tender, which does what is due | `templates/automations` |

The easiest start for one of your own is the source of the one in the catalog, under another name and with that line kept.

The steward reads the line when an app arrives and with each new version (`Forge.offers`). That only makes the app one
to pick. Which one the forge uses (`Forge.providers`) is an admin's to say, and stays so for as long as the app is in use and
has the line:

- An admin picks it under Manage, "What fills the shell" (`Forge.provide`, which the policy permits admins alone).
- An admin installs it from the catalog, or has the forge's agent build it, and nothing is used for that yet.

An editor can have a new app built too, by the forge's agent or with a builder's key of their own. What such an app says it
provides is used for nothing until an admin picks it. So is an app that was built from outside the forge, whoever's key it was: the
kernel does not say who built what, so an admin's own program makes `provide` as well. A new version is for
whoever the app's own policy lets deploy one, in the catalog's apps an admin, and an app that is picked stays picked through it.

A page reads it in `quicksilver.ready`: each of `apps` has `provides`, what
the forge uses it for, and `fills`, the slots of the shell that it fills. So a page looks for
`me.apps.find((app) => app.provides.includes("requests"))` and not for a name.

`@quicksilver.tells("Request")` is the other such line. An app that answers others says with it in which record type it
keeps what they are to hear, and the courier carries it ([requests.md](requests.md), "Why the outcome comes by the
courier").

An app that *sends* to another names it in `@temper.import`, which is the kernel's and takes a name: Lunch works with
`requests`, and a forge whose app for requests is called something else evolves that one line.

## A page

A page is one HTML file with everything in it. It includes two things from the shell and gets `quicksilver`:

```html
<link rel="stylesheet" href="/apps/quicksilver/ui/page.css">
<script src="/apps/quicksilver/ui/bridge.js"></script>
<script>
(async () => {
  const me = await quicksilver.ready;   // { viewer: { id, name, role }, people: { id: { name, role } }, forge, app, kind }
  quicksilver.watch("Task", (rows) => draw(rows));   // every Task now, and again whenever one changes, for anybody
})();
</script>
```

It runs in a sandboxed frame and holds no token. Every call goes through the shell as whoever is looking, and the
node decides. `shell/bridge.js` lists what there is, at its top.

### Live for everyone

`quicksilver.watch(record, draw)` is the whole of it. `draw` gets every record as `{ id, fields, pending }`, at once
and again after each change, whoever made it. So a page keeps no state of its own about records: it draws what
it is given. A second person sees a card move because their `draw` ran again.

A move is made with `quicksilver.move`, and `optimistic` says what the record will look like, so the person who made
it sees it at once and everyone else a moment later:

```js
// Dragging a card to a column, or tapping the column's name on the card. `column.move` is start, finish or reopen.
quicksilver.move("Task", row.id, column.move, {}, { optimistic: (f) => ({ ...f, status: column.status }) });

// A move that makes a record takes the id it is to have, and the fields it will have.
quicksilver.move("Task", quicksilver.newId(), "add", { title, due }, { optimistic: { status: "Todo", title, assignee: null, off: false, due, added_by: me.viewer.id, created: Date.now() } });
```

If the node refuses, the display goes back and the promise rejects with `{ status, code, why }`. Show `why`.
A row that waits for its answer has `pending`, which the starters draw a little faded.

Redrawing everything on each change is fine for a list. Where it would take something from under a finger (an
open card with a field in it, a bar that should glide), keep the element and change it: Tasks builds a card
again only when what it shows has changed, and Polls makes a poll's buttons once and then moves their bars.

Text that people wrote goes in with `textContent`, never `innerHTML`. Notes draws Markdown by making each element
itself for that reason.

### Roles on the page

Ask once what the viewer's role allows, and leave out what it does not:

```js
const asked = await quicksilver.can(["add", "start", "assign"].map((move) => ({ record: "Task", move, input: move === "add" ? { title: "x" } : {} })));
const [mayAdd, mayMove, mayAssign] = asked.map((a) => a.allowed || a.code !== "not_allowed");
```

`not_allowed` means the role does not let them; any other refusal is about one record's state, so the control
stays. This is a courtesy to the person. The policy in the automaton is what holds, and the end-to-end check
tries the moves past the buttons to see that it does.

One `quicksilver.can` may ask about every row of a list: the shell asks the node in parts of 64 (2048 moves at most).

`me.people` has everyone in the forge by id, which is where an assignee's name and the list to pick one from
come from. Somebody may join later: when a record names an id that is not in it, ask again with `quicksilver.who()`.

### What else a page asks of the shell

A page in a frame cannot reach past it, so the shell does a few things for it. The ones the starters use:

- `quicksilver.badge(n)`: how many things of this app wait for whoever is looking, drawn on the app's tile. Polls
  counts the open polls the viewer may pick in and has not, from its page and from its widget.
- `quicksilver.setAt(id)`, `quicksilver.onAt(fn)` and `me.at`: where somebody is in the app, in the address. Notes keeps
  the open note there, so Back, a reload, a link and a row of its widget all find it.
- `quicksilver.pointAt(find)`: for a page that shows its records in a list, the row of the one that the address names,
  in view and marked, as when somebody searched for it. Chores gives each row `data-id` and calls what it answers
  after each draw. Tasks also has it show the column that the task is in first.
- `quicksilver.keep(what)` and `await quicksilver.kept()`: how the page was left, for this browser tab alone, up to 64
  KB. Notes keeps what is typed and not yet saved, so a reload in the middle of a word loses nothing. A shell that takes
  less refuses, and Notes then keeps only what was typed since the last save.
- `quicksilver.feedback.open({ about })`, from a press, opens the box in which somebody says what is off or missing
  ([feedback.md](feedback.md)). It is on every screen already, so a page needs it only to say what `about`.
- `quicksilver.navigate({ settings: true })` goes to the person's own settings, and
  `quicksilver.navigate({ manage: true, section: "secrets" })` to a part of Manage (`"people"`, `"apps"`, `"look"`,
  `"secrets"`). Notify leads an admin to Secrets when a note went out with no key. A page only leads there:
  setting a key is the shell's.
- `quicksilver.look.wear(id, { forge })` puts a theme of the app's own on (a `Theme` record, docs/themes.md): for
  whoever is looking, or with `forge: true` for the whole forge, which is an admin's and which the shell asks
  about first. Palette has a button for each on every theme where the shell has this (`quicksilver.look?.wear`), and
  leads to the menu behind one's name and to Manage, Look where it has not.
- A limit is said, not met in silence: where a box stops taking letters (`maxlength`), the starters show a
  line that says so.

### A box to write a message in

A page where somebody writes to an agent, or at any length to anybody, gives its textarea the box that Quicksilver's own chat has:

```html
<script src="/apps/quicksilver/ui/chat-box.js"></script>
<form id="compose" class="row"><textarea name="text" aria-label="Message"></textarea><button class="primary">Send</button></form>
<script>chatBox(document.querySelector("#compose textarea"));</script>
```

It is one line, grows with the text up to 8 lines (6 for a finger, and never over 40% of what is seen of the screen) and
then scrolls. `--chat-box-lines` in the page's style is another number of lines. Markdown is drawn as it is typed with its
marks left in, so the textarea's `value` is the plain Markdown. Ctrl or Command with Enter sends the form, and Enter is a new
line. The page goes on using the textarea as before: `value`, `input`, `focus()` and `form.reset()` all work, and it says
itself what sending is. `chatBox` answers with the element around the textarea, for a page that builds its nodes in a script. The
Agent and Requests templates use it in just this way.

A page that sets a height by the screen uses `--visible-height`, which is what is seen of it now, also with a phone's
keyboard up. `vh` in a frame is a share of the frame.

### The look

Write with the names of the theme and the classes of `page.css`, and the page looks right in every theme, in the
light and in the dark, with nothing more to do ([themes.md](themes.md)). No colour, font or size of your own.

- Ground and paper: `body { background: var(--color-ground) }`, things on it are `.panel` or `.card`
  (`--color-surface`), and what is set into the ground, like a column of the board, is `--color-sunken`.
- Words: `h1` for the app's name, `.label` for the small line over a group, `.quiet` for what matters less,
  `.error` with `role="alert"` for what the node refused.
- Controls: `button`, `button.primary` for the one main thing, `button.plain` for the least, `.segments` for a
  choice of a few with `aria-pressed`, `label` around a field. `.rows` is a list with hairlines, `.badge` a
  small word, `.stat` a number worth a glance, `.empty` what is shown where there is nothing yet.
- Space: `--space-1` to `--space-7` and `--gap`. Selected or picked: `--color-accent`, `--color-tint`.
  Movement: `--motion-duration` and `--motion-easing`.

For a phone, lay the page out for one column first. A finger gets `--touch-target` of height on anything it
taps. Whatever is done by dragging also has to be done by tapping: on the board a card opens to its "Move to"
buttons, and on a narrow screen one column shows at a time, picked by tabs. Say what a control is for with its
text or an `aria-label`; the checks find things that way too.

## A widget

A widget is a page made to be glanced at: what is yours, what is newest, the one open question. It is the same
kind of file with a few differences, all in `templates/tasks/widget.html`:

- `body { background: transparent }` and little padding: the shell draws the tile and its title around it.
- It says which sizes it is made for, in its `<head>`: `<meta name="quicksilver-widget" content="medium small large">`. The
  home screen is a grid, two cells across on a phone, four on a tablet and six on a desktop. `small` is one cell (about
  165 to 260 CSS pixels wide, and 156 tall under the title), `medium` two beside each other, `large` two by two (364 tall). The first
  one is the size it starts in, and each person may pick another of them under "Sizes" on their home screen. Offer a size only if it
  shows something worth having there: one good size is better than three. A widget that says nothing is `medium`.
- It is laid out for its size, and never scrolls. The size is on the root from the first paint (`:root[data-size="small"] .when { display:
  none; }`), and changes there when somebody picks another or turns the phone; `quicksilver.onSize((size) => …)` is for what CSS cannot
  do. The class `glance` (`.stat` and a list) is one column, and two in `medium`.
- A list with `data-fit` shows the rows that there is room for and says "3 more" under them, so make a dozen or two and leave the
  rest to it. Where there are more than you made rows for, say how many: `list.dataset.fit = all.length`.
- One move at most, the obvious one: tick a task off, pick an answer. Everything else is in the app, which opens with a press on the
  title, on "3 more", or on anything in the widget that is no control. So what is to be pressed is a `<button>`. From a press of your own,
  `quicksilver.navigate({ app: me.app, at: id })` goes to one record.

## Checking it

`node --test templates/tasks` runs what the node has to hold whatever a page does: who may make which move, and what
a move leaves behind (`templates/tasks/tasks.test.mjs`, and the same beside Chores, Notes and Polls).
`node e2e/starters.mjs` runs three of the starters from a fresh install in headless browsers: an admin, a
participant on a phone and a viewer, each doing what their role allows while the others watch it arrive, and
trying what it does not. With `QUICKSILVER_STARTERS_SHOTS=<folder>` it leaves pictures of every screen in the light
and in the dark, on a desktop and on a phone. Write the same for a new app: what a person does, what a second
person then sees, and what the node refuses. Find things by their labels and by `data-` attributes that say what
a thing is (`data-task`, `data-column`), not by how they look.

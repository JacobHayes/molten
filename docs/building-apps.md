# Building an app

An app is a folder: one automaton that keeps its records and says who may change them, and a few web pages that
show them. This is how the ones that come with Molten are put together, for people and for agents that build
more. The task board, [`apps/tasks`](../apps/tasks), is the example all the way through; `apps/notes` and
`apps/polls` are two more of the same shape.

```
apps/tasks/
  app.json      what the catalog says of it, and which pages it has
  tasks.blood   the records, the moves, and who may make each
  page.html     the app's own page: the board
  widget.html   a named page of the kind "widget": what is yours, for the home screen
```

A forge that installs it gets a copy of its own, `tasks_<forge id>`, with no records. From then on the copy is
the forge's: its agent may change the source and the pages, and nobody else's copy moves.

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
format at its top.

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
}

@derive(temper.Transitions)
impl Task {
    @temper.action
    pub fn add(title: String) -> Task { ... }          // a move that answers with a Task makes one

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

Things that worked well in the three apps:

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

Roles are the four a forge gives, and the policy at the top of the source says what each may do:

```blood
@temper.automaton(name: "tasks", visibility: "private", summary: "...", roles: ["viewer", "participant", "editor", "admin"])
@temper.statement("permit role(admin) on automaton propose")
@temper.statement("permit role(admin) on automaton deploy")
@temper.statement("permit role(viewer) on Task read *")
...
@temper.statement("permit role(participant) on Task moves [add, start, finish, reopen, take, release]")
@temper.statement("permit role(editor) on Task moves [add, start, finish, reopen, take, release, assign, reword, drop, restore]")
@temper.statement("permit role(admin) on Task moves [add, start, finish, reopen, take, release, assign, reword, drop, restore]")
```

A role holds only what is written for it, so each line is spelled out: an editor does not get what a participant
has unless it says so. What the starters settled on, and what fits most apps of a household or a team:

| Role | What it is for | In Tasks |
| --- | --- | --- |
| viewer | watches | reads the board |
| participant | does the everyday things, as themselves | adds, moves, takes a task and lets go of it |
| editor | also arranges things for others, and removes | hands tasks to anybody, rewords, takes them off |
| admin | the same, and may change the app itself | the same, and `propose` and `deploy` |

`take` has no input, so a participant can name nobody but themselves; `assign(to: Option<User>)` names anybody,
and is the editors'. Where a move is for whoever a record belongs to, write a predicate and say `when`, as Polls
does for closing:

```blood
@temper.statement("permit role(participant) on Poll moves [close] when is_asker")

@temper.predicate
pub fn is_asker(self, ctx: temper.Context) -> bool { Some(self.asked_by) == ctx.acting_for() }
```

Check the source before it goes anywhere: `.molten/kernel/<commit>/bin/temper-blood admit apps/tasks/tasks.blood`
prints the policy, the walk from status to status, and what was not reached. "Advisories: None" is what to aim
for. The kernel's README and its construction manual have the rest of the language: timers, messages between
apps, files, calls out.

## A page

A page is one HTML file with everything in it. It includes two things from the shell and gets `molten`:

```html
<link rel="stylesheet" href="/apps/molten/ui/page.css">
<script src="/apps/molten/ui/bridge.js"></script>
<script>
(async () => {
  const me = await molten.ready;   // { viewer: { id, name, role }, people: { id: { name, role } }, forge, app, kind }
  molten.watch("Task", (rows) => draw(rows));   // every Task now, and again whenever one changes, for anybody
})();
</script>
```

It runs in a sandboxed frame and holds no token. Every call goes through the shell as whoever is looking, and the
node decides. `shell/bridge.js` lists what there is, at its top.

### Live for everyone

`molten.watch(record, draw)` is the whole of it. `draw` gets every record as `{ id, fields, pending }`, at once
and again after each change, whoever made it. So a page keeps no state of its own about records: it draws what
it is given. A second person sees a card move because their `draw` ran again.

A move is made with `molten.move`, and `optimistic` says what the record will look like, so the person who made
it sees it at once and everyone else a moment later:

```js
// Dragging a card to a column, or tapping the column's name on the card. `column.move` is start, finish or reopen.
molten.move("Task", row.id, column.move, {}, { optimistic: (f) => ({ ...f, status: column.status }) });

// A move that makes a record takes the id it is to have, and the fields it will have.
molten.move("Task", molten.newId(), "add", { title }, { optimistic: { status: "Todo", title, assignee: null, created: Date.now() } });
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
const asked = await molten.can(["add", "start", "assign"].map((move) => ({ record: "Task", move, input: move === "add" ? { title: "x" } : {} })));
const [mayAdd, mayMove, mayAssign] = asked.map((a) => a.allowed || a.code !== "not_allowed");
```

`not_allowed` means the role does not let them; any other refusal is about one record's state, so the control
stays. This is a courtesy to the person. The policy in the automaton is what holds, and the end-to-end check
tries the moves past the buttons to see that it does.

`me.people` has everyone in the forge by id, which is where an assignee's name and the list to pick one from
come from. Somebody may join later: when a record names an id that is not in it, ask again with `molten.who()`.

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
kind of file with a few differences, all in `apps/tasks/widget.html`:

- `body { background: transparent }` and little padding: the shell draws the tile and its title around it.
- It says how tall it is after each draw: `molten.resize(document.body.offsetHeight)`.
- It shows a few records and says how many more there are. One move at most, the obvious one: tick a task off,
  pick an answer. Everything else is in the app, which the tile's header links to; from inside,
  `molten.navigate({ app: me.app })` goes there.

## Checking it

`node e2e/starters.mjs` runs the three starters from a fresh install in headless browsers: an admin, a
participant on a phone and a viewer, each doing what their role allows while the others watch it arrive, and
trying what it does not. With `MOLTEN_STARTERS_SHOTS=<folder>` it leaves pictures of every screen in the light
and in the dark, on a desktop and on a phone. Write the same for a new app: what a person does, what a second
person then sees, and what the node refuses. Find things by their labels and by `data-` attributes that say what
a thing is (`data-task`, `data-column`), not by how they look.

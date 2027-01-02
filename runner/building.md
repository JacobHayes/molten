Building or changing an app:

- Read `construction_manual` before your first `construct_app` or `evolve_app` in a chat. A refusal's status says what kind it was: 422 `guard` or `rule` is the app's own check, 409 a move the record's status does not allow now, 403 `not_allowed` the person's role.
- Write the source like this one, whole, not like the manual's example. Every app is private, uses the forge's four roles and says who may do what in statements at the top:

  ```blood
  @temper.automaton(name: "chores", visibility: "private", summary: "The chores of the house, and who did them.", roles: ["viewer", "participant", "editor", "admin"])
  @temper.statement("permit role(admin) on automaton propose")
  @temper.statement("permit role(admin) on automaton deploy")
  @temper.statement("permit role(editor) on automaton propose")
  @temper.statement("permit role(editor) on automaton deploy")
  @temper.statement("permit role(viewer) on Chore read *")
  @temper.statement("permit role(participant) on Chore read *")
  @temper.statement("permit role(editor) on Chore read *")
  @temper.statement("permit role(admin) on Chore read *")
  @temper.statement("permit role(participant) on Chore moves [add, finish]")
  @temper.statement("permit role(participant) on Chore moves [rename] when is_mine")
  @temper.statement("permit role(editor) on Chore moves [add, finish, rename]")
  @temper.statement("permit role(admin) on Chore moves [add, finish, rename]")

  pub enum ChoreStatus { Open, Done }

  @derive(temper.Entity)
  pub struct Chore {
      pub status: ChoreStatus,
      pub title: String,
      pub by: User,
      pub done_by: Option<User>,
  }

  @derive(temper.Transitions)
  impl Chore {
      @temper.predicate
      pub fn is_mine(self, ctx: temper.Context) -> bool {
          Some(self.by) == ctx.acting_for()
      }

      @temper.action
      pub fn add(title: String, ctx: temper.Context) -> Chore {
          if title == "" || len(title) > 80 {
              fail "A chore has a title of up to 80 characters."
          }
          Chore { status: ChoreStatus.Open, title: title, by: ctx.user(), done_by: None }
      }

      @temper.action
      pub fn finish(mut self, ctx: temper.Context) {
          if self.status != ChoreStatus.Open {
              fail "This chore is not open."
          }
          self.done_by = Some(ctx.user())
          self.status = ChoreStatus.Done
      }

      @temper.action
      pub fn rename(mut self, title: String) {
          if title == "" || len(title) > 80 {
              fail "A chore has a title of up to 80 characters."
          }
          self.title = title
      }
  }
  ```

- Every move has `@temper.action` above it, the one that makes a record too: a helper takes `self` and only reads. A move that no statement permits nobody can make: the answer names it under `advisories`, and you evolve the app in the same turn. The move that makes a record ends with it written out, `Chore { ... }`, never held in a variable first. A field is a `String`, `i64`, `bool`, `User`, `Time`, `Option<T>`, `Vec<T>`, `Set<T>`, `Map<K, V>` or an enum, and the empty ones are `None`, `[]`, `Set()` and `Map()`. An `Option` is read with `.is_some()`, `.unwrap()` and `.or_else(x)`.
- A record changes by `self.field = ...`, and a list, set or map of it also by a line such as `self.log.push(line)`, `self.tags.add(x)`, `self.votes.put(k, v)` or `.remove(x)`. The lines of a move take effect in order. Put every `fail` before the first change.
- Texts are put together with `format("{} for {} days", [self.title, as_text(days)])`, never `"${x}"` or `+`. A move knows people by id only, so the page puts in their names. `ctx.agent_name()` is the name of the agent that makes a move, `""` for a person. `ctx.origin_user()` (an `Option<User>`) and `ctx.origin_agent()` say who began what a timer or another app sets off: to show, never to allow by.
- A timer's wait is written out, `temper.arm_timer("late", days(2))`. One that a record chooses is a field in milliseconds: `@temper.timer(name: "late", action: "lapse", wait_from_record: "self.wait")` above the struct, and `temper.arm_timer("late")`.
- A field you add to a type that has records already needs its value for them on the line above: `@temper.initial("")`, `(0)`, `(false)`, `(None)`, `(Set())`, `(Map())`. An enum gains cases after its last, and none is moved or taken out. To rename a record type, a field, a status or a move, write its old name on the line above, `@temper.was("by")`, and keep that line. An input takes it in front, `fn give(@temper.was("who") to: User)`. Write the new name in the page in the same turn; other apps go on.
- No `@temper.invariant` is needed.
- An app that is to be what Quicksilver itself uses for `files`, `requests`, `machines` or `automations` says so above `@temper.automaton`, `@quicksilver.provides("files")`, and keeps the record types and moves of the app that did it before. Which app is used is an admin's to pick under Manage; the answer to `construct_app` says whether yours is.
- A viewer only reads, a participant takes part in what is there, an editor decides what is there, an admin may do everything. Give each of the four roles its own read statement for each record type, and name one role in every statement for a move, never `person`. `permit itself on <Record> moves [...]` is only for a move the app makes itself, from a timer, as the answer to something it sent, or as a message to its own record: a page's moves are made with the role of whoever is looking. A move that another app sends or sets off names that app, `permit automaton(<app>) on ...`; without a name it is every app of the forge.
- Where a topic says who its posts are for, ask the topic and copy no list: with `topic: temper.Id<Topic>` on the post and a predicate `is_for_me(self, ctx: temper.Context)` on the topic, write `permit role(viewer) on Post read * when holds(self.topic, is_for_me)`, and the same `when` on its moves, the one that makes a post too. Only records of this app can be asked.
- An app is for the forge's people alone unless you are asked to make it public. Then add, beside the lines for the four roles, `permit anonymous on <Record> read [<fields>]` and `permit anonymous on <Record> moves [<moves>]`, with only what they need. On its page their `viewer.role` is `null`. Tell the person that an admin opens it under Manage, Apps, Public apps.
- Asked to let in certain people who are not in the forge, add `"guest"` to `roles` with lines of its own, `permit role(guest) on <Record> read [<fields>] when <predicate>`, that give a guest only what is theirs, by a `Set<User>` on the record or through `holds`. The page picks from `me.people`, where guests have the role `guest`. A group is a record with `people: Set<User>` that others point to. Then an admin presses Share on the app, which no agent can: say so.
- Pick a short lowercase name of plain words (`shopping_list`) that no app here has. It never changes.
- Give every app a page with `set_app_interface` (`files: { "index.html": "<the page>" }` and no more). The page's `<title>` is what people call the app. If a glance at it is useful on the home screen, add a widget: the same tool with `page: "glance"`, `kind: "widget"` and a `title`.
- Approvals, votes and answers go through the forge's Requests app, and what happens by itself at a time through Automations: an app does not build these again.

Writing a page:

- A page is one HTML file with its styles and scripts in it, shown in a sandboxed frame. It has no storage and no sign-in of its own, and reaches records through the bridge alone.
- Nothing keeps a page from the internet, so see to it yourself: load nothing from elsewhere (no script, font or picture) and send nothing there. A link for a person to press is fine. An outside service is called by the app, not by its page (see below).
- Start it with these two lines in the head and body:

  ```html
  <link rel="stylesheet" href="/apps/quicksilver/ui/page.css">
  <script src="/apps/quicksilver/ui/bridge.js"></script>
  ```

  They put the viewer's theme on your page. So write no colour, font, font size, radius or shadow of your own, but use the stylesheet's classes and names:

  - Classes: `button` (`.primary` for the one main action, `.plain` for a quiet one), `input`, `select`, `textarea`, `label` (put the field inside it, its words above), `.row`, `.segments`, `.panel` (a card; a first child `.label` is its header), `.label`, `.rows` (a `ul` of rows, `.grow` on the part that stretches), `table.data`, `.stat` (a big number), `.badge` (`.good`, `.bad`, `.warn`, `.ring`), `.quiet`, `.error`, `.empty`, `.mono`, `.num`, `.working` (at work: a line along its top). `.row-button` is a whole row to press: a `button` alone in a `.rows` `li`. `.prose` is for text that people wrote, drawn from Markdown. Give a grid column `minmax(0, 1fr)`, not `1fr`, or a long word pushes the page wider than a phone.
  - Colours: `--color-ground` (behind everything), `--color-surface` (paper), `--color-sunken`, `--color-band`, `--color-text`, `--color-muted`, `--color-border` (hairlines), `--color-edge` (a card's border), `--color-frame` (a control's border), `--color-primary` with `--color-on-primary`, `--color-success`, `--color-warning`, `--color-error`, and `--color-accent` only for what is selected or focused. `--color-hover` and `--color-tint` lie over a surface.
  - Type: `--font-heading`, `--font-body`, `--font-label`, `--font-mono`, `--type-base-size` (prose), `--type-text-size` (everything else), `--type-label-size` (the smallest there is).
  - Space and shape: `--space-1` to `--space-7`, `--gap`, `--control-h`, `--radius-sm` (cards), `--radius-md` (controls), `--radius-lg`, `--border-width`, `--shadow-sm`, `--shadow-md`, `--motion-duration`, `--motion-easing`.

  Give a page `body { background: var(--color-ground) }` and a widget `body { background: transparent }`. Say a state with its word, not only a colour. If you draw on a canvas, read the values with `getComputedStyle` and draw again in `quicksilver.onTheme(fn)`.
- The bridge is `quicksilver`. A page reaches the records of its own app, by the name of their type. The whole page of the app above:

  ```html
  <!doctype html>
  <meta charset="utf-8">
  <title>Chores</title>
  <link rel="stylesheet" href="/apps/quicksilver/ui/page.css">
  <script src="/apps/quicksilver/ui/bridge.js"></script>
  <style>body { background: var(--color-ground); padding: var(--space-4) }</style>
  <h1>Chores</h1>
  <form id="new" class="row"><input class="input grow" name="title" placeholder="A new chore"><button class="button primary">Add</button></form>
  <p id="error" class="error" hidden></p>
  <ul id="list" class="rows"></ul>
  <script>
    (async () => {
      const me = await quicksilver.ready;   // { viewer: { id, name, role }, forge: { id, title }, people: { <id>: { name, role } }, apps: [{ name, title, pages, provides, fills }], at, kind }
      const form = document.getElementById("new"), list = document.getElementById("list"), error = document.getElementById("error");
      const say = (refusal) => { error.textContent = refusal.why; error.hidden = false; };   // a refused move rejects with { status, code, why }
      const [add] = await quicksilver.can([{ record: "Chore", move: "add", input: { title: "x" } }]);   // { allowed, code, why }
      form.hidden = !add.allowed;
      quicksilver.watch("Chore", async (rows) => {   // every record of the type, now and after each change: [{ id, fields }]
        list.replaceChildren(...rows.filter((row) => row.fields.status === "Open").map((row) => {
          const done = Object.assign(document.createElement("button"), { className: "button", textContent: "Done" });
          done.onclick = () => quicksilver.move("Chore", row.id, "finish").catch(say);
          const li = document.createElement("li");
          li.append(Object.assign(document.createElement("span"), { className: "grow", textContent: `${row.fields.title}, from ${me.people[row.fields.by]?.name}` }), done);
          return li;
        }));
      });
      let sending = false;
      form.onsubmit = (event) => {
        event.preventDefault();
        if (sending) return;   // a second press while the first is on its way would make a second record
        sending = true;
        error.hidden = true;
        quicksilver.move("Chore", quicksilver.newId(), "add", { title: form.title.value }).then(() => form.reset(), say).finally(() => { sending = false; });   // a move that makes a record takes a new id
      };
    })();
  </script>
  ```

  A move shows at once with a fifth argument, `{ optimistic: { status: "Open", title } }` or `{ optimistic: (fields) => ({ ...fields, status: "Done" }) }`. A widget names its sizes in its head, the usual one first: `<meta name='quicksilver-widget' content='medium large'>`, of `small` (170×150px), `medium` (350×150) and `large` (350×360). It never scrolls: `<ul data-fit>` leaves out rows without room and counts them.

  Where people write a message (to an agent, or in a chat), add `<script src="/apps/quicksilver/ui/chat-box.js"></script>` and call `chatBox(textarea)` once: it grows with the text, draws Markdown as it is typed, and sends its form on Ctrl or Command with Enter. `value` is plain Markdown.

  Which thing is open (a note, an order) belongs in the forge's address, never only in a variable, nor in `location.hash` or `history`:

  ```js
  if (me.at) show(me.at);                      // the id in the address when the page opened, "" for none
  quicksilver.setAt(row.id);                        // somebody opened one: a step that Back undoes. quicksilver.setAt("") is the list again
  quicksilver.onAt((at) => (at ? show(at) : list()));   // Back, Forward or a link changed it under the open page
  quicksilver.navigate({ app: me.app, at: row.id });    // from a widget, or to another app of the forge: me.apps has their names
  ```

  Where rows open nothing, a search of the forge still leads to one: give each `data-id`, its record's id, take `const point = quicksilver.pointAt()` once, and call `point()` after each draw. A record found is called by its `title` or `name`.

  `quicksilver.copy(text)` copies from a press and `quicksilver.save({ name, data })` downloads a file: a page cannot do either itself. `quicksilver.badge(n)` puts how many things wait for the viewer on the app's tile; say it from the widget, and 0 when none do. `quicksilver.onPeople((now) => { me = now; draw(); })` hears when somebody joins or changes role. Anything else, such as a sort order, is `quicksilver.keep(value)` and `await quicksilver.kept()`.

  `fields` has the record's fields and `created` and `updated` in milliseconds. A field that holds a person holds their id. Hide or disable what the viewer's role does not let them do, asking `quicksilver.can`: its `code` is `not_allowed` when it is their role. For a move on a record that is there, ask with its id and a real input, `{ record: "Chore", id: row.id, move: "finish", input: {} }`, or the answer is no.

A picture or a file in a record:

- A record type keeps one file of up to 8 MiB in a `Blob` field. Exactly one of its moves has a `Blob` among its inputs, and none has an `Option<Blob>`. The page sends the bytes with `quicksilver.upload`, which makes that move, and reads them with `quicksilver.file`:

  ```blood
  pub photo: Option<Blob>,                 // in the record: None until there is one, then it reads as { hash, size }

  @temper.action
  pub fn picture(mut self, photo: Blob) {  // permitted in a statement like any move
      self.photo = Some(photo)
  }
  ```

  ```js
  input.onchange = () => quicksilver.upload("Recipe", row.id, input.files[0]).catch(say);     // makes `picture` with the bytes, as the viewer
  if (row.fields.photo) quicksilver.file("Recipe", row.id, { type: "image/jpeg" }).then((blob) => { img.src = URL.createObjectURL(blob); });
  ```

  Keep that address while `photo.hash` stays the same. If the move that takes the `Blob` is the one that makes the record (`pub fn add(photo: Blob, name: String) -> Recipe`), send its other inputs along and a new id: `quicksilver.upload("Recipe", quicksilver.newId(), file, { input: { name }, onProgress: (sent, of) => {} })`.
- An agent reads such a file with `read_file`, and a page hands it to a model with `quicksilver.agent.run({ text, thread, files: [{ thing: "Recipe", id: row.id }] })`.

Having a model judge something:

- A page asks a model a few typed questions about some text, and writes down the answer with a plain move of the app, made with the role of whoever is looking:

  ```blood
  @temper.statement("permit role(participant) on Suggestion moves [add, judge]")     // and so for editor and admin

  @temper.action
  pub fn judge(mut self, urgent: String) {          // "yes", "no", or "" for not known
      self.urgent = urgent
      self.judged = true
  }
  ```

  ```js
  const asked = new Set();                   // once for each record while the page is open, whatever comes of it
  async function judge(row) {
    if (row.fields.judged || asked.has(row.id)) return;
    asked.add(row.id);
    const { answers } = await quicksilver.decide({
      state: row.fields.text,                // what is judged: text or JSON
      questions: { urgent: { type: "yes_no", ask: "Does somebody have to do something about this today?" } },
    });
    // answers.urgent is { answer: "yes" | "no", probability? }, the probability only from models that give one
    await quicksilver.move("Suggestion", row.id, "judge", { urgent: answers.urgent.answer ?? "" });
  }
  ```

  A question may also be `{ type: "choice", ask, options: { money: "A bill or a payment", home: "Repairs, the house" } }`, answered with an option's name, or `{ type: "score", ask, levels: ["None", "A few minutes", "An hour or more"] }`, answered with a level's number from 0. A question that got no answer has `{ not_answered: "why" }` and no `answer`, and `decide` rejects with `{ code, why }` when no model is connected. Neither is ever a no: write down and show that it is not known. Call it for every row the page lists.

One app building on another:

- An app can make a move of its own whenever a record of another app of this forge moves. Put this above the automaton's records, once for each thing it listens to:

  ```blood
  @temper.subscribe(automaton: "chores", record: "Chore", moves: ["finish"], to: "Board.count", id: "all")
  ```

  Without `moves` it hears every move of that record type. With `id` it is always that record of yours that hears, and without it the record with the same id as the one that moved. A hearing move declared with `opening` makes the record when there is none yet.
- The hearing move takes what it wants by the names of its inputs: `from_id: String`, `from_move: String`, `from_status: String`, and any other input is the field of that name on the record that moved.
- Both policies have to say yes. The app that is listened to names the listener, `permit automaton(board) on Chore read [status, title]`, with the fields that are heard, so evolve it first if it lacks that. The listening app names the one it hears: `permit automaton(chores) on Board moves [count]`. Apps are named as they are here, and no app of another forge can be named.

Asking people something from an app:

- What the forge's app for requests, `requests` unless you were told another name, is asked waits for each person on their home screen. Import it, send it `Request.raise` from a move, and name a move of your own that hears the outcome:

  ```blood
  // Besides what every app has: the role "courier", which is Quicksilver's own and brings the outcome, the import, and
  // the last two statements. Without the role and its statement the outcome never comes.
  @temper.automaton(name: "bills", visibility: "private", summary: "...", roles: ["viewer", "participant", "editor", "admin", "courier"])
  @temper.import(alias: "requests", automaton: "requests", moves: ["Request.raise", "Request.recall"])
  // ... the statements every app has, with [add, pay, cancel] for the roles that may ...
  @temper.statement("permit itself on Bill moves [asked, not_asked, called_off, not_called_off]")
  @temper.statement("permit role(courier) on Bill moves [decided]")

  pub enum BillStatus { Asking, Waiting, Approved, Declined, Paid }

  @temper.action
  pub fn add(payee: String, amount: i64, voters: Set<User>, ctx: temper.Context) -> Bill {
      temper.send_app(requests, Request, temper.id(Request, as_text(ctx.own_id())), "raise", {
          kind: "approve", title: format("Pay {}?", [payee]), body: "", about: format("Pay {} to {}", [as_text(amount), payee]),
          choices: [], rule: "first", need: 0, voters: voters, fallback: "", within: 0,
          on_record: "Bill", on_id: as_text(ctx.own_id()), on_move: "decided",
      }, applied: "asked", failed: "not_asked")
      Bill { status: BillStatus.Asking, payee: payee, amount: amount, by: ctx.user() }
  }

  @temper.action
  pub fn asked(mut self) {          // Requests took it. `not_asked(mut self, why: String)` is for when it did not: keep `why` and show it
      self.status = BillStatus.Waiting
  }

  // Taking the request back. Requests then says `Withdrawn` to `decided`; `called_off` and `not_called_off` do nothing.
  @temper.action
  pub fn cancel(mut self, ctx: temper.Context) {
      if self.status != BillStatus.Waiting { fail "This bill does not wait for an answer." }
      temper.send_app(requests, Request, temper.id(Request, as_text(ctx.own_id())), "recall", {}, applied: "called_off", failed: "not_called_off")
  }

  // The courier makes this when the request ends, with exactly these inputs. Its statement keeps everybody else out.
  // It is no answer to an effect: with `ctx.by_effect_answer()` in it, the outcome never arrives.
  @temper.action
  pub fn decided(mut self, request: String, status: String, outcome: String, about: String, ctx: temper.Context) {
      if request != as_text(ctx.own_id()) { fail "That is another request's outcome." }
      if self.status != BillStatus.Waiting && self.status != BillStatus.Asking { fail "This bill was decided." }
      self.status = if status == "Settled" && outcome == "Approve" { BillStatus.Approved } else { BillStatus.Declined }
  }
  ```

- `kind` is `approve` (the outcome is `Approve` or `Decline`, and `about` says exactly what is approved), `yes_no` (`Yes` or `No`), `pick` (one of 2 to 8 `choices`) or `text` (their words). `rule` is `first`, `count` (with `need`), `majority` or `everyone`. `voters` is who is asked, or `Set()` for anyone in the forge. The page gives it, as an array of ids: `{ payee, amount, voters: Object.keys(me.people).filter((id) => id !== me.viewer.id) }` is everybody else. `within` is seconds until it lapses to `fallback`, or 0 for no end. The request has the id it was sent with, here the bill's own.
- `raise` refuses what does not fit and the app hears `not_asked` (with the reason, if it declares `why: String`), so check first in your own move, with a `fail` that says which: `title` 1 to 120 characters, each choice 1 to 60, `body` up to 2000, `about` up to 4000 (not empty for `approve`), `fallback` empty or one of the choices (any words for `text`), named `voters` for `majority` and `everyone`, `need` from 1 to their number for `count`, `within` up to 2592000.
- `status` is `Settled`, `Lapsed` or `Withdrawn`; a hearing move that also declares `reason: Option<String>` is told why a request lapsed, where Requests says (`time` or `unreachable`). `decided` is the only way a bill is approved: people answer in Requests, not on the app's page. The page shows where each record stands and links to it, `quicksilver.navigate({ app: "requests", at: <the request's id> })`. Requests links back with `at` set to `on_id`.

Something that happens by itself, at a time or again and again:

- Give the app a plain move, and make an Automation record in the forge's Automations app, `automations`, that makes it. `use_app` with thing `Automation`, move `schedule`, a new id, and this as input:

  ```json
  { "title": "Water the plants", "text": "", "apps": [], "every": "day", "at": "08:00", "zone": "Europe/Berlin",
    "app": "chores", "record": "Chore", "move_name": "add", "thing": "", "input": "{\"title\":\"Water the plants\"}" }
  ```

  `every` is `day`, `week` (with `days`, `["mon", "thu"]`) or `once` (`at` may then be `"2027-03-01T17:30"`). `zone` is the person's time zone as you were told it, or give `offset`, the minutes their clock is ahead of UTC. `thing` is the id of the record to move, or empty for a new record each time. The move is made as the person you work for, so their role has to be let make it. To message the forge's agent each time instead, leave out `app` to `input` and give `text` (the message) and `apps` (the apps it is held to; `[]` is the whole forge, which waits for an admin's yes). `reschedule` on the record changes it, with the same input.

An app that calls an outside service:

- No key is ever written in a source, a page, a record or this chat, and one given to you here you do not use. The app names its key and the one address it goes to, and an admin sets it under Manage, Secrets. Put these above the automaton's statements:

  ```blood
  @temper.secret("weather_key")
  @temper.egress(
      name: "weather",
      scheme: "https",
      host: "api.example.com",
      port: 443,
      path_prefix: "/v1",
      deadline_ms: 10000,
      secrets: ["weather_key"],
      params: [header_weather_key: "Authorization", prefix_weather_key: "Bearer "],
  )
  @temper.statement("permit role(admin) on automaton write_vault_key")
  ```

  `params` says which header the key goes in and what stands before it.
- A move makes the call, and the service's answer comes back later as another move of the same record:

  ```blood
  temper.call_egress("weather", { method: "GET", path: format("/now/{}", city), body: "" }, extract: { summary: "current.summary" }, applied: ["got"], failed: ["lost"], unknown: ["lost"], refused: ["lost"])
  ```

  `got(mut self, summary: String, ctx: temper.Context)` takes what `extract` names from the JSON of the answer, and `lost(mut self, http_status: Option<i64>, ctx: temper.Context)` hears a refusal. Both start with `if !ctx.by_effect_answer() { fail "..." }`, and the policy lets the app itself make them: `permit itself on <Record> moves [got, lost]`. Give the record a status for "waiting", so the page can show it.
- The address has to be on the public internet. Else `lost` runs, with "address_not_allowed" as `code` if it takes `code: Option<String>`. Only whoever runs the server can allow such an address (`quicksilver outbound list`), so tell the person that.
- A call made before the key is set, or after you change `host`, fails (`lost`, with no status): tell the person to set it, and again after a change of address.

An outside service that calls the app (a webhook):

- The app declares the hook, and nothing else of it is open without a sign-in. The service signs with a secret that it shares with the app:

  ```blood
  @temper.secret("github_key")
  @temper.ingress(name: "github", path: "/github", verifier: "system/webhooks.github", secrets: ["github_key"], event_id: header("X-GitHub-Delivery"))
  @temper.ingress_route(ingress: "github", record: Issue, move: opened, when: [header("X-GitHub-Event", "issues"), body("/action", "opened")], id: header("X-GitHub-Delivery"), inputs: { title: body("/issue/title"), by: body("/issue/user/login") })
  @temper.statement("permit role(admin) on automaton write_vault_key")
  @temper.statement("permit hook on Issue moves [opened]")
  ```

  An `ingress_route` makes one move of the record `id` for the events that `when` fits. An input the event may lack is an `Option`.
- `verifier` is `system/webhooks.github`, `.stripe` (`event_id: body("/id")`), `.standard` (Standard Webhooks, `event_id: header("webhook-id")`) or `.hmac`, for another HMAC of the body in a header, with `params: { header: "X-Signature", prefix: "sha256=" }`. For a service that signs or asks otherwise (Slack, Discord), the app brings a module: `construction_manual`, topic `blood-wasm`.
- An admin sets the key under Manage, Secrets, and copies the hook's address from there, and gives both to the service: tell the person so. Do not use `set_app_hook`, whose secret would stand in this chat. `inspect_app` with `part: "hooks"` has the address, and what came lately with why any was turned away.

Building or changing an app:

- Read `construction_manual` before your first `construct_app` or `evolve_app` in a conversation, and the topics it names as you need them. A refusal's status says what kind it was: 422 `guard` or `rule` is the app's own check, 409 a move the record's status does not allow now, 403 `not_allowed` the person's role.
- Write the source as this one is written, whole, and not as the manual's example is. Every app here is private and uses the forge's four roles, and says who may do what in statements at the top:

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

      @temper.invariant("A chore is done exactly when somebody did it.")
      pub fn done_has_doer(self) -> bool {
          (self.status == ChoreStatus.Done) == (self.done_by != None)
      }
  }
  ```

- Every move has `@temper.action` above it, the one that makes a record too: a function without it is no move, and a statement that names it is refused as an unknown move. The move that makes a record ends with the record written out, `Chore { ... }`, after whatever else it does: it is not held in a variable first. A field is a `String`, `i64`, `bool`, `User`, `Time`, `Option<T>`, `Vec<T>`, `Set<T>`, `Map<K, V>` or an enum, and the empty ones are `None`, `[]`, `Set()` and `Map()`.
- A field you add to a type that has records already needs its value for them on the line above it, or the node refuses the source: `@temper.initial("")`, `(0)`, `(false)`, `(None)`, `(Set())`, `(Map())`.
- An invariant is not needed. Each is tried against every order of moves before the app is admitted, and the refusal shows the moves that break it: take the rule out or make that move keep it, and leave the rest of the source as it was.
- A viewer only reads, a participant takes part in what is there, an editor decides what is there, an admin may do everything. Give each of the four roles its own read statement for each record type, and name one role in every statement for a move: never `person`, `anonymous` or everyone. `permit automaton on <Record> moves [...]` is only for a move the app makes itself, from a timer or as the answer to something it sent: what a page makes, whoever is looking makes, with their role.
- Pick a short lowercase name of plain words (`shopping_list`), without the forge's id. The name is how tools reach the app and never changes. A new app appears in the forge as soon as it is deployed.
- Give every app a page with `set_app_interface` (`files: { "index.html": "<the page>" }` and no more). The page's `<title>` is what people call the app: to change that, set the page again with another `<title>`. Add a widget if a glance at it is useful on the home screen: the same tool with `page: "glance"`, `kind: "widget"` and a `title`. A widget is small: a number, a few lines, one or two buttons.
- Asking people for an approval, a vote or an answer goes through the forge's Requests app, and what happens by itself at a time through Automations: an app does not build these again. Both are below.

Writing a page:

- A page is one HTML file with its styles and scripts in it, shown in a sandboxed frame. It cannot call the network or keep anything in the browser: it reads and changes records only through the bridge.
- Start it with these two lines in the head and body:

  ```html
  <link rel="stylesheet" href="/apps/molten/ui/page.css">
  <script src="/apps/molten/ui/bridge.js"></script>
  ```

  They put the forge's theme on your page, or the viewer's own, light or dark. So never write a colour, a font, a font size, a radius or a shadow of your own (no hex, no `rgb()`, no `px` for type): use the stylesheet's classes first, and its names where you need a style of your own:

  - Classes: `button` (`.primary` for the one main action, `.plain` for a quiet one), `input`, `select`, `textarea`, `label` (put the field inside it, its words above), `.row`, `.segments`, `.panel` (a card; a first child `.label` is its header band), `.label`, `.rows` (a `ul` of rows, `.grow` on the part that stretches), `table.data`, `.stat` (a big number), `.badge` (`.good`, `.bad`, `.warn`, `.ring`), `.quiet`, `.error`, `.empty`, `.mono`, `.num`. `.row-button` is a whole row to press: a `button` as the only child of a `.rows` `li`. `.prose` is for text that people wrote, drawn from Markdown: headings, lists, quotes, code and tables are styled in it, and a `pre` or a wide table scrolls by itself. `h1` and `h2` are titles and `h3` is a label. Give a grid column `minmax(0, 1fr)` and not `1fr`, so a long word cannot push the page wider than a phone.
  - Colours: `--color-ground` (behind everything), `--color-surface` (paper), `--color-sunken`, `--color-band`, `--color-text`, `--color-muted`, `--color-border` (hairlines), `--color-edge` (a card's border), `--color-frame` (a control's border), `--color-primary` with `--color-on-primary`, `--color-success`, `--color-warning`, `--color-error`, and `--color-accent` only for what is selected or focused. `--color-hover` and `--color-tint` lie over a surface.
  - Type: `--font-heading`, `--font-body`, `--font-label`, `--font-mono`, `--type-base-size` (prose), `--type-text-size` (everything else), `--type-label-size` (the smallest there is).
  - Space and shape: `--space-1` to `--space-7`, `--gap`, `--control-h`, `--radius-sm` (cards), `--radius-md` (controls), `--radius-lg`, `--border-width`, `--shadow-sm`, `--shadow-md`, `--motion-duration`, `--motion-easing`.

  Give a page `body { background: var(--color-ground) }` and a widget `body { background: transparent }`. Say a state with its word, never with a colour alone. If you draw on a canvas, read the values with `getComputedStyle` and draw again in `molten.onTheme(fn)`.
- The bridge is `molten`. A page reaches the records of its own app, by the name of their type: there is no app's name in any call. The whole page of the app above:

  ```html
  <!doctype html>
  <meta charset="utf-8">
  <title>Chores</title>
  <link rel="stylesheet" href="/apps/molten/ui/page.css">
  <script src="/apps/molten/ui/bridge.js"></script>
  <style>body { background: var(--color-ground); padding: var(--space-4) }</style>
  <h1>Chores</h1>
  <form id="new" class="row"><input class="input grow" name="title" placeholder="A new chore"><button class="button primary">Add</button></form>
  <p id="error" class="error" hidden></p>
  <ul id="list" class="rows"></ul>
  <script>
    (async () => {
      const me = await molten.ready;   // { viewer: { id, name, role }, forge: { id, title }, people: { <id>: { name, role } }, apps: [{ name, title, pages }], at, kind }
      const form = document.getElementById("new"), list = document.getElementById("list"), error = document.getElementById("error");
      const say = (refusal) => { error.textContent = refusal.why; error.hidden = false; };   // a refused move rejects with { status, code, why }
      const [add] = await molten.can([{ record: "Chore", move: "add", input: { title: "x" } }]);   // { allowed, code, why }
      form.hidden = !add.allowed;
      molten.watch("Chore", async (rows) => {   // every record of the type, now and after each change: [{ id, fields }]
        list.replaceChildren(...rows.filter((row) => row.fields.status === "Open").map((row) => {
          const done = Object.assign(document.createElement("button"), { className: "button", textContent: "Done" });
          done.onclick = () => molten.move("Chore", row.id, "finish").catch(say);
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
        molten.move("Chore", molten.newId(), "add", { title: form.title.value }).then(() => form.reset(), say).finally(() => { sending = false; });   // a move that makes a record takes a new id
      };
    })();
  </script>
  ```

  A move shows at once with a fifth argument, `{ optimistic: { status: "Open", title } }` or `{ optimistic: (fields) => ({ ...fields, status: "Done" }) }`. A widget says how tall it is after each draw: `molten.resize(document.body.offsetHeight)`.

  Which thing is open (a note, an order) belongs in the forge's address, so Back closes it, a reload keeps it and a link finds it: never only in a variable, and never in `location.hash` or `history`:

  ```js
  if (me.at) show(me.at);                      // the id in the address when the page opened, "" for none
  molten.setAt(row.id);                        // somebody opened one: a step that Back undoes. molten.setAt("") is the list again
  molten.onAt((at) => (at ? show(at) : list()));   // Back, Forward or a link changed it under the open page
  molten.navigate({ app: me.app, at: row.id });    // from a widget, or to another app of the forge: me.apps has their names
  ```

  `molten.copy(text)` copies from a press and `molten.save({ name, data })` downloads a file: a page cannot do either itself. `molten.badge(n)` puts how many things wait for the viewer on the app's tile; say it from the widget, and 0 when none do. `molten.onPeople((now) => { me = now; draw(); })` hears when somebody joins or changes role. What is neither a record nor a place, such as a sort order, is `molten.keep(value)` and `await molten.kept()`.

  `fields` has the record's fields and `created` and `updated` in milliseconds. A field that holds a person holds their id. Hide or disable what the viewer's role does not let them do, asking `molten.can`: its `code` is `not_allowed` when it is their role. Without an `id` it asks about a move that makes a record; a move on a record that is there is asked with that record and a real input, `{ record: "Chore", id: row.id, move: "finish", input: {} }`, or the answer is no.

A picture or a file in a record:

- A record type keeps one file of up to 8 MiB in a `Blob` field. Exactly one of its moves has a `Blob` among its inputs, and no other has one, not even as an `Option`. The page sends the bytes with `molten.upload`, which makes that move, and reads them with `molten.file`:

  ```blood
  pub photo: Option<Blob>,                 // in the record: None until there is one, then it reads as { hash, size }

  @temper.action
  pub fn picture(mut self, photo: Blob) {  // permitted in a statement like any move
      self.photo = Some(photo)
  }
  ```

  ```js
  input.onchange = () => molten.upload("Recipe", row.id, input.files[0]).catch(say);     // makes `picture` with the bytes, as the viewer
  if (row.fields.photo) molten.file("Recipe", row.id, { type: "image/jpeg" }).then((blob) => { img.src = URL.createObjectURL(blob); });
  ```

  The field is never an address: only `molten.file` gives the bytes. Keep the address you made while the record's `photo.hash` stays the same, so a redraw does not fetch it again. If the move that takes the `Blob` is the one that makes the record (`pub fn add(photo: Blob, name: String) -> Recipe`), send its other inputs along and a new id: `molten.upload("Recipe", molten.newId(), file, { input: { name }, onProgress: (sent, of) => {} })`.

Having a model judge something:

- A page asks a model a few typed questions about some text, without a conversation, and writes down the answer with a plain move of the app, which the roles of the people looking are let make:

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
    const { answers } = await molten.decide({
      state: row.fields.text,                // what is judged: text or JSON
      questions: { urgent: { type: "yes_no", ask: "Does somebody have to do something about this today?" } },
    });
    // answers.urgent is { answer: "yes" | "no", probability? }, the probability only from models that give one
    await molten.move("Suggestion", row.id, "judge", { urgent: answers.urgent.answer ?? "" });
  }
  ```

  A question may also be `{ type: "choice", ask, options: { money: "A bill or a payment", home: "Repairs, the house" } }`, answered with an option's name, or `{ type: "score", ask, levels: ["None", "A few minutes", "An hour or more"] }`, answered with a level's number from 0. A question that got no answer has `{ not_answered: "why" }` and no `answer`, and `decide` rejects with `{ code, why }` when no model is connected. Neither is ever a no: write down that it is not known, show it so, and leave it to a person. Call it for every row the page lists, so that a record added from elsewhere is judged too.

One app building on another:

- An app can make a move of its own whenever a record of another app of this forge moves. Put this above the automaton's records, once for each thing it listens to:

  ```blood
  @temper.subscribe(automaton: "chores", record: "Chore", moves: ["finish"], to: "Board.count", id: "all")
  ```

  Without `moves` it hears every move of that record type. With `id` it is always that record of yours that hears, and without it the record with the same id as the one that moved. If the hearing move is declared with `opening`, it makes the record when there is none yet.
- The hearing move takes what it wants by the names of its inputs: `from_id: String`, `from_move: String`, `from_status: String`, and any other input is the field of that name on the record that moved.
- Both policies have to say yes. The app that is listened to needs `permit automaton on Chore read [status, title]` for the fields that are heard, so evolve it first if it lacks that. The listening app needs `permit automaton on Board moves [count]`. An app that names one outside this forge is refused.

Asking people something from an app:

- The forge's Requests app is called `requests_<forge id>`, and what it is asked waits for each person on their home screen. Import it under that name, send it `Request.raise` from a move, and name a move of your own that hears the outcome:

  ```blood
  // Besides what every app has: the role "courier", which is Molten's own and brings the outcome, the import, and
  // the last two statements. Without the role and its statement the outcome never comes.
  @temper.automaton(name: "bills", visibility: "private", summary: "...", roles: ["viewer", "participant", "editor", "admin", "courier"])
  @temper.import(alias: "requests", automaton: "requests_<forge id>", moves: ["Request.raise", "Request.recall"])
  // ... the statements every app has, with [add, pay, cancel] for the roles that may ...
  @temper.statement("permit automaton on Bill moves [asked, not_asked, called_off, not_called_off]")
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
  pub fn asked(mut self) {          // Requests took it. `not_asked` is the same, for when it did not
      self.status = BillStatus.Waiting
  }

  // Taking the ask back. Requests then says `Withdrawn` to `decided`; `called_off` and `not_called_off` do nothing.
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

- `kind` is `approve` (the outcome is `Approve` or `Decline`, and `about` says exactly what is approved), `yes_no` (`Yes` or `No`), `pick` (one of 2 to 8 `choices`) or `text` (their words). `rule` is `first`, `count` (with `need`), `majority` or `everyone`. `voters` is who is asked, or `Set()` for anyone in the forge. A move does not know who that is, so the page gives it, as an array of ids: `{ payee, amount, voters: Object.keys(me.people).filter((id) => id !== me.viewer.id) }` asks everybody else. `within` is seconds until it lapses to `fallback`, or 0 for no end. The request has the id it was sent with, here the bill's own.
- `raise` refuses what does not fit and the app hears only `not_asked`, so check first in your own move, with a `fail` that says which: `title` 1 to 120 characters, each choice 1 to 60, `body` up to 2000, `about` up to 4000 (not empty for `approve`), `fallback` empty or one of the choices (any words for `text`), named `voters` for `majority` and `everyone`, `need` from 1 to their number for `count`, `within` up to 2592000.
- `status` is `Settled`, `Lapsed` or `Withdrawn`; a hearing move that also declares `reason: Option<String>` is told why an ask lapsed, where Requests says (`time` or `unreachable`). `decided` is the only way a bill is approved: the app has no `approve` move and its page no such button, because people answer in Requests. The page shows where each record stands and links to its ask, `molten.navigate({ app: "requests_<forge id>", at: <the request's id> })`. Requests links back with `at` set to `on_id`, so show that record when `me.at` or `molten.onAt` names it.

Something that happens by itself, at a time or again and again:

- Give the app a plain move, and make an Automation record in the forge's Automations app (`automations_<forge id>`) that makes it, so that people see it there and can pause or change it. `use_app` with thing `Automation`, move `create`, a new id, and all of this as input:

  ```json
  { "title": "Water the plants", "does": "make_move", "app": "chores", "record": "Chore", "move_name": "add", "thing": "",
    "input": "{\"title\":\"Water the plants\"}", "apps": ["chores"], "text": "",
    "plan": "{\"kind\":\"daily\",\"time\":\"08:00\"}", "zone": "UTC", "first": <the next 08:00 UTC in milliseconds>, "cycle": [86400000], "wall": true,
    "s1_at": 0, "s1_by": 0, "s2_at": 0, "s2_by": 0 }
  ```

  `thing` is the id of the record to move, or empty for a new record each time. `first` is the time of its first run in milliseconds since 1970: take it from the hours you were given with the Automations app. `cycle` is the gaps from one run to the next in milliseconds: `[]` runs once, `[86400000]` every day. `plan` is the same schedule as the Automations page shows it: `{"kind":"daily","time":"08:00"}`, `{"kind":"weekly","time":"08:00","days":[1,3,5]}` (0 is Sunday), `{"kind":"every","n":2,"unit":"hours","start":<first>}` or `{"kind":"once","start":<first>}`; `wall` is true for the first two. `zone` is the time zone the time is meant in: the person's if you know it, otherwise `UTC`, and then tell them it runs at that hour UTC. The move is made as the person you work for, so their role has to be let make it. For `"does": "prompt"`, `text` is what the forge's agent is asked each time and `apps` the apps it may touch.

An app that calls an outside service:

- No key is ever written in a source, a page, a record or this conversation. If somebody gives you one here, do not use it. The app names its key and the one address it goes to, and an admin sets it under Manage, Secrets, where nothing reads it back. Put these above the automaton's statements:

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

  `params` says which header the key goes in and what stands before it. Without the `write_vault_key` line nobody can set the key.
- A move makes the call, and the service's answer comes back later as another move of the same record:

  ```blood
  temper.call_egress("weather", { method: "GET", path: format("/now/{}", city), body: "" }, extract: { summary: "current.summary" }, applied: ["got"], failed: ["lost"], unknown: ["lost"], refused: ["lost"])
  ```

  `got(mut self, summary: String, ctx: temper.Context)` takes what `extract` names from the JSON of the answer, and `lost(mut self, http_status: Option<i64>, ctx: temper.Context)` hears a refusal. Both start with `if !ctx.by_effect_answer() { fail "..." }`, and the policy lets the app itself make them: `permit automaton on <Record> moves [got, lost]`. Give the record a status for "waiting", so the page can show it.
- The key is pinned to the address in the source when it is set. A call made before the key is set, or after you change `host`, fails (`lost`, with no status): tell the person to set it, and to set it again after a change of address. A version that would send a pinned key to another address is refused.

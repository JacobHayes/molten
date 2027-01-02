// The Quicksilver page bridge: what an app's page or widget talks to its records through.
//
//   <script src="/apps/quicksilver/ui/bridge.js"></script>
//   const me = await quicksilver.ready;                         // { viewer: { id, name, role }, app, page, at, forge, people, apps, kind }
//                                                          // kind: "page", "widget", "chat", "inbox", "home", or "embed" inside another page
//
// A widget has a size, which the home screen says and may change: "small", "medium" or "large", among those that its page is made
// for (<meta name="quicksilver-widget" content="medium large">). It never scrolls:
//   :root[data-size="small"] .when { display: none; }           // the size is on the page's root, from its first paint
//   <ul data-fit>                                               // rows that have no room are left out, and "3 more" says so
//   quicksilver.size; quicksilver.onSize((size) => draw());     // only for what CSS and data-fit do not do
//
//   const stop = quicksilver.watch("Chore", (rows) => draw(rows)); // every record of a type, and again on each change
//   await quicksilver.move("Chore", id, "finish", {}, { optimistic: (f) => ({ ...f, status: "Done" }) });
//   const [add] = await quicksilver.can([{ record: "Chore", move: "add", input: { title: "x" } }]);
//   await quicksilver.agent.run({ text: "Sort these by who is free", thread: "main" });   // a model run: docs/model-runs.md
//   quicksilver.agent.watch("main", (runs) => draw(runs));      // and quicksilver.agent.stop(id) ends one that is still going
//   quicksilver.onTheme((theme) => redraw(theme.mode));         // only for what CSS cannot follow, like a canvas
//   const stop = quicksilver.embed({ app: "chores", page: "glance" }, element);   // another app's page, live, where `element` is
//   const { title, records } = await quicksilver.describe("chores");   // another app's record types, their moves and inputs
//   const { id } = await quicksilver.requests.raise({ kind, title, ... });   // a request in the forge's Requests app, as the viewer
//   quicksilver.requests.watch(id, ({ status, outcome, answered, asked, waiting }) => draw());   // and how far it is
//   await quicksilver.look.wear("moss");                        // one of this app's own Theme records, put on for the viewer
//
// Where somebody is, in three kinds (docs/shell.md, "A place in an app"):
//   quicksilver.navigate({ app, page, at: id });                // `at`: a place in an app, such as a record's id. It is in the
//   quicksilver.setAt(id); quicksilver.onAt((at) => show(at));       //   address, so Back, a reload and a link all find it: me.at
//   const point = quicksilver.pointAt();                         // for a list whose rows have data-id: call point() after each draw, and the
//                                                          // row of the record that the address names is in view and marked
//   quicksilver.navigate({ app, with: { file: id } });          // `with`: something handed over once, to the page gone to,
//   quicksilver.onArrive((what) => show(what.file));            //   which hears it and nobody else
//   quicksilver.keep({ tab: "done" }); await quicksilver.kept();     // `keep`: how the page was left, for this browser tab alone
//   quicksilver.feedback.open({ about: "The sums are wrong" }); // the shell's box to tell Quicksilver's people something, from a press
//   quicksilver.navigate({ manage: true, section: "secrets" }); // the shell's own screens: Manage (admins), `{ settings: true }`
//
// What every page may ask of the shell, since a page in a frame cannot do it itself:
//   quicksilver.copy(text);                                     // onto the clipboard, from a press
//   quicksilver.save({ name: "notes.csv", data: text });        // a download
//   await quicksilver.upload("Photo", id, file, { input: { title }, onProgress: (sent, of) => {} });  // a record's file, up
//   const blob = await quicksilver.file("Photo", id, { type: "image/png" });   // to 8 MiB (quicksilver.fileLimit), and back
//   quicksilver.onDrop((items, { cut, folders }) => { ... });   // files and folders dropped on the page: [{ file, path: ["folder"] }]
//   quicksilver.badge(3);                                       // how many things of this app wait for whoever is looking
//   quicksilver.onPeople((me) => { ... });                      // the forge's people or apps changed: `ready`, as it is now
//
// The bridge also puts the forge's theme on the page: the custom properties of /apps/quicksilver/ui/page.css, now and
// whenever somebody picks another. A page that is written with those names needs to do nothing. `--visible-height` is
// how much of the screen is seen now, also while a phone's keyboard is up, which `vh` in a frame does not say.
//
// The box that a message is written in is a script of its own: chat-box.js, beside this one.
//
// A page holds no token and reaches no server: it works only in a frame of the Quicksilver shell. Each call is a
// message to the shell, which makes it for this page's own app, as whoever is looking at it. The shell uses this same
// file to read and change Quicksilver's own records.
(function () {
  "use strict";

  /** What a model takes of one picture: so many bytes, and so many pixels on its longer side. */
  const PICTURE = { bytes: 3_900_000, side: 7900, made: 2576 };

  /** A picture that is more than a model takes, drawn smaller as a JPEG. Anything else, and one that this browser cannot draw, as it is. */
  async function smaller(file, name) {
    const same = { data: file, name };
    if (!(file instanceof Blob) || typeof createImageBitmap !== "function") return same;
    const odd = /^image\/(heic|heif|avif|bmp|tiff)/i.test(file.type) || /\.(heic|heif|avif|bmp|tiff?)$/i.test(name);
    if (!odd && !/^image\/(png|jpeg|webp)$/i.test(file.type)) return same;
    let picture;
    try { picture = await createImageBitmap(file); } catch { return same; }
    try {
      const long = Math.max(picture.width, picture.height);
      if (!odd && file.size <= PICTURE.bytes && long <= PICTURE.side) return same;
      const by = Math.min(1, PICTURE.made / long);
      const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(picture.width * by)), height: Math.max(1, Math.round(picture.height * by)) });
      const pen = canvas.getContext("2d");
      // What is see-through would come out black in a JPEG.
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const data = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.88));
      return data ? { data, name: `${name.replace(/\.[a-z0-9]{1,5}$/i, "")}.jpg` } : same;
    } catch {
      return same;
    } finally {
      picture.close();
    }
  }

  function randomId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // A browser makes a click of a press only if what it began on is still there when it ends, and most screens make their
  // lists anew with each change, whoever's it is. So what changes in the moment of a press is drawn right after it.
  const held = new Set(); // what is to be drawn then
  let press = null; // { x, y, timer } while something is pressed
  function pressing(at, ms) {
    clearTimeout(press?.timer);
    press = { ...at, timer: setTimeout(letGo, ms) };
  }
  function letGo() {
    if (!press) return;
    clearTimeout(press.timer);
    press = null;
    // After whatever hears the click.
    for (const draw of held) setTimeout(draw);
    held.clear();
  }
  // Nothing waits long for somebody who keeps a button down, or for one who drags or scrolls.
  addEventListener("pointerdown", ({ clientX: x, clientY: y }) => pressing({ x, y }, 2000), { capture: true, passive: true });
  addEventListener("pointermove", ({ clientX, clientY }) => { if (press && Math.hypot(clientX - press.x, clientY - press.y) > 10) letGo(); }, { capture: true, passive: true });
  // The click of a finger comes a moment after it is lifted.
  addEventListener("pointerup", () => { if (press) pressing(press, 100); }, { capture: true, passive: true });
  for (const end of ["click", "pointercancel"]) addEventListener(end, letGo, { capture: true, passive: true });
  /** Draw now, or if something is pressed once it is let go: `draw` once, however often it was asked for. */
  function calmly(draw) {
    if (press) held.add(draw);
    else draw();
  }

  /** `transport` is `{ call(op, args) -> Promise, onEvent(fn) }`. */
  function create(transport) {
    let count = 0;
    const handlers = new Map(); // sub -> fn(event)
    const watchers = new Map(); // record -> Set<watcher>
    const overlays = new Map(); // record -> Map<key, { id, change }>
    transport.onEvent((event) => handlers.get(event.sub)?.(event));

    const of = (map, key, make) => map.get(key) ?? map.set(key, make()).get(key);

    /** A watcher's rows with every move that waits for its answer shown as if it were made, on a record that is new as well. */
    function view(record, watcher) {
      const rows = new Map(watcher.rows);
      for (const { id, change } of overlays.get(record)?.values() ?? []) {
        const row = rows.get(id);
        if (typeof change !== "function") {
          if (!row) rows.set(id, { id, position: -1, fields: change, pending: true });
        } else if (row) rows.set(id, { ...row, fields: change(row.fields), pending: true });
      }
      return [...rows.values()];
    }

    function redraw(record, by = (draw) => draw()) {
      for (const w of watchers.get(record) ?? []) if (w.loaded) by(w.drawn);
    }

    function take(record, rows) {
      for (const w of watchers.get(record) ?? []) {
        for (const row of rows) {
          // An answer that shows nothing of the record: the move took the viewer's own reading of it away.
          if (!row.fields) { w.rows.delete(row.id); continue; }
          const had = w.rows.get(row.id);
          if (!had || row.position >= had.position) w.rows.set(row.id, row);
        }
      }
    }

    // ---- Pages of other apps that the shell shows inside this one: where each one's room is, said as it changes
    const embeds = new Map(); // id -> { element, open, sent, seen, born, under, looked, stop }
    let placing = 0;
    const cut = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
    const round = (n) => Math.round(n * 4) / 4;
    /** Where a room is in this page's viewport, the part of the viewport it shows through, and whether it shows. */
    function roomOf(one) {
      const el = one.element;
      const r = el.getBoundingClientRect();
      // What the room is scrolled under is found now and then: the boxes above it that cut what is in them.
      if (!one.under || Date.now() - one.looked > 500) {
        one.looked = Date.now();
        one.under = [];
        for (let up = el.parentElement; up && up !== document.documentElement; up = up.parentElement) {
          const style = getComputedStyle(up);
          if (style.overflowX !== "visible" || style.overflowY !== "visible") one.under.push(up);
        }
      }
      let clip = { left: 0, top: 0, right: document.documentElement.clientWidth, bottom: document.documentElement.clientHeight };
      for (const up of one.under) {
        const b = up.getBoundingClientRect();
        clip = cut(clip, { left: b.left + up.clientLeft, top: b.top + up.clientTop, right: b.left + up.clientLeft + up.clientWidth, bottom: b.top + up.clientTop + up.clientHeight });
      }
      const seen = cut(clip, r);
      let shown = r.width >= 1 && r.height >= 1 && seen.right - seen.left >= 1 && seen.bottom - seen.top >= 1 && getComputedStyle(el).visibility !== "hidden";
      // Whatever of this page lies over the room would be under the other page, so the other page gives way.
      for (let i = 0; shown && i < 9; i++) {
        const hit = document.elementFromPoint(seen.left + (seen.right - seen.left) * (0.1 + 0.4 * (i % 3)), seen.top + (seen.bottom - seen.top) * (0.1 + 0.4 * Math.floor(i / 3)));
        if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) shown = false;
      }
      return {
        rect: { x: round(r.left), y: round(r.top), width: round(r.width), height: round(r.height) },
        clip: { x: round(clip.left), y: round(clip.top), width: round(Math.max(0, clip.right - clip.left)), height: round(Math.max(0, clip.bottom - clip.top)) },
        shown,
      };
    }
    function place() {
      placing = 0;
      for (const [id, one] of embeds) {
        if (!one.element.isConnected) {
          // A room that was in the document and has left it is over, and so is one that never came.
          if (one.seen || Date.now() - one.born > 10_000) one.stop();
          continue;
        }
        one.seen = true;
        if (!one.open) continue;
        const room = roomOf(one);
        const said = JSON.stringify(room);
        if (said === one.sent) continue;
        one.sent = said;
        transport.call("embed.place", { id, ...room }).catch(() => {});
      }
      if (embeds.size > 0) placing = requestAnimationFrame(place);
    }

    /** Hear something that the shell says of this frame, whenever it changes. Answers with a way to stop. */
    function follow(what, fn) {
      const sub = `f${++count}`;
      handlers.set(sub, (event) => fn(event.value));
      transport.call("follow", { what, sub }).catch(() => {});
      return () => {
        handlers.delete(sub);
        transport.call("unwatch", { sub }).catch(() => {});
      };
    }

    /** Put a text on the clipboard from inside this page, which works only in the press itself. */
    function copyHere(text) {
      if (typeof document === "undefined" || !document.body) return false;
      const field = document.createElement("textarea");
      field.value = text;
      field.setAttribute("readonly", "");
      field.style.cssText = "position:fixed;left:-999px;top:0;opacity:0";
      const focused = document.activeElement;
      document.body.append(field);
      field.select();
      let done = false;
      try { done = document.execCommand("copy"); } catch { /* the shell is asked next */ }
      field.remove();
      focused?.focus?.({ preventScroll: true });
      return done;
    }

    const api = {
      /**
       * Who is looking and where: `{ viewer: { id, name, role }, app, page, kind, at, forge: { id, title }, people:
       * { <id>: { name, role } }, apps: [{ name, title, pages: [{ name, title, kind }], provides, fills }] }`. `at` is the place in
       * this app that the address names, or "". `apps` are the apps of the forge that the viewer can open, this
       * one included; a main page has the name null. `provides` is what the forge uses that app for (["files"]), and
       * `fills` which slots of the shell it fills (["chat"]): look for an app by these, and not by its name.
       */
      ready: transport.call("hello", {}),

      /** The same as `ready`, asked anew: the forge's people and the viewer's role as they are now. */
      who: () => transport.call("hello", {}),

      /**
       * Hear when the forge's people or its apps change: somebody joined, left, was renamed or given another role,
       * an app came or went. `fn(me)` gets what `ready` gives, as it is now. Answers with a way to stop.
       */
      onPeople: (fn) => follow("people", fn),

      /**
       * A place in this app, in the address: a small text of the page's own, usually a record's id. `setAt(at)`
       * says where the person now is, as a step that Back undoes; "" is the page with nothing open. Saying the place
       * they just came from is the step back itself. With `{ replace: true }` it is no step: the place takes this
       * one's. `onAt(fn)`
       * hears every place the person comes to without this page having said it: by Back, by a link, or because
       * another page sent them (`navigate({ app, at })`). The page is not loaded again for it. Only a page that is
       * open by itself has a place: a widget's is always "".
       */
      setAt: (at, { replace = false } = {}) => transport.call("at", { at: String(at ?? ""), replace }),
      onAt: (fn) => follow("at", fn),

      /**
       * For a page that shows its records in a list: bring the one that the address names (`me.at`, as when somebody
       * searched for it) into view, and mark it (`data-pointed`). A row says whose it is by `data-id`, or `find(id, first)`
       * answers its element, after it did what puts the row on the page if `first`: until then it was not there.
       * Answers with what to call after each time the list is drawn, whose `at` is the id that is named now, or "".
       */
      pointAt(find = (id) => document.querySelector(`[data-id="${CSS.escape(id)}"]`)) {
        let shown = false;
        const point = () => {
          const row = point.at ? find(point.at, !shown) : null;
          for (const other of document.querySelectorAll("[data-pointed]")) if (other !== row) other.removeAttribute("data-pointed");
          if (!row) return;
          row.setAttribute("data-pointed", "");
          if (shown) return;
          shown = true;
          for (let fold = row.closest("details"); fold; fold = fold.parentElement.closest("details")) fold.open = true;
          row.scrollIntoView({ block: "center" });
          stay();
        };
        // What the page still puts above it would push it out of view again, so it is held there for a moment, or
        // until the person does something.
        const stay = () => {
          const hold = new ResizeObserver(() => document.querySelector("[data-pointed]")?.scrollIntoView({ block: "center" }));
          hold.observe(document.body);
          const done = () => { hold.disconnect(); clearTimeout(timer); for (const what of ["wheel", "touchstart", "pointerdown", "keydown"]) removeEventListener(what, done, true); };
          const timer = setTimeout(done, 2000);
          for (const what of ["wheel", "touchstart", "pointerdown", "keydown"]) addEventListener(what, done, { capture: true, passive: true });
        };
        const go = (at) => { point.at = at; shown = false; point(); };
        point.at = "";
        api.ready.then((me) => { if (me.at) go(me.at); }, () => {});
        api.onAt(go);
        // Somebody who is sent to the same record again, and has gone elsewhere on the page since.
        api.onArrive((what) => { if (what?.id && what.id === point.at) go(what.id); });
        return point;
      },

      /**
       * How many things of this app wait for whoever is looking: a whole number, 0 for none. The shell shows it
       * on the app's tile on the home screen, and on the bar if a page of this app fills the inbox slot.
       */
      badge: (count) => transport.call("badge", { count }).catch(() => {}),

      /** One page of a type's records: `{ filter, orderby, top }` as the node's lists take them. */
      list: (record, query = {}) => transport.call("list", { record, query }),

      /** Every record of a type as `[{ id, position, fields, pending? }]`, now and after each change. */
      watch(record, draw) {
        const sub = `w${++count}`;
        const watcher = { rows: new Map(), loaded: false, drawn: () => { if (handlers.has(sub)) draw(view(record, watcher)); } };
        of(watchers, record, () => new Set()).add(watcher);
        handlers.set(sub, (event) => {
          // Records that are gone, or that the viewer may no longer read.
          for (const id of event.gone ?? []) watcher.rows.delete(id);
          for (const row of event.rows) {
            const had = watcher.rows.get(row.id);
            if (!had || row.position >= had.position) watcher.rows.set(row.id, row);
          }
          watcher.loaded = true;
          calmly(watcher.drawn);
        });
        transport.call("watch", { record, sub }).catch((error) => draw([], error));
        return () => {
          handlers.delete(sub);
          watchers.get(record).delete(watcher);
          transport.call("unwatch", { sub }).catch(() => {});
        };
      },

      /**
       * Make a move, once: the key goes with every retry. A move that makes a record takes the id it is to have,
       * from `newId()`. `optimistic` is shown until the answer comes: a function from the record's fields to what
       * they will be, or for a new record its fields. Rejects with `{ status, code, why }` when the node refuses,
       * and the display goes back.
       */
      async move(record, id, name, input = {}, { optimistic } = {}) {
        const key = randomId();
        const layer = of(overlays, record, () => new Map());
        if (optimistic) {
          layer.set(key, { id, change: optimistic });
          redraw(record);
        }
        try {
          const row = await transport.call("move", { record, id, name, input, key });
          take(record, [row]);
          return row;
        } finally {
          layer.delete(key);
          redraw(record, calmly);
        }
      },

      /**
       * Which of these moves the viewer may make now: `[{ record, id?, move, input? }]` to `[{ allowed, code, why }]`.
       * The code `not_allowed` says the viewer's role does not let them. Any other refusal is about the record.
       * An entry may name another app of the forge that the viewer can open, as `{ app, record, move, ... }`: the
       * answer is then about that app's move. Up to 64 at a time.
       */
      can: (moves) => transport.call("can", { moves }),

      /** Send something that is not kept to everyone else who has this record's room open. At most 2 KB. */
      signal: (record, id, channel, data = {}) => transport.call("signal", { record, id, channel, data }),

      /**
       * Hear the signals of a record's room: `fn({ channel, from, data })`, and `$open` as its channel once signals go out
       * too. What a program streams there comes the same way, all of it and in order. Answers with a way to stop.
       */
      onSignal(record, id, fn) {
        const sub = `s${++count}`;
        handlers.set(sub, fn);
        transport.call("room", { record, id, sub }).catch(() => {});
        return () => {
          handlers.delete(sub);
          transport.call("unroom", { sub }).catch(() => {});
        };
      },

      /**
       * Model runs: how a page has a model do something (docs/model-runs.md). A run is started as whoever is looking,
       * with their rights and their provider connection, and is this page's app's own: no page sees another app's.
       */
      agent: {
        /**
         * Start a run. `thread` is a name of the page's own choosing that ties runs together. `wide` asks for
         * an agent that works in every app of the forge, which an admin has to have let this app have; without it
         * the agent works in this app alone. `brief` tells the model about its task. Answers with the run as it was
         * made. A run is read by its user, and by the people its chat is shared with if it is of one.
         * `files` go to the model with the text, up to `fileLimits.most`: what `attach` answered with, or
         * `{ thing, id, name, kind }` for the file that a record of this app keeps (with `app`, one of another app that
         * the agent reaches). The run has them as `fields.files`.
         * `connection` is the id of a model connection that this one run is to go to, in place of the user's usual one: a run
         * whose model did not answer has the ones that could in `fields.others`, as `{ id, title }`.
         */
        run: ({ text, thread, shared = false, wide = false, brief = "", files = [], connection = "", id = randomId() }) => transport.call("agent.run", { id, text, thread, shared, wide, brief, files, connection }),
        /**
         * Send a File or a Blob that is to go with a message, and have `{ id, name, kind, size }` for `files` of `run`.
         * `onProgress(sent, of)` hears the bytes go. A picture that is too large for a model is made smaller first.
         * The people the chat is shared with can open it once it was sent. One that is never sent goes by
         * itself after a day, or at once with `detach(id)`. Rejects as `upload` does.
         */
        async attach(file, { name = file?.name, onProgress } = {}) {
          const { data, name: called } = await smaller(file, String(name || "file"));
          if (data.size > 8 * 1024 * 1024) throw { status: 413, code: "too_large", why: `"${called}" has ${(data.size / 1024 / 1024).toFixed(1)} MB. A file has 8 MB at most.` };
          const sub = onProgress ? `u${++count}` : null;
          if (sub) handlers.set(sub, (event) => onProgress(event.sent, event.of));
          try {
            return await transport.call("agent.attach", { id: randomId(), name: called, kind: data.type || "", data, sub });
          } finally {
            if (sub) handlers.delete(sub);
          }
        },
        detach: (id) => transport.call("agent.detach", { id }),
        /** The bytes of an attached file as a Blob, by its entry in a run's `files`, for whoever reads the run. */
        async file({ id, kind }) {
          const blob = await transport.call("agent.file", { id });
          return new Blob([blob], { type: String(kind ?? "") });
        },
        /** The most files that go with one message, and the most bytes of them all together. One has `fileLimit` at most. */
        fileLimits: { most: 10, together: 24 * 1024 * 1024 },
        /**
         * This app's runs that the viewer may read, in one thread or in all with `null`, now and on each change,
         * oldest first: `[{ id, fields: { status, user, thread, text, reply, steps, model, tokens_in, ... } }]`.
         * `reply` grows while the model writes. Answers with a way to stop.
         */
        watch(thread, draw) {
          const sub = `a${++count}`;
          const rows = new Map();
          const drawn = () => { if (handlers.has(sub)) draw([...rows.values()].sort((x, y) => x.fields.created - y.fields.created)); };
          handlers.set(sub, (event) => {
            for (const id of event.gone ?? []) rows.delete(id);
            for (const row of event.rows) rows.set(row.id, row);
            calmly(drawn);
          });
          transport.call("agent.watch", { thread, sub }).catch((error) => draw([], error));
          return () => {
            handlers.delete(sub);
            transport.call("unwatch", { sub }).catch(() => {});
          };
        },
        /**
         * Chats: threads that are kept, so that they can be shared. A chat is its maker's: every run in it is paid for
         * by its owner's provider connection, whoever's it is, while each user's agent may do only what that user
         * may. `open()` makes one and answers with it; use its `id` as the `thread` of runs.
         */
        chat: {
          open: (id = randomId()) => transport.call("agent.open", { id }),
          /** The owner says who else reads the chat and who of them may write in it: ids of people of the forge. */
          share: (id, { readers = [], users = [] } = {}) => transport.call("agent.invite", { id, readers, users }),
          close: (id) => transport.call("agent.close", { id }),
          /** The owner takes a closed chat up again: it is theirs alone, with what was said in it. */
          reopen: (id) => transport.call("agent.reopen", { id }),
          /** This app's chats that the viewer keeps or was let into, now and on each change. */
          watch(draw) {
            const sub = `t${++count}`;
            const rows = new Map();
            const drawn = () => { if (handlers.has(sub)) draw([...rows.values()].sort((x, y) => x.fields.created - y.fields.created)); };
            handlers.set(sub, (event) => {
              for (const id of event.gone ?? []) rows.delete(id);
              for (const row of event.rows) rows.set(row.id, row);
              calmly(drawn);
            });
            transport.call("agent.chats", { sub }).catch((error) => draw([], error));
            return () => {
              handlers.delete(sub);
              transport.call("unwatch", { sub }).catch(() => {});
            };
          },
        },
        /**
         * Whether a run would find a provider now: `{ connected, payer, title, mine, wide, running }`. With a
         * chat that somebody else keeps, `payer` is them and `connected` is null: that is theirs to know.
         */
        status: (chat) => transport.call("agent.status", { chat }),
        /**
         * Stop a run of this app that is queued or running: its user may, and the owner of its chat. The run ends
         * `Failed` with the reply "Stopped.", as `watch` then says. Answers with the run as the move left it.
         */
        stop: (id) => transport.call("agent.stop", { id }),
        /** Hear `status()` of the viewer's own runs now, and again the moment it changes. Answers with a way to stop. */
        onStatus: (fn) => follow("agent.status", fn),
        /**
         * For the page in the chat slot: the shell hands it the start of a message, for the person to finish in its box
         * (`fn(text)`), as "build your own" on the home screen does. It is about something new, so it belongs in a new
         * chat. Answers with a way to stop.
         */
        onBegin: (fn) => follow("agent.begin", fn),
      },

      /**
       * Show a page of another app of this forge inside this page, live: `{ app, page }`, or `{ app }` for that
       * app's widget (its main page if it has none), or `{ app, main: true }` for its main page even when it has a
       * widget. The page called `index` is the main page too. The page gives the room: `element`, an empty box of its own.
       * The shell shows the other page over that room, in a frame of its own in which it is the viewer's as in any
       * other, and keeps it there as this page scrolls and changes; this page passes on none of its calls and
       * learns nothing of its records. It is cut to this page's frame and to whatever `element` is scrolled under,
       * and it is out of sight while something of this page lies over the room. It ends when `element` leaves the
       * document, or with the function this answers with.
       *
       * `onOpen({ page, kind })` says what was found (`kind` is "widget" or "page"). A widget is as tall
       * as its size makes it, and a page as tall as it asks for: `element` is made so, unless there is an `onHeight`,
       * which hears either and leaves `element` to this page. `onGone({ code,
       * why })` says that it is not shown, or no longer: the app or page is not in this forge or not the viewer's
       * to open, or this page shows too many (8 at most, `too_many_embeds`).
       */
      embed({ app, page, main }, element, { onOpen, onHeight, onGone } = {}) {
        const id = `e${++count}`;
        const one = { element, sent: "", seen: false, born: Date.now(), under: null, looked: 0 };
        const stop = () => {
          if (!embeds.delete(id)) return;
          handlers.delete(id);
          transport.call("embed.close", { id }).catch(() => {});
        };
        const gone = (error) => {
          if (!embeds.delete(id)) return;
          handlers.delete(id);
          onGone?.({ code: error?.code ?? "gone", why: error?.why ?? (typeof error === "string" ? error : "it could not be shown") });
        };
        const tall = (height) => {
          if (typeof height !== "number") return;
          if (onHeight) onHeight(height);
          else element.style.height = `${height}px`;
        };
        one.stop = stop;
        embeds.set(id, one);
        handlers.set(id, (event) => {
          if (event.gone !== undefined) return gone(String(event.gone));
          // A wheel or a finger over the other page: what the room scrolls in moves by as much.
          if (typeof event.scroll === "number") return one.under?.find((up) => up.scrollHeight > up.clientHeight)?.scrollBy(0, event.scroll);
          tall(event.height);
        });
        transport.call("embed.open", { id, app, page: page ?? null, main: main === true }).then((found) => {
          if (!embeds.has(id)) return transport.call("embed.close", { id }).catch(() => {});
          one.open = true;
          tall(found.height);
          onOpen?.(found);
        }, gone);
        if (!placing) placing = requestAnimationFrame(place);
        return stop;
      },

      /**
       * What another app of this forge keeps and takes, for a page that offers its moves to pick from: its title,
       * its record types, each one's moves and what each move takes. Only for an app that the viewer can open
       * (`no_such_app` otherwise), as the node describes it to them.
       * `{ title, records: [{ name, moves: [{ name, opening, input: [{ name, type, ... }] }] }] }`: `opening` says that
       * the move makes a record. `type` is "string", "integer", "number", "boolean", "array", "object" or "any". An
       * input may also say `optional: true`, `options: [...]` for a text that is one of a few, `of` for what an array
       * holds, and `hint` for what the node says of it, such as "a user".
       */
      describe: (app) => transport.call("describe", { app }),

      /**
       * Ask the people of the forge something through its Requests app, as whoever is looking: `raise(input)` makes
       * `Request.ask` there with `input` as given (docs/requests.md says what a request takes) and answers `{ id }`,
       * the new request's id. Rejects with `{ code: "no_requests" }` in a forge that has no Requests app, and with the
       * node's refusal otherwise.
       */
      /** The files that the forge's Files app keeps, as somebody picks them for this page (docs/shell.md, "Files"). */
      files: {
        /**
         * Have whoever is looking pick up to `most` files, in a list that the shell shows over the screen. Only after
         * a press in this page. Answers with `[{ app, thing, id, name, kind, size }]`, or with none if they closed it.
         * Such an entry goes into `files` of `quicksilver.agent.run` as it is, where the agent reaches the Files app.
         */
        pick: ({ most = 1 } = {}) => transport.call("files.pick", { most }),
        /** The bytes of a file that was picked here, as a Blob. The page can read no other file of that app. */
        async bytes({ id, kind }) {
          const blob = await transport.call("files.bytes", { id });
          return new Blob([blob], { type: String(kind ?? "") });
        },
      },
      requests: {
        raise: (input = {}) => transport.call("requests.raise", { id: randomId(), input }),
        /**
         * How far a request in the forge's Requests app is, by its id: one that this app raised (`raise` here, or the
         * move `Request.raise` from its source), or any that the viewer may read. Answers `{ status, outcome,
         * answered, asked, waiting }`: `status` is "Open", "Settled", "Lapsed" or "Withdrawn", `outcome` what it
         * came to ("" while it is open), `answered` how many have answered, `asked` how many it is asked of, and
         * `waiting` the ids of those who have not answered yet (`ready.people` has their names). Asked of nobody by
         * name, it is asked of everyone in the forge who may answer. Nothing of what anyone said is told. Rejects
         * with `{ code: "no_requests" }` in a forge without Requests, and `no_such_request` for an id that is none.
         */
        state: (id) => transport.call("requests.state", { id }),
        /**
         * The same, now and again whenever it changes: `fn(state)`, and `fn(null)` for a request that is not there
         * (`fn(null, error)` if it could not be followed at all). Answers with a way to stop.
         */
        watch(id, fn) {
          const sub = `q${++count}`;
          handlers.set(sub, (event) => fn(event.value ?? null));
          transport.call("requests.watch", { id, sub }).catch((error) => fn(null, error));
          return () => {
            handlers.delete(sub);
            transport.call("unwatch", { sub }).catch(() => {});
          };
        },
      },

      /**
       * What Quicksilver looks like, from an app that keeps themes (records called `Theme` with a `title`, the theme's
       * JSON in `tokens` and the status `Kept`: docs/themes.md). `wear(id)` puts this app's own Theme record of
       * that id on for whoever is looking, in this forge, as picking it in the menu behind their name does. With
       * `{ forge: true }` it becomes the theme of the whole forge: the shell asks the person first, and only an
       * admin may (`not_allowed` otherwise, `not_worn` if they say no). `no_such_theme` if the app keeps none of
       * that id. Answers `{ theme, forge }`, `theme` being the name it is worn by.
       */
      look: {
        wear: (id, { forge = false } = {}) => transport.call("look.wear", { id, forge: forge === true }),
      },

      /**
       * Decide (docs/decide.md): some state and a few typed questions in, an answer to each out, with how likely
       * the provider holds it to be if it says. A question is `{ type: "yes_no", ask }`,
       * `{ type: "choice", ask, options: { <name>: "<what it means>" } }` or `{ type: "score", ask, levels: [...] }`.
       * Resolves with `{ answers: { <question>: { answer, probability?, probabilities? } | { not_answered } },
       * provider, model, asked }` (`model` is what the provider says answered, `asked` the name to ask it by), and rejects with `{ code, why }` when the call as a whole fails. What to do with an
       * answer, and with one that was not given, is the page's own: not answered is never a no. `provider` and
       * `model` ask for another than the connection's own. It is started and paid for as a model run is.
       */
      decide({ state, questions, provider, model } = {}) {
        const text = JSON.stringify({ "quicksilver.decide": 1, state, questions, ...(provider ? { provider } : {}), ...(model ? { model } : {}) });
        if (text.length > 8000) return Promise.reject({ status: 400, code: "too_long", why: "The state and the questions come to more than 8000 characters." });
        const id = randomId();
        return new Promise((resolve, reject) => {
          let stop = () => {};
          const end = (settle, value) => { stop(); settle(value); };
          stop = api.agent.watch("quicksilver.decide", (runs, error) => {
            if (error) return end(reject, error);
            const run = runs.find((r) => r.id === id)?.fields;
            if (run?.status === "Failed") return end(reject, { status: 502, code: "not_decided", why: run.reply });
            if (run?.status !== "Done") return;
            try {
              const said = JSON.parse(run.reply);
              if (!said || typeof said.answers !== "object") throw new Error("no answers");
              end(resolve, { answers: said.answers, provider: said.provider, model: said.model, asked: said.asked ?? said.model });
            } catch {
              // Whatever takes up runs here does not answer decide calls.
              end(reject, { status: 502, code: "not_decided", why: "This Quicksilver does not answer decide calls yet." });
            }
          });
          transport.call("agent.run", { id, text, thread: "quicksilver.decide", wide: false, brief: "" }).catch((error) => end(reject, error));
        });
      },

      /**
       * A key for a program of this app's own that works from somewhere else, as whoever is looking: a machine's
       * program, a worker. `moves` are the moves of this app that it is for, as `["Job.take", "Job.finish"]`, and
       * it makes no others. The shell asks the person first. Answers `{ id, key, expiresAt, origin }`: the key is
       * said once, and `origin` is the address the program reaches Quicksilver at. The node takes the key from an
       * agent of the kind `worker` (`ctx.agent_kind_is("worker")` in a move), with the role its person has then.
       *
       * With `code: true` it answers `{ id, code, expiresAt, origin }` instead: a code of 16 characters in place of
       * the key, for a command that a person pastes somewhere else. The program gets the key for it, once and within
       * ten minutes (`expiresAt` is when the code ends), with `POST <origin>/auth/redeem {"code"}`, which answers
       * `{ key, expiresAt }` and needs no sign-in. A code that was used or has ended is a 404 there.
       */
      key: {
        make: ({ name, moves, code = false }) => transport.call("key.make", { name, moves, code: code === true }),
        /** Take a key back, by the id that `make` gave. Its person may also do that under Settings. */
        revoke: (id) => transport.call("key.revoke", { id }),
      },

      /**
       * Put a text on the person's clipboard. Call it in the handler of a press of theirs, before anything is
       * awaited: a browser copies for a press alone. It is tried in this page and by the shell, and rejects with
       * `{ code: "not_copied" }` when neither was let.
       */
      copy(text) {
        const here = copyHere(String(text));
        return transport.call("copy", { text: String(text) }).catch((error) => { if (!here) throw error; return {}; });
      },

      /**
       * Go to a page of this forge: `{ app, page }`, `{ settings: true }` or `{}` for its home. `{ manage: true }` is
       * the screen an admin manages the forge on, and with `section` ("people", "apps", "look" or "secrets") that
       * part of it; for somebody who is no admin it rejects with `not_allowed`. The page `index` is an app's main
       * page. `at` is the place in
       * that app to open, up to 200 characters, which the page reads as `me.at` and the address keeps:
       * `{ app, at: "<id>" }`. To the page that is open already it is only a new place (`onAt`). `with` is up to
       * 2 KB of JSON that is handed to the page gone to and kept nowhere: `{ app, with: { file: "<id>" } }`.
       */
      navigate: (to = {}) => transport.call("navigate", to),

      /**
       * The box that the shell has on every screen to say what is off, missing or good (docs/feedback.md), opened
       * from a press in this page. What is sent says this app and page, the place in it (`at`) and what the person
       * sees it on. `about` is up to 200 characters of the page's own that go with it and that the person is shown,
       * such as which thing they pressed at. The page hears nothing of what is written or whether it is sent.
       */
      feedback: {
        open: ({ about = "" } = {}) => transport.call("feedback.open", { about: String(about ?? "") }),
      },

      /**
       * Hear what a page handed over (`with`) when it sent somebody here by `navigate`: `fn(what)`, for what waits when
       * this page opens and for whatever comes while it is open. It comes from another app's page, so it is to be
       * read as carefully as anything typed. Answers with a way to stop.
       */
      onArrive(fn) {
        const sub = `n${++count}`;
        handlers.set(sub, (event) => fn(event.what));
        transport.call("arrivals", { sub }).catch(() => {});
        return () => {
          handlers.delete(sub);
          transport.call("unwatch", { sub }).catch(() => {});
        };
      },

      /**
       * Take the files and folders that the person drops on this page. A page in a frame cannot read a dropped
       * folder, so the shell catches the drop over this page's frame, reads the folders through, and hands over
       * `fn(items, { cut, folders })`: `items` is `[{ file: File, path: ["folder", "inner"] }]`, where `path` names
       * the folders the file was in, outermost first, and is empty for a file dropped by itself. `folders` is every
       * folder that was dropped or found, as such paths, the empty ones too. One drop gives 500 files at most:
       * `cut` is true when there were more, and the rest are left out. `onOver(over)` hears a drag with files
       * coming over the page and leaving it, for a page that shows where the drop lands. Answers with a way to stop.
       */
      onDrop(fn, { onOver } = {}) {
        const sub = `d${++count}`;
        handlers.set(sub, (event) => {
          const said = event.value ?? {};
          if (typeof said.over === "boolean") return onOver?.(said.over);
          if (Array.isArray(said.items)) fn(said.items, { cut: said.cut === true, folders: said.folders ?? [] });
        });
        transport.call("follow", { what: "drop", sub }).catch(() => {});
        // A drag that comes in over this page is the frame's to hear and not the shell's, so the shell is told.
        const near = (event) => { if ([...(event.dataTransfer?.types ?? [])].includes("Files")) transport.call("drop.near", {}).catch(() => {}); };
        // And one that ends in this page, by a drop that the page took itself, leaves nothing over it.
        const done = () => { transport.call("drop.done", {}).catch(() => {}); };
        if (typeof addEventListener === "function") { addEventListener("dragenter", near, true); addEventListener("drop", done, true); }
        return () => {
          handlers.delete(sub);
          if (typeof removeEventListener === "function") { removeEventListener("dragenter", near, true); removeEventListener("drop", done, true); }
          transport.call("unwatch", { sub }).catch(() => {});
        };
      },

      /**
       * Give the person something to keep as a download: `{ name, data }`, with `data` a Blob, an ArrayBuffer or
       * a text. A page in a frame cannot start a download itself. The name is the page's to say; the shell
       * saves the bytes as a file and never opens them.
       */
      save: (file) => transport.call("save", file),

      /**
       * Send the bytes of a record's file: `data` is a File, a Blob, an ArrayBuffer or a text, of `fileLimit` bytes
       * at most. A record type has a file if it has a `Blob` field, and the bytes come with its one move that takes
       * a `Blob`: sending them makes that move, as whoever is looking, with `input` as what else the move takes (a
       * few kB at most). If that move makes the record, `id` is a new one from `newId()`, and the record is there
       * whole or not at all. `onProgress(sent, of)` hears the bytes as they go. Resolves with the record as the move
       * left it, where its file reads `{ hash, size }`. Rejects with `{ status, code, why }`: `too_large` for more
       * bytes than may be kept (nothing was sent), `offline` when it could not be sent after a few tries, or the
       * node's own refusal.
       */
      async upload(record, id, data, { input = {}, onProgress } = {}) {
        const sub = onProgress ? `u${++count}` : null;
        if (sub) handlers.set(sub, (event) => onProgress(event.sent, event.of));
        try {
          const row = await transport.call("upload", { record, id, data, input, sub });
          take(record, [row]);
          return row;
        } finally {
          if (sub) handlers.delete(sub);
        }
      },

      /**
       * The bytes of a record's file as a Blob, if the viewer may read that field. The node keeps no type for them:
       * `type` is what the Blob is to say it is, as the page knows it. `onProgress(got, of)` hears the bytes as they
       * come. A Blob is shown with `URL.createObjectURL(blob)` and handed to the person with `save`. Rejects with
       * `{ status: 404 }` for a record that has no file yet.
       */
      async file(record, id, { type, onProgress } = {}) {
        const sub = onProgress ? `u${++count}` : null;
        if (sub) handlers.set(sub, (event) => onProgress(event.sent, event.of));
        try {
          const blob = await transport.call("file", { record, id, sub });
          return type ? new Blob([blob], { type: String(type) }) : blob;
        } finally {
          if (sub) handlers.delete(sub);
        }
      },

      /** The most bytes a record's file may have: 8 MiB. An app may set less for its own with `@temper.file_limit`. */
      fileLimit: 8 * 1024 * 1024,

      /**
       * Keep up to 64 KB of JSON about how the person left this page (a tab, an order, a draft's place), and have it
       * back with `kept()` when the page is opened again in the same browser tab: after a reload, after the shell
       * loaded the page anew because the viewer's role changed, or on coming back to it. What should also be found
       * by Back or by a link is a place, and goes in `setAt`.
       */
      keep: (what) => transport.call("keep", { what }),
      kept: () => transport.call("kept", {}),

      /**
       * Which app and page of the forge the person has open, as `{ app, page, at, screen, section }`: for what
       * fills the chat slot. `at` is the place in the app that the address has, such as a record's id, or "". `screen`
       * is "" with an app open, and else which of the shell's own screens it is: "home", "settings", "feedback" or
       * "manage", whose part that is open is `section`: "people", "apps", "look" or "secrets", or "" for all of them.
       */
      looking: () => transport.call("looking", {}),

      /**
       * The page in a slot, or one shown inside another page, says how tall it wants to be, in CSS pixels. A widget on the
       * home screen does not: its size says what it has. In the chat slot, 0
       * takes the page off the screen until it asks for a height again.
       */
      resize: (height) => transport.call("resize", { height }).catch(() => {}),

      /** A new id for a record or an invite: 128 random bits in hex. */
      newId: randomId,
    };
    return api;
  }

  /** The transport of a page in a frame: messages to the window that shows it. */
  function frameTransport() {
    let count = 0;
    const waiting = new Map();
    const listeners = [];
    // The shell gives the first page of its frame a pass, once, and answers nothing without it.
    let enter;
    const pass = new Promise((resolve) => { enter = resolve; });
    addEventListener("message", (event) => {
      const m = event.data;
      if (event.source !== parent || !m || m.quicksilver !== 1) return;
      if (typeof m.pass === "string") return enter(m.pass);
      if (m.event) return listeners.forEach((fn) => fn(m.event));
      const call = waiting.get(m.id);
      if (!call) return;
      waiting.delete(m.id);
      if (m.ok) call.resolve(m.value);
      else call.reject(m.error);
    });
    // The shell's address is not this page's to know, and nothing secret goes up.
    parent.postMessage({ quicksilver: 1, enter: true }, "*");
    return {
      call: async (op, args) => {
        const id = ++count;
        const answer = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
        parent.postMessage({ quicksilver: 1, pass: await pass, id, op, args }, "*");
        return answer;
      },
      onEvent: (fn) => listeners.push(fn),
    };
  }

  /**
   * What the forge looks like, as the shell says it: `{ contract, title, mode, vars }`. The values go onto this
   * page as custom properties, and the fonts that come with Quicksilver are added to it.
   */
  function followTheme() {
    const listeners = [];
    let current = null;
    addEventListener("message", (event) => {
      const m = event.data;
      if (event.source !== parent || !m || m.quicksilver !== 1) return;
      if (Array.isArray(m.fonts)) {
        for (const font of m.fonts) {
          try { document.fonts.add(new FontFace(font.family, font.data, { weight: String(font.weight), display: "swap" })); } catch { /* a page without it reads in the next family */ }
        }
      }
      const root = document.documentElement;
      if (typeof m.visible === "number") root.style.setProperty("--visible-height", `${m.visible}px`);
      if (!m.theme || typeof m.theme.vars !== "object") return;
      for (const [name, value] of Object.entries(m.theme.vars)) if (name.startsWith("--")) root.style.setProperty(name, String(value));
      root.dataset.mode = m.theme.mode;
      root.style.colorScheme = m.theme.mode === "system" ? "light dark" : m.theme.mode;
      current = { contract: m.theme.contract, title: m.theme.title, mode: m.theme.mode, vars: m.theme.vars };
      listeners.forEach((fn) => fn(current));
    });
    return {
      /** The theme that is on the page, or null before the shell has said. */
      get theme() { return current; },
      /** Hear the theme now, if it is known, and whenever it changes. Answers with a way to stop. */
      onTheme(fn) {
        listeners.push(fn);
        if (current) fn(current);
        return () => listeners.splice(listeners.indexOf(fn), 1);
      },
    };
  }

  /**
   * The size of a widget, as the shell says it, and what follows from it. Lists with `data-fit` show as many rows as there is room
   * for, and under them how many more there are. `data-fit="40"` says that there are 40 where the page made fewer rows than that.
   * And a press on what is nothing to press opens the widget's app, as on any home screen.
   */
  function followSize(openApp) {
    const root = document.documentElement;
    document.head.append(Object.assign(document.createElement("style"), { textContent: ":root[data-size] { overflow: hidden; } [data-unfit] { display: none !important; }" }));
    const listeners = [];
    addEventListener("message", ({ source, data: m }) => {
      if (source !== parent || m?.quicksilver !== 1 || typeof m.size !== "string" || m.size === root.dataset.size) return;
      root.dataset.size = m.size;
      fit();
      listeners.forEach((fn) => fn(m.size));
    });
    const moreOf = (list) => {
      if (list.nextElementSibling?.matches(".fit-more")) return list.nextElementSibling;
      const more = Object.assign(document.createElement("button"), { type: "button", className: "plain fit-more", hidden: true, onclick: openApp });
      list.after(more);
      return more;
    };
    const changes = new MutationObserver(() => fit());
    function fit() {
      for (const list of document.querySelectorAll("[data-fit]")) {
        const rows = [...list.children];
        const more = moreOf(list);
        const all = Math.max(rows.length, Number(list.dataset.fit) || 0);
        const fits = (count) => {
          rows.forEach((row, i) => row.toggleAttribute("data-unfit", i >= count));
          more.hidden = count === all;
          more.textContent = count > 0 ? `${all - count} more` : all === 1 ? "See it" : `See all ${all}`;
          return !root.dataset.size || root.scrollHeight <= root.clientHeight;
        };
        if (fits(rows.length)) continue;
        // The most rows that leave room for the line under them.
        let [least, most] = [0, rows.length - 1];
        while (least < most) {
          const middle = Math.ceil((least + most) / 2);
          if (fits(middle)) least = middle;
          else most = middle - 1;
        }
        fits(least);
      }
      // What was just done here is no change to look at again.
      changes.takeRecords();
    }
    changes.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "class", "data-fit"] });
    new ResizeObserver(() => fit()).observe(root);
    document.fonts?.addEventListener("loadingdone", () => fit());

    addEventListener("click", (event) => {
      if (!root.dataset.size || event.defaultPrevented || event.button > 0 || !getSelection().isCollapsed) return;
      const isPressable = (el) => el.matches("a, button, input, select, textarea, label, summary, video, audio, [role=button], [role=checkbox], [onclick], [contenteditable]") || getComputedStyle(el).cursor === "pointer";
      if (!event.composedPath().some((el) => el instanceof Element && isPressable(el))) openApp();
    });
    return {
      get size() { return root.dataset.size ?? ""; },
      /** Hear the size now, if there is one, and whenever it changes. Answers with a way to stop. */
      onSize(fn) {
        listeners.push(fn);
        if (root.dataset.size) fn(root.dataset.size);
        return () => listeners.splice(listeners.indexOf(fn), 1);
      },
    };
  }

  /**
   * In a page that is shown inside another (`embed`): a wheel or a finger that this page has nothing to scroll
   * with is said to the shell, so that the page around it scrolls as if this one were part of it.
   */
  function passScroll(transport) {
    const takes = (target, dy) => {
      for (let n = target; n && n.nodeType === 1; n = n.parentElement) {
        if (n.scrollHeight <= n.clientHeight + 1 || (dy < 0 ? n.scrollTop <= 0 : n.scrollTop + n.clientHeight >= n.scrollHeight - 1)) continue;
        if (n === document.scrollingElement ? !n.dataset.size : /auto|scroll/.test(getComputedStyle(n).overflowY)) return true;
      }
      return false;
    };
    let owed = 0;
    let due = 0;
    const pass = (target, dy) => {
      if (!dy || takes(target, dy)) return;
      owed += dy;
      due ||= requestAnimationFrame(() => {
        transport.call("scrolled", { dy: owed }).catch(() => {});
        owed = due = 0;
      });
    };
    addEventListener("wheel", (event) => {
      if (!event.defaultPrevented && !event.ctrlKey) pass(event.target, event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1));
    }, { passive: true });
    // Where the finger is on the screen, since this page moves under it as the other one scrolls.
    let at = null;
    addEventListener("touchstart", (event) => { at = event.touches.length === 1 ? event.touches[0].screenY : null; }, { passive: true });
    addEventListener("touchmove", (event) => {
      if (at === null || event.touches.length !== 1) return;
      const y = event.touches[0].screenY;
      pass(event.target, at - y);
      at = y;
    }, { passive: true });
  }

  /**
   * What is at a point of this document, for feedback to say: `{ element, rect }`, or null for nothing. `element` is
   * its role, the words on it and a selector. What somebody typed in a field is not read. `skip` is what lies over it.
   */
  function pointed(x, y, skip = "") {
    const hit = document.elementsFromPoint(x, y).find((el) => !skip || !el.closest(skip));
    if (!hit) return null;
    // Beside everything it is the page as a whole.
    if (hit === document.documentElement || hit === document.body) return { element: "the page (body)", rect: { x: 0, y: 0, width: innerWidth, height: innerHeight } };
    return said(hit.closest("button, a[href], summary, select, input, textarea, [role=button]") ?? hit.closest("svg") ?? hit);
  }
  /** An element of this document as `pointed` says it. */
  function said(el) {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role") || { a: "link", img: "picture", svg: "picture", input: `${el.type} field`, textarea: "text field", select: "choice", p: "text", span: "text", div: "box", li: "line" }[tag] || (/^h[1-6]$/.test(tag) ? "heading" : tag);
    const words = [el.getAttribute("aria-label"), el.getAttribute("alt"), el.getAttribute("placeholder"), el.labels?.[0]?.textContent, /^(input|textarea|select)$/.test(tag) ? "" : el.innerText]
      .map((t) => (t ?? "").replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
    const path = [];
    for (let up = el; up && up !== document.body && path.length < 5; up = up.parentElement) {
      const mark = up.id ? `#${CSS.escape(up.id)}` : up.dataset?.testid ? `[data-testid="${CSS.escape(up.dataset.testid)}"]` : null;
      const alike = [...(up.parentElement?.children ?? [])].filter((one) => one.tagName === up.tagName);
      path.unshift(mark ?? `${up.tagName.toLowerCase()}${alike.length > 1 ? `:nth-of-type(${alike.indexOf(up) + 1})` : ""}`);
      if (mark) break;
    }
    const { left, top, width, height } = el.getBoundingClientRect();
    return { element: `${role}${words ? ` "${words.length > 80 ? `${words.slice(0, 79)}…` : words}"` : ""} (${path.join(" > ")})`.slice(0, 400), rect: { x: left, y: top, width, height } };
  }

  /** Where something that `pointed` said is now, after a scroll say, as `pointed` says it again. Null if it is gone. */
  function pointedAgain(element) {
    const from = element.lastIndexOf(" (");
    let alike = [];
    try { alike = [...document.querySelectorAll(element.slice(from + 2, -1))]; } catch { /* it was cut short */ }
    return alike.map((el) => (el === document.body ? { element: "the page (body)", rect: { x: 0, y: 0, width: innerWidth, height: innerHeight } } : said(el))).find((one) => one.element === element) ?? null;
  }

  /** Scroll what is at a point of this page as a wheel there would: the nearest that can, and the page itself last. */
  function scrollAt({ x, y, dx, dy }) {
    for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
      if (el !== document.scrollingElement && !/auto|scroll/.test(getComputedStyle(el).overflow)) continue;
      const [left, top] = [el.scrollLeft, el.scrollTop];
      el.scrollBy({ left: -dx, top: -dy, behavior: "instant" });
      if (el.scrollLeft !== left || el.scrollTop !== top) return;
    }
  }

  window.QuicksilverBridge = { create, randomId, calmly, pointed, pointedAgain };
  /**
   * What a page does as any page of the web does, and a sandboxed frame is not let do: save a file with
   * `<a download>`, and follow a link. A file goes to the shell, which saves it. A link opens beside Quicksilver and never
   * in the frame, where it would take the page's place. The Quicksilver app has no tabs (`tabs: false` beside the pass), so
   * there a file is saved where a browser would show it, and the shell hands a link on to the system's browser. A page does nothing for any of this. What it cannot be done
   * for is a page that sets its own `location`, which nothing can hear: the shell puts such a page back.
   */
  function letOut(transport) {
    let hasTabs = true;
    addEventListener("message", ({ source, data: m }) => { if (source === parent && m?.quicksilver === 1 && m.pass) hasTabs = m.tabs !== false; });

    // The bytes behind an address that the page made. Most pages take the address back right after the click.
    const made = new Map();
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (what) => {
      const url = createObjectURL.call(URL, what);
      if (what instanceof Blob) made.set(url, what);
      return url;
    };
    URL.revokeObjectURL = (url) => { made.delete(String(url)); revokeObjectURL.call(URL, url); };
    const isLink = (url) => /^(https?|mailto|tel):/i.test(url);
    const leave = (url) => { transport.call("leave", { url }).catch(() => {}); };
    const isFile = (url) => /^(blob|data):/i.test(url);
    function bytesOf(url) {
      if (!/^data:/i.test(url)) return made.get(url.replace(/#.*/, "")) ?? null;
      const [, type, packed, text] = /^data:([^,]*?)(;base64)?,([^]*)$/i.exec(url) ?? [];
      if (text === undefined) return null;
      const plain = decodeURIComponent(text.replace(/%(?![\da-f]{2})/gi, "%25"));
      return new Blob([packed ? Uint8Array.from(atob(plain.replace(/\s/g, "")), (c) => c.charCodeAt(0)) : plain], { type });
    }
    function save(url, name) {
      const data = bytesOf(url);
      if (!data) return false;
      const kind = /^[\w-]+\/([\w-]+)/.exec(data.type)?.[1] ?? "";
      const ending = { plain: ".txt", jpeg: ".jpg", svg: ".svg", "": "", "octet-stream": "" }[kind] ?? `.${kind}`;
      transport.call("save", { name: name || `file${ending}`, data }).catch(() => {});
      return true;
    }

    function followed(event) {
      if (event.defaultPrevented || event.button > 0) return;
      const link = event.composedPath().find((node) => (node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement) && node.hasAttribute("href"));
      if (!link) return;
      const beside = link.target && !/^_(self|parent|top)$/i.test(link.target);
      if (isFile(link.href)) {
        if (link.hasAttribute("download") || !beside || !hasTabs) if (save(link.href, link.download)) event.preventDefault();
        return;
      }
      if (!isLink(link.href) || link.getAttribute("href").startsWith("#")) return;
      if (!hasTabs && event.cancelable) {
        event.preventDefault();
        leave(link.href);
        return;
      }
      if (beside || !/^https?:$/.test(link.protocol)) return;
      // Where a link opens is read once everybody has heard the click.
      const target = link.getAttribute("target");
      link.target = "_blank";
      setTimeout(() => { if (target === null) link.removeAttribute("target"); else link.target = target; });
    }
    addEventListener("click", followed);
    // Many pages press a link that they never put on the page, which nothing above it hears.
    for (const press of ["click", "dispatchEvent"]) {
      const is = HTMLAnchorElement.prototype[press];
      Object.defineProperty(HTMLAnchorElement.prototype, press, { configurable: true, writable: true, value(...args) {
        const isAlone = !this.isConnected && (press === "click" || args[0]?.type === "click");
        if (isAlone) this.addEventListener("click", followed);
        try { return is.apply(this, args); } finally { if (isAlone) this.removeEventListener("click", followed); }
      } });
    }

    const { open } = window;
    window.open = (url = "", ...rest) => {
      const to = String(url);
      if (hasTabs) return open.call(window, url, ...rest);
      // A page takes no window for a refusal, and some open an empty one first and say later where it goes.
      const go = (next) => {
        if (isFile(String(next))) return void save(String(next), "");
        const at = new URL(next, document.baseURI).href;
        if (isLink(at)) leave(at);
      };
      if (to && to !== "about:blank") go(to);
      const location = { assign: go, replace: go, set href(next) { go(next); }, get href() { return to || "about:blank"; } };
      return Object.defineProperty({ closed: false, opener: null, close() { this.closed = true; }, focus() {}, blur() {}, postMessage() {}, addEventListener() {}, removeEventListener() {} }, "location", { get: () => location, set: go });
    };
  }

  /**
   * `dataset` takes an object, as in `Object.assign(document.createElement("li"), { dataset: { id } })`: that is how agents write
   * an element with its texts and its `data-id` at once, and browsers throw there, since it can only be read.
   */
  function datasetTakesObjects() {
    for (const { prototype } of [HTMLElement, SVGElement]) {
      const { get } = Object.getOwnPropertyDescriptor(prototype, "dataset");
      Object.defineProperty(prototype, "dataset", { configurable: true, enumerable: true, get, set(values) { Object.assign(get.call(this), values); } });
    }
  }

  if (window.parent !== window) {
    datasetTakesObjects();
    const looks = followTheme();
    const transport = frameTransport();
    const api = create(transport);
    const sizes = followSize(() => { api.ready.then((me) => api.navigate({ app: me.app })).catch(() => {}); });
    window.quicksilver = Object.defineProperties(api, {
      size: { get: () => sizes.size, enumerable: true },
      onSize: { value: sizes.onSize, enumerable: true },
      theme: { get: () => looks.theme, enumerable: true },
      onTheme: { value: looks.onTheme, enumerable: true },
    });
    window.quicksilver.ready.then((me) => { if (me.kind === "embed") passScroll(transport); }, () => {});
    letOut(transport);
    // Ctrl or Cmd with K opens the shell's go-to list from inside a page too, and with Shift its list of forges.
    addEventListener("keydown", (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== "k" || event.defaultPrevented) return;
      event.preventDefault();
      transport.call(event.shiftKey ? "switch" : "go-to", {}).catch(() => {});
    });
    // While somebody points at what their feedback is about, the shell asks what is at that point of this page, and
    // passes on a wheel or a finger, which cannot reach the page then.
    addEventListener("message", ({ source, data: m }) => {
      if (source !== parent || m?.quicksilver !== 1) return;
      if (m.drag) scrollAt(m.drag);
      if (!m.point) return;
      transport.call("feedback.pointed", { n: m.point.n, found: typeof m.point.again === "string" ? pointedAgain(m.point.again) : pointed(m.point.x, m.point.y) }).catch(() => {});
    });
    // And with / the box for feedback. A page that has the keys for something of its own keeps them.
    addEventListener("keydown", (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key !== "/" || event.defaultPrevented) return;
      event.preventDefault();
      transport.call("feedback.open", { keys: true }).catch(() => {});
    });
  }
})();

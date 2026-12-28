// The Molten page bridge: what an app's page or widget talks to its records through.
//
//   <script src="/apps/molten/ui/bridge.js"></script>
//   const me = await molten.ready;                         // { viewer: { id, name, role }, app, forge, people, kind }
//   const stop = molten.watch("Chore", (rows) => draw(rows)); // every record of a type, and again on each change
//   await molten.move("Chore", id, "finish", {}, { optimistic: (f) => ({ ...f, status: "Done" }) });
//   const [add] = await molten.can([{ record: "Chore", move: "add", input: { title: "x" } }]);
//   await molten.agent.run({ text: "Sort these by who is free", thread: "main" });   // a model run: docs/model-runs.md
//   molten.agent.watch("main", (runs) => draw(runs));
//   molten.onTheme((theme) => redraw(theme.mode));         // only for what CSS cannot follow, like a canvas
//
// The bridge also puts the forge's theme on the page: the custom properties of /apps/molten/ui/page.css, now and
// whenever somebody picks another. A page that is written with those names needs to do nothing.
//
// A page holds no token and reaches no server: it works only in a frame of the Molten shell. Each call is a message
// to the shell, which makes it for this page's own app, as whoever is looking at it. The shell uses this same
// file to read and change Molten's own records.
(function () {
  "use strict";

  function randomId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  /** `transport` is `{ call(op, args) -> Promise, onEvent(fn) }`. */
  function create(transport) {
    let count = 0;
    const handlers = new Map(); // sub -> fn(event)
    const watchers = new Map(); // record -> Set<watcher>
    const overlays = new Map(); // record -> Map<key, { id, change }>
    transport.onEvent((event) => handlers.get(event.sub)?.(event));

    const of = (map, key, make) => map.get(key) ?? map.set(key, make()).get(key);

    /** A watcher's rows with every move that waits for its answer shown as if it were made. */
    function view(record, watcher) {
      const waiting = [...(overlays.get(record)?.values() ?? [])];
      const rows = [...watcher.rows.values()].map((row) => {
        let fields = row.fields;
        let pending = false;
        for (const o of waiting) {
          if (o.id !== row.id || typeof o.change !== "function") continue;
          fields = o.change(fields);
          pending = true;
        }
        return pending ? { ...row, fields, pending } : row;
      });
      for (const o of waiting) {
        if (typeof o.change !== "function" && !watcher.rows.has(o.id)) rows.push({ id: o.id, position: -1, fields: o.change, pending: true });
      }
      return rows;
    }

    function redraw(record) {
      for (const w of watchers.get(record) ?? []) if (w.loaded) w.draw(view(record, w));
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

    const api = {
      /** Who is looking, in which app and forge, and who else is in the forge. */
      ready: transport.call("hello", {}),

      /** The same as `ready`, asked anew: the forge's people and the viewer's role as they are now. */
      who: () => transport.call("hello", {}),

      /** One page of a type's records: `{ filter, orderby, top }` as the node's lists take them. */
      list: (record, query = {}) => transport.call("list", { record, query }),

      /** Every record of a type as `[{ id, position, fields, pending? }]`, now and after each change. */
      watch(record, draw) {
        const sub = `w${++count}`;
        const watcher = { rows: new Map(), draw, loaded: false };
        of(watchers, record, () => new Set()).add(watcher);
        handlers.set(sub, (event) => {
          // Records that are gone, or that the viewer may no longer read.
          for (const id of event.gone ?? []) watcher.rows.delete(id);
          for (const row of event.rows) {
            const had = watcher.rows.get(row.id);
            if (!had || row.position >= had.position) watcher.rows.set(row.id, row);
          }
          watcher.loaded = true;
          draw(view(record, watcher));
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
          redraw(record);
        }
      },

      /**
       * Which of these moves the viewer may make now: `[{ record, id?, move, input? }]` to `[{ allowed, code, why }]`.
       * The code `not_allowed` says the viewer's role does not let them. Any other refusal is about the record.
       */
      can: (moves) => transport.call("can", { moves }),

      /** Send something that is not kept to everyone else who has this record's room open. At most 2 KB. */
      signal: (record, id, channel, data = {}) => transport.call("signal", { record, id, channel, data }),

      /** Hear the signals of a record's room: `fn({ channel, from, data })`. Answers with a way to stop. */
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
       * Model runs: how a page has a model do something (docs/model-runs.md). A run is asked as whoever is looking,
       * with their rights and their provider connection, and is this page's app's own: no page sees another app's.
       */
      agent: {
        /**
         * Ask. `thread` is a name of the page's own choosing that ties runs into one conversation. `wide` asks for
         * an agent that works in every app of the forge, which an admin has to have let this app have; without it
         * the agent works in this app alone. `brief` tells the model about its task. Answers with the run as it was
         * made. A run is read by whoever asked it, and by the people its thread is shared with if it is a kept one.
         */
        run: ({ text, thread, wide = false, brief = "", id = randomId() }) => transport.call("agent.run", { id, text, thread, wide, brief }),
        /**
         * This app's runs that the viewer may read, in one thread or in all with `null`, now and on each change,
         * oldest first: `[{ id, fields: { status, asker, thread, text, reply, steps, model, tokens_in, ... } }]`.
         * `reply` grows while the model writes. Answers with a way to stop.
         */
        watch(thread, draw) {
          const sub = `a${++count}`;
          const rows = new Map();
          handlers.set(sub, (event) => {
            for (const id of event.gone ?? []) rows.delete(id);
            for (const row of event.rows) rows.set(row.id, row);
            draw([...rows.values()].sort((x, y) => x.fields.created - y.fields.created));
          });
          transport.call("agent.watch", { thread, sub }).catch((error) => draw([], error));
          return () => {
            handlers.delete(sub);
            transport.call("unwatch", { sub }).catch(() => {});
          };
        },
        /**
         * Threads that are kept, so that they can be shared. A thread is its maker's: every run in it is paid for
         * by its owner's provider connection, whoever asks, while each asker's agent may do only what that asker
         * may. `open()` makes one and answers with it; use its `id` as the `thread` of runs.
         */
        thread: {
          open: (id = randomId()) => transport.call("agent.open", { id }),
          /** The owner says who else reads the thread and who of them may ask in it: ids of people of the forge. */
          share: (id, { readers = [], askers = [] } = {}) => transport.call("agent.invite", { id, readers, askers }),
          close: (id) => transport.call("agent.close", { id }),
          /** This app's threads that the viewer keeps or was let into, now and on each change. */
          watch(draw) {
            const sub = `t${++count}`;
            const rows = new Map();
            handlers.set(sub, (event) => {
              for (const id of event.gone ?? []) rows.delete(id);
              for (const row of event.rows) rows.set(row.id, row);
              draw([...rows.values()].sort((x, y) => x.fields.created - y.fields.created));
            });
            transport.call("agent.threads", { sub }).catch((error) => draw([], error));
            return () => {
              handlers.delete(sub);
              transport.call("unwatch", { sub }).catch(() => {});
            };
          },
        },
        /**
         * Whether a run would find a provider now: `{ connected, payer, title, mine, wide, running }`. With a
         * thread that somebody else keeps, `payer` is them and `connected` is null: that is theirs to know.
         */
        status: (thread) => transport.call("agent.status", { thread }),
      },

      /**
       * Decide (docs/decide.md): some state and a few typed questions in, an answer to each out, with how likely
       * the provider holds it to be if it says. A question is `{ type: "yes_no", ask }`,
       * `{ type: "choice", ask, options: { <name>: "<what it means>" } }` or `{ type: "score", ask, levels: [...] }`.
       * Resolves with `{ answers: { <question>: { answer, probability?, probabilities? } | { not_answered } },
       * provider, model, asked }` (`model` is what the provider says answered, `asked` the name to ask it by), and rejects with `{ code, why }` when the call as a whole fails. What to do with an
       * answer, and with one that was not given, is the page's own: not answered is never a no. `provider` and
       * `model` ask for another than the connection's own. It is asked and paid for as a model run is.
       */
      decide({ state, questions, provider, model } = {}) {
        const text = JSON.stringify({ "molten.decide": 1, state, questions, ...(provider ? { provider } : {}), ...(model ? { model } : {}) });
        if (text.length > 8000) return Promise.reject({ status: 400, code: "too_long", why: "The state and the questions come to more than 8000 characters." });
        const id = randomId();
        return new Promise((resolve, reject) => {
          let stop = () => {};
          const end = (settle, value) => { stop(); settle(value); };
          stop = api.agent.watch("molten.decide", (runs, error) => {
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
              end(reject, { status: 502, code: "not_decided", why: "This Molten does not answer decide calls yet." });
            }
          });
          transport.call("agent.run", { id, text, thread: "molten.decide", wide: false, brief: "" }).catch((error) => end(reject, error));
        });
      },

      /** Go to a page of this forge: `{ app, page }`, `{ settings: true }` or `{}` for its home. */
      navigate: (to = {}) => transport.call("navigate", to),

      /** Which app and page of the forge the person has open, as `{ app, page }`: for what fills the ask slot. */
      looking: () => transport.call("looking", {}),

      /**
       * A widget, or the page in the ask slot, says how tall it wants to be, in CSS pixels. In the ask slot, 0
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
      if (event.source !== parent || !m || m.molten !== 1) return;
      if (typeof m.pass === "string") return enter(m.pass);
      if (m.event) return listeners.forEach((fn) => fn(m.event));
      const call = waiting.get(m.id);
      if (!call) return;
      waiting.delete(m.id);
      if (m.ok) call.resolve(m.value);
      else call.reject(m.error);
    });
    // The shell's address is not this page's to know, and nothing secret goes up.
    parent.postMessage({ molten: 1, enter: true }, "*");
    return {
      call: async (op, args) => {
        const id = ++count;
        const answer = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
        parent.postMessage({ molten: 1, pass: await pass, id, op, args }, "*");
        return answer;
      },
      onEvent: (fn) => listeners.push(fn),
    };
  }

  /**
   * What the forge looks like, as the shell says it: `{ contract, title, mode, vars }`. The values go onto this
   * page as custom properties, and the fonts that come with Molten are added to it.
   */
  function followTheme() {
    const listeners = [];
    let current = null;
    addEventListener("message", (event) => {
      const m = event.data;
      if (event.source !== parent || !m || m.molten !== 1) return;
      if (Array.isArray(m.fonts)) {
        for (const font of m.fonts) {
          try { document.fonts.add(new FontFace(font.family, font.data, { weight: String(font.weight), display: "swap" })); } catch { /* a page without it reads in the next family */ }
        }
      }
      if (!m.theme || typeof m.theme.vars !== "object") return;
      const root = document.documentElement;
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

  window.MoltenBridge = { create, randomId };
  if (window.parent !== window) {
    const looks = followTheme();
    window.molten = Object.defineProperties(create(frameTransport()), {
      theme: { get: () => looks.theme, enumerable: true },
      onTheme: { value: looks.onTheme, enumerable: true },
    });
  }
})();

// The shell's side of the page bridge: every call a page makes ends up here, and here it is made for one app, as
// the viewer. A context names the app, and nothing a page sends can name another.
//
// Records are read over HTTP and followed with the node's change feed, a request that the node holds until a
// record of that type changes. Each answer is what this viewer may read. Signals go over the gateway's WebSocket.

const RECORD = /^[A-Z][A-Za-z0-9_]{0,63}$/;
const MOVE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const APP = /^[a-z][a-z0-9_-]{0,63}$/;
const ID = /^[A-Za-z0-9_.~-]{1,96}$/;

function check(what, pattern, value) {
  if (typeof value !== "string" || !pattern.test(value)) throw { status: 400, code: "bad_name", why: `${what} is not a name` };
  return value;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A record of which the viewer may read nothing comes without fields that are its own.
const readable = (fields) => fields && Object.keys(fields).some((name) => name !== "created" && name !== "updated");
const row = (r) => ({ id: r.id, position: r.position ?? 0, fields: readable(r.fields) ? r.fields : null });
const at = (record, id) => `tdata/${record}('${encodeURIComponent(id)}')`;

export class Host {
  #session;
  #feeds = new Map(); // "app/Record" -> Feed
  #rooms = new Map(); // "app/Record/id" -> Room

  constructor(session) {
    this.#session = session;
  }

  /** One request about an app, with the viewer's token for it. A token that has ended is asked for again, once. */
  async request(app, method, path, { body, key, signal } = {}) {
    for (let attempt = 0; ; attempt++) {
      const headers = { Authorization: `Bearer ${await this.#session.tokenFor(app)}` };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (key) headers["Idempotency-Key"] = key;
      const url = path === "authorize" ? "/api/authorize" : `/api/automatons/${app}/${path}`;
      const answer = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
      if (answer.status === 401 && attempt === 0) {
        this.#session.forget(app);
        continue;
      }
      const said = await answer.json().catch(() => null);
      if (!answer.ok) throw { status: answer.status, code: said?.code ?? "refused", why: said?.why ?? said?.error ?? `the node answered ${answer.status}` };
      return said;
    }
  }

  /** The HTML of an app's main page, or of its named page `name`, as the viewer may have it. */
  async page(app, name) {
    check("the app", APP, app);
    const path = name ? `/apps/${app}/pages/${check("the page", ID, name)}` : `/apps/${app}/ui/`;
    for (let attempt = 0; ; attempt++) {
      const answer = await fetch(path, { headers: { Authorization: `Bearer ${await this.#session.tokenFor(app)}` } });
      if (answer.status === 401 && attempt === 0) {
        this.#session.forget(app);
        continue;
      }
      if (!answer.ok) throw { status: answer.status, code: "no_page", why: "there is no such page" };
      return answer.text();
    }
  }

  /**
   * What a page of `ctx.app` talks to: `{ call, onEvent, close }`. `ctx.hello()` says who is looking, and
   * `ctx.extra` takes the calls that are about the frame itself.
   */
  serve(ctx) {
    const app = ctx.app;
    const listeners = [];
    const emit = (event) => listeners.forEach((fn) => fn(event));
    const subs = new Map(); // sub -> stop()
    const ops = {
      hello: () => ctx.hello(),
      list: ({ record, query }) => this.#list(app, check("the record", RECORD, record), query ?? {}),
      watch: ({ record, sub }) => {
        const feed = this.#feed(app, check("the record", RECORD, record));
        subs.set(sub, feed.subscribe((rows, gone = []) => emit({ sub, rows, gone })));
      },
      unwatch: ({ sub }) => subs.get(sub)?.(),
      move: (args) => this.#move(app, args),
      can: ({ moves }) => this.#can(app, moves),
      room: ({ record, id, sub }) => {
        const room = this.#room(app, check("the record", RECORD, record), check("the id", ID, id));
        subs.set(sub, room.subscribe((signal) => emit({ sub, ...signal })));
      },
      unroom: ({ sub }) => subs.get(sub)?.(),
      signal: ({ record, id, channel, data }) => {
        this.#room(app, check("the record", RECORD, record), check("the id", ID, id)).send(String(channel).slice(0, 32), data ?? {});
      },
    };
    return {
      call: async (op, args) => {
        const run = ops[op] ?? ctx.extra?.[op];
        if (!run) throw { status: 400, code: "no_such_call", why: `there is no call ${op}` };
        return run(args ?? {});
      },
      onEvent: (fn) => listeners.push(fn),
      close: () => {
        for (const stop of subs.values()) stop();
        subs.clear();
        listeners.length = 0;
      },
    };
  }

  async #list(app, record, { filter, orderby, top }) {
    const query = new URLSearchParams();
    if (filter) query.set("$filter", String(filter));
    if (orderby) query.set("$orderby", String(orderby));
    query.set("$top", String(Math.min(Number(top) || 200, 1000)));
    return (await this.request(app, "GET", `tdata/${record}?${query}`)).rows.map(row);
  }

  async #move(app, { record, id, name, input, key }) {
    check("the record", RECORD, record);
    check("the move", MOVE, name);
    const path = `${at(record, check("the id", ID, id))}/App.${name}`;
    for (let attempt = 0; ; attempt++) {
      try {
        const made = row(await this.request(app, "POST", path, { body: input ?? {}, key: check("the key", ID, key) }));
        // Everything in this browser that watches the type sees it now, not when the feed comes round.
        const feed = this.#feeds.get(`${app}/${record}`);
        if (made.fields) feed?.take([made]);
        else feed?.drop([made.id]);
        return made;
      } catch (error) {
        // No answer, or the node could not reach its database: the same key makes the move at most once.
        const lost = error instanceof TypeError || error.status === 502 || error.status === 503;
        if (!lost || attempt === 3) throw error instanceof TypeError ? { status: 0, code: "offline", why: "the move could not be sent" } : error;
        await sleep(400 * 2 ** attempt);
      }
    }
  }

  async #can(app, moves) {
    if (!Array.isArray(moves) || moves.length > 64) throw { status: 400, code: "bad_input", why: "ask about 64 moves at most" };
    const asked = moves.map((m) => ({
      set: check("the record", RECORD, m.record),
      id: m.id === undefined || m.id === null ? "new" : check("the id", ID, m.id),
      action: check("the move", MOVE, m.move),
      input: m.input ?? {},
    }));
    const said = await this.request(app, "POST", "authorize", { body: { app, moves: asked } });
    return said.answers.map((a) => ({ allowed: a.allowed, code: a.refusal?.code ?? null, why: a.refusal?.why ?? null }));
  }

  #feed(app, record) {
    const name = `${app}/${record}`;
    if (!this.#feeds.has(name)) this.#feeds.set(name, new Feed(this, app, record, () => this.#feeds.delete(name)));
    return this.#feeds.get(name);
  }

  #room(app, record, id) {
    const name = `${app}/${record}/${id}`;
    if (!this.#rooms.has(name)) this.#rooms.set(name, new Room(this.#session, app, record, id, () => this.#rooms.delete(name)));
    return this.#rooms.get(name);
  }
}

/** Every record of one type that the viewer may read, kept up to date for as long as somebody watches. */
class Feed {
  #host; #app; #record; #done;
  #rows = new Map();
  #subs = new Set();
  #loaded = false;
  #stop = new AbortController();

  constructor(host, app, record, done) {
    this.#host = host; this.#app = app; this.#record = record; this.#done = done;
    this.#run();
  }

  subscribe(fn) {
    this.#subs.add(fn);
    if (this.#loaded) fn([...this.#rows.values()]);
    return () => {
      this.#subs.delete(fn);
      if (this.#subs.size === 0) {
        this.#stop.abort();
        this.#done();
      }
    };
  }

  /** Records that are no longer there for the viewer. */
  drop(ids) {
    const gone = ids.filter((id) => this.#rows.delete(id));
    if (this.#loaded && gone.length > 0) for (const fn of this.#subs) fn([], gone);
  }

  /** Every record there is for the viewer now. */
  async #all(get) {
    const all = [];
    let page = `tdata/${this.#record}?$top=500`;
    while (page) {
      const said = await get(page);
      all.push(...said.rows.map(row).filter((r) => r.fields));
      page = said.next ? `tdata/${this.#record}${said.next}&$top=500` : null;
    }
    return all;
  }

  /** Take records as they were read. Those that are news go to everyone who watches, once the type is loaded. */
  take(rows) {
    this.drop(rows.filter((r) => !r.fields).map((r) => r.id));
    const changed = rows.filter((r) => r.fields && (!this.#rows.has(r.id) || r.position > this.#rows.get(r.id).position));
    for (const r of changed) this.#rows.set(r.id, r);
    if (this.#loaded && changed.length > 0) for (const fn of this.#subs) fn(changed);
  }

  async #run() {
    const signal = this.#stop.signal;
    const get = (path) => this.#host.request(this.#app, "GET", path, { signal });
    let wait = 500;
    let after = null;
    while (!signal.aborted) {
      try {
        if (after === null) {
          // The place in the feed first, then the records: what changes in between comes with the feed.
          const start = await get(`tdata/$events?set=${this.#record}&timeout_ms=0`);
          const all = await this.#all(get);
          after = start.after;
          this.take(all);
          this.#loaded = true;
          for (const fn of this.#subs) fn([...this.#rows.values()]);
          continue;
        }
        const asked = Date.now();
        const said = await get(`tdata/$events?set=${this.#record}&after=${after}`);
        after = said.after;
        if (said.rows.length > 0) this.take(said.rows.map(row));
        else {
          // Nothing the viewer may read has changed. A record that they may no longer read says nothing of it
          // here, so look at which are still there.
          const there = new Set((await this.#all(get)).map((r) => r.id));
          this.drop([...this.#rows.keys()].filter((id) => !there.has(id)));
          // A gateway with no room to hold the request answers at once. Do not ask it in a tight loop.
          if (Date.now() - asked < 1000) await sleep(1000);
        }
        wait = 500;
      } catch (error) {
        if (signal.aborted) return;
        await sleep(wait);
        wait = Math.min(wait * 2, 15_000);
      }
    }
  }
}

/** The people who have one record open, to pass signals between. Nothing said here is kept. */
class Room {
  #session; #app; #record; #id; #done;
  #subs = new Set();
  #socket = null;
  #open = false;
  #closed = false;
  #wait = 500;

  constructor(session, app, record, id, done) {
    this.#session = session; this.#app = app; this.#record = record; this.#id = id; this.#done = done;
    this.#connect();
  }

  subscribe(fn) {
    this.#subs.add(fn);
    if (this.#open) fn({ channel: "$open", from: null, data: {} });
    return () => {
      this.#subs.delete(fn);
      if (this.#subs.size === 0) this.#close();
    };
  }

  send(channel, data) {
    if (this.#open) this.#socket.send(JSON.stringify({ type: "EPHEMERAL", channel, data }));
  }

  #close() {
    this.#closed = true;
    this.#socket?.close();
    this.#done();
  }

  async #connect() {
    if (this.#closed) return;
    const again = () => {
      this.#open = false;
      if (!this.#closed) setTimeout(() => this.#connect(), (this.#wait = Math.min(this.#wait * 2, 15_000)));
    };
    let token;
    try {
      token = await this.#session.tokenFor(this.#app);
    } catch {
      return again();
    }
    const base = location.origin.replace(/^http/, "ws");
    const socket = new WebSocket(`${base}/apps/${this.#app}/ws/${this.#record}/${encodeURIComponent(this.#id)}?token=${token}`);
    this.#socket = socket;
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      // The gateway passes signals on once it has shown this socket the record, as the viewer may read it.
      if (m.type === "SNAPSHOT" && !this.#open) {
        this.#open = true;
        this.#wait = 500;
        for (const fn of this.#subs) fn({ channel: "$open", from: null, data: {} });
      }
      if (m.type === "EPHEMERAL") for (const fn of this.#subs) fn({ channel: m.channel, from: m.from, data: m.data });
    };
    socket.onclose = again;
  }
}

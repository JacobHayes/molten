// The shell's side of the page bridge: every call a page makes ends up here, and here it is made for one app of one
// forge, as the viewer. A context names both, and nothing a page sends can name another. Two forges may each have an
// app of the same name, so whatever is kept here for an app is kept by forge and app.
//
// Records are read over HTTP and followed over the gateway's WebSocket, which says each change of a type of
// record that this viewer may read, as the viewer. Signals go over a socket too.
//
// A token says who the viewer is and which app it is for, and nothing of their role: the node reads that from the
// forge's list of people at every request. So somebody whose role changed or who is out of the forge is not told
// by their token. The node refuses them (403, or 404 for an app that is not there for them), and a socket is told
// ERROR when the node next lists them nothing.

import { atForge, atGateway, atPages, providerOf, SYSTEM } from "../../system/address.mjs";
import { take } from "./built.js";
import { FILE } from "./pick-files.js";

const RECORD = /^[A-Z][A-Za-z0-9_]{0,63}$/;
const MOVE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const APP = /^[a-z][a-z0-9_-]{0,63}$/;
const ID = /^[A-Za-z0-9_.~-]{1,96}$/;
/** A place in an app, which a page says and the address holds: a short text on one line. */
const AT = /^[^\u0000-\u001f\u007f]{0,200}$/;
/** The most bytes of one file: what the node keeps for a record, and what the gateway passes on. */
export const FILE_MOST = 8 * 1024 * 1024;

/** The connection that would pay for the runs of `who` in a forge, as the runner picks it (runner/connections.mjs). */
export function connectionFor(connections, forge, who) {
  // A connection that is somebody else's and not lent is not this viewer's to read, and comes without fields.
  // One that its owner has not signed in to yet answers nobody.
  const live = connections.filter((c) => c.fields?.status === "Live" && c.fields.forge === forge.id && ((c.fields.signing ?? "settled") === "settled" || c.fields.checked));
  const own = live.filter((c) => c.fields.owner === who).sort((a, b) => a.fields.created - b.fields.created);
  const lent = live.find((c) => c.id === forge.fields.connection && c.fields.lent);
  return own.find((c) => c.id === forge.fields.prefers?.[who]) ?? (forge.fields.prefers?.[who] === lent?.id ? lent : null) ?? own[0] ?? lent ?? null;
}

function check(what, pattern, value) {
  if (typeof value !== "string" || !pattern.test(value)) throw { status: 400, code: "bad_name", why: `${what} is not a name` };
  return value;
}

/** The parts of Manage that a page may send an admin to. */
const SECTIONS = ["people", "apps", "look", "secrets"];
/** The most characters of JSON that a page keeps for a tab (`quicksilver.keep`). */
const KEEP_MOST = 64 * 1024;

/** What a move takes for one input, from the node's description of it: `{ name, type, ... }`. */
function inputOf(name, schema, required) {
  let said = schema && typeof schema === "object" ? schema : {};
  let optional = !required;
  // Something that may be left out is described as this or nothing.
  if (Array.isArray(said.anyOf)) {
    optional ||= said.anyOf.some((one) => one?.type === "null");
    said = said.anyOf.find((one) => one?.type !== "null") ?? {};
  }
  const kind = (one) => (["string", "integer", "number", "boolean", "array", "object"].includes(one?.type) ? one.type : "any");
  const text = (value) => String(value).slice(0, 120);
  return {
    name: text(name), type: kind(said),
    ...(optional ? { optional: true } : {}),
    ...(Array.isArray(said.enum) ? { options: said.enum.slice(0, 64).map(text) } : {}),
    ...(said.type === "array" ? { of: kind(said.items) } : {}),
    ...(typeof (said.description ?? said.items?.description) === "string" ? { hint: text(said.description ?? said.items.description) } : {}),
  };
}

/** What a page says goes with a question: files it attached, and files that records keep, which are its own app's if it names no other. */
function filesOf(files, app) {
  return (Array.isArray(files) ? files : []).map((file) => ({
    app: file?.thing ? String(file.app || app) : "", thing: String(file?.thing ?? ""), id: String(file?.id ?? ""),
    name: String(file?.name || file?.id || "").slice(0, 120), kind: String(file?.kind ?? "").slice(0, 120), size: Math.max(0, Math.floor(Number(file?.size)) || 0),
  }));
}

/** An app's record types and their moves, read from what the node says of the app (its OpenAPI description). */
function recordsOf(described) {
  const records = new Map(); // name -> Map<move, { name, opening, input }>
  const of = (name) => records.get(name) ?? records.set(name, new Map()).get(name);
  for (const [path, said] of Object.entries(described?.paths ?? {})) {
    const m = /^\/tdata\/([A-Z][A-Za-z0-9_]{0,63})(\('\{id\}'\))?(?:\/App\.([A-Za-z_][A-Za-z0-9_]{0,63}))?$/.exec(path);
    if (!m) continue;
    const moves = of(m[1]);
    if (!m[3]) continue;
    const move = moves.get(m[3]) ?? moves.set(m[3], { name: m[3], opening: false, input: [] }).get(m[3]);
    // A move that makes a record has an address without an id as well.
    if (!m[2]) move.opening = true;
    const body = said?.post?.requestBody?.content?.["application/json"]?.schema;
    if (move.input.length === 0 && body?.properties) move.input = Object.entries(body.properties).slice(0, 64).map(([name, schema]) => inputOf(name, schema, (body.required ?? []).includes(name)));
  }
  return [...records].slice(0, 64).map(([name, moves]) => ({ name, moves: [...moves.values()].slice(0, 64) }));
}

const ROLES = ["viewer", "participant", "editor", "admin"];

/**
 * How far a request of the Requests app is, from its record and the forge's list of people: what
 * `quicksilver.requests.state` answers. It is asked of those it names, or else of everyone in the forge who holds the
 * role it asks for (any role but viewer if it asks for none), its own requester left out unless they answered.
 */
export function requestState(request, forge) {
  const answers = request.answers && typeof request.answers === "object" ? Object.keys(request.answers) : [];
  const named = Array.isArray(request.voters) ? request.voters.map(String) : [];
  const least = Math.max(ROLES.indexOf(request.role || "participant"), 1);
  const gone = Array.isArray(request.gone) ? request.gone.map(String) : [];
  const of = named.length > 0 ? named.filter((id) => !gone.includes(id) || answers.includes(id)) : Object.keys(forge.members ?? {}).filter((id) => ROLES.indexOf(forge.members[id]) >= least && id !== request.requester);
  const waiting = request.status === "Open" ? of.filter((id) => !answers.includes(id)) : [];
  return { status: String(request.status ?? ""), outcome: String(request.outcome ?? ""), answered: answers.length, asked: Math.max(of.length, answers.length + waiting.length), waiting };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A record of which the viewer may read nothing comes without fields that are its own.
const readable = (fields) => fields && Object.keys(fields).some((name) => name !== "created" && name !== "updated");
const row = (r) => ({ id: r.id, position: r.position ?? 0, fields: readable(r.fields) ? r.fields : null });
const at = (record, id) => `tdata/${record}('${encodeURIComponent(id)}')`;

/**
 * Hand bytes that a page made to the person as a download. A sandboxed frame may not do that itself. The shell
 * never goes to them and never shows them: they are saved as the type says nothing can be run from.
 */
function save({ name, data }) {
  const bytes = data instanceof Blob || data instanceof ArrayBuffer || ArrayBuffer.isView(data) || typeof data === "string" ? data : null;
  if (bytes === null) throw { status: 400, code: "bad_input", why: "there is nothing to save" };
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: String(name ?? "").replace(/[\u0000-\u001f/\\]/g, "_").slice(0, 200) || "file" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export class Host {
  #session;
  #feeds = new Map(); // "forge/app/Record" -> Feed
  #rooms = new Map(); // "forge/app/Record/id" -> Room
  #lines = []; // every Line that is open
  #arrivals = new Map(); // "forge/app" -> Set<fn(what)>: the pages of an app that are open and hear what comes
  #arriving = new Map(); // "forge/app" -> { what, at }: what was brought to an app that no page of it has heard yet
  #moving = new Map(); // "forge/app/Record/id" -> the last move on a record that has no answer yet

  /**
   * Resolves once the first screen is up. Until then no socket is opened, so that what is on the screen comes first.
   * It does not wait for ever: a screen that cannot come is no reason not to follow anything.
   */
  settled = new Promise((done) => { this.settle = done; setTimeout(done, 5000); });

  constructor(session) {
    this.#session = session;
  }

  /**
   * One request about an app of a forge, or about Quicksilver's own automaton (`"", SYSTEM`), with the viewer's token for it.
   * With no app it is about all of the forge's (`search?…`), with a token that only reads. A token that has ended (401) is asked for again,
   * once. Whatever else the node refuses is the caller's to hear, as `{ status, code, why }`.
   */
  async request(forge, app, method, path, { body, key, signal } = {}) {
    const about = app === "" ? atForge(forge) : atGateway(forge, app);
    const asked = method === "GET" && await take("gets", `${about}/${path}`);
    if (asked) return asked;
    for (let attempt = 0; ; attempt++) {
      const headers = { Authorization: `Bearer ${await this.#session.tokenFor(forge, app)}` };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (key) headers["Idempotency-Key"] = key;
      const url = path === "authorize" ? "/api/authorize" : `${about}/${path}`;
      const answer = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
      if (answer.status === 401 && attempt === 0) {
        this.#session.forget(forge, app);
        continue;
      }
      const said = await answer.json().catch(() => null);
      if (!answer.ok) throw { status: answer.status, code: said?.code ?? "refused", why: said?.why ?? said?.error ?? `the node answered ${answer.status}` };
      return said;
    }
  }

  /** The HTML of an app's main page, or of its named page `name`, as the viewer may have it. */
  async page(forge, app, name) {
    check("the app", APP, app);
    const path = `${atPages(forge, app)}/${name ? `pages/${check("the page", ID, name)}` : "ui/"}`;
    for (let attempt = 0; ; attempt++) {
      const answer = await fetch(path, { headers: { Authorization: `Bearer ${await this.#session.tokenFor(forge, app)}` } });
      if (answer.status === 401 && attempt === 0) {
        this.#session.forget(forge, app);
        continue;
      }
      if (!answer.ok) throw { status: answer.status, code: "no_page", why: "there is no such page" };
      return answer.text();
    }
  }

  /**
   * What a page of `ctx.app` talks to: `{ call, onEvent, close }`. `ctx.forge()` is the record of the forge the app is
   * in, which Quicksilver's own automaton has none of. `ctx.hello()` says who is looking, `ctx.guest` that it is
   * nobody of the forge, for whom there is no more than the app's own records, and
   * `ctx.extra` takes the calls that are about the frame itself.
   */
  serve(ctx) {
    const app = ctx.app;
    const forge = ctx.forge?.().id ?? "";
    const listeners = [];
    const emit = (event) => listeners.forEach((fn) => fn(event));
    const subs = new Map(); // sub -> stop()
    const ops = {
      hello: () => ctx.hello(),
      list: ({ record, query }) => this.#list(forge, app, check("the record", RECORD, record), query ?? {}),
      watch: ({ record, sub }) => {
        const feed = this.#feed(forge, app, check("the record", RECORD, record));
        subs.set(sub, feed.subscribe((rows, gone = []) => emit({ sub, rows, gone })));
      },
      unwatch: ({ sub }) => subs.get(sub)?.(),
      move: (args) => this.#move(forge, app, args),
      // A page may ask about a move of another app of its forge that the viewer can open, and of no other.
      can: ({ moves }) => this.#can(forge, app, moves, ctx.forge ? async () => (await ctx.hello()).apps.map((one) => one.name) : null),
      room: ({ record, id, sub }) => {
        const room = this.#room(forge, app, check("the record", RECORD, record), check("the id", ID, id));
        subs.set(sub, room.subscribe((signal) => emit({ sub, ...signal })));
      },
      unroom: ({ sub }) => subs.get(sub)?.(),
      signal: ({ record, id, channel, data }) => {
        this.#room(forge, app, check("the record", RECORD, record), check("the id", ID, id)).send(String(channel).slice(0, 32), data ?? {});
      },
    };
    // A page in a sandboxed frame has no clipboard of its own. The person's press in it counts here too.
    ops.copy = async ({ text }) => {
      try {
        await navigator.clipboard.writeText(String(text ?? "").slice(0, 20_000));
      } catch {
        throw { status: 403, code: "not_copied", why: "The browser did not let that be copied." };
      }
      return {};
    };
    ops.save = (file) => save(file ?? {});
    // A page in the Quicksilver app follows a link out of it. In a browser the page does that itself.
    ops.leave = ({ url }) => {
      if (!/^(https?|mailto|tel):/i.test(url)) throw { status: 400, code: "bad_input", why: "that is no address to go to" };
      if (window.quicksilverApp?.open) window.quicksilverApp.open(url); else window.open(url, "_blank", "noopener");
    };
    // A record's file: a page in a frame reaches no server, so the shell sends and fetches the bytes for it, for
    // this app alone and as the viewer. `sub` hears how far it is: `{ sent, of }`.
    const far = (sub) => (sub === undefined || sub === null ? null : (sent, of) => emit({ sub, sent, of }));
    ops.upload = ({ record, id, data, input, sub }) => this.#upload(forge, app, { record, id, data, input }, far(sub));
    ops.file = ({ record, id, sub }) => this.#file(forge, app, check("the record", RECORD, record), check("the id", ID, id), far(sub));
    // What the shell says of the frame itself, as it changes: `ctx.follow` names what there is to hear.
    const follow = { ...ctx.follow };
    ops.follow = ({ what, sub }) => {
      const source = typeof what === "string" && Object.hasOwn(follow, what) ? follow[what] : null;
      if (!source) throw { status: 400, code: "no_such_call", why: "there is nothing of that name to follow" };
      subs.get(sub)?.();
      subs.set(sub, source((value) => emit({ sub, value })));
    };
    ops.at = ({ at, replace }) => ctx.setAt?.(check("the place", AT, at), replace === true);
    // A count is a whole number that fits a badge, whatever the page sent.
    ops.badge = ({ count }) => ctx.badge?.(Math.max(0, Math.min(Math.floor(Number(count)) || 0, 999)));
    // Where somebody was in a page, for the page to pick up after a reload: kept for this tab alone.
    ops.keep = ({ what }) => {
      const text = JSON.stringify(what ?? null);
      if (text.length > KEEP_MOST) throw { status: 400, code: "bad_input", why: "What a page keeps is 64 KB at most." };
      try { sessionStorage.setItem(`quicksilver.kept.${forge}/${app}/${ctx.page ?? ""}`, text); } catch { /* a tab that keeps nothing */ }
    };
    ops.kept = () => {
      try { return JSON.parse(sessionStorage.getItem(`quicksilver.kept.${forge}/${app}/${ctx.page ?? ""}`)); } catch { return null; }
    };
    // Model runs and going elsewhere are for a page that is shown in a forge, to somebody of it.
    if (ctx.forge && !ctx.guest) {
      const mine = (r) => r.fields?.app === app && r.fields.forge === forge;
      /** A chat of this app in this forge, as the viewer may read it. */
      const chat = async (id) => {
        const found = row(await this.request("", SYSTEM, "GET", at("Chat", check("the id", ID, id))));
        if (!mine(found)) throw { status: 404, code: "no_such_chat", why: "this app has no such chat" };
        return found;
      };
      /** An app of this forge that the viewer can open, this one included, as `ready` lists it. */
      const opened = async (name) => {
        const found = (await ctx.hello()).apps.find((one) => one.name === check("the app", APP, name));
        if (!found) throw { status: 404, code: "no_such_app", why: "This forge has no such app for you to open." };
        return found;
      };
      /** The app that this forge uses for requests, if it has one. */
      const requestsOf = () => {
        const used = providerOf(ctx.forge().fields, "requests");
        if (!used) throw { status: 404, code: "no_requests", why: "No app of this forge takes requests. An admin can install Requests under Manage." };
        return used;
      };
      const status = async (id) => {
        const now = ctx.forge();
        const me = this.#session.subject;
        const base = { wide: (now.fields.wide ?? []).includes(app) };
        // In a chat that somebody else keeps, they pay, and what they pay with is theirs to know.
        const kept = id ? await chat(id).catch(() => null) : null;
        const service = this.request("", SYSTEM, "GET", at("Service", "runner")).catch(() => null);
        if (kept && kept.fields.owner !== me) return { ...base, connected: null, payer: kept.fields.owner, title: null, mine: false, running: !!(await service)?.fields?.sealing_key };
        const connections = await this.#list("", SYSTEM, "Connection", { top: 500 });
        const pays = connectionFor(connections, now, me);
        // What the last try of the paying connection found, so a page can say that it does not answer.
        let checked = null;
        try { const read = JSON.parse(pays?.fields.checked || "null"); if (read && typeof read === "object") checked = { ok: read.ok === true, model: typeof read.model === "string" ? read.model : null, models: (Array.isArray(read.models) ? read.models : []).map((m) => (typeof m === "string" ? m : m?.id)).filter((m) => typeof m === "string").slice(0, 500), ...(read.ok !== true && typeof read.plain === "string" && read.plain ? { why: read.plain.slice(0, 200) } : {}) }; } catch { /* not checked yet */ }
        return { ...base, connected: !!pays, payer: me, title: pays?.fields.title ?? null, mine: pays?.fields.owner === me, running: !!(await service)?.fields?.sealing_key, checked };
      };
      // Whether a run would find a model, said now and again whenever a connection, the forge or the runner
      // changes: a connection that is made, lent or picked counts the moment it is.
      follow["agent.status"] = (say) => {
        let said = "";
        let due = 0;
        let over = false;
        const look = () => {
          clearTimeout(due);
          due = setTimeout(async () => {
            const now = await status().catch(() => null);
            const text = JSON.stringify(now);
            if (over || !now || text === said) return;
            said = text;
            say(now);
          }, 60);
        };
        const stops = ["Connection", "Forge", "Service"].map((record) => this.#feed("", SYSTEM, record).subscribe(look));
        look();
        return () => {
          over = true;
          clearTimeout(due);
          for (const stop of stops) stop();
        };
      };
      /** The files that somebody picked for this page: it gets the bytes of these, and of no other of the app that has them. */
      const picked = new Map();
      Object.assign(ops, {
        "files.pick": async ({ most }) => (await ctx.pickFiles(Math.max(1, Math.min(Math.floor(Number(most)) || 1, 100)))).map(({ app: from, id, fields }) => {
          const file = { app: from, thing: FILE, id, name: String(fields.name), kind: String(fields.kind ?? ""), size: Number(fields.bytes?.size ?? fields.size) || 0 };
          picked.set(id, file);
          return file;
        }),
        "files.bytes": async ({ id, sub }) => {
          if (!picked.has(id)) throw { status: 403, code: "not_picked", why: "Nobody picked this file here." };
          const { app: from } = picked.get(id);
          const { fields } = row(await this.request(forge, from, "GET", at(FILE, id)));
          if (!fields || fields.status === "Gone") throw { status: 404, code: "no_such_file", why: "This file is not there any more." };
          // A small text file has its words in the record and no bytes.
          return fields.bytes ? this.#file(forge, from, FILE, id, far(sub)) : new Blob([fields.text ?? ""]);
        },
        "agent.run": ({ id, text, thread, shared, wide, brief, files, connection }) => this.#move("", SYSTEM, {
          record: "Run", id, name: "start", key: id,
          // Which app and which forge is the shell's to say, and whose run it is is whoever is signed in.
          input: { forge, app, thread: String(thread ?? "main"), shared: shared === true, wide: wide === true, text: String(text ?? ""), brief: String(brief ?? ""), files: filesOf(files, app), ...(connection ? { connection: String(connection) } : {}) },
        }),
        // A file that goes with a question: Quicksilver's own automaton keeps it for this app and this person, and
        // shows it to nobody else until it was sent.
        "agent.attach": async ({ id, name, kind, data, sub }) => {
          const called = String(name || "file").replace(/[\u0000-\u001f\u007f]+/g, " ").slice(-120);
          const made = await this.#upload("", SYSTEM, { record: "Attachment", id, data, input: { forge, app, name: called, kind: String(kind ?? "").slice(0, 120) } }, far(sub));
          return { id: made.id, name: called, kind: String(kind ?? "").slice(0, 120), size: made.fields?.bytes?.size ?? 0 };
        },
        "agent.detach": ({ id }) => this.#move("", SYSTEM, { record: "Attachment", id: check("the id", ID, id), name: "drop", input: {}, key: QuicksilverBridge.randomId() }),
        "agent.file": async ({ id, sub }) => {
          const found = row(await this.request("", SYSTEM, "GET", at("Attachment", check("the id", ID, id))));
          if (!mine(found) || found.fields.status === "Gone") throw { status: 404, code: "no_such_file", why: "This file is not there any more." };
          return this.#file("", SYSTEM, "Attachment", id, far(sub));
        },
        "agent.watch": ({ thread, sub }) => {
          const wanted = (r) => mine(r) && (thread === null || thread === undefined || r.fields.thread === thread);
          subs.set(sub, this.#feed("", SYSTEM, "Run").subscribe((rows, gone = []) => emit({ sub, rows: rows.filter(wanted), gone })));
        },
        "agent.open": ({ id }) => this.#move("", SYSTEM, { record: "Chat", id, name: "open", key: id, input: { forge, app } }),
        "agent.chats": ({ sub }) => {
          subs.set(sub, this.#feed("", SYSTEM, "Chat").subscribe((rows, gone = []) => emit({ sub, rows: rows.filter(mine), gone })));
        },
        "agent.invite": async ({ id, readers, users }) => {
          await chat(id);
          const ids = (list) => (Array.isArray(list) ? list.map(String) : []);
          return this.#move("", SYSTEM, { record: "Chat", id, name: "share", input: { readers: ids(readers), users: ids(users) }, key: QuicksilverBridge.randomId() });
        },
        "agent.close": async ({ id }) => {
          await chat(id);
          return this.#move("", SYSTEM, { record: "Chat", id, name: "close", input: {}, key: QuicksilverBridge.randomId() });
        },
        "agent.reopen": async ({ id }) => {
          await chat(id);
          return this.#move("", SYSTEM, { record: "Chat", id, name: "reopen", input: {}, key: QuicksilverBridge.randomId() });
        },
        "agent.status": ({ chat: id }) => status(id),
        // A run of this app in this forge is stopped. Whether this person may stop it is the node's to say.
        "agent.stop": async ({ id }) => {
          // A run that is not this person's to read is not said to be there.
          const found = await this.request("", SYSTEM, "GET", at("Run", check("the id", ID, id))).then(row, () => null);
          if (!found || !mine(found)) throw { status: 404, code: "no_such_run", why: "This app has no such run." };
          return this.#move("", SYSTEM, { record: "Run", id, name: "stop", input: {}, key: QuicksilverBridge.randomId() });
        },
        // What another app of the forge keeps and takes, as the node describes it to this viewer.
        describe: async ({ app: named }) => {
          const found = await opened(named);
          return { title: found.title, records: recordsOf(await this.request(forge, found.name, "GET", "openapi")) };
        },
        // A request in the forge's Requests app, made as the viewer. What a request takes is that app's to say.
        "requests.raise": async ({ id, input }) => {
          const requests = requestsOf();
          if (!input || typeof input !== "object" || Array.isArray(input) || JSON.stringify(input).length > 16_384) throw { status: 400, code: "bad_input", why: "A request is an object of up to 16 KB." };
          const made = await this.#move(forge, requests, { record: "Request", id, name: "ask", input, key: id });
          return { id: made.id, app: requests };
        },
        // How far a request in the forge's Requests app is, read with the viewer's own token for that app, so that
        // the node says whether it is theirs to read. Only how far it is goes to the page, and nothing anyone said.
        "requests.state": async ({ id }) => {
          const found = await this.request(forge, requestsOf(), "GET", at("Request", check("the id", ID, id))).then(row, (error) => { if (error.status === 404) return null; throw error; });
          if (!found?.fields) throw { status: 404, code: "no_such_request", why: "There is no such request in this forge's Requests." };
          return requestState(found.fields, ctx.forge().fields);
        },
        "requests.watch": ({ id, sub }) => {
          check("the id", ID, id);
          let said = "";
          let first = true;
          subs.get(sub)?.();
          subs.set(sub, this.#feed(forge, requestsOf(), "Request").subscribe((rows, gone = []) => {
            const found = rows.find((r) => r.id === id);
            // A request that is not there when the requests were read, or is there no more, is said to be none.
            const now = found?.fields ? requestState(found.fields, ctx.forge().fields) : (first || gone.includes(id)) && !found ? null : undefined;
            first = false;
            if (now === undefined || JSON.stringify(now) === said) return;
            said = JSON.stringify(now);
            emit({ sub, value: now });
          }));
        },
        // One of this app's own themes, put on: for the viewer, or for the forge by an admin who said yes here.
        "look.wear": ({ id, forge }) => ctx.wear(check("the id", ID, id), forge === true),
        // A key for a program of this app's own that works from somewhere else, as the viewer: a machine's
        // program, a worker. The person is asked here, by the shell, and the key is held to this app and to the
        // moves that were named, so it never gives more than the page could do itself while it is open. What it
        // adds is that it lasts: until it is taken back, here or under Settings, or 30 days.
        "key.make": async ({ name, moves, code }) => {
          const label = String(name ?? "").trim().slice(0, 60);
          const held = (Array.isArray(moves) ? moves : []).map((one) => {
            const [record, move, ...more] = String(one).split(".");
            if (more.length > 0) throw { status: 400, code: "bad_name", why: "a move is named as Record.move" };
            return `${app}/${check("the record", RECORD, record)}.${check("the move", MOVE, move)}`;
          });
          if (!label || held.length === 0 || held.length > 32) throw { status: 400, code: "bad_input", why: "a key has a name and 1 to 32 moves it is for" };
          const asked = `Give "${label}" a key?\n\nA program that holds it acts as you in this app of ${ctx.forge().fields.title}, from anywhere, until you take the key back or for 30 days. It makes these moves and no others:\n${held.map((m) => m.slice(app.length + 1)).join(", ")}`;
          if (!confirm(asked)) throw { status: 403, code: "not_given", why: "You did not give the key." };
          const id = QuicksilverBridge.randomId();
          await this.#move("", SYSTEM, { record: "AgentKey", id, name: "make", key: id, input: { name: label, forge } });
          try {
            const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "worker";
            const given = await this.#session.workerKey(id, forge, app, slug, held, { code: code === true });
            // Where Quicksilver is, for the program to come to. A page in a frame cannot see that by itself. With a
            // code, the gateway keeps the key until the program fetches it with the code, once.
            if (code === true) return { id, code: given.code, expiresAt: given.expiresAt, origin: location.origin };
            return { id, key: given.key, expiresAt: given.expiresAt, origin: location.origin };
          } catch (error) {
            await this.#move("", SYSTEM, { record: "AgentKey", id, name: "revoke", key: QuicksilverBridge.randomId(), input: {} }).catch(() => {});
            throw { status: error.status ?? 502, code: "no_key", why: error.message ?? "the key was not given" };
          }
        },
        "key.revoke": async ({ id }) => {
          const found = row(await this.request("", SYSTEM, "GET", at("AgentKey", check("the id", ID, id))));
          if (found.fields?.forge !== forge) throw { status: 404, code: "no_such_key", why: "there is no such key here" };
          if (found.fields.status !== "Live") return { id };
          await this.#move("", SYSTEM, { record: "AgentKey", id, name: "revoke", key: QuicksilverBridge.randomId(), input: {} });
          return { id };
        },
        navigate: (to) => {
          const target = {
            app: to?.app === undefined ? undefined : check("the app", APP, to.app),
            page: to?.page === undefined || to.page === null ? undefined : check("the page", ID, to.page),
            // Where in that app: a place of its own, which the address holds and the page is told.
            at: to?.at === undefined || to.at === null ? "" : check("the place", AT, to.at),
            settings: to?.settings === true,
            // The screen an admin manages the forge on, and which part of it.
            manage: to?.manage === true,
            section: to?.section === undefined || to.section === null ? undefined : SECTIONS.find((part) => part === to.section),
          };
          if (to?.section !== undefined && to.section !== null && !target.section) throw { status: 400, code: "bad_name", why: `A part of Manage is one of ${SECTIONS.join(", ")}.` };
          // What the page that is gone to should show, such as a file: it is told once it is there.
          if (to?.with !== undefined && target.app) this.bring(`${forge}/${target.app}`, to.with);
          return ctx.navigate?.(target);
        },
        arrivals: ({ sub }) => {
          const place = `${forge}/${app}`;
          const hear = (what) => emit({ sub, what });
          const waiting = this.#arriving.get(place);
          this.#arriving.delete(place);
          if (waiting && Date.now() - waiting.at < 30_000) hear(waiting.what);
          const heard = this.#arrivals.get(place) ?? this.#arrivals.set(place, new Set()).get(place);
          heard.add(hear);
          subs.set(sub, () => heard.delete(hear));
        },
      });
    }
    return {
      call: async (op, args) => {
        const run = ops[op] ?? ctx.extra?.[op];
        if (!run && ctx.guest) throw { status: 403, code: "not_for_guests", why: "You are a guest in this app. Its agent, and everything else of the forge it is from, is not for guests." };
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

  /** Bring something to an app of a forge: a page of it that is open hears it now, and else the next one to ask. */
  bring(place, what) {
    if (JSON.stringify(what ?? null).length > 2048) throw { status: 400, code: "bad_input", why: "what goes with a page is 2 KB at most" };
    const open = this.#arrivals.get(place);
    if (open?.size) for (const hear of open) hear(what);
    else this.#arriving.set(place, { what, at: Date.now() });
  }

  async #list(forge, app, record, { filter, orderby, top }) {
    const query = new URLSearchParams();
    if (filter) query.set("$filter", String(filter));
    if (orderby) query.set("$orderby", String(orderby));
    query.set("$top", String(Math.min(Number(top) || 200, 1000)));
    return (await this.request(forge, app, "GET", `tdata/${record}?${query}`)).rows.map(row);
  }

  /**
   * The moves on one record are sent in the order they were made in, each once the one before it is answered. Requests
   * that are under way together may arrive in any order, and one would find a record that is not made yet.
   */
  async #move(forge, app, move) {
    const name = `${forge}/${app}/${move.record}/${move.id}`;
    const before = this.#moving.get(name);
    const made = before ? before.then(() => this.#send(forge, app, move)) : this.#send(forge, app, move);
    const over = made.then(() => {}, () => {});
    this.#moving.set(name, over);
    try {
      return await made;
    } finally {
      if (this.#moving.get(name) === over) this.#moving.delete(name);
    }
  }

  async #send(forge, app, { record, id, name, input, key }) {
    check("the record", RECORD, record);
    check("the move", MOVE, name);
    const path = `${at(record, check("the id", ID, id))}/App.${name}`;
    for (let attempt = 0; ; attempt++) {
      try {
        const made = row(await this.request(forge, app, "POST", path, { body: input ?? {}, key: check("the key", ID, key) }));
        // Everything in this browser that watches the type sees it now, not when the feed comes round.
        const feed = this.#feeds.get(`${forge}/${app}/${record}`);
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

  /**
   * Send the bytes of a record's file, which makes the record's one move that takes a file, with `input` as what
   * else that move takes. The node gives an address for this one file under one key (docs/shell.md, "Files"), so
   * sending it again after no answer came is the same move, made at most once.
   */
  async #upload(forge, app, { record, id, data, input }, said) {
    const path = `${at(check("the record", RECORD, record), check("the id", ID, id))}/$value`;
    const body = data instanceof Blob ? data : data instanceof ArrayBuffer || ArrayBuffer.isView(data) || typeof data === "string" ? new Blob([data]) : null;
    if (body === null) throw { status: 400, code: "bad_input", why: "there is no file to send" };
    const count = (n) => n.toLocaleString("en-US");
    const tooLarge = (most) => ({ status: 413, code: "too_large", why: `A file has ${count(most)} bytes at most${most === FILE_MOST ? " (8 MiB)" : ""}, and this one has ${count(body.size)}.` });
    if (body.size > FILE_MOST) throw tooLarge(FILE_MOST);
    const pass = await this.request(forge, app, "POST", path, { body: { input: input ?? {} }, key: QuicksilverBridge.randomId() }).catch((error) => {
      throw error instanceof TypeError ? { status: 0, code: "offline", why: "the file could not be sent" } : error;
    });
    // The record's own limit, where its app set one below the node's.
    if (body.size > Number(pass.most_bytes ?? FILE_MOST)) throw tooLarge(Number(pass.most_bytes));
    // With what the bytes come to, the node takes nothing that changed on the way. Only a secure page can say it.
    const sum = crypto.subtle ? btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", await body.arrayBuffer())))) : null;
    const put = () => new Promise((resolve, reject) => {
      // A request of this kind says how much of it has gone, which `fetch` does not.
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", `${atGateway(forge, app)}/${path}`);
      xhr.setRequestHeader("Authorization", pass.headers.authorization);
      xhr.setRequestHeader("Idempotency-Key", pass.headers["idempotency-key"]);
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      if (sum) xhr.setRequestHeader("Repr-Digest", `sha-256=:${sum}:`);
      if (said) xhr.upload.onprogress = (event) => said(Math.min(event.loaded, body.size), body.size);
      xhr.onerror = xhr.onabort = xhr.ontimeout = () => reject(new TypeError("no answer"));
      xhr.onload = () => {
        let answer = null;
        try { answer = JSON.parse(xhr.responseText); } catch { /* it said nothing that reads */ }
        if (xhr.status >= 200 && xhr.status < 300 && answer) resolve(answer);
        else reject({ status: xhr.status, code: answer?.code ?? "refused", why: answer?.why ?? answer?.error ?? `the node answered ${xhr.status}` });
      };
      xhr.send(body);
    });
    for (let attempt = 0; ; attempt++) {
      try {
        const made = row(await put());
        said?.(body.size, body.size);
        const feed = this.#feeds.get(`${forge}/${app}/${record}`);
        if (made.fields) feed?.take([made]);
        return made;
      } catch (error) {
        const lost = error instanceof TypeError || error.status === 502 || error.status === 503;
        if (!lost || attempt === 2) throw error instanceof TypeError ? { status: 0, code: "offline", why: "the file could not be sent" } : error;
        await sleep(500 * 2 ** attempt);
      }
    }
  }

  /** The bytes of a record's file as a Blob, as the viewer may read them. The node says no type for them. */
  async #file(forge, app, record, id, said) {
    for (let attempt = 0; ; attempt++) {
      let answer;
      try {
        answer = await fetch(`${atGateway(forge, app)}/${at(record, id)}/$value`, { headers: { Authorization: `Bearer ${await this.#session.tokenFor(forge, app)}` } });
        if (answer.status === 401 && attempt === 0) {
          this.#session.forget(forge, app);
          continue;
        }
        if (!answer.ok) {
          const no = await answer.json().catch(() => null);
          throw { status: answer.status, code: no?.code ?? "refused", why: no?.why ?? no?.error ?? `the node answered ${answer.status}` };
        }
        if (!said || !answer.body) return await answer.blob();
        const of = Number(answer.headers.get("Content-Length")) || 0;
        const pieces = [];
        let got = 0;
        for (const reader = answer.body.getReader(); ;) {
          const { done, value } = await reader.read();
          if (done) break;
          pieces.push(value);
          got += value.length;
          said(got, Math.max(of, got));
        }
        return new Blob(pieces, { type: "application/octet-stream" });
      } catch (error) {
        // No answer, or one that broke off: the bytes did not come, and nothing says the file is not there.
        throw error instanceof TypeError ? { status: 0, code: "offline", why: "The file could not be fetched. Check your connection and try again." } : error;
      }
    }
  }

  /**
   * Which moves the viewer may make. `others()` names the apps besides `app` that an entry may be about (`m.app`):
   * a frame's forge's apps that the viewer can open. Each app is asked about its own moves, as the viewer.
   */
  async #can(forge, app, moves, others = null) {
    if (!Array.isArray(moves) || moves.length > 2048) throw { status: 400, code: "bad_input", why: "ask about 2048 moves at most" };
    // The node answers about 64 at a time: a longer list, as a page with a row for each record asks, goes in parts.
    if (moves.length > 64) {
      const parts = [];
      for (let i = 0; i < moves.length; i += 64) parts.push(moves.slice(i, i + 64));
      return (await Promise.all(parts.map((part) => this.#can(forge, app, part, others)))).flat();
    }
    const open = others && moves.some((m) => m?.app !== undefined && m.app !== null && m.app !== app) ? await others() : [];
    const asked = moves.map((m) => {
      const about = m?.app === undefined || m.app === null ? app : check("the app", APP, m.app);
      if (about !== app && !open.includes(about)) throw { status: 404, code: "no_such_app", why: "This forge has no such app for you to open." };
      return {
        app: about,
        set: check("the record", RECORD, m.record),
        id: m.id === undefined || m.id === null ? "new" : check("the id", ID, m.id),
        action: check("the move", MOVE, m.move),
        input: m.input ?? {},
      };
    });
    const answers = new Array(asked.length);
    await Promise.all([...new Set(asked.map((m) => m.app))].map(async (about) => {
      const at = asked.flatMap((m, i) => (m.app === about ? [i] : []));
      const said = await this.request(forge, about, "POST", "authorize", { body: { app: about, moves: at.map((i) => ({ set: asked[i].set, id: asked[i].id, action: asked[i].action, input: asked[i].input })) } });
      said.answers.forEach((a, n) => { answers[at[n]] = { allowed: a.allowed, code: a.refusal?.code ?? null, why: a.refusal?.why ?? null }; });
    }));
    return answers;
  }

  /**
   * Follow every record of a type of an app of a forge as the viewer may read it: `fn(rows, gone)` gets them all once they
   * are read, and then each change. For the shell's own use, as a page's `watch` is. Answers with a way to stop.
   */
  follow(forge, app, record, fn) {
    return this.#feed(forge, check("the app", APP, app), check("the record", RECORD, record)).subscribe(fn);
  }

  /** What the viewer may read in the apps of a forge may have changed, so everything that is followed there is read again. */
  refresh(forge) {
    for (const [name, feed] of this.#feeds) if (name.startsWith(`${forge}/`)) feed.again();
    for (const line of this.#lines) if (line.forge === forge) line.again();
  }

  #feed(forge, app, record) {
    const name = `${forge}/${app}/${record}`;
    if (!this.#feeds.has(name)) this.#feeds.set(name, new Feed(this, forge, app, record, () => this.#feeds.delete(name)));
    return this.#feeds.get(name);
  }

  #room(forge, app, record, id) {
    const name = `${forge}/${app}/${record}/${id}`;
    if (!this.#rooms.has(name)) this.#rooms.set(name, new Room(this, forge, app, record, id, () => this.#rooms.delete(name)));
    return this.#rooms.get(name);
  }

  /** The connection that what is followed of an app goes over: one for all of it, and another only once that is full. */
  line(forge, app) {
    let line = this.#lines.find((one) => one.forge === forge && one.app === app && one.hasRoom);
    if (!line) this.#lines.push(line = new Line(this.#session, forge, app, () => this.#lines.splice(this.#lines.indexOf(line), 1)));
    return line;
  }
}

/** How much one connection follows, which is the most the gateway lets it. */
const LINE_MOST = 32;
const isNo = (status) => status === 401 || status === 403 || status === 404;

/**
 * One connection to the gateway about one app, for everything that is followed of it here: types of record and single ones.
 * It is open for as long as anything is. Each `part` hears what is about it: `begin()` when it is to ask, on each connection
 * anew, `hears(message)`, `refused()` when the viewer has no token for the app, and `lost()` when the connection ended.
 */
class Line {
  #session; #done;
  #parts = new Map(); // "Record" or "Record/id" -> part
  #socket = null;
  #over = false;
  #poked = false;
  #wake = null;

  constructor(session, forge, app, done) {
    this.#session = session; this.forge = forge; this.app = app; this.#done = done;
    this.#run();
  }

  get hasRoom() { return !this.#over && this.#parts.size < LINE_MOST; }

  join(name, part) {
    this.#parts.set(name, part);
    if (this.#socket?.readyState === WebSocket.OPEN) part.begin();
  }

  /** `asked` is what the part asked to follow. */
  leave(name, asked) {
    if (!this.#parts.delete(name)) return;
    if (this.#parts.size > 0) return this.send({ type: "UNSUBSCRIBE", ...asked });
    this.#over = true;
    this.#socket?.close();
    this.#wake?.();
    this.#done();
  }

  send(message) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  /** Connect again now, and do not wait if that was just refused. */
  again() {
    this.#poked = true;
    if (this.#wake) this.#wake();
    else this.#socket?.close();
  }

  #tell(what, ...said) { for (const part of [...this.#parts.values()]) part[what](...said); }

  #pause(ms) {
    return new Promise((done) => {
      const timer = setTimeout(done, ms);
      this.#wake = () => { clearTimeout(timer); done(); };
    }).then(() => { this.#wake = null; });
  }

  /** One socket, from when it opens to when it closes. Answers with its code, and whether it was told nothing but no. */
  #follow(token) {
    return new Promise((closed) => {
      const socket = (this.#socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}${atPages(this.forge, this.app)}/ws?token=${token}`));
      let refused = false;
      let shown = false;
      socket.onopen = () => this.#tell("begin");
      socket.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.type === "ERROR") refused ||= isNo(m.status);
        if (m.type === "CHANGES" || m.type === "SNAPSHOT") shown = true;
        this.#parts.get(m.set ?? `${m.record}/${m.id}`)?.hears(m);
      };
      socket.onclose = ({ code }) => {
        this.#tell("lost");
        closed({ code, refused: refused && !shown });
      };
    });
  }

  async #run() {
    let wait = 500;
    while (!this.#over) {
      this.#poked = false;
      let ended;
      let lived = false;
      try {
        const token = await this.#session.tokenFor(this.forge, this.app);
        if (this.#over) return;
        const began = Date.now();
        ended = await this.#follow(token);
        lived = Date.now() - began > 5000;
      } catch (error) {
        // The gateway gives no token for an app to somebody who is not in its forge.
        ended = { code: 0, refused: error.status === 401 || error.status === 403 };
        if (ended.refused) this.#tell("refused");
      }
      if (this.#over) return;
      // 1008 is the gateway's word for a token that has ended, and a socket that it does not open at all may be
      // one whose token it no longer takes. Being let read nothing says nothing against the token.
      if (ended.code === 1008 || (!lived && !ended.refused)) this.#session.forget(this.forge, this.app);
      if (lived) wait = 500;
      if (this.#poked || (ended.code === 1008 && lived)) continue;
      // Somebody who may read nothing here is not asked about in a tight loop. `again` ends the wait.
      await this.#pause(ended.refused ? Math.max(wait, 4000) : wait);
      wait = Math.min(wait * 2, ended.refused ? 60_000 : 15_000);
    }
  }
}

/** The most records that are read in one request before a type is followed, which is the most the node gives. */
const FIRST_MOST = 1000;

/** Every record of one type that the viewer may read, kept up to date for as long as somebody watches. */
class Feed {
  #host; #forge; #app; #record; #done;
  #rows = new Map();
  #subs = new Set();
  #loaded = false;
  #stop = new AbortController();
  #line = null;
  #after = null; // where the type's changes stand, once that was said
  #whole = true; // whether to read every record again once the type is followed anew
  #reading = Promise.resolve();
  #wait = 500;
  #timer = null;

  constructor(host, forge, app, record, done) {
    this.#host = host; this.#forge = forge; this.#app = app; this.#record = record; this.#done = done;
    this.#start();
  }

  subscribe(fn) {
    this.#subs.add(fn);
    if (this.#loaded) fn([...this.#rows.values()]);
    return () => {
      this.#subs.delete(fn);
      if (this.#subs.size === 0) {
        this.#stop.abort();
        clearTimeout(this.#timer);
        this.#line?.leave(this.#record, { set: this.#record });
        this.#done();
      }
    };
  }

  /** Records that are no longer there for the viewer. */
  drop(ids) {
    const gone = ids.filter((id) => this.#rows.delete(id));
    if (this.#loaded && gone.length > 0) for (const fn of this.#subs) fn([], gone);
  }

  /** Take records as they were read. Those that are news go to everyone who watches, once the type is loaded. */
  take(rows) {
    this.drop(rows.filter((r) => !r.fields).map((r) => r.id));
    // The same record with other fields than before is news too: the viewer may read more of it by now, or less.
    const fields = (r) => Object.keys(r.fields).length;
    const news = (r, had) => !had || r.position > had.position || (r.position === had.position && fields(r) !== fields(had));
    const changed = rows.filter((r) => r.fields && news(r, this.#rows.get(r.id)));
    for (const r of changed) this.#rows.set(r.id, r);
    if (this.#loaded && changed.length > 0) for (const fn of this.#subs) fn(changed);
  }

  /**
   * Every record of the type, in one request and before it is followed. The node says with them where the type's
   * changes stand, which is where following goes on from. A type with more records than one answer holds is read as it is
   * once it is followed.
   */
  async #start() {
    try {
      const said = await this.#host.request(this.#forge, this.#app, "GET", `tdata/$events?set=${this.#record}&$top=${FIRST_MOST}`, { signal: this.#stop.signal });
      if (said.rows.length < FIRST_MOST) {
        this.#after = said.after;
        this.#whole = false;
        this.#load(said.rows.map(row));
      }
    } catch (error) {
      if (isNo(error?.status)) this.#out();
    }
    await this.#host.settled;
    if (this.#stop.signal.aborted) return;
    this.#line = this.#host.line(this.#forge, this.#app);
    this.#line.join(this.#record, this);
  }

  /** Take what there is, and tell everyone who watches that this is all of it, if they were told nothing yet. */
  #load(rows) {
    this.take(rows);
    if (this.#loaded) return;
    this.#loaded = true;
    for (const fn of this.#subs) fn([...this.#rows.values()]);
  }

  /** Every record there is for the viewer now, and none that is there no more. */
  async #all() {
    const get = (path) => this.#host.request(this.#forge, this.#app, "GET", path, { signal: this.#stop.signal });
    const all = [];
    const before = new Map(this.#rows);
    let page = `tdata/${this.#record}?$top=500`;
    while (page) {
      const said = await get(page);
      all.push(...said.rows.map(row).filter((r) => r.fields));
      page = said.next ? `tdata/${this.#record}${said.next}&$top=500` : null;
    }
    const there = new Set(all.map((r) => r.id));
    // One that came while these were read, from a move of this browser's own, is newer than what was read.
    this.drop([...before.keys()].filter((id) => !there.has(id) && this.#rows.get(id) === before.get(id)));
    this.#load(all);
  }

  /** The viewer is let read nothing of this type, or no longer, so there is nothing of it for them. */
  #out() {
    this.drop([...this.#rows.keys()]);
    this.#load([]);
  }

  /** Read everything again once the type is asked for again: the viewer's role may have changed. */
  again() {
    this.#after = null;
    this.#whole = true;
  }

  /**
   * Ask for the type. The gateway says where its changes stand, and then every change that this viewer may read. All but
   * the first time, all the records are read once that first word has come, so nothing that changes in between is missed, and
   * one that the viewer may read no more is found.
   */
  begin() {
    clearTimeout(this.#timer);
    this.#line.send({ type: "SUBSCRIBE", set: this.#record, ...(this.#after === null ? {} : { after: this.#after }) });
  }

  hears(m) {
    // The node lists this viewer nothing of the type, or no longer: they left the forge, or their role reads none of it.
    // The gateway has stopped following it.
    if (m.type === "ERROR") return m.status < 500 && this.refused();
    if (m.type !== "CHANGES") return;
    this.#after = m.after;
    // What the viewer may read no more comes as `gone`, though it may be another record that changed: the chat of a run.
    const news = () => { this.take(m.rows.map(row)); this.drop(m.gone ?? []); };
    if (this.#whole) this.#reading = this.#all().then(() => { this.#wait = 500; news(); }).catch((error) => this.#failed(error));
    else this.#reading = this.#reading.then(news);
    this.#whole = false;
  }

  lost() { this.#whole = true; }

  refused() {
    this.#out();
    this.#later(4000, 60_000);
  }

  #failed(error) {
    if (this.#stop.signal.aborted) return;
    this.#line.send({ type: "UNSUBSCRIBE", set: this.#record });
    if (isNo(error?.status)) this.refused();
    else this.#later(0, 15_000);
  }

  /** Ask for the type again after a while, each time a longer one, if no new connection does before. */
  #later(least, most) {
    this.again();
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.begin(), Math.max(this.#wait, least));
    this.#wait = Math.min(Math.max(this.#wait, least) * 2, most);
  }
}

/** Who has one record open, people and programs, to pass signals between and to hear what a program streams. Nothing said here is kept. */
class Room {
  #record; #id; #done;
  #subs = new Set();
  #line = null;
  #open = false;
  #wait = 500;
  #timer = null;

  constructor(host, forge, app, record, id, done) {
    this.#record = record; this.#id = id; this.#done = done;
    host.settled.then(() => {
      if (this.#done === null) return;
      this.#line = host.line(forge, app);
      this.#line.join(`${record}/${id}`, this);
    });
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
    if (this.#open) this.#line.send({ type: "EPHEMERAL", ...this.#own, channel, data });
  }

  get #own() { return { record: this.#record, id: this.#id }; }

  #close() {
    clearTimeout(this.#timer);
    this.#line?.leave(`${this.#record}/${this.#id}`, this.#own);
    this.#done?.();
    this.#done = null;
  }

  begin() {
    clearTimeout(this.#timer);
    this.#line.send({ type: "SUBSCRIBE", ...this.#own });
  }

  hears(m) {
    // The gateway passes signals on once it has shown this connection the record, as the viewer may read it.
    if (m.type === "SNAPSHOT" && !this.#open) {
      this.#open = true;
      this.#wait = 500;
      for (const fn of this.#subs) fn({ channel: "$open", from: null, data: {} });
    }
    if (m.type === "EPHEMERAL" || m.type === "STREAM") for (const fn of this.#subs) fn({ channel: m.channel, from: m.from, data: m.data });
    // The record is not the viewer's to read, or no longer, and nothing more of it comes.
    if (m.type === "ERROR" && m.status < 500) this.refused();
  }

  lost() { this.#open = false; }

  /** Ask for the record again, each time after a longer while, if no new connection does before. */
  refused() {
    this.#open = false;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.begin(), (this.#wait = Math.min(this.#wait * 2, 15_000)));
  }
}

// The steward: does for forges what takes more than any person or agent in them may do.
//
// A forge is a tenant of the node, so an app of a forge is any app that the node runs in that tenant. The steward
// looks at what the node runs and keeps each forge's list (`Forge.apps`) true to it: an app that somebody's agent
// deployed there arrives, and one that was deleted there is gone. Before it says that an app arrived it makes the
// forge's people the people of the app: an app's roles are held by whoever the forge's member list names, and the node
// reads that list on every request once the app has been given it (a grant of the kind `members`). With such a list an
// app is shut to everybody who is on none that it has, whatever its rules say, so it has Quicksilver's own programs as
// one too. An app that an admin put away (`Forge.away`) has the forge's list taken, so nobody gets in, and gets it again
// when it is brought back.
//
// An app that is shared with people outside the forge (`Share`, docs/sharing.md) is given their list the same way, for
// as long as the app is in use and its rules know the role `guest` (`Forge.for_guests`, which the steward says too).
//
// It also says which apps have something for people who are not signed in, by their own rules (`Forge.for_public`).
// Whether any of those is open to them is the forge's to say, and the server's (docs/public-apps.md).
//
// And it says which sizes each app's widgets are made for (`Forge.widgets`), as their pages say it: the home screen is
// laid out from that before any widget is there.
//
// And it says what each app provides to the rest of Quicksilver (`Forge.offers`, `Forge.providers`) and where it keeps
// answers for other apps (`Forge.tells`), as the app's own source declares it, whoever wrote it:
//
//   @quicksilver.provides("files")      the shell's file picker uses this app. One line may name several
//   @quicksilver.tells("Request")       `courier.mjs` carries what these records wait to say
//
// Nothing in Quicksilver looks for an app by its name. docs/building-apps.md has what can be provided.
//
// And it keeps the catalog: the apps that a forge can have a copy of its own of. A template is a folder of the
// folder the steward is given, with an `app.json`:
//
//   { "template": true,                  anything else, or no app.json, and the folder is no template
//     "title": "Chores",                 what the catalog calls it
//     "summary": "...",
//     "wide": false,                     its agent wants to act in every app of a forge, which an admin agrees to
//     "agent": true,                     it has an agent of its own. Left out, it has one if a page of it asks for
//                                        model runs (`quicksilver.agent`)
//     "first": false,                    whether a new forge starts with a copy
//     "fills": { "slot": "chat", "page": "chat" } | null,
//                                        the slot of the shell that a copy's named page fills where a forge has
//                                        nothing there yet
//     "source": "chores.blood",          the automaton. The name in it is the template's name, and every copy's
//     "pages": [ { "name": null, "file": "page.html" },
//                { "name": "glance", "title": "Chores to do", "kind": "widget", "file": "widget.html" } ] }
//
// A page with the name null is the app's own page, which has no title and no kind on the node. A named page is of
// the kind "page" or "widget". Pages are HTML.
//
// At each start the steward lists every template in Quicksilver's own automaton. The node runs none of them: when a
// forge wants one (`Forge.wanted`), the steward deploys its source and pages in the forge's tenant and says that it is
// installed, or why not. A copy has the template's own name, so a template that works with another one names it as it
// is (`requests`), and means the forge's own.
//
// The forge keeps what each copy was made from, as hashes (`Forge.made`). When a template changes, a copy that is
// still what it was made as is brought along. One that its forge has changed, in source or in pages, is left as it is.
//
// The node keeps an app as the kernel read it that deployed it, and a later kernel may read the same source
// otherwise. So once for each kernel the steward sends every copy its own source again: the node makes a new version
// of one that reads otherwise now, and nothing of the others.
//
// What an agent from outside, with a person's key, is told about building here (`outside.mjs`) is kept in the record
// `Guide('building')` too.
//
// And it says on what people wrote about Quicksilver (`Feedback`, docs/feedback.md) which commits were running when it
// came in.
//
// Its token is one of the node's installers', so it reaches every forge's apps, with the roles `steward`, which
// Quicksilver's own automaton knows, and `admin`, which an app has to let give grants and deploy.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { quicksilverCommit } from "../cli/install.mjs";
import { atNode, entryOf, guestsOf, OWN_AT_NODE, peopleOf, PROGRAMS, SERVER_OWNERS, shareOf, SYSTEM_TENANT } from "../system/address.mjs";
import { outsideGuide } from "./outside.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The name an automaton has in its source, and those that a source sends to. */
const NAMED = /@temper\.automaton\(\s*name:\s*"([A-Za-z0-9_-]+)"/;
const SENDS_TO = /@temper\.import\([^)]*?automaton:\s*"([A-Za-z0-9_-]+)"/g;
/** A source without its comments, in which nothing is declared. */
const bare = (source) => source.replace(/^\s*\/\/.*$/gm, "");
/** What a source declares to Quicksilver, and the apps that it sends to. */
export function declared(source) {
  const text = bare(source);
  const said = (word) => [...text.matchAll(new RegExp(`^\\s*@quicksilver\\.${word}\\(([^)]*)\\)`, "gm"))].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((one) => one[1]));
  return { provides: [...new Set(said("provides"))].sort(), tells: said("tells")[0] ?? "", asks: [...text.matchAll(SENDS_TO)].map((m) => m[1]) };
}
const HTML = "text/html; charset=utf-8";
/** Whether two pages are the same page, or both are not there. The app's own page ("") has a body and no more. */
const same = (name, a, b) => (!a && !b) || (!!a && !!b && a.body === b.body && (name === "" || (a.title === b.title && a.kind === b.kind)));

const SIZES = ["small", "medium", "large"];
/** The sizes that the widgets among these pages say they are made for (`<meta name="quicksilver-widget">`), by page. */
function widgetsOf(pages) {
  const said = (body) => /\bcontent\s*=\s*["']([^"']*)/i.exec(/<meta\b[^>]*\bname\s*=\s*["']?quicksilver-widget\b[^>]*>/i.exec(body)?.[0] ?? "")?.[1] ?? "";
  return Object.fromEntries(pages.filter((p) => p.kind === "widget").sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((p) => [p.name, [...new Set(said(p.body).toLowerCase().split(/[\s,]+/))].filter((size) => SIZES.includes(size))]).filter(([, sizes]) => sizes.length > 0));
}

/** What an app is made of, in short: a hash of its source, under "/", and one of each page by name. */
export function madeOf(source, pages) {
  const hash = (what) => createHash("sha256").update(JSON.stringify(what)).digest("hex").slice(0, 16);
  return Object.fromEntries([["/", hash(source)], ...pages.map((p) => [p.name, hash(p.name === "" ? p.body : [p.title, p.kind, p.body])])].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The templates in a folder, by the name in their source. One that cannot be read is left out, and said. */
export function readTemplates(dir, log = () => {}) {
  const found = new Map();
  if (!dir || !existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const at = join(dir, entry.name);
    if (!entry.isDirectory() || !existsSync(join(at, "app.json"))) continue;
    try {
      const said = JSON.parse(readFileSync(join(at, "app.json"), "utf8"));
      if (said.template !== true) continue;
      const source = readFileSync(join(at, said.source), "utf8");
      const name = NAMED.exec(source)?.[1];
      if (!name) throw new Error("its source names no automaton");
      const pages = (said.pages ?? []).map((p) => ({ name: p.name ?? "", title: p.name ? p.title ?? "" : "", kind: p.name ? p.kind ?? "page" : "page", body: readFileSync(join(at, p.file), "utf8") }));
      const agent = typeof said.agent === "boolean" ? said.agent : said.wide === true || pages.some((p) => /\bquicksilver\.agent\.\w/.test(p.body));
      found.set(name, { name, title: said.title ?? name, summary: said.summary ?? "", wide: said.wide === true, agent, slot: said.fills?.slot ?? "", page: said.fills?.page ?? "", first: said.first === true, needs: declared(source).asks, made: JSON.stringify(madeOf(source, pages)), source, pages });
    } catch (error) {
      log(`the template in ${entry.name} is left out: ${error.message}`);
    }
  }
  return found;
}

/** The commits that Quicksilver and its kernel run at, as far as this copy of Quicksilver knows them: "" where it does not. */
export function commits() {
  const top = join(dirname(fileURLToPath(import.meta.url)), "..");
  const said = (look) => { try { return look().trim().slice(0, 64); } catch { return ""; } };
  return {
    quicksilver: said(() => quicksilverCommit(top)),
    kernel: said(() => readFileSync(join(top, ".quicksilver/kernel/current"), "utf8")) || said(() => readFileSync(join(top, "scripts/kernel.commit"), "utf8")),
  };
}

/**
 * `kernel` says which kernel the node is, and `noted` is the file that keeps the last one whose reading every copy was
 * brought to: without either, no app is sent its source again.
 */
export async function startSteward({ node, token, templates: folder, kernel = "", noted = "", log = () => {} }) {
  const stopping = new AbortController();

  /** A way to ask the node as whoever a token says. The steward's own is `call`. */
  const caller = (token) => async function call(method, path, body, type = "application/json", key = randomBytes(12).toString("hex"), more = {}) {
    const headers = { Authorization: `Bearer ${token()}`, ...more };
    if (method !== "GET") Object.assign(headers, { "Content-Type": type, "Idempotency-Key": key });
    const answer = await fetch(`${node}${path}`, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body), signal: method === "GET" ? stopping.signal : undefined });
    const text = await answer.text();
    let said = null;
    try { said = JSON.parse(text); } catch { /* a page, or nothing */ }
    return { status: answer.status, ok: answer.ok, body: said, text, why: said?.why ?? said?.error ?? `the node answered ${answer.status}` };
  };
  const call = caller(token);
  /** The same, for what has to go well. */
  async function must(what, method, path, body, type) {
    const said = await call(method, path, body, type);
    if (!said.ok) throw new Error(`${what}: ${said.why}`);
    return said;
  }
  const own = (path) => `${OWN_AT_NODE}/tdata/${path}`;
  const one = (record, id) => `${OWN_AT_NODE}/${record}('${encodeURIComponent(id)}')`;

  // ---- What a forge has, and whose people its people are

  const forges = new Map(); // forge -> its fields, as last heard
  const shares = new Map(); // `<forge>.<app>` -> the fields of its Share, for each app that was ever shared
  const held = new Map(); // `<forge>/<app>` -> the lists it was given or has not, as far as this knows
  const installing = new Set(); // `<forge>/<app>` of what the steward is making itself

  /**
   * Say whose an app is: its forge's people's, or nobody's, and its guests' too if it has any. Whether it is so now. The
   * owners of the server go with the forge's people, under a role of their own that means something only in an app that
   * asks for them, as Machines does.
   */
  async function letIn(forge, app, theirs) {
    const key = `${forge}/${app}`, share = shares.get(shareOf(forge, app));
    const guests = theirs && !!share && (forges.get(forge)?.for_guests ?? []).includes(app);
    // Its programs first: until an app has one list of members it is open to whoever its rules are for.
    const lists = [["members", PROGRAMS, true], ["members", peopleOf(forge), theirs], ["listed", SERVER_OWNERS, theirs], ...(share ? [["members", guestsOf(forge, app), guests]] : [])];
    const has = held.get(key) ?? held.set(key, new Map()).get(key);
    for (const [kind, list, given] of lists) {
      if (has.get(list) === given) continue;
      const said = await call("POST", `${atNode(forge, app)}/grants${given ? "" : "/take"}`, { [kind]: list });
      // Taking what it does not have is refused, and is fine.
      if (!said.ok && (given || said.status !== 404)) {
        log(`${key} ${given ? "was not given" : "still has"} the list ${list}: ${said.why}`);
        return false;
      }
      has.set(list, given);
    }
    return true;
  }

  /** Say what each shared app of a forge is called, and whether its guests get in. Whether the forge's shares know it now. */
  async function sayShares(forge) {
    const { apps, titles, for_guests: open } = forges.get(forge);
    let whole = true;
    for (const [id, share] of shares) {
      if (share.forge !== forge) continue;
      const title = titles?.[share.app] ?? "", ready = apps.includes(share.app) && open.includes(share.app);
      if (share.title === title && share.ready === ready) continue;
      const said = await call("POST", `${one("Share", id)}/App.told`, { title, ready });
      if (said.ok) shares.set(id, { ...share, title, ready });
      else {
        log(`what ${share.app} of ${forge} is to its guests was not said: ${said.why}`);
        whole = false;
      }
    }
    return whole;
  }

  /** What an upgrade left as it was, as the server's record has it (`Install.behind`): `<forge>/<app>` -> `{ version, why }`. Null until it was read. */
  let behind = null;
  async function stays(key, version, why) {
    behind.set(key, { version, why });
    const said = await call("POST", `${one("Install", "main")}/App.stays_behind`, { app: key, version, why: why.slice(0, 1000) });
    if (!said.ok) log(`that ${key} was refused its next version was not noted: ${said.why}`);
  }
  async function caughtUp(key) {
    if (!behind.has(key)) return;
    const said = await call("POST", `${one("Install", "main")}/App.caught_up`, { app: key });
    if (said.ok) behind.delete(key);
    else log(`that ${key} is no longer behind was not noted: ${said.why}`);
  }
  /** Take off the list what somebody gave another version since, or deleted. */
  async function moved() {
    for (const [key, { version }] of [...behind ?? []]) {
      if (!key.startsWith(`${SYSTEM_TENANT}/`) && !(versions.get(key) <= version)) await caughtUp(key);
    }
  }

  let versions = new Map(); // `<forge>/<app>` -> the version the node runs, as it last said
  let running = null; // the names of what the node runs in each tenant, as it last said
  let asking = new Set(); // `<forge>/<app>` of each whose rules let `anonymous` do something
  let guested = new Set(); // the same of `guest`
  let paged = new Map(); // `<forge>/<app>` -> its named pages and their versions, as the node last said
  const sized = new Map(); // the same, as they were when the sizes of its widgets were last read
  const heard = new Map(); // `<forge>/<app>` -> what its source declares, and the version that says so

  /** What the node said it runs, as the names in each tenant. */
  function names({ automatons }) {
    const by = new Map();
    for (const { tenant, name } of automatons) (by.get(tenant) ?? by.set(tenant, new Set()).get(tenant)).add(name);
    return by;
  }

  /** Hear of every app that is built or deleted. The node holds the question until its list is another. */
  async function look() {
    let after = null;
    let wait = 500;
    while (!stopping.signal.aborted) {
      try {
        const asked = Date.now();
        const said = (await must("what the node runs was not read", "GET", `/status${after === null ? "" : `?after=${after}`}`)).body;
        const news = said.at !== after;
        after = said.at;
        running = names(said);
        asking = new Set(said.automatons.filter((a) => a.for_anonymous).map((a) => `${a.tenant}/${a.name}`));
        guested = new Set(said.automatons.filter((a) => a.for_roles?.includes("guest")).map((a) => `${a.tenant}/${a.name}`));
        paged = new Map(said.automatons.map((a) => [`${a.tenant}/${a.name}`, JSON.stringify(a.pages ?? [])]));
        versions = new Map(said.automatons.map((a) => [`${a.tenant}/${a.name}`, a.version]));
        if (news) {
          tidy();
          await moved();
        }
        else if (Date.now() - asked < 1000) await sleep(1000);
        wait = 500;
      } catch (error) {
        if (stopping.signal.aborted) return;
        log(error.message);
        after = null;
        await sleep(wait);
        wait = Math.min(wait * 2, 15_000);
      }
    }
  }

  let due = false; // whether something changed since `tidy` last went through the forges
  let tidying = false;

  /** Keep each forge's list of apps true to what the node runs in its tenant. Called whenever either changes. */
  async function tidy() {
    due = true;
    if (tidying || !running) return;
    tidying = true;
    for (let wait = 500; due && !stopping.signal.aborted; ) {
      due = false;
      let whole = true;
      for (const forge of [...forges.keys()]) {
        whole = (await compare(forge).catch((error) => { if (!stopping.signal.aborted) log(`the apps of ${forge} were not looked at: ${error.message}`); return false; })) && whole;
      }
      if (whole) { wait = 500; continue; }
      await sleep(wait);
      wait = Math.min(wait * 2, 15_000);
      due = true;
    }
    tidying = false;
  }

  /** Whether everything about one forge's list went as it should. */
  async function compare(forge) {
    if (!forges.has(forge)) return true; // it was closed since
    const { apps, away } = forges.get(forge);
    const here = running.get(forge) ?? new Set();
    let whole = true;
    for (const app of here) {
      if (apps.includes(app) || away.includes(app) || installing.has(`${forge}/${app}`)) continue;
      const said = (await letIn(forge, app, true)) && (await widgets(forge, app)) && (await declares(forge, app)) && (await call("POST", `${one("Forge", forge)}/App.arrived`, { app }));
      if (said?.ok) log(`${app} was built in ${forge}`);
      else whole = false;
    }
    const missing = [...apps, ...away].filter((app) => !here.has(app));
    // The forge may have heard of an app before this heard of it from the node, so the node is asked once more.
    const now = missing.length > 0 && (names((await must("what the node runs was not read", "GET", "/status")).body).get(forge) ?? new Set());
    for (const app of missing) {
      if (now.has(app)) continue;
      held.delete(`${forge}/${app}`);
      sized.delete(`${forge}/${app}`);
      heard.delete(`${forge}/${app}`);
      const said = await call("POST", `${one("Forge", forge)}/App.gone`, { app });
      if (said.ok) log(`${app} of ${forge} was deleted at the node, and left the forge`);
      else whole = false;
    }
    for (const app of [...apps, ...away]) if (here.has(app)) whole = (await widgets(forge, app)) && (await declares(forge, app)) && whole;
    return (await madeFor(forge, here)) && (await people(forge)) && (await sayShares(forge)) && whole;
  }

  /** Say which sizes an app's widgets are made for. Whether the forge knows it now. */
  async function widgets(forge, app) {
    const key = `${forge}/${app}`, now = paged.get(key);
    if (sized.get(key) === now) return true;
    const sizes = widgetsOf([...(await pagesOf(forge, app, "widget")).values()]);
    if (!(await sayWidgets(forge, app, sizes))) return false;
    sized.set(key, now);
    return true;
  }
  async function sayWidgets(forge, app, sizes) {
    const known = forges.get(forge)?.widgets?.[app] ?? {};
    const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((page) => String(a[page]) === String(b[page]));
    if (same(known, sizes)) return true;
    const said = await call("POST", `${one("Forge", forge)}/App.widgets_of`, { app, widgets: sizes });
    if (!said.ok) log(`the widgets of ${app} of ${forge} were not noted: ${said.why}`);
    return said.ok;
  }

  /** Say what an app's source declares. Whether the forge knows it now. */
  async function declares(forge, app) {
    const key = `${forge}/${app}`, version = versions.get(key);
    if (heard.has(key) && heard.get(key).version === version) return true;
    const source = (await must(`the source of ${app} was not read`, "GET", `${atNode(forge, app)}/versions`)).body.versions.at(-1).source;
    return sayDeclared(forge, app, source, version);
  }
  async function sayDeclared(forge, app, source, version) {
    const { provides, tells, asks } = declared(source), known = forges.get(forge);
    if (String([...entryOf(known?.offers, app) ?? []].sort()) !== String(provides) || (entryOf(known?.tells, app) ?? "") !== tells) {
      const said = await call("POST", `${one("Forge", forge)}/App.declares`, { app, provides, tells });
      if (!said.ok) {
        log(`what ${app} of ${forge} provides was not noted: ${said.why}`);
        // What a source says too much of is its own to mend, and comes again with its next version.
        if (said.status >= 500 || said.status === 409) return false;
      }
    }
    heard.set(`${forge}/${app}`, { version, asks });
    return true;
  }
  /** Whether one app of a forge names another in its source as one it sends to. */
  async function sendsTo(forge, app, other) {
    if (heard.get(`${forge}/${app}`)?.asks.includes(other)) return true;
    const said = await call("GET", `${atNode(forge, app)}/versions`);
    if (!said.ok && said.status >= 500) throw new Error(said.why);
    return said.ok && declared(said.body.versions.at(-1).source).asks.includes(other);
  }

  /** Say which apps of a forge have something for people who are not signed in, and which for guests. Whether the forge knows it now. */
  async function madeFor(forge, here) {
    const { apps, away, for_public, for_guests } = forges.get(forge);
    let whole = true;
    for (const app of [...apps, ...away].filter((app) => here.has(app))) {
      for (const [move, found, known, whom] of [["asks_public", asking, for_public, "people who are not signed in"], ["asks_guests", guested, for_guests, "guests"]]) {
        const asks = found.has(`${forge}/${app}`);
        if (asks === known.includes(app)) continue;
        const said = await call("POST", `${one("Forge", forge)}/App.${move}`, { app, asks });
        if (said.ok) log(`${app} of ${forge} has ${asks ? "something" : "nothing"} for ${whom}`);
        else whole = false;
      }
    }
    return whole;
  }

  /** What a forge has in use is its people's, and what an admin put away is nobody's. Whether it is so now. */
  async function people(forge) {
    const { apps, away } = forges.get(forge);
    let whole = true;
    for (const app of apps) whole = (await letIn(forge, app, true)) && whole;
    for (const app of away) whole = (await letIn(forge, app, false)) && whole;
    return whole;
  }

  async function every(record) {
    const all = [];
    let page = `${record}?$top=500`;
    while (page) {
      const said = await call("GET", own(page));
      if (!said.ok) throw new Error(said.why);
      all.push(...said.body.rows);
      page = said.body.next ? `${record}${said.body.next}&$top=500` : null;
    }
    return all;
  }

  async function follow(record, each) {
    let after = null;
    let wait = 500;
    while (!stopping.signal.aborted) {
      try {
        if (after === null) {
          const start = await call("GET", own(`$events?set=${record}&timeout_ms=0`));
          if (!start.ok) throw new Error(start.why);
          await each(await every(record));
          after = start.body.after;
        }
        const asked = Date.now();
        const said = await call("GET", own(`$events?set=${record}&after=${after}`));
        if (!said.ok) throw new Error(said.why);
        after = said.body.after;
        await each(said.body.rows);
        if (said.body.rows.length === 0 && Date.now() - asked < 1000) await sleep(1000);
        wait = 500;
      } catch (error) {
        if (stopping.signal.aborted) return;
        log(`could not read ${record}: ${error.message}`);
        after = null;
        await sleep(wait);
        wait = Math.min(wait * 2, 15_000);
      }
    }
  }

  // ---- What ran when somebody had something to say of Quicksilver

  const ran = commits();

  /** Say on each piece of feedback which commits it was written at, once. */
  async function stamp(rows) {
    if (!(ran.quicksilver || ran.kernel)) return;
    for (const { id, fields } of rows) {
      if (fields.quicksilver || fields.kernel) continue;
      const said = await call("POST", `${one("Feedback", id)}/App.take`, ran);
      if (!said.ok) log(`what ran when the feedback ${id} came in was not written down: ${said.why}`);
    }
  }

  // ---- Pages

  /** The pages an app has on the node, by name, with the app's own page under "". */
  async function pagesOf(forge, app, kind = null) {
    const at = atNode(forge, app);
    const said = (await must(`the pages of ${app} were not read`, "GET", `${at}/surfaces`)).body;
    const pages = new Map();
    if (said.surface_version > 0 && kind !== "widget") pages.set("", { name: "", title: "", kind: "page", body: (await must(`the page of ${app} was not read`, "GET", `${at}/surface`)).text });
    for (const page of said.pages) {
      if (kind && page.kind !== kind) continue;
      pages.set(page.name, { name: page.name, title: page.title, kind: page.kind, body: (await must(`the page ${page.name} of ${app} was not read`, "GET", `${at}/surfaces/${page.name}`)).text });
    }
    return pages;
  }

  /** Make an app's pages the given ones. The node counts every page it is sent as a new one, so one that is there already is not sent. */
  async function setPages(forge, app, pages, have) {
    const at = atNode(forge, app);
    for (const page of pages) {
      if (same(page.name, have.get(page.name), page)) continue;
      const path = page.name === "" ? `${at}/surface` : `${at}/surfaces/${page.name}?title=${encodeURIComponent(page.title)}&kind=${encodeURIComponent(page.kind)}`;
      await must(`${app} did not take its page ${page.name || "of its own"}`, "POST", path, page.body, HTML);
    }
    for (const name of have.keys()) {
      if (name !== "" && !pages.some((p) => p.name === name)) await must(`${app} kept the page ${name}`, "DELETE", `${at}/surfaces/${name}`);
    }
  }

  // ---- The catalog

  const templates = readTemplates(folder, log);

  /** List every template as it is in the folder now, where it is not listed so already. */
  async function list() {
    for (const t of templates.values()) {
      const fills = t.slot ? `${t.slot}=${t.page}` : "";
      const now = (await call("GET", one("Template", t.name))).body?.fields;
      if (now && now.title === t.title && now.summary === t.summary && now.wide === t.wide && now.fills === fills && now.agent === t.agent) continue;
      await must(`the template ${t.name} was not listed`, "POST", `${one("Template", t.name)}/App.list`, { title: t.title, summary: t.summary, wide: t.wide, fills, agent: t.agent });
    }
  }

  /** Every copy of a template that a forge has, as `{ forge, app, made, slots }`. */
  const copies = async () => (await every("Forge")).flatMap(({ id: forge, fields }) => Object.entries(fields.made).filter(([app]) => templates.has(app)).map(([app, made]) => ({ forge, app, made, slots: fields.slots ?? {} })));

  /** Bring each copy that is still what it was made as to what its template is now. Any other is its forge's own. */
  async function bringAlong() {
    // Each part is its own, so what a start that fell brought half along is brought the rest of the way.
    const untouched = (now, before, next) => Object.keys({ ...now, ...before, ...next }).every((part) => now[part] === before[part] || now[part] === next[part]);
    const refused = new Set(); // what is refused now. What was before and is not now is off the list once every copy was read again
    let waiting = (await copies()).filter((c) => c.made !== templates.get(c.app).made);
    // A copy that works with another one (Lunch with Requests) may need the other's next version first, so one that
    // is refused is tried again once the others are through, for as long as that gets any further.
    for (let last = false; waiting.length > 0; ) {
      const again = [];
      for (const copy of waiting) {
        const { forge, app, made, slots } = copy;
        const t = templates.get(app), at = atNode(forge, app), key = `${forge}/${app}`;
        let version = 0;
        try {
          const { versions, current_version } = (await must("its versions were not read", "GET", `${at}/versions`)).body;
          version = current_version;
          const source = versions.at(-1).source, pages = await pagesOf(forge, app);
          if (!untouched(madeOf(source, [...pages.values()]), JSON.parse(made), JSON.parse(t.made))) continue;
          if (source !== t.source) ({ version } = (await must("the node refused the template's source for it", "POST", `${at}/evolve`, { base_version: current_version, source: t.source })).body);
          await setPages(forge, app, t.pages, pages);
          // A slot that shows a page which the app has no more shows what the template fills now.
          const left = Object.entries(slots).filter(([, at]) => at.startsWith(`${app}/`) && !t.pages.some((p) => `${app}/${p.name}` === at)).map(([slot]) => slot);
          await must("the forge was not told", "POST", `${one("Forge", forge)}/App.renewed`, { app, made: t.made, left, slot: left.length > 0 ? t.slot : "", page: t.slot ? `${app}/${t.page}` : "" });
          log(`${app} of ${forge} was brought along with its template`);
          await caughtUp(key);
        } catch (error) {
          if (stopping.signal.aborted) return;
          if (!last) again.push(copy);
          else {
            log(`${app} of ${forge} was not brought along with its template: ${error.message}`);
            refused.add(key);
            await stays(key, version, error.message);
          }
        }
      }
      last = again.length === waiting.length;
      waiting = again;
    }
    return refused;
  }

  /** Send every copy its own source again, once for each kernel, and at each start while one is refused. What is refused goes to `refused`. */
  async function reread(refused) {
    if (!kernel || !noted || (existsSync(noted) && readFileSync(noted, "utf8").trim() === kernel)) return;
    let read = 0, whole = true;
    for (const { forge, app } of await copies()) {
      try {
        const { current_version: now, versions } = (await must("its versions were not read", "GET", `${atNode(forge, app)}/versions`)).body;
        const said = await call("POST", `${atNode(forge, app)}/evolve`, { base_version: now, source: versions.at(-1).source });
        if (said.ok) {
          read++;
          if (refused.has(`${forge}/${app}`)) await stays(`${forge}/${app}`, said.body.version, behind.get(`${forge}/${app}`).why);
          if (said.body.version !== now) log(`${app} of ${forge} is read as this kernel reads it, as version ${said.body.version}`);
        } else if (said.status === 409) read++; // somebody evolved it just now, and that is read the new way
        else if (said.status < 500) {
          whole = false;
          log(`${app} of ${forge} was refused as this kernel reads it, and stays as the one before did: ${said.why}`);
          if (!refused.has(`${forge}/${app}`)) await stays(`${forge}/${app}`, now, `as this kernel reads it: ${said.why}`);
          refused.add(`${forge}/${app}`);
        } else throw new Error(said.why);
      } catch (error) {
        if (stopping.signal.aborted) return;
        whole = false;
        log(`${app} of ${forge} was not sent its source again: ${error.message}`);
      }
    }
    // One that could not be asked or was refused is asked at the next start, with all the others.
    if (whole) writeFileSync(noted, `${kernel}\n`);
    if (read > 0) log(`${read} apps are as the kernel ${kernel.slice(0, 8)} reads them`);
  }

  // ---- What forges want

  /** What a forge is told, in words for whoever asked: the rest of what went wrong is in the log. */
  class Sorry extends Error {}

  /** Make a forge its copy of a template, and say how it went. Whether the forge has its answer. */
  async function install(forge, name) {
    const t = templates.get(name), at = atNode(forge, name), key = `${forge}/${name}`;
    installing.add(key);
    let trouble = "";
    try {
      if (!t) throw new Sorry(`There is no app called ${name} in the catalog.`);
      const { apps, made } = (await must("the forge was not read", "GET", one("Forge", forge))).body.fields;
      const missing = t.needs.filter((app) => !apps.includes(app));
      if (missing.length > 0) throw new Sorry(`${t.title} works with ${missing.map((app) => templates.get(app)?.title ?? app).join(" and ")}, which this forge does not have. Install that first.`);
      const there = await call("GET", `${at}/versions`);
      if (there.status === 410) throw new Sorry(`An app called ${name} was deleted in this forge, and its name is used up.`);
      // One that the forge has already, put away or not, is the forge's as it is. One that is there and that the forge
      // does not know as a copy is either what a start that fell left behind, or an app of the forge's own.
      if (made[name] === undefined) {
        if (there.ok && there.body.versions.at(-1).source !== t.source) throw new Sorry(`This forge has an app of its own called ${name}.`);
        if (!there.ok && there.status !== 404) throw new Error(there.why);
        if (!there.ok) await must("the node refused its source", "POST", `/tenants/${forge}/automatons`, t.source);
        await setPages(forge, name, t.pages, await pagesOf(forge, name));
      }
      if (!(await letIn(forge, name, true))) throw new Error("the app did not take the forge's people");
      await sayWidgets(forge, name, widgetsOf(t.pages)); // with the app, and not a moment after it
      await sayDeclared(forge, name, there.ok ? there.body.versions.at(-1).source : t.source);
    } catch (error) {
      if (stopping.signal.aborted) return false;
      log(`${forge} did not get ${name}: ${error.message}`);
      trouble = error instanceof Sorry ? error.message : `${t.title} could not be installed: ${error.message}`.slice(0, 600);
    }
    const made = trouble ? { title: "", made: "", slot: "", page: "" } : { title: t.title, made: t.made, slot: t.slot, page: t.slot ? `${name}/${t.page}` : "" };
    const said = await call("POST", `${one("Forge", forge)}/App.installed`, { template: name, trouble, ...made });
    installing.delete(key);
    tidy(); // what was made and is not the forge's yet, because the rest of it failed
    if (!said.ok) log(`${forge} was not told about ${name}: ${said.why}`);
    return said.ok;
  }

  const serving = new Map(); // forge -> whether it changed while it was being served

  async function serve(forge) {
    try {
      while (!stopping.signal.aborted) {
        serving.set(forge, false);
        const now = await must("the forge was not read", "GET", one("Forge", forge));
        const [name] = Object.keys(now.body.fields.wanted).sort();
        if (name === undefined) {
          if (serving.get(forge)) continue;
          return;
        }
        // Without an answer the want would be found again at once. It is found at the next change or start.
        if (!(await install(forge, name))) return;
      }
    } catch (error) {
      if (!stopping.signal.aborted) log(`${forge} is not served: ${error.message}`);
    } finally {
      serving.delete(forge);
    }
  }

  /** What a new forge starts with. */
  const first = () => Object.fromEntries([...templates.values()].filter((t) => t.first).map((t) => [t.name, t.wide]));

  function wants(rows) {
    for (const row of rows) {
      if (row.fields.begun === false && row.fields.status === "Open") {
        // Its next change brings it here again, with what it wants.
        call("POST", `${one("Forge", row.id)}/App.begin`, { templates: first() }).then((said) => { if (!said.ok && said.status !== 422) log(`${row.id} was not given what a forge starts with: ${said.why}`); }, () => {});
        continue;
      }
      if (Object.keys(row.fields.wanted ?? {}).length === 0) continue;
      if (serving.has(row.id)) serving.set(row.id, true);
      else {
        serving.set(row.id, false);
        serve(row.id);
      }
    }
  }

  async function catalog() {
    for (let wait = 500; !stopping.signal.aborted; wait = Math.min(wait * 2, 15_000)) {
      try {
        const guide = outsideGuide();
        if ((await call("GET", one("Guide", "building"))).body?.fields?.text !== guide) await must("the guide for agents from outside was not written", "POST", `${one("Guide", "building")}/App.write`, { text: guide });
        await list();
        behind = new Map(Object.entries((await must("the server's record was not read", "GET", one("Install", "main"))).body.fields.behind ?? {}));
        const were = [...behind.keys()].filter((key) => !key.startsWith(`${SYSTEM_TENANT}/`)), refused = await bringAlong();
        reread(refused).then(async () => { for (const key of were) if (!refused.has(key)) await caughtUp(key); }).catch((error) => { if (!stopping.signal.aborted) log(`the apps were not sent their sources again: ${error.message}`); });
        break;
      } catch (error) {
        if (stopping.signal.aborted) return;
        log(`the catalog is not ready: ${error.message}`);
        await sleep(wait);
      }
    }
    await follow("Forge", async (rows) => {
      wants(rows);
      for (const { id, fields } of rows) {
        if (fields.status === "Closed") letGo(id);
        else forges.set(id, fields);
      }
      tidy();
    });
  }

  /** Know nothing more of a forge that is closed, which is being deleted (`removals.mjs`). Nobody is told when its records are erased. */
  function letGo(forge) {
    forges.delete(forge);
    for (const [id, share] of shares) if (share.forge === forge) shares.delete(id);
    for (const known of [held, sized, heard]) for (const key of known.keys()) if (key.startsWith(`${forge}/`)) known.delete(key);
  }
  /** Whether the steward is making a forge a copy of something right now. */
  const makes = (forge) => [...installing].some((key) => key.startsWith(`${forge}/`));

  follow("Feedback", stamp);
  follow("Share", (rows) => {
    for (const { id, fields } of rows) shares.set(id, fields);
    tidy();
  });
  look();
  catalog();

  return { stop: async () => stopping.abort(), stopping: stopping.signal, caller, call, every, one, makes, sendsTo, follow, log };
}

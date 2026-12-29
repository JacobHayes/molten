// The steward: does for forges what takes more than any person or agent in them may do.
//
// It makes a forge's people the people of each of its apps. An app's roles are held by whoever the forge's member
// list names, and the node reads that list on every request once the app has been given it (a grant of the kind
// `listed`). The steward gives that grant when an app comes into a forge and takes it when the app leaves.
//
// And it keeps the catalog: the apps that a forge can have a copy of its own of. A template is a folder of the
// folder the steward is given, with an `app.json`:
//
//   { "template": true,                  anything else, or no app.json, and the folder is no template
//     "title": "Chores",                 what the catalog calls it
//     "summary": "...",
//     "wide": false,                     its agent wants to act in every app of a forge, which an admin agrees to
//     "agent": true,                     it has an agent of its own. Left out, it has one if a page of it asks for
//                                        model runs (`molten.agent`)
//     "fills": { "slot": "ask", "page": "ask" } | null,
//                                        the slot of the shell that a copy's named page fills where a forge has
//                                        nothing there yet
//     "source": "chores.blood",          the automaton. The name in it is the template's name
//     "pages": [ { "name": null, "file": "page.html" },
//                { "name": "glance", "title": "Chores to do", "kind": "widget", "file": "widget.html" } ] }
//
// A page with the name null is the app's own page, which has no title and no kind on the node. A named page is of
// the kind "page" or "widget". Pages are HTML.
//
// At each start the steward makes the node have every template as an automaton of that name with those pages, and
// lists it in Molten's own automaton. When a forge wants a template (`Forge.wanted`), the steward takes the name
// `<template>_<forge id>` for the forge, has the node make the template again under that name (source and pages,
// and none of its records), and says that it is installed. No two forges share a copy, and nobody has a role in
// the template itself.
//
// A template may work with another one: what its source imports from or listens to under a template's name is,
// in a forge's copy, that forge's copy of the other (`requests` becomes `requests_<forge id>`). And a template
// whose records name a move of another app that is to hear how they ended says so with `"tells": "<Record>"`;
// `courier.mjs` makes those moves.
//
// When a template changes, a copy that is still what the template was is brought along. One that its forge's
// agent has changed, in source or in pages, is left as it is.
//
// The node keeps an app as the kernel read it that deployed it, and a later kernel may read the same source
// otherwise. So once for each kernel the steward sends every template and every copy its own source again: the node
// makes a new version of one that reads otherwise now, and nothing of the others.
//
// And it does for an agent from outside what the runner does for the forge's own agent. Such an agent comes with a
// key for a whole forge, takes a name for the forge itself (`Forge.begin_app`) and builds the app at the node, with
// nobody in between. The steward sees the name wait, and when an app of that name has been made since, it tells
// the forge that the app is built, which is when the forge's people become its people. A name whose app was there
// before is let go, and so is one that nothing was built under. What it tells such agents about building here is
// `outside.md` and then `runner/building.md`, kept in the record `Guide('building')`.
//
// And it keeps a forge's lists true to the node: a name that was offered to a forge and that no app on the node
// has is taken back with the reason (`Forge.not_there`), and an app of a forge that was deleted at the node leaves
// the forge (`Forge.lost`).
//
// And it says who reads what people wrote about Molten (`Feedback`, docs/feedback.md): the admins that its forge has
// now, if whoever wrote it is in that forge, with the commits that were running when it came in.
//
// It holds a token of the roles `steward`, which Molten's own automaton lets read who is in each forge and which
// app is whose, and `admin`, which an app has to let give grants, deploy and copy.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const NAMED = /(@temper\.automaton\(\s*name:\s*")([A-Za-z0-9_]+)(")/;
/** A source without its automaton's name, so that a copy and what it was copied from read the same. */
const unnamed = (source) => source.replace(NAMED, "$1$3");
/** Where a source names another automaton that it sends to or hears. */
const OTHERS = /(@temper\.(?:import|subscribe)\([^)]*?automaton:\s*")([A-Za-z0-9_]+)(")/g;
/** A forge's id as part of an automaton's name, which has letters, digits and `_` only. */
const clean = (id) => id.replace(/[^A-Za-z0-9_]/g, "_");
const HTML = "text/html; charset=utf-8";
/** Whether two pages are the same page, or both are not there. The app's own page ("") has a body and no more. */
const same = (name, a, b) => (!a && !b) || (!!a && !!b && a.body === b.body && (name === "" || (a.title === b.title && a.kind === b.kind)));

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
      const name = NAMED.exec(source)?.[2];
      if (!name) throw new Error("its source names no automaton");
      const pages = (said.pages ?? []).map((p) => ({ name: p.name ?? "", title: p.name ? p.title ?? "" : "", kind: p.name ? p.kind ?? "page" : "page", body: readFileSync(join(at, p.file), "utf8") }));
      const agent = typeof said.agent === "boolean" ? said.agent : said.wide === true || pages.some((p) => /\bmolten\.agent\.\w/.test(p.body));
      found.set(name, { name, title: said.title ?? name, summary: said.summary ?? "", wide: said.wide === true, agent, slot: said.fills?.slot ?? "", page: said.fills?.page ?? "", tells: typeof said.tells === "string" ? said.tells : "", source, pages });
    } catch (error) {
      log(`the template in ${entry.name} is left out: ${error.message}`);
    }
  }
  return found;
}

/** What an agent from outside is told: who it is here and how a new app comes into a forge, then how apps are built. */
export function outsideGuide() {
  const here = dirname(fileURLToPath(import.meta.url));
  return `${readFileSync(join(here, "outside.md"), "utf8")}\n${readFileSync(join(here, "../runner/building.md"), "utf8")}`;
}

const adminsOf = (members) => Object.keys(members).filter((who) => members[who] === "admin").sort();

/** The commits that Molten and its kernel run at, as far as this copy of Molten knows them: "" where it does not. */
export function commits() {
  const top = join(dirname(fileURLToPath(import.meta.url)), "..");
  const said = (look) => { try { return look().trim().slice(0, 64); } catch { return ""; } };
  return {
    molten: said(() => process.env.MOLTEN_COMMIT || execFileSync("git", ["-C", top, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })),
    kernel: said(() => readFileSync(join(top, ".molten/kernel/current"), "utf8")) || said(() => readFileSync(join(top, "scripts/kernel.commit"), "utf8")),
  };
}

/**
 * `abandonedMs` is how long a name that an agent took may wait for its app before it is let go. `kernel` says which
 * kernel the node is, and `noted` is the file that keeps the last one whose reading every app was brought to:
 * without either, no app is sent its source again.
 */
export async function startSteward({ node, system, token, templates: folder, kernel = "", noted = "", abandonedMs = 15 * 60_000, log = () => {} }) {
  const stopping = new AbortController();

  /** A way to ask the node as whoever a token says. The steward's own is `call`. */
  const caller = (token) => async function call(method, path, body, type = "application/json", key = randomBytes(12).toString("hex")) {
    const headers = { Authorization: `Bearer ${token()}` };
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
  const own = (path) => `/automatons/${system}/tdata/${path}`;
  const one = (record, id) => `/automatons/${system}/${record}('${encodeURIComponent(id)}')`;

  // ---- Whose people an app's people are

  const listed = new Map(); // app -> the forge whose list it was given
  const awaited = new Map(); // a name that a forge took and whose app is not built yet -> { forge, since }
  const installing = new Set(); // the names that the steward itself is making a copy under
  const listOf = (forge) => `${system}/Forge/${forge}.members`;

  async function tend(rows) {
    for (const row of rows) {
      const { status, forge, building } = row.fields;
      if (status === "Bound" && building) awaited.set(row.id, { forge, since: row.fields.updated ?? Date.now() });
      else awaited.delete(row.id);
      const now = status === "Bound" && !building ? forge : null;
      if (listed.get(row.id) === now) continue;
      const was = listed.get(row.id);
      if (was) {
        const taken = await call("POST", `/automatons/${row.id}/grants/take`, { listed: listOf(was) });
        if (!taken.ok && taken.status !== 404) log(`${row.id} still has the list of ${was}: ${taken.why}`);
      }
      if (now) {
        const given = await call("POST", `/automatons/${row.id}/grants`, { listed: listOf(now) });
        // Asking again for what it has already is refused, and is fine.
        if (!given.ok && given.status !== 409 && given.body?.code !== "no_change") { log(`${row.id} was not given the list of ${now}: ${given.why}`); continue; }
      }
      if (now) listed.set(row.id, now);
      else listed.delete(row.id);
    }
  }

  /**
   * Look at the names that wait for their app. The runner says so itself for what its agents build, and saying it
   * twice changes nothing. An agent from outside has nobody to say it, so this does: an app that was made after
   * its forge took the name was made by an agent of that forge, since nobody else's token reaches the name. One
   * that was there before is somebody else's, and is not this to give to the forge.
   */
  async function arrivals() {
    while (!stopping.signal.aborted) {
      for (const [app, { forge, since }] of [...awaited]) {
        if (installing.has(app)) continue;
        try {
          const there = await call("GET", `/automatons/${app}/versions`);
          if (there.status === 404) {
            if (Date.now() - since < abandonedMs) continue;
            awaited.delete(app);
            await letGo(forge, app);
            log(`${app} was never built for ${forge}, and the name is free again`);
          } else if (there.ok && there.body.versions[0].admitted_at >= since) {
            awaited.delete(app);
            await must("the forge did not take it as built", "POST", `${one("Forge", forge)}/App.settled`, { app });
          } else if (there.ok && Date.now() - since >= Math.min(abandonedMs, 20_000)) {
            // The runner has had its time to say what became of a name that it took.
            awaited.delete(app);
            await letGo(forge, app);
            log(`${app} was there before ${forge} took the name, and the name is let go`);
          }
        } catch (error) {
          if (!stopping.signal.aborted) log(`${app} of ${forge} was not looked at: ${error.message}`);
        }
      }
      await sleep(awaited.size > 0 ? 150 : 400);
    }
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

  // ---- Who reads what people said of Molten

  const admins = new Map(); // forge -> its admins, as they were when its feedback was last looked at
  const ran = commits();

  /** Have each piece of feedback read by the admins its forge has now, if its author is in that forge at all. */
  async function show(rows) {
    for (const { id, fields } of rows) {
      const found = fields.forge ? await call("GET", one("Forge", fields.forge)) : { status: 404 };
      // Without an answer nobody is let go of or let in. The next change or start looks again.
      if (!found.ok && ![403, 404].includes(found.status)) throw new Error(found.why);
      const members = found.body?.fields?.members ?? {};
      const readers = members[fields.author] ? adminsOf(members) : [];
      // What is said already is not said again, or it would be news to this for ever.
      if ((fields.molten || fields.kernel || !(ran.molten || ran.kernel)) && String([...fields.readers].sort()) === String(readers)) continue;
      const said = await call("POST", `${one("Feedback", id)}/App.take`, { readers, ...ran });
      if (!said.ok) log(`the feedback ${id} was not shown to the admins of ${fields.forge}: ${said.why}`);
    }
  }

  /** The feedback of each forge whose admins are others than they were. */
  async function showAgain(rows) {
    const changed = rows.filter((row) => row.fields.members && admins.get(row.id) !== String(adminsOf(row.fields.members)));
    if (changed.length === 0) return;
    await show((await every("Feedback")).filter((one) => changed.some((row) => row.id === one.fields.forge)));
    for (const row of changed) admins.set(row.id, String(adminsOf(row.fields.members)));
  }

  // ---- Pages

  /** The pages an automaton has on the node, by name, with the app's own page under "". */
  async function pagesOf(app) {
    const said = (await must(`the pages of ${app} were not read`, "GET", `/automatons/${app}/surfaces`)).body;
    const pages = new Map();
    if (said.surface_version > 0) pages.set("", { title: "", kind: "page", body: (await must(`the page of ${app} was not read`, "GET", `/automatons/${app}/surface`)).text });
    for (const page of said.pages) {
      pages.set(page.name, { title: page.title, kind: page.kind, body: (await must(`the page ${page.name} of ${app} was not read`, "GET", `/automatons/${app}/surfaces/${page.name}`)).text });
    }
    return pages;
  }

  /** Make an automaton's pages the given ones. The node counts every page it is sent as a new one, so one that is there already is not sent. */
  async function setPages(app, pages, have) {
    for (const page of pages) {
      if (same(page.name, have.get(page.name), page)) continue;
      const path = page.name === "" ? `/automatons/${app}/surface` : `/automatons/${app}/surfaces/${page.name}?title=${encodeURIComponent(page.title)}&kind=${encodeURIComponent(page.kind)}`;
      await must(`${app} did not take its page ${page.name || "of its own"}`, "POST", path, page.body, HTML);
    }
    for (const name of have.keys()) {
      if (name !== "" && !pages.some((p) => p.name === name)) await must(`${app} kept the page ${name}`, "DELETE", `/automatons/${app}/surfaces/${name}`);
    }
  }

  // ---- The catalog

  const templates = readTemplates(folder, log);

  /**
   * Make the node have every template, as it is in the folder now. Every step is asked only if the node does not
   * have it so already, so a start changes nothing where nothing changed.
   */
  async function prepare() {
    const running = new Map((await must("the node's automatons were not read", "GET", "/status")).body.automatons.map((a) => [a.name, a]));
    const held = new Map((await every("App")).filter((a) => a.fields.status === "Bound").map((a) => [a.id, a.fields]));
    // A template that builds on another (Lunch on Requests) can only come after it, so one that is refused is
    // tried again once the others are there, for as long as that gets any further.
    let waiting = [...templates.values()];
    for (let last = false; waiting.length > 0; ) {
     const again = [];
     for (const t of waiting) {
      try {
        // A forge's own app of this name came first. It is the forge's, and no template.
        if (held.has(t.name)) throw new Error(`${t.name} is an app of the forge ${held.get(t.name).forge}`);
        let have = new Map();
        t.past = [];
        if (!running.has(t.name)) {
          await must("the node refused its source", "POST", "/automatons", t.source);
        } else {
          const versions = (await must("its versions were not read", "GET", `/automatons/${t.name}/versions`)).body;
          t.past = versions.versions.map((v) => unnamed(v.source));
          if (versions.versions.at(-1).source !== t.source) await must("the node refused its source", "POST", `/automatons/${t.name}/evolve`, { base_version: versions.current_version, source: t.source });
          have = await pagesOf(t.name);
          await bringAlong(t, have, held, running);
        }
        // Last, because what the template's pages were is how a copy that was not brought along yet is known.
        await setPages(t.name, t.pages, have);
        const fills = t.slot ? `${t.slot}=${t.page}` : "";
        const now = (await call("GET", one("Template", t.name))).body?.fields;
        if (!now || now.title !== t.title || now.summary !== t.summary || now.wide !== t.wide || now.fills !== fills || now.agent !== t.agent) {
          await must("it was not listed", "POST", `${one("Template", t.name)}/App.list`, { title: t.title, summary: t.summary, wide: t.wide, fills, agent: t.agent });
        }
      } catch (error) {
        if (!last) { again.push(t); continue; }
        templates.delete(t.name);
        log(`the template ${t.name} is not offered: ${error.message}`);
      }
     }
     last = again.length === waiting.length;
     waiting = again;
    }
  }

  /** A template's source as a forge's copy has it: the other templates it names are that forge's copies of them. */
  const inForge = (source, forge) => source.replace(OTHERS, (all, before, name, after) => (templates.has(name) ? `${before}${name}_${clean(forge)}${after}` : all));

  /** Whether a source is this template's as that forge has it, now or in a version before, under whatever name. */
  const isOf = (t, source, forge) => [t.source, ...t.past].some((was) => unnamed(inForge(was, forge)) === unnamed(source));

  /**
   * Bring the copies of a template to what the template is now: those whose source is one the template had, and
   * whose pages are each what the template's was or is. Any other was changed in its forge, and is left.
   */
  async function bringAlong(t, old, held, running) {
    const next = new Map(t.pages.map((p) => [p.name, p]));
    for (const [app, { forge, building }] of held) {
      if (building || app !== `${t.name}_${clean(forge)}` || !running.has(app)) continue;
      try {
        const versions = await call("GET", `/automatons/${app}/versions`);
        if (!versions.ok || !isOf(t, versions.body.versions.at(-1).source, forge)) continue;
        const pages = await pagesOf(app);
        const names = new Set([...pages.keys(), ...old.keys(), ...next.keys()]);
        if ([...names].some((name) => !same(name, pages.get(name), old.get(name)) && !same(name, pages.get(name), next.get(name)))) continue;
        const behind = unnamed(versions.body.versions.at(-1).source) !== unnamed(inForge(t.source, forge));
        if (behind) await must("the node refused the template's source for it", "POST", `/automatons/${app}/evolve`, { base_version: versions.body.current_version, source: inForge(t.source, forge).replace(NAMED, `$1${app}$3`) });
        const stale = [...names].some((name) => !same(name, pages.get(name), next.get(name)));
        await setPages(app, t.pages, pages);
        if (behind || stale) log(`${app} was brought along with ${t.name}`);
      } catch (error) {
        log(`${app} was not brought along with ${t.name}: ${error.message}`);
      }
    }
  }

  /** Send every template and every forge's copy of one its own source again, once for each kernel. */
  async function reread() {
    if (!kernel || !noted || (existsSync(noted) && readFileSync(noted, "utf8").trim() === kernel)) return;
    const copies = (await every("App")).filter((a) => a.fields.status === "Bound" && !a.fields.building && [...templates.keys()].some((name) => a.id === `${name}_${clean(a.fields.forge)}`));
    let read = 0, whole = true;
    for (const app of [...templates.keys(), ...copies.map((a) => a.id)]) {
      try {
        const { current_version: now, versions } = (await must("its versions were not read", "GET", `/automatons/${app}/versions`)).body;
        const said = await call("POST", `/automatons/${app}/evolve`, { base_version: now, source: versions.at(-1).source });
        if (said.ok) {
          read++;
          if (said.body.version !== now) log(`${app} is read as this kernel reads it, as version ${said.body.version}`);
        } else if (said.status === 409) read++; // somebody evolved it just now, and that is read the new way
        else if (said.status < 500) log(`${app} stays as the kernel before read it: ${said.why}`);
        else throw new Error(said.why);
      } catch (error) {
        if (stopping.signal.aborted) return;
        whole = false;
        log(`${app} was not sent its source again: ${error.message}`);
      }
    }
    // One that could not be asked is asked at the next start, with all the others.
    if (whole) writeFileSync(noted, `${kernel}\n`);
    log(`${read} apps are as the kernel ${kernel.slice(0, 8)} reads them`);
  }

  // ---- What forges want

  /** Take a name for a forge, as the runner does for an app that an agent builds. The forge takes one at a time. */
  async function take(forge, app) {
    let asked = false;
    for (let tries = 0; tries < 100; tries++) {
      const now = (await must("the forge was not read", "GET", one("Forge", forge))).body.fields;
      if (now.apps.includes(app)) return asked;
      // The forge has answered, and the name was somebody's already.
      if (asked && now.adding === null) throw new Error(`the name ${app} has been some forge's already`);
      if (now.adding === null) asked = (await call("POST", `${one("Forge", forge)}/App.built`, { app })).ok;
      await sleep(100);
    }
    throw new Error(`the forge did not take the name ${app}`);
  }

  /** Let a name go that was taken and whose app was not made. The forge lets one go at a time. */
  async function letGo(forge, app) {
    for (let tries = 0; tries < 50; tries++) {
      const now = (await call("GET", one("Forge", forge))).body?.fields;
      if (!now || !now.apps.includes(app)) return;
      if (now.dropping === null && !(await call("POST", `${one("Forge", forge)}/App.unbuilt`, { app })).ok) return;
      await sleep(100);
    }
  }

  /** Make a forge its copy of a template, and say how it went. Whether the forge has its answer. */
  async function install(forge, name) {
    const t = templates.get(name);
    const app = `${name}_${clean(forge)}`;
    installing.add(app);
    const answer = async (made) => {
      installing.delete(app);
      const fills = made && t.slot ? { fills: t.slot, with: `${app}/${t.page}` } : { fills: "", with: "" };
      const said = await call("POST", `${one("Forge", forge)}/App.installed`, { template: name, app: made ? app : "", ...fills });
      if (!said.ok) log(`${forge} was not told about ${name}: ${said.why}`);
      return said.ok;
    };
    if (!t) {
      log(`${forge} wants ${name}, which is no template`);
      return answer(false);
    }
    try {
      // After a start in the middle, or when it is asked twice, the forge has the name already.
      await take(forge, app);
      const building = (await call("GET", one("App", app))).body?.fields?.building === true;
      const there = await call("GET", `/automatons/${app}/versions`);
      if (there.ok || there.status !== 404) {
        // Only what was made from this template is the copy. An app of the same name that somebody built is theirs.
        if (!there.ok || !isOf(t, there.body.versions.at(-1).source, forge)) throw new Error(`${app} is there, and is not a copy of ${name}`);
      } else {
        if (!building) throw new Error(`the forge has the name ${app}, and no such app is there`);
        // The node copies a source as it is. One that names other templates is written for this forge first.
        const source = inForge(t.source, forge);
        if (source === t.source) await must("the node did not copy it", "POST", `/automatons/${name}/replicate`, { new_name: app });
        else await must("the node refused its source for this forge", "POST", "/automatons", source.replace(NAMED, `$1${app}$3`));
      }
      // One that the forge has in use already is the forge's to change, and is left as it is.
      if (building) {
        await setPages(app, t.pages, await pagesOf(app));
        await must("the forge did not take it as built", "POST", `${one("Forge", forge)}/App.settled`, { app });
      }
      return answer(true);
    } catch (error) {
      if (stopping.signal.aborted) return false;
      log(`${forge} did not get ${name}: ${error.message}`);
      // A name that is taken and not built yet is let go, so that the forge can ask again.
      if ((await call("GET", one("App", app))).body?.fields?.building === true) await letGo(forge, app);
      return answer(false);
    }
  }

  /**
   * Keep each forge's lists true to the node. An offered name that no app on the node has was mistyped or its app
   * was deleted: the forge takes it back and says why. An app of the forge that the node no longer has was
   * deleted there, and leaves the forge. Only an app this has seen built is ever said to be lost.
   */
  async function tidy(rows) {
    const named = rows.filter((row) => (row.fields.offered ?? []).length + (row.fields.apps ?? []).length > 0);
    if (named.length === 0) return;
    const status = await call("GET", "/status");
    if (!status.ok || !Array.isArray(status.body?.automatons)) return;
    const there = new Set(status.body.automatons.map((a) => a.name));
    for (const row of named) {
      for (const app of row.fields.offered ?? []) {
        if (there.has(app)) continue;
        const said = await call("POST", `${one("Forge", row.id)}/App.not_there`, { app });
        if (said.ok) log(`${app} was offered to ${row.id}, and no such app is here`);
      }
      for (const app of row.fields.apps ?? []) {
        if (there.has(app) || listed.get(app) !== row.id || row.fields.dropping !== null) continue;
        const said = await call("POST", `${one("Forge", row.id)}/App.lost`, { app });
        if (said.ok) log(`${app} of ${row.id} was deleted at the node, and left the forge`);
      }
    }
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

  function wants(rows) {
    for (const row of rows) {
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
        await prepare();
        reread().catch((error) => { if (!stopping.signal.aborted) log(`the apps were not sent their sources again: ${error.message}`); });
        break;
      } catch (error) {
        if (stopping.signal.aborted) return;
        log(`the catalog is not ready: ${error.message}`);
        await sleep(wait);
      }
    }
    await follow("Forge", async (rows) => {
      wants(rows);
      await showAgain(rows).catch((error) => { if (!stopping.signal.aborted) log(`who reads the forges' feedback was not looked at: ${error.message}`); });
      await tidy(rows).catch((error) => { if (!stopping.signal.aborted) log(`the forges' lists were not looked at: ${error.message}`); });
    });
  }

  follow("App", tend);
  follow("Feedback", show);
  arrivals();
  catalog();

  return { stop: async () => stopping.abort(), stopping: stopping.signal, call, caller, own, every, follow, templates, log };
}

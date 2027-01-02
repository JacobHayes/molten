// The tender of automations: does what came due, whether anybody has Quicksilver open or not.
//
// An automation's own timer says that a firing is due (`templates/automations/automations.blood`). Something has to
// take it up and do it as the automation's owner. This does, in every forge with an app that provides
// automations (docs/building-apps.md), which here is the template `automations` unless the forge has one of its own:
//
//   - a move: it is made as the owner's agent, with a token the gateway gives for that person, that one app and
//     that one move, so the node judges it by what the owner holds at that moment;
//   - a prompt: it starts a model run as the owner (`Run.start_for`, see docs/automations.md), and says how it ended;
//   - the clocks of an automation's zone: "every day at 9" is counted by the record from the next two times they
//     change, and this writes the next two once those are over;
//   - one that was said plainly (`Automation.schedule`: "every day at 09:00", "every 2 hours"): it works out the
//     instants, in the zone that was named, or the owner's, or this machine's.
//
// A request in Requests for a yes that the automation has since made stale (`Recall`) is the courier's to carry.
//
// It waits at the node for what changes, with one open request for the forges, one for the model runs and one for each
// forge's automations (`tdata/$events`), and looks at a forge when something there did. What no record says by changing
// (the clocks of a zone) and what it may have missed it finds by looking at everything now and then.
//
// It is the runner's: it holds the runner's two tokens and nothing else.
//
//   QUICKSILVER_GATEWAY         where the gateway is, e.g. http://127.0.0.1:18030
//   QUICKSILVER_RUNNER_TOKENS   the folder with the runner's `own.token` and `agents.token`
//   QUICKSILVER_TENDER_EVERY    how often it looks at everything besides, in milliseconds: a minute if not given
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { atGateway, OWN_AT_GATEWAY, providerOf } from "../system/address.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (text, most = 600) => { const said = String(text ?? "").trim(); return said.length > most ? `${said.slice(0, most - 1)}…` : said; };
/** The app that a forge, by its record's fields, uses for automations. */
const appOf = (fields) => providerOf(fields, "automations");
const at = (record, id) => `${record}('${encodeURIComponent(id)}')`;

/** The thread that every model run of one automation is in, and the id of the run of one firing. Both are of the whole install, so the forge is in them. */
export const threadOf = (forge, automation) => `auto-${createHash("sha256").update(`${forge}/${automation}`).digest("hex").slice(0, 24)}`;
export const runId = (forge, automation, n) => `${threadOf(forge, automation)}-${n}`;
/** What the model is told besides the prompt: that nobody is there, and which apps it is held to (`Run.only`). */
export function briefFor(fields) {
  const apps = fields.apps ?? [];
  return [
    `This is the automation "${fields.title}", which runs on a schedule. Nobody is watching, so ask no questions: do what you are told and say in a few sentences what you did.`,
    apps.length ? `Keep to these apps and touch no other: ${apps.join(", ")}.` : "",
  ].filter(Boolean).join("\n");
}

const HALF_DAY = 12 * 60 * 60_000;
/** How many ms a zone's clocks are ahead of UTC at an instant. */
function aheadAt(zone, t) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(t)).map((p) => [p.type, Number(p.value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(t / 1000) * 1000;
}
/**
 * The next two times the clocks of a zone change after `from`, and by how many ms they go forward: what the page
 * counts for its own zone. A zone whose clocks never change has both at `from`, by nothing.
 */
export function shiftsIn(zone, from) {
  const out = [];
  let t = from, ahead = aheadAt(zone, t);
  for (let i = 0; i < 800 && out.length < 2; i++) {
    const later = t + HALF_DAY, then = aheadAt(zone, later);
    if (then !== ahead) {
      let lo = t, hi = later;
      while (hi - lo > 1) { const mid = lo + Math.floor((hi - lo) / 2); if (aheadAt(zone, mid) === ahead) lo = mid; else hi = mid; }
      out.push({ at: hi, by: then - ahead });
      ahead = then;
    }
    t = later;
  }
  while (out.length < 2) out.push({ at: from, by: 0 });
  return out;
}

const MIN = 60_000, DAY = 24 * 60 * MIN;
const WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/**
 * What `Automation.schedule` said plainly, as what the record counts with: `{ plan, zone, first, cycle, wall, s1_at,
 * s1_by, s2_at, s2_by }` for `Automation.planned`, or `{ why }` when it is no time. `fields` are the record's
 * (`every`, `at`, `days`, `zone`, `offset`, `count`), and `fallback` the zone where it names neither a zone nor an offset.
 */
export function planFor(fields, fallback, now = Date.now()) {
  const fixed = !fields.zone && Number.isFinite(fields.offset) && Math.abs(fields.offset) <= 900;
  const zone = fields.zone || (fixed ? "" : fallback);
  let ahead;
  if (fixed) ahead = () => fields.offset * MIN;
  else {
    try { aheadAt(zone, now); } catch { return { why: `"${zone}" is no time zone this install knows. Name one like Europe/Berlin, or give the offset from UTC in minutes.` }; }
    ahead = (t) => aheadAt(zone, t);
  }
  /** The instant at which the wall in that zone shows these numbers. */
  const instant = (y, mo, d, h, mi) => { const wall = Date.UTC(y, mo - 1, d, h, mi); const t = wall - ahead(wall); return wall - ahead(t); };
  /** The date on the wall there, `days` after the one that `now` is in. */
  const dateIn = (days) => { const d = new Date(now + ahead(now) + days * DAY); return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCDay()]; };
  const [a, b] = fixed ? [{ at: now, by: 0 }, { at: now, by: 0 }] : shiftsIn(zone, now);
  const out = (plan, first, cycle) => ({ plan: JSON.stringify(plan), zone, first, cycle, wall: cycle.length > 0, s1_at: a.at, s1_by: a.by, s2_at: b.at, s2_by: b.by });
  const full = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})/.exec(fields.at ?? "");
  const clock = /^(\d{1,2}):(\d{2})$/.exec((fields.at ?? "").trim());
  const [h, mi] = (full ? full.slice(4, 6) : clock ? clock.slice(1, 3) : []).map(Number);
  if (fields.every === "minutes" || fields.every === "hours") {
    // Every so many, from now on, or starting at a time where one is given: "every 2 hours" at 09:00 is 9, 11, 1,
    // from today's nine if that is still to come, and else on from it.
    const n = Math.floor(Number(fields.count));
    if (!(n >= 1 && n <= 1000)) return { why: `Every how many ${fields.every} is said as n, from 1 to 1000.` };
    const gap = n * (fields.every === "minutes" ? MIN : 60 * MIN);
    let start = now + gap;
    if ((fields.at ?? "").trim()) {
      if (!(h >= 0 && h < 24 && mi >= 0 && mi < 60)) return { why: `"${fields.at}" is no time. Say it like 09:00, or leave it out to start from now.` };
      const [y, mo, d] = full ? full.slice(1, 4).map(Number) : dateIn(0);
      start = instant(y, mo, d, h, mi);
      if (start <= now) start += Math.ceil((now - start + 1) / gap) * gap;
    }
    return { plan: JSON.stringify({ kind: "every", n, unit: fields.every, start }), zone, first: start, cycle: [gap], wall: false, s1_at: a.at, s1_by: a.by, s2_at: b.at, s2_by: b.by };
  }
  if (!(h >= 0 && h < 24 && mi >= 0 && mi < 60)) return { why: `"${fields.at}" is no time. Say it like 09:00${fields.every === "once" ? ", or 2027-03-01T17:30 for a day that is not the next one" : ""}.` };
  const time = `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
  if (fields.every === "once" && full) {
    const first = instant(Number(full[1]), Number(full[2]), Number(full[3]), h, mi);
    return first > now - MIN ? out({ kind: "once", start: first }, first, []) : { why: "That time has passed." };
  }
  if (full) return { why: `Something that happens every ${fields.every} has a time alone, like 09:00.` };
  const days = fields.every === "week" ? [...new Set((fields.days ?? []).map((d) => WEEK.indexOf(String(d).trim().toLowerCase().slice(0, 3))))] : [0, 1, 2, 3, 4, 5, 6];
  if (!days.length || days.includes(-1)) return { why: "The days of a week are said as mon, tue, wed, thu, fri, sat and sun." };
  for (let more = 0; more <= 7; more++) {
    const [y, mo, d, weekday] = dateIn(more);
    const first = instant(y, mo, d, h, mi);
    if (first <= now || !days.includes(weekday)) continue;
    if (fields.every === "once") return out({ kind: "once", start: first }, first, []);
    const cycle = [];
    for (let k = 1, last = 0; k <= 7; k++) if (days.includes((weekday + k) % 7)) { cycle.push((k - last) * DAY); last = k; }
    return out(fields.every === "day" ? { kind: "daily", time } : { kind: "weekly", time, days }, first, cycle);
  }
  return { why: "No time was found for it." };
}

export function startTender({ gateway, tokens, every = 60_000, log = () => {} }) {
  const stopping = new AbortController();

  async function call(token, method, path, body, signal = stopping.signal) {
    const headers = { Authorization: `Bearer ${token}` };
    if (method === "POST") Object.assign(headers, { "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") });
    const answer = await fetch(`${gateway}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
    const said = await answer.json().catch(() => null);
    return { status: answer.status, ok: answer.ok, body: said, code: said?.code ?? "", why: said?.why ?? said?.error ?? `Quicksilver answered ${answer.status}` };
  }
  /** Ask an app something as the runner: `app` is where that app is (system/address.mjs). */
  const own = (method, app, path, body) => call(tokens.own(), method, `${app}/tdata/${path}`, body);
  const apps = new Map(); // forge -> the app that has its automations
  const automation = (forge, row, name, input) => own("POST", atGateway(forge, apps.get(forge)), `${at("Automation", row.id)}/App.${name}`, input);
  async function every_(app, record) {
    const all = [];
    let page = `${record}?$top=500`;
    while (page) {
      const said = await own("GET", app, page);
      if (!said.ok) throw new Error(`${record}: ${said.why}`);
      all.push(...said.body.rows);
      page = said.body.next ? `${record}${said.body.next}&$top=500` : null;
    }
    return all;
  }

  /** A token for the owner's agent in one app of their forge, held to the one move, as the gateway gives the runner. */
  async function agentToken(person, forge, app, moves) {
    const answer = await fetch(`${gateway}/auth/agent`, {
      method: "POST", signal: stopping.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.agents()}` },
      body: JSON.stringify({ person, tenant: forge, apps: [app], agent: apps.get(forge), agent_kind: "assistant", moves }),
    });
    const said = await answer.json().catch(() => ({}));
    if (!answer.ok) throw Object.assign(new Error(said.error ?? `the gateway gave no token (${answer.status})`), { status: answer.status });
    return said.token;
  }

  async function settle(forge, row, ok, said, lost = false) {
    const done = await automation(forge, row, "settled", { n: row.fields.n, ok, said: short(said) || (ok ? "Done." : "It failed."), lost });
    if (!done.ok && done.status !== 409 && done.status !== 422) log(`${forge}/${row.id}: its run was not settled: ${done.why}`);
  }

  /** Write the next clock changes of an automation's zone once the ones it has are behind it. */
  const retuned = new Map(); // forge/id -> the change that was last written over
  async function retune(forge, row) {
    const f = row.fields, key = `${forge}/${row.id}`;
    if (!f.wall || !f.zone || !["Active", "Waiting"].includes(f.status) || f.s1_at > Date.now() || retuned.get(key) === f.s1_at) return;
    retuned.set(key, f.s1_at);
    let a, b;
    try { [a, b] = shiftsIn(f.zone, Date.now()); } catch { return; } // a zone this machine does not know
    if ((a.at === f.s1_at && b.at === f.s2_at) || (a.by === 0 && f.s1_by === 0 && f.s2_by === 0)) return; // as it is, or a zone without clock changes
    await automation(forge, row, "retune", { s1_at: a.at, s1_by: a.by, s2_at: b.at, s2_by: b.by });
  }

  /** Make the move an automation names, as its owner's agent. The node says whether the owner may. */
  async function makeMove(forge, here, row) {
    const f = row.fields;
    const taken = await automation(forge, row, "began", { n: f.n, run: "" });
    if (!taken.ok) return; // it is taken up already, or was changed
    if (!here.includes(f.app)) return settle(forge, row, false, `There is no app ${f.app} in this forge.`);
    let input;
    try { input = f.input.trim() ? JSON.parse(f.input) : {}; } catch { return settle(forge, row, false, "What the move is given is not JSON."); }
    let token;
    try {
      token = await agentToken(f.owner, forge, f.app, [`${f.app}/${f.record}.${f.move_name}`]);
    } catch (error) {
      // The gateway gives no token for somebody who is not in the forge.
      return settle(forge, row, false, error.status === 403 ? "Its owner is no longer in this forge, so it stopped." : `No token for its owner: ${error.message}`, error.status === 403);
    }
    // A record of its own for each firing where none is named. The key makes a firing's move once, whatever is retried.
    const id = f.thing || `auto-${row.id.slice(0, 40)}-${f.n}`;
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": runId(forge, row.id, f.n) };
    const answer = await fetch(`${gateway}${atGateway(forge, f.app)}/tdata/${at(f.record, id)}/App.${f.move_name}`, { method: "POST", headers, body: JSON.stringify(input), signal: stopping.signal });
    const said = await answer.json().catch(() => null);
    // The page says which app next to it, by the name people know it by.
    if (answer.ok) return settle(forge, row, true, `${f.record}.${f.move_name} was made.`);
    // The node says why in a sentence of its own, whoever reads it: that its owner may not, or what the app's rules found wrong.
    return settle(forge, row, false, `${f.record}.${f.move_name} was refused: ${said?.why ?? said?.error ?? `the node answered ${answer.status}`}`);
  }

  /** Start a prompt's model run as its owner. */
  async function startRun(forge, row) {
    const f = row.fields;
    const id = runId(forge, row.id, f.n);
    const taken = await automation(forge, row, "began", { n: f.n, run: id });
    if (!taken.ok) return;
    const started = await own("POST", OWN_AT_GATEWAY, `${at("Run", id)}/App.start_for`, { user: f.owner, forge, app: apps.get(forge), thread: threadOf(forge, row.id), wide: true, text: f.text, brief: briefFor(f), only: f.apps, moves: f.moves });
    if (!started.ok && started.status !== 409) await settle(forge, row, false, `The run was not started: ${started.why}`);
  }

  /** Work out the instants of one that was said plainly, in its zone, its owner's, or this machine's. */
  const planning = new Set(); // forge/id/rev that this has answered
  async function plan(forge, row, rows) {
    const f = row.fields, key = `${forge}/${row.id}/${f.rev}`;
    if (!["Active", "Waiting", "Paused"].includes(f.status) || planning.has(key)) return;
    planning.add(key);
    const theirs = rows.filter((r) => r.fields.owner === f.owner && r.fields.zone && !r.fields.unplanned).sort((a, b) => b.fields.updated - a.fields.updated)[0]?.fields.zone;
    const said = planFor(f, theirs || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    const done = said.why ? await automation(forge, row, "unplannable", { why: said.why }) : await automation(forge, row, "planned", said);
    if (!done.ok) { planning.delete(key); log(`${forge}/${row.id}: its times were not written: ${done.why}`); }
  }

  /** Say how the run of a firing ended. */
  async function followRun(forge, row) {
    awaited.set(row.fields.run, forge);
    const run = await own("GET", OWN_AT_GATEWAY, at("Run", row.fields.run));
    if (run.status === 404) return; // `began` is said a moment before it is started
    const { status, reply } = run.body?.fields ?? {};
    if (status === "Done") await settle(forge, row, true, reply);
    if (status === "Failed") await settle(forge, row, false, reply);
  }

  // ---- When to look

  const awaited = new Map(); // a model run that an automation waits for -> its forge
  const changed = new Set(); // the forges in which something changed since they were looked at
  let everything = true; // whether all of them are to be looked at
  let again = () => {};
  /** Look at a forge, or at all of them, as soon as what goes on now is done. */
  function wake(forge) {
    if (forge) changed.add(forge); else everything = true;
    again();
  }

  /** Hand on each change of a record type of an app, for as long as `ending` lets it. */
  async function follow(app, record, each, ending = stopping.signal) {
    let after = null;
    let wait = 500;
    while (!ending.aborted) {
      try {
        const asked = Date.now();
        const said = await call(tokens.own(), "GET", `${app}/tdata/$events?set=${record}&${after === null ? "timeout_ms=0" : `after=${after}`}`, undefined, ending);
        if (!said.ok) throw new Error(said.why);
        // Whatever changed before it began to listen, or while it could not, is found by looking.
        each(after === null ? null : said.body.rows);
        if (after !== null && said.body.rows.length === 0 && Date.now() - asked < 1000) await sleep(1000);
        after = said.body.after;
        wait = 500;
      } catch (error) {
        if (ending.aborted) return;
        if (wait === 500) log(`${app}: its ${record} records are not followed for now: ${error.message}`);
        after = null;
        await sleep(wait);
        wait = Math.min(wait * 2, 15_000);
      }
    }
  }

  const following = new Map(); // forge -> what ends following its automations
  function followForges(forges) {
    for (const { id: forge, fields } of forges) {
      const app = appOf(fields);
      if (apps.get(forge) === app) continue;
      following.get(forge)?.abort();
      apps.set(forge, app);
      const ending = new AbortController();
      following.set(forge, ending);
      follow(atGateway(forge, app), "Automation", (rows) => { if (rows === null || rows.length > 0) wake(forge); }, AbortSignal.any([ending.signal, stopping.signal]));
    }
    for (const [forge, ending] of following) if (!forges.some((row) => row.id === forge)) { ending.abort(); following.delete(forge); apps.delete(forge); }
  }

  /** Look at these forges, or at all, and do what is due there. Says whether some of it has to be tried again. */
  async function round(only) {
    let failed = false;
    const forges = (await every_(OWN_AT_GATEWAY, "Forge")).filter((row) => appOf(row.fields));
    followForges(forges);
    for (const { id: forge, fields: { apps: here } } of forges.filter((row) => !only || only.has(row.id))) {
      try {
        const rows = await every_(atGateway(forge, apps.get(forge)), "Automation");
        for (const [run, its] of awaited) if (its === forge && !rows.some((row) => row.fields.run === run && row.fields.state === "Running")) awaited.delete(run);
        for (const row of rows) {
          const f = row.fields;
          if (f.unplanned) { await plan(forge, row, rows).catch(() => { failed = true; }); continue; }
          await retune(forge, row).catch(() => {});
          if (f.state === "Due") await (f.does === "prompt" ? startRun(forge, row) : makeMove(forge, here, row));
          else if (f.state === "Running" && f.run) await followRun(forge, row);
        }
      } catch (error) {
        failed = true;
        if (!stopping.signal.aborted) log(`${forge}: ${error.message}`);
      }
    }
    return failed;
  }

  // A forge's record changes with much that is nothing to this: what matters is which app has its automations.
  follow(OWN_AT_GATEWAY, "Forge", (rows) => { if (rows === null || rows.some((row) => appOf(row.fields) !== (apps.get(row.id) ?? ""))) wake(); });
  // Every model run of the install comes by here as it is written. Only the end of one that is waited for matters.
  follow(OWN_AT_GATEWAY, "Run", (rows) => {
    if (rows === null) return wake();
    for (const { id, fields } of rows) if (awaited.has(id) && (fields.status === "Done" || fields.status === "Failed")) wake(awaited.get(id));
  });
  const done = (async () => {
    let looked = 0;
    let soon = 2000;
    while (!stopping.signal.aborted) {
      const only = everything ? null : new Set(changed);
      if (!only) looked = Date.now();
      everything = false;
      changed.clear();
      const failed = await round(only).catch((error) => { if (!stopping.signal.aborted) log(error.message); return true; });
      // What did not go through is tried again soon, and then less soon.
      const due = failed ? Date.now() + soon : looked + every;
      soon = failed ? Math.min(soon * 2, every) : 2000;
      if (everything || changed.size > 0 || stopping.signal.aborted) continue;
      await new Promise((go) => {
        const timer = setTimeout(() => { everything = true; go(); }, Math.max(0, due - Date.now()));
        again = () => { clearTimeout(timer); go(); };
      });
    }
  })();
  return { stop: async () => { stopping.abort(); again(); await done; } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.env.QUICKSILVER_RUNNER_TOKENS;
  if (!process.env.QUICKSILVER_GATEWAY || !dir) throw new Error("set QUICKSILVER_GATEWAY and QUICKSILVER_RUNNER_TOKENS");
  const read = (file) => () => readFileSync(join(dir, file), "utf8").trim();
  const tender = startTender({ gateway: process.env.QUICKSILVER_GATEWAY, tokens: { own: read("own.token"), agents: read("agents.token") }, every: Number(process.env.QUICKSILVER_TENDER_EVERY) || undefined, log: (line) => console.error(`tender: ${line}`) });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => tender.stop().then(() => process.exit(0)));
}

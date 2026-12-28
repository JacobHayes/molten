// The tender of the Automations app: does what came due while nobody was there.
//
// An automation's own timer says that a firing is due (`apps/automations/automations.blood`). Something has to
// take it up and do it as the automation's owner. For somebody who has Molten open that is their own browser
// (`page.html`). This does it for everybody else, in every forge that has a copy of the app:
//
//   - a move: it is made as the owner's agent, with a token the gateway gives for that person and that one app,
//     so the node judges it by what the owner holds at that moment;
//   - a prompt: it asks for a model run as the owner (`Run.ask_for`, see docs/automations.md), where Molten's own
//     automaton has that move. Where it has not, a prompt waits for its owner's browser, and the page says so;
//   - a prompt that somebody's browser started and left: it says how the run ended;
//   - the clocks of an automation's zone: "every day at 9" is counted by the record from the next two times they
//     change, which the owner's page writes. For an owner who does not look for a long time, this writes them.
//
// It also tells each copy which apps its forge has, for the page to offer when an automation is limited to some.
//
// It is the runner's: it holds the runner's two tokens and nothing else.
//
//   MOLTEN_GATEWAY         where the gateway is, e.g. http://127.0.0.1:18030
//   MOLTEN_RUNNER_TOKENS   the folder with the runner's `own.token` and `agents.token`
//   MOLTEN_SYSTEM          the name of Molten's own automaton, `molten_system` if not given
//   MOLTEN_TENDER_EVERY    how often it looks at what is due, in milliseconds: 2000 if not given
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (text, most = 600) => { const said = String(text ?? "").trim(); return said.length > most ? `${said.slice(0, most - 1)}…` : said; };
/** A copy of the app in a forge is named after it, as the steward names every copy of a template. */
const isCopy = (name) => name === "automations" || name.startsWith("automations_");
const at = (record, id) => `${record}('${encodeURIComponent(id)}')`;

/** The id a firing's model run has, and the thread every run of one automation is in. The page counts the same. */
export const runId = (automation, n) => `auto-${automation}-${n}`.slice(0, 96);
export const threadOf = (automation) => `auto-${automation}`.slice(0, 96);
/**
 * What the model is told besides the prompt: that nobody is there, and which apps it is to keep to. A run the
 * tender starts is also held to them (`Run.only`); one that a browser starts is only told.
 */
export function briefFor(fields) {
  const apps = fields.apps ?? [];
  return [
    `This is the automation "${fields.title}", which runs on a schedule. Nobody is watching, so ask no questions: do what is asked and say in a few sentences what you did.`,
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

export function startTender({ gateway, system = "molten_system", tokens, every = 2000, log = () => {} }) {
  const stopping = new AbortController();
  let unattended = null; // whether Molten's own automaton has `Run.ask_for`: asked once, and again after a while
  let unattendedAsked = 0;
  const told = new Map(); // app -> what its Tender record was last told

  async function call(token, method, path, body) {
    const headers = { Authorization: `Bearer ${token}` };
    if (method === "POST") Object.assign(headers, { "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") });
    const answer = await fetch(`${gateway}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: stopping.signal });
    const said = await answer.json().catch(() => null);
    return { status: answer.status, ok: answer.ok, body: said, code: said?.code ?? "", why: said?.why ?? said?.error ?? `Molten answered ${answer.status}` };
  }
  const own = (method, app, path, body) => call(tokens.own(), method, `/api/automatons/${app}/tdata/${path}`, body);
  async function every_(app, record) {
    const all = [];
    let page = `${record}?$top=500`;
    while (page) {
      const said = await own("GET", app, page);
      if (!said.ok) throw new Error(`${app}/${record}: ${said.why}`);
      all.push(...said.body.rows);
      page = said.body.next ? `${record}${said.body.next}&$top=500` : null;
    }
    return all;
  }

  /** Whether a prompt can be started with nobody there. Molten's own automaton says, without anything being written. */
  async function canAsk() {
    if (unattended !== null && Date.now() - unattendedAsked < 300_000) return unattended;
    unattendedAsked = Date.now();
    const said = await call(tokens.own(), "POST", "/api/authorize", { app: system, moves: [{ set: "Run", id: "new", action: "ask_for", input: { asker: "nobody", forge: "f", app: "a", thread: "t", wide: false, text: "x", brief: "", only: [] } }] });
    unattended = said.ok && said.body?.answers?.[0]?.allowed === true;
    return unattended;
  }

  /** A token for the owner's agent in one app of their forge, as the gateway gives the runner. */
  async function agentToken(person, forge, app) {
    const answer = await fetch(`${gateway}/auth/agent`, {
      method: "POST", signal: stopping.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.agents()}` },
      body: JSON.stringify({ person, place: forge, apps: [app], agent: "automations", agent_kind: "assistant" }),
    });
    const said = await answer.json().catch(() => ({}));
    if (!answer.ok) throw Object.assign(new Error(said.error ?? `the gateway gave no token (${answer.status})`), { status: answer.status });
    return said.token;
  }

  async function settle(app, row, ok, said, lost = false) {
    const done = await own("POST", app, `${at("Automation", row.id)}/App.settled`, { n: row.fields.n, ok, said: short(said) || (ok ? "Done." : "It failed."), lost });
    if (!done.ok && done.status !== 409 && done.status !== 422) log(`${app}/${row.id}: its run was not settled: ${done.why}`);
  }

  /**
   * Write the next clock changes of an automation's zone once the ones it has are behind it. Its owner's page does
   * the same whenever they look, so this is for whoever does not.
   */
  const retuned = new Map(); // app/id -> the change that was last written over
  async function retune(copy, row) {
    const f = row.fields, key = `${copy.app}/${row.id}`;
    if (!f.wall || !f.zone || !["Active", "Waiting"].includes(f.status) || f.s1_at > Date.now() || retuned.get(key) === f.s1_at) return;
    retuned.set(key, f.s1_at);
    let a, b;
    try { [a, b] = shiftsIn(f.zone, Date.now()); } catch { return; } // a zone this machine does not know
    if ((a.at === f.s1_at && b.at === f.s2_at) || (a.by === 0 && f.s1_by === 0 && f.s2_by === 0)) return; // as it is, or a zone without clock changes
    await own("POST", copy.app, `${at("Automation", row.id)}/App.retune`, { s1_at: a.at, s1_by: a.by, s2_at: b.at, s2_by: b.by });
  }

  /** Make the move an automation names, as its owner's agent. The node says whether the owner may. */
  async function makeMove(copy, row) {
    const f = row.fields;
    const taken = await own("POST", copy.app, `${at("Automation", row.id)}/App.began`, { n: f.n, run: "" });
    if (!taken.ok) return; // somebody else took it up
    if (!copy.apps.includes(f.app)) return settle(copy.app, row, false, `There is no app ${f.app} in this forge any more.`);
    let input;
    try { input = f.input.trim() ? JSON.parse(f.input) : {}; } catch { return settle(copy.app, row, false, "What the move is given is not JSON."); }
    let token;
    try {
      token = await agentToken(f.owner, copy.forge, f.app);
    } catch (error) {
      // The gateway gives no token for somebody who is not in the forge.
      return settle(copy.app, row, false, error.status === 403 ? "Its owner is no longer in this forge, so it stopped." : `No token for its owner: ${error.message}`, error.status === 403);
    }
    // A record of its own for each firing where none is named. The key makes a firing's move once, whatever is retried.
    const id = f.thing || `auto-${row.id.slice(0, 40)}-${f.n}`;
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": runId(row.id, f.n) };
    const answer = await fetch(`${gateway}/api/automatons/${f.app}/tdata/${at(f.record, id)}/App.${f.move_name}`, { method: "POST", headers, body: JSON.stringify(input), signal: stopping.signal });
    const said = await answer.json().catch(() => null);
    // The page says which app next to it, by the name people know it by: here only its id is known.
    if (answer.ok) return settle(copy.app, row, true, `${f.record}.${f.move_name} was made.`);
    const why = said?.why ?? said?.error ?? `the node answered ${answer.status}`;
    // The node's own words for "nothing lets you" say little to a person. Any other refusal is about the record, and says more.
    return settle(copy.app, row, false, answer.status === 403 ? `Its owner may not make ${f.record}.${f.move_name} there. The app's own rules say who may.` : `${f.record}.${f.move_name} was refused: ${why}`);
  }

  /** Ask for a prompt's model run as its owner. */
  async function askRun(copy, row) {
    const f = row.fields;
    const id = runId(row.id, f.n);
    const taken = await own("POST", copy.app, `${at("Automation", row.id)}/App.began`, { n: f.n, run: id });
    if (!taken.ok) return;
    const asked = await own("POST", system, `${at("Run", id)}/App.ask_for`, { asker: f.owner, forge: copy.forge, app: copy.app, thread: threadOf(row.id), wide: true, text: f.text, brief: briefFor(f), only: (f.apps ?? []).slice(0, 16) });
    if (!asked.ok && asked.status !== 409) await settle(copy.app, row, false, `The run was not started: ${asked.why}`);
  }

  /** Say how a run that was started for a firing ended, whoever started it. */
  async function followRun(copy, row) {
    const run = await own("GET", system, at("Run", row.fields.run));
    if (run.status === 404) return; // the page says `began` a moment before it asks
    const { status, reply } = run.body?.fields ?? {};
    if (status === "Done") await settle(copy.app, row, true, reply);
    if (status === "Failed") await settle(copy.app, row, false, reply);
  }

  async function round() {
    const apps = (await every_(system, "App")).filter((a) => a.fields.status === "Bound" && !a.fields.building);
    for (const { id: app, fields: { forge } } of apps.filter((a) => isCopy(a.id))) {
      try {
        const inForge = apps.filter((a) => a.fields.forge === forge).map((a) => a.id);
        const copy = { app, forge, apps: inForge };
        const report = JSON.stringify({ apps: inForge.filter((a) => a !== app).sort(), unattended: await canAsk() });
        if (told.get(app) !== report) {
          const { apps: list, unattended: can } = JSON.parse(report);
          const said = await own("POST", app, `${at("Tender", "main")}/App.report`, { apps: JSON.stringify(list), unattended: can });
          if (said.ok) told.set(app, report);
        }
        for (const row of await every_(app, "Automation")) {
          const f = row.fields;
          await retune(copy, row).catch(() => {});
          if (f.state === "Due" && f.does === "make_move") await makeMove(copy, row);
          else if (f.state === "Due" && f.does === "prompt" && unattended) await askRun(copy, row);
          else if (f.state === "Running" && f.run) await followRun(copy, row);
        }
      } catch (error) {
        if (!stopping.signal.aborted) log(`${app}: ${error.message}`);
      }
    }
  }

  const done = (async () => {
    while (!stopping.signal.aborted) {
      await round().catch((error) => { if (!stopping.signal.aborted) log(error.message); });
      await sleep(every);
    }
  })();
  return { stop: async () => { stopping.abort(); await done; } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.env.MOLTEN_RUNNER_TOKENS;
  if (!process.env.MOLTEN_GATEWAY || !dir) throw new Error("set MOLTEN_GATEWAY and MOLTEN_RUNNER_TOKENS");
  const read = (file) => () => readFileSync(join(dir, file), "utf8").trim();
  const tender = startTender({ gateway: process.env.MOLTEN_GATEWAY, system: process.env.MOLTEN_SYSTEM, tokens: { own: read("own.token"), agents: read("agents.token") }, every: Number(process.env.MOLTEN_TENDER_EVERY) || 2000, log: (line) => console.error(`tender: ${line}`) });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => tender.stop().then(() => process.exit(0)));
}

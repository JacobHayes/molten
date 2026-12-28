// The steward: does for forges what takes more than any person or agent in them may do.
//
// It makes a forge's people the people of each of its apps. An app's roles are held by whoever the forge's member
// list names, and the node reads that list on every request once the app has been given it (a grant of the kind
// `listed`). The steward gives that grant when an app comes into a forge and takes it when the app leaves.
//
// It holds a token of the roles `steward`, which Molten's own automaton lets read who is in each forge and which
// app is whose, and `admin`, which an app has to let give grants.
import { randomBytes } from "node:crypto";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startSteward({ node, system, token, templates, log = () => {} }) {
  const stopping = new AbortController();

  async function call(method, path, body) {
    const headers = { Authorization: `Bearer ${token()}` };
    if (method !== "GET") Object.assign(headers, { "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") });
    const answer = await fetch(`${node}${path}`, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body), signal: method === "GET" ? stopping.signal : undefined });
    const said = await answer.json().catch(() => null);
    return { status: answer.status, ok: answer.ok, body: said, why: said?.why ?? said?.error ?? `the node answered ${answer.status}` };
  }
  const own = (path) => `/automatons/${system}/tdata/${path}`;

  // ---- Whose people an app's people are

  const listed = new Map(); // app -> the forge whose list it was given
  const listOf = (forge) => `${system}/Forge/${forge}.members`;

  async function tend(rows) {
    for (const row of rows) {
      const { status, forge, building } = row.fields;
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
        if (!given.ok && given.status !== 409) { log(`${row.id} was not given the list of ${now}: ${given.why}`); continue; }
      }
      if (now) listed.set(row.id, now);
      else listed.delete(row.id);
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

  follow("App", tend);

  return { stop: async () => stopping.abort(), call, own, every, follow, templates, log };
}

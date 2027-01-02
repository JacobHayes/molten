// The courier: tells an app how something it asked another app for ended.
//
// An app can send to an app it names in its source, and to no other. So an app that answers many apps, as the
// Requests app does, cannot send its answers itself: they come hours after the request, and the requester is not in its source.
// It keeps them instead, and its source says in which record type with `@quicksilver.tells("Request")`. Each such record has the fields
//
//   told: "Nobody" | "Waiting" | "Done" | "Failed"     Waiting is what the courier looks for
//   from_app, on_record, on_id, on_move                the move that is to hear it, on the app that asked
//   status, outcome, about                             what it hears, with the record's id as `request`
//   reason                                             why it lapsed, if it says: "time" (its time ran out) or
//                                                      "unreachable" (the people asked can no longer settle it)
//
// and a move `told { trouble }` that the role `courier` may make, which may also read the records. For each record that waits, the courier makes
// `<on_record>('<on_id>').<on_move> { request, status, outcome, about }` on `from_app`, which is an app of the same
// forge as every app that can send to it is, and then `told`: with no trouble if the move was made, with the refusal if it was refused. An app
// that the node cannot reach just then is tried again. A record that says its `reason` has it sent along as one
// more input, for a hearing move that declares `reason: String`; a move that does not is told without it. The move is made once however often it is tried, and an
// app lets it with `"courier"` among its roles and `permit role(courier) on <Record> moves [<move>]`.
//
// Not every app may tell every other, or any could say that something was approved. An app is told by one that it sends
// to, as its source says, and by the one that the forge uses for requests, where people ask in its name. And that
// one may be told, by an app that the forge uses for something too, that what it was asked about has changed. Which apps those
// are an admin says (`Forge.providers`).
//
// It also says who left. A record that waits for people keeps who was asked by name (`voters`) and who of them is
// gone (`gone`), and while its `status` is "Open" the courier keeps `gone` true to the forge's people with the move
// `recount { gone }`: when the record is made, and whenever somebody joins or leaves the forge. The app counts its
// rule among the rest. An app's own records do not say who is in its forge, and the courier reads that.
//
// It has a token of its own, of the one role `courier`, so an app that hears outcomes lets in nothing that can do
// more than tell it. What each forge has it reads as the steward (`startSteward`'s answer).
import { atNode, entryOf, providerOf } from "../system/address.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quoted = (id) => `('${encodeURIComponent(id)}')`;

export function startCourier(steward, { token }) {
  const { follow, sendsTo, log, stopping } = steward;
  const call = steward.caller(token);
  const peopleOf = new Map(); // forge -> the ids of its people, as last heard
  const following = new Map(); // `<forge>/<app>` of what keeps answers -> `{ record }`, its record type
  const known = new Map(); // forge -> its fields, as last heard

  /** Say who of those a record asked by name is no longer in the forge, where that is not what it says already. */
  async function recount(forge, app, record, row) {
    const { status, voters, gone } = row.fields ?? {};
    const people = peopleOf.get(forge);
    if (status !== "Open" || !Array.isArray(voters) || voters.length === 0 || !Array.isArray(gone)) return;
    const left = voters.filter((who) => !people.has(who)).sort();
    if (left.join("\n") === [...gone].sort().join("\n")) return;
    const said = await call("POST", `${atNode(forge, app)}/${record}${quoted(row.id)}/App.recount`, { gone: left });
    if (!said.ok && said.status >= 500) throw new Error(said.why);
  }
  /** The same for every open record of an app: at its start, and when its forge's people change. */
  async function recountAll(forge, app, record) {
    for (let page = `${record}?$filter=${encodeURIComponent("status eq 'Open'")}&$top=500`; page;) {
      const said = await call("GET", `${atNode(forge, app)}/tdata/${page}`);
      if (!said.ok) throw new Error(said.why);
      for (const row of said.body.rows) await recount(forge, app, record, row);
      page = said.body.next ? `${record}${said.body.next}&$top=500` : null;
    }
  }

  async function tell(forge, app, row) {
    const { from_app, on_record, on_id, on_move, status, outcome, about } = row.fields;
    const fields = known.get(forge);
    const used = providerOf(fields, "requests");
    if (used !== app && !(used === from_app && Object.values(fields.providers).includes(app)) && !(await sendsTo(forge, from_app, app))) return `${from_app} does not send to ${app}, so it is told nothing by it.`;
    const hear = (input, key) => call("POST", `${atNode(forge, from_app)}/${on_record}${quoted(on_id)}/App.${on_move}`, input, "application/json", key);
    const heard = { request: row.id, status, outcome, about };
    const reason = typeof row.fields.reason === "string" ? row.fields.reason : "";
    let said = reason ? await hear({ ...heard, reason }, `told-${app}-${row.id}-why`) : null;
    // A move that takes no `reason` hears the rest.
    if (!said || (said.status === 400 && said.body?.code === "bad_input" && String(said.body?.names ?? "").split(",").includes("reason"))) said = await hear(heard, `told-${app}-${row.id}`);
    // Refused is an answer. Anything else is the node or the network, and is tried again.
    if (!said.ok && (said.status < 400 || said.status >= 500)) return false;
    return said.ok ? "" : String(said.why).slice(0, 400);
  }

  async function serve(forge, app, record) {
    const key = `${forge}/${app}`;
    const mine = following.get(key);
    const waiting = new Map(); // id -> row, of what could not be told yet
    const path = (rest) => `${atNode(forge, app)}/tdata/${rest}`;
    const each = async (rows) => {
      for (const row of rows) {
        await recount(forge, app, record, row).catch(() => {});
        if (row.fields?.told !== "Waiting") { waiting.delete(row.id); continue; }
        const trouble = await tell(forge, app, row).catch(() => false);
        if (trouble === false) { waiting.set(row.id, row); continue; }
        waiting.delete(row.id);
        const noted = await call("POST", `${atNode(forge, app)}/${record}${quoted(row.id)}/App.told`, { trouble });
        if (!noted.ok && noted.status >= 500) waiting.set(row.id, row);
        if (trouble) log(`${key}: ${row.fields.from_app} did not hear of ${row.id}: ${trouble}`);
      }
    };
    let after = null;
    for (let wait = 500; !stopping.aborted && following.get(key) === mine;) {
      try {
        if (after === null) {
          const start = await call("GET", path(`$events?set=${record}&timeout_ms=0`));
          if (!start.ok) throw new Error(start.why);
          // Whatever waits from before this start.
          for (let page = `${record}?$filter=${encodeURIComponent("told eq 'Waiting'")}&$top=500`; page;) {
            const said = await call("GET", path(page));
            if (!said.ok) throw new Error(said.why);
            await each(said.body.rows);
            page = said.body.next ? `${record}${said.body.next}&$top=500` : null;
          }
          await recountAll(forge, app, record);
          after = start.body.after;
        }
        // Asked for a short while at a time, so that what could not be told is tried again soon.
        const said = await call("GET", path(`$events?set=${record}&after=${after}&timeout_ms=${waiting.size > 0 ? 5000 : 30000}`));
        if (!said.ok) throw new Error(said.why);
        after = said.body.after;
        await each([...new Map([...waiting.values(), ...said.body.rows].map((row) => [row.id, row])).values()]);
        wait = 500;
      } catch (error) {
        if (stopping.aborted) return;
        // An app that is gone, or that this may not read yet, is asked again later and not complained of each time.
        if (wait === 500) log(`the courier cannot read ${record} of ${key}: ${error.message}`);
        after = null;
        await sleep(wait);
        wait = Math.min(wait * 2, 15_000);
      }
    }
  }

  follow("Forge", async (rows) => {
    for (const { id: forge, fields } of rows) {
      const { apps, members, tells = {} } = fields;
      const people = new Set(Object.keys(members));
      const had = peopleOf.get(forge);
      peopleOf.set(forge, people);
      known.set(forge, fields);
      for (const key of following.keys()) if (key.startsWith(`${forge}/`) && !(apps.includes(key.slice(forge.length + 1)) && entryOf(tells, key.slice(forge.length + 1)) === following.get(key).record)) following.delete(key);
      for (const app of apps) {
        const key = `${forge}/${app}`, record = entryOf(tells, app);
        if (!record) continue;
        if (!following.has(key)) {
          following.set(key, { record });
          serve(forge, app, record);
        } else if (had.size !== people.size || ![...people].every((who) => had.has(who))) await recountAll(forge, app, record).catch((error) => log(`${key}: who left was not said: ${error.message}`));
      }
    }
  });
}

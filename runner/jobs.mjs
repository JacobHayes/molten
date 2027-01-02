// What an agent asked of a machine goes on after its answer: the job waits for a person's yes, or runs for a while.
// This has the agent pick its work up again once such a job has ended.
//
// A run's call of `Job.exec`, `read`, `write` or `again` in the app that a forge uses for machines gets the run's id as `turn` (`ask`),
// which the job keeps. The runner follows the jobs of that app in each forge that has one, and when one with a `turn`
// has ended and its run is over, it starts a run in the same chat, for the same person, held to the same apps and
// moves: `Run.start_for`. What it says is short and has no output in it, since a chat may be shared with people who may
// not read the job. The agent reads the job itself, as the run's user.
//
// Once for each ending of a job: the new run's id is made of what ended (`job-<hash>`), and the node makes a record
// once. Pages can tell by that id that nobody typed the run's text. Nothing is asked where the agent has seen the
// ending in its own turn, where a person stopped that turn, where its chat was closed, or after ten in a row
// with nothing said by a person in between.
import { createHash } from "node:crypto";
import { atGateway, providerOf } from "../system/address.mjs";

const OVER = new Set(["Done", "Failed", "Denied", "Stopped"]);
const ASKS = new Set(["exec", "read", "write", "again"]);
/** How many of these follow each other in a chat before a person has to say something. */
const MOST = 10;
/** A job that ended while no runner was there is told of for this long. */
const LATE = 86_400_000;
export const WOKEN = "job-";
const agentOf = (app) => `${app}-agent`.slice(0, 64);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** What the woken agent is told in the chat, and what besides (`brief`). */
export function tells(id, f, app) {
  const line = f.what.replace(/\s+/g, " ").trim();
  const what = `${f.kind === "Exec" ? "" : f.kind === "Read" ? "reading " : "writing "}\`${line.length > 160 ? `${line.slice(0, 159)}…` : line}\``;
  const came = f.status === "Done" ? (f.kind === "Exec" ? `ended with exit ${f.exit}` : "is done")
    : f.status === "Denied" ? `was turned down${f.note ? `: ${f.note}` : ""}`
    : f.status === "Stopped" ? "was stopped"
    : `failed${f.note ? `: ${f.note}` : ""}`;
  return {
    text: `On the machine, ${what} ${came}.`,
    brief: `Nobody typed the last message. Quicksilver wrote it because the job \`${id}\` in \`${app}\`, which you asked for in this chat, has ended. Read that job (inspect_app with app "${app}", thing "Job" and that id) for its \`output\` if you need it, go on with what it was for, and tell the person in a few words what came of it. If it was turned down or stopped, do not ask for the same again.`,
  };
}

/**
 * `quicksilver(method, path, body, where)` asks the node as the runner, about Quicksilver's own records or those of the
 * app that is at `where`, and `every(record, where)` reads all records of a type. `runs(id)` is what the runner knows
 * of a run, and `inThread(row)` the runs of its thread.
 */
export function followJobs({ quicksilver, every, runs, inThread, signal, log }) {
  const seen = new Map(); // run id -> the endings of jobs that its agent has read, each as `keyOf` says it
  const pending = new Map(); // run id -> Map<key, { forge, row }>: jobs that ended before their run did
  const done = new Set(); // the endings that were dealt with
  const at = new Map(); // forge -> `{ app, ending }`: the app that has its machines, and the end of following it

  // ---- What a run's agent asks and reads

  /** The message of a tool call with the run's id in what it asks of a machine. The message itself where it asks none of `app`, which has the machines. */
  function ask(run, message, app) {
    const args = message.params?.arguments ?? {};
    if (message.params?.name !== "use_app" || !app || args.app !== app || args.thing !== "Job" || !ASKS.has(args.move)) return message;
    const add = (input) => {
      let own = input ?? {};
      if (typeof own === "string") try { own = JSON.parse(own); } catch { return input; }
      return own && typeof own === "object" && !Array.isArray(own) ? { ...own, turn: run } : input;
    };
    const with_ = Array.isArray(args.many) ? { ...args, many: args.many.map((one) => (one && typeof one === "object" ? { ...one, input: add(one.input) } : one)) } : { ...args, input: add(args.input) };
    return { ...message, params: { ...message.params, arguments: with_ } };
  }

  /** The agent of a run was shown this by the app that has the machines: jobs in it that have ended need not be told of. */
  function read(run, forge, words) {
    let said;
    try { said = JSON.parse(words); } catch { return; }
    const look = (one) => {
      if (!one || typeof one !== "object") return;
      const values = one.values ?? one.fields;
      if (typeof one.id === "string" && values && OVER.has(one.place ?? values.status)) (seen.get(run) ?? seen.set(run, new Set()).get(run)).add(keyOf(forge, one.id, values));
      for (const part of Object.values(one)) look(part);
    };
    look(said);
    if (seen.size > 500) seen.delete(seen.keys().next().value);
  }

  // ---- Jobs that have ended

  const keyOf = (forge, id, fields) => `${forge}/${id}/${fields.ended ?? ""}`;
  const isOver = (run) => run.fields.status === "Done" || run.fields.status === "Failed";

  async function wake(forge, row, run) {
    const f = row.fields;
    const r = run.fields;
    const key = keyOf(forge, row.id, f);
    if (done.has(key)) return;
    done.add(key);
    if (seen.get(run.id)?.has(key)) return;
    // A run that a person stopped is not gone on with.
    if (r.status === "Failed" && r.reply === "Stopped.") return;
    // The job says which run asked. It is believed where it is that run's own agent, in this forge, requested by the same person.
    if (r.forge !== forge || r.user !== f.requester || f.agent !== agentOf(r.app)) return;
    const now = (await quicksilver("GET", `Forge('${encodeURIComponent(forge)}')`)).fields, app = providerOf(now, "machines");
    if (!now.members[r.user] || !app) return;
    // A thread that is a Chat has to be open to them still. One that is none is the app's own, and so is a run in the
    // name of somebody else's that was not meant for it.
    const chat = await quicksilver("GET", `Chat('${encodeURIComponent(r.thread)}')`).catch((error) => { if (error.status === 404) return null; throw error; });
    if (chat && (r.shared || chat.fields.owner === r.user) && (chat.fields.status !== "Open" || chat.fields.forge !== forge || chat.fields.app !== r.app || (chat.fields.owner !== r.user && !chat.fields.users.includes(r.user)))) return;
    const before = inThread(run).filter((one) => one.fields.user === r.user).sort((a, b) => a.fields.created - b.fields.created);
    if (before.length >= MOST && before.slice(-MOST).every((one) => one.id.startsWith(WOKEN))) return log(`job ${row.id} of ${forge} ended, and its agent went on ${MOST} times in a row already: a person says how it goes on`);
    const { text, brief } = tells(row.id, f, app);
    // What the app told the model about its task holds for this turn as well, without what was said of a job before.
    const task = r.brief.split("Nobody typed the last message.")[0].trim();
    const id = `${WOKEN}${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
    await quicksilver("POST", `Run('${id}')/App.start_for`, { user: r.user, forge, app: r.app, thread: r.thread, shared: r.shared === true, wide: r.wide, text, brief: [task.slice(0, 3900 - brief.length), brief].filter(Boolean).join("\n\n"), only: r.only ?? [], moves: r.moves ?? [] })
      .then(() => log(`job ${row.id} of ${forge} ended (${f.status}): its agent goes on in ${r.thread}`), (error) => { if (error.status !== 409) throw error; });
  }

  const tell = (forge, row, run) => wake(forge, row, run).catch((error) => {
    done.delete(keyOf(forge, row.id, row.fields));
    if (!signal.aborted) log(`job ${row.id} of ${forge}: its agent was not told that it ended: ${error.message}`);
  });

  async function ended(forge, rows, late = false) {
    for (const row of rows) {
      const f = row.fields;
      if (!f?.turn || f.past_of || !OVER.has(f.status) || done.has(keyOf(forge, row.id, f))) continue;
      const run = runs(f.turn) ?? await quicksilver("GET", `Run('${encodeURIComponent(f.turn)}')`).catch(() => null);
      if (!run?.fields) continue;
      if (late) {
        // What ended while no runner looked. One that ended before its run did was there for its agent to read.
        if (Date.now() - (f.ended ?? 0) > LATE || !isOver(run) || (run.fields.ended ?? 0) > f.ended) continue;
      }
      if (isOver(run)) tell(forge, row, run);
      else (pending.get(run.id) ?? pending.set(run.id, new Map()).get(run.id)).set(keyOf(forge, row.id, f), { forge, row });
    }
  }

  /** Runs have changed: the jobs that ended before theirs did are told of now. */
  function ran(rows) {
    for (const run of rows) {
      if (!isOver(run) || !pending.has(run.id)) continue;
      const jobs = [...pending.get(run.id).values()];
      pending.delete(run.id);
      for (const { forge, row } of jobs) tell(forge, row, run);
    }
  }

  // ---- Following the machines of each forge

  async function follow(forge, app, ending) {
    const where = atGateway(forge, app);
    let after = null;
    let wait = 1000;
    while (!ending.aborted) {
      try {
        if (after === null) {
          const start = await quicksilver("GET", "$events?set=Job&timeout_ms=0", undefined, where, ending);
          await ended(forge, await every("Job", where), true);
          after = start.after;
        }
        const asked = Date.now();
        const said = await quicksilver("GET", `$events?set=Job&after=${after}`, undefined, where, ending);
        after = said.after;
        await ended(forge, said.rows);
        if (said.rows.length === 0 && Date.now() - asked < 1000) await sleep(1000);
        wait = 1000;
      } catch (error) {
        if (ending.aborted) return;
        // A forge may have changed that app so that the runner may not read the jobs. It is asked again now and
        // then, since it may be changed back.
        const barred = error.status === 403 || error.status === 404;
        if (!barred) log(`the runner could not read the jobs of ${forge}: ${error.message}`);
        await sleep(barred ? 30_000 : wait);
        wait = Math.min(wait * 2, 15_000);
      }
    }
  }

  /** The forges, as they are or have changed. */
  function forges(rows) {
    for (const { id, fields } of rows) {
      const app = providerOf(fields, "machines");
      if ((at.get(id)?.app ?? "") === app) continue;
      at.get(id)?.ending.abort();
      at.delete(id);
      if (!app) continue;
      const ending = new AbortController();
      at.set(id, { app, ending });
      follow(id, app, AbortSignal.any([ending.signal, signal]));
    }
  }

  return { ask, read, ran, forges };
}

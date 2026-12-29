// What people said of this Molten and its apps, for whoever works on it: `molten feedback`, and by itself
//
//   node cli/feedback.mjs                      what is open, the oldest first
//   node cli/feedback.mjs --done               what is done instead, and --all for both
//   node cli/feedback.mjs --json               the same as JSON
//   node cli/feedback.mjs done <id> [--note "What came of it"]
//   node cli/feedback.mjs note <id> --note "..."        add a note and leave it as it is
//   node cli/feedback.mjs reopen <id>
//
//   --data <dir>, --port <n>   which Molten. The one that was last started from this checkout, if not given
//   --as <name>                the name its notes are under, "molten feedback" if not given
//
// An id may be cut short, as the list shows it. It works on the machine that Molten runs on, where the gateway's key
// is: with it a token of the service's own is made, as `owner-link` does, and all of the install's feedback is read.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = 'feedback [--done | --all] [--json]          what is open, done, or both\nfeedback done <id> [--note "what came of it"]\nfeedback note <id> --note "..."\nfeedback reopen <id>\n\nAn id may be cut short. --as <name> is who a note is from, "molten feedback" if not given.';

/** A token of the service's own for the Molten whose records are in `dataDir`. */
function tokenFor({ dataDir, bin }, agent) {
  const at = join(dataDir, "gateway.key");
  if (!existsSync(at)) throw new Error(`no Molten has run on ${dataDir}`);
  const gateway = join(bin ?? join(root, ".molten/kernel", readFileSync(join(root, ".molten/kernel/current"), "utf8").trim(), "bin"), "temper-blood-gateway");
  const args = ["token", "--issuer", "molten", "--audience", "records", "--subject", "molten-feedback", "--role", "system", "--agent", agent, "--ttl-secs", "60"];
  return execFileSync(gateway, args, { env: { ...process.env, TEMPER_GATEWAY_KEY_HEX: readFileSync(at, "utf8").trim() }, encoding: "utf8" }).trim();
}

/** The address of the screen it was written on, for somebody who is in that forge. */
function addressOf(url, { forge, seen }) {
  if (!forge || ["claim", "join", "nowhere"].includes(seen.screen)) return null;
  const rest = seen.screen === "app" ? `/${seen.app}${seen.page ? `/${seen.page}` : ""}${seen.at ? `?at=${encodeURIComponent(seen.at)}` : ""}` : seen.screen === "home" ? "" : `/-/${seen.screen}`;
  return `${url}/apps/molten/ui/#/f/${forge}${rest}`;
}

function inWords(one) {
  const { seen } = one;
  const lines = [
    `${one.id.slice(0, 8)}  ${one.status}  ${one.created.slice(0, 16).replace("T", " ")} UTC  ${one.name || "somebody in no forge"}${seen.forge_title ? `, ${seen.forge_title}` : ""}`,
    ...one.text.split("\n").map((line) => `  ${line}`),
    `  where: ${seen.screen === "nowhere" ? "the " : seen.app ? `${seen.app_title} (${seen.app}${seen.page ? `, page ${seen.page}` : ""}), ` : ""}${seen.screen === "nowhere" ? "screen for somebody in no forge" : `${seen.screen} screen`}${seen.at ? `, at ${seen.at}` : ""}${seen.about ? `, about: ${seen.about}` : ""}${seen.element ? `, picked: ${seen.element}` : ""}`,
    `  seen on: ${seen.device} ${seen.width}x${seen.height}, ${seen.mode} ${seen.theme},${seen.app ? ` page version ${seen.page_version},` : ""} Molten ${one.molten.slice(0, 12) || "?"}, shell ${seen.shell || "?"}, kernel ${one.kernel.slice(0, 12) || "?"}`,
    seen.browser && `  browser: ${seen.browser}`,
    one.address && `  ${one.address}`,
    ...one.notes.map((note) => `  note (${[note.name, note.agent.split("@")[0]].filter(Boolean).join("'s agent ") || note.by || "?"}): ${note.text}`),
  ];
  return lines.filter(Boolean).join("\n");
}

/** `install` is where the running Molten is: `{ dataDir, port, url }`, and `bin` if its kernel is somewhere else. */
export async function feedback(args, { install }) {
  const { values: said, positionals: [what = "list", asked, ...more] } = parseArgs({ args, allowPositionals: true, options: {
    json: { type: "boolean" }, done: { type: "boolean" }, all: { type: "boolean" }, note: { type: "string" }, as: { type: "string", default: "molten feedback" }, help: { type: "boolean", short: "h" },
  } });
  if (said.help || what === "help") return console.log(USAGE);
  if (what === "note" && asked && !said.note) throw new Error("say the note with --note \"...\"");
  if (!["list", "done", "note", "reopen"].includes(what) || more.length > 0 || (what === "list") !== (asked === undefined)) throw new Error(`that is no way to ask. There is:\n${USAGE}`);

  const token = tokenFor(install, said.as);
  const node = `http://127.0.0.1:${Number(install.port) + 1}/automatons/molten_system/tdata/`;
  const call = async (path, body) => {
    const answer = await fetch(node + path, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, ...(body ? { "Idempotency-Key": randomBytes(12).toString("hex") } : {}) }, body: body && JSON.stringify(body) })
      .catch(() => { throw new Error(`Molten does not answer on port ${install.port}. Is it running?`); });
    const it = await answer.json().catch(() => null);
    if (!answer.ok) throw new Error(it?.why ?? it?.error ?? `the node answered ${answer.status}`);
    return it;
  };
  const read = async (status) => {
    const rows = [];
    for (let page = `?$top=500${status ? `&$filter=${encodeURIComponent(`status eq '${status}'`)}` : ""}`; page;) {
      const it = await call(`Feedback${page}`);
      rows.push(...it.rows);
      page = it.next ? `${it.next}&$top=500` : null;
    }
    // Who wrote a note is kept by id, and what they are called is the forge's.
    const names = {};
    for (const forge of new Set(rows.filter((r) => r.fields.forge && r.fields.notes.some((n) => n.by)).map((r) => r.fields.forge))) {
      names[forge] = await call(`Forge('${forge}')`).then((it) => it.fields.names ?? {}, () => ({}));
    }
    const url = (install.url ?? `http://127.0.0.1:${install.port}`).replace(/\/$/, "");
    return rows.sort((a, b) => a.fields.created - b.fields.created).map(({ id, fields: { created, updated, readers, ...rest } }) =>
      ({ id, ...rest, notes: rest.notes.map((n) => ({ ...n, name: names[rest.forge]?.[n.by] ?? (n.by === rest.author ? rest.name : "") })), created: new Date(created).toISOString(), updated: new Date(updated).toISOString(), address: addressOf(url, rest) }));
  };

  if (what === "list") {
    const all = await read(said.all ? null : said.done ? "Done" : "Open");
    if (said.json) return console.log(JSON.stringify(all, null, 2));
    return console.log(all.length === 0 ? (said.all ? "There is no feedback yet." : `No feedback is ${said.done ? "done" : "open"}.`) : all.map(inWords).join("\n\n"));
  }
  const found = (await read(null)).filter((one) => one.id.startsWith(asked));
  if (found.length !== 1) throw new Error(found.length === 0 ? `there is no feedback ${asked}` : `${asked} is the start of ${found.length} ids. Say more of it`);
  const made = await call(`Feedback('${found[0].id}')/App.${what}`, what === "reopen" ? {} : said.note ? { note: said.note } : {});
  if (said.json) console.log(JSON.stringify({ id: made.id, status: made.fields.status, notes: made.fields.notes }, null, 2));
  else console.log(`${found[0].id.slice(0, 8)} is ${made.fields.status.toLowerCase()}${what === "note" ? ", with your note" : ""}.`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    /** Take one of this command's own options out of the arguments. */
    const own = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
    const [data, port] = [own("--data"), own("--port")];
    const noted = join(root, ".molten/running.json");
    const running = !data && !port && existsSync(noted) ? JSON.parse(readFileSync(noted, "utf8")) : {};
    await feedback(args, { install: { dataDir: resolve(data ?? running.data ?? join(root, ".molten/data")), port: Number(port ?? running.port ?? 18030), url: running.url } });
  } catch (error) {
    console.error(`feedback: ${error.message}`);
    process.exitCode = 1;
  }
}

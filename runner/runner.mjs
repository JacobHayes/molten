// The runner: takes up the model runs that apps ask for, has a model work on each with the node's own tools, and
// writes what it does and what it answers back as moves of the run.
//
// A run is a record of Molten's own automaton (`Run`), and how any app's page has a model do something: see
// `docs/model-runs.md`. The runner follows them as the role `runner`, which may do no more than take runs up, write
// to them, end them, take a name for an app that an agent is about to build, put a refused move to the people of a
// forge, and read provider connections.
//
// Each run is paid for by a connection of whoever asked, or one lent to their forge, and never by anyone else's.
// What is secret about a connection is sealed to a key that only this process holds (`sealing.mjs`).
//
// The runner holds no signing key. It has two tokens that whoever starts it keeps fresh in files: one for that
// role, and one that the gateway takes at `/auth/agent`. There it asks for the agent's token for each call: the
// person who asked as its subject, good for the apps the run may touch and for two minutes. The node reads that
// person's role in each app from the forge's list as it is at that moment, so the node decides what the agent may
// do, and a move it refuses is noted as refused.
//
// The model never has that token. It reaches the node's MCP connector through `toolGate`, which adds it.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ON_HOST, open, pick } from "./connections.mjs";
import { followJobs, WOKEN } from "./jobs.mjs";
import { MARK, decide, decideFields, readCall } from "./decide/index.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const RUN_MS = 10 * 60_000;
/** How often what the model has written so far is written to the run. */
const STREAM_MS = 800;
/** How many of the things a model said between its tools are kept as steps of a run. */
const SAID_MOST = 40;
/** How many runs go on at once, how many of them for one forge, and how many more one person may have waiting. */
const AT_ONCE = 4;
const AT_ONCE_IN_FORGE = 2;
const WAITING_EACH = 5;
/** Decide calls (`decide/index.mjs`) are small and are not a chat: so many at once beside the runs, and each this long at most. */
const DECIDE_AT_ONCE = 4;
const DECIDE_MS = 90_000;
/** The tools that only say who and where the agent is, which are not worth a line in the run unless they are refused. */
const QUIET = new Set(["whoami", "find_app"]);
/** How many rows of one refused `use_app` with `many` are put to the forge's people, each as an ask of its own. */
const ASKS_MOST = 8;
/** The tools that are about one app, and the argument that names it. */
const ABOUT = { inspect_app: "app", use_app: "app", evolve_app: "app", set_app_interface: "app", app_history: "app", delete_app: "app", set_app_hook: "app", replicate_app: "from" };
const MAKES = new Set(["construct_app", "replicate_app"]);

/**
 * What an agent is told about an app of the catalog, and only where the run reaches a copy of it: by the
 * template's name, which a forge's copy starts with (`machines_<forge id>`).
 */
const ABOUT_APPS = {
  requests: (app) => `\`${app}\` is this forge's Requests app. What an app asks of people (an approval, a vote, an answer) it asks through it, by that name, as "Asking people something from an app" shows.`,
  automations: (app) => `\`${app}\` is this forge's Automations app. What should happen at a time or on a schedule is an Automation record in it: \`use_app\` with thing \`Automation\`, move \`schedule\` and a new id. Its input is { title, text, apps, every: "day" | "week" | "once", at: "09:00" (for once also "2027-03-01T17:30"), days: ["mon", "thu"] for a week, zone }, or for every so many minutes or hours { title, text, apps, every: "minutes" | "hours", n: 30, at: "" } where \`at\` may instead be the time the beat starts, where \`text\` is what the forge's agent is asked each time and \`apps\` the apps it is held to (\`[]\` is the whole forge, which waits for an admin's yes); or, to make a move each time in place of asking the agent, { title, text: "", apps: [], every, at, zone, app, record, move_name, thing, input } with \`input\` as a JSON text and \`thing\` the record's id or "" for a new one. \`zone\` is the person's time zone as you were told it; with none known give \`offset\`, the minutes their clock is ahead of UTC.`,
  files: (app) => `In \`${app}\` a small text file is a File record with its whole text in \`text\`: File.write { name, folder, kind, text } makes one under a new id, and File.rewrite { text } changes what it says. File.trash keeps a file thirty days (File.restore brings it back); File.purge, an editor's or an admin's, deletes it for good, and a file that is \`Gone\` has nothing left to read.`,
  machines: (app) => `In \`${app}\` a Job you ask for (exec, read, write) comes back \`Waiting\` until a person approves it. Give each a \`reason\`, one sentence on what it is for, which they read beside Approve. Say that it waits, and end your turn there: do not ask again, and do not wait or look again in the same turn for one that still waits or runs long. Once the job has ended, however long that takes, you are told so in this conversation and go on from there. A job that comes back \`Denied\` has the person's words in \`note\`. Where a job from before with exactly the same ask has \`standing\` true, a person allowed it for good: make \`again\` on that job and it runs without waiting. Its \`workspace\` is the id of a Workspace record that is Open, on a Host that is Live: look those up first, since any other id is refused. \`stop\` on a job takes back what you asked for yourself.`,
};
/** What an agent that builds is told where the forge lacks an app of the catalog that the guide sends it to. */
const WITHOUT_APPS = {
  automations: "This forge has no Automations app. For something that happens at a time, a record of the app's own keeps the clock: `@temper.cron(name: \"morning\", schedule: \"0 8 * * *\", action: \"tick\")` above its struct (the hour is UTC), `temper.arm_timer(\"morning\")` in the move that makes it, and a move `tick` that begins `if !ctx.by_timer() { fail \"Only the clock does this.\" }` and makes a new record with `temper.send(Chore, ctx.mint(), \"add\", { title: self.title })`. The policy needs `permit automaton(<this app's name>) on Routine moves [tick]` and the same for `on Chore moves [add]`. Make that one record with `use_app` after you deploy, or nothing runs. Or tell the person that an admin can install Automations under Manage.",
  requests: "This forge has no Requests app, so an app cannot ask its people for an approval or a vote yet: tell the person that an admin can install Requests under Manage.",
};
const copyOf = (template) => (app) => app === template || app.startsWith(`${template}_`);
export const aboutApps = (apps, now = Date.now(), builds = false) => [
  ...[...apps].flatMap((app) => Object.entries(ABOUT_APPS).filter(([template]) => copyOf(template)(app)).map(([, say]) => say(app))),
  ...(builds ? Object.entries(WITHOUT_APPS).filter(([template]) => ![...apps].some(copyOf(template))).map(([, say]) => say) : []),
].join("\n");

/** What time it is, for a model that has no clock. */
const clock = (now = Date.now()) => `It is ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC now, a ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(now).getUTCDay()]}.`;

/** What an app is called where nobody gave it a title: its name in words, as the shell says it. */
const worded = (name) => name.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
const clean = (id) => id.replace(/[^A-Za-z0-9_]/g, "_");

/**
 * What an app of a forge is called: the title the forge keeps for it, else its template's if it is the forge's
 * copy of one, else its name in words.
 */
export function titleOf(app, forge, templates = new Map()) {
  const kept = forge.fields.titles?.[app];
  if (kept) return kept;
  const copy = app.endsWith(`_${clean(forge.id)}`) ? app.slice(0, -clean(forge.id).length - 1) : "";
  return templates.get(copy) || worded(copy || app);
}

/** One line for the agent about an app: its name for the tools, what people call it, and what it has to show. */
export function aboutApp(app, title, surfaces) {
  if (!surfaces) return `- \`${app}\` is "${title}".`;
  const widgets = (surfaces.pages ?? []).filter((page) => page.kind === "widget").map((page) => `\`${page.name}\``);
  const pages = (surfaces.pages ?? []).filter((page) => page.kind !== "widget").map((page) => `\`${page.name}\``);
  const has = [surfaces.surface_version > 0 ? "a main page" : "no main page", pages.length ? `the pages ${pages.join(", ")}` : "", widgets.length ? `the widget${widgets.length > 1 ? "s" : ""} ${widgets.join(", ")}` : "no widget"].filter(Boolean);
  return `- \`${app}\` is "${title}". It has ${has.join(", ")}.`;
}

/**
 * Why a model did not answer, in one plain line for a person. What a provider or an agent's program says in its
 * own words (links, request ids, JSON) is for the log and never the reply of a run.
 */
export function plainly(raw, title = "") {
  const text = String(raw ?? "");
  const name = title ? `The model connection "${title}"` : "The model connection";
  const status = Number(text.match(/\b(?:answered|status|error|code)\W{0,3}(\d{3})\b/i)?.[1] ?? 0);
  if (/usage polic|safeguard|content polic|violat|flagged/i.test(text)) return "The model declined to answer this.";
  if (/not signed in|sign-in could not be renewed|\/login/i.test(text)) return `${name} is not signed in. Its owner signs it in again in Settings.`;
  if (status === 402 || /credit|billing|quota|insufficient|payment/i.test(text)) return `${name} is out of credit at its provider. Its owner tops it up there.`;
  if (status === 401 || status === 403 || /api key|authenticat|unauthori[sz]ed|did not take the key/i.test(text)) return `${name} did not take its key. Its owner checks it in Settings.`;
  if (status === 429 || status === 529 || /rate.?limit|overloaded|too many requests/i.test(text)) return `${name} is busy right now. Try again in a moment.`;
  if (status === 404 || /model.{0,40}(not found|does not exist|not exist|unknown)|no such model/i.test(text)) return `${name} does not have the model it is set to. Pick another in Settings.`;
  if (status >= 500) return `${name} had trouble at the provider. Try again in a moment.`;
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|could not be started|there is no \S+$/i.test(text)) return `${name} could not be reached.`;
  // Anything else: its first sentence, without addresses, ids or JSON.
  const reason = text.replace(/https?:\/\/\S+/g, "").replace(/\b(?:req|request|msg|trace)[_-]?(?:id)?[:=\s_-]*[A-Za-z0-9_-]{8,}/gi, "").replace(/[{}\[\]"]+/g, " ").replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0].replace(/[\s.:;,(]+$/, "");
  return reason && reason.length <= 160 ? `${name} did not answer: ${reason}.` : `${name} did not answer.`;
}

/** Whether what came as a model's answer is an agent program's own error and no answer at all. */
const noAnswer = (text) => /^\s*(?:API Error\b|Error: \d{3}\b|\{\s*"type"\s*:\s*"error")/i.test(text);

/**
 * What the node advises about a version it took, out of the answer to `construct_app` or `evolve_app`: `nobody`, the
 * moves that no statement permits anybody as `[record, move]`, and `other`, what else is worth a look.
 */
export function advised(answer) {
  let all = [];
  try { all = JSON.parse(answer).proof.advisories ?? []; } catch { /* an answer without them */ }
  const nobody = [], other = [];
  for (const said of all) {
    const unlet = said.match(/^(\w+): no policy statement permits the move `(\w+)`/);
    if (unlet) nobody.push([unlet[1], unlet[2]]);
    else other.push(said);
  }
  return { nobody, other };
}

/**
 * The result of `construct_app` or `evolve_app` without how the checker got on: what it walked (`proofs`) and where
 * it stopped (`limits`). Nobody can mend that in the source, and a model that reads it tries to. What the walk says
 * of the source itself is under `advisories`, which stays.
 */
export function withoutWalk(result) {
  const less = (all) => {
    if (!all?.proof) return all;
    const { proofs: _walked, limits: _stopped, unbounded: _solved, admit_ms: _took, ...proof } = all.proof;
    return { ...all, proof };
  };
  const content = result.content.map((part) => {
    if (part.type !== "text") return part;
    try { return { ...part, text: JSON.stringify(less(JSON.parse(part.text))) }; } catch { return part; }
  });
  return { ...result, content, ...(result.structuredContent ? { structuredContent: less(result.structuredContent) } : {}) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (text, most) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

/** What a new app is to be called, as its source says. A model may send the source inside an object. */
const nameIn = (source) => {
  const texts = typeof source === "string" ? [source] : Object.values(source ?? {}).filter((v) => typeof v === "string");
  for (const text of texts) {
    const name = text.match(/@temper\.automaton\(\s*(?:[^)]*?\bname:\s*)?"([a-z][a-z0-9_-]{0,63})"/)?.[1];
    if (name) return name;
  }
  return "";
};

/**
 * `tokens.own()` is the runner's token for Molten's own records, and `tokens.agents()` the one it asks the gateway
 * for agents' tokens with. `harness` is `runner/harness/index.mjs` or something that stands in for it, `sealing`
 * the runner's key, `allow` the kinds of connection that are on besides the harness's defaults, `refused` a folder
 * that every source the node refuses is written to.
 */
export async function startRunner({ gateway, mcp, port, tokens, harness, sealing, system = "molten_system", tools = mcp, allow = [], localProviders = false, refused = "", log = () => {} }) {
  const stopping = new AbortController();
  const gates = new Map(); // secret -> run context
  const threads = new Map(); // "forge/app/thread" -> Map<run id, row>
  const taken = new Set();
  const live = new Map(); // run id -> a way to stop the agent of a run that is going on here
  let templates = new Map(); // a template's name -> its title, as last read
  let running = 0;
  const waiting = [];
  // A connection may say who answers its decide calls, whatever the harness is.
  const kinds = decideFields(harness.describeKinds()).filter((k) => k.enabledByDefault || allow.includes(k.kind));
  const allowed = new Set(kinds.map((k) => k.kind));

  /** One request about Molten's own records, as the runner. */
  async function molten(method, path, body, app = system, signal = stopping.signal) {
    const headers = { Authorization: `Bearer ${tokens.own()}` };
    if (method === "POST") Object.assign(headers, { "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") });
    const answer = await fetch(`${gateway}/api/automatons/${app}/tdata/${path}`, { method, headers, body: body && JSON.stringify(body), signal: method === "GET" ? signal : undefined });
    const said = await answer.json().catch(() => null);
    if (!answer.ok) throw Object.assign(new Error(said?.why ?? said?.error ?? `Molten answered ${answer.status}`), { status: answer.status });
    return said;
  }
  const move = (run, name, input = {}) => molten("POST", `Run('${run}')/App.${name}`, input);

  // ---- The gate between a model and the node's tools

  const text = (id, words, isError = false) => ({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: words }], isError } });

  /**
   * The agent's token as the gateway gives it now, good for two minutes: for every app the run may touch, so that
   * an app may be built on another of them, and for `more`, a name that the forge took for one to come. Only for
   * an editor or an admin is it the token of an agent that deploys.
   */
  async function agentToken(ctx, more = []) {
    const apps = [...new Set([...more, ...ctx.apps])].slice(0, 16);
    const key = apps.join(",");
    const held = ctx.tokens.get(key);
    if (held && held.expiresAt - Date.now() > 20_000) return held.token;
    const answer = await fetch(`${gateway}/auth/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.agents()}` },
      body: JSON.stringify({ person: ctx.asker, place: ctx.forge.id, apps, agent: ctx.agent, agent_kind: ctx.builds ? "builder" : "assistant", ...(ctx.moves.length ? { moves: ctx.moves } : {}) }),
    });
    const said = await answer.json().catch(() => ({}));
    if (!answer.ok) throw Object.assign(new Error(said.error ?? `the gateway gave the agent no token (${answer.status})`), { status: answer.status });
    ctx.tokens.set(key, said);
    return said.token;
  }

  /** Answer one MCP message of a run's model: pass it on to the connector as the asker's agent, or say why not. */
  async function toolGate(ctx, message, turned = jobs.ask(ctx.id, message)) {
    const pass = async (token) => {
      const answer = await fetch(mcp, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(turned) });
      if (answer.status === 403) throw new Error((await answer.json().catch(() => null))?.error ?? "the gateway refused this call");
      return answer.status === 202 || answer.status === 204 ? null : answer.json();
    };
    // With no new name in it, the gateway refuses a token only when the asker or an app has left the forge.
    const forward = async (more) => pass(await agentToken(ctx, more).catch(async (error) => {
      if (error.status !== 403) throw error;
      // An app may have left the forge since the run began. Ask once more for those that are in it now.
      await ctx.look();
      return agentToken(ctx, more).catch((again) => { throw again.status === 403 && more.length === 0 ? ctx.end(new Error(`This was stopped: ${again.message}.`)) : again; });
    }));
    // What says which tools there are and how apps are written is the same for everyone, and is asked as the runner.
    if (message.method !== "tools/call") return pass(tokens.own());
    if (message.params?.name === "construction_manual") {
      ctx.read = true;
      ctx.note({ tool: "construction_manual", app: "", outcome: "ok", said: short(String(message.params.arguments?.topic ?? ""), 400), ask: "" });
      return pass(tokens.own());
    }
    const { name, arguments: args = {} } = message.params ?? {};
    const about = ABOUT[name] ? String(args[ABOUT[name]] ?? "") : "";
    const makes = name === "construct_app" ? nameIn(args.temper) : name === "replicate_app" ? String(args.name ?? "") : "";
    const note = (outcome, said, ask = "") => { if (outcome !== "ok" || !QUIET.has(name)) ctx.note({ tool: String(name), app: makes || about, outcome, said: short(said, 400), ask }); };
    const refuse = (why) => { note("refused", why); return text(message.id, why, true); };

    if (name === "find_app") return text(message.id, JSON.stringify({ forge: ctx.forge.title, apps: [...ctx.apps].map((app) => ({ name: app, title: ctx.title(app) })) }));
    if (!ABOUT[name] && !MAKES.has(name)) {
      // Who the agent is, as the node sees it. A token is for some apps, and in a forge with none there is none.
      if (ctx.apps.size === 0) return text(message.id, JSON.stringify({ subject: ctx.asker, forge: ctx.forge.title, apps: [] }));
      return forward([]);
    }
    // The node would say that there is no such app. This says which there are.
    if (ABOUT[name] && !ctx.apps.has(about)) return refuse(ctx.wide ? `There is no app \`${about}\` in ${ctx.forge.title}. Its apps are: ${[...ctx.apps].join(", ") || "none yet"}.` : `This agent works in \`${[...ctx.apps][0]}\` and nowhere else.`);
    // A copy of an app comes into a forge from the catalog, where an admin says yes to it.
    if (name === "replicate_app") return refuse("An agent does not copy apps. Build what was asked for with construct_app, or tell the person that an admin can install an app from the catalog under Manage.");
    if (MAKES.has(name)) {
      if (!ctx.wide) return refuse("This agent works in one app and builds none.");
      if (ctx.held) return refuse("This agent is held to the apps it was given and builds none.");
      if (!ctx.builds) return refuse(`${ctx.name} is ${ctx.role} in ${ctx.forge.title}. Building an app takes an editor or an admin.`);
      if (!makes) log(`a ${name} with no name in it: ${JSON.stringify(args).slice(0, 300)}`);
      if (!makes) return refuse("Say what the app is called: its source starts with @temper.automaton(name: \"<name>\", ...).");
      // The forge takes the name before there is an app of it, so that the agent's token can name it. Until the
      // node has made the app, no other call of this run is about that name.
      if (!ctx.apps.has(makes) && !(await ctx.begin(makes))) return refuse(`The name \`${makes}\` is taken. Pick another.`);
    }
    if (name === "delete_app") {
      if (ctx.held) return refuse("This agent is held to the apps it was given and deletes none.");
      // An app is deleted only on a yes that the person gave after they were asked about that app, in this conversation.
      if (!ctx.confirmed(about)) return refuse(`Nothing was deleted. Deleting \`${about}\` ("${ctx.title(about)}") takes the app and every record in it away from everyone in ${ctx.forge.title}, for good. Ask ${ctx.name} now whether to delete "${ctx.title(about)}" for good, and stop there. Only if their next message says yes, call delete_app again. If they only want it off the home screen, an admin removes it under Manage, which keeps its records.`);
    }
    let said;
    try {
      said = await forward(makes && ctx.begun.has(makes) ? [makes] : []);
    } catch (error) {
      if (makes) await ctx.unbegin(makes);
      // The gateway gives no token for a name that an app outside the forge has already.
      if (makes && error.status === 403 && !ctx.ended) return refuse(`The name \`${makes}\` is taken. Pick another.`);
      throw error;
    }
    const result = said?.result;
    const words = result?.content?.map((c) => c.text ?? "").join("\n") ?? said?.error?.message ?? "";
    // A Machines app from before a job kept which run asked for it does not take that.
    if (turned !== message && jobs.unknown(words)) return toolGate(ctx, message, message);
    if (!result || result.isError) {
      if (makes) await ctx.unbegin(makes);
      if (refused && (name === "construct_app" || name === "evolve_app")) keepRefused(ctx, makes || about, args.temper, words);
      // The node says in its own words why not. A caller whom the policy does not let is one thing, anything else another.
      if (/bound_to_another_app/.test(words)) {
        const why = "This app would use an app that is not in this forge, and an agent builds only on the apps of its forge.";
        note("refused", why);
        if (result) result.content.push({ type: "text", text: why });
        return said;
      }
      // The forge took the name, and the node has an app of it that no forge has: a template of the catalog. The
      // node's own words for that point at a path that no agent has.
      if (name === "construct_app" && makes && /is here already/.test(words)) return refuse(`The name \`${makes}\` is taken. Pick another.`);
      if (!NOT_LET.test(words)) {
        note("failed", words);
        // A model that writes source before it has read how gets nowhere by trying again.
        if (!ctx.read && result && (name === "construct_app" || name === "evolve_app")) result.content.push({ type: "text", text: "Call construction_manual now and read it before you try again: it shows what an app's source has to look like, with an example." });
        return said;
      }
      const input = JSON.stringify(args.input ?? {});
      const askable = name === "use_app" && !args.many && input.length <= 2000;
      const ask = askable ? await ctx.refer({ app: about, thing: String(args.thing ?? ""), move_name: String(args.move ?? ""), record: String(args.id ?? ""), input }) : "";
      note("refused", `${args.thing ?? ""} ${args.move ?? ""}`.trim() || words, ask);
      if (ask && result) result.content.push({ type: "text", text: PUT });
      return said;
    }
    // A call with `many` answers well even when rows of it were refused. Each row that the person's role does
    // not let them make is put to the forge as an ask of its own, and the rest of the answer stands.
    if (name === "use_app" && Array.isArray(args.many)) {
      let rows = [];
      try { rows = JSON.parse(words).refused ?? []; } catch { /* not the answer of a call with many */ }
      const barred = rows.filter((row) => NOT_LET.test(JSON.stringify(row.refused ?? ""))).map((row) => args.many[Number(row.index)]).filter(Boolean);
      let put = 0;
      for (const row of barred.slice(0, ASKS_MOST)) {
        const input = JSON.stringify(row.input ?? {});
        const ask = input.length <= 2000 ? await ctx.refer({ app: about, thing: String(args.thing ?? ""), move_name: String(args.move ?? ""), record: String(row.id ?? ""), input }) : "";
        note("refused", `${args.thing ?? ""} ${args.move ?? ""}`.trim(), ask);
        if (ask) put++;
      }
      if (put > 0) result.content.push({ type: "text", text: `${put === barred.length ? "The refused rows were" : `${put} of the ${barred.length} refused rows were`} each put to the people of the forge. One of them who may do it can approve it, and it is then done as them. Tell the person that they wait for that, and do not send them again.` });
      if (barred.length === rows.length && rows.length > 0 && rows.length === args.many.length) return said;
    }
    note("ok", String(args.why ?? (name === "use_app" ? `${args.thing} ${args.move}` : name === "inspect_app" ? String(args.thing ?? "") : "")));
    if (name === "use_app" || name === "inspect_app") jobs.read(ctx.id, about, words);
    if (name === "delete_app") await ctx.lost(about);
    // What people call an app is the title of its main page, kept by the forge.
    if (name === "set_app_interface" && !args.page && ctx.builds) {
      const title = String(Object.values(args.files ?? {}).find((file) => typeof file === "string" && /<title>/i.test(file))?.match(/<title>([^<]{1,200})<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (title && title !== ctx.title(about)) await ctx.entitle(about, title);
    }
    if (makes && ctx.begun.has(makes)) {
      ctx.built.add(makes);
      await ctx.settle(makes);
      // The forge's people become the app's people when the steward has given it the forge's list, a moment later.
      await ctx.arrived(makes);
    }
    if (makes) ctx.apps.add(makes);
    // The node admits some things that a person would call unfinished, and says so only deep in its answer.
    if (name === "construct_app" || name === "evolve_app") {
      const { nobody, other } = advised(words);
      Object.assign(result, withoutWalk(result));
      ctx.unlet.set(makes || about, nobody);
      const told = [
        nobody.length > 0 ? `This is deployed and not finished: no statement lets anybody make ${nobody.map(([record, move]) => `\`${move}\` on a ${record}`).join(", or ")}, so every try is refused. Evolve the app now, with each in a \`moves [...]\` list: of every role whose people make it from the page, of \`automaton(<this app's name>)\` when the app itself makes it, of \`role(courier)\` when it hears a request's outcome. A move that nobody needs you take out of the source.` : "",
        other.length > 0 ? `The check of this version also says: ${other.join(" ")} If people do need that and cannot get there, evolve the app. If they can, leave it.` : "",
      ].filter(Boolean).join("\n");
      if (told) result.content.push({ type: "text", text: told });
      const unheard = deaf(typeof args.temper === "string" ? args.temper : args.temper?.spec);
      if (unheard.length > 0) result.content.push({ type: "text", text: `This is deployed, but ${unheard.map((move) => `\`${move}\``).join(", ")} will never hear a request's outcome: the courier makes it, which is no answer to an effect, so its \`ctx.by_effect_answer()\` check refuses it. Evolve the app with that check taken out of that move.` });
    }
    return said;
  }

  /** How the node says that the policy does not let this caller: by its code, or by the reason it keeps beside its plain sentence. */
  const NOT_LET = /not_allowed|NoMatchingPermit|forbid/i;
  const PUT = "This was put to the people of the forge. One of them who may do it can approve it, and it is then done as them. Tell the person that it waits for that.";

  /** The moves of a source that the courier is let make and that ask for an effect's answer, which the courier's is not. */
  function deaf(source) {
    if (typeof source !== "string") return [];
    const heard = [...source.matchAll(/@temper\.statement\("permit role\(courier\)[^"]*\bmoves\s*\[([^\]]*)\]/g)].flatMap((m) => m[1].split(",").map((move) => move.trim()));
    return [...new Set(heard)].filter((move) => new RegExp(`\\bfn\\s+${move}\\s*\\((?:(?!@temper\\.)[^])*?by_effect_answer`).test(source));
  }

  /** For whoever works on what agents are told (`e2e/guide-check.mjs`): a source the node refused, and why. */
  let refusals = 0;
  function keepRefused(ctx, app, source, why) {
    try {
      mkdirSync(refused, { recursive: true });
      writeFileSync(join(refused, `${ctx.forge.id}-${app || "app"}-${++refusals}.blood`), `// ${String(why).replace(/\s+/g, " ").slice(0, 600)}\n${typeof source === "string" ? source : source?.spec ?? JSON.stringify(source)}\n`);
    } catch (error) {
      log(`a refused source was not kept: ${error.message}`);
    }
  }

  const server = createServer(async (request, response) => {
    const ctx = gates.get(request.url.split("/")[2] ?? "");
    const answer = (status, body) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(body === null ? "" : JSON.stringify(body)); };
    if (!ctx) return answer(404, { error: "no such run" });
    if (request.method !== "POST") return answer(405, { error: "this path takes POST" });
    try {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const said = await toolGate(ctx, JSON.parse(raw));
      answer(said === null ? 202 : 200, said);
    } catch (error) {
      answer(502, { jsonrpc: "2.0", id: null, error: { code: -32000, message: String(error.message ?? error) } });
    }
  });
  await new Promise((done, failed) => server.once("error", failed).listen(port, "127.0.0.1", done));

  // ---- One run

  // Who the agent is here, and then how apps are built, which agents from outside are told too (`steward/outside.md`).
  const guide = `${readFileSync(join(here, "guide.md"), "utf8")}\n${readFileSync(join(here, "building.md"), "utf8")}`;
  const every = async (record, app) => {
    const all = [];
    let page = `${record}?$top=500`;
    while (page) {
      const said = await molten("GET", page, undefined, app);
      all.push(...said.rows);
      page = said.next ? `${record}${said.next}&$top=500` : null;
    }
    return all;
  };
  const threadOf = (row) => `${row.fields.forge}/${row.fields.app}/${row.fields.thread}`;
  const byId = new Map(); // run id -> its row, as last heard of
  // What a run asked of a machine and that ended after it (`jobs.mjs`).
  const jobs = followJobs({ molten, every, runs: (id) => byId.get(id), inThread: (row) => [...(threads.get(threadOf(row))?.values() ?? [])], signal: stopping.signal, log });
  const NO_MODEL = "No model connected. Connect one in Settings, or ask an admin to share one with this forge.";

  async function run(row) {
    const id = row.id;
    const { asker, forge: forgeId, app, wide, text: asked, brief } = row.fields;
    const at = `Forge('${encodeURIComponent(forgeId)}')`;
    const secret = randomBytes(24).toString("hex");
    const ending = new AbortController();
    const timer = setTimeout(() => ending.abort(), RUN_MS);
    let beat = null;
    // Steps are noted one after another, in the order they were made.
    let notes = Promise.resolve();
    let ctx = null;
    let started = false;
    // Somebody stopped the run, or its time ran out at the node: it has ended there, and the agent is stopped here.
    let stopped = false;
    live.set(id, () => { stopped = true; ending.abort(); });
    try {
      const forge = await molten("GET", at).catch(() => null);
      const role = forge?.fields.members[asker];
      if (!role) throw new Error("You are not in this forge.");
      if (!forge.fields.apps.includes(app)) throw new Error(`There is no app ${app} in this forge.`);
      if (wide && !forge.fields.wide.includes(app)) throw new Error(`An admin of ${forge.fields.title} has not let ${app} act in the forge's other apps.`);
      // A run in a thread that somebody keeps is paid for by that thread's owner, whoever asks.
      const thread = await molten("GET", `Thread('${encodeURIComponent(row.fields.thread)}')`).then((t) => (t.fields.forge === forgeId && t.fields.app === app && t.fields.status === "Open" ? t : null), () => null);
      if (thread && thread.fields.owner !== asker && !thread.fields.askers.includes(asker)) throw new Error("Whoever keeps this conversation has not let you ask in it.");
      const payer = thread?.fields.owner ?? asker;
      if (!forge.fields.members[payer]) throw new Error("Whoever keeps this conversation is no longer in this forge.");
      const connection = pick(await every("Connection"), forge, payer);
      if (!connection) throw new Error(payer === asker ? NO_MODEL : `No model connected: ${forge.fields.names[payer]} keeps this conversation and has none.`);
      const called = connection.fields.title;
      const opened = await open(connection, { unseal: sealing.unseal, allowed, local: localProviders }).catch((error) => { throw new Error(`The model connection "${called}" cannot be used: ${error.message}.`); });
      try {
        // A connection that names no model runs the one that the runner found when it tried it.
        const model = opened.model ?? (() => { try { return JSON.parse(connection.fields.checked).model; } catch { return ""; } })();
        await move(id, "start", { connection: connection.id, model: String(model ?? ""), payer });
        started = true;
        if (thread) await move(id, "show", { readers: readersOf(thread, asker) });
      } catch {
        return; // Another runner took it up, or it has ended.
      }
      beat = setInterval(() => move(id, "still").catch(() => {}), 45_000);
      // A wide run may be held to some of the forge's apps (`Run.only`), and then builds none.
      const only = new Set(row.fields.only ?? []);
      // And to some moves (`Run.moves`), which the gateway writes into the agent's token for the node to keep.
      const moves = wide ? [...(row.fields.moves ?? [])] : [];
      const reach = (apps) => (wide ? apps.filter((name) => only.size === 0 || only.has(name)) : [app]);
      templates = new Map((await every("Template").catch(() => [])).map((t) => [t.id, t.fields.title]));
      let titles = forge.fields.titles ?? {};
      ctx = {
        id, asker, role, wide, moves,
        held: only.size > 0 || moves.length > 0,
        title: (name) => titleOf(name, { id: forgeId, fields: { titles } }, templates),
        entitle: async (name, title) => {
          await molten("POST", `${at}/App.entitle`, { app: name, title }).then(() => { titles = { ...titles, [name]: title }; }, (error) => log(`run ${id}: ${name} was not given its title: ${error.message}`));
        },
        /** Whether the asker was asked about deleting this app in the turn before this one, which is what their yes answers. */
        confirmed: (name) => {
          const before = [...(threads.get(threadOf(row))?.values() ?? [])].filter((t) => t.id !== id && t.fields.asker === asker && (t.fields.status === "Done" || t.fields.status === "Failed")).sort((a, b) => a.fields.created - b.fields.created).at(-1);
          return !!before?.fields.steps.some((step) => step.tool === "delete_app" && step.app === name && step.outcome === "refused");
        },
        /** The app was deleted at the node, so it leaves the forge. */
        lost: async (name) => {
          ctx.apps.delete(name);
          ctx.unlet.delete(name);
          for (let tries = 0; tries < 40; tries++) {
            const now = (await molten("GET", at)).fields;
            if (!now.apps.includes(name)) return;
            if (now.dropping === null) await molten("POST", `${at}/App.lost`, { app: name }).catch((error) => log(`run ${id}: ${name} did not leave the forge: ${error.message}`));
            await sleep(50);
          }
        },
        name: forge.fields.names[asker],
        agent: `${app}-agent`.slice(0, 64),
        builds: wide && only.size === 0 && moves.length === 0 && (role === "admin" || role === "editor"),
        forge: { id: forgeId, title: forge.fields.title },
        apps: new Set(reach(forge.fields.apps)),
        /** The names this run took for apps that are not built yet. */
        begun: new Set(),
        /** Those of them that the node has made an app of since. */
        built: new Set(),
        /** App -> the moves of its version of now that nobody may make (`advised`), for the apps this run built or changed. */
        unlet: new Map(),
        /** What the agent left unfinished, for the person: "" if nothing. It stands in the run's answer, so the next turn knows of it too. */
        left: () => [...ctx.unlet].filter(([, moves]) => moves.length > 0).map(([name, moves]) => `Not finished in ${ctx.title(name)}: its rules let nobody do ${moves.map(([record, move]) => `"${move.replaceAll("_", " ")}" on a ${worded(record)}`).join(" or ")}. Ask me to mend that.`).join("\n"),
        tokens: new Map(),
        note: (step) => { notes = notes.then(() => move(id, "note", step)).catch((error) => log(`run ${id}: a step was not noted: ${error.message}`)); },
        begin: async (name) => {
          // The forge takes one app in at a time, and says so until the last one has settled.
          let asked_ = false;
          for (let tries = 0; tries < 80; tries++) {
            const now = (await molten("GET", at)).fields;
            if (now.apps.includes(name)) {
              // One that was in the forge before this run asked is an app already, and not this run's to let go.
              if (asked_) ctx.begun.add(name);
              else ctx.apps.add(name);
              return true;
            }
            // The forge has answered, and the name was somebody's already.
            if (asked_ && now.adding === null) return false;
            if (now.adding === null) asked_ = await molten("POST", `${at}/App.built`, { app: name }).then(() => true, () => false);
            await sleep(50);
          }
          return false;
        },
        look: async () => {
          const now = (await molten("GET", at)).fields;
          if (!now.members[asker]) throw ctx.end(new Error("You are no longer in this forge, so this was stopped."));
          if (!wide) return;
          ctx.apps = new Set(reach(now.apps).filter((name) => !ctx.begun.has(name) || ctx.built.has(name)));
        },
        /** Why the run was stopped from outside the model, if it was. */
        ended: null,
        end: (error) => {
          ctx.ended ??= error;
          ending.abort();
          return error;
        },
        // The agent built it. The step that says so is written first: a runner that comes back after a fall
        // finds out from it that the name's app is this forge's own.
        settle: async (name) => {
          await notes;
          await molten("POST", `${at}/App.settled`, { app: name });
          ctx.begun.delete(name);
        },
        /** Wait until the asker has their role in an app that was just made. */
        arrived: async (name) => {
          for (let tries = 0; tries < 60; tries++) {
            const token = await agentToken(ctx, [name]).catch(() => null);
            const seen = token && await fetch(`${gateway}/api/automatons/${name}/surfaces`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
            if (seen?.ok) return;
            await sleep(100);
          }
          log(`run ${id}: ${name} was built, and its forge's people are not its people yet`);
        },
        // The agent did not build it after all, and the name is free again.
        unbegin: async (name) => {
          if (ctx.built.has(name) || !ctx.begun.delete(name)) return;
          await molten("POST", `${at}/App.unbuilt`, { app: name }).catch((error) => log(`run ${id}: ${name} was not let go: ${error.message}`));
        },
        refer: async (ask) => {
          const askId = randomBytes(12).toString("hex");
          return molten("POST", `${at}/App.refer`, { id: askId, turn: id, by: asker, ...ask }).then(() => askId, (error) => { log(`run ${id}: an ask was not put: ${error.message}`); return ""; });
        },
      };
      gates.set(secret, ctx);
      // What went before: in a thread that somebody keeps, all of it; otherwise what this asker asked themselves.
      // Whoever may ask in a kept thread reads all that its owner paid for, so this does not wait for each run to be
      // shown to them after a change of who it is shared with.
      const history = [...(threads.get(threadOf(row))?.values() ?? [])]
        .filter((t) => t.id !== id && t.fields.status === "Done" && (thread ? t.fields.asker === asker || t.fields.payer === thread.fields.owner : t.fields.asker === asker))
        .sort((a, b) => a.fields.created - b.fields.created).slice(-12)
        .flatMap((t) => [
          { role: "user", text: t.fields.asker === asker || t.id.startsWith(WOKEN) ? t.fields.text : `${forge.fields.names[t.fields.asker] ?? "Somebody else"} asked: ${t.fields.text}` },
          { role: "assistant", text: t.fields.reply },
        ]);
      // What each app is called and has to show, so that the agent neither guesses a name nor says a page is missing.
      const token = ctx.apps.size > 0 ? await agentToken(ctx).catch(() => null) : null;
      const shown = await Promise.all([...ctx.apps].slice(0, 16).map(async (name) => {
        const seen = token && await fetch(`${gateway}/api/automatons/${name}/surfaces`, { headers: { Authorization: `Bearer ${token}` }, signal: ending.signal }).then((r) => (r.ok ? r.json() : null), () => null);
        return aboutApp(name, ctx.title(name), seen);
      }));
      const prompt = [
        guide,
        `You are working for ${ctx.name}, who is ${role} in the forge "${forge.fields.title}".`,
        wide ? (shown.length ? `The apps in this forge, each by the name your tools take and then what people call it. Use the name in tools and the title when you talk:\n${shown.join("\n")}` : "This forge has no apps yet.") : `You work in one app and in no other:\n${shown.join("\n")}`,
        aboutApps(ctx.apps, Date.now(), ctx.builds),
        clock(),
        brief,
      ].filter(Boolean).join("\n\n");

      // What the model writes goes to the run as it comes, a few times a second at most. Only what it writes
      // after its last tool is the answer. What it said before each tool ("Now I will add it") is kept as a step
      // with no tool, in order with the tools, and the reply starts anew.
      let written = "";
      let before = ""; // the last thing it said before a tool
      let heard = false;
      let kept = 0;
      let message;
      let sent = "";
      let streaming = Promise.resolve();
      let due = null;
      const flush = () => {
        clearTimeout(due);
        due = null;
        const now = written.trim() ? short(written, 32000) : "";
        if (now === sent) return;
        sent = now;
        streaming = streaming.then(() => move(id, "stream", { reply: now })).catch(() => {});
      };
      const usage = { in: 0, out: 0 };
      const onEvent = (event) => {
        if (event.type === "text") {
          heard = true;
          // Two messages of an agent that follow each other are two paragraphs.
          if (event.message !== message && written.trim() && !written.endsWith("\n")) written += "\n\n";
          message = event.message;
          written += event.text;
          due ??= setTimeout(flush, STREAM_MS);
        } else if (event.type === "tool_call") {
          const words = written.trim();
          written = "";
          if (!words) return;
          before = words;
          if (kept++ < SAID_MOST) ctx.note({ tool: "", app: "", outcome: "ok", said: short(words, 400), ask: "" });
          flush();
        } else if (event.type === "usage") {
          usage.in = Number(event.inputTokens ?? usage.in) || 0;
          usage.out = Number(event.outputTokens ?? usage.out) || 0;
        }
      };
      const backend = harness.createBackend(opened);
      const result = await backend.run({ system: prompt, prompt: asked, history, mcpUrl: `http://127.0.0.1:${port}/t/${secret}`, model: opened.model, signal: ending.signal, onEvent });
      clearTimeout(due);
      await streaming;
      await notes;
      usage.in = Number(result.usage?.inputTokens ?? usage.in) || 0;
      usage.out = Number(result.usage?.outputTokens ?? usage.out) || 0;
      if (ctx.ended) throw ctx.ended;
      if (stopped) throw new Error("Stopped.");
      // What the provider or the agent's program said is for the log. People get one plain line.
      const fail = (raw, line = plainly(raw, called)) => { log(`run ${id}: the model did not answer: ${String(raw).replace(/\s+/g, " ").slice(0, 1000)}`); return new Error(line); };
      if (result.stopReason === "error" || result.stopReason === "cancelled") {
        // A refusal about the provider account has its one sentence from the harness (`harness/failure.mjs`).
        throw fail(result.error || "stopped without an answer", result.plain ? result.plain : result.errorCode === "not_signed_in" ? `The model connection "${called}" is not signed in on this machine.` : result.error ? undefined : "The model stopped without an answer.");
      }
      // A model that wrote nothing after its last tool said its answer before it. A harness that says nothing as
      // it goes gives the answer whole.
      const said = written.trim() || before || (heard ? "" : String(result.text ?? "").trim());
      // An agent's program may hand its own error on as if the model had said it.
      if (noAnswer(said)) throw fail(said);
      if (result.stopReason === "refusal") throw fail(`refusal: ${said}`, "The model declined to answer this.");
      // A run that used up its turns stopped in the middle of its work, and what it last wrote is no answer.
      if (result.stopReason === "max_turn_requests") throw fail("max_turn_requests", "The agent used up its turns before it was finished. What it did so far stays done. Ask it to go on.");
      const cut = result.stopReason === "max_tokens" ? "\n\n(The answer was cut short: the model reached its limit.)" : "";
      const left = ctx.left();
      await move(id, "finish", { reply: short((said || "Done.") + cut, 31000) + (left && `\n\n${short(left, 900)}`), tokens_in: usage.in, tokens_out: usage.out });
      if (usage.in + usage.out > 0) await molten("POST", `${at}/App.tally`, { app, tokens: usage.in + usage.out }).catch((error) => log(`run ${id}: its tokens were not counted: ${error.message}`));
    } catch (error) {
      await notes;
      const why = stopped ? "it was stopped" : ctx?.ended ? ctx.ended.message : ending.signal.aborted ? "This took too long, so it was stopped." : String(error.message ?? error);
      log(`run ${id} failed: ${why}`);
      // A run that was stopped has ended already, and nothing more is written to it.
      if (!stopped) {
        // A run that was never taken up is taken up to be ended.
        if (!started) await move(id, "start", { connection: "", model: "", payer: "" }).catch(() => {});
        const left = ctx?.left() ?? "";
        await move(id, "abandon", { why: short([why || "The agent failed.", left].filter(Boolean).join(" "), 400) }).catch(() => {});
      }
    } finally {
      live.delete(id);
      // A name that was taken for an app that never came is free again, and one whose app came is the forge's.
      for (const name of [...(ctx?.begun ?? [])]) await (ctx.built.has(name) ? ctx.settle(name).catch((error) => log(`run ${id}: ${name} was not settled: ${error.message}`)) : ctx.unbegin(name));
      gates.delete(secret);
      clearTimeout(timer);
      clearInterval(beat);
    }
  }

  // ---- One decide call
  //
  // A decide call comes as a run (docs/decide.md) and is no conversation: there is no agent, no tool, no history
  // and no thread, so it is answered here, apart from the runs and never behind them. It is its asker's as a run
  // is: they have to be in the forge, and a connection of theirs or the one lent to their forge pays.

  /** The connections as they were last heard of, so that a call does not read them all. Null until they were read once. */
  let connections = null;

  async function answerDecide(row, call) {
    const id = row.id;
    const { asker, forge: forgeId, app } = row.fields;
    const ending = new AbortController();
    const timer = setTimeout(() => ending.abort(), DECIDE_MS);
    let started = false;
    try {
      const forge = await molten("GET", `Forge('${encodeURIComponent(forgeId)}')`).catch(() => null);
      if (!forge?.fields.members[asker]) throw new Error("You are not in this forge.");
      if (!forge.fields.apps.includes(app)) throw new Error(`There is no app ${app} in this forge.`);
      // One that was connected a moment ago may not have been heard of yet.
      const connection = (connections && pick([...connections.values()], forge, asker)) ?? pick(await every("Connection"), forge, asker);
      if (!connection) throw new Error(NO_MODEL);
      const opened = await open(connection, { unseal: sealing.unseal, allowed, local: localProviders }).catch((error) => { throw new Error(`The model connection "${connection.fields.title}" cannot be used: ${error.message}.`); });
      try {
        await move(id, "start", { connection: connection.id, model: short(String(call.model || opened.decideModel || ""), 120), payer: asker });
        started = true;
      } catch {
        return; // Another runner took it up, or it has ended.
      }
      const { answers, provider, model, asked, usage } = await decide(opened, call, { harness, signal: ending.signal });
      await move(id, "finish", { reply: JSON.stringify({ [MARK]: 1, answers, provider, model, asked }), tokens_in: usage.inputTokens, tokens_out: usage.outputTokens });
      const tokens = usage.inputTokens + usage.outputTokens;
      if (tokens > 0) await molten("POST", `Forge('${encodeURIComponent(forgeId)}')/App.tally`, { app, tokens }).catch((error) => log(`decide ${id}: its tokens were not counted: ${error.message}`));
    } catch (error) {
      const why = ending.signal.aborted ? "the call took too long" : String(error.message ?? error);
      log(`decide ${id} failed: ${why}`);
      if (!started) await move(id, "start", { connection: "", model: "", payer: "" }).catch(() => {});
      // What is about the provider account is said in its one sentence, as a run says it.
      await move(id, "abandon", { why: short(!ending.signal.aborted && error?.plain ? error.plain : started ? `Nothing was decided: ${why}` : why, 400) }).catch(() => {});
    } finally {
      clearTimeout(timer);
    }
  }

  let deciding = 0;
  const toDecide = [];
  function pumpDecide() {
    while (deciding < DECIDE_AT_ONCE && toDecide.length > 0) {
      const [row, call] = toDecide.shift();
      deciding++;
      answerDecide(row, call).finally(() => {
        deciding--;
        pumpDecide();
      });
    }
  }

  /** The forges that have runs going, and how many each. */
  const going = new Map();

  // ---- Whose turn it is
  //
  // The runs of one conversation are answered one at a time, in the order they were asked, so that each is told
  // what the one before it came to. A conversation is a thread that somebody keeps, whoever asks in it, or else
  // what one person asked under one name. A run that waits its turn takes up no room: it does not count as going.

  const kept = new Map(); // thread id -> the Thread record, as last heard of
  const unkept = new Set(); // names of threads that were looked for and are no record
  const sought = new Set(); // thread ids that are being looked for just now
  const busy = new Map(); // conversation -> the run of it that is going
  const told = new Map(); // run id -> { behind, at, saying }: what the run was last told it waits behind, and when
  const WAIT_MS = 45_000;

  /** Whether it is known yet if a run's thread is one that somebody keeps. One that is not is looked for once. */
  function placed(row) {
    const id = row.fields.thread;
    if (kept.has(id) || unkept.has(id)) return true;
    if (!sought.has(id)) {
      sought.add(id);
      molten("GET", `Thread('${encodeURIComponent(id)}')`).then((thread) => { if (!kept.has(id)) kept.set(id, thread); }, () => unkept.add(id)).finally(() => { sought.delete(id); pump(); });
    }
    return false;
  }
  const conversationOf = (row) => {
    const thread = kept.get(row.fields.thread);
    const shared = thread && thread.fields.status === "Open" && thread.fields.forge === row.fields.forge && thread.fields.app === row.fields.app;
    return shared ? threadOf(row) : `${threadOf(row)}/${row.fields.asker}`;
  };

  /** Say to each run that waits which run it waits behind, when that changes and now and then: a run that hears nothing fails by itself. */
  function tellWaiting() {
    const last = new Map(busy);
    for (const id of told.keys()) if (!waiting.some((row) => row.id === id)) told.delete(id);
    for (const row of waiting) {
      if (!kept.has(row.fields.thread) && !unkept.has(row.fields.thread)) continue;
      const conversation = conversationOf(row);
      const behind = last.get(conversation) ?? "";
      last.set(conversation, row.id);
      const said = told.get(row.id) ?? told.set(row.id, { behind: null, at: 0, saying: Promise.resolve() }).get(row.id);
      if (said.behind === behind && Date.now() - said.at < WAIT_MS) continue;
      said.behind = behind;
      said.at = Date.now();
      // One after the other, so that what is said last is what stays. A run that was taken up or has ended refuses it.
      said.saying = said.saying.then(() => move(row.id, "wait", { behind })).catch(() => {});
      // In a thread that somebody keeps, whoever reads it sees the question wait, if its asker may ask there.
      const thread = conversation === threadOf(row) ? kept.get(row.fields.thread) : null;
      if (!thread || said.shown || (thread.fields.owner !== row.fields.asker && !thread.fields.askers.includes(row.fields.asker))) continue;
      said.shown = true;
      said.saying = said.saying.then(() => move(row.id, "show", { readers: readersOf(thread, row.fields.asker) })).catch(() => {});
    }
  }
  const telling = setInterval(tellWaiting, 15_000);
  stopping.signal.addEventListener("abort", () => clearInterval(telling));

  /**
   * Take up what waits: the oldest first, one of a conversation at a time, and no forge has more than its share
   * going while another waits.
   */
  function pump() {
    waiting.sort((a, b) => (a.fields.created ?? 0) - (b.fields.created ?? 0));
    while (running < AT_ONCE) {
      const next = waiting.findIndex((row) => placed(row) && !busy.has(conversationOf(row)) && (going.get(row.fields.forge) ?? 0) < AT_ONCE_IN_FORGE);
      if (next < 0) break;
      const [row] = waiting.splice(next, 1);
      const forge = row.fields.forge;
      const conversation = conversationOf(row);
      running++;
      going.set(forge, (going.get(forge) ?? 0) + 1);
      busy.set(conversation, row.id);
      run(row).finally(async () => {
        // How it ended is read before the next of its conversation starts, which is told what went before.
        await molten("GET", `Run('${row.id}')`).then((now) => { if (now?.fields) take([now]); }, () => {});
        running--;
        going.set(forge, going.get(forge) - 1);
        busy.delete(conversation);
        pump();
      });
    }
    tellWaiting();
  }

  function take(rows) {
    for (const row of rows) {
      const thread = threads.get(threadOf(row)) ?? threads.set(threadOf(row), new Map()).get(threadOf(row));
      // What the runner wrote itself may be newer than what comes round.
      if ((thread.get(row.id)?.position ?? -1) > (row.position ?? 0)) continue;
      thread.set(row.id, row);
      byId.set(row.id, row);
      // A run that ended at the node while its agent works here was stopped, by a person or by its own clock.
      if (row.fields.status === "Failed") {
        live.get(row.id)?.();
        const queued = waiting.findIndex((w) => w.id === row.id);
        if (queued >= 0) waiting.splice(queued, 1);
      }
      if (row.fields.status !== "Asked" || taken.has(row.id)) continue;
      taken.add(row.id);
      // A decide call is answered apart from the runs: it waits behind none of them, and none behind it.
      const call = readCall(row.fields.text);
      if (call) {
        toDecide.push([row, call]);
        continue;
      }
      // Somebody who asks faster than they are answered waits with a few, and is told so for the rest.
      if (waiting.filter((w) => w.fields.asker === row.fields.asker).length >= WAITING_EACH) {
        move(row.id, "start", { connection: "", model: "", payer: "" }).then(() => move(row.id, "abandon", { why: "You have several questions waiting already. Ask again when some are answered." })).catch(() => {});
        continue;
      }
      waiting.push(row);
    }
    pump();
    pumpDecide();
    jobs.ran(rows);
  }

  // ---- Threads: who reads the runs of each

  /** Who reads a run of a thread besides whoever asked it. */
  const readersOf = (thread, asker) => [...new Set([thread.fields.owner, ...thread.fields.readers, ...thread.fields.askers])].filter((who) => who !== asker).sort();

  // One change of a thread at a time, in the order they were made, and each run is kept as it was written:
  // otherwise a change that is overtaken by the next leaves a run shown to somebody who was taken off.
  let sharing = Promise.resolve();
  const reshareInTurn = (rows) => {
    // Which threads are kept says which runs wait for which (`conversationOf`).
    for (const row of rows) { kept.set(row.id, row); unkept.delete(row.id); }
    pump();
    return (sharing = sharing.then(() => reshare(rows)).catch((error) => log(`threads were not looked at: ${error.message}`)));
  };

  /** A thread was shared anew, so the runs that are shown in it are shown to those people now. */
  async function reshare(rows) {
    for (const thread of rows) {
      const runs = [...(threads.get(`${thread.fields.forge}/${thread.fields.app}/${thread.id}`)?.values() ?? [])];
      for (const one of runs) {
        // A run that was refused its thread was never shown in it.
        if (one.fields.payer !== thread.fields.owner) continue;
        const now = thread.fields.status === "Open" ? readersOf(thread, one.fields.asker) : [];
        if (JSON.stringify([...one.fields.readers].sort()) === JSON.stringify(now)) continue;
        const shown = await move(one.id, "show", { readers: now }).catch((error) => log(`run ${one.id}: who reads it was not written: ${error.message}`));
        if (shown?.fields) take([shown]);
      }
    }
  }

  // ---- Connections: saying whether each works

  const checking = new Set();
  function check(rows) {
    connections ??= new Map();
    for (const row of rows) {
      connections.set(row.id, row);
      if (row.fields.status !== "Live" || row.fields.checked !== "" || checking.has(row.id)) continue;
      checking.add(row.id);
      (async () => {
        let result;
        try {
          const opened = await open(row, { unseal: sealing.unseal, allowed, local: localProviders });
          const said = await harness.checkConnection(opened);
          result = { ok: !!said.ok, reason: said.reason ?? "", ...(said.plain ? { code: String(said.code ?? ""), plain: String(said.plain) } : {}), model: said.model ?? opened.model ?? "", models: (said.models ?? []).slice(0, 150).map((m) => ({ id: String(m.id), name: String(m.name ?? m.id).slice(0, 60) })) };
        } catch (error) {
          result = { ok: false, reason: String(error.message ?? error), models: [] };
        }
        let text = JSON.stringify(result);
        if (text.length > 12000) text = JSON.stringify({ ...result, models: result.models.slice(0, 40) });
        await molten("POST", `Connection('${row.id}')/App.checked`, { result: text }).catch((error) => log(`connection ${row.id}: what was found was not written: ${error.message}`));
      })().finally(() => checking.delete(row.id));
    }
  }

  // ---- Following runs and connections

  /**
   * A runner that fell while an agent was building left a name taken and not settled. If a run of that forge
   * noted that the app was built, it is the forge's; if one tried and none did, the name is let go.
   */
  async function mend(runs) {
    for (const app of (await every("App")).filter((a) => a.fields.building)) {
      const forge = `Forge('${encodeURIComponent(app.fields.forge)}')`;
      const tried = runs.filter((t) => t.fields.forge === app.fields.forge && t.fields.status !== "Running" && t.fields.status !== "Asked").flatMap((t) => t.fields.steps).filter((s) => MAKES.has(s.tool) && s.app === app.id);
      // The steward builds too, and settles what it builds by itself.
      if (tried.length === 0) continue;
      const built = tried.some((s) => s.outcome === "ok");
      await molten("POST", `${forge}/App.${built ? "settled" : "unbuilt"}`, { app: app.id });
      log(`${app.id} of ${app.fields.forge} was left half taken, and is now ${built ? "settled" : "let go"}`);
    }
  }

  async function follow(record, first, each) {
    let after = null;
    let wait = 500;
    while (!stopping.signal.aborted) {
      try {
        if (after === null) {
          const start = await molten("GET", `$events?set=${record}&timeout_ms=0`);
          await first(await every(record));
          after = start.after;
        }
        const asked = Date.now();
        const said = await molten("GET", `$events?set=${record}&after=${after}`);
        after = said.after;
        each(said.rows);
        if (said.rows.length === 0 && Date.now() - asked < 1000) await sleep(1000);
        wait = 500;
      } catch (error) {
        if (stopping.signal.aborted) return;
        log(`the runner could not read ${record}: ${error.message}`);
        await sleep(wait);
        wait = Math.min(wait * 2, 15_000);
      }
    }
  }

  // What a browser seals secrets to, and the kinds of connection there are here.
  (async () => {
    for (let wait = 500; !stopping.signal.aborted; wait = Math.min(wait * 2, 15_000)) {
      const said = await molten("POST", "Service('runner')/App.announce", { sealing_key: JSON.stringify(sealing.publicJwk), kinds: JSON.stringify(kinds.map((k) => ({ ...k, onHost: ON_HOST.has(k.kind) }))), tools }).then(() => true, (error) => { log(`the runner could not say what it offers: ${error.message}`); return false; });
      if (said) return;
      await sleep(wait);
    }
  })();
  let heardRuns;
  const runsHeard = new Promise((done) => { heardRuns = done; });
  follow("Run", async (runs) => {
    await mend(runs).catch((error) => log(`names that were left half taken were not looked at: ${error.message}`));
    take(runs);
    heardRuns();
  }, take);
  // Which run asked for a job is known once the runs are.
  runsHeard.then(() => follow("App", jobs.apps, jobs.apps));
  follow("Connection", check, check);
  follow("Thread", reshareInTurn, reshareInTurn);

  return {
    stop: async () => {
      stopping.abort();
      await new Promise((done) => server.close(done));
    },
  };
}

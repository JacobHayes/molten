// The runner: takes up the model runs that apps ask for, has a model work on each with the node's own tools, and
// writes what it does and what it answers back as moves of the run.
//
// A run is a record of Quicksilver's own automaton (`Run`), and how any app's page has a model do something: see
// `docs/model-runs.md`. The runner follows them as the role `runner`, which may do no more than take runs up, write
// to them, end them, put a refused move to the people of a forge, say what a forge calls an app that an agent built,
// and read provider connections.
//
// Each run is paid for by a connection of its user, or one lent to their forge, and never by anyone else's.
// What is secret about a connection is in the node's vault, and no part of the runner ever has it (`keys.mjs`).
//
// The runner holds no signing key. It has two tokens that whoever starts it keeps fresh in files: one for that
// role, and one that the gateway takes at `/auth/agent`. There it asks for the agent's token for each call: the
// run's user as its subject, good for their forge alone and for two minutes. A run that may touch the whole forge
// has one for every app of it, those it builds too, and any other has one that names its apps. The node reads that
// person's role in each app from the forge's list as it is at that moment, so the node decides what the agent may
// do, and a move it refuses is noted as refused.
//
// The model never has that token. It reaches the node's MCP connector through `toolGate`, which adds it.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { choices, open, pick, unfit } from "./connections.mjs";
import { fileReader, mention, READ_FILE } from "./files.mjs";
import { machineRunner, RUN_ON_MACHINE } from "./commands.mjs";
import { followJobs, WOKEN } from "./jobs.mjs";
import { keeper } from "./keys.mjs";
import { limitsOf } from "./limits.mjs";
import { machines } from "./machines.mjs";
import { followSignIns, signsIn } from "./signins.mjs";
import { MARK, decide, decideFields, readCall } from "./decide/index.mjs";
import { atGateway, entryOf, OWN_AT_GATEWAY, providerOf } from "../system/address.mjs";
import { declared } from "../system/declared.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const RUN_MS = 10 * 60_000;
/** How often what the model has written so far is written to the run. */
const STREAM_MS = 800;
/** How many of the things a model said between its tools are kept as steps of a run. */
const SAID_MOST = 40;
/** How many runs a person may have waiting, besides those that go on (`limits.mjs`). */
const WAITING_EACH = 5;
/** Decide calls (`decide/index.mjs`) are small and are not a chat: they go on beside the runs, and each this long at most. */
const DECIDE_MS = 90_000;
/** The tools that only say who and where the agent is, which are not worth a line in the run unless they are refused. */
const QUIET = new Set(["whoami", "find_app"]);
/** How many rows of one refused `use_app` with `many` are put to the forge's people, each as a request of its own. */
const REQUESTS_MOST = 8;
/** The tools that are about one app, and the argument that names it. */
const ABOUT = { inspect_app: "app", use_app: "app", evolve_app: "app", set_app_interface: "app", app_history: "app", delete_app: "app", set_app_hook: "app", replicate_app: "from" };
/** The most apps that a token can name. One for a whole forge names none. */
const NAMED_MOST = 16;

/** What an agent is told about the app that its forge uses for something, by what that is, and only where the run reaches it. */
const ABOUT_APPS = {
  requests: (app) => `\`${app}\` is this forge's app for requests. What an app asks of people (an approval, a vote, an answer) it asks through it, by that name, as "Asking people something from an app" shows.`,
  automations: (app) => `\`${app}\` is this forge's app for automations. What should happen at a time or on a schedule is an Automation record in it: \`use_app\` with thing \`Automation\`, move \`schedule\` and a new id. Its input is { title, text, apps, every: "day" | "week" | "once", at: "09:00" (for once also "2027-03-01T17:30"), days: ["mon", "thu"] for a week, zone }, or for every so many minutes or hours { title, text, apps, every: "minutes" | "hours", n: 30, at: "" } where \`at\` may instead be the time the beat starts, where \`text\` is what the forge's agent is told each time and \`apps\` the apps it is held to (\`[]\` is the whole forge, which waits for an admin's yes); or, to make a move each time in place of messaging the agent, { title, text: "", apps: [], every, at, zone, app, record, move_name, thing, input } with \`input\` as a JSON text and \`thing\` the record's id or "" for a new one. \`zone\` is the person's time zone as you were told it; with none known give \`offset\`, the minutes their clock is ahead of UTC.`,
  files: (app) => `\`${app}\` is this forge's app for files, and \`read_file\` with the ref \`${app}/File/<id>\` reads any file in it: text, a picture, what is written in a PDF or an office document, and what is in a zip. A small text file is a File record with its whole text in \`text\`: File.write { name, folder, kind, text } makes one under a new id, and File.rewrite { text } changes what it says. File.trash keeps a file thirty days (File.restore brings it back); File.purge, an editor's or an admin's, deletes it for good, and a file that is \`Gone\` has nothing left to read.`,
  machines: (app) => `\`run_on_machine\` runs one command on a machine that the person attached or that is shared with them, and gives you what it wrote. Use it for what is done on the spot: is the disk full, did the backup run, restart a service, look a file up. Hand larger work (mend a bug and run the tests, upgrade a system's packages, sort a folder of files) whole to an agent program on that machine and do not do it yourself command by command: \`command -v claude codex\` says which are there, and \`cd <project> && claude -p "<the whole task, and what to report>"\` or \`codex exec "<the same>"\` runs one. A command is ended after ten minutes, so start what takes longer in the background with what it writes in a file, and read that later. Give each a \`reason\`, one sentence, which the person reads. Unless the machine is on full auto (\`auto\` on its Host record), a command waits until the person, or whoever attached the machine, approves it. Then say that it waits and end your turn: do not ask again, and do not look again in the same turn for what waits or runs long. Once it has ended, however long that takes, you are told so in this chat and go on from there. If it was turned down, the person's words are in \`note\` of its Job. In the app \`${app}\` itself a Host is a machine and a Job is one thing asked of it: Job.read { machine, path, folder, reason } and Job.write { machine, path, text, folder, reason } read and write one text file, with the id of a Host that is Live, and \`stop\` takes back what you asked for yourself. Where a job from before with exactly the same request has \`standing\` true, a person allowed it for good, and it runs without waiting.`,
};
/** What an agent that builds is told where the forge has no app for something that the guide sends it to. */
const WITHOUT_APPS = {
  automations: "This forge has no app for automations. For something that happens at a time, a record of the app's own keeps the clock: `@temper.cron(name: \"morning\", schedule: \"0 8 * * *\", action: \"tick\")` above its struct (the hour is UTC), `temper.arm_timer(\"morning\")` in the move that makes it, and a move `tick` that begins `if !ctx.by_timer() { fail \"Only the clock does this.\" }` and makes a new record with `temper.send(Chore, ctx.mint(), \"add\", { title: self.title })`. The policy needs `permit itself on Routine moves [tick]` and `permit itself on Chore moves [add]`. Make that one record with `use_app` after you deploy, or nothing runs. Or tell the person that an admin can install Automations under Manage.",
  requests: "This forge has no app for requests, so an app cannot ask its people for an approval or a vote yet: tell the person that an admin can install Requests under Manage.",
};
/** `provider(what)` is the app that is used for something, or "". */
export const aboutApps = (provider, builds = false) => [
  ...Object.entries(ABOUT_APPS).filter(([what]) => provider(what)).map(([what, about]) => about(provider(what))),
  ...(builds ? Object.entries(WITHOUT_APPS).filter(([what]) => !provider(what)).map(([, without]) => without) : []),
].join("\n");

/** What time it is, for a model that has no clock. */
const clock = (now = Date.now()) => `It is ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC now, a ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(now).getUTCDay()]}.`;

/** What an app is called where nobody gave it a title: its name in words, as the shell says it. */
const worded = (name) => name.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());

/** What an app of a forge is called: the title the forge keeps for it, else its name in words. */
export const titleOf = (app, titles = {}) => (Object.hasOwn(titles, app) && titles[app]) || worded(app);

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
  if (/no room for another request/i.test(text)) return "This server has as many requests to others under way as it may. Try again in a moment.";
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
 * `tokens.own()` is the runner's token for Quicksilver's own records, and `tokens.agents()` the one it asks the gateway
 * for agents' tokens with. `harness` is `runner/harness/index.mjs` or something that stands in for it, `refused` a folder
 * that every source the node refuses is written to, and `reachable` gives the list of what may be reached besides the public internet. `openai` and `signInPort` are for `signins.mjs`.
 * `limits` is how much goes on at once (`limits.mjs`).
 */
export async function startRunner({ gateway, node, mcp, port, tokens, harness, tools = mcp, openai, signInPort, refused = "", reachable = () => "", limits = limitsOf({}), log = () => {} }) {
  const stopping = new AbortController();
  const gates = new Map(); // secret -> run context
  const threads = new Map(); // "forge/app/thread" -> Map<run id, row>
  const taken = new Set();
  const live = new Map(); // run id -> a way to stop the agent of a run that is going on here
  let running = 0;
  const waiting = [];
  // A connection may say who answers its decide calls, whatever the harness is.
  const kinds = decideFields(harness.describeKinds());
  const allowed = new Set(kinds.map((k) => k.kind));

  /** One request about Quicksilver's own records, or about those of the app that is at `where`, as the runner. */
  async function quicksilver(method, path, body, where = OWN_AT_GATEWAY, signal = stopping.signal) {
    const headers = { Authorization: `Bearer ${tokens.own()}` };
    if (method === "POST") Object.assign(headers, { "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") });
    const answer = await fetch(`${gateway}${where}/tdata/${path}`, { method, headers, body: body && JSON.stringify(body), signal: method === "GET" ? signal : undefined });
    const said = await answer.json().catch(() => null);
    if (!answer.ok) throw Object.assign(new Error(said?.why ?? said?.error ?? `Quicksilver answered ${answer.status}`), { status: answer.status });
    return said;
  }
  /** Who of these people could make this move of an app themselves, as the node judges it now. */
  async function whoMay(forge, people, { app, thing, move_name, record, input }) {
    const answer = await fetch(`${gateway}/api/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.own()}` },
      body: JSON.stringify({ app, tenant: forge, moves: [{ set: thing, id: record || "new", action: move_name, input: JSON.parse(input) }], people: people.slice(0, 64) }),
    });
    const said = await answer.json().catch(() => null);
    if (!answer.ok) throw new Error(said?.why ?? `the node answered ${answer.status}`);
    return said.people;
  }
  const move = (run, name, input = {}) => quicksilver("POST", `Run('${run}')/App.${name}`, input);
  const keys = keeper({ node, token: tokens.own });
  const reaches = machines({ gateway, quicksilver, token: tokens.own });

  // ---- The gate between a model and the node's tools

  const text = (id, words, isError = false) => ({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: words }], isError } });

  /**
   * The agent's token as the gateway gives it now, good for two minutes: for every app of the forge if the run may
   * touch them all, else for those it names. Only for an editor or an admin is it the token of an agent that deploys.
   */
  async function agentToken(ctx) {
    if (ctx.token && ctx.token.expiresAt - Date.now() > 20_000) return ctx.token.token;
    const reach = ctx.wide && !ctx.held ? { wide: true } : { apps: [...ctx.apps].slice(0, NAMED_MOST), ...(ctx.moves.length ? { moves: ctx.moves } : {}) };
    const answer = await fetch(`${gateway}/auth/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.agents()}` },
      body: JSON.stringify({ person: ctx.user, tenant: ctx.forge.id, agent: ctx.agent, agent_kind: ctx.builds ? "builder" : "assistant", ...reach }),
    });
    const said = await answer.json().catch(() => ({}));
    if (!answer.ok) throw Object.assign(new Error(said.error ?? `the gateway gave the agent no token (${answer.status})`), { status: answer.status });
    ctx.token = said;
    return said.token;
  }

  const files = fileReader({ gateway, quicksilver, tokens, agentToken });
  const runOnMachine = machineRunner({ gateway, agentToken, read: (...seen) => jobs.read(...seen) });

  /** Answer one MCP message of a run's model: pass it on to the connector as the user's agent, or say why not. */
  async function toolGate(ctx, message) {
    const pass = async (token) => {
      const answer = await fetch(mcp, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(jobs.ask(ctx.id, message, ctx.provider("machines"))) });
      if (answer.status === 403) throw new Error((await answer.json().catch(() => null))?.error ?? "the gateway refused this call");
      return answer.status === 202 || answer.status === 204 ? null : answer.json();
    };
    // The gateway refuses a token only when the user has left the forge.
    const forward = async () => pass(await agentToken(ctx).catch((error) => { throw error.status === 403 ? ctx.end(new Error("You are no longer in this forge, so this was stopped.")) : error; }));
    // What says which tools there are and how apps are written is the same for everyone, and is asked as the runner.
    if (message.method !== "tools/call") {
      const said = await pass(tokens.own());
      // What the connector says first is for agents from outside. This one has been told who it is.
      if (message.method === "initialize" && said?.result) delete said.result.instructions;
      // The connector hands over no bytes of files, so the tool for that is the runner's own, after its last. So is the one that runs a command on a machine.
      if (message.method === "tools/list" && said?.result?.tools && !said.result.nextCursor) said.result.tools.push(READ_FILE, ...(ctx.provider("machines") ? [RUN_ON_MACHINE] : []));
      return said;
    }
    if (message.params?.name === READ_FILE.name) {
      const args = message.params.arguments ?? {};
      const { result, said } = await files.read(ctx, args);
      const app = String(args.ref ?? "").split("/")[0];
      ctx.note({ tool: READ_FILE.name, app: ctx.apps.has(app) ? app : "", outcome: result.isError ? "failed" : "ok", said: short(said, 400), request: "" });
      return { jsonrpc: "2.0", id: message.id, result };
    }
    if (message.params?.name === RUN_ON_MACHINE.name) {
      const on = ctx.provider("machines");
      if (!on) return text(message.id, "This agent reaches no app with machines here.", true);
      const { result, said } = await runOnMachine(ctx, on, message.params.arguments ?? {});
      ctx.note({ tool: RUN_ON_MACHINE.name, app: on, outcome: result.isError ? "failed" : "ok", said: short(said, 400), request: "" });
      return { jsonrpc: "2.0", id: message.id, result };
    }
    if (message.params?.name === "construction_manual") {
      ctx.read = true;
      ctx.note({ tool: "construction_manual", app: "", outcome: "ok", said: short(String(message.params.arguments?.topic ?? ""), 400), request: "" });
      return pass(tokens.own());
    }
    const { name, arguments: args = {} } = message.params ?? {};
    const about = ABOUT[name] ? String(args[ABOUT[name]] ?? "") : "";
    let makes = name === "construct_app" ? nameIn(args.temper) : "";
    const note = (outcome, said, request = "") => { if (outcome !== "ok" || !QUIET.has(name)) ctx.note({ tool: String(name), app: makes || about, outcome, said: short(said, 400), request }); };
    const refuse = (why) => { note("refused", why); return text(message.id, why, true); };

    if (name === "find_app") return text(message.id, JSON.stringify({ forge: ctx.forge.title, apps: [...ctx.apps].map((app) => ({ name: app, title: ctx.title(app) })) }));
    if (name === "search") {
      if (args.app && !ctx.apps.has(String(args.app))) return refuse(`There is no app \`${args.app}\` here. This agent reaches: ${[...ctx.apps].join(", ") || "none yet"}.`);
      if (ctx.apps.size === 0) return text(message.id, JSON.stringify({ records: [] }));
      const said = await forward();
      note(said?.result && !said.result.isError ? "ok" : "failed", String(args.ask ?? ""));
      return said;
    }
    if (!ABOUT[name] && name !== "construct_app") {
      // Who the agent is, as the node sees it. A run with no app has nothing to ask it.
      if (ctx.apps.size === 0) return text(message.id, JSON.stringify({ subject: ctx.user, forge: ctx.forge.title, apps: [] }));
      return forward();
    }
    // The node would say that there is no such app. This says which there are.
    if (ABOUT[name] && !ctx.apps.has(about)) return refuse(ctx.wide ? `There is no app \`${about}\` in ${ctx.forge.title}. Its apps are: ${[...ctx.apps].join(", ") || "none yet"}.` : `This agent works in \`${[...ctx.apps][0]}\` and nowhere else.`);
    // A copy of an app comes into a forge from the catalog, where an admin says yes to it.
    if (name === "replicate_app") return refuse("An agent does not copy apps. Build what was asked for with construct_app, or tell the person that an admin can install a template under Manage.");
    if (name === "construct_app") {
      if (!ctx.wide) return refuse("This agent works in one app and builds none.");
      if (ctx.held) return refuse("This agent is held to the apps it was given and builds none.");
      if (!ctx.builds) return refuse(`${ctx.name} is ${ctx.role} in ${ctx.forge.title}. Building an app takes an editor or an admin.`);
    }
    if (name === "delete_app") {
      if (ctx.held) return refuse("This agent is held to the apps it was given and deletes none.");
      // An app is deleted only on a yes that the person gave after they were asked about that app, in this chat.
      if (!ctx.confirmed(about)) return refuse(`Nothing was deleted. Deleting \`${about}\` ("${ctx.title(about)}") takes the app and every record in it away from everyone in ${ctx.forge.title}, for good. Ask ${ctx.name} now whether to delete "${ctx.title(about)}" for good, and stop there. Only if their next message says yes, call delete_app again. If they only want it off the home screen, an admin puts it away under Manage, which keeps its records.`);
    }
    const said = await forward();
    const result = said?.result;
    const words = result?.content?.map((c) => c.text ?? "").join("\n") ?? said?.error?.message ?? "";
    if (!result || result.isError) {
      if (refused && (name === "construct_app" || name === "evolve_app")) keepRefused(ctx, makes || about, args.temper, words);
      // The node says in its own words why not. A caller whom the policy does not let is one thing, anything else another.
      if (/bound_to_another_app/.test(words)) {
        const why = "This source uses an app that this agent was not given, so the agent cannot deploy it.";
        note("refused", why);
        if (result) result.content.push({ type: "text", text: why });
        return said;
      }
      // An app of this forge has the name (409), or had it and was deleted (410).
      if (name === "construct_app" && [409, 410].includes(statusOf(words))) return refuse(`The name \`${makes}\` is taken in ${ctx.forge.title}. Pick another.`);
      if (!NOT_LET.test(words)) {
        note("failed", words);
        // A model that writes source before it has read how gets nowhere by trying again.
        if (!ctx.read && result && (name === "construct_app" || name === "evolve_app")) result.content.push({ type: "text", text: "Call construction_manual now and read it before you try again: it shows what an app's source has to look like, with an example." });
        return said;
      }
      const input = JSON.stringify(args.input ?? {});
      const askable = name === "use_app" && !args.many && input.length <= 2000;
      const request = askable ? await ctx.refer({ app: about, thing: String(args.thing ?? ""), move_name: String(args.move ?? ""), record: String(args.id ?? ""), input }) : "";
      note("refused", `${args.thing ?? ""} ${args.move ?? ""}`.trim() || words, request);
      if (request && result) result.content.push({ type: "text", text: PUT });
      return said;
    }
    // A call with `many` answers well even when rows of it were refused. Each row that the person's role does
    // not let them make is put to the forge as a request of its own, and the rest of the answer stands.
    if (name === "use_app" && Array.isArray(args.many)) {
      let rows = [];
      try { rows = JSON.parse(words).refused ?? []; } catch { /* not the answer of a call with many */ }
      const barred = rows.filter((row) => NOT_LET.test(JSON.stringify(row.refused ?? ""))).map((row) => args.many[Number(row.index)]).filter(Boolean);
      let put = 0;
      for (const row of barred.slice(0, REQUESTS_MOST)) {
        const input = JSON.stringify(row.input ?? {});
        const request = input.length <= 2000 ? await ctx.refer({ app: about, thing: String(args.thing ?? ""), move_name: String(args.move ?? ""), record: String(row.id ?? ""), input }) : "";
        note("refused", `${args.thing ?? ""} ${args.move ?? ""}`.trim(), request);
        if (request) put++;
      }
      if (put > 0) result.content.push({ type: "text", text: `${put === barred.length ? "The refused rows were" : `${put} of the ${barred.length} refused rows were`} each put to the people of the forge. One of them who may do it can approve it, and it is then done as them. Tell the person that they wait for that, and do not send them again.` });
      if (barred.length === rows.length && rows.length > 0 && rows.length === args.many.length) return said;
    }
    note("ok", String(args.why ?? (name === "use_app" ? `${args.thing} ${args.move}` : name === "inspect_app" ? String(args.thing ?? "") : "")));
    if (name === "use_app" || name === "inspect_app") jobs.read(ctx.id, ctx.forge.id, about === ctx.provider("machines") ? words : "");
    if (name === "delete_app") {
      ctx.apps.delete(about);
      ctx.unlet.delete(about);
    }
    // What people call an app is the title of its main page, kept by the forge.
    if (name === "set_app_interface" && !args.page && ctx.builds) {
      const title = String(Object.values(args.files ?? {}).find((file) => typeof file === "string" && /<title>/i.test(file))?.match(/<title>([^<]{1,200})<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (title && title !== ctx.title(about)) await ctx.entitle(about, title);
    }
    if (name === "construct_app") {
      try { makes = JSON.parse(words).app ?? makes; } catch { /* the source said it */ }
      // The forge's people become the app's people when the steward has seen it, a moment later.
      await ctx.arrived(makes);
      ctx.apps.add(makes);
    }
    // The node admits some things that a person would call unfinished, and says so only deep in its answer.
    if (name === "construct_app" || name === "evolve_app") {
      const { nobody, other } = advised(words);
      Object.assign(result, withoutWalk(result));
      ctx.unlet.set(makes || about, nobody);
      const source = typeof args.temper === "string" ? args.temper : args.temper?.spec ?? "";
      // The node takes a source that names an app which is not there, and nothing ever comes of what it says of it.
      const missing = [...new Set([...source.matchAll(/^\s*@temper\.(?:import|subscribe)\([^)]*?\bautomaton:\s*"([^"]+)"/gm)].map((m) => m[1]))].filter((app) => !ctx.apps.has(app));
      const worth = other.filter((said) => !missing.some((app) => said.includes(`imports the automaton \`${app}\``)));
      const told = [
        missing.length > 0 ? `This is deployed, but it works with ${missing.map((app) => `\`${app}\``).join(" and ")}, which this forge does not have in use, so nothing comes of that. Its apps are: ${[...ctx.apps].join(", ")}. Evolve the app to name one of them, or tell the person what is missing.` : "",
        nobody.length > 0 ? `This is deployed and not finished: no statement lets anybody make ${nobody.map(([record, move]) => `\`${move}\` on a ${record}`).join(", or ")}, so every try is refused. Evolve the app now, with each in a \`moves [...]\` list: of every role whose people make it from the page, in a \`permit itself\` statement when the app itself makes it, of \`role(courier)\` when it hears a request's outcome. A move that nobody needs you take out of the source.` : "",
        worth.length > 0 ? `The check of this version also says: ${worth.join(" ")} If people do need that and cannot get there, evolve the app. If they can, leave it.` : "",
      ].filter(Boolean).join("\n");
      if (told) result.content.push({ type: "text", text: told });
      const used = await ctx.adopt(makes || about, declared(source).provides).catch((error) => { log(`run ${ctx.id}: what ${makes || about} provides was not looked at: ${error.message}`); return ""; });
      if (used) result.content.push({ type: "text", text: used });
      const unheard = deaf(source);
      if (unheard.length > 0) result.content.push({ type: "text", text: `This is deployed, but ${unheard.map((move) => `\`${move}\``).join(", ")} will never hear a request's outcome: the courier makes it, which is no answer to an effect, so its \`ctx.by_effect_answer()\` check refuses it. Evolve the app with that check taken out of that move.` });
    }
    return said;
  }

  /** How the node says that the policy does not let this caller: by its code, or by the reason it keeps beside its plain sentence. */
  const NOT_LET = /not_allowed|NoMatchingPermit|forbid/i;
  /** The status of a refusal of the node's, as the connector passes it on. 0 for anything else. */
  const statusOf = (words) => { try { return JSON.parse(words).status ?? 0; } catch { return 0; } };
  const PUT = "This was put to the people of the forge. One of them who may do it can approve it, and it is then done as them. Tell the person that it waits for that.";

  /** The moves of a source that the courier is let make and that ask for an effect's answer, which the courier's is not. */
  function deaf(source) {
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
  const every = async (record, where) => {
    const all = [];
    let page = `${record}?$top=500`;
    while (page) {
      const said = await quicksilver("GET", page, undefined, where);
      all.push(...said.rows);
      page = said.next ? `${record}${said.next}&$top=500` : null;
    }
    return all;
  };
  const threadOf = (row) => `${row.fields.forge}/${row.fields.app}/${row.fields.thread}`;
  const byId = new Map(); // run id -> its row, as last heard of
  // What a run asked of a machine and that ended after it (`jobs.mjs`).
  const signIns = followSignIns({ quicksilver, keys, openai, port: signInPort, signal: stopping.signal, log });
  const jobs = followJobs({ quicksilver, every, runs: (id) => byId.get(id), inThread: (row) => [...(threads.get(threadOf(row))?.values() ?? [])], signal: stopping.signal, log });
  const NO_MODEL = "No model connected. Connect one in Settings, or ask an admin to share one with this forge.";

  async function run(row) {
    const id = row.id;
    const { user, forge: forgeId, app, wide, brief } = row.fields;
    const at = `Forge('${encodeURIComponent(forgeId)}')`;
    const secret = randomBytes(24).toString("hex");
    const ending = new AbortController();
    const timer = setTimeout(() => ending.abort(), RUN_MS);
    let beat = null;
    // Steps are noted one after another, in the order they were made.
    let notes = Promise.resolve();
    let ctx = null;
    let started = false;
    let keeper = ""; // whoever keeps the chat that this is let into, who sees it there even if it fails before it is taken up
    // Somebody stopped the run, or its time ran out at the node: it has ended there, and the agent is stopped here.
    let stopped = false;
    let others = [];
    let unanswered = false;
    live.set(id, () => { stopped = true; ending.abort(); });
    try {
      const forge = await quicksilver("GET", at).catch(() => null);
      const role = forge?.fields.members[user];
      if (!role) throw new Error("You are not in this forge.");
      if (!forge.fields.apps.includes(app)) throw new Error(`There is no app ${app} in this forge.`);
      if (wide && !forge.fields.wide.includes(app)) throw new Error(`An admin of ${forge.fields.title} has not let ${app} act in the forge's other apps.`);
      // A run in a chat that somebody keeps is paid for by that chat's owner, whoever's it is.
      const found = await chatNow(row.fields.thread);
      const chat = found && isIn(row, found) ? found : null;
      // One that was meant for somebody's chat never becomes a private one that its user pays for.
      if (!chat && row.fields.shared) throw new Error(found?.fields.forge === forgeId && found.fields.app === app ? "This chat was closed." : "There is no such chat here.");
      if (chat && !mayWrite(chat, user)) throw new Error("Whoever keeps this chat has not let you write in it.");
      const payer = chat?.fields.owner ?? user;
      if (!forge.fields.members[payer]) throw new Error("Whoever keeps this chat is no longer in this forge.");
      keeper = chat?.fields.owner ?? "";
      await files.keep(row, chat?.id ?? null);
      const all = await every("Connection");
      const connection = pick(all, forge, payer, row.fields.connection);
      if (!connection && row.fields.connection) throw new Error("The model connection that you picked for this is not there any more.");
      if (!connection) throw new Error(payer === user ? NO_MODEL : `No model connected: ${forge.fields.names[payer]} keeps this chat and has none.`);
      const barred = unfit(connection, forge, user);
      if (barred) throw new Error(barred);
      const called = connection.fields.title;
      // Another model may answer in its place where this one does not. That is the person's to say, and never done by itself. In somebody else's chat it is not theirs.
      others = (payer === user ? choices(all, forge, payer) : []).filter((c) => c.id !== connection.id && !unfit(c, forge, user)).slice(0, 6).map((c) => ({ id: c.id, title: c.fields.title }));
      const opened = await usable(connection, { run: { person: user, id } }).catch((error) => { unanswered = true; throw new Error(`The model connection "${called}" cannot be used: ${error.message}.`); });
      try {
        // A connection that names no model runs the one that the runner found when it tried it.
        const model = opened.model ?? (() => { try { return JSON.parse(connection.fields.checked).model; } catch { return ""; } })();
        const now = await move(id, "take", { connection: connection.id, model: String(model ?? ""), payer });
        started = true;
        take([now]);
      } catch {
        return; // Another runner took it up, or it has ended.
      }
      if (chat) await place(id);
      beat = setInterval(() => move(id, "still").catch(() => {}), 45_000);
      // A wide run may be held to some of the forge's apps (`Run.only`), and then builds none.
      const only = new Set(row.fields.only ?? []);
      // And to some moves (`Run.moves`), which the gateway writes into the agent's token for the node to keep.
      const moves = wide ? [...(row.fields.moves ?? [])] : [];
      const reach = (apps) => (wide ? apps.filter((name) => only.size === 0 || only.has(name)) : [app]);
      let titles = forge.fields.titles ?? {};
      let now = forge.fields;
      ctx = {
        id, user, role, wide, moves,
        held: only.size > 0 || moves.length > 0,
        title: (name) => titleOf(name, titles),
        entitle: async (name, title) => {
          await quicksilver("POST", `${at}/App.entitle`, { app: name, title }).then(() => { titles = { ...titles, [name]: title }; }, (error) => log(`run ${id}: ${name} was not given its title: ${error.message}`));
        },
        /** Whether the user was asked about deleting this app in the turn before this one, which is what their yes answers. */
        confirmed: (name) => {
          const before = [...(threads.get(threadOf(row))?.values() ?? [])].filter((t) => t.id !== id && t.fields.user === user && (t.fields.status === "Done" || t.fields.status === "Failed")).sort((a, b) => a.fields.created - b.fields.created).at(-1);
          return !!before?.fields.steps.some((step) => step.tool === "delete_app" && step.app === name && step.outcome === "refused");
        },
        name: forge.fields.names[user],
        agent: `${app}-agent`.slice(0, 64),
        builds: wide && only.size === 0 && moves.length === 0 && (role === "admin" || role === "editor"),
        forge: { id: forgeId, title: forge.fields.title },
        apps: new Set(reach(forge.fields.apps)),
        /** The app that the forge uses for something ("files"), where this run reaches it, and else "". */
        provider: (what) => { const used = providerOf(now, what); return ctx.apps.has(used) ? used : ""; },
        /** The ids of the files that were attached in this chat, and the ones of any kind that were looked into. */
        attached: new Set(),
        looked: new Map(),
        signal: ending.signal,
        /** App -> the moves of its version of now that nobody may make (`advised`), for the apps this run built or changed. */
        unlet: new Map(),
        /** What the agent left unfinished, for the person: "" if nothing. It stands in the run's answer, so the next turn knows of it too. */
        left: () => [...ctx.unlet].filter(([, moves]) => moves.length > 0).map(([name, moves]) => `Not finished in ${ctx.title(name)}: its rules let nobody do ${moves.map(([record, move]) => `"${move.replaceAll("_", " ")}" on a ${worded(record)}`).join(" or ")}. Ask me to mend that.`).join("\n"),
        token: null,
        note: (step) => { notes = notes.then(() => move(id, "note", step)).catch((error) => log(`run ${id}: a step was not noted: ${error.message}`)); },
        /** Why the run was stopped from outside the model, if it was. */
        ended: null,
        end: (error) => {
          ctx.ended ??= error;
          ending.abort();
          return error;
        },
        /** Wait until an app that was just made is the forge's, and the forge's people have their roles in it. */
        arrived: async (name) => {
          for (let tries = 0; tries < 60; tries++) {
            now = (await quicksilver("GET", at)).fields;
            if (now.apps.includes(name)) return;
            await sleep(100);
          }
          log(`run ${id}: ${name} was built, and its forge's people are not its people yet`);
        },
        /**
         * What an admin has deployed is used for what it says that it provides, where the forge uses nothing for that yet.
         * It is the admin's own act, made as their agent, and the node lets nobody less. Answers with words for the agent.
         */
        adopt: async (name, provides) => {
          if (provides.length === 0) return "";
          const offered = () => provides.every((what) => (entryOf(now.offers, name) ?? []).includes(what));
          // The steward reads a new version a moment after it was deployed.
          for (let tries = 0; tries < 60; tries++) {
            now = (await quicksilver("GET", at)).fields;
            if (offered()) break;
            await sleep(100);
          }
          const free = provides.filter((what) => !providerOf(now, what)), pick = (some) => `For ${some.join(", ")} this forge does not use \`${name}\`. An admin picks it under Manage.`;
          if (free.length === 0 || role !== "admin" || !offered()) return provides.some((what) => providerOf(now, what) !== name) ? pick(provides.filter((what) => providerOf(now, what) !== name)) : "";
          const token = await agentToken(ctx);
          for (const what of free) {
            const answer = await fetch(`${gateway}${OWN_AT_GATEWAY}/tdata/${at}/App.provide`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") }, body: JSON.stringify({ what, app: name }), signal: ending.signal });
            if (!answer.ok) {
              log(`run ${id}: ${name} is not used for ${what}: ${(await answer.json().catch(() => null))?.why ?? answer.status}`);
              return pick([what]);
            }
          }
          now = (await quicksilver("GET", at)).fields;
          return `This forge now uses \`${name}\` for ${free.join(", ")}.`;
        },
        refer: async (request) => {
          const requestId = randomBytes(12).toString("hex");
          const people = await whoMay(forgeId, Object.keys(forge.fields.members), request).catch((error) => { log(`run ${id}: who may do what was refused was not found out: ${error.message}`); return []; });
          return quicksilver("POST", `${at}/App.refer`, { id: requestId, turn: id, by: user, ...request, people }).then(() => requestId, (error) => { log(`run ${id}: a request was not put: ${error.message}`); return ""; });
        },
      };
      gates.set(secret, ctx);
      // What went before: in a chat that somebody keeps, all of it; otherwise what this user wrote themselves.
      // Whoever may write in a kept chat reads all that its owner paid for.
      const earlier = [...(threads.get(threadOf(row))?.values() ?? [])]
        .filter((t) => t.id !== id && t.fields.status === "Done" && (chat ? t.fields.user === user || t.fields.payer === chat.fields.owner : t.fields.user === user))
        .sort((a, b) => a.fields.created - b.fields.created).slice(-12);
      for (const t of [...earlier, row]) for (const file of t.fields.files ?? []) if (!file.app) ctx.attached.add(file.id);
      const history = earlier
        .flatMap((t) => [
          { role: "user", text: `${t.fields.user === user || t.id.startsWith(WOKEN) ? t.fields.text : `${forge.fields.names[t.fields.user] ?? "Somebody else"} wrote: ${t.fields.text}`}${mention(t.fields.files)}` },
          { role: "assistant", text: t.fields.reply },
        ]);
      // What each app is called and has to show, so that the agent neither guesses a name nor says a page is missing.
      const token = ctx.apps.size > 0 ? await agentToken(ctx).catch(() => null) : null;
      const shown = await Promise.all([...ctx.apps].map(async (name) => {
        const seen = token && await fetch(`${gateway}${atGateway(forgeId, name)}/surfaces`, { headers: { Authorization: `Bearer ${token}` }, signal: ending.signal }).then((r) => (r.ok ? r.json() : null), () => null);
        return aboutApp(name, ctx.title(name), seen);
      }));
      const prompt = [
        guide,
        `You are working for ${ctx.name}, who is ${role} in the forge "${forge.fields.title}".`,
        wide ? (shown.length ? `The apps in this forge, each by the name your tools take and then what people call it. Use the name in tools and the title when you talk:\n${shown.join("\n")}` : "This forge has no apps yet.") : `You work in one app and in no other:\n${shown.join("\n")}`,
        aboutApps(ctx.provider, ctx.builds),
        clock(),
        brief,
      ].filter(Boolean).join("\n\n");

      // What the model writes goes to the run as it comes, a few times a second at most. Only what it writes
      // after its last tool is the answer. What it said before each tool ("Now I will add it") is kept as a step
      // with no tool, in order with the tools, and the reply starts anew.
      let written = "";
      let before = ""; // the last thing it said before a tool
      let heard = false;
      let saidSteps = 0;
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
          if (saidSteps++ < SAID_MOST) ctx.note({ tool: "", app: "", outcome: "ok", said: short(words, 400), request: "" });
          flush();
        } else if (event.type === "note") {
          // A file that did not go to the model as it is: the person has it said beside the answer, by Quicksilver
          // itself.
          ctx.note({ tool: "", app: "", outcome: "failed", said: short(event.text, 400), request: "" });
        } else if (event.type === "usage") {
          usage.in = Number(event.inputTokens ?? usage.in) || 0;
          usage.out = Number(event.outputTokens ?? usage.out) || 0;
        }
      };
      const handed = await files.handed(ctx, row.fields.files ?? []);
      const backend = harness.createBackend(opened);
      const result = await backend.run({ system: prompt, prompt: row.fields.text, files: handed, history, mcpUrl: `http://127.0.0.1:${port}/t/${secret}`, model: opened.model, signal: ending.signal, onEvent });
      clearTimeout(due);
      await streaming;
      await notes;
      usage.in = Number(result.usage?.inputTokens ?? usage.in) || 0;
      usage.out = Number(result.usage?.outputTokens ?? usage.out) || 0;
      if (ctx.ended) throw ctx.ended;
      if (stopped) throw new Error("Stopped.");
      // What the provider or the agent's program said is for the log. People get one plain line.
      const fail = (raw, line = plainly(raw, called)) => { unanswered = true; log(`run ${id}: the model did not answer: ${String(raw).replace(/\s+/g, " ").slice(0, 1000)}`); return new Error(line); };
      if (result.stopReason === "error" || result.stopReason === "cancelled") {
        // A refusal about the provider account has its one sentence from the harness (`harness/failure.mjs`).
        throw fail(result.error || "stopped without an answer", result.plain ? result.plain : result.errorCode === "not_signed_in" ? `The model connection "${called}" is not signed in${opened.at?.() ? ` on ${opened.at()}` : ""}. Sign in to the program there.` : result.error ? undefined : "The model stopped without an answer.");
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
      if (usage.in + usage.out > 0) await quicksilver("POST", `${at}/App.tally`, { app, tokens: usage.in + usage.out }).catch((error) => log(`run ${id}: its tokens were not counted: ${error.message}`));
    } catch (error) {
      await notes;
      const why = stopped ? "it was stopped" : ctx?.ended ? ctx.ended.message : ending.signal.aborted ? "This took too long, so it was stopped." : String(error.message ?? error);
      log(`run ${id} failed: ${why}`);
      // A run that was stopped has ended already, and nothing more is written to it.
      if (!stopped) {
        // A run that was never taken up is taken up to be ended.
        if (!started) await move(id, "take", { connection: "", model: "", payer: keeper }).then((now) => take([now])).catch(() => {});
        const left = ctx?.left() ?? "";
        await move(id, "abandon", { why: short([why || "The agent failed.", left].filter(Boolean).join(" "), 400), ...(unanswered && !ending.signal.aborted ? { others } : {}) }).catch(() => {});
        // Whoever keeps the chat, and the people in it, see that it failed.
        if (!started && keeper) place(id);
      }
    } finally {
      live.delete(id);
      gates.delete(secret);
      clearTimeout(timer);
      clearInterval(beat);
    }
  }

  // ---- One decide call
  //
  // A decide call comes as a run (docs/decide.md) and is no chat: there is no agent, no tool, no history
  // and no thread, so it is answered here, apart from the runs and never behind them. It is its user's as a run
  // is: they have to be in the forge, and a connection of theirs or the one lent to their forge pays.

  /** The connections as they were last heard of, so that a call does not read them all. Null until they were read once. */
  let connections = null;

  async function answerDecide(row, call) {
    const id = row.id;
    const { user, forge: forgeId, app } = row.fields;
    const ending = new AbortController();
    const timer = setTimeout(() => ending.abort(), DECIDE_MS);
    let started = false;
    try {
      const forge = await quicksilver("GET", `Forge('${encodeURIComponent(forgeId)}')`).catch(() => null);
      if (!forge?.fields.members[user]) throw new Error("You are not in this forge.");
      if (!forge.fields.apps.includes(app)) throw new Error(`There is no app ${app} in this forge.`);
      // One that was connected a moment ago may not have been heard of yet.
      const connection = (connections && pick([...connections.values()], forge, user)) ?? pick(await every("Connection"), forge, user);
      if (!connection) throw new Error(NO_MODEL);
      const barred = unfit(connection, forge, user);
      if (barred) throw new Error(barred);
      const opened = await usable(connection, { needed: false, run: { person: user, id } }).catch((error) => { throw new Error(`The model connection "${connection.fields.title}" cannot be used: ${error.message}.`); });
      try {
        await move(id, "take", { connection: connection.id, model: short(String(call.model || opened.decideModel || ""), 120), payer: user });
        started = true;
      } catch {
        return; // Another runner took it up, or it has ended.
      }
      const { answers, provider, model, asked, usage } = await decide(opened, call, { harness, signal: ending.signal });
      await move(id, "finish", { reply: JSON.stringify({ [MARK]: 1, answers, provider, model, asked }), tokens_in: usage.inputTokens, tokens_out: usage.outputTokens });
      const tokens = usage.inputTokens + usage.outputTokens;
      if (tokens > 0) await quicksilver("POST", `Forge('${encodeURIComponent(forgeId)}')/App.tally`, { app, tokens }).catch((error) => log(`decide ${id}: its tokens were not counted: ${error.message}`));
    } catch (error) {
      const why = ending.signal.aborted ? "the call took too long" : String(error.message ?? error);
      log(`decide ${id} failed: ${why}`);
      if (!started) await move(id, "take", { connection: "", model: "", payer: "" }).catch(() => {});
      // What is about the provider account is said in its one sentence, as a run says it.
      await move(id, "abandon", { why: short(!ending.signal.aborted && error?.plain ? error.plain : started ? `Nothing was decided: ${why}` : why, 400) }).catch(() => {});
    } finally {
      clearTimeout(timer);
    }
  }

  let deciding = 0;
  const toDecide = [];
  function pumpDecide() {
    while (deciding < limits.decides && toDecide.length > 0) {
      const [row, call] = toDecide.shift();
      deciding++;
      answerDecide(row, call).finally(() => {
        deciding--;
        pumpDecide();
      });
    }
  }

  /** How many runs each forge has going, and each person in all their forges. */
  const going = { forge: new Map(), person: new Map() };
  const goingFor = (row) => ({ forge: going.forge.get(row.fields.forge) ?? 0, person: going.person.get(row.fields.user) ?? 0 });
  const count = (row, by) => {
    running += by;
    const now = goingFor(row);
    going.forge.set(row.fields.forge, now.forge + by);
    going.person.set(row.fields.user, now.person + by);
  };
  /** What has to end before there is room for a run: one of its user's `own`, one of `others`, or `nothing`. */
  function waitsFor(row) {
    const now = goingFor(row);
    if (now.person >= limits.person) return "own";
    return running >= limits.runs || now.forge >= limits.forge ? "others" : "nothing";
  }

  // ---- Whose turn it is
  //
  // The runs of one chat are answered one at a time, in the order they were started, so that each is told
  // what the one before it came to. That is a chat that somebody keeps, whoever writes in it, or else
  // what one user started under one name. A run that waits its turn takes up no room: it does not count as going.

  const kept = new Map(); // thread -> the Chat record, as last heard of
  const unkept = new Set(); // names of threads that were looked for and are no record
  const sought = new Set(); // thread ids that are being looked for just now
  const busy = new Map(); // queue -> the run of it that is going
  const told = new Map(); // run id -> { waits, at, saying }: what the run was last told it waits for, and when
  const WAIT_MS = 45_000;

  /** Whether it is known yet if a run's thread is a chat that somebody keeps. One that is not is looked for once. */
  function placed(row) {
    const id = row.fields.thread;
    if (kept.has(id) || unkept.has(id)) return true;
    if (!sought.has(id)) {
      sought.add(id);
      const looked = () => { sought.delete(id); pump(); };
      chatNow(id).then((chat) => { if (!chat && !kept.has(id)) unkept.add(id); looked(); }, () => setTimeout(looked, 1000).unref());
    }
    return false;
  }
  /** A chat was read or heard of. What is known already may be newer. */
  function heardOf(chat) {
    if (!((kept.get(chat.id)?.position ?? -1) > (chat.position ?? 0))) kept.set(chat.id, chat);
    unkept.delete(chat.id);
    return kept.get(chat.id);
  }
  /** The chat of that id as it is now, or null if there is none. That it could not be read is not that there is none. */
  async function chatNow(id) {
    for (let wait = 250; ; wait *= 2) {
      try { return heardOf(await quicksilver("GET", `Chat('${encodeURIComponent(id)}')`)); } catch (error) {
        if (!passes(error)) return null;
        if (wait > 2000) throw new Error("This chat could not be looked up, so nothing was sent to a model. Send it again.");
      }
      await sleep(wait);
    }
  }
  /** Whether what went wrong may go well a moment later: anything but a refusal, and a token that has just ended. */
  const passes = ({ status }) => !(status >= 400 && status < 500) || status === 401 || status === 429;
  /**
   * Whether a run belongs to a chat that somebody keeps: its owner's own do, and those that were meant for it
   * (`Run.shared`). Anybody may open a chat under a name that others' pages use for threads of their own.
   */
  const isIn = (row, chat) => chat.fields.status === "Open" && chat.fields.forge === row.fields.forge && chat.fields.app === row.fields.app && (chat.fields.owner === row.fields.user || row.fields.shared === true);
  const mayWrite = (chat, user) => chat.fields.owner === user || chat.fields.users.includes(user);
  const queueOf = (row) => {
    const chat = kept.get(row.fields.thread);
    return chat && isIn(row, chat) ? threadOf(row) : `${threadOf(row)}/${row.fields.user}`;
  };

  /** Say to each run that waits which run it waits behind, or else whose have to end first, when that changes and now and then: a run that hears nothing fails by itself. */
  function tellWaiting() {
    const last = new Map(busy);
    for (const id of told.keys()) if (!waiting.some((row) => row.id === id)) told.delete(id);
    for (const row of waiting) {
      if (!kept.has(row.fields.thread) && !unkept.has(row.fields.thread)) continue;
      const queue = queueOf(row);
      const behind = last.get(queue) ?? "";
      last.set(queue, row.id);
      const waits = { behind, waits_for: behind ? "nothing" : waitsFor(row) };
      const said = told.get(row.id) ?? told.set(row.id, { waits: null, at: 0, saying: Promise.resolve() }).get(row.id);
      if (said.waits && said.waits.behind === waits.behind && said.waits.waits_for === waits.waits_for && Date.now() - said.at < WAIT_MS) continue;
      said.waits = waits;
      said.at = Date.now();
      // One after the other, so that what is said last is what stays. A run that was taken up or has ended refuses it.
      said.saying = said.saying.then(() => move(row.id, "wait", waits)).catch(() => {});
      // In a chat that somebody keeps, whoever reads it sees the message wait, if its user may write there.
      place(row.id);
    }
  }
  const telling = setInterval(tellWaiting, 15_000);
  stopping.signal.addEventListener("abort", () => clearInterval(telling));

  /**
   * Take up what waits: the oldest first, one of a chat at a time, and no forge and nobody has more
   * than their share going.
   */
  function pump() {
    waiting.sort((a, b) => (a.fields.created ?? 0) - (b.fields.created ?? 0));
    for (;;) {
      const unsure = new Set(); // whose older run is being looked up just now, which a later one of theirs does not overtake
      const next = waiting.findIndex((row) => {
        if (!placed(row)) unsure.add(row.fields.user);
        return !unsure.has(row.fields.user) && !busy.has(queueOf(row)) && waitsFor(row) === "nothing";
      });
      if (next < 0) break;
      const [row] = waiting.splice(next, 1);
      const queue = queueOf(row);
      count(row, 1);
      busy.set(queue, row.id);
      run(row).finally(async () => {
        // How it ended is read before the next of its chat starts, which is told what went before.
        await quicksilver("GET", `Run('${encodeURIComponent(row.id)}')`).then((now) => { if (now?.fields) take([now]); }, () => {});
        count(row, -1);
        busy.delete(queue);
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
      if (row.fields.status !== "Queued" || taken.has(row.id)) continue;
      taken.add(row.id);
      // A decide call is answered apart from the runs: it waits behind none of them, and none behind it.
      const call = readCall(row.fields.text);
      if (call) {
        toDecide.push([row, call]);
        continue;
      }
      // Somebody who writes faster than they are answered waits with a few, and is told so for the rest.
      if (waiting.filter((w) => w.fields.user === row.fields.user).length >= WAITING_EACH) {
        move(row.id, "take", { connection: "", model: "", payer: "" }).then(() => move(row.id, "abandon", { why: "You have several messages waiting already. Send more when some are answered." })).catch(() => {});
        continue;
      }
      waiting.push(row);
    }
    pump();
    pumpDecide();
    jobs.ran(rows);
  }

  // ---- Chats: which runs are in each

  // Who reads a run is the node's to say, by the run's chat and its forge. Only whether it is in that chat is the
  // runner's: what its owner pays for is, and what waits there and may be written there.
  const belongs = ({ fields }, chat) => fields.forge === chat.fields.forge && fields.app === chat.fields.app
    && (fields.payer === chat.fields.owner || (fields.status === "Queued" && isIn({ fields }, chat) && mayWrite(chat, fields.user)));

  /** Put a run into its chat, for good, if it belongs there. What could not be written is tried again. */
  async function place(id, wait = 500) {
    const one = byId.get(id);
    const chat = kept.get(one?.fields.thread);
    if (!chat || one.fields.chat === chat.id || !belongs(one, chat)) return;
    try {
      // Its files first: whoever sees the run asks for them at once. One whose file is gone is shown without it.
      await files.keep(one, chat.id).catch((error) => { if (passes(error)) throw error; log(`run ${id}: its files were not put into its chat: ${error.message}`); });
      take([await move(id, "place", { chat: chat.id })]);
    } catch (error) {
      log(`run ${id} was not put into its chat: ${error.message}`);
      if (passes(error) && !stopping.signal.aborted) setTimeout(() => place(id, Math.min(wait * 2, 15_000)), wait).unref();
    }
  }

  // Runs that were started before their chat was there, one after the other.
  let placing = Promise.resolve();

  /** Chats that were opened or changed. */
  function heardChats(rows) {
    // Which chats are kept says which runs wait for which (`queueOf`).
    for (const row of rows) heardOf(row);
    pump();
    for (const chat of rows) for (const id of threads.get(`${chat.fields.forge}/${chat.fields.app}/${chat.id}`)?.keys() ?? []) placing = placing.then(() => place(id));
  }

  // ---- Connections: saying whether each works

  /** What the harness takes for a connection, signed in where it is one of those. */
  async function ready(row, run) {
    const opened = await open(row, { keys, quicksilver, allowed, reaches, run });
    return signsIn(row) ? signIns.ready(row, opened) : opened;
  }
  /** The same for one that is about to answer: it needs a model, its own or the one that was found when it was tried. */
  async function usable(row, { needed = true, run } = {}) {
    const opened = await ready(row, run);
    if (opened.kind !== "native" || opened.model) return opened;
    let model = "";
    try { model = JSON.parse(row.fields.checked).model; } catch { /* not tried yet */ }
    if (!model && needed) throw new Error("no model is picked for it, and its owner picks one in Settings");
    return { ...opened, model: model || undefined };
  }

  /** Delete the keys of a connection that was removed. Nobody asks for it again, so a node that is away is asked until it did. */
  async function forget(id) {
    for (let wait = 500; !stopping.signal.aborted; wait = Math.min(wait * 2, 15_000)) {
      try { return await keys.forget(id); } catch (error) { log(`connection ${id}: its keys are not deleted yet: ${error.message}`); }
      await sleep(wait);
    }
  }

  const checking = new Set();
  function check(rows) {
    connections ??= new Map();
    for (const row of rows) {
      connections.set(row.id, row);
      signIns.heard(row);
      if (row.fields.status !== "Live") forget(row.id);
      if (row.fields.status !== "Live" || row.fields.checked !== "" || (row.fields.signing ?? "settled") !== "settled" || checking.has(row.id)) continue;
      checking.add(row.id);
      (async () => {
        let result;
        try {
          const opened = await ready(row);
          const said = await harness.checkConnection(opened);
          // Whoever signs in is not asked for a model first: the one their account lists first is it until they pick.
          const first = signsIn(row) ? said.models?.[0]?.id : undefined;
          result = { ok: !!said.ok, reason: said.reason ?? "", ...(said.plain ? { code: String(said.code ?? ""), plain: String(said.plain) } : {}), ...(opened.account ? { account: opened.account } : {}), model: said.model ?? opened.model ?? first ?? "", models: (said.models ?? []).slice(0, 150).map((m) => ({ id: String(m.id), name: String(m.name ?? m.id).slice(0, 60) })), ...(said.takes ? { takes: said.takes } : {}) };
        } catch (error) {
          result = { ok: false, reason: String(error.message ?? error), models: [] };
        }
        let text = JSON.stringify(result);
        if (text.length > 12000) text = JSON.stringify({ ...result, models: result.models.slice(0, 40) });
        await quicksilver("POST", `Connection('${encodeURIComponent(row.id)}')/App.checked`, { result: text }).catch((error) => log(`connection ${row.id}: what was found was not written: ${error.message}`));
      })().finally(() => checking.delete(row.id));
    }
  }

  // ---- Following runs and connections

  async function follow(record, first, each) {
    let after = null;
    let wait = 500;
    while (!stopping.signal.aborted) {
      try {
        if (after === null) {
          const start = await quicksilver("GET", `$events?set=${record}&timeout_ms=0`);
          await first(await every(record));
          after = start.after;
        }
        const asked = Date.now();
        const said = await quicksilver("GET", `$events?set=${record}&after=${after}`);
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

  /** Say something about this machine on the runner's own record, now and whenever it is another. */
  async function keepSaying(move, input, look, every) {
    let told = null;
    while (!stopping.signal.aborted) {
      let now = null;
      try {
        now = look();
        if (now !== told) { await quicksilver("POST", `Service('runner')/App.${move}`, { [input]: now }); told = now; }
      } catch (error) { log(`the runner could not say its ${input}: ${error.message}`); }
      await new Promise((done) => setTimeout(done, told === now ? every : 2000).unref());
    }
  }

  // What may be reached besides the public internet, without what is written beside it, as the owner's Settings show
  // it.
  keepSaying("say_reach", "reaches", () => reachable().split("\n").map((line) => line.split("#")[0].trim().replace(/\s+/, " ")).filter(Boolean).join("\n").slice(0, 8000), 2000);

  // What a browser seals secrets to, and the kinds of connection there are here.
  (async () => {
    for (let wait = 500; !stopping.signal.aborted; wait = Math.min(wait * 2, 15_000)) {
      const said = await keys.sealTo().then((sealing_key) => quicksilver("POST", "Service('runner')/App.announce", { sealing_key, kinds: JSON.stringify(kinds), tools })).then(() => true, (error) => { log(`the runner could not say what it offers: ${error.message}`); return false; });
      if (said) return;
      await sleep(wait);
    }
  })();
  let heardRuns;
  const runsHeard = new Promise((done) => { heardRuns = done; });
  follow("Run", async (runs) => {
    take(runs);
    heardRuns();
  }, take);
  // Which run asked for a job is known once the runs are, and so is which runs are in a chat.
  runsHeard.then(() => {
    follow("Forge", jobs.forges, jobs.forges);
    follow("Chat", heardChats, heardChats);
  });
  follow("Connection", check, check);

  return {
    stop: async () => {
      stopping.abort();
      await new Promise((done) => server.close(done));
    },
  };
}

// The runner: takes up what people ask the agent, has a model work on it with the node's own tools, and writes
// what it does and what it answers back as moves of the turn.
//
// A turn is a record of Molten's own automaton. The runner follows them as the role `runner`, which may do no more
// than take turns up, note steps, end them, take a name for an app that an agent is about to build, and put a
// refused move to the people of a place.
//
// The runner holds no key. It has two tokens that whoever starts it keeps fresh in files: one for that role, and
// one that the gateway takes at `/auth/agent`. There it asks for the agent's token for each call: the person who
// asked as its subject, their role in the turn's place as it is at that moment, good for the one app the call is
// about and for two minutes. So the node decides what the agent may do, and a move it refuses is noted as refused.
//
// The model never has that token. It reaches the node's MCP connector through `toolGate`, which adds it.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const TURN_MS = 10 * 60_000;
const AT_ONCE = 3;
/** The tools that read and change nothing, which are not worth a line in the turn unless they are refused. */
const QUIET = new Set(["whoami", "find_app", "inspect_app", "construction_manual", "app_history"]);
/** The tools that are about one app, and the argument that names it. */
const ABOUT = { inspect_app: "app", use_app: "app", evolve_app: "app", set_app_interface: "app", app_history: "app", delete_app: "app", set_app_hook: "app", replicate_app: "from" };
const MAKES = new Set(["construct_app", "replicate_app"]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (text, most) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

/** What a new app is to be called, as its source says. */
const nameIn = (source) => String(source ?? "").match(/@temper\.automaton\(\s*(?:[^)]*?\bname:\s*)?"([a-z][a-z0-9_-]{0,63})"/)?.[1] ?? "";

/**
 * `tokens.own()` is the runner's token for Molten's own records, and `tokens.agents()` the one it asks the gateway
 * for agents' tokens with. `backend.run({ system, prompt, mcpUrl, signal })` has a model answer `prompt` with the
 * tools at `mcpUrl`, and gives its last words.
 */
export async function startRunner({ gateway, mcp, port, tokens, backend, log = () => {} }) {
  const stopping = new AbortController();
  const gates = new Map(); // secret -> turn context
  const chats = new Map(); // chat -> Map<turn id, row>
  const taken = new Set();
  let running = 0;
  const waiting = [];

  /** One request about Molten's own records, as the runner. */
  async function molten(method, path, body) {
    const headers = { Authorization: `Bearer ${tokens.own()}` };
    if (method === "POST") Object.assign(headers, { "Content-Type": "application/json", "Idempotency-Key": randomBytes(12).toString("hex") });
    const answer = await fetch(`${gateway}/api/automatons/molten/tdata/${path}`, { method, headers, body: body && JSON.stringify(body), signal: method === "GET" ? stopping.signal : undefined });
    const said = await answer.json().catch(() => null);
    if (!answer.ok) throw Object.assign(new Error(said?.why ?? said?.error ?? `Molten answered ${answer.status}`), { status: answer.status });
    return said;
  }
  const move = (turn, name, input = {}) => molten("POST", `Turn('${turn}')/App.${name}`, input);

  // ---- The gate between a model and the node's tools

  const text = (id, words, isError = false) => ({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: words }], isError } });

  /** The agent's token for these apps of the turn's place, as the gateway gives it now. It lasts two minutes. */
  async function agentToken(ctx, apps) {
    const key = apps.join(",");
    const held = ctx.tokens.get(key);
    if (held && held.expiresAt - Date.now() > 20_000) return held.token;
    const answer = await fetch(`${gateway}/auth/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens.agents()}` },
      body: JSON.stringify({ person: ctx.asker, place: ctx.place.id, apps, agent: "molten-agent", agent_kind: "assistant" }),
    });
    const said = await answer.json().catch(() => ({}));
    if (!answer.ok) throw new Error(said.error ?? `the gateway gave the agent no token (${answer.status})`);
    ctx.tokens.set(key, said);
    return said.token;
  }

  /** Answer one MCP message of a turn's model: pass it on to the connector as the asker's agent, or say why not. */
  async function toolGate(ctx, message) {
    const pass = async (token) => {
      const answer = await fetch(mcp, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(message) });
      return answer.status === 202 || answer.status === 204 ? null : answer.json();
    };
    const forward = async (apps) => pass(await agentToken(ctx, apps));
    // What says which tools there are and how apps are written is the same for everyone, and is asked as the runner.
    if (message.method !== "tools/call" || message.params?.name === "construction_manual") return pass(tokens.own());
    const { name, arguments: args = {} } = message.params ?? {};
    const about = ABOUT[name] ? String(args[ABOUT[name]] ?? "") : "";
    const makes = name === "construct_app" ? nameIn(args.temper) : name === "replicate_app" ? String(args.name ?? "") : "";
    const note = (outcome, said, ask = "") => { if (outcome !== "ok" || !QUIET.has(name)) ctx.note({ tool: String(name), app: makes || about, outcome, said: short(said, 400), ask }); };
    const refuse = (why) => { note("refused", why); return text(message.id, why, true); };

    if (name === "find_app") return text(message.id, JSON.stringify({ place: ctx.place.title, apps: [...ctx.apps] }));
    if (!ABOUT[name] && !MAKES.has(name)) {
      // Who the agent is, as the node sees it. A token is for some apps, and in a place with none there is none.
      if (ctx.apps.size === 0) return text(message.id, JSON.stringify({ subject: ctx.asker, place: ctx.place.title, apps: [] }));
      return forward([...ctx.apps].slice(0, 16));
    }
    // The node would say that there is no such app. This says which there are.
    if (ABOUT[name] && !ctx.apps.has(about)) return refuse(`There is no app \`${about}\` in ${ctx.place.title}. Its apps are: ${[...ctx.apps].join(", ") || "none yet"}.`);
    if (MAKES.has(name)) {
      if (!makes) return refuse("Say what the app is called: its source starts with @temper.automaton(name: \"<name>\", ...).");
      // The place takes the name before there is an app of it, so that the agent's token can name it. Until the
      // node has made the app, no other call of this turn is about that name.
      if (!ctx.apps.has(makes) && !(await ctx.begin(makes))) return refuse(`The name \`${makes}\` is taken. Pick another.`);
    }
    const said = await forward([about, makes].filter(Boolean)).catch(async (error) => { if (makes) await ctx.unbegin(makes); throw error; });
    const result = said?.result;
    const words = result?.content?.map((c) => c.text ?? "").join("\n") ?? said?.error?.message ?? "";
    if (!result || result.isError) {
      if (makes) await ctx.unbegin(makes);
      // The node says in its own words why not. A caller whom the policy does not let is one thing, anything else another.
      if (!/not_allowed|NoMatchingPermit|forbid/i.test(words)) {
        note("failed", words);
        return said;
      }
      const input = JSON.stringify(args.input ?? {});
      const askable = name === "use_app" && !args.many && input.length <= 2000;
      const ask = askable ? await ctx.refer({ app: about, thing: String(args.thing ?? ""), move_name: String(args.move ?? ""), record: String(args.id ?? ""), input }) : "";
      note("refused", `${args.thing ?? ""} ${args.move ?? ""}`.trim() || words, ask);
      if (ask && result) result.content.push({ type: "text", text: "This was put to the people of the place. One of them who may do it can approve it, and it is then done as them. Tell the person that it waits for that." });
      return said;
    }
    if (makes) {
      ctx.begun.delete(makes);
      ctx.apps.add(makes);
    }
    note("ok", String(args.why ?? (name === "use_app" ? `${args.thing} ${args.move}` : "")));
    return said;
  }

  const server = createServer(async (request, response) => {
    const ctx = gates.get(request.url.split("/")[2] ?? "");
    const answer = (status, body) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(body === null ? "" : JSON.stringify(body)); };
    if (!ctx) return answer(404, { error: "no such turn" });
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

  // ---- One turn

  const guide = readFileSync(join(here, "guide.md"), "utf8");

  async function run(row) {
    const id = row.id;
    const { asker, place: placeId, chat, app, text: asked } = row.fields;
    try {
      await move(id, "start");
    } catch {
      return; // Somebody else took it up, or it has ended.
    }
    const secret = randomBytes(24).toString("hex");
    const ending = new AbortController();
    const timer = setTimeout(() => ending.abort(), TURN_MS);
    const beat = setInterval(() => move(id, "still").catch(() => {}), 45_000);
    // Steps are noted one after another, in the order they were made.
    let notes = Promise.resolve();
    let ctx = null;
    try {
      const place = await molten("GET", `Place('${encodeURIComponent(placeId)}')`).catch(() => null);
      const role = place?.fields.members[asker];
      if (!role) throw new Error("You are not in this place.");
      const at = `Place('${encodeURIComponent(placeId)}')`;
      ctx = {
        asker,
        place: { id: placeId, title: place.fields.title },
        apps: new Set(place.fields.apps),
        /** The names this turn took for apps that are not built yet. */
        begun: new Set(),
        tokens: new Map(),
        note: (step) => { notes = notes.then(() => move(id, "note", step)).catch((error) => log(`turn ${id}: a step was not noted: ${error.message}`)); },
        begin: async (name) => {
          // The place takes one app in at a time, and says so until the last one has settled.
          let asked = false;
          for (let tries = 0; tries < 80; tries++) {
            const now = (await molten("GET", at)).fields;
            if (now.apps.includes(name)) {
              // One that was in the place before this turn asked is an app already, and not this turn's to let go.
              if (asked) ctx.begun.add(name);
              else ctx.apps.add(name);
              return true;
            }
            // The place has answered, and the name was somebody's already.
            if (asked && now.adding === null) return false;
            if (now.adding === null) asked = await molten("POST", `${at}/App.built`, { app: name }).then(() => true, () => false);
            await sleep(50);
          }
          return false;
        },
        // The agent did not build it after all, and the name is free again.
        unbegin: async (name) => {
          if (!ctx.begun.delete(name)) return;
          await molten("POST", `${at}/App.unbuilt`, { app: name }).catch((error) => log(`turn ${id}: ${name} was not let go: ${error.message}`));
        },
        refer: async (ask) => {
          const askId = randomBytes(12).toString("hex");
          return molten("POST", `${at}/App.refer`, { id: askId, turn: id, by: asker, ...ask }).then(() => askId, (error) => { log(`turn ${id}: an ask was not put: ${error.message}`); return ""; });
        },
      };
      gates.set(secret, ctx);
      const before = [...(chats.get(chat)?.values() ?? [])]
        .filter((t) => t.id !== id && t.fields.asker === asker && t.fields.status === "Done")
        .sort((a, b) => a.fields.created - b.fields.created).slice(-12)
        .map((t) => `They asked: ${t.fields.text}\nYou answered: ${t.fields.reply}`).join("\n\n");
      const system = [
        guide,
        `You are working for ${place.fields.names[asker]}, who is ${role} in the place "${place.fields.title}".`,
        `The apps in this place: ${[...ctx.apps].join(", ") || "none yet"}.`,
        app ? `They are looking at the app \`${app}\` as they ask.` : "They are on the place's home screen as they ask.",
        before && `Earlier in this conversation:\n\n${before}`,
      ].filter(Boolean).join("\n\n");
      const reply = await backend.run({ system, prompt: asked, mcpUrl: `http://127.0.0.1:${port}/t/${secret}`, signal: ending.signal });
      await notes;
      await move(id, "finish", { reply: short(String(reply ?? "").trim() || "Done.", 16000) });
    } catch (error) {
      await notes;
      const why = ending.signal.aborted ? "This took too long, so it was stopped." : String(error.message ?? error);
      log(`turn ${id} failed: ${why}`);
      await move(id, "abandon", { why: short(why || "The agent failed.", 400) }).catch(() => {});
    } finally {
      // A name that was taken for an app that never came is free again.
      for (const name of [...(ctx?.begun ?? [])]) await ctx.unbegin(name);
      gates.delete(secret);
      clearTimeout(timer);
      clearInterval(beat);
    }
  }

  function pump() {
    while (running < AT_ONCE && waiting.length > 0) {
      const row = waiting.shift();
      running++;
      run(row).finally(() => { running--; pump(); });
    }
  }

  function take(rows) {
    for (const row of rows) {
      const chat = chats.get(row.fields.chat) ?? chats.set(row.fields.chat, new Map()).get(row.fields.chat);
      chat.set(row.id, row);
      if (row.fields.status !== "Asked" || taken.has(row.id)) continue;
      taken.add(row.id);
      waiting.push(row);
    }
    pump();
  }

  // ---- Following the turns

  (async () => {
    let after = null;
    let wait = 500;
    while (!stopping.signal.aborted) {
      try {
        if (after === null) {
          const start = await molten("GET", "$events?set=Turn&timeout_ms=0");
          let page = "Turn?$top=500";
          while (page) {
            const said = await molten("GET", page);
            take(said.rows);
            page = said.next ? `Turn${said.next}&$top=500` : null;
          }
          after = start.after;
        }
        const asked = Date.now();
        const said = await molten("GET", `$events?set=Turn&after=${after}`);
        after = said.after;
        take(said.rows);
        if (said.rows.length === 0 && Date.now() - asked < 1000) await sleep(1000);
        wait = 500;
      } catch (error) {
        if (stopping.signal.aborted) return;
        log(`the runner could not read the turns: ${error.message}`);
        await sleep(wait);
        wait = Math.min(wait * 2, 15_000);
      }
    }
  })();

  return {
    stop: async () => {
      stopping.abort();
      await new Promise((done) => server.close(done));
    },
  };
}
